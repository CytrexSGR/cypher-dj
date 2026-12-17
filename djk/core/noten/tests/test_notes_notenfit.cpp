// Note fit for short low notes (engine `teilton-3`, notenfit.h and the use in `rendere`): a plucked 43 Hz note of 0.4 s with a noise
// transient, which the detector leaves partly unvoiced, is moved over its whole audible duration and ends at the target pitch; a noise burst
// labelled as a note stays untouched where the old rule leaves it (the partials exist only where the curve is voiced); notes the detector
// has mostly voiced get no fit; `kammSalienz` separates a periodic note from noise.
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <variant>
#include <vector>

#include "detector.h"
#include "notenfit.h"
#include "check.h"
#include "render.h"
#include "synth.h"

using namespace cdj::noten;

static const double PI2 = 2.0 * std::acos(-1.0);
static const double TAU_ZUPF = 0.07, RAUSCH_ZUPF = 3.0, TTAU_ZUPF = 0.05;   // decay of the string, level and decay of the transient

/// A plucked string: partials 1..12 with weights 1/k that decay with tau, a 3 ms attack and a noise transient that decays with ttau.
/// The note starts at `a` seconds in a file of `laenge` seconds.
static std::vector<float> gezupft(double midi, double a, double dauer, double tau, double rausch, double ttau, double laenge, uint64_t seed) {
  std::vector<float> x(static_cast<size_t>(std::llround(laenge * SR)), 0.0f);
  const double f = synth::midiHz(midi);
  synth::Zufall z(seed);
  const int64_t n0 = static_cast<int64_t>(std::llround(a * SR));
  for (int64_t i = 0; i < static_cast<int64_t>(dauer * SR); ++i) {
    const double t = static_cast<double>(i) / SR;
    double s = 0;
    for (int k = 1; k <= 12; ++k) s += std::sin(PI2 * f * k * t) / k;
    const double env = std::exp(-t / tau) * std::min(1.0, t / 0.003);
    x[static_cast<size_t>(n0 + i)] = static_cast<float>(0.25 * env * s + 0.25 * rausch * z.normal() * std::exp(-t / ttau));
  }
  return x;
}

static Kurve kurveVon(const std::vector<float>& mono) { return erkenne(mono, SR, nullptr); }

static double stimmhaftAnteil(const Kurve& k, double a, double e) {
  const int64_t i0 = static_cast<int64_t>(std::ceil(a * SR / HOP)), i1 = std::min<int64_t>(static_cast<int64_t>(e * SR / HOP), static_cast<int64_t>(k.f0_ct.size()));
  int64_t v = 0;
  for (int64_t i = i0; i < i1; ++i) v += k.f0_ct[static_cast<size_t>(i)] > 0;
  return static_cast<double>(v) / static_cast<double>(std::max<int64_t>(i1 - i0, 1));
}

/// Median pitch (cents) of [a, b): YIN difference function over one window, minimum within 0.7 to 1.45 periods of the expected pitch.
static double mittlereTonhoehe(const std::vector<float>& x, int64_t a, int64_t b, double erwartet_midi, int64_t schritt) {
  const double fe = synth::midiHz(erwartet_midi), T = SR / fe;
  const int tmin = static_cast<int>(0.7 * T), tmax = static_cast<int>(1.45 * T) + 2;
  const int W = std::max(2048, static_cast<int>(2.5 * T));
  std::vector<double> cts, d(static_cast<size_t>(tmax + 2));
  for (int64_t pos = a; pos + W + tmax + 2 < b; pos += schritt) {
    for (int tau = tmin - 1; tau <= tmax + 1; ++tau) {
      double s = 0;
      for (int j = 0; j < W; ++j) {
        const double df = static_cast<double>(x[static_cast<size_t>(pos + j)]) - x[static_cast<size_t>(pos + j + tau)];
        s += df * df;
      }
      d[static_cast<size_t>(tau)] = s;
    }
    int best = tmin;
    for (int tau = tmin; tau <= tmax; ++tau) if (d[static_cast<size_t>(tau)] < d[static_cast<size_t>(best)]) best = tau;
    const double y0 = d[static_cast<size_t>(best - 1)], y1 = d[static_cast<size_t>(best)], y2 = d[static_cast<size_t>(best + 1)];
    const double den = y0 - 2 * y1 + y2;
    const double tau = best + (den > 0 ? 0.5 * (y0 - y2) / den : 0.0);
    cts.push_back(100.0 * (69.0 + 12.0 * std::log2((SR / tau) / 440.0)));
  }
  if (cts.empty()) return -1;
  std::sort(cts.begin(), cts.end());
  return cts[cts.size() / 2];
}

