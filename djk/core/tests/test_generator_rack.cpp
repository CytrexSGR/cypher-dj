// Strudel machine (drum rack), plan 2026-12-16 W2-C: the kit voice start of the Erzeuger with the sound path (kit_klangweg.h), the pad hit and the voice budget.
//   1  pan 0 puts at least 99.9 % of the energy on the left
//   2  cutoff 500 on a noise pad attenuates 4 kHz by at least 18 dB (a per-hit value, and the same value as a pad default)
//   3  gain 2 doubles the peak and nothing clamps before the mixer; velocity 0.5 x gain 2 is level 1; pad gain x hit gain multiplies
//   4  a per-hit value overrides the pad default; the pad default applies without a tail
//   5  the onset sample of a hit with every parameter set is the onset of a hit without (sample accurate)
//   6  a pad hit (Erzeuger::pad) starts a voice at the start of the next block with its velocity and the pad defaults; a hit is a one-shot (hold ends at
//      the window, loop ignored); a stream without a kit, a note without a sound and an invalid stream take it without effect
//   7  a hit without any parameter (pad gesetzt 0, no tail) is the old fast path bit for bit
//   8  nudge: a positive nudge delays the onset sample exact (also past the end of the block), a negative one moves it forward but never before the block
//   9  voice stealing is counted (gestohlen), a pad hit queue that overflows is counted
//  10  decay and sustain of the pad take effect; a loop of a held pattern hit plays on until the hold ends
//  11  the allocation trap (alloc_intercept.h): no allocation, free, lock or sleep in block(), pad() and taste() with every path (taste: a key on a kit stream)
//  12  a late event (release before the block start, a negative nudge longer than the hold) releases a held sound at once, a held loop never runs on
//  13  a waiting voice (nudged onset behind the block): stolen, dropped by a kit swap without a retire slot, kept by a swap with one; none of it sounds wrong
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <memory>
#include <vector>

#include "cypherdj/generator.h"
#include "cypherdj/kit.h"
#include "cypherdj/kit_param_ev.h"
#include "check.h"
#include "alloc_intercept.h"   // last: replaces malloc and relatives. Exactly one translation unit per program includes it.

