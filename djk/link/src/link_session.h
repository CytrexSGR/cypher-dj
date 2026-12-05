// The real Link session: BasicLink on the monotonic clock, mapped one to one onto the interface.
// App-thread API only, called only from the main loop; no callbacks.
#pragma once
#include <ableton/Link.hpp>

#include "link_clock.h"
#include "session.h"

namespace cdj::link {

class LinkSitzung : public Sitzung {
 public:
  void an(bool ein) override;
  bool ist_an() const override;
  int teilnehmer() const override;
  int64_t jetzt_us() const override;
  SitzungsStand lesen(int64_t t_us) const override;
  void erzwinge(double bpm, double beat, int64_t t_us) override;

 private:
  mutable ableton::BasicLink<BrueckenUhr> link_{120.0};
};

}  // namespace cdj::link
