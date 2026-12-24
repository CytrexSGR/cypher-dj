// Declick of the graph streams of the werk (generator.cpp): a stream whose block is missing goes from its last sample to zero over
// ERZ_DECLICK samples, and the block that comes back fades in over the same. Without a missing block nothing is touched.
// Fixed size, no allocation.
#pragma once

#include <algorithm>
#include <cmath>

namespace cdj {

constexpr int ERZ_DECLICK = 72;   // 1.5 ms

// One per werk slot (a stream, and the graph ringing out on it).
struct BkFade {
  float last_l = 0.0f, last_r = 0.0f;   // the last sample the slot put into the stream, 0 after a missing block
  float from_l = 0.0f, from_r = 0.0f;   // where the running fade-out started
  int tail = ERZ_DECLICK;               // samples of the fade-out rendered, ERZ_DECLICK: none runs
  int in = ERZ_DECLICK;                 // samples of the fade-in done
  bool muted = false;                   // a block was missing: the next one fades in

  static float clean(float v) noexcept { return std::isfinite(v) ? std::clamp(v, -8.0f, 8.0f) : 0.0f; }   // as bk_addiere does

  bool sounding() const noexcept { return last_l != 0.0f || last_r != 0.0f; }

  // The block is not there: what was played last goes down to zero (render_tail), the next block comes in.
  void missing() noexcept {
    muted = true;
    if (!sounding()) return;   // nothing new to take down (a running fade-out goes on)
    const float rest = 1.0f - static_cast<float>(tail) / ERZ_DECLICK;   // of a fade-out still running
    from_l = last_l + from_l * rest;
    from_r = last_r + from_r * rest;
    last_l = last_r = 0.0f;
    tail = 0;
  }

  // The n samples to play: q_l/q_r as they are, or faded in into buf_l/buf_r (q_l/q_r then point there).
  void fade_in(const float*& q_l, const float*& q_r, int n, float* buf_l, float* buf_r) noexcept {
    if (muted) { muted = false; in = 0; }
    if (in >= ERZ_DECLICK) return;
    for (int i = 0; i < n; ++i) {
      const float g = std::min(1.0f, static_cast<float>(in + i + 1) / ERZ_DECLICK);
      buf_l[i] = g * clean(q_l[i]);
      buf_r[i] = g * clean(q_r[i]);
    }
    in = std::min(in + n, ERZ_DECLICK);
    q_l = buf_l;
    q_r = buf_r;
  }

  // What the stream ends on after a block of n samples whose last one is (l, r); a running fade-out is still to be added.
  void played(float l, float r, int n) noexcept {
    const float rest = 1.0f - static_cast<float>(std::min(tail + n, ERZ_DECLICK)) / ERZ_DECLICK;
    last_l = clean(l) + from_l * rest;
    last_r = clean(r) + from_r * rest;
  }

  // Adds the running fade-out from the first sample of this block on; l or r null: it runs out unheard.
  void render_tail(float* l, float* r, int n) noexcept {
    for (int i = 0; i < n && tail < ERZ_DECLICK; ++i) {
      const float g = 1.0f - static_cast<float>(++tail) / ERZ_DECLICK;
      if (l && r) {
        l[i] += g * from_l;
        r[i] += g * from_r;
      }
    }
  }
};

}  // namespace cdj
