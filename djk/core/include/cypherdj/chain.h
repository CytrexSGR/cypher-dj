// Effect chain of one console strip or of the DJ master (INTERFACES section 1.5, "Effect chains"): CHAIN_SLOTS Baukasten effect graphs in series at
// the place of the former single insert. One slot: out = x (1 - mix g) + mix F(g x), g = the "on" row smoothed over CHAIN_FADE. The dry path is delayed by
// the latency of the loaded graph, so switching never shifts time. A removed or replaced graph gets its input closed and rings out (at most CHAIN_TAIL_MAX);
// a reorder dries the slots whose neighbour changes, swaps and brings them back; a silent slot is not computed. A strip without any graph costs nothing.
// A graph with a Build Up is the exception (cypher_bk_closes_with_input): switched off, removed or replaced, its output closes with its input.
// A loaded graph comes in CHAIN_ROWS_WAIT after its load: the knob rows sent right behind the load are the ones it starts with, the graph before it keeps
// its knobs meanwhile. A slot the overload protection cuts fades out over CHAIN_FADE, input and output, and is not computed until it is switched on.
//
// Everything here runs in the audio callback (set() and process() alike): no allocation, no lock, no system call except the thread clock of the cost reading.
// Graphs that are done are handed back through the release functions of the owner (the Mixer), which gives them to the net thread for freeing.
#pragma once
#include <cstdint>

#include "cypherdj/chain_names.h"

struct CypherBk;

namespace cdj {

constexpr int CHAIN_FADE = 480;             // a new graph in, the input of a leaving one closed, on/off and mix: 10 ms at 48 kHz
constexpr int CHAIN_REORDER_FADE = 240;     // the affected slots go dry and come back
constexpr int CHAIN_TAIL_MAX = 8 * 48000;   // a leaving graph is faded out at the latest after this
constexpr int CHAIN_ROWS_WAIT = 480;        // a loaded graph comes in after this, so that its knob rows are there first
constexpr int CHAIN_OFF_HOLD = 8 * 48000;   // a graph without a sleep bound, its input closed, stops being computed after this much silence
constexpr int CHAIN_LATENCY_MAX = 128;      // sum of the latencies of one chain on a strip (the net refuses more; 0 on the master)
constexpr float CHAIN_SILENT = 1e-7f;       // -140 dBFS, the same threshold as the stage sleep of the inserts (INS_BK_RUHE_SCHWELLE)
constexpr int CHAIN_BLOCK = 1024;           // largest block of process()

struct ChainScratch {   // one per thread that runs chains, there the chains run one after the other
  float x_l[CHAIN_BLOCK], x_r[CHAIN_BLOCK];          // the input of the slot
  float in_l[CHAIN_BLOCK], in_r[CHAIN_BLOCK];        // the gated input of one graph
  float out_l[CHAIN_BLOCK], out_r[CHAIN_BLOCK];      // its output
  float wet_l[CHAIN_BLOCK], wet_r[CHAIN_BLOCK];      // sum of the graph outputs of the slot
  float cover[CHAIN_BLOCK];                          // sum of a * o of the graphs: the share of the dry signal they stand for
  float gain[CHAIN_BLOCK];                           // output gain o of the graph being computed
  float share[CHAIN_BLOCK];                          // the reorder factor r per sample
};

struct ChainSlotRow {
  float on = 1.0f, mix = 1.0f;
  const float* knobs = nullptr;   // the 64 knob values of the slot, nullptr: nothing reported
};

struct ChainBlock {
  int n = 0;
  double beat0 = 0.0, bps = 0.0;
  int order = 0;                               // value of <strip>/order
  ChainSlotRow slot[CHAIN_SLOTS];
  bool sleep = true;                           // silent slots are not computed
  int64_t (*clock)() noexcept = nullptr;       // thread time in ns, for the cost of each slot
  int64_t* spent = nullptr;                    // the time of all slots is added here (the overload protection)
  ChainScratch* scratch = nullptr;
};

class EffectChain {
 public:
  EffectChain() noexcept {
    for (int i = 0; i < CHAIN_SLOTS; ++i) perm_[i] = i;
  }
  // release: false when the owner cannot take the graph now (it is tried again next block). drop: must take it.
  struct Owner {
    void* ctx = nullptr;
    bool (*release)(void* ctx, CypherBk* g) noexcept = nullptr;
    void (*drop)(void* ctx, CypherBk* g) noexcept = nullptr;
  };
  void bind(const Owner& o) noexcept { owner_ = o; }
  // Takes over g (nullptr: remove the graph of the slot), between two blocks. A second change before the next block replaces the first one.
  // wait: samples until a new graph comes in; the graph in the slot gets no knobs meanwhile.
  void set(int slot, CypherBk* g, int wait = 0) noexcept;
  // The overload protection has switched the slot's "on" row off: fade it out and stop computing it until the row is on again. A tail is lost.
  void shed(int slot) noexcept {
    if (slot >= 0 && slot < CHAIN_SLOTS) slot_[slot].shed = true;
  }
  void process(float* l, float* r, const ChainBlock& b) noexcept;   // in place
  // The strip sleeps (awake() false, silent input): every ramp is at its target, sleeping graphs count the time.
  void idle(const ChainBlock& b) noexcept;
  bool occupied() const noexcept;   // any graph in a slot, a leaving one or a waiting change included
  bool awake() const noexcept;      // the strip has to be computed
  // No graph on its way in or out: process() then never calls the owner, so a block of the chain may run on another thread (mixer_chain_pool.cpp).
  bool steady() const noexcept {
    for (const Slot& s : slot_)
      if (s.has_pending || s.leaving.g || s.dying.g) return false;
    return true;
  }
  float cost_sum() const noexcept {   // the slots together, smoothed maxima, share of the period
    float c = 0.0f;
    for (const Slot& s : slot_) c += s.cost;
    return c;
  }
  void free_all() noexcept;         // destructor side, never in the callback
  // state for the report
  bool holds(int slot) const noexcept;     // a graph, a leaving one or a waiting one
  CypherBk* graph(int slot) const noexcept { return slot_[slot].cur.g; }
  bool asleep(int slot) const noexcept { return slot_[slot].cur.g && slot_[slot].cur.asleep; }
  bool leaving(int slot) const noexcept { return slot_[slot].leaving.g || slot_[slot].dying.g; }
  float cost(int slot) const noexcept { return slot_[slot].cost; }   // smoothed maximum, share of the period

