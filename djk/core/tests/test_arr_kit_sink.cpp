// Package 1.9 U1b (T1.5): a Kit as the sink of an internal project track (arr_kit_sink.h).
//   a onset sample exact (AK-K1 at unit level): the repo test kit kit_impuls (one impulse, 1.0 on frame 0) through the arrangement, 12 notes
//     on 16ths: every impulse lies on the sample of its note, at three block sizes
//   b velocity (AK-K3): vel 127 and vel 64 on the same sound, peak ratio 64/127 within 0.01 dB; a note off changes nothing
//   c steal (AK-K4): 17 overlapping notes, the 17th ends the OLDEST voice in a 5 ms fade (no step beyond the input step), 16 voices sound
//   d start rule (AK-K5): a transport start while a long sound plays gives, from the start on, bit for bit the output of a sink that was idle
//     (d1 the sink alone, where only the clear of the start can end the sound; d2 through the arrangement, where the stop of the old run also
//     lets the voices fade out by all-notes-off, so the result is the same with or without the clear: the end-to-end control of AK-K5)
//   e no allocation in note/block/all-off/start/kit change (AK-G2) with a counting operator new and a positive control
//   f nutzt(): true while a Kit is played or faded, false once it is let go, never false while the swap block still reads the old Kit
//     (f1 between blocks, f2 a reader thread against the swap block, with the sound data of the old Kit poisoned the moment nutzt says no)
//   g negative control: a track without notes outputs exact zeros; a track that is not a kit track stays silent and unused
//   h change of Kit: the old voices fade out linearly over one block, the new Kit plays its note, then exact silence of the old one
//   8E-4d T1 (kit.json schema 2):
//   i pitch: a 1 kHz sine with halbton 12 plays at 2000 Hz (+-0.5 %) and lasts frames/2 (+-1)
//   j choke: a second sound of group 1 at 4800 fades the first out within 240 samples, no step above the input step
//   k halten: a held sound with release_ms 10 and a note off at 2400 is silent from 2400 + 480 on
//   l window: start 4800, ende 9600 plays exactly the source frames 4800..9599, bit for bit (rate 1, fast path)
//   m no allocation in note/block with rate != 1
//   n a held sound whose window ends before its note off (or less than the release before it) ends with a ramp, no click at the window end
//   Rack W2-F (schema 3 pad defaults in the arrangement sink, static values only):
//   o parity: a pad with pan, filters, filter envelope, drive, amp decay and gain sounds sample for sample (1e-6) like the stream chain
//     (KitEinsatz -> KitLeser + kit_leser_erweitern -> KitKlangweg, which is what the Erzeuger starts), at blocks of 256 and 61
//   p a held pad with a loop and a filter envelope releases at the note off like the chain; a pad with accelerate, crush and coarse likewise
//   q a pad that carries only room, delay and nudge (no chain stage) reads on the old fast path, bit for bit as a pad without schema 3 keys
//   r a pad with pan 0 puts the whole signal on the left, a cutoff attenuates the highs, gain 2 doubles the level (velocity 127), velocity
//     64 halves it before the chain (gain x velocity as at the stream)
//   t a schema 3 kit.json through lade_kit (pan, cutoff, gain on a pad) reaches the sink: it sounds like the chain, right channel silent for pan 0
//   s no allocation with schema 3 voices (steals, choke, offs, fading voices with the chain), no NaN or Inf
// Mutations: ARR_KIT_BLOCKANFANG (a), ARR_KIT_RAUB_JUENGSTE (c), ARR_KIT_START_OHNE_LEEREN (d), ARR_KIT_NUTZT_FALSCH (f2),
// ARR_KIT_OHNE_TONHOEHE (i), ARR_KIT_OHNE_CHOKE (j), ARR_KIT_HALTEN_IGNORIERT (k).
#include <atomic>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <memory>
#include <new>
#include <string>
#include <thread>
#include <vector>

#include <unistd.h>

#include "arr_build.h"
#include "cypherdj/arr_kit_sink.h"
#include "cypherdj/kit.h"
#include "cypherdj/kit_klangweg.h"
#include "check.h"

using namespace arrtest;
using cdj::ArrArt;

// allocation guard (AK-G2): counts every operator new while a watch window is open
static std::atomic<bool> g_waechter{false};
static std::atomic<long> g_allokationen{0};
void* operator new(std::size_t n) {
  if (g_waechter.load(std::memory_order_relaxed)) g_allokationen.fetch_add(1, std::memory_order_relaxed);
  void* p = std::malloc(n ? n : 1);
  if (!p) throw std::bad_alloc();
  return p;
}
void operator delete(void* p) noexcept { std::free(p); }
void operator delete(void* p, std::size_t) noexcept { std::free(p); }

