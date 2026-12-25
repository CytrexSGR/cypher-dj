// Scheibe 18: WATCHDOG=1 nur bei Echtzeit-Fortschritt (ADR 016 Entscheidung 2). Ein echter Unix-Datagramm-Socket
// steht für systemd (NOTIFY_SOCKET, auch im abstrakten Namensraum). Fehlerfall: der Callback steht (gleiche
// Zyklenzahl) -> keine Meldung, damit systemd nach WatchdogSec tötet. Negativ-Kontrolle: ohne WATCHDOG_USEC nichts.
// 2026-12-24: SystemdWatch, the message beside the main loop, with the main loop blocked and running.
#include <poll.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>

#include <cstdlib>
#include <cstring>
#include <string>

#include "cypherdj/watchdog.h"
#include "check.h"

static int empfaenger(const std::string& adresse, bool abstrakt) {
  const int fd = socket(AF_UNIX, SOCK_DGRAM, 0);
  sockaddr_un a{};
  a.sun_family = AF_UNIX;
  std::memcpy(a.sun_path, adresse.c_str(), adresse.size());
  if (abstrakt) a.sun_path[0] = 0;
  bind(fd, (sockaddr*)&a, (socklen_t)(offsetof(sockaddr_un, sun_path) + adresse.size()));
  return fd;
}

static std::string hole(int fd) {
  pollfd p{fd, POLLIN, 0};
  if (poll(&p, 1, 20) <= 0) return "";
  char b[64] = {0};
  const ssize_t r = recv(fd, b, sizeof b - 1, 0);
  return r > 0 ? std::string(b, (size_t)r) : "";
}

int main() {
  const char* tmp = getenv("TMPDIR");
  const std::string pfad = std::string(tmp && *tmp ? tmp : "/tmp") + "/test-wachhund-" + std::to_string(getpid());
  unlink(pfad.c_str());
  const int fd = empfaenger(pfad, false);
  setenv("NOTIFY_SOCKET", pfad.c_str(), 1);

  PRUEF(cdj::sd_melde("READY=1"));
  PRUEF(hole(fd) == "READY=1");

  cdj::Wachhund w(200000);  // WatchdogSec=200ms
  PRUEF(w.takt_us() == 50000);
  PRUEF(!w.pruefe(10));      // erster Blick: kein Vergleich möglich
  PRUEF(hole(fd).empty());
  PRUEF(w.pruefe(47));       // Fortschritt -> WATCHDOG=1
  PRUEF(hole(fd) == "WATCHDOG=1");
  PRUEF(!w.pruefe(47));      // Fehlerfall: Callback steht -> nichts
  PRUEF(!w.pruefe(47));
  PRUEF(hole(fd).empty());
  PRUEF(w.ohne_fortschritt() == 3);
  PRUEF(w.pruefe(48));       // läuft wieder
  PRUEF(hole(fd) == "WATCHDOG=1");
  PRUEF(w.gemeldet() == 2);
  // 2026-12-24 (stall.h): a standstill that is not the core's fault is reported too; a running core needs no excuse
  PRUEF(w.pruefe(48, true));
  PRUEF(hole(fd) == "WATCHDOG=1");
  PRUEF(!w.pruefe(48, false));
  PRUEF(hole(fd).empty());
  PRUEF(w.gemeldet() == 3 && w.ohne_fortschritt() == 5);

  // 2026-12-24, the message runs beside the main loop (SystemdWatch): a JACK call of the main loop does not return while the audio
  // server stands. One look every 50 ms with invented time; seq even = the callback is not entered.
  {
    constexpr int64_t ms = 1000000;
    const auto probe = [] { return cdj::CoreProbe{'S', 'S', -1}; };
    cdj::SystemdWatch s(200000);
    PRUEF(s.takt_us() == 50000);
    int64_t now = 0, beat = 0;
    uint64_t zyklen = 0;
    int sent = 0, looks = 0;
    // run: callbacks and the main loop turn, or one of them does not
    auto look = [&](int64_t until, bool callbacks, bool main_loop) {
      sent = looks = 0;
      for (now += 50 * ms; now <= until * ms; now += 50 * ms) {
        if (callbacks) zyklen += 10;
        if (main_loop) beat = now;
        ++looks;
        if (s.look(now, 2 * zyklen, 256 * zyklen, zyklen, beat, probe)) {
          ++sent;
          PRUEF(hole(fd) == "WATCHDOG=1");
        }
      }
      now -= 50 * ms;
    };
    look(1000, true, true);
    PRUEF(sent == looks);
    look(2900, false, false);   // the server stands, the main loop hangs in jack_connect: every look reports
    PRUEF(sent == looks);
    look(3500, false, false);   // past the server limit (2 s): no more
    PRUEF(sent <= 2);
    look(4000, true, true);
    PRUEF(sent == looks);
    look(4600, false, false);   // a short standstill; the call returns right after it ends
    look(4700, true, false);
    PRUEF(sent == looks);       // no gap while the main loop catches up
    look(4800, true, true);
    PRUEF(sent == looks);
    look(6000, true, false);    // the main loop hangs while the audio runs: silent after one watchdog time, as before
    PRUEF(sent >= 1 && sent <= 3);
    look(6500, true, false);
    PRUEF(sent == 0);
    PRUEF(hole(fd).empty());
  }

  // Negativ-Kontrolle: ohne Watchdog (WATCHDOG_USEC fehlt) meldet pruefe() nie
  unsetenv("WATCHDOG_USEC");
  cdj::Wachhund aus(cdj::Wachhund::aus_umgebung());
  PRUEF(aus.takt_us() == 100000);
  PRUEF(!aus.pruefe(1) && !aus.pruefe(2));
  PRUEF(hole(fd).empty());
  setenv("WATCHDOG_USEC", "200000", 1);
  PRUEF(cdj::Wachhund::aus_umgebung() == 200000);

  // abstrakter Namensraum ('@' wie bei systemd --user)
  const std::string abstrakt = "@cypherdj-test-wachhund-" + std::to_string(getpid());
  const int fd2 = empfaenger(abstrakt, true);
  setenv("NOTIFY_SOCKET", abstrakt.c_str(), 1);
  PRUEF(cdj::sd_melde("WATCHDOG=1"));
  PRUEF(hole(fd2) == "WATCHDOG=1");

  // ohne NOTIFY_SOCKET: false, kein Absturz
  unsetenv("NOTIFY_SOCKET");
  PRUEF(!cdj::sd_melde("READY=1"));
  close(fd);
  close(fd2);
  unlink(pfad.c_str());
  PRUEF_ENDE();
}
