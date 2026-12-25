// Effect chains on the workers of the HallPool (mixer_chain_pool.cpp): the same mixer with and without the pool, fed with the same signals.
//  (a) bit-equal over loads, removals, replacements, order changes, switches, silence and wake, with the compressor side chain and sends in use
//  (b) the workers really compute chains; without SCHED_FIFO, with the account off, for a single chain on the first strip and for cheap chains they do not
//  (c) a worker that does not start its job: the callback computes everything itself, still bit-equal, and no late event is counted
//  (d) the cost reading of the block is what the callback computed itself plus its waits, not the sum of all chains
//  (f) a worker that hangs is waited for, counted, and the chains stay in the callback for a while
//  (e) the callback allocates nothing
// Runs under ThreadSanitizer too (-DCYPHERDJ_TSAN=ON).
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <memory>
#include <string>
#include <thread>
#include <vector>

#include "cypherdj/cypher_bk_ffi.h"
#include "cypherdj/reverb_pool.h"
#include "cypherdj/mixer.h"
#include "check.h"
#include "alloc_intercept.h"   // last: replaces malloc and relatives

namespace sw = cypherdj::stellwerk;

constexpr int N = 256;
constexpr int STRIPS = 5;
static const struct { const char* path; } PATHS[STRIPS] = {{"deck/1"}, {"deck/2"}, {"pad/1"}, {"pad/2"}, {"place/5"}};

static CypherBk* graph(const std::string& json) {
  char f[256] = {};
  CypherBk* g = cypher_bk_neu(json.c_str(), 48000.0, f, sizeof f);
  if (!g) std::fprintf(stderr, "graph: %s\n", f);
  PRUEF(g != nullptr);
  return g;
}
static CypherBk* echo(double ms, double fb) {
  return graph(R"({"format":"baukasten/2","name":"echo","stimmen":1,"knoten":[{"id":"e","art":"eingang"},{"id":"d","art":"delay","zeit":)" + std::to_string(ms) +
               R"(,"fb":)" + std::to_string(fb) +
               R"(,"mix":0.5,"max":1000},{"id":"o","art":"ausgang"}],"kanten":[{"von":"e.l","nach":"d.l"},{"von":"e.r","nach":"d.r"},{"von":"d.l","nach":"o.l"},{"von":"d.r","nach":"o.r"}]})");
}

struct Run {
  std::unique_ptr<sw::ReglerTabelle> tab = std::make_unique<sw::ReglerTabelle>();
  std::unique_ptr<cdj::Mixer> m = std::make_unique<cdj::Mixer>(*tab);
  float ml[N], mr[N], cl[N], cr[N];
  std::vector<float> out;
  int64_t t = 0;
  long allocated = 0;
  int size = N;   // the length of the next block
  Run() {
    out.reserve(1 << 22);
    for (int k = 0; k < STRIPS; ++k) set(std::string(PATHS[k].path) + "/fader", -6.0f);
  }
  void set(const std::string& path, float w) {
    const int r = tab->suche(path.c_str());
    PRUEF(r >= 0);
    m->setze_sofort(r, w);
  }
  void block(bool silent) {
    const int N = size;   // the length of this block
    for (int k = 0; k < STRIPS; ++k)
      for (int i = 0; i < N; ++i) {
        const double x = static_cast<double>(t + i) * 2.0 * 3.14159265358979323846 / 48000.0;
        m->eingang_l(k)[i] = silent ? 0.0f : static_cast<float>(0.2 * std::sin((131.0 + 97.0 * k) * x) + 0.1 * std::sin((997.0 + 31.0 * k) * x));
        m->eingang_r(k)[i] = silent ? 0.0f : static_cast<float>(0.2 * std::sin((149.0 + 83.0 * k) * x));
      }
    t += N;
    m->fx_takt(static_cast<double>(t) / 22500.0, 128.0 / 60.0 / 48000.0);
    abfang_an();
    m->verarbeite(N, ml, mr, cl, cr);
    allocated += abfang_aus();
    out.insert(out.end(), ml, ml + N);
    out.insert(out.end(), mr, mr + N);
    out.insert(out.end(), cl, cl + N);
    out.insert(out.end(), cr, cr + N);
    CypherBk* f[8] = {};
    const int n = m->bk_frei(f, 8);
    for (int i = 0; i < n; ++i) cypher_bk_frei(f[i]);
  }
};

