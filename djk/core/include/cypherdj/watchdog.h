// Gesundheit an systemd (ADR 016 Entscheidung 2): READY=1 nach dem ersten Zyklus, WATCHDOG=1 nur bei
// Echtzeit-Fortschritt. sd_notify ohne libsystemd wie archiv/vor-aufraeumen-2026-12-07:proben/10-robustheit-betrieb/src/minikern.c Z. 56 bis 60
// (INTERFACES §19.4). Never in the callback; WATCHDOG=1 comes from a thread of its own (SystemdWatch). Scheibe 18.
#pragma once

#include <cstdint>

#include "cypherdj/stall.h"

namespace cdj {

// Schickt `text` an $NOTIFY_SOCKET (auch abstrakte Adressen mit '@'). false: keine Variable oder Senden gescheitert.
bool sd_melde(const char* text) noexcept;

class Wachhund {
 public:
  // watchdog_usec aus $WATCHDOG_USEC (0: aus, dann schickt pruefe() nichts).
  explicit Wachhund(int64_t watchdog_usec) : usec_(watchdog_usec) {}
  static int64_t aus_umgebung();  // WATCHDOG_USEC oder 0
  // Abfragetakt: ein Viertel der Watchdog-Zeit (50 ms bei 200 ms), ohne Watchdog 100 ms.
  int64_t takt_us() const { return usec_ > 0 ? usec_ / 4 : 100000; }
  // Alle takt_us() aufrufen mit der Zahl der bisher gelaufenen Callbacks. Schickt WATCHDOG=1 genau dann, wenn sie seit
  // dem letzten Aufruf gestiegen ist, oder mit excused (2026-12-24, stall.h): the standstill is not the core's fault (the audio
  // server calls nobody) and younger than the server limit, so systemd must not kill either. true: gemeldet.
  bool pruefe(uint64_t zyklen, bool excused = false) noexcept;
  uint64_t gemeldet() const { return gemeldet_; }
  uint64_t ohne_fortschritt() const { return ohne_; }

 private:
  int64_t usec_;
  uint64_t letzte_ = 0;
  bool erste_ = true;
  uint64_t gemeldet_ = 0;
  uint64_t ohne_ = 0;
};

// What the watchdog thread decides (2026-12-24, stall.h). It is a thread of its own because a JACK call of the main loop
// (jack_connect, healing a lost edge) does not return while the audio server stands, and systemd must not kill for that. The
// main loop is still watched: when it has not turned for about one watchdog time and no standstill of the server explains that,
// the messages stop.
class SystemdWatch {
 public:
  explicit SystemdWatch(int64_t watchdog_usec)
      : dog_(watchdog_usec), judge_(dog_.takt_us() * 1000), loop_limit_((watchdog_usec - dog_.takt_us()) * 1000) {}
  int64_t takt_us() const { return dog_.takt_us(); }
  // One look, every takt_us(). seq must be read BEFORE w (StallJudge::look). beat_ns: the last turn of the main loop.
  // true: WATCHDOG=1 sent.
  template <class Probe>
  bool look(int64_t now_ns, uint64_t seq, uint64_t w, uint64_t zyklen, int64_t beat_ns, Probe&& probe) noexcept {
    const Stall s = judge_.look(now_ns, seq, w, probe);
    const bool excused = !stall_is_fault(s) && judge_.standing_ns(now_ns) < kServerStallLimitNs;
    if (excused && (s == Stall::server_silent || s == Stall::starved)) silent_ = now_ns;
    if (now_ns - beat_ns > loop_limit_ && now_ns - silent_ > loop_limit_) return false;  // the main loop hangs
    return dog_.pruefe(zyklen, excused);
  }

 private:
  Wachhund dog_;
  StallJudge judge_;
  int64_t loop_limit_;
  int64_t silent_ = INT64_MIN / 2;  // the last look that found the server silent
};

}  // namespace cdj
