// Link and clock task 6: the MIDI clock of the core. One call per cycle on the final tempo map; the events are read by the port writer
// (process.cpp, clock_ausgeben). CLOCK is the controller row `clock` (switch, default off, stored in the restart state).
#include "cypherdj/core.h"

namespace cdj {

void Kern::clock_zyklus(const Karte& k, int64_t n0, int n) noexcept {
  clock_aus_.leer();
  clock_.zyklus(k, n0, n, clock_regler_ >= 0 && sw_->wert_fest(clock_regler_) >= 0.5f, neue_zeitachse_, clock_aus_);
}

}  // namespace cdj
