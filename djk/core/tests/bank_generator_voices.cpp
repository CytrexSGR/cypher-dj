// Strudel machine plan, W0-3: the baseline of the stream kit player before the rack changes anything. Not a test and not in the quick gate
// (no add_test; the file name is not tests/test_*, so the test glob skips it); the numbers go into ~/messungen/<date>-rack-basis.md and are
// the reference for the voice budget decision (32 vs 64) in W2-C.
//
// What it measures (all without JACK, single thread, the Erzeuger driven directly like test_generator_kitklang.cpp does):
//   voices   Erzeuger::block with N kit voices (N = 0, 8, 16, 32 and ERZ_STIMMEN) that all sound for the whole measurement, 128 samples per
//            block, rate 1 (the fast path of KitLeser), rate != 1 (the general path: Catmull-Rom through warp_lies, +3 and -5 semitones) and
//            rate 1 with a 10 ms release (also the general path: any attack, release or hold leaves the fast path).
//            Time per block in microseconds: median, mean, p99, p99.9, max over all repetitions, and the spread of the per-repetition medians.
//   reload   lade_kits(<kit dir>/techno, <kit dir>/rec) (what a `kit:techno+rec` target does in the net thread): cold (the page cache of the
//            kit files dropped with posix_fadvise(DONTNEED) before each run) and warm (files cached), plus lade_kit of each folder alone.
//
// Self checks (exit 1 on failure; --probe runs them with a short measurement): every case really holds N voices from the first measured
// block to the last, the output of N > 0 voices is not silent and the output of 0 voices is, block() with 32 voices allocates, locks and
// sleeps nowhere (alloc_intercept.h; skipped under ASan/TSan), the kits load and are not empty.
//
//   full_soundpath (rack W2-C): the same voices, but every one carries all sound parameters in its event (voll_param): the worst case for the voice budget decision
//            (32 or 64 voices below 30% of a block); the case at ERZ_STIMMEN voices is the figure ADR 024 quotes.
//
//   klangweg (--nur-klangweg, rack W2-A) the per-voice sound path after the reader: KitLeser + KitKlangweg (kit_klangweg.h) for 32 voices of 128
//            samples, in ns per sample and voice and as the share of one block, for a few parameter sets (off, low pass, all stages on).
//            Budget of the plan: 32 such voices below 15% of a block, which is about 0.098 us per sample and voice (the plan's other figure,
//            0.6 us, would be about 92% of a block for 32 voices: the two do not agree, see the W2-A report).
//
// Call: bank_erzeuger_stimmen [--probe] [--kits <dir>] [--bloecke N] [--wdh N] [--nur-stimmen] [--nur-laden] [--nur-klangweg]
//   the kit dir defaults to $CYPHERDJ_KIT_ORDNER, else $HOME/.config/cypherdj/kits (the folder the studio reads).
// Every measured line is one line of "key value" pairs, so a script (and the result file) can take them as they are.
#include <fcntl.h>
#include <time.h>
#include <unistd.h>

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <memory>
#include <string>
#include <vector>

#include "cypherdj/generator.h"
#include "cypherdj/kit.h"
#include "cypherdj/kit_cache.h"
#include "cypherdj/kit_klangweg.h"
#include "cypherdj/kit_param_ev.h"
#include "cypherdj/dsp/denormal.h"
#include "alloc_intercept.h"   // last: replaces malloc and relatives. Exactly one translation unit per program includes it.