 private:
  struct Voice {
    CypherBk* g = nullptr;
    float a = 0.0f, o = 0.0f;       // input gain (gate) and output gain, both ramp over CHAIN_FADE
    float o_to = 1.0f;              // output target: 0 fades the graph out
    int lat = 0;
    uint64_t bound = 0;             // cypher_bk_ruhe: 0 = computed every block, else the longest single buffer
    int64_t hold = 0, quiet = 0, slept = 0, left = 0;
    bool asleep = false;
    bool cut = false;   // skipped while its sound was still in it (shed, or a closing graph switched off): reset before it is computed again
    bool closes = false;   // cypher_bk_closes_with_input: its output closes with its input
  };
  struct Slot {
    Voice cur, leaving, dying;
    CypherBk* pending = nullptr;
    bool has_pending = false;
    int wait = 0;                   // samples before the pending graph comes in
    bool shed = false;              // cut by the overload protection
    bool open = true;               // the input gate of the last block
    bool undo = false;              // a change was taken over and no block has run since
    Voice prev_cur, prev_leaving, prev_dying;
    int prev_lat = 0, prev_lat_from = 0, prev_lat_left = 0, prev_warm = 0;
    float prev_mix = 1.0f;
    float mix = 1.0f, r = 1.0f, r_to = 1.0f;
    int lat = 0, lat_from = 0, lat_left = 0;   // delay of the dry path: current, previous, samples left of the crossfade
    int warm = 0;                   // samples before a new graph with latency comes in (the dry delay has no history yet)
    float cost = 0.0f;
    float hist_l[2 * CHAIN_LATENCY_MAX] = {}, hist_r[2 * CHAIN_LATENCY_MAX] = {};
  };
  static bool busy(const Slot& s) noexcept { return s.cur.g || s.leaving.g || s.dying.g || s.lat_left > 0; }
  void apply(int slot) noexcept;
  static float open_gate(Slot& sl, const ChainSlotRow& row) noexcept;
  void reorder(const ChainBlock& b) noexcept;
  void rebuild_history(const int (&want)[CHAIN_SLOTS], const bool (&affected)[CHAIN_SLOTS]) noexcept;
  void process_slot(int slot, float* l, float* r, const ChainBlock& b) noexcept;
  // closed: the input gate of the graph is shut
  bool run(Voice& v, const float* in_l, const float* in_r, bool knobs, bool closed, const ChainSlotRow& row, const ChainBlock& b, int64_t& ns) noexcept;
  void retire(Voice& v) noexcept;

  Slot slot_[CHAIN_SLOTS];
  int perm_[CHAIN_SLOTS] = {};   // the applied order: perm_[position] = slot
  bool reorder_waits_ = false;
  Owner owner_;
};

}  // namespace cdj