// What happens before block b, the same for every run
static void step(Run& r, int b) {
  r.size = b % 7 == 3 ? 64 : N;
  if (b == 0) {
    for (int k = 0; k < STRIPS; ++k) r.m->setze_chain_graph(k, 0, echo(5.0 + 3.0 * k, 0.5));
    r.m->setze_chain_graph(3, 1, echo(21.0, 0.4));
    r.m->setze_chain_graph(3, 2, echo(33.0, 0.4));
    r.set("deck/2/komp/an", 1.0f);
    r.set("deck/2/komp/sc", 1.0f);          // keyed by the input of deck/1
    r.set("pad/1/komp/an", 1.0f);
    r.set("pad/1/send/2", -12.0f);
    r.set("pad/2/pfl", 1.0f);
    r.set("pad/2/gate/an", 1.0f);           // gate and compressor share a scratch buffer of the mixer
    r.set("pad/2/gate/schwelle", -20.0f);
    r.set("deck/1/util/breite", 0.5f);
    r.m->fx_routing_setze(1);                // beat FX as an insert behind the chain
    r.m->fx_einheit_setze(0, cdj::BeatFx::ECHO, 0.5, 0.4f, 0.5f, 0.5, 0.5, true);
    r.m->fx_zuweisung_setze(0, 1, true);
  }
  if (b == 60) r.m->setze_chain_graph(1, 0, echo(40.0, 0.6));    // a replacement rings out
  if (b == 90) r.set("pad/2/order", 6.0f);
  if (b == 120) r.set("deck/1/on", 0.0f);
  if (b == 150) r.set("deck/1/on", 1.0f);
  if (b == 180) r.m->setze_chain_graph(2, 0, nullptr);
  if (b == 200) r.set("pad/2.2/mix", 0.3f);
  if (b == 1400) r.m->setze_chain_graph(2, 0, echo(9.0, 0.2));
}
static bool silent(int b) { return b >= 400 && b < 1300; }   // 4.8 s: the chains go to sleep and wake
constexpr int BLOCKS = 1700;

static const std::vector<float>& reference() {
  static const std::vector<float> ref = [] {
    Run r;
    for (int b = 0; b < BLOCKS; ++b) {
      step(r, b);
      r.block(silent(b));
    }
    float peak = 0.0f;
    for (float x : r.out) peak = std::fmax(peak, std::fabs(x));
    PRUEF(peak > 0.05f);
    return r.out;
  }();
  return ref;
}

static cdj::HallPoolEinstellung setup(int workers) {
  cdj::HallPoolEinstellung e;
  e.faeden = workers;
  return e;
}

static void against_reference(const char* name, Run& r) {
  const std::vector<float>& ref = reference();
  PRUEF(r.out.size() == ref.size());
  const bool equal = r.out.size() == ref.size() && std::memcmp(r.out.data(), ref.data(), ref.size() * sizeof(float)) == 0;
  std::printf("%-22s bit-equal %d, blocks on the pool %llu, chains on workers %llu, allocations %ld\n", name, equal,
              static_cast<unsigned long long>(r.m->chain_pool_blocks()), static_cast<unsigned long long>(r.m->chain_pool_units()), r.allocated);
  PRUEF(equal);
  PRUEF(!ALLOC_ABFANG_VERFUEGBAR || r.allocated == 0);
}

static void on_workers(int workers) {
  cdj::HallPool pool(setup(workers));
  pool.setze_fifo_test(true);
  Run r;
  r.m->setze_chain_pool(&pool);
  r.m->setze_chain_pool_min(0.0f);
  for (int b = 0; b < BLOCKS; ++b) {
    pool.block_anfang();
    step(r, b);
    r.block(silent(b));
  }
  against_reference(workers == 1 ? "one worker" : "three workers", r);
  PRUEF(r.m->chain_pool_blocks() > 400);
  PRUEF(r.m->chain_pool_units() > 300);
  PRUEF(pool.zurueck(cdj::HallPool::SPUR) == 0);
  PRUEF(pool.spaet(cdj::HallPool::CHAIN) == 0 && pool.spaet(cdj::HallPool::HALL) == 0);
  PRUEF(pool.an(cdj::HallPool::CHAIN) && pool.an(cdj::HallPool::HALL));
}

static void stalled_worker() {
  cdj::HallPool pool(setup(3));
  pool.setze_fifo_test(true);
  Run r;
  r.m->setze_chain_pool(&pool);
  r.m->setze_chain_pool_min(0.0f);
  for (int b = 0; b < BLOCKS; ++b) {
    pool.anhalten(b % 3 != 0);   // two of three blocks no worker starts a job
    pool.block_anfang();
    step(r, b);
    r.block(silent(b));
  }
  pool.anhalten(false);
  against_reference("stalled workers", r);
  PRUEF(pool.zurueck(cdj::HallPool::CHAIN) > 0);
  PRUEF(pool.spaet(cdj::HallPool::CHAIN) == 0);
  PRUEF(pool.an(cdj::HallPool::CHAIN));
}

