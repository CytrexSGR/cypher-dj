// Link and clock task 5: the MIDI clock writer of the core, pure and real-time (no allocation, no lock, no log).
// One cycle in, one-byte events out: 0xF8 timing clock (24 per beat of the core clock), 0xFA start on a bar one (a core beat that is a
// multiple of 4, whatever /k/taktart says), 0xFC stop. Every tick lies on llround(sample_at(m / 24)) of the tempo map, so a ramp
// moves the ticks with it. The callback thread only; the write to the JACK port is clock_ausgeben below.
#pragma once

#include <cstdint>

#include "cypherdj/clock.h"

namespace cdj {

constexpr int CLOCK_EV_MAX = 32;   // per cycle; 200 BPM at the largest block (8192) needs at most 16
constexpr uint8_t CLOCK_TICK = 0xF8, CLOCK_START = 0xFA, CLOCK_STOPP = 0xFC;

struct ClockAus {   // one cycle of one-byte events, offsets ascending
  struct Ev {
    uint32_t t;
    uint8_t b;
  };
  Ev ev[CLOCK_EV_MAX];
  int n = 0;
  int64_t verloren = 0;
  void leer() noexcept { n = 0; }
  bool schreibe(uint32_t t, uint8_t b) noexcept;   // false and ++verloren when full
};

struct ClockTakt {   // callback thread only
  enum class Stand : uint8_t { unbekannt, aus, scharf, laeuft };
  Stand stand = Stand::unbekannt;
  double start_beat = 0.0;
  int64_t naechster = 0;   // next tick index k, tick k lies on beat k / 24
  // One cycle [n0, n0 + n): `an` is the switch, `neue_achse` a jump of the time axis (/k/set/neu) in this cycle.
  void zyklus(const Karte& k, int64_t n0, int n, bool an, bool neue_achse, ClockAus& aus) noexcept;
};

// The clock of one device port (spec 2026-12-23 I5, I6): the MIDI cable to hardware instruments. Unlike ClockTakt, ticks and transport are separate: ticks run while a
// device of the cable sits on a place, Start and Stop follow the user. Everything leaves `lead` samples before the beat it belongs to, so that the device's sound, which
// comes back that late, lands on the beat. No tick is ever written twice or left out (a device counts them from Start): after a lead change the ones that are due come at
// once. Callback thread only, no allocation.
struct DeviceClock {
  enum State : int { stopped = 0, waiting = 1, running = 2 };
  void clock(bool on) noexcept;   // ticks on or off; either way a Stop goes out (a device may run from before), off also drops the run
  void run(bool on) noexcept;     // true: Start before the tick of the next bar one (only with the clock on); false: Stop now
  void reconnected() noexcept { if (state_ == stopped) stop_due_ = true; }   // a (new) cable: a device that is not meant to run is told so
  // Start before the next tick that is on time, whatever its place in the bar (ALIGN); false when the clock is off or the transport is not stopped.
  bool probe() noexcept;
  void probe_end() noexcept;      // Stop, the probe is over
  // One cycle [n0, n0 + n) with the lead in samples; `new_axis`: the time axis jumped (/k/set/neu): Stop, the run is dropped. Returns the offset of a probe Start in
  // this cycle, -1 without one.
  int zyklus(const Karte& k, int64_t n0, int n, int64_t lead, int beats_per_bar, bool new_axis, ClockAus& out) noexcept;
  bool on() const noexcept { return on_; }
  int state() const noexcept { return state_; }

 private:
  bool on_ = false, ticking_ = false, stop_due_ = false, probe_ = false;
  int state_ = stopped;
  int64_t next_ = 0;   // next tick index, tick k lies on beat k / 24
};

// Writes the events in order, only t < n, one byte each; w(t, byte) is the port write.
template <class Schreib>
void clock_ausgeben(const ClockAus& a, uint32_t n, Schreib&& w) {
  for (int i = 0; i < a.n; ++i)
    if (a.ev[i].t < n) w(a.ev[i].t, a.ev[i].b);
}

}  // namespace cdj
