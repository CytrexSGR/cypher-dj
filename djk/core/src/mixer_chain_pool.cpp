// Mixer (mixer.h): the effect chains of the source strips on the workers of the HallPool. A chain only touches its own graphs and the tap of its strip, so
// the chains of several strips can run at the same time; the strips are finished and summed by the callback in their fixed order, so the output is
// bit-equal to the serial way.
//
// One block: chains_start() runs the front of every strip whose chain may leave the callback, hands one job to each worker it needs and returns. The
// callback goes on with the strips. At a strip whose chain is not done, chain_finish() computes it, or, when a worker has it, first computes another free
// chain and then waits. chains_join() takes back or joins every job before the buses run: no worker holds anything of the mixer after that.
//
// A chain with a graph on its way in or out stays in the callback: only then does it hand graphs back to the owner (EffectChain::steady).
// The jobs run on an account of their own (HallPool::CHAIN). The track phase of this block is joined by now; a worker it left behind is refused by schicke.
// A job that no worker started in time is not needed any more once the callback has computed its chains, so taking it back is no late event.
// A strip cannot do without its chain, so the callback waits for a worker that holds one, as it does for a return Hall. A wait beyond half a block counts as
// a hang: the chains then stay in the callback for CHAIN_POOL_PAUSE samples.
#include "mixer_intern.h"
#include "cypherdj/reverb_pool.h"
#include <cypherdj/dsp/denormal.h>

#include <time.h>

#include <algorithm>
#include <utility>

namespace cdj {

namespace {
int64_t mono_ns() noexcept {
  timespec t;
  clock_gettime(CLOCK_MONOTONIC, &t);
  return static_cast<int64_t>(t.tv_sec) * 1000000000LL + t.tv_nsec;
}
}  // namespace

uint64_t Mixer::chain_pool_units() const noexcept {
  uint64_t n = 0;
  for (int lane = 1; lane < CHAIN_LANES; ++lane) n += chain_lane_[lane].units;
  return n;
}

// Claims the chain of strip k for a lane and computes it. False: it was not free.
bool Mixer::chain_take(int k, int lane) noexcept {
  uint32_t expected = CHAIN_FREE;
  if (!chain_state_[k].compare_exchange_strong(expected, CHAIN_TAKEN + static_cast<uint32_t>(lane), std::memory_order_acq_rel)) return false;
  ChainBlock& b = chain_unit_[k];
  b.scratch = &chain_scratch_[lane];
  b.spent = &chain_lane_[lane].ns;
  {
    cypherdj::dsp::DenormalSchutz ds;
    chain_[k].process(kz_[k]->abgriff_schreibbar(0), kz_[k]->abgriff_schreibbar(1), b);
  }
  ++chain_lane_[lane].units;
  chain_state_[k].store(CHAIN_DONE, std::memory_order_release);
  return true;
}

void Mixer::chain_job(void* mixer, int lane) {
  Mixer& m = *static_cast<Mixer*>(mixer);
  for (int i = 0; i < m.chain_n_; ++i) m.chain_take(m.chain_list_[i], lane);
}

void Mixer::chains_start(int n) noexcept {
  chain_n_ = 0;
  HallPool* const pool = chain_pool_;
  if (chain_pool_pause_ > 0) {
    chain_pool_pause_ -= n;
    return;
  }
  if (!pool || pool->faeden() < 1 || !pool->fifo()) return;
  int count = 0;
  float sum = 0.0f;
  for (int k = 0; k < MIX_GRAPH_KANAELE; ++k) {
    if (!chain_[k].occupied() || !chain_[k].awake() || !chain_[k].steady()) continue;
    chain_list_[count++] = k;
    sum += chain_[k].cost_sum();
  }
  // A single chain gains only what the callback has to do before it reaches its strip: nothing at the first one.
  if (count == 0 || sum < chain_pool_min_ || (count == 1 && chain_list_[0] == 0)) return;
  for (int i = 1; i < count; ++i)   // the dearest first; an insertion sort, std::stable_sort may allocate
    for (int j = i; j > 0 && chain_[chain_list_[j]].cost_sum() > chain_[chain_list_[j - 1]].cost_sum(); --j) std::swap(chain_list_[j], chain_list_[j - 1]);
  for (int i = 0; i < count; ++i) {
    const int k = chain_list_[i];
    kanal_front(k, n, fx_ziel_index(k), true);   // awake: it never sleeps in this block, and the chain makes it a tap strip
    chain_unit_[k] = chain_block(k, n);
    chain_state_[k].store(CHAIN_FREE, std::memory_order_relaxed);
    chain_ahead_[k] = true;
  }
  for (ChainLane& lane : chain_lane_) lane.ns = 0;
  chain_n_ = count;
  chain_wait_ns_ = 0;
  chain_limit_ns_ = static_cast<int64_t>(n) * 1000000000LL / 48000 / 2;
  uint32_t mxcsr = 0;
#if defined(__x86_64__) || defined(__i386__)
  mxcsr = _mm_getcsr();   // the workers run the chains under the mode of the callback
#endif
  const int workers = std::min({count, pool->faeden(), CHAIN_LANES - 1});
  bool any = false;
  for (int w = 0; w < workers; ++w) {
    chain_sent_[w + 1] = pool->schicke(w, &Mixer::chain_job, this, w + 1, HallPool::CHAIN, mxcsr);
    any = any || chain_sent_[w + 1];
  }
  if (any) ++chain_pool_blocks_;
}

// The chain of strip k is done when this returns.
void Mixer::chain_finish(int k) noexcept {
  chain_ahead_[k] = false;
  if (chain_take(k, 0)) return;
  for (;;) {
    const uint32_t state = chain_state_[k].load(std::memory_order_acquire);
    if (state == CHAIN_DONE) return;
    bool helped = false;
    for (int i = 0; i < chain_n_ && !helped; ++i) helped = chain_take(chain_list_[i], 0);
    if (helped) continue;
    // No chain is free any more: the job of the lane that holds this one ends with it.
    const int lane = static_cast<int>(state - CHAIN_TAKEN);
    chain_wait(lane);
    chain_sent_[lane] = false;
  }
}

void Mixer::chain_wait(int lane) noexcept {
  const int64_t t0 = mono_ns();
  if (!chain_pool_->warte(lane - 1, t0 + chain_limit_ns_)) {
    ++chain_pool_hangs_;
    chain_pool_pause_ = CHAIN_POOL_PAUSE;
  }
  chain_wait_ns_ += mono_ns() - t0;
}

void Mixer::chains_join() noexcept {
  if (chain_n_ == 0) return;
  for (int lane = 1; lane < CHAIN_LANES; ++lane) {
    if (!chain_sent_[lane]) continue;
    chain_sent_[lane] = false;
    if (!chain_pool_->hole_zurueck(lane - 1, false)) chain_wait(lane);
  }
  chain_n_ = 0;
  // What the chains cost the callback: those it computed and the time it waited for a worker (the overload protection compares it with the period).
  chain_ns_ += chain_lane_[0].ns + chain_wait_ns_;
}

}  // namespace cdj