namespace {

const std::string KITS = std::string(CYPHERDJ_DJK) + "/core/tests/data/kits";   // repo test kits of U0 T0.4

// A synthetic Kit: sound i is the constant (i + 1) * einheit on both channels, frames long (a DC level makes the sum of the voices readable).
std::unique_ptr<cdj::Kit> dc_kit(const char* name, int noten, int64_t frames, float einheit) {
  auto k = std::make_unique<cdj::Kit>();
  k->name = name;
  k->n = noten;
  for (int i = 0; i < noten; ++i) {
    k->klang[i].name = "dc:" + std::to_string(i);
    k->klang[i].frames = frames;
    k->klang[i].daten.assign(static_cast<size_t>(frames) * 2, static_cast<float>(i + 1) * einheit);
  }
  return k;
}

void kit_fuellen(cdj::Kit& k, int noten, float einheit) {   // restores the levels of dc_kit
  for (int i = 0; i < noten; ++i) std::fill(k.klang[i].daten.begin(), k.klang[i].daten.end(), static_cast<float>(i + 1) * einheit);
}

// makes track nr of the snapshot a kit track with the Kit k (generation gen)
void kit_spur(cdj::ArrSnapshot* s, int nr, const cdj::Kit* k, uint64_t gen) {
  cdj::ArrSpur& sp = s->spur[nr - 1];
  std::snprintf(sp.geraet, sizeof sp.geraet, "kit");
  std::snprintf(sp.kit, sizeof sp.kit, "%s", k->name.c_str());
  sp.kit_ptr = k;
  sp.kit_gen = gen;
}

bool null_bits(const std::vector<float>& v, size_t von, size_t bis) {
  for (size_t i = von; i < bis && i < v.size(); ++i)
    if (v[i] != 0.0f) return false;
  return true;
}

// Case a: 12 notes on 16ths of kit_impuls through the arrangement; returns the hit samples of the left output
std::vector<int64_t> fall_a(const cdj::Kit* kit, int block, int vel) {
  Treiber t;
  t.n = block;
  cdj::ArrKitSenke se(t.arr);
  t.arr.setze_senke_intern(&se);
  Bau b;
  b.spur(1, ArrArt::intern);
  for (int i = 0; i < 12; ++i) b.note(1, ("k/n" + std::to_string(i)).c_str(), 0.25 * i, 0.1, 0, vel);
  cdj::ArrSnapshot* s = b.fertig();
  kit_spur(s, 1, kit, 1);
  t.laden(s);
  t.arr.start(0.0, 0, false, t.s, 537, 256, t.k);
  t.lauf(4 * SPB);
  PRUEF(se.verloren() == 0);
  return t.treffer(0, 4 * SPB);
}

// Case d: restart during a sounding sound (X) against an idle sink with the same start (Y)
std::vector<float> fall_d(const cdj::Kit* kit, bool vorleben, int64_t* einsatz) {
  Treiber t;
  cdj::ArrKitSenke se(t.arr);
  t.arr.setze_senke_intern(&se);
  Bau b;
  b.spur(1, ArrArt::intern).note(1, "v/n1", 0.0, 1.5, 3, 127);   // the life before: a long sound (48000 frames)
  b.note(1, "a/n1", 8.0, 1.0, 5, 127);                           // the test note after the start at beat 8
  cdj::ArrSnapshot* s = b.fertig();
  kit_spur(s, 1, kit, 1);
  t.laden(s);
  if (vorleben) t.arr.start(0.0, 0, false, t.s, 537, 256, t.k);
  t.lauf(SPB);   // the first sound plays (X) or the sink idles (Y); both reach the same sample
  const int64_t s_start = t.s;
  t.arr.start(8.0, 0, false, s_start, 537, 256, t.k);
  *einsatz = s_start + 537 + 256;
  t.lauf(s_start + 3 * SPB);
  return t.l;
}

// Case d1: the sink alone. A long sound starts at sample 100 (X) or not (Y); a transport start at 2000, a note at 2100.
std::vector<float> fall_d1(const cdj::Kit* kit, bool vorleben) {
  Treiber t;
  cdj::ArrKitSenke se(t.arr);
  cdj::ArrSnapshot* a = Bau().spur(2, ArrArt::intern).fertig();
  kit_spur(a, 2, kit, 1);
  t.laden(a);
  se.transport_start(1, 2000);
  std::vector<float> l;
  for (int64_t s0 = 0; s0 < 256 * 24; s0 += 256) {
    if (s0 == 0 && vorleben) se.note(1, 100, 3, 127, true);
    if (s0 == 2048) se.note(1, 2100, 5, 127, true);
    std::vector<float> bl(256, 0.0f), br(256, 0.0f);
    se.block(1, s0, 256, bl.data(), br.data());
    l.insert(l.end(), bl.begin(), bl.end());
  }
  return l;
}

// 8E-4d: one sound of a synthetic Kit from samples (both channels equal)
void klang_setzen(cdj::Kit& k, int note, const std::vector<float>& m) {
  cdj::KitKlang& kl = k.klang[note];
  kl.name = "x:" + std::to_string(note);
  kl.frames = static_cast<int64_t>(m.size());
  kl.ende = kl.frames;
  kl.daten.resize(m.size() * 2);
  for (size_t i = 0; i < m.size(); ++i) kl.daten[2 * i] = kl.daten[2 * i + 1] = m[i];
  ++k.n;
}

struct Ereignis {
  int64_t s;
  uint8_t ton;
  bool an;
};

// 8E-4d: the sink alone on track slot 1 (track 2), events in the block that holds their sample, blocks of 256; returns the left output
std::vector<float> sink_lauf(const cdj::Kit* kit, const std::vector<Ereignis>& ev, int bloecke) {
  Treiber t;
  cdj::ArrKitSenke se(t.arr);
  cdj::ArrSnapshot* a = Bau().spur(2, ArrArt::intern).fertig();
  kit_spur(a, 2, kit, 1);
  t.laden(a);
  std::vector<float> l;
  for (int64_t s0 = 0; s0 < 256LL * bloecke; s0 += 256) {
    for (const Ereignis& e : ev)
      if (e.s >= s0 && e.s < s0 + 256) se.note(1, e.s, e.ton, 127, e.an);
    std::vector<float> bl(256, 0.0f), br(256, 0.0f);
    se.block(1, s0, 256, bl.data(), br.data());
    l.insert(l.end(), bl.begin(), bl.end());
  }
  return l;
}

std::vector<float> sinus(int64_t n, double hz) {
  std::vector<float> m(static_cast<size_t>(n));
  for (int64_t i = 0; i < n; ++i) m[static_cast<size_t>(i)] = static_cast<float>(0.5 * std::sin(2.0 * M_PI * hz * static_cast<double>(i) / 48000.0));
  return m;
}

// frequency from the sign changes in [von, bis)
double nulldurchgang_hz(const std::vector<float>& v, size_t von, size_t bis) {
  size_t erster = 0, letzter = 0;
  int n = 0;
  for (size_t i = von + 1; i < bis && i < v.size(); ++i)
    if ((v[i - 1] < 0.0f) != (v[i] < 0.0f)) {
      if (n == 0) erster = i;
      letzter = i;
      ++n;
    }
  return n > 1 ? 48000.0 * (n - 1) / 2.0 / static_cast<double>(letzter - erster) : 0.0;
}

// ---- Rack W2-F: schema 3 pad defaults ----------------------------------------------------------------------------------------------------------

constexpr uint32_t bit(int i) { return 1u << i; }

// The noise of a sound (both channels differ), deterministic.
std::vector<float> rauschen(int64_t frames, uint32_t samen) {
  std::vector<float> m(static_cast<size_t>(frames) * 2);
  uint32_t x = samen;
  for (float& v : m) {
    x = x * 1664525u + 1013904223u;
    v = static_cast<float>(static_cast<int32_t>(x)) / 2147483648.0f * 0.5f;
  }
  return m;
}

void stereo_setzen(cdj::Kit& k, int note, const std::vector<float>& lr) {   // lr interleaved L R
  cdj::KitKlang& kl = k.klang[note];
  kl.name = "x:" + std::to_string(note);
  kl.frames = static_cast<int64_t>(lr.size() / 2);
  kl.ende = kl.frames;
  kl.daten = lr;
  ++k.n;
}

// The sink alone on track slot 1, events (sample, note, velocity, on/off) in the block that holds their sample; returns both channels.
struct Ev3 {
  int64_t s;
  uint8_t ton;
  uint8_t vel;
  bool an;
};
void sink_lauf_lr(const cdj::Kit* kit, const std::vector<Ev3>& ev, int64_t samples, int block, std::vector<float>* l, std::vector<float>* r) {
  Treiber t;
  cdj::ArrKitSenke se(t.arr);
  cdj::ArrSnapshot* a = Bau().spur(2, ArrArt::intern).fertig();
  kit_spur(a, 2, kit, 1);
  t.laden(a);
  l->clear();
  r->clear();
  for (int64_t s0 = 0; s0 < samples; s0 += block) {
    for (const Ev3& e : ev)
      if (e.s >= s0 && e.s < s0 + block) se.note(1, e.s, e.ton, e.vel, e.an);
    std::vector<float> bl(static_cast<size_t>(block), 0.0f), br(static_cast<size_t>(block), 0.0f);
    se.block(1, s0, block, bl.data(), br.data());
    l->insert(l->end(), bl.begin(), bl.end());
    r->insert(r->end(), br.begin(), br.end());
  }
}

// The stream chain of one hit, as the Erzeuger starts it: kit_einsatz, KitLeser, kit_leser_erweitern, KitKlangweg with velocity at the input.
// `aus`: output sample (since the onset) of the note off, -1: none. Writes `n` samples from the onset (silence after the voice ended).
void kette(const cdj::Kit& k, int ton, int vel, int64_t aus, int64_t n, std::vector<float>* l, std::vector<float>* r) {
  l->assign(static_cast<size_t>(n), 0.0f);
  r->assign(static_cast<size_t>(n), 0.0f);
  cdj::KitEinsatz ez;
  if (!cdj::kit_einsatz(k, ton, cdj::KitEvParam{}, &ez)) return;
  cdj::KitLeser les;
  if (!les.starte(ez)) return;
  const cdj::KitKlangParam& p = ez.klang->param;
  cdj::kit_leser_erweitern(les, p, ez.att > 0, ez.att / 48.0 / 1000.0, ez.rel > 0, ez.rel / 48.0 / 1000.0);
  les.schnell = false;
  cdj::KitKlangweg kw;
  kw.starte(p, 48000.0, -1, static_cast<float>(vel) / 127.0f);
  for (int64_t i = 0; i < n; ++i) {
    if (i == aus) {
      les.loslassen();
      kw.loslassen();
    }
    float sl, sr;
    if (!les.schritt(sl, sr)) break;
    kw.schritt(sl, sr);
    (*l)[static_cast<size_t>(i)] = sl;
    (*r)[static_cast<size_t>(i)] = sr;
  }
}

double groesster_abstand(const std::vector<float>& sink, int64_t ab, const std::vector<float>& ref) {
  double m = 0.0;
  for (size_t i = 0; i < ref.size(); ++i) {
    const size_t j = static_cast<size_t>(ab) + i;
    const double s = j < sink.size() ? sink[j] : 0.0;
    m = std::fmax(m, std::fabs(s - static_cast<double>(ref[i])));
  }
  return m;
}

double energie(const std::vector<float>& v, size_t von, size_t bis) {
  double e = 0.0;
  for (size_t i = von; i < bis && i < v.size(); ++i) e += static_cast<double>(v[i]) * static_cast<double>(v[i]);
  return e;
}

}  // namespace

