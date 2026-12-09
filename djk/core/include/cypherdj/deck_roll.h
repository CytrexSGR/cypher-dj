// Roll and slip state of a deck (rollslip, spec 3.1 and 3.2). Plain fixed fields, real-time safe: the callback owns them.
// A roll repeats a short loop while a key is held; the shadow keeps running on the source timeline so the release lands
// phase-true. Slip does the same for a loop, a jump or a hot cue while the slip switch is on.
#pragma once

#include <cstdint>

namespace cdj {

struct RollStand {
  bool an = false;
  double b0 = 0.0, q0 = 0.0;  // master beat and source beat at the start of the roll
  bool hatte_loop = false;    // a loop was running before the roll: it comes back at the release
  int64_t alt_a = 0, alt_l = 0;
  double alt_lx = 0.0;
};

struct Schatten {
  bool an = false;
  double b0 = 0.0, q0 = 0.0;
};

// Source beat of the shadow at master beat b: q0 + (b - b0). The caller wraps it into a restored loop.
inline double schatten_quell_beat(double b0, double q0, double b) noexcept { return q0 + (b - b0); }

}  // namespace cdj
