// Suggestion channel and the hear-Cypher key (rollslip task 7, spec 3.4). Two parts:
//   A) net thread over real UDP: /k/vorschlag_kanal with a channel that has a PFL row lands in the command ring (pfad = channel, nr = row index
//      of "<channel>/pfl"), "" lands with nr -1; deck/9 (no row), a regulator that is no channel, a foreign source and an over-long name are
//      answered with receipt 6 (unbekannter_regler / ausserhalb_bereich) and leave the ring empty
//   B) core, no JACK (core35.h):
//      1) channel deck/1: receipts 1, 2, 3; /test/hand taste/cypher_hoeren toggles deck/1/pfl 0 -> 1 -> 0, each time as Andreas' hand (/e/regler
//         with holder mensch), and every press still reports /e/taste cypher_hoeren
//      2) the controller key (note 4 on channel 16 of the soft controller mapping) does the same, its release does nothing
//      3) another channel (pad/2) moves the target: the key toggles pad/2/pfl and leaves deck/1/pfl alone
//      4) the backstop: a command whose row index is out of the table is refused with receipt 6 and leaves the earlier channel in place
//      5) channel "" (none): the key changes no regulator but still reports /e/taste
//      6) no allocation in the cycles of the key
#include <arpa/inet.h>
#include <netinet/in.h>
#include <poll.h>
#include <sys/socket.h>
#include <unistd.h>

#include <atomic>
#include <chrono>
#include <cstring>
#include <new>
#include <string>
#include <thread>

#include "cypherdj/net.h"
#include "peer.h"
#include "core35.h"

bool g_waechter = false;
static long g_allokationen = 0;
void* operator new(std::size_t n) {
  if (g_waechter) ++g_allokationen;
  void* p = std::malloc(n ? n : 1);
  if (!p) throw std::bad_alloc();
  return p;
}
void operator delete(void* p) noexcept { std::free(p); }
void operator delete(void* p, std::size_t) noexcept { std::free(p); }

namespace v = cypherdj::osc;
using namespace k35;

static bool hole(cdj::Befehlsring* rb, cdj::Befehl& b) {
  for (int t = 0; t < 500; ++t) {
    if (rb->hole(b)) return true;
    std::this_thread::sleep_for(std::chrono::milliseconds(1));
  }
  return false;
}

