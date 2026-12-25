// Overload protection of the effect chains (INTERFACES section 5.5j): pure bookkeeping, no I/O, no clock. The chains run in the audio callback; when
// the callback needed more than OVER of the period in at least HITS of the last 64 blocks, and the chains took at least SHARE of the period in those
// blocks, one slot is to be switched off, at most once per PAUSE samples.
#pragma once
#include <algorithm>
#include <bit>
#include <cstdint>

namespace cdj {

class ChainGuard {
 public:
  static constexpr double OVER = 0.85, SHARE = 0.2;
  static constexpr int HITS = 3;
  static constexpr int64_t PAUSE = 48000;
  // load: time of the callback / period; chains: time of the chain slots in it / period; n: samples of the block. True: switch one slot off now.
  bool block(double load, double chains, int n) noexcept {
    mask_ = (mask_ << 1) | (load > OVER && chains >= SHARE ? 1u : 0u);   // 64 bits: the last 64 blocks
    since_ = std::min(since_ + n, PAUSE);
    if (std::popcount(mask_) < HITS || since_ < PAUSE) return false;
    since_ = 0;
    mask_ = 0;
    return true;
  }

 private:
  uint64_t mask_ = 0;
  int64_t since_ = PAUSE;
};

}  // namespace cdj
