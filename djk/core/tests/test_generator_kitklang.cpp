// 8E-4d T2: kit voices of the Erzeuger (live streams) with the per-event tail codes 2 to 8 (INTERFACES §4.8) and kit.json schema 2.
//   a speed 2 on the 8-frame ramp sound (1..8): 4 output samples, the Catmull-Rom values at frames 0, 2, 4, 6 (the last one with the F50 ramp)
//   b speed -1 on a sound with quiet edges: the frames backwards, bit for bit
//   c halbton 12 on a 1 kHz sine: 2000 Hz +-0.5 % (zero crossings)
//   d cut 3 on two events of the same stream: the first fades out over 240 samples; on two different streams nothing is cut. The fade is the
//     steal fade of the Erzeuger (F16): the old voice has already rendered the block of the onset, its copy fades from the next block on, so
//     its share is 0 from that block start + 240
//   e halten 1 with dauer 0.25 beat: full level up to the hold end, the release (240 samples) from that sample on, then silence
//   f laenge_beats 2 at 120 BPM: the window plays in 48000 samples +-1
//   h a kit swap while a voice plays at rate 1.5: the fade copies 240 output samples and never reads the old kit afterwards (its data poisoned)
//   i a key-follow alias (tasten) plays on a live stream: note 5 of a sound on note 0 at +5 semitones
//   (g: without any tail pair the output is bit-equal to before: the begin/end and ramp cases of test_erzeuger stay green.)
// Mutations: ERZ_SPEED_IGNORIERT (a), ERZ_CHOKE_FREMDER_STROM (d).
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <memory>
#include <vector>

#include "cypherdj/generator.h"
#include "cypherdj/warp_mapping.h"
#include "check.h"

namespace {

constexpr int N = 256;

struct Welt {
  cdj::Karte karte;
  cdj::Erzeuger erz;
  std::vector<float> puffer_l = std::vector<float>(cdj::MIX_KANAELE * N), puffer_r = puffer_l;
  float* l[cdj::MIX_KANAELE];
  float* r[cdj::MIX_KANAELE];
  std::vector<float> aus[2];   // left output of streams 1 and 2 over all blocks
  int64_t s = 0;
  explicit Welt(double bpm) : karte{bpm, 0} {
    for (int k = 0; k < cdj::MIX_KANAELE; ++k) { l[k] = &puffer_l[k * N]; r[k] = &puffer_r[k * N]; }
  }
  void bis(int64_t ende) {
    while (s < ende) {
      std::fill(puffer_l.begin(), puffer_l.end(), 0.0f);
      std::fill(puffer_r.begin(), puffer_r.end(), 0.0f);
      erz.block(karte, s, N, l, r);
      for (int i = 0; i < 2; ++i) aus[i].insert(aus[i].end(), l[i], l[i] + N);
      s += N;
    }
  }
  double jetzt() const { return karte.beat_at((double)s); }
  int64_t smp(double beat) const { return std::llround(karte.sample_at(beat)); }
};

cdj::ErzFenster fenster(int strom, int sendung, double ab, double bis, std::initializer_list<cdj::ErzEv> evs) {
  cdj::ErzFenster f{};
  f.strom = strom;
  f.sendung = sendung;
  f.ab_beat = ab;
  f.bis_beat = bis;
  for (const auto& e : evs) f.ev[f.n++] = e;
  return f;
}

void klang(cdj::Kit& k, int note, const std::vector<float>& m) {
  cdj::KitKlang& kl = k.klang[note];
  kl.frames = (int64_t)m.size();
  kl.ende = kl.frames;
  kl.daten.resize(m.size() * 2);
  for (size_t i = 0; i < m.size(); ++i) kl.daten[2 * i] = kl.daten[2 * i + 1] = m[i];
  ++k.n;
}

std::vector<float> sinus(int64_t n, double hz) {
  std::vector<float> m((size_t)n);
  for (int64_t i = 0; i < n; ++i) m[(size_t)i] = (float)(0.5 * std::sin(2.0 * M_PI * hz * (double)i / 48000.0));
  return m;
}

double nulldurchgang_hz(const std::vector<float>& v, size_t von, size_t bis) {
  size_t erster = 0, letzter = 0;
  int n = 0;
  for (size_t i = von + 1; i < bis && i < v.size(); ++i)
    if ((v[i - 1] < 0.0f) != (v[i] < 0.0f)) {
      if (n == 0) erster = i;
      letzter = i;
      ++n;
    }
  return n > 1 ? 48000.0 * (n - 1) / 2.0 / (double)(letzter - erster) : 0.0;
}

// first and last index with |v| > 1e-9 from von on (-1: none)
std::pair<int64_t, int64_t> spanne(const std::vector<float>& v, int64_t von) {
  int64_t a = -1, b = -1;
  for (int64_t i = von; i < (int64_t)v.size(); ++i)
    if (std::fabs(v[(size_t)i]) > 1e-9f) {
      if (a < 0) a = i;
      b = i;
    }
  return {a, b};
}

}  // namespace

