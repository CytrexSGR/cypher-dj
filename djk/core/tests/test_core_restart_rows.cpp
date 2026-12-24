// A core that continues from its restart state hands a new subscriber the rows it took over from there, also before its first cycle has reported any of them.
// The page server relies on it: after /e/replay 0 a row it was not handed stands at its start value, and a project open leaves such a row out.
//  (R1) a fresh core remembers nothing: no row, /e/replay names 0
//  (R2) a row set before the end comes back with its value; a row that went back to its start value is not in the state and not in the replay
//  (R3) /e/replay 0 names as many rows as were handed over
//  (R4) without the hand-over of the restart (negative control) the same core names 0 rows although a fader is not at its start value
#include <sys/stat.h>
#include <unistd.h>

#include <cstdio>
#include <cstring>
#include <map>
#include <memory>
#include <string>

#include "cypherdj/restart.h"
#include "cypherdj/net.h"
#include "cypherdj/state.h"
#include "peer.h"
#include "check.h"

namespace v = cypherdj::osc;

namespace {

constexpr int N = 256;

struct Ring {
  std::unique_ptr<unsigned char[]> mem{new unsigned char[CDJ_RING_BYTES]()};
  cdj_ring_kopf* k = reinterpret_cast<cdj_ring_kopf*>(mem.get());
  Ring() {
    k->version = CDJ_RING_VERSION;
    k->rate = CDJ_RING_RATE;
    k->kanaele = CDJ_RING_KANAELE;
    k->cap = CDJ_RING_CAP;
    std::memcpy(k->magic, "CDJB", 4);
  }
};

struct Gesehen {
  std::map<std::string, float> zeilen;   // the rows of the replay, without keylock (the hello brings it on its own)
  int anfang = -1, ende = -1;            // the row numbers of /e/replay 1 and /e/replay 0
};

// One life of the core: starts on the state file, a subscriber says hello before the first cycle, then the rows are set and it runs `zyklen` cycles.
Gesehen leben(const std::string& pfad, const std::map<std::string, float>& setzen, int zyklen, bool uebergabe = true) {
  Ring r;
  const auto befehle = std::make_unique<cdj::Befehlsring>();
  const auto ereignisse = std::make_unique<cdj::Ereignisring>();
  const auto kern = std::make_unique<cdj::Kern>(128.0, r.k, befehle.get(), ereignisse.get());
  const auto netz = std::make_unique<cdj::Netz>(0, true, befehle.get(), ereignisse.get());
  cdj::Betrieb b;
  b.starte(pfad, *kern);
  if (uebergabe) b.netz_anschliessen(*netz, 1'000'000'000LL);
  Gegenstelle g;
  cdj::osc::Schreiber s(v::k_hallo);
  s.s("seite").i(g.port).i(1);
  int64_t t = 1'000'000'000LL;
  netz->paket(s.daten(), s.groesse(), t);
  for (int i = 0; i < 40; ++i) netz->regler_nachreichen(t += cdj::NACHREICHEN_ABSTAND_NS);
  Gesehen aus;
  for (;;) {
    pollfd pf{g.sock, POLLIN, 0};
    if (poll(&pf, 1, 5) <= 0) break;
    const ssize_t n = recv(g.sock, g.buf, sizeof g.buf, 0);
    cdj::osc::Nachricht m;
    if (n <= 0 || !cdj::osc::lesen(g.buf, (size_t)n, m)) continue;
    if (!std::strcmp(m.adresse, "/e/regler") && std::strcmp(m.werte[0].s, "keylock")) aus.zeilen[m.werte[0].s] = m.werte[1].f;
    if (!std::strcmp(m.adresse, "/e/replay")) (m.werte[0].i ? aus.anfang : aus.ende) = m.werte[1].i;
  }
  int64_t mono = 1'000'000;
  for (int i = 0; i < zyklen; ++i) {
    if (i == 2) for (const auto& [p, w] : setzen) PRUEF(kern->regler_setzen(p.c_str(), w));
    b.zyklus_anfang(N, mono, *kern);
    kern->zyklus(N, mono);
    b.zyklus_ende(N, mono, N, *kern);
    mono += 5'333'333;
  }
  return aus;
}

}  // namespace

int main() {
  const std::string ordner = "/dev/shm/cypherdj-testrows-" + std::to_string(getpid());
  mkdir(ordner.c_str(), 0700);
  const std::string pfad = ordner + "/zustand";
  unlink(pfad.c_str());

  const Gesehen neu = leben(pfad, {{"spur/3/fader", -6.0f}, {"ins/komp/7/an", 1.0f}, {"spur/4/pan", 0.0f}}, 1200);
  PRUEF(neu.zeilen.empty() && neu.anfang == 0 && neu.ende == 0);                                      // (R1)

  const Gesehen weiter = leben(pfad, {{"ins/komp/7/an", 0.0f}}, 1200);
  std::printf("rows after the first restart: %zu, named %d\n", weiter.zeilen.size(), weiter.ende);
  PRUEF(weiter.zeilen.size() == 2 && weiter.zeilen.count("spur/3/fader") && weiter.zeilen.at("spur/3/fader") == -6.0f);
  PRUEF(weiter.zeilen.count("ins/komp/7/an") && weiter.zeilen.at("ins/komp/7/an") == 1.0f);
  PRUEF(weiter.ende == 2);                                                                             // (R3)

  const Gesehen dritte = leben(pfad, {}, 1200);
  PRUEF(dritte.zeilen.size() == 1 && dritte.zeilen.count("spur/3/fader") && dritte.ende == 1);         // (R2)

  const Gesehen ohne = leben(pfad, {}, 0, false);
  PRUEF(ohne.zeilen.empty() && ohne.ende == 0);                                                        // (R4)

  unlink(pfad.c_str());
  unlink((ordner + "/neustarts").c_str());
  rmdir(ordner.c_str());
  PRUEF_ENDE();
}
