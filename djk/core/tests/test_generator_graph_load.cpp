// Graph load (2026-12-22): the real Erzeuger and the real GraphWerk in virtual time. The stub graphs cost a fixed time on a virtual
// clock; two workers are stepped by the test (take_job/finish_job), so a run is the same on every machine. Like the semaphores of
// the real werk, handing out a job wakes the idle workers at once, and a worker that finishes looks for the next one; which of
// the two is woken first is run both ways. Measured per case: lost periods (the callback ran past the block time) and the share
// of silent blocks per stream.
// No argument: the cases with their limits. `table`: one line per case without limits.
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <memory>
#include <string>
#include <utility>
#include <vector>

#include "cypherdj/cypher_bk_ffi.h"
#include "cypherdj/generator.h"
#include "cypherdj/graph_factory.h"
#include "check.h"

struct CypherBk {
  int64_t cost_ns = 0;    // what one block of this graph costs
  int64_t once_ns = 0;    // cost of the next block only (an outlier), 0: none
  int64_t open_ns = 0;    // cost while its own knob 1 is above the middle, 0: the knob does not matter
  float knob = 0.0f;      // knob 1 as last reported
  float level = 0.5f;     // what it sounds like
  int every = 0;          // every so many blocks one block costs peak_ns (a chord attack), 0: never
  int64_t peak_ns = 0;
  int blocks = 0;         // computed so far
};

namespace {
int64_t g_now = 0;          // virtual time, ns
bool g_in_callback = false;
long g_in_callback_blocks = 0;   // blocks computed by the callback
bool g_reversed = false;         // the other worker is woken first

int64_t virtual_clock() { return g_now; }

// What the next block of n frames costs; the costs of a graph are given for 256 frames.
int64_t next_cost(const CypherBk* h, size_t n) {
  int64_t c = h->open_ns > 0 && h->knob > 0.5f ? h->open_ns : h->cost_ns;
  if (h->every > 0 && h->blocks % h->every == h->every - 1) c = h->peak_ns;
  if (h->once_ns > 0) c = h->once_ns;
  return c * static_cast<int64_t>(n) / 256;
}
}  // namespace

extern "C" {
CypherBk* cypher_bk_neu(const char*, double, char*, size_t) { return new CypherBk; }
void cypher_bk_frei(CypherBk* h) { delete h; }
int32_t cypher_bk_note_an(CypherBk*, uint32_t, uint8_t, float) { return 0; }
int32_t cypher_bk_note_aus(CypherBk*, uint32_t, uint8_t) { return 0; }
int32_t cypher_bk_alle_aus(CypherBk*, uint32_t) { return 0; }
int32_t cypher_bk_regler(CypherBk* h, uint32_t nr, float v) {
  if (nr == 1) h->knob = v;
  return 0;
}
int32_t cypher_bk_regler_bei(CypherBk*, uint32_t, uint32_t, float) { return -2; }
int32_t cypher_bk_block(CypherBk* h, float* l, float* r, size_t n) {
  g_now += next_cost(h, n);   // the clock of whoever computes: the callback, or a worker the driver has set to its start time
  h->once_ns = 0;
  ++h->blocks;
  if (g_in_callback) ++g_in_callback_blocks;
  std::fill(l, l + n, h->level);
  std::fill(r, r + n, h->level);
  return 0;
}
uint32_t cypher_bk_latenz(const CypherBk*) { return 0; }
uint32_t cypher_bk_rettungen(const CypherBk*) { return 0; }
uint32_t cypher_bk_verloren(const CypherBk*) { return 0; }
uint32_t cypher_bk_panik(const CypherBk*) { return 0; }
uint32_t cypher_bk_slept(const CypherBk*) { return 0; }
int32_t cypher_bk_bend_bei(CypherBk*, uint32_t, float, uint32_t) { return 0; }
int32_t cypher_bk_mod_bei(CypherBk*, uint32_t, float, uint32_t) { return 0; }
void cypher_bk_takt(CypherBk*, double, double) {}
}

