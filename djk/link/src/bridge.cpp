#include "bridge.h"

#include <cmath>

namespace cdj::link {

namespace {
constexpr double RATE = 48000.0;            // the core's sample rate (cypherdj/clock.h)
constexpr int64_t ALTER_MAX_NS = 1000000000;  // a /uhr older than this is not followed
constexpr int64_t MIN_ABSTAND_US = 20000;     // at most one forced commit per 20 ms
constexpr double TEMPO_SCHWELLE = 0.01;       // BPM
constexpr double PHASEN_SCHWELLE_MS = 0.5;
constexpr double QUANTUM = 4.0;               // bar one is a core beat that is a multiple of 4
}  // namespace

void Bruecke::an(bool ein) {
  const bool war = s_.ist_an();
  s_.an(ein);
  if (ein && !war) frisch_ = true;
}

void Bruecke::uhr(int64_t, int64_t mono_ns, double beat, double bpm, double k) {
  hat_uhr_ = true;
  mono_ns_ = mono_ns;
  beat_ = beat;
  bpm_ = bpm;
  k_ = k;
}

int64_t Bruecke::latenz_us() const {
  return (int64_t)std::llround((double)vorhalt_ / RATE * 1e6) + geraet_us_;
}

void Bruecke::neustart() {
  hat_uhr_ = false;  // the old axis is gone; wait for a /uhr of the new one
  frisch_ = true;
}

void Bruecke::luecke() { frisch_ = true; }

void Bruecke::schritt(int64_t jetzt_us) {
  if (!s_.ist_an() || !hat_uhr_) return;
  const int64_t jetzt_ns = jetzt_us * 1000;
  if (jetzt_ns - mono_ns_ > ALTER_MAX_NS) return;

  const double lat_ns = (double)vorhalt_ / RATE * 1e9 + (double)geraet_us_ * 1000.0;
  const double dt = ((double)(jetzt_ns - mono_ns_) - lat_ns) / 1e9;
  const double b = beat_ + (bpm_ * dt + 0.5 * k_ * dt * dt) / 60.0;  // core beat a listener hears now
  const double t = bpm_ + k_ * dt;                                     // and its tempo

  const SitzungsStand ss = s_.lesen(jetzt_us);
  const double tempo_fehler = std::fabs(ss.tempo - t);
  double d = std::fmod(ss.beat - b, QUANTUM);
  if (d >= QUANTUM / 2) d -= QUANTUM;
  if (d < -QUANTUM / 2) d += QUANTUM;
  const double phasen_fehler_ms = std::fabs(d) * 60000.0 / t;

  const bool abstand_ok = !hat_commit_ || jetzt_us - letzter_commit_us_ >= MIN_ABSTAND_US;
  const bool fehler = tempo_fehler > TEMPO_SCHWELLE || phasen_fehler_ms > PHASEN_SCHWELLE_MS;
  if (frisch_ || (fehler && abstand_ok)) {
    s_.erzwinge(t, b, jetzt_us);
    hat_commit_ = true;
    letzter_commit_us_ = jetzt_us;
    frisch_ = false;
    tempo_fehler_ = tempo_fehler;
    phasen_fehler_ms_ = phasen_fehler_ms;
  }
}

Stand Bruecke::stand(int64_t jetzt_us) const {
  const bool kern = hat_uhr_ && jetzt_us * 1000 - mono_ns_ <= ALTER_MAX_NS;
  return Stand{s_.ist_an(), s_.teilnehmer(), kern, tempo_fehler_, phasen_fehler_ms_, latenz_us()};
}

}  // namespace cdj::link
