// Crate list, browser and load key (rollslip task 19, spec 3.8). Three parts:
//   A) KisteListe::aus_text: three entries (two with a version at the set base 128, one only at 124) give a list of 2; the highest version at the
//      base is taken (not the highest overall), with its stems flag; a broken file (version, camelot, missing field, no JSON, 257 entries) gives
//      nullptr with a field name; an empty list is valid
//      and every entry keeps its position in the file (datei_index), also when an entry before it has no version at the base
//   B) net thread over real UDP: kiste_start reads the file (a missing one is no event), /k/kiste hands a list to the callback (Befehl::KISTE),
//      a broken file is receipt 6 pruefung and enqueues nothing, a foreign source is ausserhalb_bereich; /k/set/neu moves the base the list is read
//      at once the callback accepted it (receipt 2), a refused one (receipt 6) leaves it
//   C) core, no JACK, no net thread (as with a dead leitstand and page server):
//      1) without a list the encoder and the load key do nothing (the encoder still reports index 0)
//      2) a list arrives (receipts 1, 2, 3); encoder CC +1 three times stops at index 1 (reports 1, 1, 1), then -1 reports 0
//      3) deck/2/laden (note 48 on channel 2) loads the selected entry on deck 2: /e/geladen carries its material id, nothing else loads
//      4) an entry that sounds on an open running deck is refused with deck_hoerbar (the normal load path)
//      5) a second list keeps the selection on the same material when it is still in the list, else clamps it; the old list goes back
//         (Ereignis SCHUSS_FREI status 2)
//      6) no allocation in the cycles of the keys
//      7) /e/taste kiste_wahl reports the position in the file: with the 124-only material first the loadable ones sit at file positions 1 and 2
#include <arpa/inet.h>
#include <netinet/in.h>
#include <poll.h>
#include <sys/socket.h>
#include <unistd.h>

#include <atomic>
#include <chrono>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <new>
#include <string>
#include <thread>

#include "cypherdj/box.h"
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

static const char* MID1 = "f0000000000000b1";
static const char* MID2 = "f0000000000000b2";
static const char* MID3 = "f0000000000000b3";

// One entry of kiste.json; versions: "128:1:1" = base, version, stems (comma separated)
static std::string eintrag(const char* mid, const std::string& versionen, const char* camelot = "8A") {
  std::string f;
  size_t von = 0;
  while (von < versionen.size()) {
    size_t bis = versionen.find(',', von);
    if (bis == std::string::npos) bis = versionen.size();
    int bpm = 0, nr = 0, stems = 0;
    std::sscanf(versionen.substr(von, bis - von).c_str(), "%d:%d:%d", &bpm, &nr, &stems);
    if (!f.empty()) f += ",";
    f += "{\"basis_bpm\":" + std::to_string(bpm) + ".0,\"fassung\":" + std::to_string(nr) + ",\"stems\":" + (stems ? "true" : "false") + "}";
    von = bis + 1;
  }
  return std::string("{\"material_id\":\"") + mid + "\",\"titel\":\"t " + mid + "\",\"quelle_bpm\":124.5,\"fassungen\":[" + f +
         "],\"dauer_beats\":64.0,\"lufs\":-9.4,\"camelot\":\"" + camelot + "\",\"tore_ok\":true,\"nur_fuer_andreas\":false}";
}
static std::string datei_text(const std::string& eintraege) {
  return "{\"version\":1,\"geaendert_sample\":1800000,\"eintraege\":[" + eintraege + "]}";
}
static std::string drei() {
  return datei_text(eintrag(MID1, "128:1:0,128:2:1") + "," + eintrag(MID2, "128:1:0,124:3:1") + "," + eintrag(MID3, "124:1:0"));
}
static std::string vorn() {   // MID3 (only at 124) before the two that are loadable at 128
  return datei_text(eintrag(MID3, "124:1:0") + "," + eintrag(MID1, "128:1:0") + "," + eintrag(MID2, "128:1:0"));
}
static void schreibe(const std::string& pfad, const std::string& text) {
  std::ofstream(pfad, std::ios::binary | std::ios::trunc) << text;
}