namespace {

constexpr int N = 256;
constexpr int MAX_N = 1024;
constexpr int64_t PERIOD = 5'333'333;    // 256 frames at 48 kHz
constexpr int64_t BEFORE = 300'000;      // callback work before the streams
constexpr int64_t AFTER = 600'000;       // and after them (mixer, master, outputs)
constexpr int64_t WAKE = 50'000;         // a worker starts this long after it is woken
constexpr int WORKERS = 2;
constexpr int64_t MS = 1'000'000;

// The real GraphWerk behind a shim that runs the two virtual workers.
class Stepped final : public cdj::GraphWerk {
 public:
  std::unique_ptr<cdj::GraphWerk> w;
  struct Worker { int slot = -1; int64_t start = 0, end = 0; };   // end: when it is free again
  Worker worker[WORKERS];
  CypherBk* bk_of[cdj::GW_PLAETZE] = {};
  int n_of[cdj::GW_PLAETZE] = {};
  bool held = false;
  Stepped() {
    cdj::GraphWerkOptionen o;
    o.faeden = WORKERS;
    o.rechne = &cypher_bk_block;
    o.stepped = true;
    o.clock = &virtual_clock;
    w = cdj::graph_werk_neu(o);
  }
  // Worker i is free and looks for a job at time `at`.
  void look(int i, int64_t at) {
    g_now = at;
    const int p = w->take_job(i);
    if (p < 0) return;
    worker[i].slot = p;
    worker[i].start = at;
    worker[i].end = at + next_cost(bk_of[p], n_of[p]);
  }
  // A job was handed out: the idle workers wake.
  void wake() {
    const bool cb = g_in_callback;
    const int64_t here = g_now;
    g_in_callback = false;
    for (int k = 0; k < WORKERS; ++k) {
      const int i = g_reversed ? WORKERS - 1 - k : k;
      if (worker[i].slot < 0) look(i, std::max(worker[i].end, here + WAKE));
    }
    g_now = here;
    g_in_callback = cb;
  }
  // Everything the workers finish up to `to`.
  void advance(int64_t to) {
    const bool cb = g_in_callback;
    const int64_t here = g_now;
    g_in_callback = false;
    for (;;) {
      int busy = -1;
      for (int i = 0; i < WORKERS; ++i)
        if (worker[i].slot >= 0 && worker[i].end <= to && (busy < 0 || worker[i].end < worker[busy].end)) busy = i;
      if (busy < 0) break;
      g_now = worker[busy].start;   // computed from its start time, so the measured cost is the graph's cost
      w->finish_job(worker[busy].slot);
      worker[busy].slot = -1;
      look(busy, worker[busy].end);
    }
    g_now = here;
    g_in_callback = cb;
  }
  bool frei(int p) const noexcept override { return w->frei(p); }
  bool auftrag(int p, CypherBk* bk, int64_t s, int n) noexcept override {
    advance(g_now);
    if (!w->auftrag(p, bk, s, n)) return false;
    bk_of[p] = bk;
    n_of[p] = n;
    if (!held) wake();
    return true;
  }
  void hold_jobs() noexcept override {
    held = true;
    w->hold_jobs();
  }
  void post_jobs() noexcept override {
    held = false;
    w->post_jobs();
    advance(g_now);
    wake();
  }
  cdj::Abholung abholen(int p, int64_t s, int n, int rest) noexcept override {
    advance(g_now);
    return w->abholen(p, s, n, rest);
  }
  void release(int p) noexcept override { w->release(p); }
  void anlauf(int p, CypherBk* bk, int n) noexcept override { w->anlauf(p, bk, n); }
  const float* l(int p) const noexcept override { return w->l(p); }
  const float* r(int p) const noexcept override { return w->r(p); }
  int faeden() const noexcept override { return WORKERS; }
  int prioritaet(int) override { return 0; }
  void stoppe() override { w->stoppe(); }
  cdj::GraphZaehler zaehler() const noexcept override { return w->zaehler(); }
  void begin_cycle(int64_t start, int64_t period) noexcept override { w->begin_cycle(start, period); }
  void end_cycle() noexcept override { w->end_cycle(); }
  bool waits_for_callback(int p, int64_t s, int n, int rest) const noexcept override {
    const_cast<Stepped*>(this)->advance(g_now);
    return w->waits_for_callback(p, s, n, rest);
  }
  bool reserve(int p, const CypherBk* bk) noexcept override { return w->reserve(p, bk); }
  int owed(int p) const noexcept override { return w->owed(p); }
  bool retry(int p) noexcept override { return w->retry(p); }
  void forget(const CypherBk* bk) noexcept override { w->forget(bk); }
  bool cancel(int p) noexcept override {
    advance(g_now);
    return w->cancel(p);
  }
  int take_job(int i) noexcept override { return w->take_job(i); }
  void finish_job(int p) noexcept override { w->finish_job(p); }
};

struct World {
  cdj::Karte karte{128.0, 0};
  Stepped werk;
  std::unique_ptr<cdj::Erzeuger> erz = std::make_unique<cdj::Erzeuger>();
  int n = N;   // frames per cycle
  std::vector<float> pl = std::vector<float>(cdj::MIX_KANAELE * MAX_N), pr = pl;
  float* l[cdj::MIX_KANAELE];
  float* r[cdj::MIX_KANAELE];
  float knobs[cdj::MIX_KANAELE][cypherdj::stellwerk::BK_REGLER_N] = {};
  int64_t s = 0, next = MS;
  int64_t rest_extra = 0, extra_once = 0;   // more work in the rest of the callback: for good, or in the next cycle only
  std::vector<float> tape[2];               // left and right of stream 1, every cycle
  int cycles = 0, lost = 0;
  int silent[cdj::ERZ_STROEME] = {};
  int longest[cdj::ERZ_STROEME] = {}, run[cdj::ERZ_STROEME] = {};
  bool on[cdj::ERZ_STROEME] = {};
  World() {
    for (int k = 0; k < cdj::MIX_KANAELE; ++k) { l[k] = &pl[(size_t)k * MAX_N]; r[k] = &pr[(size_t)k * MAX_N]; }
    erz->setze_graph_werk(&werk);
    erz->setze_bk_wert(knobs);
  }
  CypherBk* load(int stream, int64_t cost_ns, float level = 0.5f) {
    CypherBk* h = cypher_bk_neu(nullptr, 48000.0, nullptr, 0);
    h->cost_ns = cost_ns;
    h->level = level;
    erz->setze_bk(stream, h);
    on[stream - 1] = true;
    return h;
  }
  // One audio cycle; `cut` > 0: the core computes it in two parts (an arrangement swap in the middle of a block).
  void cycle(int cut = 0) {
    std::fill(pl.begin(), pl.end(), 0.0f);
    std::fill(pr.begin(), pr.end(), 0.0f);
    const int64_t start = next;
    g_now = start;
    werk.advance(start);
    g_in_callback = true;
    const int64_t period = PERIOD * n / 256;
    erz->begin_cycle(start, n);
    g_now += BEFORE * n / 256;
    if (cut > 0) {
      float *l2[cdj::MIX_KANAELE], *r2[cdj::MIX_KANAELE];
      for (int k = 0; k < cdj::MIX_KANAELE; ++k) { l2[k] = l[k] + cut; r2[k] = r[k] + cut; }
      erz->block(karte, s, cut, l, r, nullptr, s);
      erz->block(karte, s + cut, n - cut, l2, r2, nullptr, s);
    } else {
      erz->block(karte, s, n, l, r, nullptr, s);
    }
    g_now += AFTER * n / 256 + rest_extra + extra_once;
    extra_once = 0;
    erz->end_cycle();
    g_in_callback = false;
    const int64_t took = g_now - start;
    const int over = took > period ? (int)(took / period) : 0;
    lost += over;
    next = start + period * (1 + over);
    s += n;
    ++cycles;
    tape[0].insert(tape[0].end(), l[0], l[0] + n);
    tape[1].insert(tape[1].end(), r[0], r[0] + n);
    for (int i = 0; i < cdj::ERZ_STROEME; ++i) {
      if (!on[i]) continue;
      if (std::find(l[i], l[i] + n, 0.0f) != l[i] + n) { ++silent[i]; longest[i] = std::max(longest[i], ++run[i]); }
      else run[i] = 0;
    }
    CypherBk* f[8];
    for (int nf; (nf = erz->bk_frei(f, 8)) > 0;)
      for (int i = 0; i < nf; ++i) cypher_bk_frei(f[i]);
  }
  void cycles_n(int n) { for (int i = 0; i < n; ++i) cycle(); }
  void reset() {
    cycles = lost = 0;
    g_in_callback_blocks = 0;
    for (int i = 0; i < cdj::ERZ_STROEME; ++i) silent[i] = longest[i] = run[i] = 0;
  }
  double share(int stream) const { return cycles ? (double)silent[stream - 1] / cycles : 0.0; }
  std::string shares() const {
    std::string t;
    for (int i = 0; i < cdj::ERZ_STROEME; ++i) {
      if (!on[i]) continue;
      char b[24];
      std::snprintf(b, sizeof b, "%s%.0f", t.empty() ? "" : "/", 100.0 * share(i + 1));
      t += b;
    }
    return t;
  }
  ~World() { werk.stoppe(); }
};

// A settled world: the graphs load one after the other, `warm` cycles pass, then 1000 cycles are measured.
std::unique_ptr<World> steady(const std::vector<int64_t>& costs, int warm = 300) {
  auto w = std::make_unique<World>();
  int stream = 1;
  for (const int64_t c : costs) {
    w->load(stream++, c);
    w->cycles_n(7);
  }
  w->cycles_n(warm);
  w->reset();
  w->cycles_n(1000);
  return w;
}

const int64_t DEAR = 10 * MS, LIGHT = MS / 2;
constexpr double ANY = 1.0;    // no limit for this stream (dearer than a block)

struct Case {
  const char* name;
  std::vector<int64_t> costs;
  std::vector<double> limits;   // highest silent share per stream
};

std::vector<double> all(size_t n, double limit) { return std::vector<double>(n, limit); }

const std::vector<Case> CASES = {
    {"1 dear + 2 light", {DEAR, LIGHT, LIGHT}, {ANY, 0.0, 0.0}},
    {"2 dear + 2 light", {DEAR, DEAR, LIGHT, LIGHT}, {ANY, ANY, 0.0, 0.0}},
    {"3 dear + 2 light", {DEAR, DEAR, DEAR, LIGHT, LIGHT}, {ANY, ANY, ANY, 0.02, 0.02}},
    {"3 dear", {DEAR, DEAR, DEAR}, all(3, ANY)},
    {"6 x 2.0 ms", std::vector<int64_t>(6, 2 * MS), all(6, 0.20)},
    {"5 x 2.3 ms", std::vector<int64_t>(5, 2'300'000), all(5, 0.20)},
    // a second job of a thread cannot finish in the block: the callback takes a third graph, the fourth waits
    {"4 x 3.0 ms", std::vector<int64_t>(4, 3 * MS), all(4, 0.30)},
    // synth-golem 2.84 ms and synth-poly 2.97 ms per block (median thread time of the real graphs, measured 2026-12-23)
    {"golem x2 + poly x2 (2.84, 2.84, 2.97, 2.97 ms)", {2'840'000, 2'840'000, 2'970'000, 2'970'000}, all(4, 0.30)},
    {"1 dear + 5 x 2.0 ms", {DEAR, 2 * MS, 2 * MS, 2 * MS, 2 * MS, 2 * MS}, {ANY, 0.02, 0.02, 0.02, 0.02, 0.02}},
    // Twice what fits. The three cheapest (0.8, 0.8, 1.5) fill one thread and stay whole; 2.0 and 3.0 take turns in the callback's
    // rest (2.0 would end 0.1 ms after the block on that thread); the dear ones rotate on the other thread. None is mute for good.
    {"0.8 4.5 4.5 3.0 1.5 4.0 2.0 0.8 ms", {800'000, 4'500'000, 4'500'000, 3 * MS, 1'500'000, 4 * MS, 2 * MS, 800'000},
     {0.0, 0.70, 0.70, 0.55, 0.0, 0.70, 0.55, 0.0}},
    {"4 x 1.0 ms (no overload)", std::vector<int64_t>(4, MS), all(4, 0.0)},
};

// Loading onto an empty stream: a dear graph never costs the mix a period, a cheap one is heard from the second block on.
// `cold`: what the first block alone costs (0: like every other).
struct Load { int lost; int first_sound; long in_callback; };
Load first_load(int64_t cost, int64_t cold = 0) {
  World w;
  w.load(2, MS);
  w.cycles_n(100);
  w.reset();
  w.load(1, cost)->once_ns = cold;
  Load o{0, -1, 0};
  for (int i = 0; i < 50; ++i) {
    w.cycle();
    if (o.first_sound < 0 && w.l[0][0] != 0.0f) o.first_sound = i;
  }
  o.lost = w.lost;
  o.in_callback = g_in_callback_blocks;
  return o;
}

// A new graph while the threads are busy with others: the most blocks, over 24 phases, until it is heard.
int heard_after(const std::vector<int64_t>& others, int64_t cost, bool swap) {
  int worst = 0;
  for (int phase = 0; phase < 24; ++phase) {
    World w;
    int stream = 1;
    if (swap) { w.load(stream++, cost); w.cycles_n(7); }
    for (const int64_t c : others) { w.load(stream++, c); w.cycles_n(7); }
    w.cycles_n(300 + phase);
    const int target = swap ? 1 : stream;
    w.load(target, cost, 0.25f);
    int first = -1;
    for (int i = 0; i < 100 && first < 0; ++i) {
      w.cycle();
      if (w.l[target - 1][N - 1] == 0.25f) first = i;   // the last sample: the ramp of the old graph is over there
    }
    worst = std::max(worst, first < 0 ? 100 : first);
  }
  return worst;
}

// A graph made dearer than the block by its own knob, then turned back: the most blocks, over 80 phases, until it is heard.
int heard_after_turning_back() {
  int worst = 0;
  for (int phase = 0; phase < 80; ++phase) {
    World w;
    CypherBk* h = w.load(1, MS);
    h->open_ns = DEAR;
    w.cycles_n(7);
    w.load(2, LIGHT);
    w.cycles_n(100);
    w.knobs[0][0] = 1.0f;
    w.cycles_n(100 + phase);
    w.knobs[0][0] = 0.0f;
    int first = -1;
    for (int i = 0; i < 400 && first < 0; ++i) {
      w.cycle();
      if (w.l[0][0] != 0.0f) first = i;
    }
    worst = std::max(worst, first < 0 ? 400 : first);
    PRUEF(w.lost == 0);
  }
  return worst;
}

// One of six graphs costs `peak` in one block of `every`, as a chord attack does: the callback must not lose a period over it.
int lost_with_spikes(int every, int64_t peak) {
  auto w = std::make_unique<World>();
  CypherBk* h = w->load(1, 2 * MS);
  for (int i = 2; i <= 6; ++i) {
    w->cycles_n(7);
    w->load(i, 2 * MS);
  }
  h->every = every;
  h->peak_ns = peak;
  w->cycles_n(300);
  w->reset();
  w->cycles_n(2000);
  return w->lost;
}

// The block length changes (the sound server's quantum): a graph then costs what it costs per frame.
struct Quantum { int lost; int most_silent; };
Quantum after_quantum(int from, int to) {
  auto w = std::make_unique<World>();
  w->n = from;
  for (int i = 1; i <= 3; ++i) {
    w->load(i, 2 * MS);
    w->cycles_n(7);
  }
  w->cycles_n(300);
  w->reset();
  w->n = to;
  w->cycles_n(40);
  int most = 0;
  for (int i = 0; i < 3; ++i) most = std::max(most, w->silent[i]);
  return {w->lost, most};
}

// Blocks cut in two, at twenty places: no graph stream has a gap, in the cut block or in the one after it.
int gaps_at_cuts(size_t graphs, int64_t cost) {
  auto w = steady(std::vector<int64_t>(graphs, cost));
  w->reset();
  for (int i = 0; i < 20; ++i) {
    w->cycle(40 + i * 9);
    w->cycles_n(3);
  }
  int gaps = 0;
  for (size_t i = 0; i < graphs; ++i) gaps += w->silent[i];
  PRUEF(w->lost == 0);
  return gaps;
}

// A knob swept on a graph that stays dearer than the block must not keep a thread busy with it: the most silent share of the others.
double silent_beside_a_sweep() {
  auto w = std::make_unique<World>();
  CypherBk* h = w->load(1, MS);
  h->open_ns = DEAR;
  for (int i = 2; i <= 6; ++i) {
    w->cycles_n(7);
    w->load(i, 2 * MS);
  }
  w->knobs[0][0] = 1.0f;
  w->cycles_n(300);
  w->reset();
  for (int i = 0; i < 1000; ++i) {
    w->knobs[0][0] = 0.6f + 0.0003f * static_cast<float>(i);
    w->cycle();
  }
  PRUEF(w->lost == 0);
  double most = 0;
  for (int i = 2; i <= 6; ++i) most = std::max(most, w->share(i));
  return most;
}

// A cheap graph costs 6 ms for four cycles (an outlier): the longest stretch without it, in blocks.
int gap_after_hiccup() {
  auto w = std::make_unique<World>();
  CypherBk* h = w->load(1, 2'800'000);
  w->cycles_n(300);
  int worst = 0;
  for (int i = 0; i < 20; ++i) {
    w->reset();
    h->cost_ns = 6 * MS;
    w->cycles_n(4);
    h->cost_ns = 2'800'000;
    w->cycles_n(200 + i);
    worst = std::max(worst, w->longest[0]);
    PRUEF(w->lost == 0);
  }
  return worst;
}

// A graph that stays dearer than the block: how many of 2000 blocks the threads still spend on it, to measure it again.
int blocks_spent_on_a_dear_graph() {
  auto w = std::make_unique<World>();
  CypherBk* h = w->load(1, DEAR);
  w->load(2, LIGHT);
  w->cycles_n(300);
  const int before = h->blocks;
  w->reset();
  w->cycles_n(2000);
  PRUEF(w->lost == 0);
  return h->blocks - before;
}

// One cycle in which the rest of the callback takes 3.5 ms more, every `every` cycles, beside 3 x 2.8 ms (two threads take
// one each, the callback the third).
struct Spikes { double silent; int lost_per_spike_max; };
Spikes callback_spikes(int every) {
  auto w = steady(std::vector<int64_t>(3, 2'800'000));
  w->reset();
  int most = 0;
  for (int i = 0; i < 20; ++i) {
    const int before = w->lost;
    w->extra_once = 3'500'000;
    w->cycles_n(every);
    most = std::max(most, w->lost - before);
  }
  double a = 0;
  for (int i = 1; i <= 3; ++i) a += w->share(i);
  return {a / 3, most};
}

// The rest of the callback gets 2 ms dearer for good: periods lost in the 500 cycles after that.
int lost_when_the_rest_grows() {
  auto w = steady(std::vector<int64_t>(3, 2'800'000));
  w->reset();
  w->rest_extra = 2 * MS;
  w->cycles_n(500);
  return w->lost;
}

// Transitions without a click: the largest step from one sample to the next on stream 1 (both channels).
constexpr float STEP = 0.5f / 72 + 1e-6f;   // a level of 0.5 taken down or up over 72 samples (1.5 ms)

struct Edges { float step; int silent_blocks; };
float largest_step(const std::vector<float>& x) {
  float m = 0.0f;
  for (size_t i = 1; i < x.size(); ++i) m = std::max(m, std::abs(x[i] - x[i - 1]));
  return m;
}
void tape_from_here(World& w) {
  for (auto& t : w.tape) t.clear();
}

// A graph of constant level 0.5 goes missing again and again (dear for `dear` blocks, then cheap): late and parked blocks.
Edges edges_of_late_blocks(int n, int dear) {
  auto w = std::make_unique<World>();
  w->n = n;
  CypherBk* h = w->load(1, MS);
  w->cycles_n(100);
  tape_from_here(*w);
  w->reset();
  for (int i = 0; i < 30; ++i) {
    h->cost_ns = DEAR;
    w->cycles_n(dear);
    h->cost_ns = MS;
    w->cycles_n(90 + i);
  }
  PRUEF(w->lost == 0);
  return {std::max(largest_step(w->tape[0]), largest_step(w->tape[1])), w->silent[0]};
}

// The old graph of a swap gets too dear while it rings out (the new one is mute, level 0, so only the ring-out is heard).
float step_of_a_late_ring_out(int n) {
  float worst = 0.0f;
  for (int phase = 0; phase < 12; ++phase) {
    auto w = std::make_unique<World>();
    w->n = n;
    CypherBk* h = w->load(1, MS);
    w->cycles_n(100 + phase);
    tape_from_here(*w);
    h->cost_ns = phase % 2 ? DEAR : 40 * MS;
    w->load(1, MS, 0.0f);
    w->cycles_n(100);
    worst = std::max({worst, largest_step(w->tape[0]), largest_step(w->tape[1])});
  }
  return worst;
}

// Without a missing block nothing is touched: every sample is the graph's own.
bool untouched_without_a_missing_block(int n) {
  auto w = std::make_unique<World>();
  w->n = n;
  w->load(1, MS);
  w->cycles_n(100);
  tape_from_here(*w);
  w->reset();
  for (int i = 0; i < 100; ++i) w->cycle(i % 7 == 0 && n > 64 ? 40 : 0);
  PRUEF(w->silent[0] == 0);
  for (const auto& t : w->tape)
    for (const float v : t)
      if (v != 0.5f) return false;
  return !w->tape[0].empty();
}

// ---------------------------------------------------------------- the werk alone
struct Bare {
  std::unique_ptr<cdj::GraphWerk> w;
  CypherBk a, b;
  Bare() {
    cdj::GraphWerkOptionen o;
    o.faeden = 2;
    o.rechne = &cypher_bk_block;
    o.stepped = true;
    o.clock = &virtual_clock;
    w = cdj::graph_werk_neu(o);
    g_now = MS;
  }
  void next_cycle() {
    g_now += PERIOD;
    w->end_cycle();
    w->begin_cycle(g_now, PERIOD);
  }
};

void werk_other_length() {   // a waiting job of another length: nobody computes it, the slot is free for the callback
  Bare t;
  t.w->begin_cycle(g_now, PERIOD);
  PRUEF(t.w->auftrag(0, &t.a, 1000, 100));
  PRUEF(t.w->abholen(0, 1000, 156) == cdj::Abholung::VERWORFEN);
  PRUEF(t.w->frei(0));
}

void werk_two_parts() {   // one block for the cycle, taken in two parts: the slot is free after the last one
  Bare t;
  PRUEF(t.w->auftrag(0, &t.a, 1000, N));
  const float* whole = t.w->l(0);
  PRUEF(t.w->abholen(0, 1000, 100, N - 100) == cdj::Abholung::GUELTIG);
  PRUEF(!t.w->frei(0));
  PRUEF(t.w->l(0) == whole);
  PRUEF(!t.w->waits_for_callback(0, 1100, N - 100, 0));
  PRUEF(t.w->abholen(0, 1100, N - 100) == cdj::Abholung::GUELTIG);
  PRUEF(t.w->frei(0));
  PRUEF(t.w->l(0) == whole + 100);
  PRUEF(t.a.blocks == 1);
  PRUEF(t.w->auftrag(0, &t.a, 2000, N));   // and one that is not wanted to the end
  PRUEF(t.w->abholen(0, 2000, 100, N - 100) == cdj::Abholung::GUELTIG);
  t.w->release(0);
  PRUEF(t.w->frei(0));
}

void werk_weighs_once() {   // a silent block counts once, whoever asked on the way
  Bare t;
  t.w->begin_cycle(g_now, PERIOD);
  PRUEF(t.w->auftrag(0, &t.a, 1000, N));
  t.next_cycle();
  PRUEF(!t.w->reserve(0, &t.a));   // never measured
  PRUEF(t.w->abholen(0, 1000, N) == cdj::Abholung::VERSPAETET);
  PRUEF(t.w->owed(0) == cdj::GW_OWED_MISS);
}

void werk_due_job() {   // a job of the previous cycle is due now: the callback collects it, no thread starts it any more
  Bare t;
  t.w->begin_cycle(g_now, PERIOD);
  PRUEF(t.w->auftrag(0, &t.a, 1000, N));
  t.next_cycle();
  PRUEF(t.w->take_job(0) == -1);
  PRUEF(t.w->take_job(1) == -1);
}

void werk_second_job() {   // a thread starts a second job of a block only if it can finish in that block
  Bare t;
  t.a.cost_ns = t.b.cost_ns = 3 * MS;
  t.w->begin_cycle(g_now, PERIOD);
  t.w->anlauf(0, &t.a, N);   // measured
  t.w->anlauf(1, &t.b, N);
  t.next_cycle();
  PRUEF(t.w->auftrag(0, &t.a, 1000, N));
  PRUEF(t.w->auftrag(1, &t.b, 1000, N));
  const int64_t start = g_now;
  const int first = t.w->take_job(0);
  PRUEF(first >= 0);
  t.w->finish_job(first);
  PRUEF(g_now == start + 3 * MS);
  PRUEF(t.w->take_job(0) == -1);   // 3 ms more would end after the block
  PRUEF(t.w->take_job(1) >= 0);    // the first job of the other thread
}

}  // namespace

