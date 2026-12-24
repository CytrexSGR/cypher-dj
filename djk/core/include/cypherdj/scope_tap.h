// Live tap (INTERFACES section 6.6): the writer side of the scope ring. Up to CDJ_SCOPE_SLOTS points of the signal path are selected at a time;
// the capture points of the arrangement copy their block buffers into a scratch of the slot, the kern copies places and streams directly into the ring.
// The tap only reads signals: selecting or switching a point changes no sample of the master or cue.
// Threads: select(), begin_block(), write() and every capture run on the callback thread. One exception: a track chain or a track input may be captured on
// a pool worker inside its track unit; each slot has exactly one writer then (one track, one stage), and the callback reads after the join.
// That holds while every unit is joined in its block. A late worker that the arrangement has detached is not: it may still capture while the callback
// selects another point or starts the next block. That race is left open: it can only touch the picture of one block (scratch of fixed size, a held
// track is written as silence), never a sample of the audio.
// Real time: no allocation, no lock, no system call. Cost bound per block: per active slot one copy into the scratch and one into the ring
// (2 channels x at most SCOPE_BLOCK frames each); without a selection every hook is one test of a flag.
// Header only, so the test programs with their own source lists need no further unit.
#pragma once

#include <algorithm>
#include <atomic>
#include <cstdint>
#include <cstring>

#include "cypherdj/scope_ring.h"

namespace cdj {

constexpr int SCOPE_SLOTS = static_cast<int>(CDJ_SCOPE_SLOTS);
constexpr int SCOPE_BLOCK = 1024;   // the longest sub-block the core computes (MIX_BLOCK, ARR_BLOCK)
constexpr int SCOPE_PRE = 0, SCOPE_POST = 1;   // for a stage: in front of it, behind it

struct ScopePoint {
  int32_t kind = CDJ_SCOPE_OFF;
  int32_t nr = 0;
  int32_t point = 0;
  int32_t art = 0;
  int stage = -1;   // CDJ_SCOPE_STAGE: the global insert slot (ins_global(art, nr - 1)), else -1
  bool same(const ScopePoint& o) const noexcept { return kind == o.kind && nr == o.nr && point == o.point && art == o.art; }
  bool in_arrangement() const noexcept { return kind >= CDJ_SCOPE_TRACK; }
};

class ScopeTap {
 public:
  // Before the callback runs (or in a test): the mapped ring, or nullptr. Every slot starts off (a restarted kern keeps w of an existing file).
  void attach(cdj_scope_head* ring) noexcept {
    ring_ = ring;
    for (int s = 0; s < SCOPE_SLOTS; ++s) {
      pt_[s] = ScopePoint{};
      publish(s);
    }
    masks();
  }
  bool attached() const noexcept { return ring_ != nullptr; }

  void select(int s, const ScopePoint& p) noexcept {
    if (s < 0 || s >= SCOPE_SLOTS || pt_[s].same(p)) return;   // the same selection again keeps its history
    pt_[s] = p;
    filled_[s] = false;
    publish(s);
    masks();
  }
  const ScopePoint& point(int s) const noexcept { return pt_[s]; }
  bool active() const noexcept { return any_; }                // some slot is selected
  bool arrangement() const noexcept { return arr_; }           // some slot is a point inside the arrangement
  bool stages() const noexcept { return stages_; }             // some slot is an insert stage
  void begin_block() noexcept { for (bool& f : filled_) f = false; }
  bool filled(int s) const noexcept { return filled_[s]; }
  const float* left(int s) const noexcept { return l_[s]; }
  const float* right(int s) const noexcept { return r_[s]; }
  bool wants(int s, int kind, int nr, int point) const noexcept { return pt_[s].kind == kind && pt_[s].nr == nr && pt_[s].point == point; }

