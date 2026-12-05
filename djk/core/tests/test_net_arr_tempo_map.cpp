// Tempo map task 3 (D7): /k/arr/tempo_karte ,hsi in the net thread (INTERFACES 4.11) and /zustand/arr/tempo_karte ,i (5.13).
//   (a) good commands become Befehl TEMPO_KARTE: id, quelle, an 0 or 1
//   (b) an outside 0 and 1 is refused as /q 6 ausserhalb_bereich with nothing in the ring; an unknown source the same
//   (c) the kern event TEMPO_KARTE_ZUSTAND leaves as /zustand/arr/tempo_karte with the state
#include <cstdio>
#include <cstring>
#include <memory>

#include "cypherdj/net.h"
#include "peer.h"
#include "check.h"

namespace v = cypherdj::osc;

int main() {
  auto bef = std::make_unique<cdj::Befehlsring>();
  auto ere = std::make_unique<cdj::Ereignisring>();
  cdj::Befehl b;
  {
    cdj::Netz netz(0, false, bef.get(), ere.get());
    Gegenstelle g;
    {
      cdj::osc::Schreiber s(v::k_hallo);
      s.s("x").i(g.port).i(1);
      netz.paket(s.daten(), s.groesse());
      PRUEF(g.warte("/k/willkommen", 200));
    }
    auto sende = [&](int64_t id, const char* quelle, int32_t an) {
      cdj::osc::Schreiber s(v::k_arr_tempo_karte);
      s.h(id).s(quelle).i(an);
      netz.paket(s.daten(), s.groesse());
    };
    auto abgelehnt = [&](int64_t id, const char* grund) {
      return g.warte("/q", 200) && g.m.werte[0].h == id && g.m.werte[2].i == 6 && !std::strcmp(g.s(5), grund) && !bef->hole(b);
    };
    // (a) good commands
    sende(801, "andreas", 1);
    PRUEF(bef->hole(b) && b.art == cdj::Befehl::TEMPO_KARTE && b.id == 801 && b.an == 1 && !std::strcmp(b.quelle, "andreas"));
    sende(802, "leitstand", 0);
    PRUEF(bef->hole(b) && b.art == cdj::Befehl::TEMPO_KARTE && b.id == 802 && b.an == 0 && !std::strcmp(b.quelle, "leitstand"));
    // (b) refusals
    sende(811, "andreas", 2);
    PRUEF(abgelehnt(811, "ausserhalb_bereich"));
    sende(812, "andreas", -1);
    PRUEF(abgelehnt(812, "ausserhalb_bereich"));
    sende(813, "gibtsnicht", 1);
    PRUEF(abgelehnt(813, "ausserhalb_bereich"));
    // (c) the event
    for (int z = 0; z <= 3; ++z) {
      cdj::Ereignis e{};
      e.art = cdj::Ereignis::TEMPO_KARTE_ZUSTAND;
      e.tempo_karte_zustand = z;
      PRUEF(ere->schiebe(e));
      netz.ereignisse_senden();
      PRUEF(g.warte("/zustand/arr/tempo_karte", 300) && !std::strcmp(g.m.typen, "i") && g.m.werte[0].i == z);
    }
  }
  PRUEF_ENDE();
}
