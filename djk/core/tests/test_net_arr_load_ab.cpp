// Studio jam (/k/arr/laden_ab, plan studio-jam-stage1 task A3): the net thread and the loader carry ab_beat to the kern.
//  1 laden_ab_kommt_an     a packet with a valid file: loader job (an = 1, ab_beat), then Befehl ARR_LADEN with an == 1 and the sent ab_beat; end to end
//                          (net, loader, kern threads): receipt 1, then receipt 3 at the beat, and playback 2 plays afterwards
//  2 ab_beat_ungueltig     -1 and NaN: 6 ausserhalb_bereich, no loader job; a negative nr is refused the same way
//  3 ki_vorher             cypher during Stop Cypher: 6 ki_gestoppt (also with an invalid ab_beat: the AI stop comes before the range check)
//  4 laden_unveraendert    a plain /k/arr/laden still arrives with an == 0 and ab_beat == 0
// Mutation: none of its own; test_kern_arr_laden_ab carries the swap itself.
#include <cmath>
#include <cstdio>
#include <cstring>
#include <memory>

#include "arr_file.h"
#include "cypherdj/arr_loader.h"
#include "cypherdj/net.h"
#include "freeze_threads.h"
#include "peer.h"
#include "check.h"

namespace v = cypherdj::osc;