  void capture(int s, const float* l, const float* r, int m) noexcept {
    if (m <= 0 || m > SCOPE_BLOCK) return;
    std::memcpy(l_[s], l, sizeof(float) * static_cast<size_t>(m));
    std::memcpy(r_[s], r, sizeof(float) * static_cast<size_t>(m));
    filled_[s] = true;
  }
  // A whole block buffer at a point of a strip, for every slot that asks for it.
  void capture_point(int kind, int nr, int point, const float* l, const float* r, int m) noexcept {
    if (!arr_) return;
    for (int s = 0; s < SCOPE_SLOTS; ++s)
      if (wants(s, kind, nr, point)) capture(s, l, r, m);
  }
  // A point that is written sample by sample (the fader loops): appends the scratch of every asking slot to `l`, `r` (the caller then writes all m
  // samples of the block into each) and returns how many.
  int targets(int kind, int nr, int point, float** l, float** r) noexcept {
    if (!arr_) return 0;
    int n = 0;
    for (int s = 0; s < SCOPE_SLOTS; ++s)
      if (wants(s, kind, nr, point)) {
        l[n] = l_[s];
        r[n] = r_[s];
        filled_[s] = true;
        ++n;
      }
    return n;
  }
  // In front of (point 0) and behind (point 1) the global insert slot g.
  void capture_stage(int g, int point, const float* l, const float* r, int m) noexcept {
    for (int s = 0; s < SCOPE_SLOTS; ++s)
      if (pt_[s].kind == CDJ_SCOPE_STAGE && pt_[s].stage == g && pt_[s].point == point) capture(s, l, r, m);
  }

  // The m frames of slot s into the ring; l or r nullptr: zeros. present = false: the point does not exist, the slot says so.
  void write(int s, const float* l, const float* r, int m, bool present) noexcept {
    if (!ring_ || pt_[s].kind == CDJ_SCOPE_OFF || m <= 0 || m > static_cast<int>(CDJ_SCOPE_CAP)) return;
    cdj_scope_slot* h = cdj_scope_slot_of(ring_, static_cast<unsigned>(s));
    const uint64_t w = cdj_lade(&h->w);
    const size_t at = static_cast<size_t>(w % CDJ_SCOPE_CAP);
    const size_t first = std::min(static_cast<size_t>(m), static_cast<size_t>(CDJ_SCOPE_CAP) - at);
    const float* src[2] = {present ? l : nullptr, present ? r : nullptr};
    for (int c = 0; c < 2; ++c) {
      float* d = cdj_scope_data(ring_, static_cast<unsigned>(s), static_cast<unsigned>(c));
      const size_t rest = static_cast<size_t>(m) - first;
      if (src[c]) {
        std::memcpy(d + at, src[c], sizeof(float) * first);
        std::memcpy(d, src[c] + first, sizeof(float) * rest);
      } else {
        std::memset(d + at, 0, sizeof(float) * first);
        std::memset(d, 0, sizeof(float) * rest);
      }
    }
    h->state = present ? CDJ_SCOPE_STATE_LIVE : CDJ_SCOPE_STATE_GONE;
    cdj_setze(&h->w, w + static_cast<uint64_t>(m));
  }

 private:
  void publish(int s) noexcept {
    if (!ring_) return;
    cdj_scope_slot* h = cdj_scope_slot_of(ring_, static_cast<unsigned>(s));
    const uint64_t gen = cdj_lade(&h->gen) | 1u;   // odd: the fields change
    cdj_setze(&h->gen, gen);
    std::atomic_thread_fence(std::memory_order_release);
    h->kind = pt_[s].kind;
    h->nr = pt_[s].nr;
    h->point = pt_[s].point;
    h->art = pt_[s].art;
    h->state = CDJ_SCOPE_STATE_OFF;   // the first written block says live or gone
    h->since = cdj_lade(&h->w);
    cdj_setze(&h->gen, gen + 1);
  }
  void masks() noexcept {
    any_ = arr_ = stages_ = false;
    for (const ScopePoint& p : pt_) {
      any_ = any_ || p.kind != CDJ_SCOPE_OFF;
      arr_ = arr_ || p.in_arrangement();
      stages_ = stages_ || p.kind == CDJ_SCOPE_STAGE;
    }
  }

  cdj_scope_head* ring_ = nullptr;
  ScopePoint pt_[SCOPE_SLOTS];
  bool any_ = false, arr_ = false, stages_ = false;
  bool filled_[SCOPE_SLOTS] = {};
  float l_[SCOPE_SLOTS][SCOPE_BLOCK] = {};
  float r_[SCOPE_SLOTS][SCOPE_BLOCK] = {};
};

}  // namespace cdj
