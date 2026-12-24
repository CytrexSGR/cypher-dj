// One-source net, pin 6 (spec 2026-12-20-one-source, "Proof", part "The net comes first"): the cost case of the live mixer path.
//
// What it runs: a core with its loader in the same thread (like kern_kosten31), four decks playing (c1c0000000000c51 .. c54), all four DJ
// places sounding (deck/1, deck/2, pad/1, pad/2), sends and a return, a pad routed to bus 3, a compressor on deck/2, input pair 1 fed with a
// sine every cycle, a pad shot every two beats (alternating pad 1 and pad 2), the level reports and the envelope ring (written per cycle).
// Only Kern::zyklus is timed. A replaced operator new counts allocations while a flag is set around Kern::zyklus (real-time rule: none).
//
// Usage: kern_cost_live <cycles> <lane>      lane live4 (the only lane); one JSON line on stdout starting with {"lage"
//   (djk/tools/cost_lane.py parses it), and with KOSTEN_HASH=1 one line
//   HASH lane=live4 pm=<16 hex> out=<16 hex> blocks=<2000 + cycles> block=<block>
// Names: hash_pruefen.cmake parses "pm" and "out", so the names stay. Here pm is the digest of the level reports (every PEGEL and STUFE_PEGEL
// event: art, path bytes up to the terminator, pegel[0..6] as bits) and of every envelope ring record written in the cycle (slots 0..15 and the
// extension slot 16: band[0..5], k_leistung, spitze as bits). The extension channels that came after the pin was recorded (places without a
// player, nothing sounds on them in this lane) are not hashed; the self-check demands that they are all zero. out is the digest of the master out (audio ring, left block then right block per
// cycle). Both are FNV-1a over 32-bit words (events: 32-bit words and path bytes) of the 2000 warm-up cycles and the measured cycles, in the
// order records of the cycle, then events of the cycle. The setup cycles (load, start) are not hashed.
//
// Environment: KOSTEN_BLOCK (256 default or 128, anything else exit 4), KOSTEN_HASH=1, KOSTEN_PACE_US (sleep to the next period after each
// cycle, outside the timed part), COST_LIVE_NO_SHOTS=1 (the control: no shot is sent), COST_LIVE_BUDGET_US=<us> (exit 3 when p99.9 is above).
// JSON fields: lage, zyklen, median_us, p99_us, p999_us, max_us, over_budget (cycles above COST_LIVE_BUDGET_US, 0 when unset), decks_running,
// shots_started, shots_refused, level_events, ring_records (measured cycles), allocations (warm-up and measured cycles), block.
// Self-check (exit 2, one line on stderr): four decks running after the warm-up, no allocation, master peak above 0.01, every required level
// report seen without a gap longer than one report period, ring records at least cycles * block / 48 - 2, and (unless COST_LIVE_NO_SHOTS)
// every shot that is due inside the run got receipt 2 and none got 4, 6 or 7.
//
// Pins: the per-host hash pin lives in tests/cost/hash_pins.txt (lane live4), recorded 2026-12-20 with KOSTEN_HASH=1 kern_cost_live 3000 live4
// on the base commit 6155f8eb8 plus the earlier tasks of this strand (product code unchanged). Frozen: never regenerate to make a test green,
// a failing pin is a finding.
#include <time.h>
#include <unistd.h>

#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <map>
#include <memory>
#include <new>
#include <string>
#include <vector>

#include "cypherdj/hulls.h"
#include "cypherdj/core.h"
#include "cypherdj/schuss.h"

// allocation guard: counts every operator new while the watch flag is set (pattern of test_arr_kit_sink.cpp)
static std::atomic<bool> g_watch{false};
static std::atomic<long> g_allocations{0};
void* operator new(std::size_t n) {
  if (g_watch.load(std::memory_order_relaxed)) g_allocations.fetch_add(1, std::memory_order_relaxed);
  void* p = std::malloc(n ? n : 1);
  if (!p) throw std::bad_alloc();
  return p;
}
void operator delete(void* p) noexcept { std::free(p); }
void operator delete(void* p, std::size_t) noexcept { std::free(p); }