/// Share of the audible frames of [a, e] (window 512, hop 256; energy within 40 dB of the loudest frame and above -70 dBFS rms) in which the
/// output differs from the source by more than -20 dB re the source (m21_masse.abdeckung).
static double abdeckung(const std::vector<float>& x, const std::vector<float>& y, double a, double e) {
  const int w = 512;
  const int64_t i0 = static_cast<int64_t>(std::llround(a * SR)), i1 = std::min<int64_t>(static_cast<int64_t>(x.size()) - w, std::llround(e * SR));
  std::vector<double> ex, ed;
  for (int64_t c = i0; c < i1; c += 256) {
    double s = 0, d = 0;
    for (int j = 0; j < w; ++j) {
      const double xv = x[static_cast<size_t>(c + j)], dv = static_cast<double>(y[static_cast<size_t>(c + j)]) - xv;
      s += xv * xv;
      d += dv * dv;
    }
    ex.push_back(s);
    ed.push_back(d);
  }
  if (ex.empty()) return 0;
  const double emax = *std::max_element(ex.begin(), ex.end());
  int hoerbar = 0, geaendert = 0;
  for (size_t i = 0; i < ex.size(); ++i) {
    const double rmsDb = 10.0 * std::log10(std::max(ex[i] / w, 1e-30));
    if (!(ex[i] > emax * 1e-4 && rmsDb > -70.0)) continue;
    ++hoerbar;
    if (ed[i] > ex[i] * 1e-2) ++geaendert;
  }
  return hoerbar ? static_cast<double>(geaendert) / hoerbar : 0.0;
}

