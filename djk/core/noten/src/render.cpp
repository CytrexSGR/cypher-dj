// Pitch-only render of the engine `teilton-3`: a port of the pitch edit of m21_k_teilton.py as BERICHT_teilton2.md section 8, B states it
// (steps 6 to 13, without the time edit): edit groups, shift per sample with raised cosine ramps, the oscillator bank of the moved partials
// and y = x - h + h'. The envelope and phase readings are in hull.cpp and phase.cpp, the one-group renders in render_group.cpp, the mixing estimate in render_mischung.cpp, the shared types in render_intern.h. What differs from the numpy prototype, and why:
//  - the fundamental phase and the partials are per channel (A5 analyses against the partial 1 of each channel, as the prototype does);
//  - the window of the analysis, the outside of the file and the frames are as in teiltoene.cpp (samples outside the source are zero);
//  - the oscillator bank is a float kernel on 8 lanes like harmonisch (target_clones), the sine and cosine come from double;
//  - the estimate of the envelope mixing reads the refined analysis (the port has no analysis without the f0 refinement).
#pragma GCC diagnostic ignored "-Wpsabi"
#include "render_intern.h"
#include "notenfit.h"

#include <algorithm>
#include <cmath>
#include <memory>

namespace cdj::noten {
namespace render_intern {
namespace {


// ------------------------------------------------------------------------------------------------ vibrato and drift
/// The frames j with qa <= j * hop / sr <= qe; voiced frames give dev = ct / 100 - qton, unvoiced ones are interpolated linearly between
/// the voiced neighbours (held at the ends); drift = centred moving mean of dev over 47 frames applied twice (truncated at the note
/// edges), vibrato = dev - drift.
Form zerlege(const Kurve& k, const AudioNote& nt) {
  Form f;
  const int64_t nf = static_cast<int64_t>(k.f0_ct.size());
  const int64_t j0 = std::max<int64_t>(0, static_cast<int64_t>(std::ceil(nt.qa * SR / HOP - 1e-9)));
  const int64_t j1 = std::min<int64_t>(nf - 1, static_cast<int64_t>(std::floor(nt.qe * SR / HOP + 1e-9)));
  if (j1 < j0) return f;
  const size_t m = static_cast<size_t>(j1 - j0 + 1);
  std::vector<double> dev(m, 0.0);
  std::vector<size_t> stimm;
  for (size_t i = 0; i < m; ++i) {
    const double ct = k.f0_ct[static_cast<size_t>(j0) + i];
    if (ct > 0.0) {
      dev[i] = ct / 100.0 - nt.qton;
      stimm.push_back(i);
    }
  }
  if (stimm.empty()) return f;
  for (size_t i = 0; i < stimm.front(); ++i) dev[i] = dev[stimm.front()];
  for (size_t i = stimm.back() + 1; i < m; ++i) dev[i] = dev[stimm.back()];
  for (size_t s = 0; s + 1 < stimm.size(); ++s) {
    const size_t a = stimm[s], b = stimm[s + 1];
    for (size_t i = a + 1; i < b; ++i) dev[i] = dev[a] + (dev[b] - dev[a]) * static_cast<double>(i - a) / static_cast<double>(b - a);
  }
  // the moving mean applied twice (a triangular window): one pass leaves about a fifth of a 6 Hz vibrato in the drift (its first side lobe)
  const size_t h = FORM_FENSTER / 2;
  auto mittel = [&](const std::vector<double>& x) {
    std::vector<double> kum(m + 1, 0.0), y(m);
    for (size_t i = 0; i < m; ++i) kum[i + 1] = kum[i] + x[i];
    for (size_t i = 0; i < m; ++i) {
      const size_t a = i >= h ? i - h : 0, b = std::min(m, i + h + 1);
      y[i] = (kum[b] - kum[a]) / static_cast<double>(b - a);
    }
    return y;
  };
  f.j0 = j0;
  f.drift = mittel(mittel(dev));
  f.vib.resize(m);
  for (size_t i = 0; i < m; ++i) f.vib[i] = dev[i] - f.drift[i];
  return f;
}

}  // namespace

// ------------------------------------------------------------------------------------------------ edit groups

/// One entry per note with an effect, in list order (prototype `_items`). The stretch limit is checked by the caller on the seconds of
/// the list; here the new interval is clamped to the source, a time edit gets its head zone (unvoiced lead + 40 ms attack) and tail zone
/// (unvoiced tail + 12 ms), both reduced when they would take more than 60 % of the note or leave no room for the stretch, and release
/// margins (6 ms before, 12 ms after) that move with the note. A margin never reaches past a neighbour, neither in the old nor in the
/// new timeline: the gap to a neighbour (the smaller of the detected and the new gap) is the budget of the two margins that face each
/// other; when both neighbours are time-edited and the gap is shorter than 18 ms it is split 1 : 2. So neighbours that touch after the
/// edit (D3) touch with their margined intervals too and no sample is written twice.
std::vector<Eintrag> eintraege(const std::vector<AudioNote>& liste, int64_t n, const Kurve& k) {
  std::vector<Eintrag> out;
  // which notes end up as a time edit (the same tests as below), and the budget of the margins at the gap before note i
  std::vector<char> zeitig(liste.size(), 0);
  for (size_t i = 0; i < liste.size(); ++i) {
    const AudioNote& nt = liste[i];
    const int64_t ao = std::clamp<int64_t>(samples(nt.qa), 0, n), eo = std::clamp<int64_t>(samples(nt.qe), 0, n);
    const int64_t an = std::clamp<int64_t>(nt.a ? samples(*nt.a) : ao, 0, n), en = std::clamp<int64_t>(nt.e ? samples(*nt.e) : eo, 0, n);
    const bool z = (nt.a && samples(*nt.a) != ao) || (nt.e && samples(*nt.e) != eo);
    zeitig[i] = z && eo - ao >= 8 && en - an >= 8;
  }
  const int64_t PRE = static_cast<int64_t>(PRE_S * SR), POST = static_cast<int64_t>(POST_S * SR);
  // the margins at the gap before note i: {post of i - 1, pre of i}
  auto randLuecke = [&](size_t i) -> std::pair<int64_t, int64_t> {
    const AudioNote& p = liste[i - 1];
    const AudioNote& q = liste[i];
    const int64_t alt = samples(q.qa) - samples(p.qe);
    const int64_t neu = samples(q.a.value_or(q.qa)) - samples(p.e.value_or(p.qe));
    const int64_t g = std::max<int64_t>(0, std::min(alt, neu));
    if (!zeitig[i - 1]) return {0, std::min(PRE, g)};
    if (!zeitig[i]) return {std::min(POST, g), 0};
    if (g >= PRE + POST) return {POST, PRE};
    const int64_t pre = g * PRE / (PRE + POST);
    return {g - pre, pre};
  };
  for (size_t i = 0; i < liste.size(); ++i) {
    const AudioNote& nt = liste[i];
    if (!nt.ton && !nt.a && !nt.e && !nt.vib && !nt.drift) continue;
    Eintrag it;
    it.index = static_cast<int>(i);
    it.vibF = nt.vib.value_or(1.0);
    it.driftF = nt.drift.value_or(1.0);
    if (it.vibF != 1.0 || it.driftF != 1.0) {
      Form fo = zerlege(k, nt);
      if (!fo.drift.empty()) it.form = std::make_shared<const Form>(std::move(fo));
    }
    it.ao = std::clamp<int64_t>(samples(nt.qa), 0, n);
    it.eo = std::clamp<int64_t>(samples(nt.qe), 0, n);
    it.an = nt.a ? samples(*nt.a) : it.ao;
    it.en = nt.e ? samples(*nt.e) : it.eo;
    it.st = nt.ton ? *nt.ton - nt.qton : 0.0;
    it.zeit = it.an != it.ao || it.en != it.eo;
    if (it.eo - it.ao < 8) continue;
    if (it.zeit) {
      it.an = std::clamp<int64_t>(it.an, 0, n);
      it.en = std::clamp<int64_t>(it.en, 0, n);
      if (it.en - it.an < 8) continue;
    } else if (std::fabs(it.st) < 1e-9 && !it.form) {
      continue;
    }
    it.kan = it.an;
    it.ken = it.en;
    if (it.zeit) {
      int64_t v0 = -1, v1 = -1;
      for (int64_t j = (it.ao + HOP - 1) / HOP; j * HOP < it.eo && j < static_cast<int64_t>(k.f0_ct.size()); ++j) {
        if (k.f0_ct[static_cast<size_t>(j)] > 0.0) {
          if (v0 < 0) v0 = j;
          v1 = j;
        }
      }
      int64_t h = 0, t = 0;
      if (v0 >= 0) {
        h = std::max<int64_t>(0, v0 * HOP - it.ao) + static_cast<int64_t>(KOPF_S * SR);
        t = std::max<int64_t>(0, it.eo - v1 * HOP) + static_cast<int64_t>(RAND_FREI_S * SR);
      }
      const int64_t lo = it.eo - it.ao, ln = it.en - it.an;
      int64_t z = h + t;
      if (static_cast<double>(z) > 0.6 * static_cast<double>(lo)) {
        h = static_cast<int64_t>(static_cast<double>(h) * 0.6 * static_cast<double>(lo) / static_cast<double>(z));
        t = static_cast<int64_t>(static_cast<double>(t) * 0.6 * static_cast<double>(lo) / static_cast<double>(z));
        z = h + t;
      }
      if (z > 0) {
        const double f = static_cast<double>(ln) / static_cast<double>(lo);
        double lam = f < 1 ? std::min(1.0, (static_cast<double>(ln) - DEHNUNG_MIN * static_cast<double>(lo)) / (0.75 * static_cast<double>(z)))
                           : std::min(1.0, static_cast<double>(4 * lo - ln) / (3.0 * static_cast<double>(z)));
        lam = std::max(lam, 0.0);
        h = static_cast<int64_t>(static_cast<double>(h) * lam);
        t = static_cast<int64_t>(static_cast<double>(t) * lam);
      }
      const int64_t pre = std::max<int64_t>(0, std::min({i > 0 ? randLuecke(i).second : PRE, it.an, it.ao}));
      const int64_t post = std::max<int64_t>(0, std::min({i + 1 < liste.size() ? randLuecke(i + 1).first : POST, n - it.en, n - it.eo}));
      it.ao -= pre;
      it.an -= pre;
      it.eo += post;
      it.en += post;
      it.H = h + pre;
      it.T = t + post;
    }
    out.push_back(it);
  }
  return out;
}

/// Edits whose regions (union of the old and the new interval) overlap or lie closer than two ramps form one group. False when two edited
/// notes of a group overlap in the new timeline.
bool gruppiere(const std::vector<Eintrag>& items, std::vector<Gruppe>& gr) {
  const int w = rampeSamples();
  int64_t ende = 0;
  for (const Eintrag& it : items) {
    const int64_t a = std::min(it.ao, it.an), e = std::max(it.eo, it.en);
    if (!gr.empty() && a < ende + 2 * w) {
      if (it.kan < gr.back().it.back().ken) return false;   // edited notes overlap (without their release margins)
      gr.back().it.push_back(it);
      ende = std::max(ende, e);
    } else {
      Gruppe g;
      g.it.push_back(it);
      gr.push_back(g);
      ende = e;
    }
  }
  for (Gruppe& g : gr) {
    g.r0 = std::min(g.it.front().ao, g.it.front().an);
    g.r1 = std::max(g.it.front().eo, g.it.front().en);
    for (const Eintrag& it : g.it) { g.r0 = std::min({g.r0, it.ao, it.an}); g.r1 = std::max({g.r1, it.eo, it.en}); }
  }
  return true;
}

/// Semitone shift per sample of a group over [r0, r1): constant per note, raised cosine ramps (at most w samples) at every change; at the
/// outer edges the ramps lie inside the note, between touching notes they are centred.
std::vector<double> rampen(const Gruppe& g, int w) {
  const int64_t nreg = g.r1 - g.r0;
  std::vector<double> st(static_cast<size_t>(nreg), 0.0), stufe(static_cast<size_t>(nreg) + 1, 0.0);
  auto ev = [&](int64_t p0, int64_t p1, double delta) {
    const double nenner = static_cast<double>(std::max<int64_t>(p1 - p0, 1));
    for (int64_t u = std::max(p0, g.r0); u <= std::min(p1, g.r1 - 1); ++u) st[static_cast<size_t>(u - g.r0)] += delta * cosRampe(static_cast<double>(u - p0) / nenner);
    const int64_t von = std::clamp<int64_t>(p1 + 1 - g.r0, 0, nreg);
    stufe[static_cast<size_t>(von)] += delta;   // after the ramp the whole delta stands
  };
  auto breite = [&](const Eintrag& it) { return static_cast<int64_t>(std::max<int64_t>(2, std::min<int64_t>(w, (it.en - it.an) / 4))); };
  const Eintrag* prev = nullptr;
  for (const Eintrag& it : g.it) {
    const int64_t wi = breite(it);
    if (prev && it.an - prev->en <= 1) {
      const int64_t wc = std::min(wi, breite(*prev));
      ev(it.an - wc / 2, it.an - wc / 2 + wc - 1, it.st - prev->st);
    } else {
      if (prev) ev(prev->en - breite(*prev), prev->en - 1, -prev->st);
      ev(it.an, it.an + wi - 1, it.st);
    }
    prev = &it;
  }
  ev(prev->en - breite(*prev), prev->en - 1, -prev->st);
  double lauf = 0.0;
  for (int64_t i = 0; i < nreg; ++i) {
    lauf += stufe[static_cast<size_t>(i)];
    st[static_cast<size_t>(i)] += lauf;
  }
  return st;
}

}  // namespace render_intern

namespace {

using namespace render_intern;

// ------------------------------------------------------------------------------------------------ ranges

void vereinige(Bereiche& b) {
  std::sort(b.begin(), b.end());
  Bereiche o;
  for (const auto& r : b) {
    if (r.second <= r.first) continue;
    if (!o.empty() && r.first <= o.back().second) o.back().second = std::max(o.back().second, r.second);
    else o.push_back(r);
  }
  b = o;
}

bool ueberlappt(const Bereiche& b, int64_t a, int64_t e) {
  for (const auto& r : b) if (a < r.second && r.first < e) return true;
  return false;
}

bool bedeckt(const Bereiche& b, int64_t a, int64_t e) {
  for (const auto& r : b) if (r.first <= a && e <= r.second) return true;
  return false;
}

}  // namespace


// ------------------------------------------------------------------------------------------------ the render

std::variant<RenderErgebnis, Fehler> rendere(const Stereo& quelle, const Kurve& k, const std::vector<AudioNote>& liste, const Stereo* vorher,
                                             const std::set<std::string>* nur, Stereo& aus, Fortschritt* f, const std::vector<AudioNote>* vorherListe) {
  const int64_t n = quelle.frames();
  if (k.frames != n || k.sr != SR || k.hop != HOP || static_cast<int64_t>(k.f0_ct.size()) != frameZahl(n) ||
      static_cast<int64_t>(k.konf.size()) != frameZahl(n))
    return Fehler{"kurve_passt_nicht", "the curve has " + std::to_string(k.frames) + " frames (sr " + std::to_string(k.sr) + ", hop " + std::to_string(k.hop) +
                                           ", " + std::to_string(k.f0_ct.size()) + " values), the source has " + std::to_string(n)};
  if (quelle.r.size() != quelle.l.size()) return Fehler{"datei_kaputt", "the channels of the source differ in length"};
  bool teil = vorher != nullptr && nur != nullptr;
  if (vorher && (vorher->l.size() != quelle.l.size() || vorher->r.size() != quelle.r.size()))
    return Fehler{"vorher_passt_nicht", "the earlier render has " + std::to_string(vorher->frames()) + " frames, the source has " + std::to_string(n)};
  for (const AudioNote& nt : liste) {
    if (nt.formant || nt.gain_db)
      return Fehler{"nicht_unterstuetzt", "note " + nt.id + ": only the targets a, e, ton, vib and drift are rendered in this version"};
  }
  for (const AudioNote& nt : liste) {
    if (!(nt.qe * SR <= static_cast<double>(n + HOP)))
      return Fehler{"noten_ungueltig", "note " + nt.id + " ends after the source"};
  }
  if (teil) {
    for (const std::string& id : *nur) {
      bool da = false;
      for (const AudioNote& nt : liste) da |= nt.id == id;
      if (!da) return Fehler{"argument", "the id " + id + " of --nur is not in the note list"};
    }
  }

  bool zeitZiel = false;
  for (const AudioNote& nt : liste) {
    if (!nt.a && !nt.e) continue;
    zeitZiel = true;
    const double fd = (nt.e.value_or(nt.qe) - nt.a.value_or(nt.qa)) / (nt.qe - nt.qa);
    if (!(fd >= DEHNUNG_MIN - 1e-9 && fd <= DEHNUNG_MAX + 1e-9))
      return Fehler{"noten_dehnung_grenze", "note " + nt.id + ": a note can be stretched to at most 4 times and compressed to a quarter of its detected length"};
  }
  for (size_t i = 1; i < liste.size(); ++i) {
    const AudioNote& p = liste[i - 1];
    const AudioNote& q = liste[i];
    if (p.e.value_or(p.qe) > q.a.value_or(q.qa))
      return Fehler{"noten_ueberlappen", "notes overlap after the edit (end of " + p.id + " is after the start of " + q.id + ")"};
  }

  const std::vector<Eintrag> items = eintraege(liste, n, k);
  std::vector<Gruppe> gruppen;
  if (!gruppiere(items, gruppen)) return Fehler{"noten_ueberlappen", "edited notes overlap in the new timeline"};
  // without the list `vorher` was rendered from, a time target may have left a copy of a note anywhere: render in full
  if (teil && zeitZiel && !vorherListe) teil = false;

  RenderErgebnis erg;
  // the measuring ranges of the edited notes (T13): the middle of the new interval between the head and tail zones
  for (const Eintrag& it : items) {
    const AudioNote& nt = liste[static_cast<size_t>(it.index)];
    const int64_t lo = it.an + std::max<int64_t>(it.H, static_cast<int64_t>(KOPF_S * SR));
    const int64_t hi = it.en - std::max<int64_t>(it.T, static_cast<int64_t>(RAND_FREI_S * SR));
    if (hi - lo >= MESS_MIN) erg.mitten.push_back({nt.id, lo, hi, nt.ton.value_or(nt.qton)});
  }
  Bereiche R;
  if (teil) {
    aus = *vorher;
    const int64_t rand = static_cast<int64_t>(NUR_RAND_S * SR);
    const int64_t pre = static_cast<int64_t>(PRE_S * SR), post = static_cast<int64_t>(POST_S * SR);
    // the range of a note: detected and target interval, the margin, and the release margins of a time edit
    auto bereich = [&](const AudioNote& nt) {
      const bool z = nt.a || nt.e;
      const int64_t a = samples(std::min(nt.qa, nt.a.value_or(nt.qa))) - rand - (z ? pre : 0);
      const int64_t e = samples(std::max(nt.qe, nt.e.value_or(nt.qe))) + rand + (z ? post : 0);
      R.push_back({std::clamp<int64_t>(a, 0, n), std::clamp<int64_t>(e, 0, n)});
    };
    for (const std::string& id : *nur) {
      for (const AudioNote& nt : liste) if (nt.id == id) bereich(nt);
      if (vorherListe) for (const AudioNote& nt : *vorherListe) if (nt.id == id) bereich(nt);
    }
    vereinige(R);
    for (bool wieder = true; wieder;) {   // grow until every edit group that R touches lies inside it
      wieder = false;
      for (const Gruppe& g : gruppen) {
        if (ueberlappt(R, g.r0, g.r1) && !bedeckt(R, g.r0, g.r1)) {
          R.push_back({g.r0, g.r1});
          vereinige(R);
          wieder = true;
        }
      }
    }
    for (const auto& r : R) {
      std::copy(quelle.l.begin() + r.first, quelle.l.begin() + r.second, aus.l.begin() + r.first);
      std::copy(quelle.r.begin() + r.first, quelle.r.begin() + r.second, aus.r.begin() + r.first);
    }
    erg.bereiche = R;
  } else {
    aus = quelle;
  }

  std::vector<const Gruppe*> zu;
  int64_t gesamt = 0;
  for (const Gruppe& g : gruppen) {
    if (g.r1 - g.r0 < 8) continue;
    if (teil && !ueberlappt(R, g.r0, g.r1)) continue;
    zu.push_back(&g);
    gesamt += g.r1 - g.r0;
  }
  if (zu.empty()) return erg;
  if (f) f->stufe(2, "rendern", 0);
  const double mischung = schaetzeMischung(quelle, k, liste);
  if (abbruchAngefordert()) return Fehler{"abbruch", "interrupted"};
  int64_t fertig = 0;
  for (const Gruppe* g : zu) {
    const int64_t w0 = std::max<int64_t>(0, g->r0 - RAND), w1 = std::min<int64_t>(n, g->r1 + RAND);
    bool zeit = false;
    for (const Eintrag& it : g->it) zeit |= it.zeit;
    // note fit (teilton-3): in a pitch edit of a note the detector calls unvoiced in many frames, the periodic frames get their measured pitch
    // before the partial analysis; the curve file and the curve of the vibrato and drift form are not touched
    const Kurve* kg = &k;
    Kurve kfit;
    std::vector<double> mono;   // the mean of the channels around a note, for the gate of the fit
    for (const Eintrag& it : g->it) {
      if (it.zeit || std::fabs(it.st) < 1e-9) continue;
      const AudioNote& nt = liste[static_cast<size_t>(it.index)];
      // the windows of the gate reach 3072 samples past a frame centre; outside the source: zeros
      const int64_t m0 = std::max<int64_t>(0, static_cast<int64_t>(nt.qa * SR) - 3200), m1 = std::min<int64_t>(n, static_cast<int64_t>(nt.qe * SR) + 3200 + HOP);
      if (m1 <= m0) continue;
      mono.resize(static_cast<size_t>(m1 - m0));
      for (int64_t i = m0; i < m1; ++i) mono[static_cast<size_t>(i - m0)] = 0.5 * (static_cast<double>(quelle.l[static_cast<size_t>(i)]) + quelle.r[static_cast<size_t>(i)]);
      if (kg == &k) kfit = k;
      if (fuelleNote(kfit, mono, m0, nt.qa, nt.qe, nt.qton)) kg = &kfit;
    }
    const Teiltoene an = analysiere(quelle, *kg, w0, w1);
    if (abbruchAngefordert() || !(zeit ? rendereGruppeZeit(quelle, an, *g, mischung, aus) : rendereGruppe(quelle, an, *g, mischung, aus)))
      return Fehler{"abbruch", "interrupted"};
    if (!teil) erg.bereiche.push_back({g->r0, g->r1});
    fertig += g->r1 - g->r0;
    if (f) f->stufe(2, "rendern", 100.0 * static_cast<double>(fertig) / static_cast<double>(gesamt));
  }
  return erg;
}

}  // namespace cdj::noten