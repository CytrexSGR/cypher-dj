// Effect chain of one strip or of the DJ master (chain.h). Audio callback only, except free_all().
#include "cypherdj/chain.h"

#include <algorithm>
#include <cmath>
#include <cstring>

#include "cypherdj/arr_inserts.h"   // bk_ruhe_halte: the hold of the stage sleep, the same measure here
#include "cypherdj/cypher_bk_ffi.h"
#include "cypherdj/signalbox/controls.h"

namespace cdj {

static_assert(CHAIN_SILENT == INS_BK_RUHE_SCHWELLE, "a slot sleeps below the same peak as an insert stage");

namespace {

constexpr float STEP = 1.0f / CHAIN_FADE;
constexpr float R_STEP = 1.0f / CHAIN_REORDER_FADE;
constexpr int HIST = 2 * CHAIN_LATENCY_MAX;

inline float approach(float v, float to, float step) noexcept { return v < to ? std::min(v + step, to) : std::max(v - step, to); }

inline bool loud(const float* l, const float* r, int n) noexcept {   // a NaN counts as loud
  bool x = false;
  for (int i = 0; i < n; ++i) x |= !(std::fabs(l[i]) < CHAIN_SILENT) | !(std::fabs(r[i]) < CHAIN_SILENT);
  return x;
}

inline void clamp_out(float* x, int n) noexcept {
  for (int i = 0; i < n; ++i) x[i] = std::isfinite(x[i]) ? std::clamp(x[i], -8.0f, 8.0f) : 0.0f;
}

inline void push_history(float* h, const float* x, int n) noexcept {
  if (n >= HIST) {
    std::memcpy(h, x + n - HIST, sizeof(float) * HIST);
    return;
  }
  std::memmove(h, h + n, sizeof(float) * static_cast<size_t>(HIST - n));
  std::memcpy(h + HIST - n, x, sizeof(float) * static_cast<size_t>(n));
}

// sample i of the block delayed by lat samples (lat <= HIST): from the block or from the history in front of it
inline float delayed(const float* x, const float* h, int i, int lat) noexcept { return i >= lat ? x[i - lat] : h[HIST - lat + i]; }

}  // namespace

void EffectChain::set(int s, CypherBk* g, int wait) noexcept {
  if (s < 0 || s >= CHAIN_SLOTS) {
    if (g) owner_.drop(owner_.ctx, g);
    return;
  }
  Slot& sl = slot_[s];
  if (sl.has_pending) {   // a change that waits: the newer one replaces it, it was never heard
    if (g == sl.pending) return;
    if (sl.pending) owner_.drop(owner_.ctx, sl.pending);
    sl.pending = nullptr;
    sl.has_pending = false;
  }
  if (g == sl.cur.g) return;
  if (sl.undo) {   // no block has run since the last change: take it back, the new one replaces it
    if (sl.cur.g) owner_.drop(owner_.ctx, sl.cur.g);
    sl.cur = sl.prev_cur;
    sl.leaving = sl.prev_leaving;
    sl.dying = sl.prev_dying;
    sl.lat = sl.prev_lat;
    sl.lat_from = sl.prev_lat_from;
    sl.lat_left = sl.prev_lat_left;
    sl.warm = sl.prev_warm;
    sl.mix = sl.prev_mix;
    sl.undo = false;
    if (g == sl.cur.g) return;   // back to the graph that is heard
  }
  if (g && (g == sl.leaving.g || g == sl.dying.g)) return;   // already held: never two voices on one graph
  sl.pending = g;
  sl.has_pending = true;
  sl.wait = g ? wait : 0;   // taking a graph out brings no rows: at once
  apply(s);
}

// Takes a waiting change over when the slot can: at most one leaving graph plus one that is faded out, and one change of the dry delay at a time.
// The leaving position is needed only for a graph that goes now: a load into a slot that is ringing out leaves the tail alone.
void EffectChain::apply(int s) noexcept {
  Slot& sl = slot_[s];
  if (!sl.has_pending || sl.wait > 0) return;
  CypherBk* g = sl.pending;
  const int lat = g ? static_cast<int>(std::min<uint32_t>(cypher_bk_latenz(g), CHAIN_LATENCY_MAX)) : 0;
  if (sl.cur.g && sl.leaving.g && sl.dying.g) return;
  if (sl.lat_left > 0 && lat != sl.lat) return;
  sl.prev_cur = sl.cur;
  sl.prev_leaving = sl.leaving;
  sl.prev_dying = sl.dying;
  sl.prev_lat = sl.lat;
  sl.prev_lat_from = sl.lat_from;
  sl.prev_lat_left = sl.lat_left;
  sl.prev_warm = sl.warm;
  sl.prev_mix = sl.mix;
  const bool was_busy = busy(sl);
  if (sl.cur.g) {
    if (sl.leaving.g) {   // the older one is faded out quickly
      sl.dying = sl.leaving;
      sl.dying.o_to = 0.0f;
    }
    sl.leaving = sl.cur;
    // its output gain stays where it is, its input closes; a closing graph (Build Up) is faded out, so a running build ends
    sl.leaving.o_to = sl.leaving.closes ? 0.0f : sl.leaving.o;
    sl.leaving.left = 0;
  }
  sl.cur = Voice{};
  if (g) {
    Voice& v = sl.cur;
    v.g = g;
    v.lat = lat;   // input and output gain start at 0: a delayed copy of a running signal must not start with a step
    v.bound = cypher_bk_ruhe(g);
    v.closes = cypher_bk_closes_with_input(g) != 0;
    v.hold = v.bound > 0 ? bk_ruhe_halte(v.bound) : INS_BK_RUHE_MIN;
  }
  if (!was_busy) {   // an empty slot: nothing to fade from, and its dry delay has no history yet
    sl.mix = -1.0f;
    sl.r = sl.r_to = 1.0f;
    sl.warm = lat;
    std::memset(sl.hist_l, 0, sizeof sl.hist_l);
    std::memset(sl.hist_r, 0, sizeof sl.hist_r);
  }
  if (lat != sl.lat) {
    sl.lat_from = sl.lat;
    sl.lat = lat;
    sl.lat_left = CHAIN_FADE;
  }
  sl.pending = nullptr;
  sl.has_pending = false;
  sl.undo = true;
}

void EffectChain::process(float* l, float* r, const ChainBlock& b) noexcept {
  for (int s = 0; s < CHAIN_SLOTS; ++s) apply(s);
  for (Slot& sl : slot_)
    if (sl.has_pending && sl.wait > 0) sl.wait -= b.n;
  reorder(b);
  for (int p = 0; p < CHAIN_SLOTS; ++p) process_slot(perm_[p], l, r, b);
}

// Order change without reloading: the slots whose neighbour changes go dry over CHAIN_REORDER_FADE samples, then the order changes and they come back.
// Only the slots that hold something count: an empty slot passes through at any place.
void EffectChain::reorder(const ChainBlock& b) noexcept {
  int want[CHAIN_SLOTS];
  chain_order_decode(b.order, want);
  for (Slot& sl : slot_) sl.r_to = 1.0f;
  reorder_waits_ = false;
  if (std::equal(want, want + CHAIN_SLOTS, perm_)) return;
  int before[CHAIN_SLOTS], after[CHAIN_SLOTS], m = 0, k = 0;
  for (int p = 0; p < CHAIN_SLOTS; ++p) {
    if (busy(slot_[perm_[p]])) before[m++] = perm_[p];
    if (busy(slot_[want[p]])) after[k++] = want[p];
  }
  if (std::equal(before, before + m, after)) {   // the same chain of graphs
    std::copy(want, want + CHAIN_SLOTS, perm_);
    return;
  }
  auto neighbour = [](const int* seq, int len, int slot, int step) {
    for (int i = 0; i < len; ++i)
      if (seq[i] == slot) return i + step >= 0 && i + step < len ? seq[i + step] : -1;
    return -1;
  };
  bool affected[CHAIN_SLOTS] = {};
  for (int i = 0; i < m; ++i) {
    const int s = before[i];
    affected[s] = neighbour(before, m, s, -1) != neighbour(after, k, s, -1) || neighbour(before, m, s, 1) != neighbour(after, k, s, 1);
  }
  int last = -1;   // the slots that stay wet must also keep their order among themselves, else every slot goes dry
  for (int i = 0; i < k; ++i) {
    const int s = after[i];
    if (affected[s]) continue;
    const int at = static_cast<int>(std::find(before, before + m, s) - before);
    if (at < last) {
      for (int j = 0; j < m; ++j) affected[before[j]] = true;
      break;
    }
    last = at;
  }
  bool dry = true;
  for (int s = 0; s < CHAIN_SLOTS; ++s) dry = dry && (!affected[s] || slot_[s].r <= 0.0f);
  if (dry) {
    rebuild_history(want, affected);
    std::copy(want, want + CHAIN_SLOTS, perm_);
    return;
  }
  for (int s = 0; s < CHAIN_SLOTS; ++s)
    if (affected[s]) slot_[s].r_to = 0.0f;
  reorder_waits_ = true;
}

// The dry delay lines of the slots that moved: each holds the signal in front of it, which in the new order is delayed by the latencies before it.
void EffectChain::rebuild_history(const int (&want)[CHAIN_SLOTS], const bool (&affected)[CHAIN_SLOTS]) noexcept {
  float yl[HIST], yr[HIST];
  bool found = false;
  for (int p = 0; p < CHAIN_SLOTS && !found; ++p) {
    const int s = perm_[p];
    if (!affected[s]) continue;
    std::memcpy(yl, slot_[s].hist_l, sizeof yl);
    std::memcpy(yr, slot_[s].hist_r, sizeof yr);
    found = true;
  }
  if (!found) return;
  int behind = 0;
  for (int p = 0; p < CHAIN_SLOTS; ++p) {
    Slot& sl = slot_[want[p]];
    if (!affected[want[p]]) continue;
    for (int i = 0; i < HIST; ++i) {
      sl.hist_l[i] = i >= behind ? yl[i - behind] : 0.0f;
      sl.hist_r[i] = i >= behind ? yr[i - behind] : 0.0f;
    }
    behind = std::min(HIST, behind + sl.lat);
  }
}

// One block of one graph on the input in_l/in_r into scratch out_l/out_r. False: the graph sleeps, its output is silence.
bool EffectChain::run(Voice& v, const float* in_l, const float* in_r, bool knobs, bool closed, const ChainSlotRow& row, const ChainBlock& b,
                      int64_t& ns) noexcept {
  ChainScratch& sc = *b.scratch;
  const int n = b.n;
  const bool in_loud = loud(in_l, in_r, n);
  const bool bounded = v.bound > 0;   // without a sleep bound a graph may start by itself: it is computed as long as its input is open
  // a closing graph that was cut wakes as soon as its input opens, signal or not: it hears a Fire at once
  const bool wake = v.asleep && (in_loud || !b.sleep || (!closed && (!bounded || (v.closes && v.cut))));
  if (knobs && row.knobs && (!v.asleep || wake))   // before the wake call: smoothers take the targets the knobs moved to meanwhile
    for (int nr = 1; nr <= cypherdj::stellwerk::BK_REGLER_N; ++nr) cypher_bk_regler(v.g, static_cast<uint32_t>(nr), row.knobs[nr - 1]);
  if (wake) {
    if (v.cut) cypher_bk_zuruecksetzen(v.g);   // what it held when it was cut must not come back
    v.cut = false;
    if (v.slept > 0) cypher_bk_schlaf_vorbei(v.g, static_cast<uint64_t>(v.slept));
    v.slept = 0;
    v.asleep = false;
    v.quiet = 0;
  }
  if (v.asleep) {
    v.slept += n;
    std::memset(sc.out_l, 0, sizeof(float) * static_cast<size_t>(n));
    std::memset(sc.out_r, 0, sizeof(float) * static_cast<size_t>(n));
    return false;
  }
  const int64_t t0 = b.clock ? b.clock() : 0;
  cypher_bk_takt(v.g, b.beat0, b.bps);
  cypher_bk_effekt(v.g, in_l, in_r, sc.out_l, sc.out_r, static_cast<size_t>(n));
  const float inner = cypher_bk_innere_spitze(v.g);   // sound still held inside the graph
  if (b.clock) ns += b.clock() - t0;
  clamp_out(sc.out_l, n);
  clamp_out(sc.out_r, n);
  const bool sounding = in_loud || !(inner < CHAIN_SILENT) || loud(sc.out_l, sc.out_r, n);
  const int64_t need = bounded ? v.hold : std::max<int64_t>(v.hold, CHAIN_OFF_HOLD);
  v.quiet = sounding ? 0 : std::min<int64_t>(v.quiet + n, need);
  if (b.sleep && (bounded || closed) && v.quiet >= need) v.asleep = true;
  return true;
}

// A leaving graph goes once its input is closed and it has been silent for its hold, or once it is faded out.
void EffectChain::retire(Voice& v) noexcept {
  if (!v.g) return;
  const bool done = (v.o_to <= 0.0f && v.o <= 0.0f) || (v.a <= 0.0f && v.quiet >= v.hold);
  if (done && owner_.release(owner_.ctx, v.g)) v = Voice{};
}

void EffectChain::process_slot(int s, float* l, float* r, const ChainBlock& b) noexcept {
  Slot& sl = slot_[s];
  const int n = b.n;
  const ChainSlotRow& row = b.slot[s];
  const float gate = open_gate(sl, row);
  const float mix_to = std::isfinite(row.mix) ? std::clamp(row.mix, 0.0f, 1.0f) : 1.0f;
  const float decay = std::max(0.0f, 1.0f - static_cast<float>(n) / 24000.0f);   // the smoothed maximum of the cost falls within about half a second
  sl.undo = false;
  if (!busy(sl)) {   // empty: passes through, costs nothing
    sl.r = sl.r_to;
    sl.mix = mix_to;
    sl.cost *= decay;
    return;
  }
  if (sl.mix < 0.0f) sl.mix = mix_to;
  ChainScratch& sc = *b.scratch;
  const size_t bytes = sizeof(float) * static_cast<size_t>(n);
  std::memcpy(sc.x_l, l, bytes);
  std::memcpy(sc.x_r, r, bytes);
  int64_t ns = 0;
  const bool one = sl.cur.g && !sl.leaving.g && !sl.dying.g && sl.lat_left == 0 && sl.r == 1.0f && sl.r_to == 1.0f;
  if (one && sl.cur.a == 1.0f && sl.cur.o == 1.0f && gate == 1.0f && sl.mix == 1.0f && mix_to == 1.0f) {
    // the graph alone at full share: exactly the former single insert, bit for bit
    run(sl.cur, sc.x_l, sc.x_r, !sl.has_pending, false, row, b, ns);
    std::memcpy(l, sc.out_l, bytes);
    std::memcpy(r, sc.out_r, bytes);
  } else if (one && sl.cur.asleep && sl.cur.a == 0.0f && gate == 0.0f) {   // off and silent: only the dry delay
    sl.cur.slept += n;
    sl.mix = mix_to;
    if (sl.lat > 0)
      for (int i = 0; i < n; ++i) {
        l[i] = delayed(sc.x_l, sl.hist_l, i, sl.lat);
        r[i] = delayed(sc.x_r, sl.hist_r, i, sl.lat);
      }
  } else {
    float share = sl.r;
    for (int i = 0; i < n; ++i) sc.share[i] = share = approach(share, sl.r_to, R_STEP);
    sl.r = share;
    std::memset(sc.wet_l, 0, bytes);
    std::memset(sc.wet_r, 0, bytes);
    std::memset(sc.cover, 0, bytes);
    auto voice = [&](Voice& v, float a_to, bool current) {
      if (!v.g) return;
      // cut by the overload protection, or a closing graph that is off, and faded out: not computed
      if ((sl.shed || (v.closes && v.o_to <= 0.0f)) && v.a <= 0.0f && v.o <= 0.0f) {
        v.asleep = true;
        v.cut = true;
        v.slept += n;
        return;
      }
      const int warm = current ? sl.warm : 0;
      float a = v.a, o = v.o;
      for (int i = 0; i < n; ++i) {
        a = approach(a, a_to, STEP);
        if (i >= warm) o = approach(o, v.o_to, STEP);
        sc.in_l[i] = sc.x_l[i] * (a * sc.share[i]);
        sc.in_r[i] = sc.x_r[i] * (a * sc.share[i]);
        sc.gain[i] = o;
        sc.cover[i] += a * o;
      }
      v.a = a;
      v.o = o;
      // a graph that is about to be replaced keeps its knobs: the rows written now belong to the next one
      if (!run(v, sc.in_l, sc.in_r, current && !sl.has_pending, a_to == 0.0f && a <= 0.0f, row, b, ns)) return;
      for (int i = 0; i < n; ++i) {
        sc.wet_l[i] += sc.gain[i] * sc.out_l[i];
        sc.wet_r[i] += sc.gain[i] * sc.out_r[i];
      }
    };
    voice(sl.cur, gate, true);
    voice(sl.leaving, 0.0f, false);
    voice(sl.dying, 0.0f, false);
    float mix = sl.mix;
    const int done = CHAIN_FADE - sl.lat_left;
    for (int i = 0; i < n; ++i) {
      mix = approach(mix, mix_to, STEP);
      float dl, dr;
      if (sl.lat_left > 0) {   // the dry delay changes: crossfade from the old to the new one
        const float h = std::min(1.0f, static_cast<float>(done + std::max(0, i + 1 - sl.warm)) / CHAIN_FADE);
        dl = delayed(sc.x_l, sl.hist_l, i, sl.lat_from) * (1.0f - h) + delayed(sc.x_l, sl.hist_l, i, sl.lat) * h;
        dr = delayed(sc.x_r, sl.hist_r, i, sl.lat_from) * (1.0f - h) + delayed(sc.x_r, sl.hist_r, i, sl.lat) * h;
      } else {
        dl = delayed(sc.x_l, sl.hist_l, i, sl.lat);
        dr = delayed(sc.x_r, sl.hist_r, i, sl.lat);
      }
      const float wet = mix * sc.share[i];
      const float dry = 1.0f - wet * std::min(1.0f, sc.cover[i]);
      l[i] = dl * dry + wet * sc.wet_l[i];
      r[i] = dr * dry + wet * sc.wet_r[i];
    }
    sl.mix = mix;
  }
  push_history(sl.hist_l, sc.x_l, n);
  push_history(sl.hist_r, sc.x_r, n);
  if (sl.lat_left > 0) sl.lat_left = std::max(0, sl.lat_left - std::max(0, n - sl.warm));
  sl.warm = std::max(0, sl.warm - n);
  if (sl.leaving.g) {
    sl.leaving.left += n;
    if (sl.leaving.left >= CHAIN_TAIL_MAX) sl.leaving.o_to = 0.0f;   // a graph that holds its own sound (remix roll) must end
  }
  retire(sl.leaving);
  retire(sl.dying);
  if (b.spent) *b.spent += ns;
  const float used = static_cast<float>(ns) / (static_cast<float>(n) * (1e9f / 48000.0f));
  sl.cost = std::max(used, sl.cost * decay);
}

// The input gate of a slot from its "on" row and the overload protection; the output of a cut slot, and of a switched-off closing graph, fades
// out with its input.
float EffectChain::open_gate(Slot& sl, const ChainSlotRow& row) noexcept {
  if (row.on >= 0.5f && !sl.has_pending) sl.shed = false;   // switched on again (a graph on its way in brings the "on" for itself)
  sl.cur.o_to = sl.shed || (sl.cur.closes && row.on < 0.5f) ? 0.0f : 1.0f;
  if (sl.shed) sl.leaving.o_to = sl.dying.o_to = 0.0f;
  sl.open = row.on >= 0.5f && !sl.shed;
  return sl.open ? 1.0f : 0.0f;
}

void EffectChain::idle(const ChainBlock& b) noexcept {
  reorder_waits_ = false;
  chain_order_decode(b.order, perm_);
  for (int s = 0; s < CHAIN_SLOTS; ++s) {
    Slot& sl = slot_[s];
    const float gate = open_gate(sl, b.slot[s]);
    sl.r = sl.r_to = 1.0f;
    sl.mix = std::isfinite(b.slot[s].mix) ? std::clamp(b.slot[s].mix, 0.0f, 1.0f) : 1.0f;
    sl.cost *= std::max(0.0f, 1.0f - static_cast<float>(b.n) / 24000.0f);
    if (!sl.cur.g) continue;
    sl.undo = false;
    sl.cur.a = gate;
    sl.cur.o = sl.cur.o_to;
    if (sl.cur.closes && gate == 0.0f) sl.cur.asleep = sl.cur.cut = true;
    if (sl.cur.asleep) sl.cur.slept += b.n;
    sl.warm = 0;
    std::memset(sl.hist_l, 0, sizeof sl.hist_l);   // the strip is silent
    std::memset(sl.hist_r, 0, sizeof sl.hist_r);
  }
}

bool EffectChain::holds(int s) const noexcept { return busy(slot_[s]) || slot_[s].has_pending; }

bool EffectChain::occupied() const noexcept {
  for (int s = 0; s < CHAIN_SLOTS; ++s)
    if (holds(s)) return true;
  return false;
}

bool EffectChain::awake() const noexcept {
  if (reorder_waits_) return true;
  for (const Slot& sl : slot_) {
    if (sl.has_pending || sl.lat_left > 0 || sl.leaving.g || sl.dying.g) return true;
    // a sleeping graph without a sleep bound whose input is open again is computed, signal or not
    if (sl.cur.g && (!sl.cur.asleep || (sl.cur.bound == 0 && sl.open))) return true;
  }
  return false;
}

void EffectChain::free_all() noexcept {
  for (Slot& sl : slot_) {
    cypher_bk_frei(sl.cur.g);
    cypher_bk_frei(sl.leaving.g);
    cypher_bk_frei(sl.dying.g);
    if (sl.has_pending) cypher_bk_frei(sl.pending);
    sl.cur = sl.leaving = sl.dying = Voice{};
    sl.pending = nullptr;
    sl.has_pending = false;
  }
}

}  // namespace cdj