int main() {
  const double A = 0.4, DAUER = 0.4, MIDI = 29.0;   // 43.65 Hz
  AudioNote note;
  note.id = "t1";
  note.qa = A;
  note.qe = A + DAUER;
  note.qton = MIDI;
  note.p = 0.8;

  // ---- a plucked low note: the transient and the fast decay leave much of it unvoiced in the detector
  {
    const std::vector<float> mono = gezupft(MIDI, A, DAUER, TAU_ZUPF, RAUSCH_ZUPF, TTAU_ZUPF, 1.6, 7);
    const Kurve k = kurveVon(mono);
    const double anteil = stimmhaftAnteil(k, note.qa, note.qe);
    std::printf("plucked 43 Hz note: detector voiced share of the note %.2f (precondition: below 0.6)\n", anteil);
    PRUEF(anteil < 0.6);
    Kurve kf = k;
    std::vector<double> m(mono.begin(), mono.end());
    PRUEF(fuelleNote(kf, m, 0, note.qa, note.qe, note.qton));
    std::printf("plucked 43 Hz note: after the fit the curve is voiced in %.2f of the note\n", stimmhaftAnteil(kf, note.qa, note.qe));
    PRUEF(stimmhaftAnteil(kf, note.qa, note.qe) > 0.99);

    const Stereo x = synth::stereoAusMono(mono);
    AudioNote nt = note;
    nt.ton = 34.0;   // +5
    Stereo aus;
    auto r = rendere(x, k, {nt}, nullptr, nullptr, aus, nullptr);
    PRUEF(std::holds_alternative<RenderErgebnis>(r));
    if (std::holds_alternative<RenderErgebnis>(r)) {
      const double abd = abdeckung(mono, aus.l, note.qa, note.qe);
      const double ct = mittlereTonhoehe(aus.l, static_cast<int64_t>((A + 0.12) * SR), static_cast<int64_t>((A + 0.32) * SR), 34.0, 1777);
      std::printf("plucked 43 Hz note +5: share of the audible duration changed %.3f (limit 0.8), median pitch of the core (0.12 to 0.32 s into the note, after the transient) %.2f ct, target 3400 ct, error %+.2f ct\n",
                  abd, ct, ct - 3400.0);
      PRUEF(abd >= 0.8);
      PRUEF_NAH(ct, 3400.0, 5.0);
    }
  }

  // ---- a noise burst labelled as a note: no fit, nothing changes beyond a neighbourhood of the voiced frames of the curve
  {
    synth::Zufall z(11);
    std::vector<float> mono(static_cast<size_t>(1.6 * SR), 0.0f);
    for (int64_t i = 0; i < static_cast<int64_t>(DAUER * SR); ++i)
      mono[static_cast<size_t>(A * SR) + static_cast<size_t>(i)] = static_cast<float>(0.2 * z.normal() * std::exp(-static_cast<double>(i) / SR / 0.25));
    const Kurve k = kurveVon(mono);
    const double anteil = stimmhaftAnteil(k, note.qa, note.qe);
    std::printf("noise burst: detector voiced share of the note %.2f\n", anteil);
    PRUEF(anteil < 0.6);
    Kurve kf = k;
    std::vector<double> m(mono.begin(), mono.end());
    PRUEF(!fuelleNote(kf, m, 0, note.qa, note.qe, note.qton));
    PRUEF(kf.f0_ct == k.f0_ct);
    const Stereo x = synth::stereoAusMono(mono);
    AudioNote nt = note;
    nt.ton = 34.0;
    Stereo aus;
    auto r = rendere(x, k, {nt}, nullptr, nullptr, aus, nullptr);
    PRUEF(std::holds_alternative<RenderErgebnis>(r));
    // the old rule: partials exist only at voiced frames, interpolated linearly between neighbours, so a sample more than two frames (512)
    // away from every voiced frame centre of the note is the source bit for bit
    int64_t veraendert = 0, ausserhalb = 0;
    for (int64_t i = 0; i < x.frames(); ++i) {
      bool nah = false;
      const int64_t j0 = std::max<int64_t>(0, (i - 600) / HOP), j1 = std::min<int64_t>(static_cast<int64_t>(k.f0_ct.size()) - 1, (i + 600) / HOP);
      for (int64_t j = j0; j <= j1 && !nah; ++j) nah = k.f0_ct[static_cast<size_t>(j)] > 0 && std::llabs(j * HOP - i) <= 2 * HOP + 4 * 48;
      if (nah) continue;
      ++ausserhalb;
      if (aus.l[static_cast<size_t>(i)] != x.l[static_cast<size_t>(i)] || aus.r[static_cast<size_t>(i)] != x.r[static_cast<size_t>(i)]) ++veraendert;
    }
    std::printf("noise burst +5: %lld samples away from the voiced frames, %lld of them changed\n", static_cast<long long>(ausserhalb), static_cast<long long>(veraendert));
    PRUEF(veraendert == 0);
  }

  // ---- a note that the detector has voiced (well over 75 percent) gets no fit, and silence is not periodic
  {
    synth::Ton t;
    t.start_s = A;
    t.dauer_s = DAUER;
    t.midi = MIDI;
    t.teiltoene = 12;
    const std::vector<float> mono = synth::melodie({t}, 1.6);
    Kurve k = kurveVon(mono);
    std::vector<double> m(mono.begin(), mono.end());
    const double anteil = stimmhaftAnteil(k, note.qa, note.qe);
    std::printf("steady 43 Hz note: detector voiced share %.2f\n", anteil);
    Kurve kf = k;
    if (anteil >= 0.75) PRUEF(!fuelleNote(kf, m, 0, note.qa, note.qe, note.qton) && kf.f0_ct == k.f0_ct);
    const std::vector<double> still(static_cast<size_t>(1.6 * SR), 0.0);
    PRUEF(kammSalienz(still, 20000, synth::midiHz(MIDI)) == 0.0);
    PRUEF(kammSalienz(m, static_cast<int64_t>(0.6 * SR), synth::midiHz(MIDI)) > 0.95);   // periodic at its pitch
    PRUEF(kammSalienz(m, static_cast<int64_t>(0.6 * SR), synth::midiHz(MIDI + 3.0)) < 0.8);   // not at a pitch three semitones away
  }

  // ---- the fit follows the real pitch: a plucked note 30 cents above its detected note pitch fills its frames at the measured pitch,
  // not at the note pitch (the first form of the fit put the note pitch there and was 12 to 160 ct off on a real bass)
  {
    const double echt = MIDI + 0.30;
    const std::vector<float> mono = gezupft(echt, A, DAUER, TAU_ZUPF, RAUSCH_ZUPF, TTAU_ZUPF, 1.6, 7);
    const Kurve k = kurveVon(mono);
    Kurve kf = k;
    std::vector<double> m(mono.begin(), mono.end());
    PRUEF(fuelleNote(kf, m, 0, note.qa, note.qe, note.qton));
    std::vector<double> gefuellt;
    for (size_t i = 0; i < k.f0_ct.size(); ++i)
      if (k.f0_ct[i] <= 0.0 && kf.f0_ct[i] > 0.0) gefuellt.push_back(kf.f0_ct[i]);
    PRUEF(gefuellt.size() >= 8);
    std::sort(gefuellt.begin(), gefuellt.end());
    const double med = gefuellt.empty() ? 0.0 : gefuellt[gefuellt.size() / 2];
    std::printf("plucked note 30 ct above the note pitch: %zu frames filled, median %.1f ct (real pitch 2930, note pitch 2900)\n", gefuellt.size(), med);
    PRUEF_NAH(med, echt * 100.0, 8.0);
  }

  // ---- the gate is per frame: a tone for 0.2 s followed by 0.2 s of loud noise inside one note. The tone frames are filled, the noise frames stay
  // unvoiced, and no frame outside the note changes
  {
    std::vector<float> mono = gezupft(MIDI, A, 0.2, 0.2, 0.0, 0.05, 1.6, 7);
    synth::Zufall z(21);
    for (int64_t i = static_cast<int64_t>((A + 0.22) * SR); i < static_cast<int64_t>((A + DAUER) * SR); ++i) mono[static_cast<size_t>(i)] += static_cast<float>(0.3 * z.normal());
    const Kurve k = kurveVon(mono);
    Kurve kf = k;
    std::vector<double> m(mono.begin(), mono.end());
    const bool geaendert = fuelleNote(kf, m, 0, note.qa, note.qe, note.qton);
    const int64_t j0 = static_cast<int64_t>(std::ceil(A * SR / HOP)), jt = static_cast<int64_t>((A + 0.2) * SR / HOP), jn = static_cast<int64_t>((A + 0.28) * SR / HOP), j1 = static_cast<int64_t>((A + DAUER) * SR / HOP);
    int64_t tonGefuellt = 0, tonOffen = 0, rauschGefuellt = 0, aussen = 0;
    for (int64_t j = j0; j < jt; ++j) {
      tonOffen += k.f0_ct[static_cast<size_t>(j)] <= 0.0;
      tonGefuellt += k.f0_ct[static_cast<size_t>(j)] <= 0.0 && kf.f0_ct[static_cast<size_t>(j)] > 0.0;
    }
    for (int64_t j = jn; j < j1; ++j) rauschGefuellt += kf.f0_ct[static_cast<size_t>(j)] > 0.0 && k.f0_ct[static_cast<size_t>(j)] <= 0.0;
    for (size_t j = 0; j < k.f0_ct.size(); ++j)
      if ((static_cast<int64_t>(j) < j0 || static_cast<int64_t>(j) >= j1) && k.f0_ct[j] != kf.f0_ct[j]) ++aussen;
    std::printf("tone then noise in one note: changed %d, tone frames filled %lld of %lld left open by the detector, noise frames filled %lld, frames outside the note changed %lld, detector voiced share %.2f\n",
                geaendert, static_cast<long long>(tonGefuellt), static_cast<long long>(tonOffen), static_cast<long long>(rauschGefuellt), static_cast<long long>(aussen), stimmhaftAnteil(k, note.qa, note.qe));
    PRUEF(stimmhaftAnteil(k, note.qa, note.qe) < 0.75);
    PRUEF(geaendert);
    PRUEF(tonOffen >= 5);                                        // precondition: the detector left a real stretch of the tone open
    PRUEF(tonGefuellt > 0 && 4 * tonGefuellt >= 3 * tonOffen);   // the fit takes at least three quarters of it
    PRUEF(rauschGefuellt == 0);
    PRUEF(aussen == 0);
  }
  PRUEF_ENDE();
}
