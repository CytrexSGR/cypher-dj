// JSON readers of the playback file (feld .. lese_midi), split out of arr_playback.cpp as a pure move.
#include "arr_playback_intern.h"

namespace cdj {
namespace wiedergabe_intern {

const json& feld(const json& o, const char* name, const std::string& wo) {
  if (!o.is_object() || !o.contains(name)) format(wo + name + " fehlt");
  return o.at(name);
}
double zahl(const json& o, const char* name, const std::string& wo) {
  const json& w = feld(o, name, wo);
  if (!w.is_number()) format(wo + name + " ist keine Zahl");
  const double d = w.get<double>();
  if (!std::isfinite(d)) format(wo + name + " nicht endlich");
  return d;
}
int64_t ganz(const json& o, const char* name, const std::string& wo) {
  const json& w = feld(o, name, wo);
  if (!w.is_number_integer()) format(wo + name + " ist keine ganze Zahl");
  return w.get<int64_t>();
}
std::string text(const json& o, const char* name, const std::string& wo) {
  const json& w = feld(o, name, wo);
  if (!w.is_string()) format(wo + name + " ist kein Text");
  return w.get<std::string>();
}

// Groove machines K1 (contract C1): a stream of a machine track. Two passes over the text: the first checks every rule and counts, the second fills the block of exactly
// the needed size, so a refused stream allocates nothing.
ArrMzStrom* lese_mstrom(const json& sj, const std::string& wz, bool bk, int64_t* ereignisse_gesamt) {
  const auto ung = [&](const std::string& m) { throw Abbruch("zellen_ungueltig", wz + m); };
  if (!sj.is_object()) ung("is not an object (a stream or null)");
  const auto zahl_in = [&](const json& w, const std::string& was) {
    if (!w.is_number() || !std::isfinite(w.get<double>())) ung(was + " is not a finite number");
    return w.get<double>();
  };
  const auto ganz_in = [&](const json& w, const std::string& was, int64_t lo, int64_t hi) {
    if (!w.is_number_integer()) ung(was + " is not an integer");
    const int64_t v = w.get<int64_t>();
    if (v < lo || v > hi) ung(was + " " + std::to_string(v) + " outside " + std::to_string(lo) + " to " + std::to_string(hi));
    return v;
  };
  if (!sj.contains("pass_beats")) ung("pass_beats missing");
  const double P = zahl_in(sj.at("pass_beats"), "pass_beats");
  if (P < 0.125 || P > 256.0) ung("pass_beats " + std::to_string(P) + " outside 0.125 to 256");
  // the kit
  int n_kit = 0;
  if (sj.contains("regler")) {
    const json& k = sj.at("regler");
    if (!k.is_array()) ung("regler is not a list");
    if (k.size() > static_cast<size_t>(ARR_MZ_KIT_MAX)) ung("regler: more than " + std::to_string(ARR_MZ_KIT_MAX) + " pairs");
    for (size_t i = 0; i < k.size(); ++i) {
      const std::string w = "regler[" + std::to_string(i) + "]";
      if (!k[i].is_array() || k[i].size() != 2) ung(w + " is not a pair [parameter, value]");
      ganz_in(k[i][0], w + " parameter", 0, bk ? 63 : 7);   // rb338: the RB_PARAMETER order up to tune
      const double v = zahl_in(k[i][1], w + " value");
      if (v < 0.0 || v > 1.0) ung(w + " value outside 0 to 1");
      ++n_kit;
    }
  }
  if (sj.contains("by_beat")) ganz_in(sj.at("by_beat"), "by_beat", 0, 1);
  // one pass: the lists n, f, l. `fuell` is called per event (checked) after the list is validated: pass 0 counts, pass 1 stores
  struct ListeRef {
    const json* l;
    std::string wo;
  };
  std::vector<ListeRef> listen;   // in storage order: einlauf n f l, then schleife[0] n f l, ...
  struct PassForm {
    int idx[3];   // index into `listen`, -1 = absent
  };
  std::vector<PassForm> passes;
  const auto pass_lesen = [&](const json& pj, const std::string& wp) {
    if (!pj.is_object()) ung(wp + " is not an object");
    if (!pj.contains("n")) ung(wp + " has no list n");
    PassForm pf{{-1, -1, -1}};
    int v = 0;
    for (const char* name : {"n", "f", "l"}) {
      if (pj.contains(name)) {
        const json& l = pj.at(name);
        if (!l.is_array()) ung(wp + "." + name + " is not a list");
        pf.idx[v] = static_cast<int>(listen.size());
        listen.push_back({&l, wp + "." + name});
      }
      ++v;
    }
    passes.push_back(pf);
  };
  if (!sj.contains("einlauf")) ung("einlauf missing");
  pass_lesen(sj.at("einlauf"), "einlauf");
  if (!sj.contains("schleife")) ung("schleife missing");
  const json& sl = sj.at("schleife");
  if (!sl.is_array() || sl.empty()) ung("schleife must be a list of 1 to " + std::to_string(ARR_MZ_SCHLEIFE_MAX) + " passes");
  if (sl.size() > static_cast<size_t>(ARR_MZ_SCHLEIFE_MAX)) ung("schleife: more than " + std::to_string(ARR_MZ_SCHLEIFE_MAX) + " passes");
  for (size_t j = 0; j < sl.size(); ++j) pass_lesen(sl[j], "schleife[" + std::to_string(j) + "]");
  // check every list, count events and knob triples
  int64_t n_ev = 0, n_rg = 0;
  for (const ListeRef& lr : listen) {
    const json& l = *lr.l;
    if (l.size() > static_cast<size_t>(ARR_MZ_LISTE_MAX)) ung(lr.wo + ": more than " + std::to_string(ARR_MZ_LISTE_MAX) + " events");
    n_ev += static_cast<int64_t>(l.size());
    if (n_ev > ARR_MZ_STROM_MAX) ung(lr.wo + ": the stream holds more than " + std::to_string(ARR_MZ_STROM_MAX) + " events");
    double vb = -1.0;
    int va = 0;
    for (size_t i = 0; i < l.size(); ++i) {
      const std::string we = lr.wo + "[" + std::to_string(i) + "]";
      const json& e = l[i];
      if (!e.is_array() || (e.size() != 4 && e.size() != 5)) ung(we + " is not [beat, ton, vel, art] or [beat, ton, vel, art, knobs]");
      const double beat = zahl_in(e[0], we + " beat");
      ganz_in(e[1], we + " ton", 0, 127);
      const int64_t art = ganz_in(e[3], we + " art", 0, 2);
      const int64_t vel = ganz_in(e[2], we + " vel", art == 1 ? 1 : 0, art == 1 ? 127 : 0);
      (void)vel;
      if (art == 2 ? !(beat > 0.0 && beat <= P) : !(beat >= 0.0 && (art == 0 ? beat <= P : beat < P)))
        ung(we + " beat " + std::to_string(beat) + " outside the pass (0 <= beat < " + std::to_string(P) + (art == 0 ? ", an off may sit at the pass length" : art == 2 ? "; a late off 0 < beat <= pass length" : "") + ")");
      if (beat < vb || (beat == vb && art < va)) ung(we + " is not in order (beat ascending, at equal beat art 0, 1, 2)");
      vb = beat;
      va = static_cast<int>(art);
      if (e.size() == 5) {
        if (art != 1) ung(we + " knob triples only on a note on (art 1)");
        if (!bk) ung(we + " knob triples only on a Baukasten (bk) track");
        const json& rg = e[4];
        if (!rg.is_array() || rg.empty()) ung(we + " knobs is not a non-empty list of [k, w, rel]");
        if (rg.size() > static_cast<size_t>(ARR_MZ_REGLER_JE)) ung(we + " knobs: more than " + std::to_string(ARR_MZ_REGLER_JE) + " triples");
        for (size_t r = 0; r < rg.size(); ++r) {
          const std::string wr = we + " knobs[" + std::to_string(r) + "]";
          if (!rg[r].is_array() || rg[r].size() != 3) ung(wr + " is not [k, w, rel]");
          ganz_in(rg[r][0], wr + " k", 0, 63);
          const int64_t rel = ganz_in(rg[r][2], wr + " rel", 0, 1);
          const double w = zahl_in(rg[r][1], wr + " w");
          if (rel == 0 ? (w < 0.0 || w > 1.0) : (w < -1.0 || w > 1.0)) ung(wr + " w outside " + (rel == 0 ? "0 to 1" : "-1 to 1"));
          ++n_rg;
        }
      }
    }
  }
  if (ereignisse_gesamt) {
    *ereignisse_gesamt += n_ev;
    if (*ereignisse_gesamt > ARR_MZ_WIEDERGABE_MAX) ung("the playback holds more than " + std::to_string(ARR_MZ_WIEDERGABE_MAX) + " machine events");
  }
  // fill
  ArrMzStrom* s = ArrMzStrom::neu(static_cast<int>(n_ev), static_cast<int>(n_rg));
  try {
    ArrMzEreignis* ev = const_cast<ArrMzEreignis*>(s->ereignisse);
    ArrMzRegler* rg = const_cast<ArrMzRegler*>(s->regler);
    s->pass_beats = P;
    s->by_beat = sj.value("by_beat", 0) != 0;
    s->n_kit = n_kit;
    for (int i = 0; i < n_kit; ++i) {
      const json& k = sj.at("regler")[static_cast<size_t>(i)];
      s->kit[i] = ArrMzKit{static_cast<uint8_t>(k[0].get<int>()), static_cast<float>(k[1].get<double>())};
    }
    int32_t ie = 0, ir = 0;
    std::vector<ArrMzListe> geschrieben(listen.size());
    for (size_t li = 0; li < listen.size(); ++li) {
      const json& l = *listen[li].l;
      geschrieben[li].von = ie;
      geschrieben[li].n = static_cast<int32_t>(l.size());
      for (const json& e : l) {
        ArrMzEreignis& x = ev[ie++];
        x.beat = e[0].get<double>();
        x.ton = static_cast<uint8_t>(e[1].get<int>());
        x.vel = static_cast<uint8_t>(e[2].get<int>());
        x.art = static_cast<uint8_t>(e[3].get<int>());
        x.n_regler = 0;
        x.regler_von = ir;
        if (e.size() == 5) {
          x.n_regler = static_cast<uint8_t>(e[4].size());
          for (const json& r : e[4]) rg[ir++] = ArrMzRegler{static_cast<uint8_t>(r[0].get<int>()), static_cast<uint8_t>(r[2].get<int>()), static_cast<float>(r[1].get<double>())};
        }
      }
    }
    const auto uebernehme = [&](const PassForm& pf, ArrMzPass& dst) {
      for (int v = 0; v < 3; ++v) dst.liste[v] = pf.idx[v] < 0 ? ArrMzListe{} : geschrieben[static_cast<size_t>(pf.idx[v])];
    };
    uebernehme(passes[0], s->einlauf);
    s->n_schleife = static_cast<int32_t>(passes.size() - 1);
    for (size_t j = 1; j < passes.size(); ++j) uebernehme(passes[j], s->schleife[j - 1]);
  } catch (...) {
    ArrMzStrom::frei(s);
    throw;
  }
  return s;
}

// Session view S1b K2 (index 2.2): the keys `rueckwaerts`, `blende`, `scheiben`, `pitch` and `huellen` of one cell into z.karte, z.pitch and z.huellen.
// Every violation is `zellen_ungueltig` and the snapshot is not loaded. `beats` is the cell length of the entry (a one-shot carries it for the slice table
// and the envelope range although ArrZelle::beats stays 0 there). Beats become source frames linearly (frames / beats).
void zelle_erweitern(const json& zj, const std::string& wz, ArrZelle& z, double beats, bool loop, int64_t frames, int64_t modus) {
  const auto ung = [&](const std::string& m) { throw Abbruch("zellen_ungueltig", wz + m); };
  const auto flag = [&](const char* name) {
    if (!zj.contains(name)) return false;
    const json& w = zj.at(name);
    if (w.is_boolean()) return w.get<bool>();
    if (w.is_number_integer() && (w.get<int64_t>() == 0 || w.get<int64_t>() == 1)) return w.get<int64_t>() == 1;
    ung(std::string(name) + " must be 0 or 1");
    return false;
  };
  const auto zahl_in = [&](const json& w, const std::string& was) {
    if (!w.is_number() || !std::isfinite(w.get<double>())) ung(was + " is not a finite number");
    return w.get<double>();
  };
  ZellKarte& k = z.karte;
  k = ZellKarte{};
  k.frames = frames;
  k.kreis = loop;
  k.rueck = flag("rueckwaerts");
  k.blende = flag("blende");
  if (zj.contains("scheiben")) {
    const json& sj = zj.at("scheiben");
    if (!sj.is_array() || sj.empty()) ung("scheiben must be a non-empty list of [start, source slot]");
    if (sj.size() > static_cast<size_t>(ZELL_SCHEIBEN_MAX)) ung("scheiben: more than " + std::to_string(ZELL_SCHEIBEN_MAX) + " slots");
    if (!(beats > 0.0)) ung("scheiben need the cell length in beats (beats > 0)");
    const int n = static_cast<int>(sj.size());
    double letzter = -1.0;
    for (int i = 0; i < n; ++i) {
      const json& e = sj[static_cast<size_t>(i)];
      const std::string wi = "scheiben[" + std::to_string(i) + "] ";
      if (!e.is_array() || e.size() != 2) ung(wi + "is not a pair [start, source slot]");
      const double start = zahl_in(e[0], wi + "start");
      if (!e[1].is_number_integer() || e[1].get<int64_t>() < 0 || e[1].get<int64_t>() >= n) ung(wi + "source slot outside 0 to " + std::to_string(n - 1));
      if (i == 0 ? start != 0.0 : !(start > letzter)) ung(wi + (i == 0 ? "first start must be 0" : "starts must rise"));
      if (!(start < beats)) ung(wi + "start beyond the cell length");
      letzter = start;
      k.g[i] = static_cast<double>(std::llround(start * static_cast<double>(frames) / beats));
      k.s[i] = static_cast<uint8_t>(e[1].get<int64_t>());
    }
    k.g[n] = static_cast<double>(frames);
    for (int i = 0; i < n; ++i)   // every slot is a played slot and a source slot: none shorter than 2 * ARR_NAHT (it would overlap the crossfade of its neighbour)
      if (k.g[i + 1] - k.g[i] < static_cast<double>(ZELL_SLOT_MIN)) ung("scheiben[" + std::to_string(i) + "] shorter than " + std::to_string(ZELL_SLOT_MIN) + " frames");
    k.n = n;
  }
  z.pitch = 1.0;
  if (zj.contains("pitch")) {
    if (!loop || modus != 2) ung("pitch needs a loop cell with keylock (modus 2)");
    const double p = zahl_in(zj.at("pitch"), "pitch");
    if (!(p >= 0.25 - 1e-9 && p <= 4.0 + 1e-9)) ung("pitch outside 24 semitones (0.25 to 4)");
    z.pitch = p;
  }
  z.n_huellen = 0;
  if (zj.contains("huellen")) {
    const json& hj = zj.at("huellen");
    if (!hj.is_array()) ung("huellen is not a list");
    if (hj.size() > static_cast<size_t>(ZELL_HUELLEN_MAX)) ung("huellen: more than " + std::to_string(ZELL_HUELLEN_MAX) + " envelopes");
    for (size_t hi = 0; hi < hj.size(); ++hi) {
      const json& h = hj[hi];
      const std::string wh = "huellen[" + std::to_string(hi) + "] ";
      if (!h.is_object() || !h.contains("art") || !h.at("art").is_string()) ung(wh + "has no art");
      const std::string art = h.at("art").get<std::string>();
      ZellHuelle& hu = z.huellen[hi];
      hu = ZellHuelle{};
      float lo = -200.0f, hi_w = 0.0f;   // gain and sends: dB
      if (art == "gain") {
        hu.art = 2;
      } else if (art == "feld") {
        hu.art = 0;
        if (!h.contains("feld") || !h.at("feld").is_number_integer()) ung(wh + "feld is missing or not an integer");
        const int64_t f = h.at("feld").get<int64_t>();
        bool ok = f == ARR_F_FILTER;
        for (int r = 0; r < ARR_RETURNS; ++r) ok = ok || f == arr_f_send(r);
        if (!ok) ung(wh + "feld is neither the track filter nor a send");
        hu.feld = static_cast<uint8_t>(f);
        if (f == ARR_F_FILTER) { lo = -1.0f; hi_w = 1.0f; }
      } else {
        ung(wh + "art " + art + " unknown (feld or gain)");
      }
      if (!h.contains("punkte") || !h.at("punkte").is_array() || h.at("punkte").empty()) ung(wh + "needs 1 to " + std::to_string(ZELL_PUNKTE_MAX) + " points");
      const json& pj = h.at("punkte");
      if (pj.size() > static_cast<size_t>(ZELL_PUNKTE_MAX)) ung(wh + "more than " + std::to_string(ZELL_PUNKTE_MAX) + " points");
      double vorher = 0.0;
      for (size_t pi = 0; pi < pj.size(); ++pi) {
        const json& p = pj[pi];
        const std::string wp = wh + "punkte[" + std::to_string(pi) + "] ";
        if (!p.is_array() || p.size() != 3) ung(wp + "is not [beat, value, form]");
        const double b = zahl_in(p[0], wp + "beat");
        const double w = zahl_in(p[1], wp + "value");
        if (b < 0.0 || b < vorher || (beats > 0.0 && !(b < beats))) ung(wp + "beat must be rising and inside the cell");
        if (!(w >= lo && w <= hi_w)) ung(wp + "value outside " + std::to_string(lo) + " to " + std::to_string(hi_w));
        if (!p[2].is_number_integer() || p[2].get<int64_t>() < 0 || p[2].get<int64_t>() > 2) ung(wp + "form must be 0, 1 or 2");
        if (pi > 1 && b == vorher && b == hu.p[pi - 2].beat) ung(wp + "three points at one beat");
        vorher = b;
        hu.p[pi] = ArrAutoPunkt{b, static_cast<float>(w), static_cast<uint8_t>(p[2].get<int64_t>())};
      }
      hu.n = static_cast<int>(pj.size());
      for (size_t o = 0; o < hi; ++o)   // one envelope per target (index 2.1)
        if (z.huellen[o].art == hu.art && z.huellen[o].feld == hu.feld) ung(wh + "second envelope for the same target");
      ++z.n_huellen;
    }
  }
}

// D1 Spec 6.14: lexikalisch normalisiert, ohne abschließenden Schrägstrich (Symlinks löst sie nicht auf)
std::string normal(const std::string& p) {
  std::string n = std::filesystem::path(p).lexically_normal().string();
  while (n.size() > 1 && n.back() == '/') n.pop_back();
  return n;
}

// Index des ersten nicht endlichen Werts, −1: alle endlich. Bitweise (Exponent alle Einsen), damit der Vergleich ohne
// Gleitkomma-Ausnahmen und vektorisiert läuft; je 1024 Werte ein Ausstieg.
int64_t erstes_unendliches(const float* x, int64_t n) {
  for (int64_t a = 0; a < n; a += 1024) {
    const int64_t e = std::min<int64_t>(n, a + 1024);
    uint32_t schlecht = 0;
    for (int64_t i = a; i < e; ++i) {
      uint32_t u;
      std::memcpy(&u, x + i, sizeof u);
      schlecht |= static_cast<uint32_t>((u & 0x7f800000u) == 0x7f800000u);
    }
    if (schlecht)
      for (int64_t i = a; i < e; ++i)
        if (!std::isfinite(x[i])) return i;
  }
  return -1;
}

// 1.10 slice 4a/4b: the insert chain of a strip, `chain: [{art: "komp" | "eq" | "saett" | "lim" | "utility" | "bk" | "gate" | "mb" | "trans" | "bild" | "host", slot: 1..pool of the kind, an: bool, latenz: samples (host only), linear: bool (eq only)}, ...]` (at most ARR_KETTE stages,
// optional; an defaults to true). A slot belongs to one stage of the whole playback (the pool is shared): slot_belegt (ARR_INS_ALLE entries, global index) marks the used ones.
bool bk_name_ok(const std::string& n);   // defined below with the graph rules
void lese_kette(const json& o, const std::string& wo, ArrKette& k, bool* slot_belegt, ArrAudioCache& cache, ArrSnapshot& snap) {
  const bool host_da = cache.host_da();
  if (!o.contains("chain")) return;
  const json& ch = o.at("chain");
  if (!ch.is_array()) format(wo + "chain ist keine Liste");
  if (ch.size() > static_cast<size_t>(ARR_KETTE)) format(wo + "chain: kette_voll (more than " + std::to_string(ARR_KETTE) + " stages)");
  for (size_t j = 0; j < ch.size(); ++j) {
    const json& x = ch[j];
    const std::string wx = wo + "chain[" + std::to_string(j) + "].";
    const std::string art = text(x, "art", wx);
    ArrInsArt a = ArrInsArt::leer;
    int pool = 0, versatz = 0;
    if (art == "komp") { a = ArrInsArt::komp; pool = ARR_INS_KOMP; versatz = 0; }
    else if (art == "eq") { a = ArrInsArt::eq; pool = ARR_INS_EQ; versatz = ARR_INS_KOMP; }
    else if (art == "saett") { a = ArrInsArt::saett; pool = ARR_INS_SAETT; versatz = ARR_INS_KOMP + ARR_INS_EQ; }
    else if (art == "lim") { a = ArrInsArt::lim; pool = ARR_INS_LIM; versatz = INS_G_LIM0; }
    else if (art == "utility") { a = ArrInsArt::utility; pool = ARR_INS_UTIL; versatz = INS_G_UTIL0; }   // arr-fx slice 1
    else if (art == "bk") { a = ArrInsArt::bk; pool = ARR_INS_BK; versatz = INS_G_BK0; }   // arr-bk slice 3
    else if (art == "gate") { a = ArrInsArt::gate; pool = ARR_INS_GATE; versatz = INS_G_GATE0; }   // strand 1 slice 4
    else if (art == "mb") { a = ArrInsArt::mb; pool = ARR_INS_MB; versatz = INS_G_MB0; }
    else if (art == "trans") { a = ArrInsArt::trans; pool = ARR_INS_TRANS; versatz = INS_G_TRANS0; }   // strand 5 slice 3
    else if (art == "bild") { a = ArrInsArt::bild; pool = ARR_INS_BILD; versatz = INS_G_BILD0; }
    else if (art == "host") { a = ArrInsArt::host; pool = ARR_INS_HOST; versatz = INS_G_HOST0; }   // plan 1.11 T4
    else format(wx + "art " + art + " unbekannt (art_unbekannt; komp, eq, saett, lim, utility, bk, gate, mb, trans, bild, host)");
    const int64_t sl = ganz(x, "slot", wx);
    if (sl < 1 || sl > pool) format(wx + "slot außerhalb 1 bis " + std::to_string(pool) + " (" + art + (a == ArrInsArt::host ? "; ungueltig: host h is pool instance ins/host/h)" : ")"));
    if (slot_belegt[versatz + sl - 1]) format(wx + "slot " + art + "/" + std::to_string(sl) + " doppelt");
    slot_belegt[versatz + sl - 1] = true;
    bool an = true;
    if (x.contains("an")) {
      if (!x.at("an").is_boolean()) format(wx + "an ist kein Wahrheitswert");
      an = x.at("an").get<bool>();
    }
    ArrSchluessel key;
    if (x.contains("key")) {   // 1.10 slice 5: the structural sidechain key {q: "spur" | "grp" | "ret" | "pm", nr, punkt: "pre" | "post"}; a compressor, (strand 2 task 3.3) a host stage, (strand 5 slice 4) an EQ stage and (strand 13 slice 4) an mb stage have a key
      const json& kj = x.at("key");                       // which strip may listen to which source is the table of arr_schluessel_pruefe(), called once all strips are read
      const std::string wk = wx + "key.";
      if (!kj.is_object()) format(wk + "key ist kein Objekt");
      if (a != ArrInsArt::komp && a != ArrInsArt::host && a != ArrInsArt::eq && a != ArrInsArt::mb) format(wk + "only a komp, eq, mb or host stage has a sidechain key (" + art + ")");   // strand 13 slice 4: mb
      const std::string q = text(kj, "q", wk);
      int nmax = 0;
      bool dj = false, strom = false;
      if (q == "spur") { key.quelle = ARR_SCHL_SPUR; nmax = ARR_SPUREN; }
      else if (q == "grp") { key.quelle = ARR_SCHL_GRP; nmax = ARR_GRUPPEN; }
      else if (q == "ret") { key.quelle = ARR_SCHL_RET; nmax = ARR_RETURNS; }
      else if (q == "pm") key.quelle = ARR_SCHL_PM;   // refused by the table (sidechain_zyklus); the number means nothing
      else if (q == "deck" || q == "erz" || q == "pad") dj = true;   // slice 5 U2b: the DJ inputs; the generated list says which are allowed
      else if (q == "strom") dj = strom = true;   // K4 (D-V3): the stream distributors 1..16; like a DJ input (no pre and post), but every number is a key
      else format(wk + "q " + q + " unbekannt (spur, grp, ret, pm, deck, erz, pad, strom)");
      if (dj) {
        const int64_t kn = ganz(kj, "nr", wk);
        if (strom) {
          if (kn < 1 || kn > PULT_STREAMS) format(wk + "nr außerhalb 1 bis " + std::to_string(PULT_STREAMS) + " (strom)");
        } else if (const uint8_t ant = arr_schluessel_dj_urteil(q, kn); ant != SCHL_JA) {   // erz/2..8, pad/1..2: not available in the block; erz/4: the arrangement's own output
          format(wk + q + "/" + std::to_string(kn) + " cannot be a key (" + SCHL_GRUND[ant] + ")");
        }
        key.quelle = q == "deck" ? ARR_SCHL_DECK : ARR_SCHL_ERZ;
        key.nr = static_cast<uint8_t>(kn);
        key.punkt = ARR_SCHL_POST;   // a DJ input has no pre and post; punkt may be left out, "pre" and "post" are both accepted and mean the same
        if (kj.contains("punkt")) {
          const std::string punkt = text(kj, "punkt", wk);
          if (punkt != "pre" && punkt != "post") format(wk + "punkt " + punkt + " unbekannt (pre, post)");
        }
      } else {
        if (nmax > 0) {
          const int64_t kn = ganz(kj, "nr", wk);
          if (kn < 1 || kn > nmax) format(wk + "nr außerhalb 1 bis " + std::to_string(nmax) + " (" + q + ")");
          key.nr = static_cast<uint8_t>(kn);
        }
        const std::string punkt = text(kj, "punkt", wk);
        if (punkt != "pre" && punkt != "post") format(wk + "punkt " + punkt + " unbekannt (pre, post)");
        key.punkt = punkt == "pre" ? ARR_SCHL_PRE : ARR_SCHL_POST;
        for (const auto& z : SCHL_NUR_ZEILE)   // the generated list of sources that exist only as the row sc (today: track pre; the pair has one writer)
          if (static_cast<int>(key.quelle) - 1 == z[0] && key.punkt == z[1])
            format(wk + "punkt " + punkt + " of " + q + " is the row sc, not a key (the pair has one writer)");
      }
    }
    ArrStufe stufe{a, static_cast<uint8_t>(sl - 1), an, key};
    if (a == ArrInsArt::host) {   // plan 1.11 T4 (D4): the latency of a host stage is structure, `latenz` in samples (the round trip through the host process); a value the rings cannot hold is pdc_zu_lang
      if (!host_da) throw Abbruch("format", wx + "host_fehlt: the effect-host ports of this core are not there (a stage of art host cannot play)");
      const int64_t lz = x.contains("latenz") ? ganz(x, "latenz", wx) : 0;
      if (lz < 0 || lz > 65535) format(wx + "latenz " + std::to_string(lz) + " outside 0 to 65535 samples");
      stufe.latenz = static_cast<uint16_t>(lz);   // 8192 and more is refused by arr_pdc_rechnen (pdc_zu_lang)
    } else if (a == ArrInsArt::bk) {   // arr-bk slice 3: a Baukasten effect graph; built here (loader thread), handed to the callback inside the snapshot
      if (x.contains("latenz")) format(wx + "latenz is measured from the graph (a stage of art bk takes no latenz)");
      const std::string gr = text(x, "graph", wx);
      if (!bk_name_ok(gr)) format(wx + "graph \"" + gr + "\": name must be 1 to 32 characters of [a-z0-9_-]");
      std::snprintf(stufe.graph, sizeof stufe.graph, "%s", gr.c_str());
      std::string grund, meldung;
      int lat = 0;
      const int32_t ref = cache.bk_hole(ARR_BK_INSERT_NR + INS_G_BK0 + static_cast<int>(sl - 1), gr, &stufe.bk, &stufe.bk_gen, grund, meldung, true, INS_LAT_MAX, &lat);
      if (ref < 0 && grund == "bk_graph_fehlt") {   // the graph file is gone (a project from another machine, a graph deleted from the folder): the stage plays dry, the playback loads
        std::fprintf(stderr, "arr: %s%s; the stage passes the signal through (dry)\n", wx.c_str(), meldung.c_str());
        stufe.bk = nullptr;
        stufe.bk_gen = 0;
        lat = 0;
      } else {
        if (ref < 0) throw Abbruch(grund, wx + meldung);
        snap.bk_refs.push_back(ref);
      }
      stufe.latenz = static_cast<uint16_t>(lat);   // the delay compensation counts it like a host stage (arr_pdc.h)
    } else {
      if (x.contains("graph")) format(wx + "graph belongs to a stage of art bk (" + art + ")");
      if (x.contains("latenz")) format(wx + "latenz belongs to a stage of art host (" + art + ")");
    }
    if (x.contains("linear")) {   // strand 13 slice 5 (plan D11): a linear-phase EQ is a property of an eq stage; its latency is the engine's, the page and the delay compensation read it from here
      if (!x.at("linear").is_boolean()) format(wx + "linear ist kein Wahrheitswert");
      if (a != ArrInsArt::eq) format(wx + "linear belongs to a stage of art eq (" + art + ")");
      stufe.linear = x.at("linear").get<bool>();
      if (stufe.linear) stufe.latenz = static_cast<uint16_t>(EQ_LIN_LATENZ);
    }
    k.st[k.n++] = stufe;
  }
}

// 1.10 slice 4c T15: the rack of a strip, `rack: {slot: 1..ARR_RACKS, ziele: [{makro: 0..3, stufe: position in the chain of the strip, param: parameter index of the stage kind, von, bis}, ...]}`
// (optional; only on a strip with a chain; at most ARR_MAKRO_ZIELE targets). A rack slot belongs to one strip of the whole playback; a target (stufe, param) is driven by one macro only
// (one writer per parameter, spec D13). The stage switch (index 0) and the compressor key cannot be mapped. Every refusal names the field and the rule (reason `format`).
void lese_rack(const json& o, const std::string& wo, const ArrKette& k, ArrRack& r, bool* rack_belegt, GliedRoh* roh, bool rack_spur) {
  if (!o.contains("rack")) return;
  const json& rj = o.at("rack");
  const std::string wr = wo + "rack.";
  if (!rj.is_object()) format(wr + "rack ist kein Objekt");
  if (k.n == 0 && !rack_spur) format(wr + "rack_ohne_kette (a rack maps parameters of the stages of the chain; the strip has none)");
  const int64_t sl = ganz(rj, "slot", wr);
  if (sl < 1 || sl > ARR_RACKS) format(wr + "slot außerhalb 1 bis " + std::to_string(ARR_RACKS));
  if (rack_belegt[sl - 1]) format(wr + "slot " + std::to_string(sl) + " doppelt");
  rack_belegt[sl - 1] = true;
  const json& zl = feld(rj, "ziele", wr);
  if (!zl.is_array()) format(wr + "ziele ist keine Liste");
  if (zl.size() > static_cast<size_t>(ARR_MAKRO_ZIELE)) format(wr + "ziele: makro_voll (more than " + std::to_string(ARR_MAKRO_ZIELE) + " targets)");
  const size_t grenze = zl.size();
  bool belegt[ARR_KETTE][INS_PARAM_MAX] = {};
  r.slot = static_cast<int8_t>(sl - 1);
  r.n = 0;
  for (size_t j = 0; j < grenze; ++j) {
    const json& x = zl[j];
    const std::string wx = wr + "ziele[" + std::to_string(j) + "].";
    if (!x.is_object()) format(wx + "kein Objekt");
    if (x.contains("glied")) {   // a member target: remembered here, checked and filled after the members are parsed
      if (!roh) format(wx + "glied: member targets exist only on a rack track strip");
      if (x.contains("stufe")) format(wx + "glied and stufe in one target (an insert target names a stufe, a member target a glied)");
      roh->pos[roh->n++] = j;
      continue;
    }
    const int64_t mk = ganz(x, "makro", wx), st = ganz(x, "stufe", wx), pa = ganz(x, "param", wx);
    if (mk < 0 || mk >= ARR_MAKROS) format(wx + "makro außerhalb 0 bis " + std::to_string(ARR_MAKROS - 1));
    if (st < 0 || st >= k.n) format(wx + "stufe " + std::to_string(st) + " ist nicht in der Kette (" + std::to_string(k.n) + " Stufen)");
    const ArrInsArt art = k.st[st].art;
    if (pa < 0 || pa >= ins_param_zahl(art)) format(wx + "param " + std::to_string(pa) + " außerhalb der Parameter der Stufe");
    if (pa == 0) format(wx + "param 0 (an) kann nicht gemappt werden");
    if (art == ArrInsArt::komp && pa == INS_KOMP_SC) format(wx + "param 9 (sc, der Schlüssel) kann nicht gemappt werden");
    if (art == ArrInsArt::komp && (pa == INS_KOMP_GLUE || pa == INS_KOMP_AUTO)) format(wx + "param " + std::to_string(pa) + " (glue/auto, a switch) cannot be mapped");   // strand 13 slice 1
    if (art == ArrInsArt::eq && pa == INS_EQ_SC) format(wx + "param 85 (sc, der Schlüssel) kann nicht gemappt werden");   // strand 5 slice 4
    if (art == ArrInsArt::mb && pa == INS_MB_SC) format(wx + "param 33 (sc, the key) cannot be mapped");   // strand 13 slice 4
    if (belegt[st][pa]) format(wx + "ziel (stufe " + std::to_string(st) + ", param " + std::to_string(pa) + ") doppelt (ein Parameter hat eine Quelle)");
    belegt[st][pa] = true;
    ArrMakroZiel z;
    z.makro = static_cast<uint8_t>(mk);
    z.stufe = static_cast<uint8_t>(st);
    z.param = static_cast<uint8_t>(pa);
    z.von = static_cast<float>(zahl(x, "von", wx));
    z.bis = static_cast<float>(zahl(x, "bis", wx));
    if (!std::isfinite(z.von) || !std::isfinite(z.bis)) format(wx + "von/bis nicht als float darstellbar");
    r.z[r.n++] = z;
  }
}

// After the members of the rack track `sp` are parsed: the remembered member targets of `o.rack.ziele` become ArrRack::g. A target names a member index below n_glieder
// (and so below ARR_RACK_GLIEDER); a Surge member takes none (makro_ziel_wirt); the parameter index must exist for the device of the member (0..3 RB-338, 8..15 and 17..72 a Baukasten
// graph, 16 the gain of any internal member; a kit takes only 16); von/bis are 0..1 for a device parameter and a knob, -60..+12 dB for the gain; one (member, parameter) has one
// source. The count over n + ng is the limit of the whole table (checked on the list size before this runs).
void lese_glied_ziele(const json& o, const std::string& wo, const ArrSnapshot& snap, const ArrSpur& sp, const GliedRoh& roh, ArrRack& r) {
  if (roh.n == 0) return;
  const json& zl = o.at("rack").at("ziele");
  const std::string wr = wo + "rack.";
  bool belegt[ARR_RACK_GLIEDER][ARR_GLIED_PARAM_N] = {};
  r.ng = 0;
  for (int i = 0; i < roh.n; ++i) {
    const json& x = zl[roh.pos[i]];
    const std::string wx = wr + "ziele[" + std::to_string(roh.pos[i]) + "].";
    const int64_t mk = ganz(x, "makro", wx), gi = ganz(x, "glied", wx), pa = ganz(x, "param", wx);
    if (mk < 0 || mk >= ARR_MAKROS) format(wx + "makro außerhalb 0 bis " + std::to_string(ARR_MAKROS - 1));
    if (gi < 0 || gi >= sp.n_glieder || gi >= ARR_RACK_GLIEDER)
      format(wx + "glied " + std::to_string(gi) + " is not a member of the rack (" + std::to_string(sp.n_glieder) + " members)");
    const ArrGlied& g = sp.glied[gi];
    if (g.art == ArrArt::wirt) format(wx + "glied " + std::to_string(gi) + " is a Surge member: makro_ziel_wirt (a Surge member takes no macro target)");
    const ArrSpur& dev = snap.glied_spur[g.platz - ARR_SPUREN];
    const bool ist_rb = std::strcmp(dev.geraet, "rb338") == 0, ist_bk = std::strcmp(dev.geraet, "bk") == 0;
    const bool gain = pa == ARR_GLIED_PARAM_GAIN_DB;
    const bool erlaubt = gain || (ist_rb && pa >= 0 && pa < ARR_GERAET_PARAMS) || (ist_bk && arr_glied_bk_knopf(static_cast<int>(pa)) >= 0);
    if (!erlaubt)
      format(wx + "param " + std::to_string(pa) + " is not allowed for the " + (ist_rb ? "RB-338" : ist_bk ? "Baukasten" : "kit") + " member " + std::to_string(gi) +
             " (RB-338 0 to 3, Baukasten 8 to 15 and 17 to 72, gain 16)");
    if (belegt[gi][pa]) format(wx + "ziel (glied " + std::to_string(gi) + ", param " + std::to_string(pa) + ") doppelt (ein Parameter hat eine Quelle)");
    belegt[gi][pa] = true;
    ArrGliedZiel z;
    z.makro = static_cast<uint8_t>(mk);
    z.glied = static_cast<uint8_t>(gi);
    z.param = static_cast<uint8_t>(pa);
    const double von = zahl(x, "von", wx), bis = zahl(x, "bis", wx);
    if (!std::isfinite(von) || !std::isfinite(bis)) format(wx + "von/bis nicht als float darstellbar");
    const double lo = gain ? ARR_GLIED_GAIN_DB_MIN : 0.0, hi = gain ? ARR_GLIED_GAIN_DB_MAX : 1.0;
    if (von < lo || von > hi || bis < lo || bis > hi) format(wx + "von/bis outside " + (gain ? "-60 to +12 (dB)" : "0 to 1"));
    z.von = static_cast<float>(von);
    z.bis = static_cast<float>(bis);
    r.g[r.ng++] = z;
  }
}

// The `punkte` of an `auto` lane of a track or of a return or group fader lane: [[beat, wert, form], ...], the checks and the texts as they always were. The points go to the
// end of snap.auto_punkte (reserved in the prescan), the lane gets its target fields, count and pointer. `wl` is the prefix of the lane's texts, `zname` the target name.
void lese_auto_punkte(const json& l, const std::string& wl, const AutoZiel& az, const std::string& zname, bool relativ, ArrSnapshot& snap, ArrAutoLane& lane) {
  const json& pl = feld(l, "punkte", wl);
  if (!pl.is_array() || pl.empty()) format(wl + "punkte is not a non-empty list");
  const size_t p0 = snap.auto_punkte.size();
  for (size_t pi = 0; pi < pl.size(); ++pi) {
    const json& q = pl[pi];
    const std::string wq = wl + "punkte[" + std::to_string(pi) + "]";
    if (!q.is_array() || q.size() != 3) format(wq + " is not [beat, wert, form]");
    if (!q[0].is_number() || !q[1].is_number() || !q[2].is_number_integer()) format(wq + " has a non-number");
    ArrAutoPunkt x{};
    x.beat = q[0].get<double>();
    const double w = q[1].get<double>();
    const int64_t fm = q[2].get<int64_t>();
    if (!std::isfinite(x.beat) || x.beat < 0.0) format(wq + " beat negative or not finite");
    if (relativ ? !(w >= az.rel_min && w <= az.rel_max) : !(w >= az.min && w <= az.max))
      format(wq + " wert outside the " + (relativ ? "relative " : "") + "range of " + zname);
    if (fm < 0 || fm > 2) format(wq + " form outside 0 to 2");
    if (az.nur_sprung && (fm != 2 || (w != 0.0 && w != 1.0))) format(wq + " " + zname + " takes only 0 or 1 with form 2 (jump)");
    x.wert = static_cast<float>(w);
    x.form = static_cast<uint8_t>(fm);
    if (pi > 0 && x.beat < snap.auto_punkte.back().beat) format(wq + " beats fall");
    if (pi > 1 && x.beat == snap.auto_punkte[snap.auto_punkte.size() - 1].beat && x.beat == snap.auto_punkte[snap.auto_punkte.size() - 2].beat)
      format(wq + " three points at one beat");
    snap.auto_punkte.push_back(x);
  }
  lane.ziel = az.ziel;
  lane.param = az.param;
  lane.n = static_cast<int>(pl.size());
  lane.p = snap.auto_punkte.data() + p0;
  lane.relativ = relativ;
}

// The lanes of return or group i, `returns[].auto` / `gruppen[].auto` (only /3): a group takes one fader lane, a return one fader and one pan lane (8E-6, pan -1..1),
// all absolute; everything else is refused. The group texts and the return fader texts stay byte-equal to the first group and return lanes.
void lese_fader_auto(const json& r, const std::string& wr, bool gruppe, int i, ArrSnapshot& snap) {
  if (!r.contains("auto")) return;
  const json& al = r.at("auto");
  if (!al.is_array()) format(wr + "auto is not a list");
  if (gruppe && al.size() > 1) format(wr + "auto: one fader lane per group");
  if (!gruppe && al.size() > 2) format(wr + "auto: one fader and one pan lane per return");
  for (size_t li = 0; li < al.size(); ++li) {
    const json& l = al[li];
    const std::string wl = wr + "auto[" + std::to_string(li) + "].";
    if (!l.is_object()) format(wl + "not an object");
    const std::string zname = text(l, "ziel", wl);
    const bool pan = !gruppe && zname == "pan";
    if (zname != "fader" && !pan) format(wl + "ziel " + zname + (gruppe ? ": a group takes a fader lane only" : ": a return takes a fader or pan lane only"));
    if (l.contains("relativ")) {
      if (!l.at("relativ").is_boolean()) format(wl + "relativ is not a boolean");
      if (l.at("relativ").get<bool>()) format(wl + "a " + (gruppe ? "group" : "return") + " " + zname + " lane is absolute (no relative lane)");
    }
    ArrAutoLane& lane = gruppe ? snap.grp_fader[i] : pan ? snap.ret_pan[i] : snap.ret_fader[i];
    bool& da = gruppe ? snap.grp_fader_da[i] : pan ? snap.ret_pan_da[i] : snap.ret_fader_da[i];
    if (da) format(wl + "ziel " + zname + " twice on one return");   // a group never gets here twice (one lane at most)
    lese_auto_punkte(l, wl, AUTO_ZIELE[pan ? 1 : 0], zname, false, snap, lane);
    da = true;
    ++snap.n_auto_lanes;
  }
}

// 1.12 slice 6: the insert-parameter and rack-macro lanes of a strip, `chain_auto: [{stufe, param, punkte} | {makro, punkte}, ...]` (any strip with a chain, only /2). `stufe`/`param` as in a rack
// target (the position in the chain of the strip, the parameter index of the stage kind: not the stage switch 0, not the compressor key 9, and not on a host stage: its plugin keeps its own
// parameters); `makro` 0..3 drives a macro of the strip's rack (the strip must have one). `punkte` are [beat, wert, form] triples like an `auto` lane; a stage lane value is in the real unit of the
// parameter (finite; ArrInserts clamps it to the row's range), a macro lane value is 0..1. One lane per (stufe, param) and one per macro on a strip; a (stufe, param) that a rack target maps
// is refused (one writer per parameter, spec D13); at most ARR_KLANES_MAX lanes in all strips. The points go behind those of the track lanes into the reserved snapshot vector.
void lese_kette_auto(const json& o, const std::string& wo, int strip, ArrSnapshot& snap) {
  if (!o.contains("chain_auto")) return;
  const json& al = o.at("chain_auto");
  if (!al.is_array()) format(wo + "chain_auto is not a list");
  const ArrKette& k = snap.kette[strip];
  const ArrRack& rk = snap.rack[strip];
  const size_t l0 = static_cast<size_t>(snap.n_klanes);
  for (size_t li = 0; li < al.size(); ++li) {
    const json& l = al[li];
    const std::string wl = wo + "chain_auto[" + std::to_string(li) + "].";
    if (!l.is_object()) format(wl + "not an object");
    if (snap.n_klanes >= ARR_KLANES_MAX) throw Abbruch("zu_gross", "more than " + std::to_string(ARR_KLANES_MAX) + " insert and rack lanes in all strips");
    ArrKettenLane lane{};
    lane.strip = static_cast<uint8_t>(strip);
    if (l.contains("makro")) {
      if (l.contains("stufe") || l.contains("param")) format(wl + "makro and stufe/param in one lane (a stage lane names stufe and param, a macro lane makro)");
      const int64_t mk = ganz(l, "makro", wl);
      if (mk < 0 || mk >= ARR_MAKROS) format(wl + "makro outside 0 to " + std::to_string(ARR_MAKROS - 1));
      if (rk.slot < 0) format(wl + "makro: the strip has no rack");
      for (size_t q = l0; q < static_cast<size_t>(snap.n_klanes); ++q)
        if (snap.klane[q].strip == strip && snap.klane[q].makro == mk) format(wl + "makro " + std::to_string(mk) + " twice on one strip");
      lane.makro = static_cast<int8_t>(mk);
    } else {
      const int64_t st = ganz(l, "stufe", wl), pa = ganz(l, "param", wl);
      if (st < 0 || st >= k.n) format(wl + "stufe " + std::to_string(st) + " is not in the chain (" + std::to_string(k.n) + " stages)");
      const ArrInsArt art = k.st[st].art;
      if (art == ArrInsArt::host) format(wl + "a host stage has no lane parameter (the plugin keeps its parameters)");
      if (pa < 0 || pa >= ins_param_zahl(art)) format(wl + "param " + std::to_string(pa) + " outside the parameters of the stage");
      if (pa == 0) format(wl + "param 0 (an) cannot be automated");
      if (art == ArrInsArt::komp && pa == INS_KOMP_SC) format(wl + "param 9 (sc, the key) cannot be automated");
      if (art == ArrInsArt::komp && (pa == INS_KOMP_GLUE || pa == INS_KOMP_AUTO)) format(wl + "param " + std::to_string(pa) + " (glue/auto, a switch) cannot be automated");   // strand 13 slice 1
      if (art == ArrInsArt::eq && pa == INS_EQ_SC) format(wl + "param 85 (sc, the key) cannot be automated");   // strand 5 slice 4
      if (art == ArrInsArt::mb && pa == INS_MB_SC) format(wl + "param 33 (sc, the key) cannot be automated");   // strand 13 slice 4
      for (size_t q = l0; q < static_cast<size_t>(snap.n_klanes); ++q)
        if (snap.klane[q].strip == strip && snap.klane[q].makro < 0 && snap.klane[q].stufe == st && snap.klane[q].param == pa)
          format(wl + "ziel (stufe " + std::to_string(st) + ", param " + std::to_string(pa) + ") twice on one strip");
      for (int q = 0; q < rk.n; ++q)
        if (rk.z[q].stufe == st && rk.z[q].param == pa)
          format(wl + "ziel (stufe " + std::to_string(st) + ", param " + std::to_string(pa) + ") is mapped by a rack macro (one writer per parameter)");
      lane.stufe = static_cast<uint8_t>(st);
      lane.param = static_cast<uint8_t>(pa);
    }
    const json& pl = feld(l, "punkte", wl);
    if (!pl.is_array() || pl.empty()) format(wl + "punkte is not a non-empty list");
    const size_t p0 = snap.auto_punkte.size();
    for (size_t pi = 0; pi < pl.size(); ++pi) {
      const json& q = pl[pi];
      const std::string wq = wl + "punkte[" + std::to_string(pi) + "]";
      if (!q.is_array() || q.size() != 3) format(wq + " is not [beat, wert, form]");
      if (!q[0].is_number() || !q[1].is_number() || !q[2].is_number_integer()) format(wq + " has a non-number");
      ArrAutoPunkt x{};
      x.beat = q[0].get<double>();
      const double w = q[1].get<double>();
      const int64_t fm = q[2].get<int64_t>();
      if (!std::isfinite(x.beat) || x.beat < 0.0) format(wq + " beat negative or not finite");
      if (!std::isfinite(w) || (lane.makro >= 0 && (w < 0.0 || w > 1.0))) format(wq + " wert " + (lane.makro >= 0 ? "outside 0 to 1" : "not finite"));
      if (!std::isfinite(static_cast<float>(w))) format(wq + " wert not representable as a float");
      if (fm < 0 || fm > 2) format(wq + " form outside 0 to 2");
      x.wert = static_cast<float>(w);
      x.form = static_cast<uint8_t>(fm);
      if (pi > 0 && x.beat < snap.auto_punkte.back().beat) format(wq + " beats fall");
      if (pi > 1 && x.beat == snap.auto_punkte[snap.auto_punkte.size() - 1].beat && x.beat == snap.auto_punkte[snap.auto_punkte.size() - 2].beat)
        format(wq + " three points at one beat");
      snap.auto_punkte.push_back(x);
    }
    lane.n = static_cast<int>(pl.size());
    lane.p = snap.auto_punkte.data() + p0;
    snap.klane[snap.n_klanes++] = lane;
  }
}

// S20: the graph name rule = GRAPH_NAME in ui/graphs.ts = BK_GRAPH_NAME in model.ts = kit_name_ok in net_erz.cpp
bool bk_name_ok(const std::string& n) {
  if (n.empty() || n.size() > 32) return false;
  for (char c : n)
    if (!((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_' || c == '-')) return false;
  return true;
}
// k1..k64, no leading zero (k01 is not a knob)
bool bk_knopf_ok(const std::string& k) {
  if (k.size() < 2 || k.size() > 3 || k[0] != 'k') return false;
  for (size_t i = 1; i < k.size(); ++i)
    if (k[i] < '0' || k[i] > '9') return false;
  if (k[1] == '0') return false;
  const int n = std::atoi(k.c_str() + 1);
  return n >= 1 && n <= BK_KNOEPFE;
}

bool hex64(const std::string& s) {
  if (s.size() != 64) return false;
  for (char c : s)
    if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) return false;
  return true;
}

namespace {
// Strand 7 task 1.2 (plan 2026-11-27 strang7-midi, section 3.2): the playback key `midi` of an instrument track into ArrMidiParam. wm is the field path
// of the object ("spuren[3].midi"); every refusal is `format` and names the field. Every member is optional, at least one stage (akkord, skala, arp,
// velocity, chance) must be there; unknown members are refused, inside a stage too.
void midi_nur(const json& o, const std::string& wm, std::initializer_list<const char*> erlaubt) {
  for (auto it = o.begin(); it != o.end(); ++it) {
    bool ok = false;
    for (const char* e : erlaubt) ok = ok || it.key() == e;
    if (!ok) format(wm + "." + it.key() + ": unknown member");
  }
}
const json& midi_objekt(const json& o, const char* name, const std::string& wm) {
  const json& x = o.at(name);
  if (!x.is_object()) format(wm + "." + name + ": not an object");
  return x;
}
int64_t midi_ganz(const json& o, const char* name, const std::string& wm, int64_t lo, int64_t hi) {
  const json& w = o.at(name);
  if (!w.is_number_integer()) format(wm + "." + name + ": not an integer");
  if (w.is_number_unsigned() && w.get<uint64_t>() > static_cast<uint64_t>(hi)) format(wm + "." + name + ": outside " + std::to_string(lo) + " to " + std::to_string(hi));
  const int64_t v = w.get<int64_t>();
  if (v < lo || v > hi) format(wm + "." + name + ": outside " + std::to_string(lo) + " to " + std::to_string(hi));
  return v;
}
double midi_zahl(const json& o, const char* name, const std::string& wm, double lo, double hi, const char* bereich) {
  const json& w = o.at(name);
  if (!w.is_number()) format(wm + "." + name + ": not a number");
  const double v = w.get<double>();
  if (!(v >= lo && v <= hi)) format(wm + "." + name + ": outside " + bereich);
  return v;
}
}  // namespace
// {"port": 0 | a device port, "channel": 1..16, "transpose": -48..48, "offset_ms": -50..50, "program": -1 | 0..127, "bank": -1 | 0..16383, "cc": [eight of -1 | 0..119]}
void lese_extern(const json& x, const std::string& wx, ArrExtern& e) {
  if (!x.is_object()) format(wx + ": not an object");
  const auto zahl_in = [&](const char* k, int64_t lo, int64_t hi) {
    const int64_t v = ganz(x, k, wx + ".");
    if (v < lo || v > hi) format(wx + "." + k + " outside " + std::to_string(lo) + " to " + std::to_string(hi));
    return v;
  };
  const int64_t port = zahl_in("port", 0, ERZ_MIDI_PORTS);
  bool geraeteport = port == 0;
  for (int d = 0; d < PULT_DEVICE_PORTS_N; ++d) geraeteport = geraeteport || PULT_DEVICE_PORT[d] == port;
  if (!geraeteport) format(wx + ".port is no device port");
  e.port = static_cast<int8_t>(port);
  e.kanal = static_cast<uint8_t>(zahl_in("channel", 1, 16));
  e.transpose = static_cast<int8_t>(zahl_in("transpose", -48, 48));
  const json& off = x.contains("offset_ms") ? x.at("offset_ms") : json(0);
  if (!off.is_number() || !(off.get<double>() >= -50.0 && off.get<double>() <= 50.0)) format(wx + ".offset_ms must be a number from -50 to 50");
  e.versatz = static_cast<int32_t>(std::llround(off.get<double>() * 48.0));
  e.program = static_cast<int16_t>(zahl_in("program", -1, 127));
  e.bank = static_cast<int16_t>(zahl_in("bank", -1, 16383));
  if (!x.contains("cc") || !x.at("cc").is_array() || x.at("cc").size() != 8) format(wx + ".cc must be a list of 8 controller numbers");
  for (size_t i = 0; i < 8; ++i) {
    const json& c = x.at("cc")[i];
    if (!c.is_number_integer() || c.get<int64_t>() < -1 || c.get<int64_t>() > 119) format(wx + ".cc: -1 or 0 to 119");
    e.cc[i] = static_cast<int16_t>(c.get<int64_t>());
  }
  e.an = true;
}

void lese_midi(const json& m, const std::string& wm, ArrMidiParam& p) {
  if (!m.is_object()) format(wm + ": not an object");
  midi_nur(m, wm, {"akkord", "skala", "arp", "velocity", "chance", "saat", "groove"});
  // groove (plan 2026-12-04 midi-groove-stage): swing 50..75 percent, raster 0.25 or 0.5 beats (half a pair), humanise 0..20 ms (stored in samples at 48 kHz),
  // optional art weiss or rosa (pink 1/f draws) and vel 0..30 (velocity move). The object counts as a stage only while it is active (swing above 50, humanise or vel above 0); a neutral one next to another stage loads inactive.
  ArrMidiParam q{};
  if (m.contains("groove")) {
    const std::string wg = wm + ".groove";
    const json& g = midi_objekt(m, "groove", wm);
    midi_nur(g, wg, {"swing", "raster", "humanise", "art", "vel"});   // art ("weiss" or "rosa", absent = weiss) and vel (0..30 velocity steps, absent = 0) are optional
    for (const char* k : {"swing", "raster", "humanise"})
      if (!g.contains(k)) format(wg + "." + k + ": missing");
    const int64_t sw = midi_ganz(g, "swing", wg, 50, 75);
    const double ra = midi_zahl(g, "raster", wg, 0.0, 1.0, "0 to 1");
    if (std::fabs(ra - 0.25) > 1e-6 && std::fabs(ra - 0.5) > 1e-6) format(wg + ".raster: must be 0.25 or 0.5 beats");
    const int64_t hu = midi_ganz(g, "humanise", wg, 0, 20);
    q.swing = static_cast<uint8_t>(sw);
    q.groove_raster = std::fabs(ra - 0.25) <= 1e-6 ? 0.25 : 0.5;
    q.humanise = static_cast<uint16_t>(hu * 48);
    if (g.contains("art")) {
      if (!g.at("art").is_string()) format(wg + ".art: not a string");
      const std::string art = g.at("art").get<std::string>();
      if (art != "weiss" && art != "rosa") format(wg + ".art: must be weiss or rosa");
      q.rosa = art == "rosa";
    }
    const int64_t hv = g.contains("vel") ? midi_ganz(g, "vel", wg, 0, 30) : 0;
    q.humanise_vel = static_cast<uint8_t>(hv);
    q.groove = sw > 50 || hu > 0 || hv > 0;
  }
  if (!m.contains("akkord") && !m.contains("skala") && !m.contains("arp") && !m.contains("velocity") && !m.contains("chance") && !q.groove)
    format(wm + ": no stage (akkord, skala, arp, velocity, chance or groove)");
  if (m.contains("akkord")) {
    const std::string wa = wm + ".akkord";
    const json& a = m.at("akkord");
    if (!a.is_array()) format(wa + ": not a list");
    if (a.empty() || a.size() > static_cast<size_t>(MIDI_AKKORD_MAX)) format(wa + ": needs 1 to " + std::to_string(MIDI_AKKORD_MAX) + " intervals");
    for (size_t i = 0; i < a.size(); ++i) {
      const std::string wi = wa + "[" + std::to_string(i) + "]";
      if (!a[i].is_number_integer()) format(wi + ": not an integer");
      const int64_t v = a[i].get<int64_t>();
      if (v < -24 || v > 24 || v == 0) format(wi + ": must be -24 to 24 and not 0");
      for (int k = 0; k < q.akkord_n; ++k)
        if (q.akkord[k] == v) format(wi + ": interval " + std::to_string(v) + " twice");
      q.akkord[q.akkord_n++] = static_cast<int8_t>(v);
    }
  }
  if (m.contains("skala")) {
    const std::string ws = wm + ".skala";
    const json& s = midi_objekt(m, "skala", wm);
    midi_nur(s, ws, {"maske", "lane"});
    if (!s.contains("maske")) format(ws + ".maske: missing");
    q.skala_maske = static_cast<uint16_t>(midi_ganz(s, "maske", ws, 1, 4095));
    if (s.contains("lane")) {
      if (!s.at("lane").is_boolean()) format(ws + ".lane: not a boolean");
      q.skala_lane = s.at("lane").get<bool>();
    }
  }
  if (m.contains("arp")) {
    const std::string wa = wm + ".arp";
    const json& a = midi_objekt(m, "arp", wm);
    midi_nur(a, wa, {"muster", "rate", "hz", "oktaven", "gate"});
    q.arp = true;
    if (!a.contains("muster") || !a.at("muster").is_string()) format(wa + ".muster: missing or not a text");
    static const char* const MUSTER[] = {"up", "down", "updown", "downup", "played", "random", "chord"};
    const std::string mu = a.at("muster").get<std::string>();
    int mi = -1;
    for (int i = 0; i < 7; ++i)
      if (mu == MUSTER[i]) mi = i;
    if (mi < 0) format(wa + ".muster " + mu + " unknown (up, down, updown, downup, played, random, chord)");
    q.muster = static_cast<ArpMuster>(mi);
    if (a.contains("rate") == a.contains("hz")) format(wa + ": needs exactly one of rate (beats) and hz");
    if (a.contains("rate")) {
      // the sync rates 1/2, 1/4, 1/4T, 1/8, 1/8T, 1/16, 1/16T, 1/32 in beats; the value is snapped to the exact one (the page writes 2/3 as a decimal)
      static const double RATEN[] = {2.0, 1.0, 2.0 / 3.0, 0.5, 1.0 / 3.0, 0.25, 1.0 / 6.0, 0.125};
      if (!a.at("rate").is_number()) format(wa + ".rate: not a number");
      const double r = a.at("rate").get<double>();
      int ri = -1;
      for (int i = 0; i < 8; ++i)
        if (std::fabs(r - RATEN[i]) <= 1e-6) ri = i;
      if (ri < 0) format(wa + ".rate: must be one of 2, 1, 2/3, 0.5, 1/3, 0.25, 1/6, 0.125 beats");
      q.sync = true;
      q.rate_beats = RATEN[ri];
    } else {
      q.sync = false;
      q.rate_hz = midi_zahl(a, "hz", wa, 0.5, 40.0, "0.5 to 40");
    }
    if (a.contains("oktaven")) q.oktaven = static_cast<uint8_t>(midi_ganz(a, "oktaven", wa, 1, 4));
    if (a.contains("gate")) q.gate = static_cast<float>(midi_zahl(a, "gate", wa, 0.05, 1.0, "0.05 to 1"));
  }
  if (m.contains("velocity")) {
    const std::string wv = wm + ".velocity";
    const json& v = midi_objekt(m, "velocity", wm);
    midi_nur(v, wv, {"kurve", "zufall", "fest"});
    q.vel = true;
    if (v.contains("kurve")) q.vel_kurve = static_cast<float>(midi_zahl(v, "kurve", wv, -1.0, 1.0, "-1 to 1"));
    if (v.contains("zufall")) q.vel_zufall = static_cast<uint8_t>(midi_ganz(v, "zufall", wv, 0, 64));
    if (v.contains("fest")) q.vel_fest = static_cast<uint8_t>(midi_ganz(v, "fest", wv, 0, 127));
  }
  if (m.contains("chance")) q.chance = static_cast<uint8_t>(midi_ganz(m, "chance", wm, 0, 100));
  if (m.contains("saat")) q.saat = static_cast<uint32_t>(midi_ganz(m, "saat", wm, 0, 4294967295LL));
  q.an = true;
  p = q;
}

}  // namespace wiedergabe_intern
}  // namespace cdj