static void teil_a() {
  char fehler[96] = "";
  cdj::KisteListe* l = cdj::KisteListe::aus_text(drei(), 128.0, fehler, sizeof fehler);
  PRUEF(l && l->anzahl() == 2);
  if (l && l->anzahl() == 2) {
    PRUEF(!std::strcmp(l->eintrag(0).material_id, MID1) && l->eintrag(0).fassung == 2 && l->eintrag(0).mit_stems == 1);   // highest at the base
    PRUEF(!std::strcmp(l->eintrag(1).material_id, MID2) && l->eintrag(1).fassung == 1 && l->eintrag(1).mit_stems == 0);   // not the 124 one
    PRUEF_NAH(l->eintrag(1).basis_bpm, 128.0, 1e-9);
  }
  delete l;
  l = cdj::KisteListe::aus_text(drei(), 124.0);   // another base: MID2 (v3, stems) and MID3
  PRUEF(l && l->anzahl() == 2 && !std::strcmp(l->eintrag(0).material_id, MID2) && l->eintrag(0).fassung == 3 && l->eintrag(0).mit_stems == 1);
  delete l;
  l = cdj::KisteListe::aus_text(drei(), 128.0);   // file positions: MID1 is 0, MID2 is 1 (MID3 is not in the list)
  PRUEF(l && l->anzahl() == 2 && l->eintrag(0).datei_index == 0 && l->eintrag(1).datei_index == 1);
  delete l;
  l = cdj::KisteListe::aus_text(vorn(), 128.0);   // the 124-only material first: the others keep positions 1 and 2
  PRUEF(l && l->anzahl() == 2 && !std::strcmp(l->eintrag(0).material_id, MID1) && l->eintrag(0).datei_index == 1);
  PRUEF(l && l->anzahl() == 2 && !std::strcmp(l->eintrag(1).material_id, MID2) && l->eintrag(1).datei_index == 2);
  delete l;
  l = cdj::KisteListe::aus_text(datei_text(""), 128.0);   // an empty list is a list
  PRUEF(l && l->anzahl() == 0);
  delete l;
  // broken files
  auto kaputt = [&](const std::string& text, const char* feld) {
    char f[96] = "";
    cdj::KisteListe* x = cdj::KisteListe::aus_text(text, 128.0, f, sizeof f);
    PRUEF(x == nullptr);
    PRUEF(std::strstr(f, feld) != nullptr);
    delete x;
  };
  kaputt("not json", "JSON");
  kaputt("{\"version\":2,\"geaendert_sample\":1,\"eintraege\":[]}", "version");
  kaputt("{\"version\":1,\"eintraege\":[]}", "geaendert_sample");
  kaputt(datei_text(eintrag(MID1, "128:1:0", "13A")), "camelot");
  kaputt(datei_text(eintrag("XYZ", "128:1:0")), "material_id");
  kaputt(datei_text(eintrag(MID1, "128:0:0")), "fassung");   // version 0 is below the minimum of 1
  std::string ohne = eintrag(MID1, "128:1:0");
  ohne.erase(ohne.find("\"lufs\""), 12);
  kaputt(datei_text(ohne), "lufs");
  std::string viele;
  for (int i = 0; i < 257; ++i) viele += (i ? "," : "") + eintrag(MID1, "128:1:0");
  kaputt(datei_text(viele), "256");
  std::string genau;
  for (int i = 0; i < 256; ++i) genau += (i ? "," : "") + eintrag(MID1, "128:1:0");
  l = cdj::KisteListe::aus_text(datei_text(genau), 128.0);
  PRUEF(l && l->anzahl() == 256);
  delete l;
}

static bool hole(cdj::Befehlsring* rb, cdj::Befehl& b) {
  for (int t = 0; t < 500; ++t) {
    if (rb->hole(b)) return true;
    std::this_thread::sleep_for(std::chrono::milliseconds(1));
  }
  return false;
}

