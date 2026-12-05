#include "link_session.h"

#include <chrono>

namespace cdj::link {

namespace {
constexpr double QUANTUM = 4.0;
std::chrono::microseconds us(int64_t t) { return std::chrono::microseconds(t); }
}  // namespace

void LinkSitzung::an(bool ein) { link_.enable(ein); }

bool LinkSitzung::ist_an() const { return link_.isEnabled(); }

int LinkSitzung::teilnehmer() const { return (int)link_.numPeers(); }

int64_t LinkSitzung::jetzt_us() const { return link_.clock().micros().count(); }

SitzungsStand LinkSitzung::lesen(int64_t t_us) const {
  const auto st = link_.captureAppSessionState();
  return {st.tempo(), st.beatAtTime(us(t_us), QUANTUM)};
}

void LinkSitzung::erzwinge(double bpm, double beat, int64_t t_us) {
  auto st = link_.captureAppSessionState();
  st.setTempo(bpm, us(t_us));
  st.forceBeatAtTime(beat, us(t_us), QUANTUM);
  link_.commitAppSessionState(st);
}

}  // namespace cdj::link