namespace {

constexpr int WARMUP = 2000;
constexpr double BPM = 128.0;
constexpr int64_t SAMPLES_PER_BEAT = 22500;   // 48000 * 60 / 128
constexpr int64_t REPORT_EVERY = 2400;        // samples between level reports (core_melden.cpp)
constexpr double START_BEAT = 8.0;            // the decks start here
constexpr double SETUP_END_BEAT = 10.0;       // the setup ends here, the warm-up starts
constexpr double FIRST_SHOT_BEAT = 16.0;
constexpr double SHOT_EVERY_BEATS = 2.0;
constexpr int SHOT_FRAMES = 9600;
// extension channels inside the pinned digest: slot 16 only (the pin is older than the other extension slots)
constexpr unsigned PINNED_EXTENSION_CHANNELS = 1;
constexpr uint64_t FNV_BASIS = 1469598103934665603ULL, FNV_PRIME = 1099511628211ULL;

int64_t now_ns() {
  timespec t;
  clock_gettime(CLOCK_MONOTONIC, &t);
  return static_cast<int64_t>(t.tv_sec) * 1000000000LL + t.tv_nsec;
}

uint64_t bits(float f) {
  uint32_t w;
  std::memcpy(&w, &f, 4);
  return w;
}

struct Fnv {
  uint64_t h = FNV_BASIS;
  void word(uint64_t w) { h = (h ^ w) * FNV_PRIME; }
};

struct Lauf {
  std::unique_ptr<unsigned char[]> mem{new unsigned char[CDJ_RING_BYTES]()};
  cdj_ring_kopf* ring = reinterpret_cast<cdj_ring_kopf*>(mem.get());
  std::unique_ptr<cdj::Befehlsring> cmd_ring{new cdj::Befehlsring()};
  std::unique_ptr<cdj::Ereignisring> event_ring{new cdj::Ereignisring()};
  std::unique_ptr<cdj::LaderRinge> loader_rings{new cdj::LaderRinge()};
  std::unique_ptr<cdj::Lader> loader;
  std::unique_ptr<cdj::Kern> core;
  struct Deleter { void operator()(unsigned char* p) const { std::free(p); } };
  std::unique_ptr<unsigned char, Deleter> env_mem;
  cdj_huellen_kopf* env_head = nullptr;
  int64_t id = 100;
  explicit Lauf(const std::string& dir) {
    loader.reset(new cdj::Lader(dir, 3800LL << 20));
    ring->version = CDJ_RING_VERSION;
    ring->rate = CDJ_RING_RATE;
    ring->kanaele = CDJ_RING_KANAELE;
    ring->cap = CDJ_RING_CAP;
    std::memcpy(ring->magic, "CDJB", 4);
    core.reset(new cdj::Kern(BPM, ring, cmd_ring.get(), event_ring.get()));
    core->verbinde_lader(loader_rings.get());
    env_mem.reset(static_cast<unsigned char*>(std::aligned_alloc(64, CDJ_HUELLEN_BYTES)));
    env_head = reinterpret_cast<cdj_huellen_kopf*>(env_mem.get());
    cdj_huellen_init(env_head);
    core->verbinde_huellen(env_head);
  }
  int64_t send(cdj::Befehl b, const char* source) {
    b.id = ++id;
    std::snprintf(b.quelle, sizeof b.quelle, "%s", source);
    cmd_ring->schiebe(b);
    return b.id;
  }
};

struct Shot {
  int64_t id = 0;
  double start_beat = 0.0;
  int64_t start_sample = 0;
  int status = 0;   // last receipt seen: 1 accepted, 2 started, 3 ended, 4/6/7 refused or cut
  bool started = false, refused = false;
};

// level reports the lane must see in every report period
const char* const REQUIRED[] = {"deck/1", "deck/2", "pad/1", "pad/2", "bus/1", "bus/2", "bus/3", "bus/4", "master", "cue",
                               "ein/1",  "ein/2",  "ein/3", "ein/4"};
constexpr int N_REQUIRED = sizeof REQUIRED / sizeof REQUIRED[0];

struct LevelView {
  int64_t last = -1;
  int64_t count = 0;
  int64_t max_gap = 0;
};

}  // namespace