namespace {

void wiedergaben(arrdatei::Ordner& o, const std::string& sha) {
  for (int nr = 1; nr <= 2; ++nr)
    o.wiedergabe(nr, "{\"nr\":" + std::to_string(nr) + ",\"art\":\"audio\",\"clips\":[" + o.clip("c1", 0.0, 100.0, sha, 48000) + "]}");
}

// parts 1 to 4 without a kern: the net thread, the loader and the command ring
int ohne_kern() {
  arrdatei::Ordner o("test_netz_arr_laden_ab");
  wiedergaben(o, o.audio('a', 48000));
  auto bef = std::make_unique<cdj::Befehlsring>();
  auto ere = std::make_unique<cdj::Ereignisring>();
  auto ringe = std::make_unique<cdj::ArrLaderRinge>();
  cdj::SpeicherKonto konto(100LL << 20);
  cdj::ArrLader lader(o.pfad, &konto, 50LL << 20, false);
  cdj::Befehl b;
  cdj::Netz netz(0, false, bef.get(), ere.get());
  netz.verbinde_arr(ringe.get());
  Gegenstelle g;
  {
    cdj::osc::Schreiber s(v::k_hallo);
    s.s("x").i(g.port).i(1);
    netz.paket(s.daten(), s.groesse());
    PRUEF(g.warte("/k/willkommen", 200));
  }
  auto laden_ab = [&](int64_t id, const char* quelle, int32_t nr, double ab_beat) {
    cdj::osc::Schreiber s(v::k_arr_laden_ab);
    s.h(id).s(quelle).i(nr).d(ab_beat);
    netz.paket(s.daten(), s.groesse());
  };
  // 1: the job carries ab_beat and an; the loaded snapshot goes to the kern as ARR_LADEN with an = 1
  laden_ab(71, "andreas", 2, 12.5);
  cdj::ArrAuftrag au;
  PRUEF(ringe->auftraege.hole(au) && au.id == 71 && au.nr == 2 && au.ab == 1 && au.ab_beat == 12.5);
  PRUEF(ringe->auftraege.schiebe(au));
  PRUEF(!bef->hole(b));   // the net thread does not load
  PRUEF(lader.einmal(*ringe));
  netz.ereignisse_senden();
  PRUEF(bef->hole(b) && b.art == cdj::Befehl::ARR_LADEN && b.id == 71 && b.arr_nr == 2 && b.an == 1 && b.ab_beat == 12.5 && b.zeiger);
  PRUEF(!std::strcmp(b.quelle, "andreas"));
  {
    cdj::Ereignis alt{};
    alt.art = cdj::Ereignis::ARR_ALT;
    alt.zeiger = b.zeiger;
    PRUEF(ere->schiebe(alt));
    netz.ereignisse_senden();
    lader.einmal(*ringe);
    PRUEF(konto.gesperrt() == 0 && lader.cache().eintraege() == 0);
  }
  // 2: ab_beat -1, NaN and infinity, nr -1: ausserhalb_bereich, no job
  laden_ab(72, "andreas", 1, -1.0);
  PRUEF(g.warte("/q", 200) && g.m.werte[0].h == 72 && g.m.werte[2].i == 6 && !std::strcmp(g.s(5), "ausserhalb_bereich"));
  laden_ab(73, "andreas", 1, std::nan(""));
  PRUEF(g.warte("/q", 200) && g.m.werte[0].h == 73 && g.m.werte[2].i == 6 && !std::strcmp(g.s(5), "ausserhalb_bereich"));
  laden_ab(74, "andreas", 1, HUGE_VAL);
  PRUEF(g.warte("/q", 200) && g.m.werte[0].h == 74 && g.m.werte[2].i == 6 && !std::strcmp(g.s(5), "ausserhalb_bereich"));
  laden_ab(75, "andreas", -1, 4.0);
  PRUEF(g.warte("/q", 200) && g.m.werte[0].h == 75 && g.m.werte[2].i == 6 && !std::strcmp(g.s(5), "ausserhalb_bereich"));
  PRUEF(!ringe->auftraege.hole(au) && !bef->hole(b));
  // 3: Stop Cypher: cypher is refused with ki_gestoppt before the range check; andreas is not
  {
    cdj::Ereignis ki{};
    ki.art = cdj::Ereignis::KI;
    ki.status = 1;
    PRUEF(ere->schiebe(ki));
    netz.ereignisse_senden();
    laden_ab(76, "cypher", 1, 4.0);
    PRUEF(g.warte("/q", 200) && g.m.werte[0].h == 76 && g.m.werte[2].i == 6 && !std::strcmp(g.s(5), "ki_gestoppt"));
    laden_ab(77, "cypher", 1, -1.0);
    PRUEF(g.warte("/q", 200) && g.m.werte[0].h == 77 && g.m.werte[2].i == 6 && !std::strcmp(g.s(5), "ki_gestoppt"));
    PRUEF(!ringe->auftraege.hole(au));
    laden_ab(78, "andreas", 1, 4.0);
    PRUEF(ringe->auftraege.hole(au) && au.id == 78 && au.ab == 1 && au.ab_beat == 4.0);
    cdj::Ereignis frei{};
    frei.art = cdj::Ereignis::KI;
    frei.status = 0;
    PRUEF(ere->schiebe(frei));
    netz.ereignisse_senden();
  }
  // 4: a plain /k/arr/laden stays an = 0, ab_beat = 0
  {
    cdj::osc::Schreiber s(v::k_arr_laden);
    s.h(79).s("andreas").i(1);
    netz.paket(s.daten(), s.groesse());
    PRUEF(ringe->auftraege.hole(au) && au.id == 79 && au.ab == 0 && au.ab_beat == 0.0);
    PRUEF(ringe->auftraege.schiebe(au));
    PRUEF(lader.einmal(*ringe));
    netz.ereignisse_senden();
    PRUEF(bef->hole(b) && b.art == cdj::Befehl::ARR_LADEN && b.id == 79 && b.an == 0 && b.ab_beat == 0.0 && b.zeiger);
    cdj::Ereignis alt{};
    alt.art = cdj::Ereignis::ARR_ALT;
    alt.zeiger = b.zeiger;
    PRUEF(ere->schiebe(alt));
    netz.ereignisse_senden();
    lader.einmal(*ringe);
  }
  return 0;
}

// part 1 end to end: net, loader and kern threads; the transport runs on playback 1, playback 2 is pending for beat 2 (128 BPM: 0.94 s)
int mit_kern() {
  ff::Aufbau x("test_netz_arr_laden_ab_kern", "/dev/shm", 128.0);
  wiedergaben(x.ordner, x.ordner.audio('a', 48000));
  x.starten([](cdj::Kern&) {});
  x.hallo();
  PRUEF(x.warte("/k/willkommen", 1000, [](const cdj::osc::Nachricht&) { return true; }) >= 0);
  const int64_t l1 = x.laden(1);
  PRUEF(x.warte_q(l1, 3, 5000) >= 0);
  {
    cdj::osc::Schreiber s(ff::v::k_arr_start);
    s.h(++x.id).s("andreas").d(0.0).i(0);
    x.g->sende(s);
  }
  const int64_t id = ++x.id;
  {
    cdj::osc::Schreiber s(ff::v::k_arr_laden_ab);
    s.h(id).s("andreas").i(2).d(2.0);
    x.g->sende(s);
  }
  const long q1 = x.warte_q(id, 1, 5000);
  PRUEF(q1 >= 0);
  const long q3 = x.warte_q(id, 3, 5000);
  PRUEF(q3 >= 0);
  cdj::osc::Nachricht m;
  PRUEF(q3 >= 0 && cdj::osc::lesen(x.pakete[static_cast<size_t>(q3)].roh.data(), x.pakete[static_cast<size_t>(q3)].roh.size(), m));
  PRUEF_NAH(m.werte[4].d, 2.0, 0.05);   // the beat of the swap
  PRUEF(q1 < q3);
  x.anhalten();
  PRUEF(x.kern->arrangement().snapshot() && x.kern->arrangement().snapshot()->nr == 2);
  return 0;
}

}  // namespace

int main() {
  ohne_kern();
  mit_kern();
  if (pruef_fehler) return 1;
  std::puts("test_netz_arr_laden_ab ok");
  return 0;
}