int main(int argc, char** argv) {
  const bool table = argc > 1 && std::strcmp(argv[1], "table") == 0;
  for (const bool reversed : {false, true}) {
    g_reversed = reversed;
    for (const Case& c : CASES) {
      auto w = steady(c.costs);
      std::printf("MESS load | %s%s | lost=%d | silent%%=%s | in_callback=%ld\n", c.name, reversed ? " (reversed)" : "", w->lost,
                  w->shares().c_str(), g_in_callback_blocks);
      if (table) continue;
      PRUEF(w->lost == 0);
      for (size_t i = 0; i < c.costs.size(); ++i) {
        PRUEF(w->share((int)i + 1) <= c.limits[i]);
        if (c.limits[i] < ANY) PRUEF(w->longest[i] < 16);   // no stream that can be heard stays mute
      }
    }
  }
  g_reversed = false;
  {
    const Load dear = first_load(DEAR), cheap = first_load(MS), cold = first_load(MS, 20 * MS);
    std::printf("MESS load | first load of a 10 ms graph | lost=%d\n", dear.lost);
    std::printf("MESS load | first load of a 1 ms graph | lost=%d | first_sound_in_block=%d\n", cheap.lost, cheap.first_sound);
    std::printf("MESS load | first load of a 1 ms graph, first block 20 ms | lost=%d | first_sound_in_block=%d\n", cold.lost, cold.first_sound);
    if (!table) {
      PRUEF(dear.lost == 0);
      PRUEF(cheap.lost == 0);
      PRUEF(cheap.first_sound == 1);
      PRUEF(cold.lost == 0);
      PRUEF(cold.first_sound >= 1 && cold.first_sound <= 8);
    }
  }
  {
    const std::vector<int64_t> six(6, 2 * MS);
    const int load = heard_after(six, 2 * MS, false), swap = heard_after(six, 2 * MS, true), swap_dear = heard_after(six, 3'600'000, true);
    std::printf("MESS load | heard after, beside 6 x 2.0 ms | load 2.0 ms: %d | swap 2.0 ms: %d | swap 3.6 ms: %d blocks at most\n", load, swap, swap_dear);
    if (!table) {
      PRUEF(load <= 2);
      PRUEF(swap <= 2);
      PRUEF(swap_dear <= 2);
    }
    for (const int every : {12, 20, 32, 48}) {
      const int six = lost_with_spikes(every, 6 * MS), twelve = lost_with_spikes(every, 12 * MS);
      std::printf("MESS load | 6 x 2.0 ms, one of them 6 or 12 ms every %d blocks | lost=%d and %d\n", every, six, twelve);
      if (!table) {
        PRUEF(six == 0);
        PRUEF(twelve == 0);
      }
    }
    for (const auto& [from, to] : {std::pair{256, 128}, std::pair{128, 512}, std::pair{1024, 128}}) {
      const Quantum q = after_quantum(from, to);
      std::printf("MESS load | 3 x 2.0 ms per 256, block %d -> %d | lost=%d | most silent blocks of a stream=%d\n", from, to, q.lost, q.most_silent);
      if (!table) {
        PRUEF(q.lost == 0);
        PRUEF(q.most_silent <= 2);
      }
    }
    const int cuts3 = gaps_at_cuts(3, MS / 3), cuts4 = gaps_at_cuts(4, MS);
    std::printf("MESS load | 20 cut blocks | gaps with 3 x 0.33 ms=%d, with 4 x 1.0 ms=%d\n", cuts3, cuts4);
    if (!table) {
      PRUEF(cuts3 == 0);
      PRUEF(cuts4 == 0);
    }
    const int back = heard_after_turning_back();
    std::printf("MESS load | 10 ms by its own knob, turned back | heard after %d blocks at most\n", back);
    if (!table) PRUEF(back <= 10);
    const double sweep = silent_beside_a_sweep();
    std::printf("MESS load | knob swept on a graph that stays 10 ms, beside 5 x 2.0 ms | most silent share of the others=%.0f%%\n", 100.0 * sweep);
    if (!table) PRUEF(sweep <= 0.12);
  }
  if (!table) {
    werk_other_length();
    werk_two_parts();
    werk_weighs_once();
    werk_due_job();
    werk_second_job();
    for (const int n : {256, 64}) {   // a missing block fades out from the last sample and back in, nothing else is touched
      const Edges e = edges_of_late_blocks(n, 3);
      const float ring = step_of_a_late_ring_out(n);
      std::printf("MESS load | edges at block %d | largest step=%.4f with %d silent blocks | late ring-out step=%.4f\n", n, e.step, e.silent_blocks, ring);
      PRUEF(e.silent_blocks >= 30);
      PRUEF(e.step <= STEP);
      PRUEF(ring <= STEP);
      PRUEF(untouched_without_a_missing_block(n));
    }
    {   // the park time grows 8, 16, 32, 64 blocks: one outlier costs at most about 60 ms, a graph that stays too dear stays rare
      const int gap = gap_after_hiccup(), dear = blocks_spent_on_a_dear_graph();
      std::printf("MESS load | 2.8 ms graph costs 6 ms for 4 cycles | longest gap=%d blocks | 10 ms graph: computed %d times in 2000 blocks\n", gap, dear);
      PRUEF(gap <= 11);
      PRUEF(dear <= 2000 / cdj::GW_STALE_BLOCKS + 1);
    }
    {   // one slow callback cycle does not silence graphs for long afterwards; a lasting load is still reckoned with
      const Spikes s = callback_spikes(100);
      const int grown = lost_when_the_rest_grows();
      std::printf("MESS load | 3 x 2.8 ms, one callback cycle 3.5 ms dearer every 100 | silent=%.1f%% | most lost per spike=%d | rest +2 ms for good: lost=%d\n",
                  100.0 * s.silent, s.lost_per_spike_max, grown);
      PRUEF(s.silent <= 0.02);
      PRUEF(s.lost_per_spike_max <= 1);
      PRUEF(grown <= 2);
    }
    {   // the counter per stream is the number of silent blocks the stream really had
      auto w = steady(std::vector<int64_t>(6, 2 * MS));
      for (int i = 1; i <= 6; ++i) {
        const uint32_t before = w->erz->bk_silent(i);
        const int silent0 = w->silent[i - 1];
        w->cycles_n(500);
        PRUEF(w->erz->bk_silent(i) - before == (uint32_t)(w->silent[i - 1] - silent0));
      }
    }
    {   // one slow block (an outlier, 20 ms) does not mark a cheap graph as too dear for good, even with the threads overbooked
      auto w = std::make_unique<World>();
      std::vector<CypherBk*> h;
      for (int i = 1; i <= 6; ++i) {
        h.push_back(w->load(i, 2 * MS));
        w->cycles_n(7);
      }
      w->cycles_n(300);
      for (auto* x : h) x->once_ns = 20 * MS;
      w->cycles_n(600);
      w->reset();
      w->cycles_n(1000);
      std::printf("MESS load | after one 20 ms outlier each | lost=%d | silent%%=%s\n", w->lost, w->shares().c_str());
      PRUEF(w->lost == 0);
      for (int i = 1; i <= 6; ++i) PRUEF(w->share(i) <= 0.20);
    }
    {   // swapping a too dear graph away (or taking it off) takes effect within a few blocks, its parked job holds nothing up
      auto w = std::make_unique<World>();
      w->load(1, DEAR);
      w->load(2, LIGHT);
      w->cycles_n(300);
      w->load(1, MS);
      int first = -1;
      for (int i = 0; i < 100 && first < 0; ++i) {
        w->cycle();
        if (w->l[0][0] != 0.0f) first = i;
      }
      std::printf("MESS load | swap a 10 ms graph for a 1 ms graph | lost=%d | first_sound_in_block=%d\n", w->lost, first);
      PRUEF(w->lost == 0);
      PRUEF(first >= 0 && first <= 4);
    }
    {   // a graph that gets cheap again by itself (nobody turns a knob) is heard again
      auto w = std::make_unique<World>();
      CypherBk* h = w->load(1, DEAR);
      w->load(2, LIGHT);
      w->cycles_n(300);
      h->cost_ns = MS;
      w->cycles_n(300);
      w->reset();
      w->cycles_n(500);
      std::printf("MESS load | 10 ms graph turned 1 ms | lost=%d | silent%%=%s\n", w->lost, w->shares().c_str());
      PRUEF(w->share(1) == 0.0);
    }
  }
  PRUEF_ENDE();
}
