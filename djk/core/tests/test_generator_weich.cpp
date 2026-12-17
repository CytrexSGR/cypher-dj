// Rack plan W1-A: the soft kit swap of the Erzeuger (ADR 024 amendment, replaces rule F11) and the stream kit cache.
//   1 reload of the same kit mid-tail (a new Kit object over the same shared buffers): the output is bit-identical to no reload, no fade copy, the old
//     Kit comes back at once (no voice reads it)
//   2 a pad whose halbton changed while its voice sounds: the sounding voice goes on unchanged (bit-identical), the next hit has the new pitch
//   3 a swap to another kit: the old tail plays to its end bit for bit, the old Kit is handed back (alt_frei) only after its last voice ended, the new kit
//     plays the next hit
//   4 all ERZ_RETIRE slots busy and a third swap: the old kit comes back at once, its voice fades over ERZ_AUSKLANG frames (F11) and never reads the
//     returned data again; the voices of the parked kits go on
//   4b the cap ERZ_RETIRE_MAX: a parked kit whose voice outlasts 4 s is handed back at the cap and its voice fades
//   5 KitCache: a second load of an unchanged kit reads no .f32 and shares the buffers; a changed gain_db or file misses and is correct; the byte cap drops
//     unused entries oldest first and never a held one
//   6 allocation trap (alloc_intercept.h): no allocation, free, lock or sleep inside block(), setze_strom() and alt_frei() across the swaps (not under ASan)
// Mutation hooks used while writing: ERZ_WEICH_NIE (remap off: 1 and 2 red), ERZ_RETIRE_NIE (setze_retire(0): 3 and 4b red).
#include <unistd.h>

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <memory>
#include <string>
#include <utility>
#include <vector>

#include "cypherdj/generator.h"
#include "cypherdj/kit.h"
#include "cypherdj/kit_cache.h"
#include "check.h"
#include "alloc_intercept.h"   // last: replaces malloc and relatives. Exactly one translation unit per program includes it.

namespace fs = std::filesystem;

