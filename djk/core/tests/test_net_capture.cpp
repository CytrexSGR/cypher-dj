// Plan MVP 2 Scheibe 2 (INTERFACES 4.9, 5.11, ADR 025), container core K1: /k/loop/rec in the net thread. A good call queues
// MITSCHNITT with a buffer that reaches down to 60 BPM, bad forms are refused with /q status 6; /e/mitschnitt comes back from the
// callback (finished: the file is written, refused: no file). The loop boxes and their commands are gone (K1); this is what is left
// of test_netz_loop.
#include <filesystem>
#include <fstream>
#include <string>
#include <vector>

#include "cypherdj/loop.h"
#include "cypherdj/capture.h"
#include "cypherdj/net.h"
#include "peer.h"
#include "check.h"

namespace v = cypherdj::osc;
namespace fs = std::filesystem;

static void rec(cdj::Netz& n, int64_t id, const char* quelle, int beats, const char* name, const char* abgriff = "strom1") {
  cdj::osc::Schreiber s(v::k_loop_rec);
  s.h(id).s(quelle).i(beats).s(name).s(abgriff);
  n.paket(s.daten(), s.groesse());
}

int main() {
  const fs::path dir = fs::path("/dev/shm") / ("test_netz_mitschnitt_" + std::to_string(getpid()));
  fs::create_directories(dir / "gut");
  auto* bef = new cdj::Befehlsring();
  auto* ere = new cdj::Ereignisring();
  cdj::Befehl b;
  {
    cdj::Netz netz(0, false, bef, ere);
    netz.setze_loop_ordner(dir.string());
    Gegenstelle g;
    {
      cdj::osc::Schreiber s(v::k_hallo);
      s.s("x").i(g.port).i(1);
      netz.paket(s.daten(), s.groesse());
      PRUEF(g.warte("/k/willkommen", 200));
    }
    // 1. /k/loop/rec: guter Aufruf reiht MITSCHNITT ein; the tempo is not known yet (no /uhr), so the buffer reaches down to 60 BPM (2 · mitschnitt_frames_bei)
    rec(netz, 69, "andreas", 4, "rec1", "strom_summe");
    PRUEF(bef->hole(b) && b.art == cdj::Befehl::MITSCHNITT && b.id == 69 && b.nr == 4 && !std::strcmp(b.pfad, "rec1"));
    cdj::Mitschnitt* mt = nullptr;
    if (b.zeiger) {
      mt = static_cast<cdj::Mitschnitt*>(const_cast<void*>(b.zeiger));
      PRUEF(mt->beats == 4 && mt->frames == 90000 && mt->daten.size() == (size_t)cdj::mitschnitt_frames_bei(4, 0.0) * 2 && !std::strcmp(mt->name, "rec1") && mt->abgriff == cdj::MITSCHNITT_STROM_SUMME);
    }
    // every tap name maps to its constant; unknown strings are refused with status 6 and never reach the ring
    {
      struct Tap { std::string name; int8_t wert; };
      std::vector<Tap> taps = {{"strom1", cdj::MITSCHNITT_STROM1}, {"strom_summe", cdj::MITSCHNITT_STROM_SUMME}, {"master", cdj::MITSCHNITT_MASTER}};
      for (int n = 1; n <= cdj::PULT_PLACES; ++n) {   // one pair per place, read from the table: behind the fader and in front of it
        const std::string basis = "container/" + std::to_string(n);
        taps.push_back({basis, static_cast<int8_t>(cdj::MITSCHNITT_CONTAINER1 + n - 1)});
        taps.push_back({basis + "/vor_fader", static_cast<int8_t>(cdj::MITSCHNITT_CONTAINER1 + n - 1)});
      }
      int nr = 0;
      for (const auto& t : taps) {
        rec(netz, 200 + nr++, "andreas", 4, "rect", t.name.c_str());
        const bool da = bef->hole(b);
        PRUEF(da && b.art == cdj::Befehl::MITSCHNITT);
        if (da && b.zeiger) {
          auto* mx = static_cast<cdj::Mitschnitt*>(const_cast<void*>(b.zeiger));
          PRUEF(mx->abgriff == t.wert);
          PRUEF(mx->vor_fader == (std::strstr(t.name.c_str(), "/vor_fader") != nullptr));   // R-P2
          delete mx;
        }
      }
      // P5: the container taps follow the place table, not the number four: container/<n> for every place of pult.json, the next number is refused, master sits right behind the last place
      static_assert(cdj::MITSCHNITT_MASTER == cdj::MITSCHNITT_CONTAINER1 + cdj::PULT_PLACES, "the master tap code is the code behind the last place");
      for (int p = 1; p <= cdj::PULT_PLACES; ++p) {
        const std::string tap = "container/" + std::to_string(p);
        rec(netz, 500 + p, "andreas", 4, "rectab", tap.c_str());
        const bool da = bef->hole(b);
        PRUEF(da && b.art == cdj::Befehl::MITSCHNITT);
        if (da && b.zeiger) {
          auto* mx = static_cast<cdj::Mitschnitt*>(const_cast<void*>(b.zeiger));
          PRUEF(mx->abgriff == cdj::MITSCHNITT_CONTAINER1 + p - 1 && mx->abgriff < cdj::MITSCHNITT_MASTER);
          delete mx;
        }
      }
      {
        const std::string zu_viel = "container/" + std::to_string(cdj::PULT_PLACES + 1);
        rec(netz, 550, "andreas", 4, "rectab", zu_viel.c_str());
        PRUEF(g.warte("/q", 200) && g.m.werte[0].h == 550 && g.m.werte[2].i == 6 && !std::strcmp(g.s(5), "ausserhalb_bereich"));
        PRUEF(!bef->hole(b));
      }
      int id = 300;
      const std::string zu_hoch = "container/" + std::to_string(cdj::PULT_PLACES + 1);
      for (const char* schlecht : {zu_hoch.c_str(), "container/0", "summe", "", "Master", "master/vor_fader", "strom1/vor_fader", "container/1/hinter_fader", "container/1/vor_fader/x", "container/1/vor_fader "}) {
        rec(netz, ++id, "andreas", 4, "recb", schlecht);
        PRUEF(g.warte("/q", 200) && g.m.werte[0].h == id && g.m.werte[2].i == 6 && !std::strcmp(g.s(5), "ausserhalb_bereich"));
        PRUEF(!bef->hole(b));
      }
      // an old packet (,hsisi with an int in the last place) is a protocol error, not read as a tap
      cdj::osc::Schreiber alt(v::k_loop_rec);
      alt.h(310).s("andreas").i(4).s("reco").i(1);
      netz.paket(alt.daten(), alt.groesse());
      PRUEF(g.warte("/e/protokollfehler", 200));
      PRUEF(!bef->hole(b));
    }
    rec(netz, 70, "andreas", 13, "rec2");  // Beats 13 is not in {1..12, 14, 16, 18, 20, 22, 24, 28, 32}: ausserhalb_bereich, nichts im Ring
    PRUEF(g.warte("/q", 200) && g.m.werte[0].h == 70 && g.m.werte[2].i == 6 && !std::strcmp(g.s(5), "ausserhalb_bereich"));
    PRUEF(!bef->hole(b));
    // time signature phase 2: a bar of 3 or 12 beats is a valid REC length now; 17, 33, 65 and the gaps 36 and 39 stay refused (R-P3: 40, 48, 56 and 64 are valid, 0 is the open length)
    for (int nb : {17, 33, 65, 39, 36, -1}) {
      rec(netz, 80 + nb, "andreas", nb, "recx");
      PRUEF(g.warte("/q", 200) && g.m.werte[0].h == 80 + nb && g.m.werte[2].i == 6 && !std::strcmp(g.s(5), "ausserhalb_bereich"));
      PRUEF(!bef->hole(b));
    }
    for (int nb : {3, 12, 24, 40, 48, 56, 64}) {
      rec(netz, 120 + nb, "andreas", nb, "recy");
      const bool da = bef->hole(b);
      PRUEF(da && b.art == cdj::Befehl::MITSCHNITT && b.id == 120 + nb && b.nr == nb);
      if (da && b.zeiger) {
        auto* mx = static_cast<cdj::Mitschnitt*>(const_cast<void*>(b.zeiger));
        PRUEF(mx->beats == nb && mx->frames == nb * 22500);
        delete mx;
      }
    }
    // R-P3: beats 0 = open length: a buffer for 64 beats, offen set; /k/loop/rec_ende reaches the ring as MITSCHNITT_ENDE with the name
    {
      rec(netz, 140, "andreas", 0, "recoff");
      const bool da = bef->hole(b);
      PRUEF(da && b.art == cdj::Befehl::MITSCHNITT && b.nr == 0);
      if (da && b.zeiger) {
        auto* mx = static_cast<cdj::Mitschnitt*>(const_cast<void*>(b.zeiger));
        PRUEF(mx->offen && mx->beats == 0 && mx->frames == 64 * 22500 && mx->daten.size() == (size_t)cdj::mitschnitt_frames_bei(64, 0.0) * 2);
        delete mx;
      }
      cdj::osc::Schreiber e(v::k_loop_rec_ende);
      e.h(141).s("andreas").s("recoff");
      netz.paket(e.daten(), e.groesse());
      PRUEF(bef->hole(b) && b.art == cdj::Befehl::MITSCHNITT_ENDE && b.id == 141 && !std::strcmp(b.pfad, "recoff"));
      cdj::osc::Schreiber e2(v::k_loop_rec_ende);
      e2.h(142).s("andreas").s("Bad Name");
      netz.paket(e2.daten(), e2.groesse());
      PRUEF(g.warte("/q", 200) && g.m.werte[0].h == 142 && g.m.werte[2].i == 6 && !std::strcmp(g.s(5), "ausserhalb_bereich"));
      PRUEF(!bef->hole(b));
    }
    // R-P3: the buffer is sized at the running tempo and a recording over 60 s at that tempo is refused before anything is allocated (zu_lang, nothing in the ring)
    {
      auto uhr = [&](double bpm) {
        cdj::Ereignis u{};
        u.art = cdj::Ereignis::UHR;
        u.bpm = bpm;
        ere->schiebe(u);
        netz.ereignisse_senden();
      };
      uhr(128.0);
      rec(netz, 150, "andreas", 4, "rect128");
      bool da = bef->hole(b);
      PRUEF(da && b.art == cdj::Befehl::MITSCHNITT);
      if (da && b.zeiger) {
        auto* mx = static_cast<cdj::Mitschnitt*>(const_cast<void*>(b.zeiger));
        PRUEF(mx->daten.size() == (size_t)cdj::mitschnitt_frames_bei(4, 128.0) * 2 && mx->daten.size() < (size_t)cdj::mitschnitt_frames_bei(4, 0.0) * 2 / 2);
        delete mx;
      }
      uhr(40.0);
      rec(netz, 151, "andreas", 64, "rect40");   // 64 beats at 40 BPM = 96 s
      PRUEF(g.warte("/q", 200) && g.m.werte[0].h == 151 && g.m.werte[2].i == 6 && !std::strcmp(g.s(5), "zu_lang"));
      PRUEF(!bef->hole(b));
      // the open length is not 64 beats: the core takes the whole bars that fit 60 s, so the net lets it through at any tempo (buffer for 64 beats)
      uhr(62.0);
      rec(netz, 152, "andreas", 0, "open62");
      da = bef->hole(b);
      PRUEF(da && b.art == cdj::Befehl::MITSCHNITT);
      if (da && b.zeiger) {
        auto* mx = static_cast<cdj::Mitschnitt*>(const_cast<void*>(b.zeiger));
        PRUEF(mx->offen && mx->daten.size() == (size_t)cdj::mitschnitt_frames_bei(cdj::LOOP_MAX_BEATS, 62.0) * 2);
        delete mx;
      }
      uhr(40.0);
      rec(netz, 153, "andreas", 16, "rect40k");    // 16 beats at 40 BPM = 24 s: fine
      da = bef->hole(b);
      PRUEF(da && b.art == cdj::Befehl::MITSCHNITT);
      if (da && b.zeiger) {
        auto* mx = static_cast<cdj::Mitschnitt*>(const_cast<void*>(b.zeiger));
        PRUEF(mx->daten.size() == (size_t)cdj::mitschnitt_frames_bei(16, 40.0) * 2);
        delete mx;
      }
      uhr(64.0);
      rec(netz, 154, "andreas", 64, "rect64");     // exactly 60 s: still fits a cell
      da = bef->hole(b);
      PRUEF(da && b.art == cdj::Befehl::MITSCHNITT);
      if (da && b.zeiger) delete static_cast<cdj::Mitschnitt*>(const_cast<void*>(b.zeiger));
      uhr(128.0);
    }
    rec(netz, 71, "bogus", 4, "rec3");  // fremde Quelle
    PRUEF(g.warte("/q", 200) && g.m.werte[0].h == 71 && !std::strcmp(g.s(5), "ausserhalb_bereich"));
    PRUEF(!bef->hole(b));
    // 6. (Scheibe 2) /e/mitschnitt aus dem Callback: fertig geschrieben (Datei entsteht) oder abgelehnt (keine Datei)
    if (mt) {
      mt->daten.assign(mt->daten.size(), 0.25f);
      cdj::Ereignis f{};
      f.art = cdj::Ereignis::MITSCHNITT;
      f.status = 0;
      f.beat = 4.0;
      f.fassung = 1;
      std::snprintf(f.pfad, sizeof f.pfad, "rec1");
      f.zeiger = mt;
      ere->schiebe(f);
      netz.ereignisse_senden();
      PRUEF(g.warte("/e/mitschnitt", 200) && !std::strcmp(g.s(0), "rec1") && g.m.werte[1].i == 1 &&
            g.m.werte[2].i == 0 && g.m.werte[3].d == 4.0);
      PRUEF(fs::exists(dir / "rec1" / "loop.f32") && fs::exists(dir / "rec1" / "loop.json"));
    }
    auto* mt2 = new cdj::Mitschnitt();
    mt2->beats = 4;
    mt2->frames = 90000;
    mt2->daten.assign(180000, 0.0f);
    std::snprintf(mt2->name, sizeof mt2->name, "abgelehnt");
    cdj::Ereignis ab{};
    ab.art = cdj::Ereignis::MITSCHNITT;
    ab.status = 1;
    ab.fassung = 1;
    std::snprintf(ab.pfad, sizeof ab.pfad, "abgelehnt");
    ab.zeiger = mt2;
    ere->schiebe(ab);
    netz.ereignisse_senden();
    PRUEF(g.warte("/e/mitschnitt", 200) && !std::strcmp(g.s(0), "abgelehnt") && g.m.werte[2].i == 1);
    PRUEF(!fs::exists(dir / "abgelehnt"));
  }
  delete bef;
  delete ere;
  fs::remove_all(dir);
  PRUEF_ENDE();
}