static void teil_a() {
  auto* bef = new cdj::Befehlsring();
  auto* ere = new cdj::Ereignisring();
  std::atomic<bool> stop{false};
  cdj::Netz netz(0, true, bef, ere);
  std::thread faden([&] { netz.laufen(stop); });
  Gegenstelle g(netz.port());
  { cdj::osc::Schreiber s(v::k_hallo); s.s("pruefstand").i(g.port).i(1); g.sende(s); }
  PRUEF(g.warte("/k/willkommen", 500));
  cdj::Befehl b{};
  auto kanal = [&](int64_t id, const char* quelle, const char* k) {
    cdj::osc::Schreiber s(v::k_vorschlag_kanal);
    s.h(id).s(quelle).s(k);
    g.sende(s);
  };
  auto abgelehnt = [&](int64_t id, const char* grund) {
    PRUEF(g.warte("/q", 500) && g.h(0) == id && g.i(2) == 6 && !std::strcmp(g.s(5), grund));
    PRUEF(!bef->hole(b));
  };
  // 1) a channel with a PFL row: pfad and the row index reach the callback
  kanal(1, "leitstand", "deck/1");
  PRUEF(hole(bef, b) && b.art == cdj::Befehl::VORSCHLAG_KANAL && b.id == 1 && !std::strcmp(b.pfad, "deck/1") && b.nr >= 0);
  // 2) "" = none
  kanal(2, "leitstand", "");
  PRUEF(hole(bef, b) && b.art == cdj::Befehl::VORSCHLAG_KANAL && b.id == 2 && b.pfad[0] == '\0' && b.nr == -1);
  // 3) refusals (negative controls): no PFL row, a regulator that is not a channel, a foreign source, a name longer than the field
  kanal(3, "leitstand", "deck/9");
  abgelehnt(3, "unbekannter_regler");
  kanal(4, "leitstand", "deck/1/fader");
  abgelehnt(4, "unbekannter_regler");
  kanal(5, "dj", "deck/1");
  abgelehnt(5, "ausserhalb_bereich");
  kanal(6, "leitstand", "deck/1/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
  abgelehnt(6, "unbekannter_regler");
  // another PFL row (a bus) is a channel with a row too; the index points at that row
  kanal(7, "leitstand", "pad/2");
  PRUEF(hole(bef, b) && b.art == cdj::Befehl::VORSCHLAG_KANAL && !std::strcmp(b.pfad, "pad/2") && b.nr >= 0);
  stop = true;
  faden.join();
  delete bef;
  delete ere;
}

static int zaehle_regler(const Lauf& x, const char* pfad, int von_ev, const char* halter) {
  int n = 0;
  for (size_t i = von_ev; i < x.ev.size(); ++i)
    if (x.ev[i].art == cdj::Ereignis::REGLER && !std::strcmp(x.ev[i].pfad, pfad) && !std::strcmp(x.ev[i].text, halter)) ++n;
  return n;
}
static int zaehle_taste(const Lauf& x, int von_ev) {
  int n = 0;
  for (size_t i = von_ev; i < x.ev.size(); ++i)
    if (x.ev[i].art == cdj::Ereignis::TASTE && !std::strcmp(x.ev[i].pfad, "cypher_hoeren") && x.ev[i].status == 1) ++n;
  return n;
}

int main() {
  teil_a();

  Arbeitsbestand ab("test_kern_vorschlag_kanal");
  Lauf x(ab.pfad);
  const auto& tab = x.kern->stellwerk().tabelle();
  const int r_deck1 = tab.suche("deck/1/pfl"), r_pad2 = tab.suche("pad/2/pfl");
  PRUEF(r_deck1 >= 0 && r_pad2 >= 0);
  auto setze = [&](const char* kanal, int row) {
    cdj::Befehl b = x.neu(cdj::Befehl::VORSCHLAG_KANAL, "leitstand");
    std::snprintf(b.pfad, sizeof b.pfad, "%s", kanal);
    b.nr = row;
    return x.sende(b);
  };
  x.zyklen(8 * N);

  // 1) channel deck/1: receipts 1, 2, 3 and the toggle as Andreas' hand
  const int64_t id1 = setze("deck/1", r_deck1);
  x.zyklen(x.kern->sample() + 4 * N);
  PRUEF(x.quittung(id1, 1) && x.quittung(id1, 2) && x.quittung(id1, 3));
  PRUEF_NAH(x.wert("deck/1/pfl"), 0.0, 1e-9);
  size_t e0 = x.ev.size();
  x.test_hand("taste/cypher_hoeren", 1.0f, x.kern->sample() + 2 * N);
  x.zyklen(x.kern->sample() + 8 * N);
  PRUEF_NAH(x.wert("deck/1/pfl"), 1.0, 1e-9);
  PRUEF(zaehle_regler(x, "deck/1/pfl", e0, "mensch") >= 1);
  PRUEF(zaehle_taste(x, e0) == 1);
  e0 = x.ev.size();
  x.test_hand("taste/cypher_hoeren", 1.0f, x.kern->sample() + 2 * N);
  x.zyklen(x.kern->sample() + 8 * N);
  PRUEF_NAH(x.wert("deck/1/pfl"), 0.0, 1e-9);
  PRUEF(zaehle_regler(x, "deck/1/pfl", e0, "mensch") >= 1);
  PRUEF(zaehle_taste(x, e0) == 1);
  // a release of the test key (value below 0.5) is no press
  e0 = x.ev.size();
  x.test_hand("taste/cypher_hoeren", 0.0f, x.kern->sample() + 2 * N);
  x.zyklen(x.kern->sample() + 8 * N);
  PRUEF_NAH(x.wert("deck/1/pfl"), 0.0, 1e-9);
  PRUEF(zaehle_taste(x, e0) == 0);

  // 2) the controller key: note on toggles, note off does nothing
  e0 = x.ev.size();
  x.midi_bei(x.kern->sample() + 2 * N, 0x9F, 4, 127);
  x.zyklen(x.kern->sample() + 8 * N);
  PRUEF_NAH(x.wert("deck/1/pfl"), 1.0, 1e-9);
  PRUEF(zaehle_taste(x, e0) == 1);
  x.midi_bei(x.kern->sample() + 2 * N, 0x8F, 4, 0);
  x.zyklen(x.kern->sample() + 8 * N);
  PRUEF_NAH(x.wert("deck/1/pfl"), 1.0, 1e-9);

  // 3) another channel moves the target (deck/1/pfl is still on from step 2 and must stay on)
  const int64_t id2 = setze("pad/2", r_pad2);
  x.zyklen(x.kern->sample() + 4 * N);
  PRUEF(x.quittung(id2, 1) && x.quittung(id2, 3));
  x.test_hand("taste/cypher_hoeren", 1.0f, x.kern->sample() + 2 * N);
  x.zyklen(x.kern->sample() + 8 * N);
  PRUEF_NAH(x.wert("pad/2/pfl"), 1.0, 1e-9);
  PRUEF_NAH(x.wert("deck/1/pfl"), 1.0, 1e-9);
  x.test_hand("taste/cypher_hoeren", 1.0f, x.kern->sample() + 2 * N);
  x.zyklen(x.kern->sample() + 8 * N);
  PRUEF_NAH(x.wert("pad/2/pfl"), 0.0, 1e-9);

  // 4) the backstop: an index outside the table is refused, pad/2 stays the channel
  const int64_t id3 = setze("deck/9", 100000);
  x.zyklen(x.kern->sample() + 4 * N);
  const Q* q3 = x.quittung(id3, 6);
  PRUEF(q3 && q3->grund == "unbekannter_regler" && !x.quittung(id3, 3));
  x.test_hand("taste/cypher_hoeren", 1.0f, x.kern->sample() + 2 * N);
  x.zyklen(x.kern->sample() + 8 * N);
  PRUEF_NAH(x.wert("pad/2/pfl"), 1.0, 1e-9);

  // 5) channel "" (none): the key changes no regulator, but it still reports /e/taste
  const int64_t id4 = setze("", -1);
  x.zyklen(x.kern->sample() + 4 * N);
  PRUEF(x.quittung(id4, 1) && x.quittung(id4, 2) && x.quittung(id4, 3));
  e0 = x.ev.size();
  x.test_hand("taste/cypher_hoeren", 1.0f, x.kern->sample() + 2 * N);
  x.midi_bei(x.kern->sample() + 3 * N, 0x9F, 4, 127);
  x.zyklen(x.kern->sample() + 8 * N);
  PRUEF_NAH(x.wert("pad/2/pfl"), 1.0, 1e-9);
  PRUEF_NAH(x.wert("deck/1/pfl"), 1.0, 1e-9);
  PRUEF(zaehle_taste(x, e0) == 2);

  // 6) no allocation while the key and the command run
  setze("deck/1", r_deck1);
  x.bewachen = true;
  g_allokationen = 0;
  x.test_hand("taste/cypher_hoeren", 1.0f, x.kern->sample() + 2 * N);
  x.midi_bei(x.kern->sample() + 3 * N, 0x9F, 4, 127);
  x.zyklen(x.kern->sample() + 8 * N);
  x.bewachen = false;
  PRUEF(g_allokationen == 0);
  PRUEF_ENDE();
}