static void teil_b() {
  Arbeitsbestand ab("test_kern_kiste_netz");
  const std::string datei = ab.pfad + "/kiste.json";
  auto* bef = new cdj::Befehlsring();
  auto* ere = new cdj::Ereignisring();
  std::atomic<bool> stop{false};
  cdj::Netz netz(0, true, bef, ere);
  netz.setze_kiste(datei, 128.0);
  cdj::Befehl b{};
  netz.kiste_start();   // no file yet: no event
  PRUEF(!bef->hole(b));
  schreibe(datei, drei());
  netz.kiste_start();   // the file at start
  PRUEF(hole(bef, b) && b.art == cdj::Befehl::KISTE && b.id == 0 && b.zeiger);
  if (b.zeiger) {
    PRUEF(static_cast<const cdj::KisteListe*>(b.zeiger)->anzahl() == 2);
    delete static_cast<const cdj::KisteListe*>(b.zeiger);
  }
  std::thread faden([&] { netz.laufen(stop); });
  Gegenstelle g(netz.port());
  { cdj::osc::Schreiber s(v::k_hallo); s.s("pruefstand").i(g.port).i(1); g.sende(s); }
  PRUEF(g.warte("/k/willkommen", 500));
  auto kiste = [&](int64_t id, const char* quelle) {
    cdj::osc::Schreiber s(v::k_kiste);
    s.h(id).s(quelle);
    g.sende(s);
  };
  kiste(7, "leitstand");
  PRUEF(hole(bef, b) && b.art == cdj::Befehl::KISTE && b.id == 7 && !std::strcmp(b.quelle, "leitstand") && b.zeiger);
  if (b.zeiger) {
    PRUEF(static_cast<const cdj::KisteListe*>(b.zeiger)->anzahl() == 2);
    delete static_cast<const cdj::KisteListe*>(b.zeiger);
  }
  schreibe(datei, datei_text(eintrag(MID1, "128:1:0", "13A")));   // broken: receipt 6 pruefung, nothing enqueued
  kiste(8, "leitstand");
  PRUEF(g.warte("/q", 500) && g.h(0) == 8 && g.i(2) == 6 && !std::strcmp(g.s(5), "pruefung"));
  PRUEF(!bef->hole(b));
  kiste(9, "dj");
  PRUEF(g.warte("/q", 500) && g.h(0) == 9 && g.i(2) == 6 && !std::strcmp(g.s(5), "ausserhalb_bereich"));
  PRUEF(!bef->hole(b));
  std::remove(datei.c_str());   // a missing file at a request is pruefung too
  kiste(10, "leitstand");
  PRUEF(g.warte("/q", 500) && g.h(0) == 10 && g.i(2) == 6 && !std::strcmp(g.s(5), "pruefung"));
  PRUEF(!bef->hole(b));
  // /k/set/neu: the base changes only with receipt 2 of the callback (here the test plays the callback through the event ring)
  schreibe(datei, drei());   // (after the id 10 check: the receipts below queue up for the counterpart)
  auto set_neu = [&](int64_t id, double bpm) {
    cdj::osc::Schreiber s(v::k_set_neu);
    s.h(id).s("leitstand").d(bpm);
    g.sende(s);
  };
  auto quittiere = [&](int64_t id, int status) {
    cdj::Ereignis x{};
    x.art = cdj::Ereignis::QUITTUNG;
    x.id = id;
    std::strcpy(x.quelle, "leitstand");
    x.status = status;
    PRUEF(ere->schiebe(x));
  };
  set_neu(20, 124.0);
  PRUEF(hole(bef, b) && b.art == cdj::Befehl::SET_NEU && b.id == 20);
  quittiere(20, 1);   // received: not yet
  std::this_thread::sleep_for(std::chrono::milliseconds(100));
  PRUEF(!bef->hole(b));
  quittiere(20, 2);   // applied: the crate is read again at 124 (MID2 version 3 with stems, and MID3)
  PRUEF(hole(bef, b) && b.art == cdj::Befehl::KISTE && b.id == 0 && !std::strcmp(b.quelle, "kern") && b.zeiger);
  if (b.zeiger) {
    const auto* l = static_cast<const cdj::KisteListe*>(b.zeiger);
    PRUEF(l->anzahl() == 2 && !std::strcmp(l->eintrag(0).material_id, MID2) && l->eintrag(0).fassung == 3 && l->eintrag(0).datei_index == 1);
    PRUEF(l->anzahl() == 2 && !std::strcmp(l->eintrag(1).material_id, MID3) && l->eintrag(1).datei_index == 2);
    delete l;
  }
  set_neu(21, 150.0);   // refused by the callback (a deck runs): the base stays at 124
  PRUEF(hole(bef, b) && b.art == cdj::Befehl::SET_NEU && b.id == 21);
  quittiere(21, 6);
  std::this_thread::sleep_for(std::chrono::milliseconds(100));
  PRUEF(!bef->hole(b));
  kiste(22, "leitstand");   // a request after the refusal still reads at 124
  PRUEF(hole(bef, b) && b.art == cdj::Befehl::KISTE && b.id == 22 && b.zeiger);
  if (b.zeiger) {
    PRUEF(static_cast<const cdj::KisteListe*>(b.zeiger)->anzahl() == 2 && static_cast<const cdj::KisteListe*>(b.zeiger)->eintrag(0).fassung == 3);
    delete static_cast<const cdj::KisteListe*>(b.zeiger);
  }
  stop = true;
  faden.join();
  delete bef;
  delete ere;
}