namespace {

constexpr int N = 128;                 // samples per block, the quantum the studio runs at
constexpr double BLOCK_US = N * 1e6 / 48000.0;   // 2666.7 us: the time one block may take at most
constexpr int64_t KLANG_FRAMES = 12 * 48000;     // 12 s per sound: outlasts 3100 blocks at the highest rate (1.19) with room
constexpr int ONSET_WDH = 200;         // repetitions of the onset measurement (two blocks each)
constexpr int WARM = 100;              // blocks after the onset that are not measured (voice start, first cache fill)

int fehler = 0;

#define PRUEF(bed)                                                                       \
  do {                                                                                   \
    if (!(bed)) {                                                                        \
      std::fprintf(stderr, "%s:%d: check failed: %s\n", __FILE__, __LINE__, #bed);       \
      ++fehler;                                                                          \
    }                                                                                    \
  } while (0)

int64_t jetzt_ns() {
  timespec t;
  clock_gettime(CLOCK_MONOTONIC, &t);
  return (int64_t)t.tv_sec * 1000000000LL + t.tv_nsec;
}

// 32 sounds, each its own buffer (a shared one would let all voices hit the same cache lines): a deterministic mix of a sine and noise.
std::unique_ptr<cdj::Kit> baue_kit(int stimmen) {
  auto k = std::make_unique<cdj::Kit>();
  k->name = "bank";
  uint32_t z = 12345u;
  for (int note = 0; note < stimmen; ++note) {
    cdj::KitKlang& kl = k->klang[note];
    kl.frames = KLANG_FRAMES;
    kl.ende = KLANG_FRAMES;
    kl.daten.resize((size_t)KLANG_FRAMES * 2);
    const double hz = 110.0 * std::pow(2.0, note / 12.0);
    for (int64_t i = 0; i < KLANG_FRAMES; ++i) {
      z = z * 1664525u + 1013904223u;
      const float rausch = ((float)(z >> 8) / 8388608.0f - 1.0f) * 0.05f;
      const float s = 0.2f * (float)std::sin(2.0 * M_PI * hz * (double)i / 48000.0) + rausch;
      kl.daten[(size_t)(2 * i)] = s;
      kl.daten[(size_t)(2 * i + 1)] = -s * 0.9f;
    }
    ++k->n;
  }
  return k;
}

struct Welt {
  cdj::Karte karte{128.0, 0};
  std::unique_ptr<cdj::Erzeuger> erz = std::make_unique<cdj::Erzeuger>();
  std::vector<float> puffer_l = std::vector<float>(N), puffer_r = std::vector<float>(N);
  float* l[cdj::MIX_KANAELE] = {};
  float* r[cdj::MIX_KANAELE] = {};
  int64_t s = 0;
  Welt() { l[0] = puffer_l.data(); r[0] = puffer_r.data(); }   // stream 1 only: the other entries are null (not mixed)
  // Runs one block; returns the largest |sample| written.
  float block() {
    std::fill(puffer_l.begin(), puffer_l.end(), 0.0f);
    std::fill(puffer_r.begin(), puffer_r.end(), 0.0f);
    erz->block(karte, s, N, l, r);
    s += N;
    float m = 0.0f;
    for (int i = 0; i < N; ++i) m = std::max({m, std::fabs(puffer_l[(size_t)i]), std::fabs(puffer_r[(size_t)i])});
    return m;
  }
};

struct Fall {
  int stimmen;
  double halbton;   // 0: rate 1 (fast path)
  const char* name;
  float release = -1.0f;   // seconds, -1: none; any release (or attack, hold) takes the general reader even at rate 1
  bool voll = false;       // rack W2-C: every voice carries the "all stages on" sound parameters of the klangweg bench in its event (tail codes 80..106)
};

// The heaviest voice the rack can ask for: low pass 24 dB with resonance and envelope, high pass, shape, distort, crush, coarse, pan, gain,
// decay/sustain envelope and accelerate. Same values as the "all_on" case of the klangweg bench below.
void voll_param(cdj::KitKlangParam& p) {
  using namespace cdj;
  kit_param_setze(p, KP_CUTOFF, 900.0f);   kit_param_setze(p, KP_RESONANCE, 12.0f); kit_param_setze(p, KP_HCUTOFF, 120.0f);
  kit_param_setze(p, KP_LPENV, 2.5f);      kit_param_setze(p, KP_LPATTACK, 0.01f);  kit_param_setze(p, KP_FTYPE, 2.0f);
  kit_param_setze(p, KP_SHAPE, 0.4f);      kit_param_setze(p, KP_DISTORT, 0.5f);    kit_param_setze(p, KP_CRUSH, 10.0f);
  kit_param_setze(p, KP_COARSE, 2.0f);     kit_param_setze(p, KP_PAN, 0.2f);        kit_param_setze(p, KP_GAIN, 1.5f);
  kit_param_setze(p, KP_DECAY, 0.3f);      kit_param_setze(p, KP_SUSTAIN, 0.4f);    kit_param_setze(p, KP_ACCELERATE, 0.05f);
}

struct Ergebnis {
  std::vector<double> us;          // all blocks of all repetitions
  std::vector<double> med_je_wdh;  // median of each repetition
  bool stimmen_ok = true, laut_ok = true, alloc_ok = true;
  long alloc_summe = 0;
};

double perz(std::vector<double>& v, double p) {   // v sorted
  if (v.empty()) return 0.0;
  const size_t i = std::min(v.size() - 1, (size_t)std::floor(p * (double)v.size()));
  return v[i];
}

// A fresh Erzeuger with `stimmen` voices announced at beat 0 (the onsets happen in the first blocks).
void szene(Welt& w, const Fall& f, const cdj::Kit& kit) {
  w.erz->setze_strom(1, &kit);
  if (f.stimmen == 0) return;
  cdj::ErzFenster fe{};
  fe.strom = 1;
  fe.sendung = 1;
  fe.ab_beat = 0.0;
  fe.bis_beat = 4.0;
  for (int i = 0; i < f.stimmen; ++i) {
    cdj::ErzEv ev{0.0, i, 1, 0.8f};
    ev.halbton = (float)f.halbton;   // the tail code 3 path: rate 2^(halbton/12), the general reader when != 0
    ev.release = f.release;          // the tail code 6 path
    if (f.voll) voll_param(ev.kp);
    fe.ev[fe.n++] = ev;
  }
  w.erz->fenster(fe, w.karte.beat_at(0.0));
}

// The cost of the blocks that start the voices: the slower of the first two blocks (the onset sample is in the first one; the second is the control).
double onset_us(const Fall& f, const cdj::Kit& kit) {
  Welt w;
  szene(w, f, kit);
  double m = 0.0;
  for (int i = 0; i < 2; ++i) {
    const int64_t t0 = jetzt_ns();
    w.block();
    m = std::max(m, (double)(jetzt_ns() - t0) / 1000.0);
  }
  return m;
}

// One repetition: a fresh Erzeuger, `stimmen` voices at beat 0, WARM blocks unmeasured, then `bloecke` measured blocks.
void lauf(const Fall& f, const cdj::Kit& kit, int bloecke, bool mit_abfang, Ergebnis& e) {
  Welt w;
  szene(w, f, kit);
  for (int i = 0; i < WARM; ++i) w.block();
  std::vector<double> mine;
  mine.reserve((size_t)bloecke);
  bool stimmen_ok = w.erz->stimmen() == f.stimmen;
  float stumm_max = 0.0f;
  long alloc_summe = 0;
  for (int i = 0; i < bloecke; ++i) {
    if (mit_abfang) abfang_an();
    const int64_t t0 = jetzt_ns();
    const float m = w.block();
    const int64_t t1 = jetzt_ns();
    if (mit_abfang) {
      abfang_aus();
      alloc_summe += abfang_zahlen().summe();
    }
    stumm_max = std::max(stumm_max, m);
    if (i == 0 || i == bloecke - 1) stimmen_ok = stimmen_ok && w.erz->stimmen() == f.stimmen;
    mine.push_back((double)(t1 - t0) / 1000.0);
  }
  e.stimmen_ok = e.stimmen_ok && stimmen_ok;
  e.laut_ok = e.laut_ok && (f.stimmen > 0 ? stumm_max > 0.001f : stumm_max == 0.0f);
  e.alloc_summe += alloc_summe;
  std::vector<double> sortiert = mine;
  std::sort(sortiert.begin(), sortiert.end());
  e.med_je_wdh.push_back(perz(sortiert, 0.5));
  e.us.insert(e.us.end(), mine.begin(), mine.end());
}

void stimmen_messen(int bloecke, int wdh, bool probe) {
  double leer_med = 0.0;   // the median of the idle case: the fixed cost of Erzeuger::block without a voice
  const std::vector<Fall> faelle = {
      {0, 0.0, "idle"},        {8, 0.0, "rate1"},     {16, 0.0, "rate1"},    {32, 0.0, "rate1"},
      {8, 3.0, "rate+3st"},    {16, 3.0, "rate+3st"}, {32, 3.0, "rate+3st"},
      {8, -5.0, "rate-5st"},   {16, -5.0, "rate-5st"}, {32, -5.0, "rate-5st"},
      {8, 0.0, "rate1+release10ms", 0.01f}, {16, 0.0, "rate1+release10ms", 0.01f}, {32, 0.0, "rate1+release10ms", 0.01f},
      {16, 0.0, "full_soundpath", -1.0f, true}, {32, 0.0, "full_soundpath", -1.0f, true},
  };
  std::vector<Fall> alle = faelle;
  if (cdj::ERZ_STIMMEN > 32) alle.push_back({cdj::ERZ_STIMMEN, 0.0, "full_soundpath", -1.0f, true});   // the voice budget decision (ADR 024)
  std::unique_ptr<cdj::Kit> kit = baue_kit(cdj::ERZ_STIMMEN);
  std::printf("# voices: block=%d samples (%.1f us available), %d measured blocks x %d repetitions, %d warm-up blocks\n", N, BLOCK_US, bloecke, wdh, WARM);
  for (const Fall& f : alle) {
    Ergebnis e;
    // the allocation trap runs in the 32 voice rate-1 case and the 32 voice general-path case (the voice start is outside the window: WARM)
    const bool abfang = ALLOC_ABFANG_VERFUEGBAR && f.stimmen == cdj::ERZ_STIMMEN;
    for (int i = 0; i < wdh; ++i) lauf(f, *kit, bloecke, abfang, e);
    std::vector<double> v = e.us;
    std::sort(v.begin(), v.end());
    double summe = 0.0;
    for (double x : v) summe += x;
    std::vector<double> m = e.med_je_wdh;
    std::sort(m.begin(), m.end());
    const double med = perz(v, 0.5);
    if (f.stimmen == 0) leer_med = med;
    std::printf("voices=%d path=%s median_us=%.2f mean_us=%.2f p99_us=%.2f p999_us=%.2f max_us=%.2f rep_median_min_us=%.2f rep_median_max_us=%.2f "
                "per_voice_us=%.3f block_load_pct=%.2f\n",
                f.stimmen, f.name, med, summe / (double)v.size(), perz(v, 0.99), perz(v, 0.999), v.back(), m.front(), m.back(),
                f.stimmen > 0 ? (med - leer_med) / f.stimmen : 0.0, 100.0 * med / BLOCK_US);
    if (f.stimmen > 0) {
      std::vector<double> o;
      for (int i = 0; i < ONSET_WDH; ++i) o.push_back(onset_us(f, *kit));
      std::sort(o.begin(), o.end());
      std::printf("onset voices=%d path=%s runs=%d median_us=%.2f p99_us=%.2f max_us=%.2f\n", f.stimmen, f.name, ONSET_WDH, perz(o, 0.5), perz(o, 0.99), o.back());
    }
    PRUEF(e.stimmen_ok);
    PRUEF(e.laut_ok);
    if (abfang) {
      std::printf("alloc_trap voices=%d path=%s alloc+free+lock+sleep_in_measured_blocks=%ld\n", f.stimmen, f.name, e.alloc_summe);
      PRUEF(e.alloc_summe == 0);
    }
  }
  if (ALLOC_ABFANG_VERFUEGBAR) {   // positive control: the trap sees an allocation inside its window, else a 0 above means nothing
    abfang_an();
    auto* p = new int[16];
    p[0] = 1;
    const long n = abfang_aus();
    delete[] p;
    std::printf("alloc_trap positive_control_allocs=%ld\n", n);
    PRUEF(n > 0);
  }
  if (probe && !ALLOC_ABFANG_VERFUEGBAR) std::printf("# alloc trap not available (sanitizer build): skipped\n");
}

// ---- reload ----

void kalt_machen(const std::string& ordner) {   // drop the clean cached pages of every file of the folder (works without root)
  for (const auto& d : std::filesystem::directory_iterator(ordner)) {
    if (!d.is_regular_file()) continue;
    const int fd = ::open(d.path().c_str(), O_RDONLY);
    if (fd < 0) continue;
    ::posix_fadvise(fd, 0, 0, POSIX_FADV_DONTNEED);
    ::close(fd);
  }
}

uintmax_t ordner_bytes(const std::string& ordner) {
  uintmax_t b = 0;
  for (const auto& d : std::filesystem::directory_iterator(ordner))
    if (d.is_regular_file()) b += d.file_size();
  return b;
}

struct Zeiten {
  std::vector<double> ms;
  void ausgeben(const char* was, const char* kalt, uintmax_t bytes, int sounds) {
    std::vector<double> v = ms;
    std::sort(v.begin(), v.end());
    const double med = perz(v, 0.5);
    std::printf("reload=%s cache=%s runs=%zu median_ms=%.1f min_ms=%.1f max_ms=%.1f sounds=%d bytes=%ju mib_per_s=%.0f\n", was, kalt, v.size(), med,
                v.front(), v.back(), sounds, bytes, med > 0.0 ? ((double)bytes / 1048576.0) / (med / 1000.0) : 0.0);
  }
};

template <class F>
void lade_messen(const char* was, const std::vector<std::string>& ordner, F laden, int wdh) {
  uintmax_t bytes = 0;
  for (const std::string& o : ordner) bytes += ordner_bytes(o);
  for (int kalt = 1; kalt >= 0; --kalt) {
    Zeiten z;
    int sounds = 0;
    for (int i = 0; i < wdh; ++i) {
      if (kalt) for (const std::string& o : ordner) kalt_machen(o);
      std::string err;
      const int64_t t0 = jetzt_ns();
      std::unique_ptr<cdj::Kit> k = laden(&err);
      const int64_t t1 = jetzt_ns();
      PRUEF(k != nullptr);
      if (!k) { std::fprintf(stderr, "load failed: %s\n", err.c_str()); return; }
      sounds = k->n;
      PRUEF(k->n > 0);
      z.ms.push_back((double)(t1 - t0) / 1e6);
    }
    z.ausgeben(was, kalt ? "cold" : "warm", bytes, sounds);
  }
}

void laden_messen(const std::string& dir, int wdh) {
  const std::string techno = dir + "/techno", rec = dir + "/rec";
  if (!std::filesystem::exists(techno + "/kit.json") || !std::filesystem::exists(rec + "/kit.json")) {
    std::fprintf(stderr, "kit folders techno and rec not found under %s\n", dir.c_str());
    ++fehler;
    return;
  }
  std::printf("# reload: kit dir %s (warm: files in the page cache, cold: pages dropped with posix_fadvise before each run)\n", dir.c_str());
  lade_messen("techno+rec", {techno, rec}, [&](std::string* e) { return cdj::lade_kits(techno, rec, e); }, wdh);
  lade_messen("techno", {techno}, [&](std::string* e) { return cdj::lade_kit(techno, e); }, wdh);
  lade_messen("rec", {rec}, [&](std::string* e) { return cdj::lade_kit(rec, e); }, wdh);
  // Rack W1-A: the reload of an unchanged kit through the stream cache (what a Strudel hot reload does now). The first load fills the cache and is
  // not timed; each timed one finds every .f32 in it and costs a JSON parse. Acceptance: median < 5 ms, no file read.
  {
    cdj::KitCache cache;
    std::string err;
    auto erst = cdj::lade_kits_strom(techno, rec, &err, &cache);
    PRUEF(erst != nullptr);
    erst.reset();   // nobody holds it: the cache alone keeps the data (below its cap)
    const uint64_t gelesen = cache.dateilesungen();
    Zeiten z;
    int sounds = 0;
    for (int i = 0; i < wdh; ++i) {
      const int64_t t0 = jetzt_ns();
      std::unique_ptr<cdj::Kit> k = cdj::lade_kits_strom(techno, rec, &err, &cache);
      const int64_t t1 = jetzt_ns();
      PRUEF(k != nullptr);
      if (!k) { std::fprintf(stderr, "load failed: %s\n", err.c_str()); break; }
      sounds = k->n;
      z.ms.push_back((double)(t1 - t0) / 1e6);
    }
    if (!z.ms.empty()) {
      z.ausgeben("techno+rec via KitCache", "warm", ordner_bytes(techno) + ordner_bytes(rec), sounds);
      std::vector<double> v = z.ms;
      std::sort(v.begin(), v.end());
      PRUEF(perz(v, 0.5) < 5.0);
    }
    std::printf("reload=techno+rec via KitCache file_reads_in_timed_runs=%llu cache_bytes=%lld\n", (unsigned long long)(cache.dateilesungen() - gelesen),
                (long long)cache.bytes());
    PRUEF(cache.dateilesungen() == gelesen);
  }
}

}  // namespace

// ---------------------------------------------------------------------------------------------------------------------------------------
// klangweg: KitLeser + KitKlangweg, 32 voices, blocks of 128 samples, no Erzeuger around them (what the voice code adds per sample).
struct KwFall {
  const char* name;
  std::vector<int> bits;
  void (*setze)(cdj::KitKlangParam&);
};

void klangweg_messen(int bloecke, int wdh, bool probe) {
  constexpr int V = 32;
  const std::vector<KwFall> faelle = {
      {"reader_only", {}, [](cdj::KitKlangParam&) {}},
      {"klangweg_neutral", {}, [](cdj::KitKlangParam&) {}},
      {"lowpass", {cdj::KP_CUTOFF, cdj::KP_RESONANCE}, [](cdj::KitKlangParam& p) { p.cutoff = 1200.0f; p.resonance = 8.0f; }},
      {"lowpass_24db", {cdj::KP_CUTOFF, cdj::KP_RESONANCE, cdj::KP_FTYPE}, [](cdj::KitKlangParam& p) { p.cutoff = 1200.0f; p.resonance = 8.0f; p.ftype = 2; }},
      {"lp_hp_env", {cdj::KP_CUTOFF, cdj::KP_HCUTOFF, cdj::KP_LPENV, cdj::KP_LPATTACK},
       [](cdj::KitKlangParam& p) { p.cutoff = 900.0f; p.hcutoff = 120.0f; p.lpenv = 2.5f; p.lpattack = 0.01f; }},
      {"all_on",
       {cdj::KP_CUTOFF, cdj::KP_RESONANCE, cdj::KP_HCUTOFF, cdj::KP_LPENV, cdj::KP_LPATTACK, cdj::KP_FTYPE, cdj::KP_SHAPE, cdj::KP_DISTORT, cdj::KP_CRUSH,
        cdj::KP_COARSE, cdj::KP_PAN, cdj::KP_GAIN, cdj::KP_DECAY, cdj::KP_SUSTAIN, cdj::KP_ACCELERATE},
       [](cdj::KitKlangParam& p) {
         p.cutoff = 900.0f; p.resonance = 12.0f; p.hcutoff = 120.0f; p.lpenv = 2.5f; p.lpattack = 0.01f; p.ftype = 2; p.shape = 0.4f; p.distort = 0.5f;
         p.crush = 10.0f; p.coarse = 2.0f; p.pan = 0.2f; p.gain = 1.5f; p.decay = 0.3f; p.sustain = 0.4f; p.accelerate = 0.05f;
       }},
  };
  std::unique_ptr<cdj::Kit> kit = baue_kit(V);
  cypherdj::dsp::DenormalSchutz schutz;
  std::printf("# klangweg: %d voices (KitLeser + KitKlangweg), block=%d samples (%.1f us available), %d measured blocks x %d repetitions\n", V, N, BLOCK_US, bloecke, wdh);
  for (const KwFall& f : faelle) {
    std::vector<double> alle;
    bool laut = true;
    long summe_alloc = 0;
    for (int rep = 0; rep < wdh; ++rep) {
      std::vector<cdj::KitLeser> leser((size_t)V);
      std::vector<cdj::KitKlangweg> weg((size_t)V);
      cdj::KitKlangParam p;
      for (int b : f.bits) p.gesetzt |= 1u << b;
      f.setze(p);
      for (int v = 0; v < V; ++v) {
        cdj::KitEinsatz e;
        e.klang = &kit->klang[v];
        e.a = 0;
        e.b = KLANG_FRAMES;
        e.halten = true;
        PRUEF(leser[(size_t)v].starte(e));
        if (std::strcmp(f.name, "reader_only") != 0) {
          weg[(size_t)v].starte(p, 48000.0, -1);
          cdj::kit_leser_erweitern(leser[(size_t)v], p, false, 0.0, false, 0.0);
        }
      }
      const bool mit_weg = std::strcmp(f.name, "reader_only") != 0;
      float summe_betrag = 0.0f;
      auto block = [&]() {
        for (int v = 0; v < V; ++v)
          for (int i = 0; i < N; ++i) {
            float a, b;
            if (!leser[(size_t)v].schritt(a, b)) { a = b = 0.0f; }
            if (mit_weg) weg[(size_t)v].schritt(a, b);
            summe_betrag += std::fabs(a) + std::fabs(b);
          }
      };
      for (int i = 0; i < WARM; ++i) block();
      for (int i = 0; i < bloecke; ++i) {
        const bool abfang = ALLOC_ABFANG_VERFUEGBAR && rep == 0 && i < 200;
        if (abfang) abfang_an();
        const int64_t t0 = jetzt_ns();
        block();
        const int64_t t1 = jetzt_ns();
        if (abfang) { abfang_aus(); summe_alloc += abfang_zahlen().summe(); }
        alle.push_back((double)(t1 - t0) / 1000.0);
      }
      laut = laut && summe_betrag > 1.0f && summe_betrag == summe_betrag;
    }
    std::sort(alle.begin(), alle.end());
    double summe = 0.0;
    for (double x : alle) summe += x;
    const double med = perz(alle, 0.5);
    std::printf("klangweg case=%s voices=%d median_us=%.2f mean_us=%.2f p99_us=%.2f max_us=%.2f ns_per_sample_voice=%.2f block_load_pct=%.2f\n", f.name, V, med,
                summe / (double)alle.size(), perz(alle, 0.99), alle.back(), med * 1000.0 / (V * N), 100.0 * med / BLOCK_US);
    PRUEF(laut);
    if (ALLOC_ABFANG_VERFUEGBAR) {
      std::printf("alloc_trap case=%s alloc+free+lock+sleep_in_measured_blocks=%ld\n", f.name, summe_alloc);
      PRUEF(summe_alloc == 0);
    }
  }
  (void)probe;
}

int main(int argc, char** argv) {
  bool probe = false, stimmen = true, laden = true, klangweg = false;
  int bloecke = 3000, wdh = 5;
  std::string dir;
  if (const char* env = std::getenv("CYPHERDJ_KIT_ORDNER")) dir = env;
  if (dir.empty()) dir = std::string(std::getenv("HOME") ? std::getenv("HOME") : "") + "/.config/cypherdj/kits";
  for (int i = 1; i < argc; ++i) {
    const std::string a = argv[i];
    if (a == "--probe") { probe = true; bloecke = 300; wdh = 1; }
    else if (a == "--kits" && i + 1 < argc) dir = argv[++i];
    else if (a == "--bloecke" && i + 1 < argc) bloecke = std::max(10, std::atoi(argv[++i]));
    else if (a == "--wdh" && i + 1 < argc) wdh = std::max(1, std::atoi(argv[++i]));
    else if (a == "--nur-stimmen") laden = false;
    else if (a == "--nur-laden") stimmen = false;
    else if (a == "--nur-klangweg") { klangweg = true; stimmen = false; laden = false; }
    else { std::fprintf(stderr, "unknown argument %s\n", a.c_str()); return 2; }
  }
  if (klangweg) klangweg_messen(bloecke, wdh, probe);
  if (stimmen) stimmen_messen(bloecke, wdh, probe);
  if (laden) laden_messen(dir, probe ? 2 : 10);
  if (fehler) {
    std::fprintf(stderr, "%d check(s) failed\n", fehler);
    return 1;
  }
  std::printf("all checks green\n");
  return 0;
}