int main() {
  {  // a: speed 2
    cdj::Kit k;
    klang(k, 40, {1, 2, 3, 4, 5, 6, 7, 8});
    Welt w(128.0);
    w.erz.setze_strom(1, &k);
    cdj::ErzEv e{2.0, 40, 1, 1.0f};
    e.speed = 2.0f;
    w.erz.fenster(fenster(1, 1, 0.0, 4.0, {e}), w.jetzt());
    w.bis(3 * 22500);
    const int64_t a = w.smp(2.0);
    const float* d = k.klang[40].daten.data();
    float soll[4], rr;
    for (int i = 0; i < 4; ++i) cdj::warp_lies(d, 8, 2.0 * i, soll[i], rr);
    soll[3] *= 0.5f;   // F50: the loud last frame ramps over min(ERZ_AUS, 4 / 4) = 1 sample
    std::printf("a speed 2: %.4f %.4f %.4f %.4f %.4f (soll %.4f %.4f %.4f %.4f 0)\n", w.aus[0][a], w.aus[0][a + 1], w.aus[0][a + 2], w.aus[0][a + 3],
                w.aus[0][a + 4], soll[0], soll[1], soll[2], soll[3]);
    PRUEF(w.aus[0][a - 1] == 0.0f && w.aus[0][a] == soll[0] && w.aus[0][a + 1] == soll[1] && w.aus[0][a + 2] == soll[2] && w.aus[0][a + 3] == soll[3]);
    PRUEF(w.aus[0][a + 4] == 0.0f);
  }
  {  // b: speed -1, quiet edges (below ERZ_KANTE: no ramp), bit for bit backwards
    cdj::Kit k;
    const std::vector<float> m = {0.0f, 0.1f, 0.2f, 0.3f, 0.4f, 0.5f, 0.6f, 0.0f};
    klang(k, 40, m);
    Welt w(128.0);
    w.erz.setze_strom(1, &k);
    cdj::ErzEv e{2.0, 40, 1, 1.0f};
    e.speed = -1.0f;
    w.erz.fenster(fenster(1, 1, 0.0, 4.0, {e}), w.jetzt());
    w.bis(3 * 22500);
    const int64_t a = w.smp(2.0);
    bool gleich = true;
    for (int i = 0; i < 8; ++i) gleich = gleich && w.aus[0][(size_t)(a + i)] == m[(size_t)(7 - i)];
    std::printf("b speed -1: backwards bit for bit %d\n", gleich);
    PRUEF(gleich && w.aus[0][(size_t)(a + 8)] == 0.0f);
  }
  {  // c: halbton 12
    cdj::Kit k;
    klang(k, 0, sinus(9600, 1000.0));
    Welt w(128.0);
    w.erz.setze_strom(1, &k);
    cdj::ErzEv e{1.0, 0, 1, 1.0f};
    e.halbton = 12.0f;
    w.erz.fenster(fenster(1, 1, 0.0, 4.0, {e}), w.jetzt());
    w.bis(2 * 22500);
    const int64_t a = w.smp(1.0);
    const double hz = nulldurchgang_hz(w.aus[0], (size_t)a + 1000, (size_t)a + 4000);
    const auto sp = spanne(w.aus[0], a);
    std::printf("c halbton 12: %.2f Hz, %lld samples\n", hz, (long long)(sp.second - a + 1));
    PRUEF(std::fabs(hz / 2000.0 - 1.0) < 0.005);
    PRUEF(std::llabs(sp.second - a + 1 - 4800) <= 1);
  }
  {  // d: cut within one stream, not across streams
    cdj::Kit k;
    klang(k, 1, std::vector<float>(48000, 0.25f));
    klang(k, 2, std::vector<float>(48000, 0.5f));
    {
      Welt w(128.0);
      w.erz.setze_strom(1, &k);
      cdj::ErzEv e1{1.0, 1, 1, 1.0f}, e2{1.5, 2, 1, 1.0f};
      e1.cut = 3;
      e2.cut = 3;
      w.erz.fenster(fenster(1, 1, 0.0, 4.0, {e1, e2}), w.jetzt());
      w.bis(3 * 22500);
      const int64_t b = w.smp(1.5);
      const int64_t naechster = (b / N + 1) * N;
      bool nur_neu = true;
      for (int64_t i = naechster + 240; i < b + 5000; ++i) nur_neu = nur_neu && w.aus[0][(size_t)i] == 0.5f;
      float dmax = 0.0f;
      for (int64_t i = b + 1; i < naechster + 260; ++i) dmax = std::fmax(dmax, std::fabs(w.aus[0][(size_t)i] - w.aus[0][(size_t)(i - 1)]));
      std::printf("d cut, same stream: before %.4f, after 240 only the new sound %d, largest step in the fade %.5f\n", w.aus[0][(size_t)(b - 1)], nur_neu, dmax);
      PRUEF(w.aus[0][(size_t)(b - 1)] == 0.25f && nur_neu && dmax < 0.01f);
    }
    {
      Welt w(128.0);
      w.erz.setze_strom(1, &k);
      w.erz.setze_strom(2, &k);
      cdj::ErzEv e1{1.0, 1, 1, 1.0f}, e2{1.5, 2, 1, 1.0f};
      e1.cut = 3;
      e2.cut = 3;
      w.erz.fenster(fenster(1, 1, 0.0, 4.0, {e1}), w.jetzt());
      w.erz.fenster(fenster(2, 1, 0.0, 4.0, {e2}), w.jetzt());
      w.bis(3 * 22500);
      const int64_t b = w.smp(1.5);
      bool bleibt = true;
      for (int64_t i = b - 10; i < b + 5000; ++i) bleibt = bleibt && w.aus[0][(size_t)i] == 0.25f;
      std::printf("d cut, other stream: stream 1 plays on %d, stream 2 at %.4f\n", bleibt, w.aus[1][(size_t)(b + 100)]);
      PRUEF(bleibt && w.aus[1][(size_t)(b + 100)] == 0.5f);
    }
  }
  {  // e: halten until dauer, then the release
    cdj::Kit k;
    klang(k, 3, std::vector<float>(48000, 0.5f));
    Welt w(128.0);
    w.erz.setze_strom(1, &k);
    cdj::ErzEv e{1.0, 3, 1, 1.0f};
    e.dauer = 0.25;
    e.halten = 1;
    w.erz.fenster(fenster(1, 1, 0.0, 4.0, {e}), w.jetzt());
    w.bis(3 * 22500);
    const int64_t a = w.smp(1.0), h = w.smp(1.25);
    bool still = true;
    for (int64_t i = h + 240; i < h + 5000; ++i) still = still && w.aus[0][(size_t)i] == 0.0f;
    std::printf("e halten: at the hold end - 1 %.4f, at it %.4f, 120 in %.4f, silent from +240 %d\n", w.aus[0][(size_t)(h - 1)], w.aus[0][(size_t)h],
                w.aus[0][(size_t)(h + 120)], still);
    PRUEF(w.aus[0][(size_t)a] == 0.5f && w.aus[0][(size_t)(h - 1)] == 0.5f);
    PRUEF(w.aus[0][(size_t)h] < 0.5f && w.aus[0][(size_t)(h + 120)] > 0.2f && w.aus[0][(size_t)(h + 120)] < 0.3f);
    PRUEF(still);
  }
  {  // f: laenge_beats 2 at 120 BPM
    cdj::Kit k;
    klang(k, 7, std::vector<float>(24000, 0.25f));
    Welt w(120.0);
    w.erz.setze_strom(1, &k);
    cdj::ErzEv e{1.0, 7, 1, 1.0f};
    e.laenge_beats = 2.0f;
    w.erz.fenster(fenster(1, 1, 0.0, 8.0, {e}), w.jetzt());
    w.bis(5 * 24000);
    const int64_t a = w.smp(1.0);
    const auto sp = spanne(w.aus[0], a);
    std::printf("f laenge_beats 2 at 120 BPM: %lld samples (48000)\n", (long long)(sp.second - sp.first + 1));
    PRUEF(sp.first == a && std::llabs(sp.second - sp.first + 1 - 48000) <= 1);
  }
  {  // h: kit swap at rate 1.5, the old kit poisoned right after
    cdj::Kit alt, neu;
    klang(alt, 0, sinus(48000, 300.0));
    klang(neu, 0, {0.0f, 0.0f, 0.0f, 0.0f});
    Welt w(128.0);
    w.erz.setze_retire(0);   // rack W1-A: the F11 fade copy of the general path (without a free retire slot); the soft swap itself runs in test_erzeuger_weich
    w.erz.setze_strom(1, &alt);
    cdj::ErzEv e{1.0, 0, 1, 1.0f};
    e.speed = 1.5f;
    w.erz.fenster(fenster(1, 1, 0.0, 8.0, {e}), w.jetzt());
    w.bis(2 * 22500);
    PRUEF(w.erz.stimmen() == 1);
    PRUEF(w.erz.setze_strom(1, &neu) == &alt);
    PRUEF(w.erz.stimmen() == 0 && w.erz.ausklaenge() == 1);
    const int64_t t = w.s;
    std::fill(alt.klang[0].daten.begin(), alt.klang[0].daten.end(), 9.0f);
    w.bis(3 * 22500);
    float m = 0.0f;
    for (int64_t i = t; i < t + 240; ++i) m = std::fmax(m, std::fabs(w.aus[0][(size_t)i]));
    bool still = true;
    for (int64_t i = t + 240; i < t + 2000; ++i) still = still && w.aus[0][(size_t)i] == 0.0f;
    std::printf("h swap at rate 1.5: fade peak %.4f (never the poisoned 9), silent after 240 %d, fade places %d\n", m, still, w.erz.ausklaenge());
    PRUEF(m > 0.05f && m <= 0.5f && still && w.erz.ausklaenge() == 0);
  }
  {  // i: key-follow alias on a live stream
    cdj::Kit k;
    klang(k, 0, sinus(48000, 1000.0));
    k.klang[0].tasten_lo = 0;
    k.klang[0].tasten_hi = 12;
    k.klang[5].quelle = 0;
    k.klang[5].folge = 5.0f;
    Welt w(128.0);
    w.erz.setze_strom(1, &k);
    w.erz.fenster(fenster(1, 1, 0.0, 4.0, {cdj::ErzEv{1.0, 5, 1, 1.0f}}), w.jetzt());
    w.bis(2 * 22500);
    const int64_t a = w.smp(1.0);
    const double hz = nulldurchgang_hz(w.aus[0], (size_t)a + 1000, (size_t)a + 10000), soll = 1000.0 * std::exp2(5.0 / 12.0);
    std::printf("i alias note 5: %.2f Hz (soll %.2f)\n", hz, soll);
    PRUEF(std::fabs(hz / soll - 1.0) < 0.005);
  }
  PRUEF_ENDE();
}
