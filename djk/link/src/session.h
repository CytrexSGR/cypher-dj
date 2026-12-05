// The one interface between the bridge's logic and a Link session (the real one or a stand-in).
#pragma once
#include <cstdint>

namespace cdj::link {

struct SitzungsStand {
  double tempo;  // session tempo in BPM
  double beat;   // session beat at the asked host time, quantum 4
};

class Sitzung {
 public:
  virtual ~Sitzung() = default;
  virtual void an(bool ein) = 0;                                    // enable or disable (leave the session)
  virtual bool ist_an() const = 0;
  virtual int teilnehmer() const = 0;                               // other participants
  virtual int64_t jetzt_us() const = 0;                             // host clock, CLOCK_MONOTONIC in microseconds
  virtual SitzungsStand lesen(int64_t t_us) const = 0;              // capture the app session state, read at t_us
  virtual void erzwinge(double bpm, double beat, int64_t t_us) = 0; // one commit: setTempo(bpm, t) and forceBeatAtTime(beat, t, 4)
};

}  // namespace cdj::link