constexpr int KANAL16 = 0xBF;   // controller CC on channel 16 (soft controller mapping: CC 12 = taste/kiste_wahl, relative two's complement)

struct KLauf : Lauf {
  explicit KLauf(const std::string& ab) : Lauf(ab) {}
  void bis(int64_t s) { zyklen(s); }
  void rasten(int64_t s, int wert) { midi_bei(s, KANAL16, 12, static_cast<uint8_t>(wert)); }
  void taste_laden(int64_t s, int kanal, int nr = 48) {   // note 48: deck/<kanal>/laden
    midi_bei(s, static_cast<uint8_t>(0x90 | (kanal - 1)), static_cast<uint8_t>(nr), 127);
    midi_bei(s + N, static_cast<uint8_t>(0x80 | (kanal - 1)), static_cast<uint8_t>(nr), 0);
  }
  int64_t liste(const cdj::KisteListe* l) {
    cdj::Befehl b = neu(cdj::Befehl::KISTE);
    b.zeiger = l;
    return sende(b);
  }
  std::vector<int> wahl_status(size_t von) const {
    std::vector<int> r;
    for (size_t i = von; i < ev.size(); ++i)
      if (ev[i].art == cdj::Ereignis::TASTE && !std::strcmp(ev[i].pfad, "kiste_wahl")) r.push_back(ev[i].status);
    return r;
  }
  int geladen(const char* mid, int deck, size_t von) const {
    int n = 0;
    for (size_t i = von; i < ev.size(); ++i)
      if (ev[i].art == cdj::Ereignis::GELADEN && ev[i].deck == deck && !std::strcmp(ev[i].material_id, mid)) ++n;
    return n;
  }
  int alle_geladen(size_t von) const {
    int n = 0;
    for (size_t i = von; i < ev.size(); ++i)
      if (ev[i].art == cdj::Ereignis::GELADEN) ++n;
    return n;
  }
  const Q* abgelehnt(const char* grund, size_t von = 0) const {   // a receipt 6 with a negative id (a key load) and this reason
    for (size_t i = von; i < q.size(); ++i)
      if (q[i].id < 0 && q[i].status == 6 && q[i].grund == grund) return &q[i];
    return nullptr;
  }
  int frei_status2(size_t von) const {
    int n = 0;
    for (size_t i = von; i < ev.size(); ++i)
      if (ev[i].art == cdj::Ereignis::SCHUSS_FREI && ev[i].status == 2) ++n;
    return n;
  }
};