int main() {
  std::string fe;
  std::unique_ptr<cdj::Kit> impuls = cdj::lade_kit(KITS + "/kit_impuls", &fe);
  PRUEF(impuls != nullptr);
  if (!impuls) {
    std::fprintf(stderr, "kit_impuls: %s\n", fe.c_str());
    PRUEF_ENDE();
  }

  {  // a: onset sample exact at three block sizes
    for (int block : {256, 64, 1000}) {
      const std::vector<int64_t> hit = fall_a(impuls.get(), block, 127);
      PRUEF(hit.size() == 12);
      int genau = 0;
      for (size_t i = 0; i < hit.size() && i < 12; ++i) genau += hit[i] == 537 + 256 + std::llround(0.25 * static_cast<double>(i) * SPB) ? 1 : 0;
      std::printf("onsets on the sample: %d of 12 (block %d)\n", genau, block);
      PRUEF(genau == 12);
    }
  }
  {  // b: velocity ratio; a note off is ignored
    Treiber t;
    cdj::ArrKitSenke se(t.arr);
    t.arr.setze_senke_intern(&se);
    Bau b;
    b.spur(1, ArrArt::intern).note(1, "k/a", 0.0, 0.5, 0, 127).note(1, "k/b", 1.0, 0.5, 0, 64);
    cdj::ArrSnapshot* s = b.fertig();
    kit_spur(s, 1, impuls.get(), 1);
    t.laden(s);
    t.arr.start(0.0, 0, false, t.s, 537, 256, t.k);
    t.lauf(3 * SPB);
    const int64_t e0 = 537 + 256;
    const float pa = t.l[e0], pb = t.l[e0 + SPB];
    const double abw = 20.0 * std::log10(static_cast<double>(pb) / pa) - 20.0 * std::log10(64.0 / 127.0);
    std::printf("vel 64 against vel 127: peak %.6f / %.6f, deviation from 64/127 %.6f dB\n", pb, pa, abw);
    PRUEF_NAH(pa, 0.70710678, 1e-6);   // the arrangement output has the centre pan law (-3 dB)
    PRUEF(std::fabs(abw) < 0.01);
    PRUEF(t.treffer(0, 3 * SPB).size() == 2);   // the note offs at the note ends added nothing
  }
  {  // c: the 17th note steals the OLDEST voice with a 5 ms fade
    auto dc = dc_kit("dc", 17, 48000, 1.0f / 64.0f);
    Treiber t;
    cdj::ArrKitSenke se(t.arr);
    cdj::ArrSnapshot* a = Bau().spur(2, ArrArt::intern).fertig();
    kit_spur(a, 2, dc.get(), 1);
    t.laden(a);
    std::vector<float> l;
    for (int64_t s0 = 0; s0 < 256 * 12; s0 += 256) {
      for (int i = 0; i < 17; ++i)   // note i at 1000 + 10 i, level (i + 1) / 64; each in the block that holds its sample (as the module does)
        if (1000 + 10 * i >= s0 && 1000 + 10 * i < s0 + 256) se.note(1, 1000 + 10 * i, static_cast<uint8_t>(i), 127, true);
      std::vector<float> bl(256, 0.0f), br(256, 0.0f);
      se.block(1, s0, 256, bl.data(), br.data());
      l.insert(l.end(), bl.begin(), bl.end());
      if (s0 == 1024) PRUEF(se.stimmen(1) == 16 && se.ausklingend(1) == 1);   // 16 voices sound, the stolen one fades
    }
    const int64_t T = 1000 + 10 * 16;   // onset of the 17th note
    PRUEF(l[999] == 0.0f);
    PRUEF(l[T - 1] == 136.0f / 64.0f);   // 16 voices: 1 + 2 + ... + 16 in units of 1/64
    const float g0 = 240.0f / 241.0f;    // first sample of the fade of the stolen voice (note 0, level 1/64)
    PRUEF_NAH(l[T], 136.0 / 64.0 - (1.0 - g0) / 64.0 + 17.0 / 64.0, 1e-5);
    PRUEF(l[T + 240] == 152.0f / 64.0f);   // the oldest is gone: 2 + ... + 17 in units of 1/64
    PRUEF(l[T + 1000] == 152.0f / 64.0f);
    float dmax = 0.0f;
    for (int64_t i = T + 1; i < T + 260; ++i) dmax = std::fmax(dmax, std::fabs(l[i] - l[i - 1]));
    const float onset_schritt = l[T] - l[T - 1];
    std::printf("steal: step at the onset %.6f (input step %.6f), largest step in the fade %.6f\n", onset_schritt, 17.0 / 64.0, dmax);
    PRUEF(onset_schritt <= 17.0f / 64.0f);
    PRUEF(dmax < 0.01f);   // a hard cut of the stolen voice would step by 1/64 = 0.0156
    PRUEF(se.stimmen(1) == 16 && se.ausklingend(1) == 0);
  }
  {  // d: start rule
    auto dc = dc_kit("dc", 8, 48000, 1.0f / 32.0f);
    {  // d1
      const std::vector<float> x = fall_d1(dc.get(), true), y = fall_d1(dc.get(), false);
      bool gleich = x.size() == y.size();
      for (size_t i = 2000; gleich && i < x.size(); ++i) gleich = x[i] == y[i];
      PRUEF(x[500] != y[500]);        // before the start the old sound really played in X
      PRUEF(y[2100] == 6.0f / 32.0f);   // the note at the start block plays (note 5, level 6/32)
      std::printf("start rule, sink alone: output from the start on %s\n", gleich ? "bit-identical" : "DIFFERENT");
      PRUEF(gleich);
    }
    int64_t ein_x = 0, ein_y = 0;
    const std::vector<float> x = fall_d(dc.get(), true, &ein_x), y = fall_d(dc.get(), false, &ein_y);
    PRUEF(ein_x == ein_y && x.size() == y.size());
    bool gleich = ein_x == ein_y && x.size() == y.size();
    double laut = 0.0;
    for (size_t i = static_cast<size_t>(ein_x); gleich && i < x.size(); ++i) {
      gleich = x[i] == y[i];
      laut += std::fabs(y[i]);
    }
    PRUEF(laut > 1.0);   // the test note sounds
    // before the start the restarted run really played the old sound (otherwise the comparison proves nothing)
    PRUEF(x[static_cast<size_t>(ein_x) - 4000] != y[static_cast<size_t>(ein_y) - 4000]);
    std::printf("start rule: output from the start on %s\n", gleich ? "bit-identical" : "DIFFERENT");
    PRUEF(gleich);
  }
  {  // e: no allocation (positive control: the guard does count)
    auto dc = dc_kit("dc", 32, 4000, 1.0f / 64.0f);
    auto dc2 = dc_kit("dc2", 32, 4000, 1.0f / 64.0f);
    Treiber t;
    cdj::ArrKitSenke se(t.arr);
    cdj::ArrSnapshot* a = Bau().spur(1, ArrArt::intern).spur(2, ArrArt::intern).fertig();
    kit_spur(a, 1, dc.get(), 1);
    kit_spur(a, 2, dc.get(), 1);
    t.laden(a);
    std::vector<float> bl(256), br(256);
    g_allokationen = 0;
    long gezaehlt_ohne_kontrolle = 0;
    g_waechter = true;
    for (int64_t s0 = 0; s0 < 256 * 80; s0 += 256) {
      for (int i = 0; i < 6; ++i) {   // 6 notes per block on two tracks: the 16 voices overflow, steals every block
        se.note(0, s0 + 20 * i, static_cast<uint8_t>((s0 / 256 + i) % 32), static_cast<uint8_t>(40 + i), true);
        se.note(1, s0 + 30 * i + 5, static_cast<uint8_t>(i), 100, false);
        se.note(1, s0 + 30 * i, static_cast<uint8_t>(i + 7), 100, true);
      }
      if (s0 == 256 * 20) se.alle_aus(0, s0);
      if (s0 == 256 * 40) se.transport_start(1, s0 + 700);
      std::fill(bl.begin(), bl.end(), 0.0f);
      std::fill(br.begin(), br.end(), 0.0f);
      se.block(0, s0, 256, bl.data(), br.data());
      se.block(1, s0, 256, bl.data(), br.data());
    }
    gezaehlt_ohne_kontrolle = g_allokationen.load();
    g_waechter = false;
    // the same with a Kit change and the track leaving (snapshot swaps happen outside the window; the blocks inside it)
    cdj::ArrSnapshot* b2 = Bau(2).spur(1, ArrArt::intern).fertig();
    kit_spur(b2, 1, dc2.get(), 2);
    t.laden(b2);
    g_waechter = true;
    se.note(0, 256 * 80 + 10, 3, 127, true);
    se.block(0, 256 * 80, 256, bl.data(), br.data());   // takes over dc2, fades the voices of dc
    se.block(0, 256 * 81, 256, bl.data(), br.data());
    (void)se.spur_weg(0, 256 * 82, false);
    se.block(0, 256 * 82, 256, bl.data(), br.data());
    g_waechter = false;
    const long mit_wechsel = g_allokationen.load() - gezaehlt_ohne_kontrolle;
    std::printf("allocations in the callback path: %ld in 80 blocks, %ld in the kit change; stolen %d fading\n", gezaehlt_ohne_kontrolle,
                mit_wechsel, se.ausklingend(0));
    PRUEF(gezaehlt_ohne_kontrolle == 0);
    PRUEF(mit_wechsel == 0);
    g_allokationen = 0;   // positive control: the guard counts a real allocation
    g_waechter = true;
    char* p = static_cast<char*>(::operator new(16));
    asm volatile("" : : "r"(p) : "memory");
    ::operator delete(p);
    g_waechter = false;
    PRUEF(g_allokationen.load() == 1);
  }
  {  // g: negative controls
    auto dc = dc_kit("dc", 4, 4000, 1.0f / 64.0f);
    Treiber t;
    cdj::ArrKitSenke se(t.arr);
    t.arr.setze_senke_intern(&se);
    Bau b;
    b.spur(1, ArrArt::intern).spur(2, ArrArt::intern).note(2, "x/n1", 0.0, 1.0, 1, 127);   // track 1: kit, no notes; track 2: no kit device
    cdj::ArrSnapshot* s = b.fertig();
    kit_spur(s, 1, dc.get(), 1);
    t.laden(s);
    t.arr.start(0.0, 0, false, t.s, 537, 256, t.k);
    t.lauf(2 * SPB);
    PRUEF(t.l.size() >= static_cast<size_t>(2 * SPB));
    PRUEF(null_bits(t.l, 0, t.l.size()) && null_bits(t.r, 0, t.r.size()));   // exact zeros, both channels
    PRUEF(se.stimmen(0) == 0 && se.spielend() == 1);   // track 1 holds the Kit, track 2 nothing
    PRUEF(se.nutzt(dc.get()));
  }
  {  // f1: nutzt between blocks: take-over, swap to another Kit, leaving
    auto ka = dc_kit("ka", 8, 48000, 1.0f / 64.0f);
    auto kb = dc_kit("kb", 8, 48000, 1.0f / 64.0f);
    Treiber t;
    cdj::ArrKitSenke se(t.arr);
    t.arr.setze_senke_intern(&se);
    PRUEF(!se.nutzt(ka.get()) && !se.nutzt(nullptr));
    auto projekt = [&](int64_t nr, const cdj::Kit* k, double beat2) {
      Bau b(nr);
      b.spur(1, ArrArt::intern).note(1, "v/n1", 0.0, 4.0, 2, 127);
      if (beat2 > 0.0) b.note(1, "v/n2", beat2, 1.0, 3, 127);
      cdj::ArrSnapshot* s = b.fertig();
      kit_spur(s, 1, k, static_cast<uint64_t>(nr));
      return s;
    };
    t.laden(projekt(1, ka.get(), 0.0));
    PRUEF(!se.nutzt(ka.get()));   // the sink has not run yet
    t.arr.start(0.0, 0, false, t.s, 537, 256, t.k);
    t.lauf(SPB);
    PRUEF(se.nutzt(ka.get()) && !se.nutzt(kb.get()));
    PRUEF(se.stimmen(0) == 1);   // the voice of the first note still sounds (48000 frames)
    t.laden(projekt(2, kb.get(), 0.0));
    t.lauf(t.s + 256);
    PRUEF(!se.nutzt(ka.get()) && se.nutzt(kb.get()));   // one block after the swap the old Kit is let go
    PRUEF(se.stimmen(0) == 0);
    t.laden(Bau(3).fertig());   // the track becomes empty: the dispatcher-less arrangement calls spur_weg and one more block
    t.lauf(t.s + 2 * 256);
    PRUEF(!se.nutzt(kb.get()));
    PRUEF(se.spielend() == 0);
  }
  {  // f2: a reader thread against the swap block; the moment nutzt(old) says no, the old sound data are poisoned (a NaN reaches the output
     // if the swap block still reads them)
    constexpr int NOTEN = 16, BLOCK = 1024, DURCHGAENGE = 300;
    auto ka = dc_kit("fa", NOTEN, 4096, 1.0f / 64.0f);
    auto kb = dc_kit("fb", NOTEN, 4096, 1.0f / 64.0f);
    cdj::Kit* kit[2] = {ka.get(), kb.get()};
    Treiber t;
    cdj::ArrKitSenke se(t.arr);
    std::atomic<uint32_t> folge{0};
    std::atomic<bool> halt{false}, belegt{false};
    std::atomic<cdj::Kit*> alt{nullptr};
    std::atomic<long> vergiftet{0};
    std::thread leser([&] {
      while (!halt.load()) {
        belegt.store(true);
        const uint32_t f1 = folge.load();
        cdj::Kit* k = alt.load();
        if ((f1 & 1u) && k && !se.nutzt(k) && folge.load() == f1) {
          for (int i = 0; i < NOTEN; ++i)
            for (int64_t f = BLOCK; f < 2 * BLOCK; f += 64) k->klang[i].daten[static_cast<size_t>(2 * f)] = std::nanf("");
          vergiftet.fetch_add(1);
        }
        belegt.store(false);
      }
    });
    long nan_durchgaenge = 0;
    int cur = 0;
    std::vector<float> bl(BLOCK), br(BLOCK);
    int64_t s0 = 0;
    for (int d = 0; d < DURCHGAENGE; ++d) {
      kit_fuellen(*kit[0], NOTEN, 1.0f / 64.0f);
      kit_fuellen(*kit[1], NOTEN, 1.0f / 64.0f);
      cdj::ArrSnapshot* a = Bau(2 * d + 1).spur(1, ArrArt::intern).fertig();
      kit_spur(a, 1, kit[cur], static_cast<uint64_t>(2 * d + 1));
      t.laden(a);
      for (int i = 0; i < NOTEN; ++i) se.note(0, s0 + 10 + i, static_cast<uint8_t>(i), 127, true);
      std::fill(bl.begin(), bl.end(), 0.0f);
      std::fill(br.begin(), br.end(), 0.0f);
      se.block(0, s0, BLOCK, bl.data(), br.data());   // takes the Kit over and starts 16 voices
      s0 += BLOCK;
      cdj::ArrSnapshot* b = Bau(2 * d + 2).spur(1, ArrArt::intern).fertig();
      kit_spur(b, 1, kit[1 - cur], static_cast<uint64_t>(2 * d + 2));
      t.laden(b);
      alt.store(kit[cur]);
      folge.fetch_add(1);   // odd: the swap block runs
      std::fill(bl.begin(), bl.end(), 0.0f);
      std::fill(br.begin(), br.end(), 0.0f);
      se.block(0, s0, BLOCK, bl.data(), br.data());   // the swap block: the old voices fade out
      folge.fetch_add(1);   // even
      while (belegt.load()) {}   // the reader is idle now (it acts on odd values only)
      s0 += BLOCK;
      bool nan = false;
      for (int i = 0; i < BLOCK; ++i) nan = nan || !std::isfinite(bl[i]) || !std::isfinite(br[i]);
      nan_durchgaenge += nan ? 1 : 0;
      cur = 1 - cur;
      // the sink holds kit[cur] now; the next pass starts the voices on it and swaps back
    }
    halt.store(true);
    leser.join();
    std::printf("nutzt against the swap block: %ld of %d passes read poisoned data (reader poisoned %ld times, after the block ended)\n",
                nan_durchgaenge, DURCHGAENGE, vergiftet.load());
    PRUEF(nan_durchgaenge == 0);
  }
  {  // h: change of Kit, the old voices fade over one block
    auto ka = dc_kit("ha", 8, 48000, 1.0f / 64.0f);   // note 2: 3/64
    auto kb = dc_kit("hb", 8, 48000, 1.0f / 32.0f);   // note 4: 5/32
    Treiber t;
    cdj::ArrKitSenke se(t.arr);
    t.arr.setze_senke_intern(&se);
    auto projekt = [&](int64_t nr, const cdj::Kit* k, double beat2) {
      Bau b(nr);
      b.spur(1, ArrArt::intern).note(1, "v/n1", 0.0, 4.0, 2, 127);
      if (beat2 > 0.0) b.note(1, "v/n2", beat2, 1.0, 4, 127);
      cdj::ArrSnapshot* s = b.fertig();
      kit_spur(s, 1, k, static_cast<uint64_t>(nr));
      return s;
    };
    t.laden(projekt(1, ka.get(), 0.0));
    t.arr.start(0.0, 0, false, t.s, 537, 256, t.k);
    t.lauf(SPB + 13 * 256);
    const int64_t T = t.s;
    const double beat2 = static_cast<double>(T + 64 - (537 + 256)) / SPB;
    t.laden(projekt(2, kb.get(), beat2));
    t.lauf(T + 3 * 256);
    const float pan = 0.70710678f;   // centre pan law of the arrangement output
    const float alt_pegel = pan * 3.0f / 64.0f, neu_pegel = pan * 5.0f / 32.0f;
    bool davor = true, fade = true, neu_ok = true, danach = true;
    for (int64_t i = T - 2000; i < T; ++i) davor = davor && t.l[i] == alt_pegel;
    for (int i = 0; i < 64; ++i) fade = fade && std::fabs(t.l[T + i] - alt_pegel * (static_cast<float>(255 - i) / 256.0f)) < 1e-6f;
    for (int i = 64; i < 256; ++i)
      neu_ok = neu_ok && std::fabs(t.l[T + i] - (neu_pegel + alt_pegel * (static_cast<float>(255 - i) / 256.0f))) < 1e-6f;
    for (int i = 256; i < 512; ++i) danach = danach && t.l[T + i] == neu_pegel;
    std::printf("kit change: before %d, fade of the old voice %d, new note over the fade %d, afterwards only the new Kit %d\n", davor, fade, neu_ok, danach);
    PRUEF(davor && fade && neu_ok && danach);
  }
  {  // i: pitch
    auto k = std::make_unique<cdj::Kit>();
    k->name = "ton";
    klang_setzen(*k, 0, sinus(9600, 1000.0));
    k->klang[0].halbton = 12.0;
    const std::vector<float> l = sink_lauf(k.get(), {{1000, 0, true}}, 40);
    int64_t erst = -1, letzt = -1;
    for (size_t i = 0; i < l.size(); ++i)
      if (l[i] != 0.0f) {
        if (erst < 0) erst = static_cast<int64_t>(i);
        letzt = static_cast<int64_t>(i);
      }
    const double hz = nulldurchgang_hz(l, 2000, 5000);
    std::printf("i pitch: %.2f Hz, length %lld samples (from %lld)\n", hz, static_cast<long long>(letzt - 1000 + 1), static_cast<long long>(erst));
    PRUEF(std::fabs(hz / 2000.0 - 1.0) < 0.005);
    PRUEF(erst >= 1000 && erst <= 1001 && std::llabs((letzt - 1000 + 1) - 4800) <= 1);
  }
  {  // j: choke
    auto k = std::make_unique<cdj::Kit>();
    k->name = "choke";
    klang_setzen(*k, 0, std::vector<float>(48000, 0.25f));
    klang_setzen(*k, 1, std::vector<float>(48000, 0.5f));
    k->klang[0].choke = 1;
    k->klang[1].choke = 1;
    const std::vector<float> l = sink_lauf(k.get(), {{0, 0, true}, {4800, 1, true}}, 40);
    bool nur_zweiter = true;
    for (size_t i = 4800 + 240; i < 9000; ++i) nur_zweiter = nur_zweiter && l[i] == 0.5f;
    float dmax = 0.0f;
    for (size_t i = 4801; i < 4800 + 260; ++i) dmax = std::fmax(dmax, std::fabs(l[i] - l[i - 1]));
    std::printf("j choke: before %.4f, at the onset %.4f, after 240 only the new sound %d, largest step in the fade %.6f\n", l[4799], l[4800], nur_zweiter, dmax);
    PRUEF(l[4799] == 0.25f);
    PRUEF(nur_zweiter);
    PRUEF(l[4800] - l[4799] <= 0.5f && dmax < 0.01f);
  }
  {  // k: halten, release after the note off
    auto k = std::make_unique<cdj::Kit>();
    k->name = "halten";
    klang_setzen(*k, 3, std::vector<float>(48000, 0.5f));
    k->klang[3].halten = true;
    k->klang[3].release_ms = 10.0f;
    k->hat_halten = true;
    const std::vector<float> l = sink_lauf(k.get(), {{0, 3, true}, {2400, 3, false}}, 40);
    bool still = true;
    for (size_t i = 2400 + 480; i < l.size(); ++i) still = still && l[i] == 0.0f;
    std::printf("k halten: before the off %.4f, 240 into the release %.4f, silent from 2880 on %d\n", l[2399], l[2400 + 240], still);
    PRUEF(l[2399] == 0.5f && l[100] == 0.5f);
    PRUEF(l[2400 + 240] > 0.2f && l[2400 + 240] < 0.3f);
    PRUEF(still);
  }
  {  // n: held voice at the window end: the largest step of the output stays near the ramp step (0.5 / 241), never the level 0.5
    auto k = std::make_unique<cdj::Kit>();
    k->name = "n";
    klang_setzen(*k, 3, std::vector<float>(4800, 0.5f));
    k->klang[3].halten = true;
    k->hat_halten = true;
    auto groesster = [](const std::vector<float>& l, size_t von, size_t bis) {
      float m = 0.0f;
      for (size_t i = von + 1; i < bis && i < l.size(); ++i) m = std::fmax(m, std::fabs(l[i] - l[i - 1]));
      return m;
    };
    const std::vector<float> ohne_off = sink_lauf(k.get(), {{100, 3, true}}, 40);   // the hold outlasts the window
    const std::vector<float> spaet = sink_lauf(k.get(), {{100, 3, true}, {100 + 4800 - 100, 3, false}}, 40);   // the off 100 samples before the end
    const float s1 = groesster(ohne_off, 101, 6000), s2 = groesster(spaet, 101, 6000);
    std::printf("n held voice at the window end: largest step without an off %.5f, with an off 100 before the end %.5f (ramp step %.5f)\n", s1, s2,
                0.5f / 241.0f);
    PRUEF(ohne_off[100] == 0.5f && ohne_off[100 + 4000] == 0.5f);   // it holds the full level before the end ramp
    PRUEF(s1 < 0.005f && s2 < 0.005f);
    PRUEF(ohne_off[100 + 4800] == 0.0f && spaet[100 + 4800] == 0.0f);
  }
  {  // l: window, bit for bit
    auto k = std::make_unique<cdj::Kit>();
    k->name = "fenster";
    std::vector<float> m(20000);
    for (size_t i = 0; i < m.size(); ++i) m[i] = static_cast<float>(i + 1) / 100000.0f;
    klang_setzen(*k, 7, m);
    k->klang[7].start = 4800;
    k->klang[7].ende = 9600;
    const std::vector<float> l = sink_lauf(k.get(), {{300, 7, true}}, 40);
    bool gleich = true;
    for (int i = 0; i < 4800; ++i) gleich = gleich && l[300 + static_cast<size_t>(i)] == m[4800 + static_cast<size_t>(i)];
    bool rest_still = l[299] == 0.0f;
    for (size_t i = 300 + 4800; i < l.size(); ++i) rest_still = rest_still && l[i] == 0.0f;
    std::printf("l window: frames 4800..9599 bit for bit %d, silent outside %d\n", gleich, rest_still);
    PRUEF(gleich && rest_still);
  }
  {  // m: no allocation with rate != 1 (steals, choke, held voices and offs on the general path)
    auto k = std::make_unique<cdj::Kit>();
    k->name = "m";
    for (int i = 0; i < 8; ++i) {
      klang_setzen(*k, i, sinus(6000, 500.0 + 100.0 * i));
      k->klang[i].halbton = 0.5 + i;
      k->klang[i].choke = i % 2;
      k->klang[i].halten = i % 3 == 0;
      k->klang[i].attack_ms = 2.0f;
      k->klang[i].release_ms = 3.0f;
    }
    k->hat_halten = true;
    Treiber t;
    cdj::ArrKitSenke se(t.arr);
    cdj::ArrSnapshot* a = Bau().spur(2, ArrArt::intern).fertig();
    kit_spur(a, 2, k.get(), 1);
    t.laden(a);
    std::vector<float> bl(256), br(256);
    g_allokationen = 0;
    g_waechter = true;
    for (int64_t s0 = 0; s0 < 256 * 80; s0 += 256) {
      for (int i = 0; i < 6; ++i) {
        se.note(1, s0 + 30 * i, static_cast<uint8_t>((s0 / 256 + i) % 8), 100, true);
        se.note(1, s0 + 30 * i + 7, static_cast<uint8_t>((s0 / 256 + i + 3) % 8), 0, false);
      }
      se.block(1, s0, 256, bl.data(), br.data());
    }
    g_waechter = false;
    std::printf("m: allocations with rate != 1: %ld, voices %d, fading %d\n", g_allokationen.load(), se.stimmen(1), se.ausklingend(1));
    PRUEF(g_allokationen.load() == 0);
    PRUEF(se.stimmen(1) > 0);
  }
  {  // o: parity with the stream chain
    auto k = std::make_unique<cdj::Kit>();
    k->name = "w2f-o";
    stereo_setzen(*k, 0, rauschen(9600, 11));
    cdj::KitKlangParam& p = k->klang[0].param;
    p.gesetzt = bit(cdj::KP_PAN) | bit(cdj::KP_CUTOFF) | bit(cdj::KP_RESONANCE) | bit(cdj::KP_HCUTOFF) | bit(cdj::KP_LPENV) | bit(cdj::KP_LPDECAY) |
                bit(cdj::KP_SHAPE) | bit(cdj::KP_DECAY) | bit(cdj::KP_SUSTAIN) | bit(cdj::KP_GAIN);
    p.pan = 0.2f;
    p.cutoff = 3000.0f;
    p.resonance = 6.0f;
    p.hcutoff = 200.0f;
    p.lpenv = 2.0f;
    p.lpdecay = 0.05f;
    p.shape = 0.3f;
    p.decay = 0.04f;
    p.sustain = 0.5f;
    p.gain = 1.5f;
    stereo_setzen(*k, 1, rauschen(9600, 29));   // the second pad: drive, accelerate, band pass, no pan
    cdj::KitKlangParam& q = k->klang[1].param;
    q.gesetzt = bit(cdj::KP_CRUSH) | bit(cdj::KP_COARSE) | bit(cdj::KP_DISTORT) | bit(cdj::KP_ACCELERATE) | bit(cdj::KP_BANDF) | bit(cdj::KP_BANDQ) |
                bit(cdj::KP_FTYPE);
    q.crush = 6.0f;
    q.coarse = 3.0f;
    q.distort = 2.0f;
    q.accelerate = 0.5f;
    q.bandf = 1500.0f;
    q.bandq = 2.0f;
    q.ftype = 2;
    double d_max = 0.0;
    for (int block : {256, 61}) {
      std::vector<float> l, r, rl, rr;
      sink_lauf_lr(k.get(), {{300, 0, 100, true}, {20000, 1, 127, true}}, 40000, block, &l, &r);
      kette(*k, 0, 100, -1, 12000, &rl, &rr);
      d_max = std::fmax(d_max, std::fmax(groesster_abstand(l, 300, rl), groesster_abstand(r, 300, rr)));
      kette(*k, 1, 127, -1, 12000, &rl, &rr);
      d_max = std::fmax(d_max, std::fmax(groesster_abstand(l, 20000, rl), groesster_abstand(r, 20000, rr)));
      PRUEF(energie(l, 300, 9900) > 1.0);   // the comparison is not between two silences
    }
    std::printf("o parity with the stream chain: largest difference %.3g\n", d_max);
    PRUEF(d_max < 1e-6);
  }
  {  // p: a held, looping pad with a filter envelope; accelerate; both release at the note off like the chain
    auto k = std::make_unique<cdj::Kit>();
    k->name = "w2f-p";
    stereo_setzen(*k, 2, rauschen(24000, 5));
    k->klang[2].halten = true;
    k->klang[2].release_ms = 20.0f;
    k->hat_halten = true;
    cdj::KitKlangParam& p = k->klang[2].param;
    p.gesetzt = bit(cdj::KP_LOOP) | bit(cdj::KP_LOOP_BEGIN) | bit(cdj::KP_LOOP_END) | bit(cdj::KP_CUTOFF) | bit(cdj::KP_LPENV) | bit(cdj::KP_LPATTACK) |
                bit(cdj::KP_LPDECAY) | bit(cdj::KP_LPSUSTAIN) | bit(cdj::KP_LPRELEASE);
    p.loop = true;
    p.loop_begin = 0.1f;
    p.loop_end = 0.3f;
    p.cutoff = 800.0f;
    p.lpenv = 3.0f;
    p.lpattack = 0.01f;
    p.lpdecay = 0.1f;
    p.lpsustain = 0.4f;
    p.lprelease = 0.2f;
    std::vector<float> l, r, rl, rr;
    sink_lauf_lr(k.get(), {{500, 2, 127, true}, {500 + 15000, 2, 0, false}}, 40000, 256, &l, &r);
    kette(*k, 2, 127, 15000, 20000, &rl, &rr);
    const double d = std::fmax(groesster_abstand(l, 500, rl), groesster_abstand(r, 500, rr));
    const double still = energie(l, 500 + 15000 + 2500, 40000);
    std::printf("p held loop with a filter envelope: largest difference %.3g, energy long after the release %.3g (before the off %.3g)\n", d, still,
                energie(l, 500 + 10000, 500 + 15000));
    PRUEF(d < 1e-6);
    PRUEF(energie(l, 500 + 10000, 500 + 15000) > 1.0);   // it loops (the sound is 24000 frames; 15000 samples into a 4800 frame loop)
    PRUEF(still == 0.0);
  }
  {  // q: room, delay and nudge alone leave the fast path alone, bit for bit
    auto a = std::make_unique<cdj::Kit>(), b = std::make_unique<cdj::Kit>();
    a->name = "w2f-q0";
    b->name = "w2f-q1";
    stereo_setzen(*a, 4, rauschen(9600, 77));
    stereo_setzen(*b, 4, rauschen(9600, 77));
    cdj::KitKlangParam& p = b->klang[4].param;
    p.gesetzt = bit(cdj::KP_ROOM) | bit(cdj::KP_DELAY) | bit(cdj::KP_NUDGE);
    p.room = 0.7f;
    p.delay = 0.4f;
    p.nudge = 0.01f;
    std::vector<float> l0, r0, l1, r1;
    sink_lauf_lr(a.get(), {{300, 4, 90, true}}, 15000, 256, &l0, &r0);
    sink_lauf_lr(b.get(), {{300, 4, 90, true}}, 15000, 256, &l1, &r1);
    PRUEF(l0 == l1 && r0 == r1);
    PRUEF(energie(l0, 300, 9900) > 1.0);
    std::printf("q room/delay/nudge only: output identical to a pad without schema 3 keys: %d\n", l0 == l1 && r0 == r1);
  }
  {  // r: pan, cutoff, gain and velocity on a constant tone (the 1 kHz and the 8 kHz sine)
    auto k = std::make_unique<cdj::Kit>();
    k->name = "w2f-r";
    for (int i = 0; i < 5; ++i) klang_setzen(*k, i, sinus(9600, i == 3 ? 8000.0 : 1000.0));
    k->klang[1].param.gesetzt = bit(cdj::KP_PAN);
    k->klang[1].param.pan = 0.0f;
    k->klang[2].param.gesetzt = bit(cdj::KP_GAIN);
    k->klang[2].param.gain = 2.0f;
    k->klang[3].param.gesetzt = bit(cdj::KP_CUTOFF);
    k->klang[3].param.cutoff = 500.0f;
    k->klang[4].param.gesetzt = bit(cdj::KP_GAIN);
    k->klang[4].param.gain = 1.0f;
    std::vector<float> l, r;
    sink_lauf_lr(k.get(),
                 {{100, 0, 127, true}, {10100, 1, 127, true}, {20100, 2, 127, true}, {30100, 3, 127, true}, {50100, 4, 64, true}},
                 60000, 256, &l, &r);
    const double ref = energie(l, 100, 9700);                       // plain 1 kHz at 127: left energy
    const double pan_l = energie(l, 10100, 19700), pan_r = energie(r, 10100, 19700);
    const double g2 = energie(l, 20100, 29700);
    const double hoch = energie(l, 30100, 39700);   // the 8 kHz tone through a 500 Hz low pass, against the plain 1 kHz tone (same amplitude)
    const double v64 = energie(l, 50100, 59700);
    std::printf("r pan 0: right/left %.3g; gain 2: %.3f x energy (4 expected); 8 kHz through 500 Hz LP: %.4f of the plain energy; vel 64 with gain 1: %.4f (0.254 expected)\n",
                pan_r / pan_l, g2 / ref, hoch / ref, v64 / ref);
    PRUEF(pan_r == 0.0 && pan_l > 0.5 * ref);
    PRUEF(std::fabs(g2 / ref - 4.0) < 0.02);
    PRUEF(hoch / ref < 0.01);   // at least 20 dB down
    PRUEF(std::fabs(v64 / ref - (64.0 / 127.0) * (64.0 / 127.0)) < 0.005);
  }
  {  // s: no allocation and finite output with schema 3 voices (steals, choke, offs, the fading pool)
    auto k = std::make_unique<cdj::Kit>();
    k->name = "w2f-s";
    for (int i = 0; i < 8; ++i) {
      stereo_setzen(*k, i, rauschen(6000, 100 + static_cast<uint32_t>(i)));
      k->klang[i].choke = i % 2;
      k->klang[i].halten = i % 3 == 0;
      k->klang[i].release_ms = 3.0f;
      cdj::KitKlangParam& p = k->klang[i].param;
      p.gesetzt = bit(cdj::KP_CUTOFF) | bit(cdj::KP_RESONANCE) | bit(cdj::KP_LPENV) | bit(cdj::KP_PAN) | bit(cdj::KP_CRUSH) | bit(cdj::KP_GAIN);
      p.cutoff = 600.0f + 300.0f * static_cast<float>(i);
      p.resonance = 20.0f;
      p.lpenv = 2.0f;
      p.pan = 0.1f * static_cast<float>(i);
      p.crush = 8.0f;
      p.gain = 2.0f;
    }
    k->hat_halten = true;
    Treiber t;
    cdj::ArrKitSenke se(t.arr);
    cdj::ArrSnapshot* a = Bau().spur(2, ArrArt::intern).fertig();
    kit_spur(a, 2, k.get(), 1);
    t.laden(a);
    std::vector<float> bl(256), br(256);
    bool endlich = true;
    g_allokationen = 0;
    g_waechter = true;
    for (int64_t s0 = 0; s0 < 256 * 80; s0 += 256) {
      for (int i = 0; i < 6; ++i) {
        se.note(1, s0 + 30 * i, static_cast<uint8_t>((s0 / 256 + i) % 8), 100, true);
        se.note(1, s0 + 30 * i + 7, static_cast<uint8_t>((s0 / 256 + i + 3) % 8), 0, false);
      }
      std::fill(bl.begin(), bl.end(), 0.0f);
      std::fill(br.begin(), br.end(), 0.0f);
      se.block(1, s0, 256, bl.data(), br.data());
      for (int i = 0; i < 256; ++i) endlich = endlich && std::isfinite(bl[i]) && std::isfinite(br[i]);
    }
    g_waechter = false;
    std::printf("s schema 3 voices: allocations %ld, output finite %d, voices %d, fading %d\n", g_allokationen.load(), endlich, se.stimmen(1),
                se.ausklingend(1));
    PRUEF(g_allokationen.load() == 0);
    PRUEF(endlich);
    PRUEF(se.stimmen(1) > 0);
  }
  {  // t: a schema 3 kit.json loaded from disk
    namespace fs = std::filesystem;
    const fs::path dir = fs::temp_directory_path() / ("w2f_kit_" + std::to_string(static_cast<long>(::getpid())));
    fs::create_directories(dir);
    const std::vector<float> m = rauschen(4800, 3);
    {
      std::ofstream f(dir / "n_0.f32", std::ios::binary);
      f.write(reinterpret_cast<const char*>(m.data()), static_cast<std::streamsize>(m.size() * sizeof(float)));
      std::ofstream j(dir / "kit.json");
      j << "{\"schema\": 3, \"name\": \"w2f\", \"klaenge\": [{\"note\": 0, \"name\": \"n:0\", \"datei\": \"n_0.f32\", \"frames\": 4800, "
           "\"pan\": 0.0, \"cutoff\": 2000, \"gain\": 1.5}]}";
    }
    std::string fehler;
    std::unique_ptr<cdj::Kit> k = cdj::lade_kit(dir.string(), &fehler);
    PRUEF(k != nullptr);
    if (k) {
      std::vector<float> l, r, rl, rr;
      sink_lauf_lr(k.get(), {{200, 0, 127, true}}, 8000, 256, &l, &r);
      kette(*k, 0, 127, -1, 6000, &rl, &rr);
      const double d = std::fmax(groesster_abstand(l, 200, rl), groesster_abstand(r, 200, rr));
      std::printf("t schema 3 kit.json from disk: gesetzt 0x%x, difference to the chain %.3g, right channel energy %.3g, left %.3g\n", k->klang[0].param.gesetzt, d,
                  energie(r, 0, 8000), energie(l, 0, 8000));
      PRUEF(k->klang[0].param.gesetzt != 0 && d < 1e-6);
      PRUEF(energie(r, 0, 8000) == 0.0 && energie(l, 0, 8000) > 1.0);
    } else {
      std::fprintf(stderr, "lade_kit: %s\n", fehler.c_str());
    }
    fs::remove_all(dir);
  }
  PRUEF_ENDE();
}
