// Studio jam (/k/arr/laden_ab): the one pending playback of the kern. It waits for its master beat and swaps inside a block (Kern::arr_ab_teil).
// Plain fields, owned by the callback thread; the snapshot goes back as ARR_ALT like any other (Kern::arr_alt_melden).
#pragma once

#include <cstdint>

namespace cdj {

struct ArrSnapshot;

struct ArrAbLaden {
  const ArrSnapshot* snap = nullptr;   // null: nothing pending
  double beat = 0.0;                   // master beat at which the swap happens
  int64_t id = 0;                      // receipt id of the load
  bool spaet = false;                  // ab_beat had passed on arrival: receipt 5 at the swap
  char quelle[48] = {};
};

}  // namespace cdj