static void teil_c() {
  Arbeitsbestand ab("test_kern_kiste");
  traeger(ab.pfad, MID1);
  traeger(ab.pfad, MID2);
  KLauf x(ab.pfad);
  x.zyklen(10 * N);

  // 1) no list: the keys do nothing
  size_t e0 = x.ev.size();
  x.rasten(x.kern->sample() + 2 * N, 1);
  x.taste_laden(x.kern->sample() + 4 * N, 2);
  x.bis(x.kern->sample() + 40 * N);
  PRUEF(x.wahl_status(e0) == std::vector<int>{0});
  PRUEF(x.alle_geladen(e0) == 0 && !x.abgelehnt("deck_hoerbar") && !x.kern->deck(2).geladen());

  // 2) a list arrives: 2 entries (MID1, MID2); +1 three times stops at index 1
  cdj::KisteListe* l1 = cdj::KisteListe::aus_text(drei(), 128.0);
  PRUEF(l1 && l1->anzahl() == 2);
  const int64_t id1 = x.liste(l1);
  x.bis(x.kern->sample() + 4 * N);
  PRUEF(x.quittung(id1, 1) && x.quittung(id1, 2) && x.quittung(id1, 3));
  e0 = x.ev.size();
  const int64_t s = x.kern->sample();
  x.rasten(s + 2 * N, 1);
  x.rasten(s + 4 * N, 1);
  x.rasten(s + 6 * N, 1);
  x.bis(s + 12 * N);
  PRUEF(x.wahl_status(e0) == (std::vector<int>{1, 1, 1}));
  e0 = x.ev.size();
  x.rasten(x.kern->sample() + 2 * N, 127);   // -1
  x.bis(x.kern->sample() + 8 * N);
  PRUEF(x.wahl_status(e0) == std::vector<int>{0});
  e0 = x.ev.size();
  x.rasten(x.kern->sample() + 2 * N, 1);   // back to index 1
  x.bis(x.kern->sample() + 8 * N);
  PRUEF(x.wahl_status(e0) == std::vector<int>{1});

  // 3) deck/2/laden loads entry 1 (MID2) on deck 2, no leitstand and no page server involved
  e0 = x.ev.size();
  x.taste_laden(x.kern->sample() + 2 * N, 2);
  x.bis(x.kern->sample() + 60 * N);
  PRUEF(x.geladen(MID2, 2, e0) == 1 && x.alle_geladen(e0) == 1);
  PRUEF(x.kern->deck(2).geladen() && !std::strcmp(x.kern->deck(2).material()->material_id, MID2));

  // 4) an open running deck 1 refuses a load of the selected entry (deck_hoerbar), the normal load path
  x.laden(1, MID1);
  x.bis(x.kern->sample() + 40 * N);
  x.teil("deck/1/fader", 0.0f, 4.0, 0.0);
  x.start(1, 6.0, 0.0);
  x.bis(10 * SPB);   // beat 10: deck 1 runs, its fader is open
  PRUEF(x.kern->deck_hoerbar(1));
  e0 = x.ev.size();
  const size_t q0 = x.q.size();
  x.taste_laden(x.kern->sample() + 2 * N, 1);
  x.bis(x.kern->sample() + 40 * N);
  PRUEF(x.abgelehnt("deck_hoerbar", q0) && x.alle_geladen(e0) == 0);
  PRUEF(x.kern->deck(1).geladen() && !std::strcmp(x.kern->deck(1).material()->material_id, MID1));

  // 5) a second list: the selection (MID2, index 1) stays on MID2 when the new list puts it first; the old list goes back
  cdj::KisteListe* l2 = cdj::KisteListe::aus_text(datei_text(eintrag(MID2, "128:1:0") + "," + eintrag(MID1, "128:1:0")), 128.0);
  PRUEF(l2 && l2->anzahl() == 2);
  e0 = x.ev.size();
  x.liste(l2);
  x.bis(x.kern->sample() + 4 * N);
  PRUEF(x.frei_status2(e0) == 1);
  for (size_t i = e0; i < x.ev.size(); ++i)
    if (x.ev[i].art == cdj::Ereignis::SCHUSS_FREI && x.ev[i].status == 2) {
      PRUEF(x.ev[i].zeiger == l1);
      delete static_cast<const cdj::KisteListe*>(x.ev[i].zeiger);   // the net thread's job
    }
  e0 = x.ev.size();
  x.taste_laden(x.kern->sample() + 2 * N, 2);   // the selection stayed on MID2 (now first): deck 2 gets MID2 again, not MID1
  x.bis(x.kern->sample() + 60 * N);
  PRUEF(x.geladen(MID2, 2, e0) == 1 && x.alle_geladen(e0) == 1);
  // an empty list clamps the index to 0 and the key does nothing
  cdj::KisteListe* l3 = cdj::KisteListe::aus_text(datei_text(""), 128.0);
  x.liste(l3);
  x.bis(x.kern->sample() + 4 * N);
  e0 = x.ev.size();
  x.rasten(x.kern->sample() + 2 * N, 1);
  x.bis(x.kern->sample() + 8 * N);
  PRUEF(x.wahl_status(e0) == std::vector<int>{0});
  for (size_t i = 0; i < x.ev.size(); ++i)
    if (x.ev[i].art == cdj::Ereignis::SCHUSS_FREI && x.ev[i].status == 2 && x.ev[i].zeiger == l2) delete static_cast<const cdj::KisteListe*>(l2);

  // 6) no allocation in the cycles of the keys (list swap, encoder, load key of a deck that refuses)
  cdj::KisteListe* l4 = cdj::KisteListe::aus_text(drei(), 128.0);
  x.bewachen = true;
  g_allokationen = 0;
  x.liste(l4);
  const int64_t t = x.kern->sample();
  x.rasten(t + 4 * N, 1);
  x.rasten(t + 6 * N, 127);
  x.taste_laden(t + 8 * N, 1);
  x.bis(t + 20 * N);
  x.bewachen = false;
  PRUEF(g_allokationen == 0);
  if (g_allokationen != 0) std::fprintf(stderr, "allocations in the callback: %ld\n", g_allokationen);
}

