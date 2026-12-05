// cypherdj-link: follows the core's clock and leads a Link session; sends nothing to the core but its hello.
#include <arpa/inet.h>
#include <poll.h>
#include <sys/socket.h>
#include <unistd.h>

#include <cerrno>
#include <csignal>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <memory>
#include <string>

#include "mock_session.h"
#include "bridge.h"
#include "cypherdj/osc.h"
#include "channel.h"
#include "link_session.h"

using namespace cdj::link;

namespace {
volatile std::sig_atomic_t g_ende = 0;
void bei_signal(int) { g_ende = 1; }

int zahl(const char* s, int lo, int hi, const char* name) {
  char* e = nullptr;
  const long v = std::strtol(s, &e, 10);
  if (!*s || *e || v < lo || v > hi) {
    std::fprintf(stderr, "cypherdj-link: bad value for %s: %s\n", name, s);
    std::exit(2);
  }
  return (int)v;
}

void sende(int fd, const sockaddr_in& ziel, const char* d, size_t n) {
  (void)!sendto(fd, d, n, 0, (const sockaddr*)&ziel, sizeof ziel);
}

void hallo(int fd, const sockaddr_in& kern, int port) {
  cdj::osc::Schreiber w(cypherdj::osc::k_hallo);
  w.s("link").i(port).i(cypherdj::osc::vertrag);
  if (w.ok()) sende(fd, kern, w.daten(), w.groesse());
}

void tschuess(int fd, const sockaddr_in& kern) {
  cdj::osc::Schreiber w(cypherdj::osc::k_tschuess);
  w.s("link");
  if (w.ok()) sende(fd, kern, w.daten(), w.groesse());
}
}  // namespace

int main(int argc, char** argv) {
  int kern_port = 47100, port = 47175, ausgang_us = 0;
  std::string art = "link";
  for (int i = 1; i < argc; ++i) {
    const std::string a = argv[i];
    if (i + 1 >= argc) { std::fprintf(stderr, "cypherdj-link: option %s needs a value\n", a.c_str()); return 2; }
    const char* v = argv[++i];
    if (a == "--kern-port") kern_port = zahl(v, 1, 65535, "--kern-port");
    else if (a == "--port") port = zahl(v, 1, 65535, "--port");
    else if (a == "--ausgang-us") ausgang_us = zahl(v, 0, 10000000, "--ausgang-us");
    else if (a == "--sitzung") art = v;
    else { std::fprintf(stderr, "cypherdj-link: unknown option %s\n", a.c_str()); return 2; }
  }
  if (art != "link" && art != "attrappe") { std::fprintf(stderr, "cypherdj-link: --sitzung is link or attrappe\n"); return 2; }

  // The stand-in never constructs the real session (a real one joins whatever Link session is on the network).
  std::unique_ptr<Sitzung> sitzung;
  AttrappeSitzung* attrappe = nullptr;
  if (art == "attrappe") {
    auto a = std::make_unique<AttrappeSitzung>();
    attrappe = a.get();
    sitzung = std::move(a);
  } else {
    sitzung = std::make_unique<LinkSitzung>();
  }
  Bruecke bruecke(*sitzung);
  bruecke.geraet_us(ausgang_us);
  Kanal kanal(bruecke);

  const int fd = socket(AF_INET, SOCK_DGRAM, 0);
  if (fd < 0) { std::perror("cypherdj-link: socket"); return 1; }
  int gross = 1 << 20;
  setsockopt(fd, SOL_SOCKET, SO_RCVBUF, &gross, sizeof gross);
  sockaddr_in ich{};
  ich.sin_family = AF_INET;
  ich.sin_port = htons((uint16_t)port);
  inet_pton(AF_INET, "127.0.0.1", &ich.sin_addr);
  if (bind(fd, (const sockaddr*)&ich, sizeof ich) != 0) { std::perror("cypherdj-link: bind"); return 1; }
  sockaddr_in kern = ich;
  kern.sin_port = htons((uint16_t)kern_port);

  struct sigaction sa{};
  sa.sa_handler = bei_signal;
  sigaction(SIGTERM, &sa, nullptr);
  sigaction(SIGINT, &sa, nullptr);

  std::fprintf(stderr, "cypherdj-link: session %s, port %d, core port %d, device latency %d us\n", art.c_str(), port, kern_port, ausgang_us);

  const auto jetzt = [&] { return sitzung->jetzt_us(); };
  int64_t naechstes_hallo = 0;
  bool war_an = false;
  while (!g_ende) {
    if (attrappe) {
      timespec ts;
      clock_gettime(CLOCK_MONOTONIC, &ts);
      attrappe->setze_jetzt((int64_t)ts.tv_sec * 1000000 + ts.tv_nsec / 1000);
    }
    const int64_t t = jetzt();
    if (t >= naechstes_hallo) {
      hallo(fd, kern, port);
      naechstes_hallo = t + 1000000;
    }
    pollfd pf{fd, POLLIN, 0};
    if (poll(&pf, 1, 5) > 0 && (pf.revents & POLLIN)) {
      for (;;) {
        char paket[cdj::osc::MAX_PAKET + 8];
        sockaddr_in von{};
        socklen_t vl = sizeof von;
        const ssize_t n = recvfrom(fd, paket, sizeof paket, MSG_DONTWAIT, (sockaddr*)&von, &vl);
        if (n < 0) break;
        Antwort antwort;
        if (kanal.paket(paket, (size_t)n, jetzt(), antwort)) sende(fd, von, antwort.daten, antwort.groesse);
      }
    }
    if (attrappe) {
      timespec ts;
      clock_gettime(CLOCK_MONOTONIC, &ts);
      attrappe->setze_jetzt((int64_t)ts.tv_sec * 1000000 + ts.tv_nsec / 1000);
    }
    bruecke.schritt(jetzt());
    if (bruecke.ist_an() != war_an) {
      war_an = bruecke.ist_an();
      std::fprintf(stderr, "cypherdj-link: link %s\n", war_an ? "on" : "off");
    }
  }

  bruecke.an(false);
  tschuess(fd, kern);
  close(fd);
  return 0;
}