namespace {

constexpr int N = 128;                 // the quantum of the studio
constexpr double SPB = 22500.0;        // samples per beat at 128 bpm and 48 kHz
using Puffer = std::shared_ptr<const std::vector<float>>;

Puffer konstant(int64_t n, float x) { return std::make_shared<std::vector<float>>((size_t)n * 2, x); }

Puffer rauschen(int64_t n, float amp) {
  auto v = std::make_shared<std::vector<float>>((size_t)n * 2);
  uint32_t z = 987654321u;
  for (int64_t i = 0; i < n; ++i) {
    z = z * 1664525u + 1013904223u;
    const float x = ((float)(z >> 8) / 8388608.0f - 1.0f) * amp;
    (*v)[(size_t)(2 * i)] = (*v)[(size_t)(2 * i + 1)] = x;
  }
  return v;
}

// A kit whose note 0 plays `b` (the pad `p` is its defaults), optionally held.
std::unique_ptr<cdj::Kit> kit_aus(const Puffer& b, const cdj::KitKlangParam& p = {}, bool halten = false) {
  auto k = std::make_unique<cdj::Kit>();
  cdj::KitKlang& kl = k->klang[0];
  kl.name = "x:0";
  kl.frames = (int64_t)(b->size() / 2);
  kl.ende = kl.frames;
  kl.geteilt = b;
  kl.param = p;
  kl.halten = halten;
  k->n = 1;
  return k;
}

cdj::KitKlangParam param(std::initializer_list<std::pair<int, float>> w) {
  cdj::KitKlangParam p;
  for (const auto& x : w) cdj::kit_param_setze(p, x.first, x.second);
  return p;
}

struct Welt {
  cdj::Karte karte{128.0, 0};
  std::unique_ptr<cdj::Erzeuger> erz = std::make_unique<cdj::Erzeuger>();   // several MB: on the heap
  std::vector<float> puffer_l = std::vector<float>(cdj::MIX_KANAELE * N), puffer_r = puffer_l;
  float* l[cdj::MIX_KANAELE];
  float* r[cdj::MIX_KANAELE];
  std::vector<float> aus_l, aus_r;   // stream 1 over all blocks
  int64_t s = 0;
  AbfangZahlen az;
  bool abfang = false;
  Welt() {
    for (int k = 0; k < cdj::MIX_KANAELE; ++k) { l[k] = &puffer_l[k * N]; r[k] = &puffer_r[k * N]; }
    aus_l.reserve(48000);
    aus_r.reserve(48000);
  }
  void block() {
    std::fill(puffer_l.begin(), puffer_l.end(), 0.0f);
    std::fill(puffer_r.begin(), puffer_r.end(), 0.0f);
    if (abfang) abfang_an();
    erz->block(karte, s, N, l, r);
    if (abfang) { abfang_aus(); az += abfang_zahlen(); }
    aus_l.insert(aus_l.end(), l[0], l[0] + N);
    aus_r.insert(aus_r.end(), r[0], r[0] + N);
    s += N;
  }
  void bis(int64_t ende) { while (s < ende) block(); }
  void fenster(std::initializer_list<cdj::ErzEv> evs, int strom = 1) {
    auto f = std::make_unique<cdj::ErzFenster>();
    f->strom = strom;
    f->sendung = 1;
    f->ab_beat = 0.0;
    f->bis_beat = 16.0;
    for (const auto& e : evs) f->ev[f->n++] = e;
    erz->fenster(*f, 0.0);
  }
};

cdj::ErzEv ev_bei(int64_t smp, float vel, double dauer = 0.0) {
  cdj::ErzEv e{(double)smp / SPB, 0, 1, vel};
  e.dauer = dauer;
  return e;
}

int64_t erstes(const std::vector<float>& x, float eps = 0.0f) {
  for (size_t i = 0; i < x.size(); ++i) if (std::fabs(x[i]) > eps) return (int64_t)i;
  return -1;
}

float spitze(const std::vector<float>& v, int64_t von, int64_t bis) {
  float m = 0.0f;
  for (int64_t i = std::max<int64_t>(von, 0); i < bis && i < (int64_t)v.size(); ++i) m = std::fmax(m, std::fabs(v[(size_t)i]));
  return m;
}

double energie(const std::vector<float>& v) {
  double e = 0.0;
  for (float x : v) e += (double)x * x;
  return e;
}

// Goertzel power at hz over v[von, von + n)
double goertzel(const std::vector<float>& v, int64_t von, int64_t n, double hz) {
  const double w = 2.0 * M_PI * hz / 48000.0, c = 2.0 * std::cos(w);
  double s1 = 0.0, s2 = 0.0;
  for (int64_t i = 0; i < n; ++i) {
    const double s0 = (double)v[(size_t)(von + i)] + c * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  return s1 * s1 + s2 * s2 - c * s1 * s2;
}

double band4k(const std::vector<float>& v, int64_t von) {
  double p = 0.0;
  for (int k = 0; k < 20; ++k) p += goertzel(v, von, 8192, 3600.0 + 40.0 * k);
  return p;
}

}  // namespace

int main() {
  using namespace cdj;
  {  // 1) pan 0: the energy is on the left (a per-hit value and a pad default)
    for (int wo = 0; wo < 2; ++wo) {
      Welt w;
      auto kit = kit_aus(konstant(4800, 0.25f), wo ? param({{KP_PAN, 0.0f}}) : KitKlangParam{});
      w.erz->setze_strom(1, kit.get());
      ErzEv e = ev_bei(1000, 1.0f);
      if (!wo) kit_param_setze(e.kp, KP_PAN, 0.0f);
      w.fenster({e});
      w.bis(6000);
      const double el = energie(w.aus_l), er = energie(w.aus_r);
      std::printf("1 pan 0 (%s): left %.4f right %.6f\n", wo ? "pad" : "hit", el, er);
      PRUEF(el > 0.0 && el / (el + er) >= 0.999);
    }
  }
  {  // 2) cutoff 500 on noise: 4 kHz at least 18 dB down
    Welt a, b, c;
    auto kit = kit_aus(rauschen(48000, 0.3f));
    auto kit_pad = kit_aus(rauschen(48000, 0.3f), param({{KP_CUTOFF, 500.0f}}));
    a.erz->setze_strom(1, kit.get());
    b.erz->setze_strom(1, kit.get());
    c.erz->setze_strom(1, kit_pad.get());
    a.fenster({ev_bei(500, 1.0f)});
    ErzEv e = ev_bei(500, 1.0f);
    kit_param_setze(e.kp, KP_CUTOFF, 500.0f);
    b.fenster({e});
    c.fenster({ev_bei(500, 1.0f)});
    a.bis(24000);
    b.bis(24000);
    c.bis(24000);
    const double pa = band4k(a.aus_l, 4000), pb = band4k(b.aus_l, 4000), pc = band4k(c.aus_l, 4000);
    const double db_hit = 10.0 * std::log10(pa / pb), db_pad = 10.0 * std::log10(pa / pc);
    std::printf("2 cutoff 500: 4 kHz down %.1f dB (hit), %.1f dB (pad)\n", db_hit, db_pad);
    PRUEF(pa > 0.0 && pb > 0.0 && db_hit >= 18.0);
    PRUEF(pc > 0.0 && db_pad >= 18.0);
  }
  {  // 3) gain
    {
      Welt w;
      auto kit = kit_aus(konstant(4800, 0.4f));
      w.erz->setze_strom(1, kit.get());
      ErzEv e = ev_bei(500, 1.0f);
      kit_param_setze(e.kp, KP_GAIN, 2.0f);
      w.fenster({e});
      w.bis(3000);
      const float sp = spitze(w.aus_l, 0, 3000);
      std::printf("3 gain 2 on 0.4: peak %.4f\n", (double)sp);
      PRUEF_NAH(sp, 0.8, 1e-5);
    }
    {  // pad gain 2 x hit gain 1.5 = 3: a peak of 1.2 is not clamped
      Welt w;
      auto kit = kit_aus(konstant(4800, 0.4f), param({{KP_GAIN, 2.0f}}));
      w.erz->setze_strom(1, kit.get());
      ErzEv e = ev_bei(500, 1.0f);
      kit_param_setze(e.kp, KP_GAIN, 1.5f);
      w.fenster({e});
      w.bis(3000);
      PRUEF_NAH(spitze(w.aus_l, 0, 3000), 1.2, 1e-5);
    }
    {  // velocity 0.5 x gain 2 = level 1: the sound at its own level
      Welt w;
      auto kit = kit_aus(konstant(4800, 0.4f));
      w.erz->setze_strom(1, kit.get());
      ErzEv e = ev_bei(500, 0.5f);
      kit_param_setze(e.kp, KP_GAIN, 2.0f);
      w.fenster({e});
      w.bis(3000);
      PRUEF_NAH(spitze(w.aus_l, 0, 3000), 0.4, 1e-6);
      PRUEF_NAH(spitze(w.aus_r, 0, 3000), 0.4, 1e-6);
    }
  }
  {  // 4) a hit value overrides the pad default; the pad default applies without a tail
    Welt w;
    auto kit = kit_aus(konstant(4800, 0.25f), param({{KP_PAN, 0.0f}}));
    w.erz->setze_strom(1, kit.get());
    ErzEv rechts = ev_bei(8000, 1.0f);
    kit_param_setze(rechts.kp, KP_PAN, 1.0f);
    w.fenster({ev_bei(500, 1.0f), rechts});   // 0.5 s apart: the first has ended (4800 frames)
    w.bis(16000);
    std::vector<float> l1(w.aus_l.begin(), w.aus_l.begin() + 7000), r1(w.aus_r.begin(), w.aus_r.begin() + 7000);
    std::vector<float> l2(w.aus_l.begin() + 7000, w.aus_l.end()), r2(w.aus_r.begin() + 7000, w.aus_r.end());
    PRUEF(energie(l1) > 0.0 && energie(r1) / energie(l1) < 1e-3);   // pad default: left
    PRUEF(energie(r2) > 0.0 && energie(l2) / energie(r2) < 1e-3);   // per hit: right
  }
  {  // 5) the onset sample with every parameter equals the one without (crush is left out: it quantises the first samples of the click ramp to 0,
     //    so the first non-zero sample comes a few samples late by design; it is tested in 5b by its own threshold; nudge moves the onset by design, case 8)
    Welt a, b;
    auto kit = kit_aus(konstant(4800, 0.5f), {}, true);   // held, so that loop is a valid key
    a.erz->setze_strom(1, kit.get());
    b.erz->setze_strom(1, kit.get());
    ErzEv e = ev_bei(3001, 1.0f, 0.25);
    ErzEv e0 = ev_bei(3001, 1.0f, 0.25);
    int gesetzt = 0;
    for (const auto& x : std::initializer_list<std::pair<int, float>>{
             {KP_PAN, 0.3f}, {KP_CUTOFF, 5000.0f}, {KP_RESONANCE, 5.0f}, {KP_HCUTOFF, 100.0f}, {KP_HRESONANCE, 2.0f}, {KP_BANDF, 3000.0f}, {KP_BANDQ, 2.0f},
             {KP_LPENV, 2.0f}, {KP_LPATTACK, 0.01f}, {KP_LPDECAY, 0.05f}, {KP_LPSUSTAIN, 0.5f}, {KP_LPRELEASE, 0.1f}, {KP_FTYPE, 1.0f},
             {KP_SHAPE, 0.2f}, {KP_DISTORT, 0.1f}, {KP_COARSE, 2.0f}, {KP_DECAY, 0.2f}, {KP_SUSTAIN, 0.5f}, {KP_ROOM, 0.3f}, {KP_DELAY, 0.2f},
             {KP_GAIN, 1.5f}, {KP_ACCELERATE, 0.3f}, {KP_LOOP, 1.0f}, {KP_LOOP_BEGIN, 0.0f}, {KP_LOOP_END, 1.0f}}) {
      kit_param_setze(e.kp, x.first, x.second);
      ++gesetzt;
    }
    PRUEF(gesetzt == KP_ANZAHL - 2);   // every key but crush and nudge
    a.fenster({e0});
    b.fenster({e});
    a.bis(6000);
    b.bis(6000);
    std::printf("5 onset: plain %lld, with %d parameters %lld\n", (long long)erstes(a.aus_l), gesetzt, (long long)erstes(b.aus_l));
    PRUEF(erstes(a.aus_l) == 3001 && erstes(b.aus_l) == 3001);
  }
  {  // 5b) crush: the onset is the same as without crush as soon as the click ramp is above the quantisation step
    Welt a, b;
    auto kit = kit_aus(konstant(4800, 0.5f));
    a.erz->setze_strom(1, kit.get());
    b.erz->setze_strom(1, kit.get());
    ErzEv e = ev_bei(3001, 1.0f);
    kit_param_setze(e.kp, KP_CRUSH, 8.0f);
    a.fenster({ev_bei(3001, 1.0f)});
    b.fenster({e});
    a.bis(6000);
    b.bis(6000);
    const int64_t da = erstes(a.aus_l, 0.02f), db = erstes(b.aus_l, 0.02f);
    std::printf("5b crush onset above 0.02: plain %lld, crushed %lld\n", (long long)da, (long long)db);
    PRUEF(da >= 3001 && db >= da && db - da <= 4);
  }
  {  // 6) a pad hit
    Welt w;
    auto kit = kit_aus(konstant(4800, 0.25f), param({{KP_GAIN, 2.0f}}));
    w.erz->setze_strom(1, kit.get());
    w.bis(3 * N);
    PRUEF(w.erz->stimmen() == 0);
    w.erz->pad(1, 0, 0.5f);   // between two blocks: the voice starts at the first sample of the next block
    w.bis(10000);
    std::printf("6 pad hit: first sample %lld (block start %d), peak %.4f\n", (long long)erstes(w.aus_l), 3 * N, (double)spitze(w.aus_l, 0, 10000));
    PRUEF(erstes(w.aus_l) == 3 * N && erstes(w.aus_r) == 3 * N);
    PRUEF_NAH(spitze(w.aus_l, 0, 10000), 0.25, 1e-6);   // 0.25 x velocity 0.5 x pad gain 2
    PRUEF(w.erz->stimmen() == 0);   // the sound (4800 frames) has ended
    // a hit never plays a second time
    PRUEF(spitze(w.aus_l, 3 * N + 5000, 10000) == 0.0f);
    // no effect: invalid stream, a stream without a kit, a note without a sound, velocity 0 is still a hit with level 0
    Welt n;
    n.erz->setze_strom(1, kit.get());
    n.erz->pad(0, 0, 1.0f);
    n.erz->pad(17, 0, 1.0f);
    n.erz->pad(2, 0, 1.0f);    // stream 2 has no kit
    n.erz->pad(1, 5, 1.0f);    // note 5 has no sound
    n.erz->pad(1, 300, 1.0f);
    n.bis(4 * N);
    PRUEF(n.erz->stimmen() == 0 && erstes(n.aus_l) == -1);
    // a held sound with a loop: the hit plays the window once (the loop is ignored, the hold ends at the window end)
    Welt h;
    auto khalt = kit_aus(konstant(4800, 0.4f), param({{KP_LOOP, 1.0f}}), true);
    h.erz->setze_strom(1, khalt.get());
    h.erz->pad(1, 0, 1.0f);
    h.bis(9000);
    PRUEF(erstes(h.aus_l) == 0);
    PRUEF(h.erz->stimmen() == 0);
    PRUEF(spitze(h.aus_l, 4800 + 300, 9000) == 0.0f);   // nothing after the window plus the release ramp
    PRUEF(spitze(h.aus_l, 2000, 4000) > 0.39f);
  }
  {  // 7) no parameter at all: the old fast path, bit for bit (velocity applied as a float factor, the data untouched)
    auto b = rauschen(4800, 0.5f);
    Welt w;
    auto kit = kit_aus(b);
    w.erz->setze_strom(1, kit.get());
    w.fenster({ev_bei(777, 0.7f)});
    w.bis(6000);
    bool gleich = true;
    for (int64_t i = 0; i < 4800 - 100; ++i)   // the last 96 frames carry the end ramp (F50)
      if (w.aus_l[(size_t)(777 + i)] != (*b)[(size_t)(2 * i)] * 0.7f || w.aus_r[(size_t)(777 + i)] != (*b)[(size_t)(2 * i + 1)] * 0.7f) { gleich = false; break; }
    PRUEF(gleich);
    PRUEF(w.aus_l[776] == 0.0f && w.aus_l[777 + 4800] == 0.0f);
  }
  {  // 8) nudge
    {  // +1 ms = 48 samples, from the pad default and the hit adding up (pad 0.001 + hit 0.001 = 0.002 s = 96 samples)
      Welt w;
      auto kit = kit_aus(konstant(4800, 0.5f), param({{KP_NUDGE, 0.001f}}));
      w.erz->setze_strom(1, kit.get());
      ErzEv e = ev_bei(3000, 1.0f);
      w.fenster({e});
      w.bis(6000);
      PRUEF(erstes(w.aus_l) == 3000 + 48);
      Welt w2;
      w2.erz->setze_strom(1, kit.get());
      kit_param_setze(e.kp, KP_NUDGE, 0.001f);
      w2.fenster({e});
      w2.bis(6000);
      PRUEF(erstes(w2.aus_l) == 3000 + 96);
    }
    {  // +20 ms = 960 samples: the onset lies far behind the block of the event
      Welt w;
      auto kit = kit_aus(konstant(4800, 0.5f));
      w.erz->setze_strom(1, kit.get());
      ErzEv e = ev_bei(3000, 1.0f);
      kit_param_setze(e.kp, KP_NUDGE, 0.02f);
      w.fenster({e});
      w.bis(3840);   // 30 blocks: the onset 3960 is still ahead
      PRUEF(erstes(w.aus_l) == -1);
      w.bis(10000);
      std::printf("8 nudge +20 ms: onset %lld (want %d)\n", (long long)erstes(w.aus_l), 3000 + 960);
      PRUEF(erstes(w.aus_l) == 3000 + 960);
      PRUEF(w.aus_l[3000 + 960 + 4799] != 0.0f && w.aus_l[3000 + 960 + 4800] == 0.0f);   // the whole sound plays
    }
    {  // -1 ms = 48 samples earlier; a nudge that reaches before the start of the block plays at the block start
      Welt w;
      auto kit = kit_aus(konstant(4800, 0.5f));
      w.erz->setze_strom(1, kit.get());
      ErzEv e = ev_bei(3000, 1.0f);   // block 23 spans [2944, 3072): offset 56
      kit_param_setze(e.kp, KP_NUDGE, -0.001f);
      w.fenster({e});
      w.bis(6000);
      PRUEF(erstes(w.aus_l) == 3000 - 48);
      Welt w2;
      w2.erz->setze_strom(1, kit.get());
      ErzEv e2 = ev_bei(3000, 1.0f);
      kit_param_setze(e2.kp, KP_NUDGE, -0.01f);   // -480: before the block start 2944
      w2.fenster({e2});
      w2.bis(6000);
      std::printf("8 nudge -10 ms: onset %lld (block start 2944)\n", (long long)erstes(w2.aus_l));
      PRUEF(erstes(w2.aus_l) == 2944);
    }
  }
  {  // 9) voice stealing is counted (pad hits: a window holds at most ERZ_FENSTER_EV events, fewer than the voices)
    Welt w;
    auto kit = kit_aus(konstant(48000, 0.01f));
    w.erz->setze_strom(1, kit.get());
    for (int i = 0; i < ERZ_STIMMEN + 3; ++i) w.erz->pad(1, 0, 1.0f);
    PRUEF(w.erz->gestohlen() == 0);
    w.bis(2000);
    std::printf("9 stolen: %u of %d voices\n", w.erz->gestohlen(), ERZ_STIMMEN + 3);
    PRUEF(w.erz->gestohlen() == 3 && w.erz->stimmen() == ERZ_STIMMEN);
    // a queue that overflows between two blocks counts the hits it lost
    Welt p;
    p.erz->setze_strom(1, kit.get());
    for (int i = 0; i < ERZ_PAD_EV + 5; ++i) p.erz->pad(1, 0, 0.1f);
    PRUEF(p.erz->pad_verloren() == 5);
    p.bis(3 * N);
    PRUEF(p.erz->stimmen() == ERZ_STIMMEN && p.erz->gestohlen() == (uint32_t)(ERZ_PAD_EV - ERZ_STIMMEN));
  }
  {  // 10) decay and sustain; the loop of a held pattern hit
    {
      Welt w;
      auto kit = kit_aus(konstant(48000, 0.4f), param({{KP_DECAY, 0.01f}, {KP_SUSTAIN, 0.25f}}));
      w.erz->setze_strom(1, kit.get());
      w.fenster({ev_bei(1000, 1.0f)});
      w.bis(8000);
      const float fruehe = spitze(w.aus_l, 1000, 1100), spaet = spitze(w.aus_l, 5000, 5100);
      std::printf("10 decay: level at the start %.3f, after the decay %.3f\n", (double)fruehe, (double)spaet);
      PRUEF(fruehe > 0.2f);
      PRUEF_NAH(spaet, 0.1, 1e-4);   // 0.4 x sustain 0.25
    }
    {
      Welt w;
      auto kit = kit_aus(konstant(4800, 0.4f), param({{KP_LOOP, 1.0f}}), true);
      w.erz->setze_strom(1, kit.get());
      w.fenster({ev_bei(1000, 1.0f, 0.5)});   // holds 0.5 beat = 11250 samples, the window is 4800 long
      w.bis(20000);
      PRUEF(spitze(w.aus_l, 1000 + 9000, 1000 + 9100) > 0.39f);     // looping past the window
      PRUEF(spitze(w.aus_l, 1000 + 11250 + 400, 20000) == 0.0f);    // released at the hold end
    }
  }
  {  // 11) the allocation trap over every path: parameters, pad hit, keys, stealing
    if (ALLOC_ABFANG_VERFUEGBAR) {
      Welt w;
      w.abfang = true;
      auto kit = kit_aus(rauschen(48000, 0.3f), param({{KP_CUTOFF, 800.0f}, {KP_LPENV, 2.0f}, {KP_PAN, 0.2f}, {KP_DECAY, 0.05f}, {KP_ACCELERATE, 0.5f}}));
      w.erz->setze_strom(1, kit.get());
      auto f = std::make_unique<ErzFenster>();
      f->strom = 1; f->sendung = 1; f->ab_beat = 0.0; f->bis_beat = 16.0;
      for (int i = 0; i < ERZ_FENSTER_EV - 4; ++i) {
        ErzEv e = ev_bei(500 + 700 * i, 0.8f);
        kit_param_setze(e.kp, KP_NUDGE, 0.01f * (float)(i % 3));
        kit_param_setze(e.kp, KP_GAIN, 1.2f);
        f->ev[f->n++] = e;
      }
      w.erz->fenster(*f, 0.0);
      w.bis(46000);
      abfang_an();
      for (int i = 0; i < ERZ_STIMMEN + 4; ++i) w.erz->pad(1, 0, 0.5f);   // more than ERZ_STIMMEN in one block: steals
      abfang_aus();
      w.az += abfang_zahlen();
      w.erz->tasten_ziel(1);   // a key on a kit stream that is the key target is a pad hit
      abfang_an();
      w.erz->taste(0, 100, true, w.s + N);
      w.erz->taste(0, 0, false, w.s + 2 * N);
      w.erz->taste(0, 90, true, w.s + 3 * N);
      abfang_aus();
      w.az += abfang_zahlen();
      const uint32_t vorher = w.erz->gestohlen();
      w.bis(50000);
      PRUEF(w.erz->pad_verloren() == 0 && w.erz->gestohlen() >= vorher);
      std::printf("11 trap: allocations %ld, frees %ld, locks %ld, sleeps %ld\n", w.az.alloc, w.az.frei, w.az.sperren, w.az.schlafen);
      PRUEF(w.az.summe() == 0);
      PRUEF(w.erz->gestohlen() >= 2);
    } else {
      std::printf("11 trap: skipped (sanitizer build)\n");
    }
  }
  {  // 12) a late event: the end of the hold lies before the onset. It releases at once (clamped to 0), never "unknown"; a loop does not run on
    auto kit = kit_aus(konstant(4800, 0.4f), param({{KP_LOOP, 1.0f}}), true);
    {  // the hold (0.001 beat = 22 samples) ends 480 samples before the block start of the event: 1000 + 22 - 480 < 896
      Welt w;
      w.erz->setze_strom(1, kit.get());
      ErzEv e = ev_bei(1000, 1.0f, 0.001);
      kit_param_setze(e.kp, KP_NUDGE, -0.01f);
      w.fenster({e});
      w.bis(20000);
      std::printf("12 late release: voices %d, peak after the block %.4f\n", w.erz->stimmen(), (double)spitze(w.aus_l, 1500, 20000));
      PRUEF(erstes(w.aus_l) == 896);   // the onset is clamped to the block start
      PRUEF(w.erz->stimmen() == 0);
      PRUEF(spitze(w.aus_l, 1500, 20000) == 0.0f);   // released at once: a few hundred samples of ramp at most, never a loop to the end of the run
    }
    {  // the same without the nudge: the hold of 22 samples, then the release ramp, and silence
      Welt w;
      w.erz->setze_strom(1, kit.get());
      w.fenster({ev_bei(1000, 1.0f, 0.001)});
      w.bis(20000);
      PRUEF(erstes(w.aus_l) == 1000 && w.erz->stimmen() == 0);
      PRUEF(spitze(w.aus_l, 1500, 20000) == 0.0f);
    }
    {  // the sound path: the filter envelope of such a hit also gets its release (the voice ends, nothing hangs)
      Welt w;
      auto k2 = kit_aus(konstant(4800, 0.4f), param({{KP_LOOP, 1.0f}, {KP_CUTOFF, 800.0f}, {KP_LPENV, 2.0f}}), true);
      w.erz->setze_strom(1, k2.get());
      ErzEv e = ev_bei(1000, 1.0f, 0.001);
      kit_param_setze(e.kp, KP_NUDGE, -0.01f);
      w.fenster({e});
      w.bis(20000);
      PRUEF(w.erz->stimmen() == 0 && spitze(w.aus_l, 2500, 20000) == 0.0f);
    }
  }
  {  // 13) a waiting voice: its onset (nudge +0.5 s = 24000 samples) is far behind the block of its event
    auto kit_zwei = [](float a0) {   // note 0 loud (the waiting one), note 1 faint (the filler)
      auto k = kit_aus(konstant(48000, a0));
      cdj::KitKlang& kl = k->klang[1];
      kl.name = "x:1";
      kl.frames = 48000;
      kl.ende = kl.frames;
      kl.geteilt = konstant(48000, 0.0005f);
      k->n = 2;
      return k;
    };
    {  // stolen as the oldest: the waiting voice is dropped, never sounds, and the count says so
      Welt w;
      auto kit = kit_zwei(0.9f);
      w.erz->setze_strom(1, kit.get());
      ErzEv e = ev_bei(500, 1.0f);
      kit_param_setze(e.kp, KP_NUDGE, 0.5f);
      w.fenster({e});
      w.bis(1000);
      PRUEF(w.erz->stimmen() == 1 && erstes(w.aus_l) == -1);
      for (int i = 0; i < ERZ_STIMMEN; ++i) w.erz->pad(1, 1, 1.0f);   // the last one finds no free voice: the oldest (the waiting one) goes
      w.bis(40000);
      std::printf("13 steal: stolen %u, peak %.4f (the waiting note would be 0.9)\n", w.erz->gestohlen(), (double)spitze(w.aus_l, 0, 40000));
      PRUEF(w.erz->gestohlen() == 1);
      PRUEF(spitze(w.aus_l, 0, 40000) < 0.5f && spitze(w.aus_l, 0, 40000) > 0.0f);   // only the fillers sound
    }
    {  // a kit swap without a retire slot: the waiting voice reads the old kit, so it is dropped (the old kit comes back to the caller)
      Welt w;
      auto alt = kit_zwei(0.9f), neu = kit_zwei(0.9f);
      w.erz->setze_retire(0);
      w.erz->setze_strom(1, alt.get());
      ErzEv e = ev_bei(500, 1.0f);
      kit_param_setze(e.kp, KP_NUDGE, 0.5f);
      w.fenster({e});
      w.bis(1000);
      PRUEF(w.erz->stimmen() == 1);
      PRUEF(w.erz->setze_strom(1, neu.get()) == alt.get());
      PRUEF(w.erz->stimmen() == 0);
      w.bis(40000);
      PRUEF(erstes(w.aus_l) == -1 && w.erz->ausklaenge() == 0);   // no fade copy of a voice that never sounded
    }
    {  // a swap with a retire slot: the waiting voice keeps its old kit, starts exactly at its onset, then the old kit goes back
      Welt w;
      auto alt = kit_zwei(0.9f), neu = kit_zwei(0.9f);
      w.erz->setze_strom(1, alt.get());
      ErzEv e = ev_bei(500, 1.0f);
      kit_param_setze(e.kp, KP_NUDGE, 0.5f);
      w.fenster({e});
      w.bis(1000);
      PRUEF(w.erz->setze_strom(1, neu.get()) == nullptr && w.erz->retire_belegt() == 1);
      w.bis(24000 + 600);
      PRUEF(erstes(w.aus_l) == 500 + 24000);
      PRUEF(w.erz->retire_belegt() == 1);
      w.bis(24000 + 500 + 48000 + 2 * N);
      std::printf("13 swap: onset %lld, retired kits at the end %d\n", (long long)erstes(w.aus_l), w.erz->retire_belegt());
      PRUEF(w.erz->stimmen() == 0 && w.erz->retire_belegt() == 0);
    }
  }
  PRUEF_ENDE();
}
