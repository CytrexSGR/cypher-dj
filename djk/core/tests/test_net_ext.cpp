// External instruments (INTERFACES §4.14, §5.15) in the net thread over real UDP on loopback.
// Cases: 1 /k/ext/clock, /run, /lead and /probe land in the command ring with every field; 2 a wrong form is answered 6 ausserhalb_bereich and leaves the ring empty;
// 3 under the AI stop quelle cypher gets 6 ki_gestoppt first; 4 the events EXT and EXT_PROBE go out as /e/ext ,iiii and /e/ext/probe ,hiii, and a new subscriber
// learns the state of a device port that was reported (and nothing about one that never was).
#include <atomic>
#include <cstring>
#include <string>
#include <thread>

#include "cypherdj/core.h"
#include "cypherdj/net.h"
#include "peer.h"
#include "check.h"

namespace v = cypherdj::osc;

static bool hole(cdj::Befehlsring* rb, cdj::Befehl& b) {
  for (int t = 0; t < 500; ++t) {
    if (rb->hole(b)) return true;
    std::this_thread::sleep_for(std::chrono::milliseconds(1));
  }
  return false;
}

int main() {
  auto* bef = new cdj::Befehlsring();
  auto* ere = new cdj::Ereignisring();
  std::atomic<bool> stop{false};
  cdj::Netz netz(0, true, bef, ere);
  std::thread faden([&] { netz.laufen(stop); });
  Gegenstelle g(netz.port());
  { cdj::osc::Schreiber s(v::k_hallo); s.s("pruefstand").i(g.port).i(1); g.sende(s); }
  PRUEF(g.warte("/k/willkommen", 500));
  cdj::Befehl b{};
  auto abgelehnt = [&](int64_t id, const char* grund) {
    const bool q = g.warte("/q", 500);
    PRUEF(q && g.h(0) == id && g.i(2) == 6 && !std::strcmp(g.s(5), grund));
    PRUEF(!bef->hole(b));
  };
  const int port = cdj::PULT_DEVICE_PORT[1];

  { cdj::osc::Schreiber s(v::k_ext_clock); s.h(1).s("andreas").i(port).i(1); g.sende(s); }
  PRUEF(hole(bef, b) && b.art == cdj::Befehl::EXT_CLOCK && b.id == 1 && b.nr == port && b.an == 1 && !std::strcmp(b.quelle, "andreas"));
  { cdj::osc::Schreiber s(v::k_ext_run); s.h(2).s("leitstand").i(port).i(0); g.sende(s); }
  PRUEF(hole(bef, b) && b.art == cdj::Befehl::EXT_RUN && b.nr == port && b.an == 0);
  { cdj::osc::Schreiber s(v::k_ext_lead); s.h(3).s("andreas").i(port).i(1234); g.sende(s); }
  PRUEF(hole(bef, b) && b.art == cdj::Befehl::EXT_LEAD && b.versatz_f == 1234);
  const int pair = cdj::EIN_PAARE;   // the command carries the input pair in `deck`
  { cdj::osc::Schreiber s(v::k_ext_probe); s.h(4).s("andreas").i(port).i(pair).i(1).i(10).i(36); g.sende(s); }
  PRUEF(hole(bef, b) && b.art == cdj::Befehl::EXT_PROBE && b.nr == port && b.deck == pair && b.form == 1 && b.fassung == 10 && b.politik == 36);

  { cdj::osc::Schreiber s(v::k_ext_clock); s.h(10).s("andreas").i(0).i(1); g.sende(s); }
  abgelehnt(10, "ausserhalb_bereich");
  { cdj::osc::Schreiber s(v::k_ext_run); s.h(11).s("andreas").i(port).i(2); g.sende(s); }
  abgelehnt(11, "ausserhalb_bereich");
  { cdj::osc::Schreiber s(v::k_ext_lead); s.h(12).s("andreas").i(port).i(24001); g.sende(s); }
  abgelehnt(12, "ausserhalb_bereich");
  { cdj::osc::Schreiber s(v::k_ext_probe); s.h(13).s("andreas").i(port).i(cdj::EIN_PAARE + 1).i(0).i(1).i(60); g.sende(s); }
  abgelehnt(13, "ausserhalb_bereich");
  { cdj::osc::Schreiber s(v::k_ext_clock); s.h(14).s("dj").i(port).i(1); g.sende(s); }
  abgelehnt(14, "ausserhalb_bereich");

  {
    cdj::Ereignis k{};
    k.art = cdj::Ereignis::KI;
    k.status = 1;
    std::strcpy(k.grund, "stopp");
    ere->schiebe(k);
    PRUEF(g.warte("/e/ki", 500));
    { cdj::osc::Schreiber s(v::k_ext_run); s.h(20).s("cypher").i(port).i(1); g.sende(s); }
    abgelehnt(20, "ki_gestoppt");
  }

  {
    cdj::Ereignis e{};
    e.art = cdj::Ereignis::EXT;
    e.deck = port;
    e.status = 1;
    e.fassung = 2;
    e.teil = 960;
    ere->schiebe(e);
    PRUEF(g.warte("/e/ext", 500));
    PRUEF(g.i(0) == port && g.i(1) == 1 && g.i(2) == 2 && g.i(3) == 960);
    cdj::Ereignis p{};
    p.art = cdj::Ereignis::EXT_PROBE;
    p.id = 77;
    p.deck = port;
    p.status = 612;
    p.nframes = 256;
    ere->schiebe(p);
    PRUEF(g.warte("/e/ext/probe", 500));
    PRUEF(g.h(0) == 77 && g.i(1) == port && g.i(2) == 612 && g.i(3) == 256);
    Gegenstelle neu(netz.port());
    { cdj::osc::Schreiber s(v::k_hallo); s.s("leitstand").i(neu.port).i(1); neu.sende(s); }
    int n = 0;
    bool richtig = false;
    while (neu.warte("/e/ext", 300)) {
      ++n;
      richtig = neu.i(0) == port && neu.i(1) == 1 && neu.i(2) == 2 && neu.i(3) == 960;
    }
    PRUEF(n == 1 && richtig);
  }

  stop.store(true);
  faden.join();
  PRUEF_ENDE();
}
