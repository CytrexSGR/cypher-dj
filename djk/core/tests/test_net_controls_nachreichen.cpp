// The kern reports a control only when it changes, so a new subscriber is handed every remembered row at its first /k/hallo. Sent in one go (about
// 21,000 datagrams measured 2026-12-22) the page server lost the tail of them for good. The replay is therefore spread over the rounds of the net thread:
//  (N1) one round sends at most NACHREICHEN_JE_RUNDE rows, and a second call within NACHREICHEN_ABSTAND_NS sends nothing
//  (N2) the desk rows (places, busses, sends, master) come first, the rows of the insert pool last
//  (N3) every remembered row arrives once, also one that sits at its default: the subscriber takes a row it was not handed for unknown and writes it
//  (N4) a change during the replay is never overwritten by an older value: the last word per row is the newest
//  (N5) a heartbeat starts no second replay; a subscriber that said /k/tschuess gets no further rows
//  (N6) /e/replay 1 goes out before the first row of the replay and /e/replay 0 after its last one, each exactly once
//  (N7) /e/replay names the number of remembered rows without keylock (the hello brings that one on its own): a subscriber that holds as many has lost none
#include <map>
#include <memory>
#include <string>
#include <vector>

#include "cypherdj/net.h"
#include "cypherdj/signalbox/controls.h"
#include "peer.h"
#include "check.h"

namespace v = cypherdj::osc;

struct Zeile { std::string pfad; float wert; };

// the /e/replay markers of every socket read below, in the order of arrival: (socket, value, rows of that socket read before it, rows the marker names)
struct Marke { int sock; int wert; size_t nach; int zeilen; };
static std::vector<Marke> marken;
static std::map<int, size_t> zeilen_gelesen;

// all /e/regler waiting at the socket, in the order they arrived
static std::vector<Zeile> regler(Gegenstelle& g) {
  std::vector<Zeile> aus;
  for (;;) {
    pollfd pf{g.sock, POLLIN, 0};
    if (poll(&pf, 1, 2) <= 0) return aus;
    const ssize_t r = recv(g.sock, g.buf, sizeof g.buf, 0);
    cdj::osc::Nachricht m;
    if (r <= 0 || !cdj::osc::lesen(g.buf, (size_t)r, m)) continue;
    if (!std::strcmp(m.adresse, "/e/regler")) {
      aus.push_back({m.werte[0].s, m.werte[1].f});
      ++zeilen_gelesen[g.sock];
    } else if (!std::strcmp(m.adresse, "/e/replay")) {
      marken.push_back({g.sock, m.werte[0].i, zeilen_gelesen[g.sock], m.werte[1].i});
    }
  }
}

struct Aufbau {
  std::unique_ptr<cdj::Befehlsring> bef = std::make_unique<cdj::Befehlsring>();
  std::unique_ptr<cdj::Ereignisring> ere = std::make_unique<cdj::Ereignisring>();
  cdj::Netz netz{0, true, bef.get(), ere.get()};
  int64_t t = 1'000'000'000LL;
  void melde(const char* pfad, float wert) {
    cdj::Ereignis e{};
    e.art = cdj::Ereignis::REGLER;
    std::snprintf(e.pfad, sizeof e.pfad, "%s", pfad);
    std::snprintf(e.text, sizeof e.text, "frei");
    e.wert = wert;
    PRUEF(ere->schiebe(e));
  }
  void hallo(int port) {
    cdj::osc::Schreiber s(v::k_hallo);
    s.s("seite").i(port).i(1);
    netz.paket(s.daten(), s.groesse(), t);
  }
  std::vector<Zeile> runde(Gegenstelle& g) {
    t += cdj::NACHREICHEN_ABSTAND_NS;
    netz.regler_nachreichen(t);
    return regler(g);
  }
};

static bool beginnt(const std::string& s, const char* praefix) { return s.rfind(praefix, 0) == 0; }