static void stays_in_the_callback() {
  const auto blocks_on_pool = [](bool fifo, float least, int first, int count) {
    cdj::HallPool pool(setup(3));
    pool.setze_fifo_test(fifo);
    Run r;
    r.m->setze_chain_pool(&pool);
    r.m->setze_chain_pool_min(least);
    for (int k = first; k < first + count; ++k) r.m->setze_chain_graph(k, 0, echo(10.0, 0.3));
    for (int b = 0; b < 100; ++b) {
      pool.block_anfang();
      r.block(false);
    }
    return r.m->chain_pool_blocks();
  };
  PRUEF(blocks_on_pool(false, 0.0f, 0, 3) == 0);    // the workers do not run SCHED_FIFO
  PRUEF(blocks_on_pool(true, 1e9f, 0, 3) == 0);     // too cheap
  PRUEF(blocks_on_pool(true, 0.0f, 0, 1) == 0);     // the only chain sits on the first strip: nothing to overlap with
  PRUEF(blocks_on_pool(true, 0.0f, 0, 3) > 0);
  PRUEF(blocks_on_pool(true, 0.0f, 3, 1) > 0);
}

// Every reading of this clock is 1 us later on its own thread: a chain with one graph costs exactly 1 us.
static int64_t count_clock() noexcept {
  thread_local int64_t t = 0;
  return t += 1000;
}
static void cost_reading() {
  cdj::HallPool pool(setup(3));
  pool.setze_fifo_test(true);
  Run r;
  r.m->setze_chain_clock(&count_clock);
  for (int k = 0; k < 4; ++k) r.m->setze_chain_graph(k, 0, echo(10.0, 0.3));
  for (int b = 0; b < 10; ++b) r.block(false);
  r.m->chain_zeit_nehmen();
  r.block(false);
  PRUEF(r.m->chain_zeit_nehmen() == 4000);   // serial: the sum
  r.m->setze_chain_pool(&pool);
  r.m->setze_chain_pool_min(0.0f);
  pool.anhalten(true);   // no worker starts: the callback computes all four, nothing to wait for
  r.block(false);
  PRUEF(r.m->chain_zeit_nehmen() == 4000);
  pool.anhalten(false);
  bool shorter = false;
  for (int b = 0; b < 2000; ++b) {
    r.block(false);
    const uint64_t before = r.m->chain_pool_units();
    r.block(false);
    const int64_t own = 4 - static_cast<int64_t>(r.m->chain_pool_units() - before);   // of this block
    const int64_t first_and_second = r.m->chain_zeit_nehmen();
    PRUEF(first_and_second >= own * 1000);
    shorter = shorter || first_and_second < 8000;
  }
  PRUEF(shorter);
}

// A clock that keeps the second worker thread that reads it busy for longer than a block
static std::atomic<int> g_hang{0};
static std::thread::id g_callback;
static int64_t slow_clock() noexcept {
  if (g_hang.load() > 0 && std::this_thread::get_id() != g_callback && g_hang.fetch_sub(1) > 0) {
    const auto until = std::chrono::steady_clock::now() + std::chrono::milliseconds(12);
    while (std::chrono::steady_clock::now() < until) {}
  }
  return 0;
}
static void hanging_worker() {
  cdj::HallPool pool(setup(3));
  pool.setze_fifo_test(true);
  Run r;
  g_callback = std::this_thread::get_id();
  r.m->setze_chain_clock(&slow_clock);
  r.m->setze_chain_pool(&pool);
  r.m->setze_chain_pool_min(0.0f);
  for (int k = 0; k < 4; ++k) r.m->setze_chain_graph(k, 0, echo(10.0, 0.3));
  g_hang.store(1);
  int b = 0;
  for (; b < 20000 && r.m->chain_pool_hangs() == 0; ++b) r.block(false);
  PRUEF(r.m->chain_pool_hangs() == 1);
  PRUEF(pool.haengt(cdj::HallPool::CHAIN) == 1 && pool.haengt(cdj::HallPool::SPUR) == 0);
  const uint64_t blocks = r.m->chain_pool_blocks();
  for (int i = 0; i < 1000; ++i) r.block(false);   // 5.3 s: still paused
  PRUEF(r.m->chain_pool_blocks() == blocks);
  for (int i = 0; i < 1000; ++i) r.block(false);   // past the pause
  PRUEF(r.m->chain_pool_blocks() > blocks);
}

int main() {
  on_workers(3);
  on_workers(1);
  stalled_worker();
  stays_in_the_callback();
  cost_reading();
  hanging_worker();
  PRUEF_ENDE();
}
