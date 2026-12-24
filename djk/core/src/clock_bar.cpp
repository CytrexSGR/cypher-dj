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

void DeviceClock::clock(bool on) noexcept {
  if (on == on_) return;
  on_ = on;
  stop_due_ = true;
  if (!on) {
    state_ = stopped;
    probe_ = false;
  }
}

void DeviceClock::run(bool on) noexcept {
  if (on) {
    if (on_ && state_ == stopped && !probe_) state_ = waiting;
    return;
  }
  state_ = stopped;
  stop_due_ = true;
}

bool DeviceClock::probe() noexcept {
  if (!on_ || state_ != stopped || probe_) return false;
  probe_ = true;
  return true;
}

void DeviceClock::probe_end() noexcept {
  probe_ = false;
  stop_due_ = true;
}

int DeviceClock::zyklus(const Karte& k, int64_t n0, int n, int64_t lead, int beats_per_bar, bool new_axis, ClockAus& out) noexcept {
  if (new_axis && ticking_) {   // a device never runs on a clock that jumped, and is not started again without a press
    stop_due_ = true;
    state_ = stopped;
    probe_ = false;
    ticking_ = false;
  }
  if (stop_due_) {
    out.schreibe(0, CLOCK_STOPP);
    stop_due_ = false;
  }
  if (!on_) {
    ticking_ = false;
    return -1;
  }
  const int64_t from = n0 + lead;   // the window in device time: what is sent now sounds `lead` later
  if (!ticking_) {
    next_ = static_cast<int64_t>(std::ceil(24.0 * k.beat_at(static_cast<double>(from) - 0.5)));
    if (next_ < 0) next_ = 0;
    ticking_ = true;
  }
  const int64_t bar = 24 * static_cast<int64_t>(beats_per_bar > 0 ? beats_per_bar : 4);
  int probe_at = -1;
  while (out.n + 2 <= CLOCK_EV_MAX) {   // what does not fit goes in the next cycle: the count stays
    const int64_t s = std::llround(k.sample_at(static_cast<double>(next_) / 24.0));
    if (s >= from + n) break;
    const uint32_t t = static_cast<uint32_t>(s > from ? s - from : 0);
    if (s >= from) {   // Start only before a tick that is on time
      if (probe_ && state_ == stopped) {
        out.schreibe(t, CLOCK_START);
        probe_at = static_cast<int>(t);
        probe_ = false;
      } else if (state_ == waiting && next_ % bar == 0) {
        out.schreibe(t, CLOCK_START);
        state_ = running;
      }
    }
    out.schreibe(t, CLOCK_TICK);
    ++next_;
  }
  return probe_at;
}

}  // namespace cdj