int main(int argc, char** argv) {
  const int n = argc > 1 ? std::atoi(argv[1]) : 3000;
  const std::string lane = argc > 2 ? argv[2] : "live4";
  int block = 256;
  if (const char* b = std::getenv("KOSTEN_BLOCK")) {
    if (std::string(b) == "128") block = 128;
    else if (std::string(b) != "256") {
      std::fprintf(stderr, "kern_cost_live: KOSTEN_BLOCK must be 128 or 256\n");
      return 4;
    }
  }
  if (lane != "live4" || n < 1) {
    std::fprintf(stderr, "kern_cost_live: usage: kern_cost_live <cycles> live4\n");
    return 4;
  }
  const bool hash_on = std::getenv("KOSTEN_HASH") && std::string(std::getenv("KOSTEN_HASH")) == "1";
  const bool no_shots = std::getenv("COST_LIVE_NO_SHOTS") != nullptr;
  const double budget_us = std::getenv("COST_LIVE_BUDGET_US") ? std::atof(std::getenv("COST_LIVE_BUDGET_US")) : 0.0;
  const int64_t pace_ns = std::getenv("KOSTEN_PACE_US") ? static_cast<int64_t>(std::atof(std::getenv("KOSTEN_PACE_US")) * 1000.0) : 0;

  const std::string dir = "/dev/shm/kern_cost_live_" + std::to_string(::getpid());
  struct Cleanup {
    std::string d;
    ~Cleanup() { std::error_code ec; std::filesystem::remove_all(d, ec); }
  } cleanup{dir};
  std::filesystem::create_directories(dir);
  const char* const MATERIAL_ID[4] = {"c1c0000000000c51", "c1c0000000000c52", "c1c0000000000c53", "c1c0000000000c54"};
  {
    const int64_t total = static_cast<int64_t>(WARMUP + n) * block + static_cast<int64_t>(SETUP_END_BEAT) * SAMPLES_PER_BEAT;
    const int beats = static_cast<int>(total / SAMPLES_PER_BEAT) + 16;
    const std::string k = std::string("python3 ") + CYPHERDJ_DJK + "/core/tests/deck/click_rendition.py --ziel " + dir;
    int rc = 0;
    for (const char* m : MATERIAL_ID) rc |= std::system((k + " --material-id " + m + " --beats " + std::to_string(beats) + " > /dev/null").c_str());
    if (rc != 0) {
      std::fprintf(stderr, "kern_cost_live: material not made\n");
      return 2;
    }
  }

  std::unique_ptr<Lauf> lp(new Lauf(dir));
  Lauf& l = *lp;
  cdj::Kern& core = *l.core;
  std::vector<cdj::SchussPuffer*> outstanding;   // shot buffers the core holds; handed back in SCHUSS_FREI
  std::vector<Shot> shots;
  std::map<int64_t, size_t> shot_by_id;
  int64_t level_events = 0;
  LevelView views[N_REQUIRED];
  Fnv pm, out;
  uint64_t hashed_blocks = 0;
  int64_t ring_records = 0;
  int64_t unpinned_nonzero = 0;   // records of an extension channel outside the pin that carry anything but zero
  float master_peak = 0.0f;
  bool counting = false, hashing = false, measuring = false;
  int64_t view_start = 0;

  // input pair 1: 220 Hz sine at 0.2; 48000 samples hold exactly 220 periods, so the table wraps without a seam
  std::vector<float> sine(48000 + 256);
  for (size_t i = 0; i < sine.size(); ++i) sine[i] = 0.2f * static_cast<float>(std::sin(2.0 * M_PI * 220.0 * static_cast<double>(i % 48000) / 48000.0));

  auto feed_input = [&]() {
    const float* p = &sine[static_cast<size_t>(core.sample() % 48000)];
    core.ein(1, p, p);
    for (int k = 2; k <= 4; ++k) core.ein(k, nullptr, nullptr);
  };

  auto new_shot = [&](int nr) {   // outside the timed part: the buffer is allocated here
    Shot s;
    s.start_beat = FIRST_SHOT_BEAT + SHOT_EVERY_BEATS * nr;
    s.start_sample = std::llround(core.karte().sample_at(s.start_beat));
    const int pad = nr % 2 + 1;
    auto* p = new cdj::SchussPuffer();
    p->daten.resize(2 * static_cast<size_t>(SHOT_FRAMES));
    const double hz = pad == 1 ? 440.0 : 660.0;
    for (int i = 0; i < SHOT_FRAMES; ++i)
      p->daten[2 * i] = p->daten[2 * i + 1] = 0.3f * static_cast<float>(std::sin(2.0 * M_PI * hz * i / 48000.0));
    outstanding.push_back(p);
    cdj::Befehl b{};
    b.art = cdj::Befehl::SCHUSS;
    b.deck = pad;
    b.ab_beat = s.start_beat;
    b.nr = nr + 1;
    b.wert = -6.0f;
    b.politik = 1;
    b.fassung = 1;
    b.bpm_milli = 0;
    b.zeiger = p;
    std::snprintf(b.material_id, sizeof b.material_id, "%s", MATERIAL_ID[0]);
    s.id = l.send(b, "andreas");
    shot_by_id[s.id] = shots.size();
    shots.push_back(s);
  };

  auto free_buffer = [&](const void* z) {
    auto it = std::find(outstanding.begin(), outstanding.end(), z);
    if (it == outstanding.end()) return;
    delete *it;
    outstanding.erase(it);
  };

  auto hash_level = [&](const cdj::Ereignis& e) {
    pm.word(static_cast<uint64_t>(e.art));
    for (size_t i = 0; i < sizeof e.pfad && e.pfad[i]; ++i) pm.word(static_cast<uint64_t>(static_cast<unsigned char>(e.pfad[i])));
    for (int i = 0; i < 7; ++i) pm.word(bits(e.pegel[i]));
  };

  auto drain = [&]() {
    cdj::Ereignis e;
    while (l.event_ring->hole(e)) {
      if (e.art == cdj::Ereignis::SCHUSS_FREI) free_buffer(e.zeiger);
      else if (e.art == cdj::Ereignis::QUITTUNG) {
        auto it = shot_by_id.find(e.id);
        if (it != shot_by_id.end()) {
          Shot& s = shots[it->second];
          s.status = e.status;
          if (e.status == 2) s.started = true;
          if (e.status == 4 || e.status == 6 || e.status == 7) s.refused = true;
        }
      } else if (e.art == cdj::Ereignis::PEGEL || e.art == cdj::Ereignis::STUFE_PEGEL) {
        if (hashing) hash_level(e);
        if (counting && e.art == cdj::Ereignis::PEGEL) {
          ++level_events;
          for (int k = 0; k < N_REQUIRED; ++k)
            if (std::strcmp(e.pfad, REQUIRED[k]) == 0) {
              LevelView& s = views[k];
              const int64_t from = s.last >= 0 ? s.last : view_start;
              s.max_gap = std::max(s.max_gap, e.sample - from);
              s.last = e.sample;
              ++s.count;
            }
        }
      }
    }
  };

  int shot_nr = 0;
  auto send_due_shots = [&]() {
    if (no_shots) return;
    for (;;) {
      const double due_beat = FIRST_SHOT_BEAT + SHOT_EVERY_BEATS * shot_nr;
      if (core.karte().beat_at(static_cast<double>(core.sample())) < due_beat - 1.0) break;   // sent one beat ahead
      new_shot(shot_nr++);
    }
  };

  // one cycle: input, due shots, the timed core cycle, then the hashes and the drain (all outside the timed part)
  std::vector<double> times_us;
  times_us.reserve(static_cast<size_t>(n));
  int64_t pace_start = 0, pace_nr = 0;
  auto cycle = [&]() {
    feed_input();
    send_due_shots();
    const uint64_t ring_w0 = cdj_lade(&l.ring->w);
    const uint64_t env_w0 = cdj_lade(&l.env_head->w);
    g_watch.store(counting, std::memory_order_relaxed);
    const int64_t t0 = now_ns();
    core.zyklus(block, 0);
    const int64_t t1 = now_ns();
    g_watch.store(false, std::memory_order_relaxed);
    if (measuring) times_us.push_back(static_cast<double>(t1 - t0) / 1000.0);
    const uint64_t env_w1 = cdj_lade(&l.env_head->w);
    if (measuring) ring_records += static_cast<int64_t>(env_w1 - env_w0);
    if (hashing) {
      const float* ring_d = cdj_ring_daten_c(l.ring);
      for (int ch = 0; ch < 2; ++ch)
        for (int k = 0; k < block; ++k) {
          const float f = ring_d[((ring_w0 + static_cast<uint64_t>(k)) % CDJ_RING_CAP) * 4 + ch];
          out.word(bits(f));
          if (ch == 0) master_peak = std::max(master_peak, std::fabs(f));
        }
      ++hashed_blocks;
      for (uint64_t r = env_w0; r < env_w1; ++r)
        for (unsigned c = 0; c < CDJ_HUELLEN_KANAELE + CDJ_HUELLEN_ZUSATZ; ++c) {
          const cdj_huellen_satz* s = c < CDJ_HUELLEN_KANAELE ? cdj_huellen_ort(l.env_head, r, c) : cdj_huellen_zusatz_ort(l.env_head, r, c - CDJ_HUELLEN_KANAELE);
          if (c >= CDJ_HUELLEN_KANAELE + PINNED_EXTENSION_CHANNELS) {
            bool zero = s->k_leistung == 0.0f && s->spitze == 0.0f;
            for (int b = 0; b < 6; ++b) zero = zero && s->band[b] == 0.0f;
            if (!zero) ++unpinned_nonzero;
            continue;
          }
          for (int b = 0; b < 6; ++b) pm.word(bits(s->band[b]));
          pm.word(bits(s->k_leistung));
          pm.word(bits(s->spitze));
        }
    }
    drain();
    if (pace_ns > 0 && counting) {
      ++pace_nr;
      const int64_t target = pace_start + pace_nr * pace_ns;
      timespec ts;
      ts.tv_sec = target / 1000000000LL;
      ts.tv_nsec = target % 1000000000LL;
      clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, &ts, nullptr);
    }
  };
  auto setup_cycle = [&]() {
    cycle();
    l.loader->einmal(*l.loader_rings);
  };

  // ---- setup (not hashed, not counted): load the four decks, then set the controls, start the decks at beat 8 ----
  for (int d = 1; d <= 4; ++d) {
    cdj::Befehl b{};
    b.art = cdj::Befehl::DECK_LADEN;
    b.deck = d;
    std::snprintf(b.material_id, sizeof b.material_id, "%s", MATERIAL_ID[d - 1]);
    b.bpm = BPM;
    b.fassung = 1;
    b.mit_stems = 0;
    l.send(b, "leitstand");
  }
  for (int i = 0; i < 10; ++i) setup_cycle();
  for (int i = 0; i < 200; ++i) {
    bool all_loaded = true;
    for (int d = 1; d <= 4; ++d) all_loaded = all_loaded && core.deck(d).geladen();
    if (all_loaded) break;
    setup_cycle();
  }
  for (int d = 1; d <= 4; ++d)
    if (!core.deck(d).geladen()) {
      std::fprintf(stderr, "kern_cost_live: self-check failed: deck %d not loaded after setup\n", d);
      return 2;
    }
  // the controls are written after the loads on purpose: the deck load command closes the place fader, sets PFL to 0 and resets the stems,
  // so only these rows are overwritten, and only by the load
  struct Control { const char* path; float value; };
  const Control CONTROLS[] = {{"keylock", 0.0f},          {"deck/1/fader", -3.0f},  {"deck/2/fader", -4.0f},    {"pad/1/fader", -5.0f},
                           {"pad/2/fader", -6.0f},     {"deck/1/send/2", -12.0f}, {"pad/2/send/2", -14.0f},  {"fx/2/rueckweg", -6.0f},
                           {"pad/1/ziel", 3.0f},       {"bus/3/fader", -1.0f},    {"deck/2/komp/an", 1.0f}};
  for (const Control& r : CONTROLS)
    if (!core.regler_setzen(r.path, r.value)) {
      std::fprintf(stderr, "kern_cost_live: self-check failed: regler_setzen(%s) refused\n", r.path);
      return 2;
    }
  for (int d = 1; d <= 4; ++d) {
    cdj::Befehl s{};
    s.art = cdj::Befehl::DECK_START;
    s.deck = d;
    s.ab_beat = START_BEAT;
    s.quell_beat = 0.0;
    l.send(s, "andreas");
  }
  while (core.karte().beat_at(static_cast<double>(core.sample())) < SETUP_END_BEAT) setup_cycle();

  // ---- warm-up (hashed, counted) and measured cycles ----
  counting = true;
  hashing = true;
  view_start = core.sample();
  pace_start = now_ns();
  for (int i = 0; i < WARMUP; ++i) {
    cycle();
    l.loader->einmal(*l.loader_rings);
  }
  int decks_running = 0;
  for (int d = 1; d <= 4; ++d) decks_running += core.deck(d).laeuft() ? 1 : 0;
  measuring = true;
  for (int i = 0; i < n; ++i) cycle();
  const int64_t end_sample = core.sample();

  std::sort(times_us.begin(), times_us.end());
  auto q = [&](double p) { return times_us[std::min(times_us.size() - 1, static_cast<size_t>(p * static_cast<double>(times_us.size())))]; };
  int64_t over = 0;
  if (budget_us > 0.0)
    for (double t : times_us)
      if (t > budget_us) ++over;
  int64_t started = 0, refused = 0;
  for (const Shot& s : shots) {
    started += s.started ? 1 : 0;
    refused += s.refused ? 1 : 0;
  }
  const long allocations = g_allocations.load();

  if (hash_on)
    std::printf("HASH lane=%s pm=%016llx out=%016llx blocks=%llu block=%d\n", lane.c_str(), static_cast<unsigned long long>(pm.h),
                static_cast<unsigned long long>(out.h), static_cast<unsigned long long>(hashed_blocks), block);
  std::printf("{\"lage\": \"%s\", \"zyklen\": %d, \"median_us\": %.1f, \"p99_us\": %.1f, \"p999_us\": %.1f, \"max_us\": %.1f, \"over_budget\": %lld, "
              "\"decks_running\": %d, \"shots_started\": %lld, \"shots_refused\": %lld, \"level_events\": %lld, \"ring_records\": %lld, "
              "\"allocations\": %ld, \"block\": %d}\n",
              lane.c_str(), n, q(0.5), q(0.99), q(0.999), times_us.back(), static_cast<long long>(over), decks_running,
              static_cast<long long>(started), static_cast<long long>(refused), static_cast<long long>(level_events),
              static_cast<long long>(ring_records), allocations, block);
  std::fflush(stdout);

  // ---- self-check ----
  auto fail = [&](const std::string& was) {
    std::fprintf(stderr, "kern_cost_live: self-check failed: %s\n", was.c_str());
    return 2;
  };
  if (decks_running != 4) return fail("only " + std::to_string(decks_running) + " of 4 decks running after the warm-up");
  if (allocations != 0) return fail(std::to_string(allocations) + " allocation(s) inside Kern::zyklus");
  if (unpinned_nonzero != 0) return fail(std::to_string(unpinned_nonzero) + " envelope record(s) on a silent extension channel are not zero");
  if (master_peak <= 0.01f) return fail("master peak " + std::to_string(master_peak) + " is not above 0.01");
  for (int k = 0; k < N_REQUIRED; ++k) {
    const LevelView& s = views[k];
    if (s.count == 0) return fail(std::string("no level report for ") + REQUIRED[k]);
    const int64_t gap = std::max(s.max_gap, end_sample - s.last);
    if (gap > REPORT_EVERY + block) return fail(std::string("level report gap for ") + REQUIRED[k] + " is " + std::to_string(gap) + " samples");
  }
  const int64_t want_records = static_cast<int64_t>(n) * block / 48 - 2;
  if (ring_records < want_records)
    return fail("ring records " + std::to_string(ring_records) + " below " + std::to_string(want_records));
  if (!no_shots) {
    int due = 0;
    for (const Shot& s : shots) {
      if (s.refused) return fail("shot at beat " + std::to_string(s.start_beat) + " was refused or cut (receipt " + std::to_string(s.status) + ")");
      if (s.start_sample + 2 * block <= end_sample) {
        ++due;
        if (!s.started) return fail("shot at beat " + std::to_string(s.start_beat) + " did not get receipt 2 (last receipt " + std::to_string(s.status) + ")");
      }
    }
    if (due == 0) return fail("no shot was due inside the run");
  }
  if (budget_us > 0.0 && q(0.999) > budget_us) {
    std::fprintf(stderr, "kern_cost_live: p99.9 %.1f us is above the budget %.1f us\n", q(0.999), budget_us);
    return 3;
  }
  lp.reset();   // the core first, then the buffers it may still hold
  for (cdj::SchussPuffer* p : outstanding) delete p;
  return 0;
}