// 7) the encoder reports file positions: the 124-only material sits first in the file, the loadable ones at 1 and 2
static void teil_c7() {
  Arbeitsbestand ab("test_kern_kiste7");
  traeger(ab.pfad, MID1);
  traeger(ab.pfad, MID2);
  KLauf x(ab.pfad);
  x.zyklen(10 * N);
  cdj::KisteListe* l = cdj::KisteListe::aus_text(vorn(), 128.0);
  PRUEF(l && l->anzahl() == 2);
  x.liste(l);
  x.bis(x.kern->sample() + 4 * N);
  size_t e0 = x.ev.size();
  const int64_t s = x.kern->sample();
  x.rasten(s + 2 * N, 1);
  x.rasten(s + 4 * N, 1);
  x.rasten(s + 6 * N, 127);
  x.bis(s + 12 * N);
  PRUEF(x.wahl_status(e0) == (std::vector<int>{2, 2, 1}));   // list index 1, 1, 0 are file positions 2, 2, 1
  e0 = x.ev.size();
  x.taste_laden(x.kern->sample() + 2 * N, 2);   // the selection is list entry 0 (MID1, file position 1)
  x.bis(x.kern->sample() + 60 * N);
  PRUEF(x.geladen(MID1, 2, e0) == 1 && x.alle_geladen(e0) == 1);
}

int main() {
  teil_a();
  teil_b();
  teil_c();
  teil_c7();
  PRUEF_ENDE();
}