int main() {
  const auto tabelle = std::make_unique<cypherdj::stellwerk::ReglerTabelle>();
  Aufbau a;
  // every control of the table reported once at its default, as a project that writes all its rows leaves the memory
  std::map<std::string, float> soll;
  int gemeldet = 0;
  for (int r = 0; r < tabelle->anzahl(); ++r) {
    const auto& d = tabelle->def(r);
    if (d.transport) continue;
    a.melde(d.pfad, d.vorgabe);
    soll[d.pfad] = d.vorgabe;
    if (++gemeldet % 4000 == 0) a.netz.ereignisse_senden();
  }
  // the hand moved a few rows: the desk, and two of the insert pool, one of which came back to its default
  const std::vector<Zeile> bewegt = {{"pad/1/trim", 12.0f}, {"place/5/fader", -3.0f}, {"deck/2/eq/tief", -6.0f}, {"ins/komp/7/an", 1.0f},
                                     {"ins/komp/9/an", 1.0f}, {"ins/komp/9/an", 0.0f}};
  for (const auto& z : bewegt) {
    a.melde(z.pfad.c_str(), z.wert);
    soll[z.pfad] = z.wert;
  }
  a.netz.ereignisse_senden();
  PRUEF(soll.size() > 1000);

  Gegenstelle g;
  a.hallo(g.port);
  const std::vector<Zeile> erste = regler(g);
  std::printf("first round: %zu rows of %zu\n", erste.size(), soll.size());
  PRUEF(!erste.empty() && erste.size() <= (size_t)cdj::NACHREICHEN_JE_RUNDE);   // (N1)
  a.netz.regler_nachreichen(a.t + cdj::NACHREICHEN_ABSTAND_NS / 2);
  PRUEF(regler(g).empty());

  // (N4) a row already sent and a row still to come change while the replay runs
  PRUEF(!erste.empty() && beginnt(erste.front().pfad, "bus/"));                 // (N2): the map is walked in order within the desk rows
  const std::string gesendet = erste.front().pfad;
  a.melde(gesendet.c_str(), -7.5f);
  a.melde("ins/komp/7/an", 0.0f);
  a.netz.ereignisse_senden();
  soll[gesendet] = -7.5f;
  soll["ins/komp/7/an"] = 0.0f;

  std::vector<Zeile> alle = erste;
  for (const auto& z : regler(g)) alle.push_back(z);   // the two live changes
  for (int i = 0; i < 4000; ++i) {
    const std::vector<Zeile> n = a.runde(g);
    if (n.empty()) break;
    PRUEF(n.size() <= (size_t)cdj::NACHREICHEN_JE_RUNDE);
    for (const auto& z : n) alle.push_back(z);
  }

  std::map<std::string, float> ist;
  std::map<std::string, int> wie_oft;
  size_t pult_bis = 0, pool_ab = alle.size();
  for (size_t i = 0; i < alle.size(); ++i) {
    const std::string& p = alle[i].pfad;
    ist[p] = alle[i].wert;
    ++wie_oft[p];
    if (beginnt(p, "deck/1/") || beginnt(p, "pad/1/") || beginnt(p, "place/8/")) pult_bis = i;
    if (beginnt(p, "ins/") && i < pool_ab && i >= erste.size() + 2) pool_ab = i;
  }
  PRUEF(pult_bis < pool_ab);                                  // (N2) the whole desk before the first pooled row of the replay
  PRUEF(ist.size() == soll.size());                            // (N3)
  int falsch = 0, doppelt = 0;
  for (const auto& [p, w] : soll) {
    const auto it = ist.find(p);
    if (it == ist.end() || it->second != w) {
      if (++falsch <= 5) std::printf("row %s: %s, expected %g\n", p.c_str(), it == ist.end() ? "missing" : "other value", (double)w);
    }
  }
  for (const auto& [p, n] : wie_oft)
    if (n > (p == gesendet || p == "ins/komp/7/an" ? 2 : 1)) ++doppelt;
  PRUEF(falsch == 0);
  PRUEF(doppelt == 0);
  PRUEF(ist.count("ins/komp/8/an"));                           // (N3) never moved: handed over like every other row

  // (N6) begin before the first row, end after the last one; the two live changes are rows too
  std::printf("markers: %zu, rows read %zu\n", marken.size(), zeilen_gelesen[g.sock]);
  PRUEF(marken.size() == 2);
  PRUEF(marken.size() == 2 && marken[0].wert == 1 && marken[0].nach == 0);
  PRUEF(marken.size() == 2 && marken[1].wert == 0 && marken[1].nach == alle.size());
  PRUEF(soll.count("keylock") == 1);
  PRUEF(marken.size() == 2 && marken[1].zeilen == (int)soll.size() - 1);   // (N7)

  a.hallo(g.port);                                             // (N5) heartbeat
  PRUEF(regler(g).empty() && a.runde(g).empty() && marken.size() == 2);
  Gegenstelle h;
  {
    cdj::osc::Schreiber s(v::k_hallo);
    s.s("zweite").i(h.port).i(1);
    a.netz.paket(s.daten(), s.groesse(), a.t);
  }
  PRUEF(!regler(h).empty());
  {
    cdj::osc::Schreiber s(v::k_tschuess);
    s.s("zweite");
    a.netz.paket(s.daten(), s.groesse(), a.t);
  }
  PRUEF(a.runde(h).empty() && a.runde(g).empty());
  PRUEF_ENDE();
}
