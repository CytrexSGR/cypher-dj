// Link and clock task 5: see clock_bar.h.
#include "cypherdj/clock_bar.h"

#include <cmath>

namespace cdj {

bool ClockAus::schreibe(uint32_t t, uint8_t b) noexcept {
  if (n >= CLOCK_EV_MAX) {
    ++verloren;
    return false;
  }
  ev[n].t = t;
  ev[n].b = b;
  ++n;
  return true;
}

namespace {
// A bar one exactly on n0 counts (the rule of /takt): the first core beat that is a multiple of 4 at or after n0.
double naechster_takt_eins(const Karte& k, int64_t n0) { return 4.0 * std::ceil(k.beat_at(static_cast<double>(n0) - 0.5) / 4.0); }
}  // namespace

void ClockTakt::zyklus(const Karte& k, int64_t n0, int n, bool an, bool neue_achse, ClockAus& aus) noexcept {
  const int64_t ende = n0 + n;
  if (stand == Stand::unbekannt) {   // first cycle of this core process: a device may run on an older clock, stop it first
    if (an) {
      aus.schreibe(0, CLOCK_STOPP);
      stand = Stand::aus;
    } else {
      stand = Stand::aus;
      return;
    }
  } else if (!an) {
    if (stand == Stand::laeuft) aus.schreibe(0, CLOCK_STOPP);
    stand = Stand::aus;
    return;
  } else if (neue_achse && stand == Stand::laeuft) {   // a jump of the axis: a device never runs on a clock that jumped
    aus.schreibe(0, CLOCK_STOPP);
    stand = Stand::aus;
  } else if (neue_achse && stand == Stand::scharf) {
    stand = Stand::aus;
  }
  if (stand == Stand::aus) {   // arm
    start_beat = naechster_takt_eins(k, n0);
    stand = Stand::scharf;
  }
  if (stand == Stand::scharf) {
    int64_t s = std::llround(k.sample_at(start_beat));
    if (s < n0) {   // the map moved under it: arm again
      start_beat = naechster_takt_eins(k, n0);
      s = std::llround(k.sample_at(start_beat));
    }
    if (s >= ende) return;
    aus.schreibe(static_cast<uint32_t>(s - n0), CLOCK_START);
    aus.schreibe(static_cast<uint32_t>(s - n0), CLOCK_TICK);
    naechster = std::llround(start_beat * 24.0) + 1;
    stand = Stand::laeuft;
  }
  // laeuft: every tick is written in exactly one cycle (the index only grows); the bound keeps a map jump from looping long
  for (int i = 0; i < 2 * CLOCK_EV_MAX; ++i) {
    const int64_t s = std::llround(k.sample_at(static_cast<double>(naechster) / 24.0));
    if (s >= ende) break;
    aus.schreibe(static_cast<uint32_t>((s > n0 ? s : n0) - n0), CLOCK_TICK);
    ++naechster;
  }
}

}  // namespace cdj
