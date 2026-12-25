// Note repeat in the core (§4.11 /k/arr/roll): the held rolls of the pads. A roll retriggers one note of one project track on the beat grid until it is ended,
// or until nobody repeated the command for ROLL_LEASE samples (a controller, a bridge or a page server that went away leaves no note rolling).
// Pure: no allocation, no lock, no clock of its own. The caller gives the beat range of the cycle and a beat -> sample function and takes the note events
// (callback thread, before the arrangement renders the cycle).
#pragma once

#include <algorithm>
#include <cmath>
#include <cstdint>

#include "cypherdj/clock.h"

namespace cdj {

constexpr int ROLLS_MAX = 64;                                              // 16 pads, each at most a chord of four
constexpr int64_t ROLL_LEASE = static_cast<int64_t>(2 * RATE);             // samples a roll lives without a repeated command
constexpr double ROLL_LEN_MIN = 1.0 / 16.0, ROLL_LEN_MAX = 1.0;            // 1/64 to 1/4 note, in beats
constexpr double ROLL_GATE = 0.5;                                          // share of the spacing a hit is held
constexpr double ROLL_SWUNG_LEN = 0.25;                                    // the swing of the machine moves every second sixteenth and nothing else
constexpr double ROLL_FIRST_AHEAD = 4.0;                                   // beats: how far ahead a first hit may be asked for
constexpr int ROLL_HITS_PER_CYCLE = 8;                                    // far above what 1/64 at 200 BPM needs in the longest cycle

class RollTable {
 public:
  struct Roll {
    bool on = false, sounding = false, cypher = false, hit = false;
    bool moved = false, last = false;   // moved: a new spacing to fit in; last: ended before its first hit, so that one hit and no more
    int spur0 = 0;
    uint8_t ton = 0, vel = 0;
    double len = 0.25, swing = 0.5, off_beat = 0.0, hit_at = 0.0;   // hit_at: the beat of the hit sounded last
    int64_t idx = 0, lease = 0;   // idx: the grid position of the next hit (hit k sits at k * len beats)
  };

  // Start, or repeat: a repeated command renews the lease and takes the velocity; the grid moves only when the spacing changed. ab_beat is the grid beat of
  // the first hit (it may lie just behind the cycle: then that hit sounds at once). False: no free place.
  bool set(int spur0, uint8_t ton, uint8_t vel, double len, double ab_beat, double swing, bool cypher) noexcept {
    Roll* r = find(spur0, ton);
    const bool neu = r == nullptr;
    if (neu) {
      for (Roll& x : rolls_)
        if (!x.on) { r = &x; break; }
      if (!r) return false;
      *r = Roll{};
      r->on = true;
      r->spur0 = spur0;
      r->ton = ton;
      ++n_;
    }
    if (neu || std::fabs(r->len - len) > 1e-9) {
      r->idx = std::llround(ab_beat / len);
      r->moved = !neu;
    }
    r->last = false;
    r->len = len;
    r->vel = vel;
    r->swing = swing;
    r->cypher = cypher;
    r->lease = ROLL_LEASE;
    return true;
  }

  // End one roll; a note that still sounds gets its off at offset 0. A roll that has not sounded yet (a tap between two grid points) keeps its first hit
  // and ends after it. emit(spur0, offset, ton, vel, on).
  template <class Emit>
  void end(int spur0, uint8_t ton, Emit&& emit) noexcept {
    Roll* r = find(spur0, ton);
    if (!r) return;
    if (r->hit) release(*r, emit);
    else r->last = true;
  }

  // The events of one cycle [n0, n0 + n) with beats [beat0, beat1). sample_at(beat) gives the absolute sample of a beat on the current map.
  template <class SampleAt, class Emit>
  void cycle(double beat0, double beat1, int64_t n0, int n, bool cypher_stopped, SampleAt&& sample_at, Emit&& emit) noexcept {
    if (n_ == 0) return;
    const auto offset = [&](double beat) {
      const double d = sample_at(beat) - static_cast<double>(n0);
      return static_cast<int>(std::llround(std::clamp(d, 0.0, static_cast<double>(n - 1))));
    };
    for (Roll& r : rolls_) {
      if (!r.on) continue;
      r.lease -= n;
      if (r.lease < 0 || (r.cypher && cypher_stopped)) {
        release(r, emit);
        continue;
      }
      // the beat axis jumped (a new set, a relocation): the next hit lies far behind or far ahead of this cycle -> the next grid position from here.
      // A roll that has not sounded yet waits for the beat it was asked for, up to ROLL_FIRST_AHEAD.
      const double next = hit_beat(r, r.idx);
      if (next < beat0 - r.len || next > beat0 + (r.hit ? 2.0 * r.len + 0.25 : ROLL_FIRST_AHEAD)) {
        r.idx = static_cast<int64_t>(std::ceil(beat0 / r.len - 1e-9));
        if (r.sounding) r.off_beat = beat0;
      }
      // a new spacing on a running roll: the next point of the new grid from now (the caller's clock may lag), and not on top of the hit just sounded
      if (r.moved) {
        const double from = r.hit && r.hit_at < beat0 + 1e-6 ? std::max(beat0, r.hit_at + 0.5 * r.len) : beat0;
        while (hit_beat(r, r.idx) < from - 1e-9) ++r.idx;
        r.moved = false;
      }
      for (int k = 0; k < 2 * ROLL_HITS_PER_CYCLE; ++k) {
        const double on_at = hit_beat(r, r.idx);
        const bool over = r.last && r.hit;   // the one hit of a tap is out
        if (r.sounding && (over || r.off_beat < on_at) && r.off_beat < beat1) {
          emit(r.spur0, offset(r.off_beat), r.ton, static_cast<uint8_t>(0), false);
          r.sounding = false;
          continue;
        }
        if (over) {
          if (!r.sounding) release(r, emit);
          break;
        }
        if (on_at >= beat1) break;
        const int at = offset(on_at);
        if (r.sounding) emit(r.spur0, at, r.ton, static_cast<uint8_t>(0), false);
        emit(r.spur0, at, r.ton, r.vel, true);
        r.sounding = true;
        r.hit = true;
        r.hit_at = on_at;
        r.off_beat = std::max(on_at, beat0) + r.len * ROLL_GATE;
        ++r.idx;
      }
    }
  }

  int active() const noexcept { return n_; }

  // Grid beat of hit k of a roll, swing included.
  static double hit_beat(const Roll& r, int64_t k) noexcept {
    const bool swung = std::fabs(r.len - ROLL_SWUNG_LEN) < 1e-9 && (k & 1) != 0;
    return static_cast<double>(k) * r.len + (swung ? r.len * (2.0 * r.swing - 1.0) : 0.0);
  }

 private:
  Roll* find(int spur0, uint8_t ton) noexcept {
    for (Roll& r : rolls_)
      if (r.on && r.spur0 == spur0 && r.ton == ton) return &r;
    return nullptr;
  }
  template <class Emit>
  void release(Roll& r, Emit&& emit) noexcept {
    if (r.sounding) emit(r.spur0, 0, r.ton, static_cast<uint8_t>(0), false);
    r.on = false;
    r.sounding = false;
    --n_;
  }

  Roll rolls_[ROLLS_MAX];
  int n_ = 0;
};

}  // namespace cdj