namespace {

constexpr int N = 256;
using Puffer = std::shared_ptr<const std::vector<float>>;

struct Welt {
  cdj::Karte karte;
  std::unique_ptr<cdj::Erzeuger> erz_heap = std::make_unique<cdj::Erzeuger>();   // 2 MB: on the heap, a sanitizer build keeps the Welten of main() on the stack
  cdj::Erzeuger& erz = *erz_heap;
  std::vector<float> puffer_l = std::vector<float>(cdj::MIX_KANAELE * N), puffer_r = puffer_l;
  float* l[cdj::MIX_KANAELE];
  float* r[cdj::MIX_KANAELE];
  std::vector<float> aus;                                   // left output of stream 1 over all blocks
  std::vector<std::pair<const cdj::Kit*, int64_t>> frei;    // (kit, w.s after the block) of every alt_frei hand-back
  AbfangZahlen az;                                          // what block(), setze_strom() and alt_frei() did to the heap, locks and sleeps
  int64_t s = 0;
  explicit Welt(double bpm) : karte{bpm, 0} {
    for (int k = 0; k < cdj::MIX_KANAELE; ++k) { l[k] = &puffer_l[k * N]; r[k] = &puffer_r[k * N]; }
    aus.reserve(6 * 48000);
    frei.reserve(16);
  }
  void bis(int64_t ende) {
    while (s < ende) {
      std::fill(puffer_l.begin(), puffer_l.end(), 0.0f);
      std::fill(puffer_r.begin(), puffer_r.end(), 0.0f);
      const cdj::Kit* f[8];
      abfang_an();
      erz.block(karte, s, N, l, r);
      const int n = erz.alt_frei(f, 8);
      abfang_aus();
      az += abfang_zahlen();
      aus.insert(aus.end(), l[0], l[0] + N);
      s += N;
      for (int i = 0; i < n; ++i) frei.emplace_back(f[i], s);
    }
  }
  const cdj::Kit* tausch(const cdj::Kit* kit) {
    abfang_an();
    const cdj::Kit* alt = erz.setze_strom(1, kit);
    abfang_aus();
    az += abfang_zahlen();
    return alt;
  }
  double jetzt() const { return karte.beat_at((double)s); }
  int64_t smp(double beat) const { return std::llround(karte.sample_at(beat)); }
};

// on the heap: an ErzFenster is large, and a sanitizer build keeps every temporary of main() on the stack
std::unique_ptr<cdj::ErzFenster> fenster(std::initializer_list<cdj::ErzEv> evs) {
  auto f = std::make_unique<cdj::ErzFenster>();
  f->strom = 1;
  f->sendung = 1;
  f->ab_beat = 0.0;
  f->bis_beat = 16.0;
  for (const auto& e : evs) f->ev[f->n++] = e;
  return f;
}

// a stereo buffer (L = R) of a sine, n frames
Puffer sinus(int64_t n, double hz, double amp = 0.5) {
  auto v = std::make_shared<std::vector<float>>((size_t)n * 2);
  for (int64_t i = 0; i < n; ++i)
    (*v)[(size_t)(2 * i)] = (*v)[(size_t)(2 * i + 1)] = (float)(amp * std::sin(2.0 * M_PI * hz * (double)i / 48000.0));
  return v;
}

Puffer konstant(int64_t n, float x) { return std::make_shared<std::vector<float>>((size_t)n * 2, x); }

// a Kit whose note 0 plays `b` (shared, as the stream loader leaves it) with the given halbton
std::unique_ptr<cdj::Kit> kit_aus(const Puffer& b, double halbton = 0.0) {
  auto k = std::make_unique<cdj::Kit>();
  cdj::KitKlang& kl = k->klang[0];
  kl.name = "x:0";
  kl.frames = (int64_t)(b->size() / 2);
  kl.ende = kl.frames;
  kl.geteilt = b;
  kl.halbton = halbton;
  k->n = 1;
  return k;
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

bool gleich(const std::vector<float>& a, const std::vector<float>& b, int64_t von, int64_t bis) {
  if ((int64_t)a.size() < bis || (int64_t)b.size() < bis) return false;
  for (int64_t i = von; i < bis; ++i)
    if (a[(size_t)i] != b[(size_t)i]) return false;
  return true;
}

float spitze(const std::vector<float>& v, int64_t von, int64_t bis) {
  float m = 0.0f;
  for (int64_t i = von; i < bis && i < (int64_t)v.size(); ++i) m = std::fmax(m, std::fabs(v[(size_t)i]));
  return m;
}

constexpr int64_t SINUS_FRAMES = 96000;   // 2 s tail

}  // namespace

static void f32(const fs::path& p, const std::vector<float>& d) {
  std::ofstream o(p, std::ios::binary);
  o.write(reinterpret_cast<const char*>(d.data()), (std::streamsize)(d.size() * sizeof(float)));
}
static void text(const fs::path& p, const std::string& t) { std::ofstream(p) << t; }

int main() {
  // positive control of the allocation trap: without it a green case 6 would prove nothing
  AbfangZahlen kontrolle;
  if (ALLOC_ABFANG_VERFUEGBAR) {
    abfang_an();
    void* volatile p = std::malloc(16);
    std::free(p);
    abfang_aus();
    kontrolle = abfang_zahlen();
    PRUEF(kontrolle.alloc >= 1 && kontrolle.frei >= 1);
  }
  AbfangZahlen heap;   // the sum of the windows of cases 1 to 4b

  {  // 1: reload of the same kit mid-tail
    const Puffer b = sinus(SINUS_FRAMES, 440.0);
    const auto a = kit_aus(b), a2 = kit_aus(b);
    Welt ohne(128.0), mit(128.0);
    for (Welt* w : {&ohne, &mit}) {
      w->tausch(a.get());
      w->erz.fenster(*fenster({cdj::ErzEv{0.5, 0, 1, 1.0f}}), w->jetzt());
    }
    ohne.bis(3 * 48000);
    mit.bis(24000);
    PRUEF(mit.erz.stimmen() == 1);
    const cdj::Kit* alt = mit.tausch(a2.get());
    PRUEF(alt == a.get());   // nobody reads the old Kit any more: it may go now
    PRUEF(mit.erz.stimmen() == 1 && mit.erz.ausklaenge() == 0 && mit.erz.retire_belegt() == 0);
    mit.bis(3 * 48000);
    std::printf("1 reload mid-tail: bit-identical %d, voices %d, fades %d\n", gleich(ohne.aus, mit.aus, 0, 3 * 48000), mit.erz.stimmen(), mit.erz.ausklaenge());
    PRUEF(gleich(ohne.aus, mit.aus, 0, 3 * 48000));
    PRUEF(spitze(mit.aus, ohne.smp(0.5) + 30000, ohne.smp(0.5) + 60000) > 0.3f);   // the tail does sound after the reload
    PRUEF(mit.frei.empty());
    heap += ohne.az;
    heap += mit.az;
  }
  {  // 2: halbton of a pad changes while its voice sounds
    const Puffer b = sinus(SINUS_FRAMES, 1000.0);
    const auto a = kit_aus(b, 0.0), a2 = kit_aus(b, 12.0);
    const std::initializer_list<cdj::ErzEv> evs = {cdj::ErzEv{0.5, 0, 1, 1.0f}, cdj::ErzEv{6.0, 0, 1, 1.0f}};
    Welt ohne(128.0), mit(128.0);
    for (Welt* w : {&ohne, &mit}) {
      w->tausch(a.get());
      w->erz.fenster(*fenster(evs), w->jetzt());
    }
    ohne.bis(5 * 48000);
    mit.bis(48000);
    PRUEF(mit.tausch(a2.get()) == a.get());
    mit.bis(5 * 48000);
    const int64_t zweiter = ohne.smp(6.0);
    PRUEF(zweiter > ohne.smp(0.5) + SINUS_FRAMES);   // the first voice has ended: the two do not overlap
    PRUEF(gleich(ohne.aus, mit.aus, 0, zweiter));    // the sounding voice went on unchanged
    const double hz0 = nulldurchgang_hz(mit.aus, (size_t)zweiter + 100, (size_t)zweiter + 20000);
    const double hz1 = nulldurchgang_hz(ohne.aus, (size_t)zweiter + 100, (size_t)zweiter + 20000);
    std::printf("2 halbton: tail unchanged %d, next hit %.1f Hz (without reload %.1f Hz)\n", gleich(ohne.aus, mit.aus, 0, zweiter), hz0, hz1);
    PRUEF(std::fabs(hz1 - 1000.0) < 5.0);
    PRUEF(std::fabs(hz0 - 2000.0) < 10.0);   // 12 semitones up: 2000 Hz +-0.5 %
    heap += ohne.az;
    heap += mit.az;
  }
  {  // 3: swap to another kit, the tail plays to its end
    const Puffer b1 = sinus(SINUS_FRAMES, 440.0), b2 = konstant(4800, 0.3f);
    const auto a = kit_aus(b1), c = kit_aus(b2);
    Welt ohne(128.0), mit(128.0);
    ohne.tausch(a.get());
    ohne.erz.fenster(*fenster({cdj::ErzEv{0.5, 0, 1, 1.0f}}), ohne.jetzt());
    mit.tausch(a.get());
    mit.erz.fenster(*fenster({cdj::ErzEv{0.5, 0, 1, 1.0f}, cdj::ErzEv{6.0, 0, 1, 1.0f}}), mit.jetzt());
    ohne.bis(4 * 48000);
    mit.bis(24000);
    PRUEF(mit.tausch(c.get()) == nullptr);   // parked: the voice still reads it
    PRUEF(mit.erz.retire_belegt() == 1 && mit.erz.stimmen() == 1 && mit.erz.ausklaenge() == 0);
    mit.bis(4 * 48000);
    const int64_t ende = ohne.smp(0.5) + SINUS_FRAMES;   // the first frame after the old voice
    const int64_t zweiter = ohne.smp(6.0);
    PRUEF(gleich(ohne.aus, mit.aus, 0, zweiter));   // the old tail is bit for bit what it would have been
    PRUEF(mit.frei.size() == 1 && mit.frei[0].first == a.get());
    if (mit.frei.size() == 1) {
      std::printf("3 swap: old kit handed back at sample %lld, the old voice ends at %lld\n", (long long)mit.frei[0].second, (long long)ende);
      PRUEF(mit.frei[0].second > ende - N && mit.frei[0].second <= ende + 2 * N);   // never earlier than the last voice, at most a block later
    }
    PRUEF(mit.erz.retire_belegt() == 0 && mit.erz.ausklaenge() == 0);
    PRUEF(std::fabs(mit.aus[(size_t)zweiter + 50] - 0.3f) < 1e-4f);   // the next hit plays the new kit
    heap += ohne.az;
    heap += mit.az;
  }
  {  // 4: all retire slots busy, third swap: the old kit comes back at once and fades
    const Puffer b0 = sinus(6 * 48000, 300.0), b1 = sinus(6 * 48000, 500.0), b2 = sinus(6 * 48000, 700.0), b3 = konstant(480, 0.1f);
    auto p2 = std::make_shared<std::vector<float>>(*sinus(6 * 48000, 700.0));   // b2 with a handle to poison it after the hand-back
    const Puffer b2m = p2;
    (void)b2;
    const auto k0 = kit_aus(b0), k1 = kit_aus(b1), k2 = kit_aus(b2m), k3 = kit_aus(b3);
    Welt w(128.0);
    w.tausch(k0.get());
    w.erz.fenster(*fenster({cdj::ErzEv{0.5, 0, 1, 1.0f}, cdj::ErzEv{2.0, 0, 1, 1.0f}, cdj::ErzEv{4.0, 0, 1, 1.0f}}), w.jetzt());
    w.bis(28800);
    PRUEF(w.tausch(k1.get()) == nullptr);   // k0 parked (its voice sounds)
    w.bis(55000);
    PRUEF(w.tausch(k2.get()) == nullptr);   // k1 parked: both slots are busy now
    PRUEF(w.erz.retire_belegt() == 2);
    w.bis(100000);
    PRUEF(w.erz.stimmen() == 3);
    const cdj::Kit* zurueck = w.tausch(k3.get());
    PRUEF(zurueck == k2.get());   // no free slot: k2 goes back at once
    PRUEF(w.erz.retire_belegt() == 2 && w.erz.stimmen() == 2 && w.erz.ausklaenge() == 1);
    const int64_t t = w.s;
    std::fill(p2->begin(), p2->end(), 9.0f);   // the returned kit's data: any later read would show as 9
    w.bis(t + 2000);
    PRUEF(w.erz.ausklaenge() == 0 && w.erz.stimmen() == 2);
    PRUEF(spitze(w.aus, t, t + 2000) < 2.0f);   // two voices at 0.5 each; a read of the poisoned data would be 9
    PRUEF(spitze(w.aus, t, t + 2000) > 0.2f);   // the voices of k0 and k1 go on
    PRUEF(w.frei.empty());
    std::printf("4 slots full: k2 returned at once, fades %d, voices %d, peak %.3f\n", w.erz.ausklaenge(), w.erz.stimmen(), spitze(w.aus, t, t + 2000));
    heap += w.az;
  }
  {  // 4b: the cap ERZ_RETIRE_MAX
    const Puffer b0 = sinus(6 * 48000, 300.0), b1 = konstant(480, 0.1f);
    const auto k0 = kit_aus(b0), k1 = kit_aus(b1);
    Welt w(128.0);
    w.tausch(k0.get());
    w.erz.fenster(*fenster({cdj::ErzEv{0.5, 0, 1, 1.0f}}), w.jetzt());
    w.bis(28800);
    const int64_t swap = w.s;
    PRUEF(w.tausch(k1.get()) == nullptr);
    w.bis(swap + cdj::ERZ_RETIRE_MAX + 10 * N);
    PRUEF(w.frei.size() == 1 && w.frei[0].first == k0.get());
    if (w.frei.size() == 1) {
      const int64_t cap = swap + cdj::ERZ_RETIRE_MAX;
      std::printf("4b cap: handed back at sample %lld (cap %lld)\n", (long long)w.frei[0].second, (long long)cap);
      PRUEF(w.frei[0].second >= cap && w.frei[0].second <= cap + 2 * N);
      PRUEF(spitze(w.aus, cap - 2000, cap) > 0.2f);                                       // the voice still sounded
      PRUEF(spitze(w.aus, w.frei[0].second + 2 * N + 300, w.frei[0].second + 8 * N) == 0.0f);   // and has faded out
    }
    PRUEF(w.erz.retire_belegt() == 0 && w.erz.stimmen() == 0 && w.erz.ausklaenge() == 0);
    heap += w.az;
  }
  {  // 5: KitCache
    const fs::path dir = fs::path("/dev/shm") / ("test_erzeuger_weich_" + std::to_string(getpid()));
    fs::create_directories(dir / "k");
    const std::vector<float> d1 = {0.5f, 0.25f, -0.5f, 0.125f}, d2 = {0.1f, -0.1f, 0.2f, -0.2f, 0.3f, -0.3f};
    f32(dir / "k/a.f32", d1);
    f32(dir / "k/b.f32", d2);
    const auto json = [](const std::string& gain) {
      return R"({"schema":1,"name":"k",)" + gain + R"("klaenge":[
        {"note":0,"name":"a:0","datei":"a.f32","frames":2},
        {"note":1,"name":"b:0","datei":"b.f32","frames":3}]})";
    };
    text(dir / "k/kit.json", json(""));
    cdj::KitCache cache;
    std::string fehler;
    auto k1 = cdj::lade_kit_strom((dir / "k").string(), &fehler, &cache);
    PRUEF(k1 && fehler.empty());
    PRUEF(cache.dateilesungen() == 2 && cache.eintraege() == 2);
    auto k2 = cdj::lade_kit_strom((dir / "k").string(), &fehler, &cache);
    PRUEF(k2 && cache.dateilesungen() == 2);   // the reload read no .f32
    if (k1 && k2) {
      PRUEF(k1.get() != k2.get() && k1->generation != k2->generation);
      PRUEF(k1->klang[0].geteilt && k1->klang[0].geteilt == k2->klang[0].geteilt && k1->klang[1].ptr() == k2->klang[1].ptr());
      PRUEF(k1->klang[0].daten.empty() && k1->klang[0].werte() == d1.size());
      PRUEF(std::equal(d1.begin(), d1.end(), k1->klang[0].ptr()) && std::equal(d2.begin(), d2.end(), k2->klang[1].ptr()));
    }
    // a kit pair (kit:a+b) goes through the same cache
    auto kk = cdj::lade_kits_strom((dir / "k").string(), (dir / "k").string(), &fehler, &cache);
    (void)kk;
    PRUEF(cache.dateilesungen() == 2);
    // gain_db changed: a miss, correctly scaled; the old unscaled entries stay while k1 and k2 hold them
    text(dir / "k/kit.json", json(R"("gain_db":-6,)"));
    auto k3 = cdj::lade_kit_strom((dir / "k").string(), &fehler, &cache);
    PRUEF(k3 && fehler.empty() && cache.dateilesungen() == 4);
    if (k3) {
      const float g = (float)std::pow(10.0, -6.0 / 20.0);
      PRUEF(k3->klang[0].ptr() != k1->klang[0].ptr());
      PRUEF(k3->klang[0].ptr()[0] == 0.5f * g && k3->klang[0].ptr()[3] == 0.125f * g && k3->klang[1].ptr()[5] == -0.3f * g);
      PRUEF(std::fabs(k3->gain_db + 6.0) < 1e-12);
    }
    if (k1) PRUEF(k1->klang[0].ptr()[0] == 0.5f);   // the Kit that holds the unscaled buffer still reads it untouched
    // a changed file (new size, so a new key): a miss with the new content (one read: the unchanged b.f32 still hits its entry)
    k1.reset();
    k2.reset();
    kk.reset();
    k3.reset();
    f32(dir / "k/a.f32", {0.75f, 0.75f, 0.75f, 0.75f, 0.75f, 0.75f});
    text(dir / "k/kit.json", R"({"schema":1,"name":"k","klaenge":[{"note":0,"name":"a:0","datei":"a.f32","frames":3},
        {"note":1,"name":"b:0","datei":"b.f32","frames":3}]})");
    const uint64_t vorher = cache.dateilesungen();
    auto k4 = cdj::lade_kit_strom((dir / "k").string(), &fehler, &cache);
    PRUEF(k4 && cache.dateilesungen() == vorher + 1 && k4->klang[0].werte() == 6 && k4->klang[0].ptr()[5] == 0.75f);
    // eviction: cap 40 bytes, a kit of two 32-byte sounds is held, a second one then pushes the unused out, oldest first, never a held one
    cdj::KitCache klein(40);
    fs::create_directories(dir / "x");
    fs::create_directories(dir / "y");
    f32(dir / "x/p.f32", std::vector<float>(8, 0.1f));
    f32(dir / "x/q.f32", std::vector<float>(8, 0.2f));
    f32(dir / "y/r.f32", std::vector<float>(8, 0.3f));
    text(dir / "x/kit.json", R"({"schema":1,"name":"x","klaenge":[{"note":0,"name":"p:0","datei":"p.f32","frames":4},
        {"note":1,"name":"q:0","datei":"q.f32","frames":4}]})");
    text(dir / "y/kit.json", R"({"schema":1,"name":"y","klaenge":[{"note":0,"name":"r:0","datei":"r.f32","frames":4}]})");
    auto kx = cdj::lade_kit_strom((dir / "x").string(), &fehler, &klein);
    PRUEF(kx && klein.eintraege() == 2 && klein.bytes() == 64);   // held: kept above the cap
    kx.reset();
    auto ky = cdj::lade_kit_strom((dir / "y").string(), &fehler, &klein);
    PRUEF(ky && klein.eintraege() == 1 && klein.bytes() == 32 && ky->klang[0].ptr()[7] == 0.3f);   // the unused went, the new one is held
    std::printf("5 cache: reads %llu, entries %zu, bytes %lld\n", (unsigned long long)cache.dateilesungen(), klein.eintraege(), (long long)klein.bytes());
    // errors come back as before (no cache entry, a reason)
    fs::remove(dir / "y/r.f32");
    fehler.clear();
    PRUEF(!cdj::lade_kit_strom((dir / "y").string(), &fehler, &klein) && fehler.find("r.f32") != std::string::npos);
    fs::remove_all(dir);
  }
  {  // 6: the allocation trap over cases 1 to 4b
    if (ALLOC_ABFANG_VERFUEGBAR) {
      std::printf("6 trap: allocations %ld, frees %ld, locks %ld, sleeps %ld\n", heap.alloc, heap.frei, heap.sperren, heap.schlafen);
      PRUEF(heap.summe() == 0);
    } else {
      std::printf("6 trap: skipped (sanitizer build)\n");
    }
  }
  PRUEF_ENDE();
}
