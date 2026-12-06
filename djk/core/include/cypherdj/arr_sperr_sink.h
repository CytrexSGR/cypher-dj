// Real-time headroom task 2.2 (moved out of arrangement.h, size limit): the gate of a silent track. While a late pool worker still holds the unit of a
// track, every call of the caller to the track's sink lands here and does nothing (a note-off or all-off is remembered), so the caller never touches the
// sink state the late worker still uses.
#pragma once

#include <cstdint>

#include "cypherdj/arr_konst.h"
#include "cypherdj/arr_types.h"

namespace cdj {

struct ArrSperrSenke : ArrSenke {
  bool* aus_verpasst = nullptr;   // the arrangement's spur_aus_verpasst_ (one flag per track)
  int64_t vorhalt() const noexcept override { return 0; }   // only lane-capable tracks are gated: their sinks have no lead
  void note(int spur, int64_t, uint8_t, uint8_t, bool an) noexcept override {
    if (!an && spur >= 0 && spur < ARR_SPUREN) aus_verpasst[spur] = true;
  }
  void alle_aus(int spur, int64_t) noexcept override {
    if (spur >= 0 && spur < ARR_SPUREN) aus_verpasst[spur] = true;
  }
  void transport_start(int, int64_t) noexcept override {}
  void block(int, int64_t, int, float*, float*) noexcept override {}
  bool parallel_faehig(int) const noexcept override { return true; }
  bool leer(int) const noexcept override { return true; }
};

}  // namespace cdj
