// Place C (pad/1) holds the Strudel module: the level the container strip reports is the level of the group that feeds it plus the strip's hand trim plus its fader, nothing else.
// This pins the core's arithmetic only (it holds on main without any change). It does NOT explain the studio card "grp/3 sits ~12 dB above pad/1" (t_607bce73), and it does not
// confirm any cause: the card has the opposite direction of what a lifted trim produces here (trim +18.1 with fader -8 puts pad/1 ABOVE the group), the trim value of the
// studio strip was not measured by this change, and the card was not reproduced in a test instance. A reading "pad/1 12 dB below grp/3" at fader -8 would need a combined
// strip gain of -12 dB (trim about -4 dB if the module weight is 1), or a grp/3 that is not the group feeding place C, or two meters read at different moments.
// Open: read pad/1/trim, pad/1/fader and the group routing in the studio while the card's state is up, then decide.
//  P1 trim 0, fader 0: pad/1 peak equals the group peak (the module weight of the container is 1)
//  P2 trim 0, fader -8: pad/1 is 8 dB below the group
//  P3 trim +18.1, fader -8: pad/1 is 10.1 dB ABOVE the group (trim and fader add; the trim is not a player-only gain). The +18.1 is an arbitrary large trim, not a studio reading
//  P4 the group fader of the project is not part of pad/1's own gain: grp is read after its fader, pad/1 after the strip
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <memory>
#include <string>
#include <vector>

#include "arr_run.h"
#include "cypherdj/generator.h"
#include "cypherdj/kit.h"
#include "check.h"

bool g_waechter = false;

namespace cdj {
struct KernPruefZugang {   // friend of Kern (tests only, declared in core.h): the Erzeuger and the non-const mixer
  static Erzeuger& erz(Kern& k) { return *k.erz_; }
  static Mixer& mixer(Kern& k) { return *k.mixer_; }
};
}  // namespace cdj

static constexpr double SPB = 22500.0;   // samples per beat at 128 bpm
static const char* PROJEKT =
    R"({"format":"cypherdj-arr/4","nr":1,"spuren":[{"nr":1,"art":"intern","quelle":{"art":"strom","strom":5},"ausgang":{"art":"gruppe","nr":1}}],"live":true,"gruppen":[{"nr":1,"ausgang":{"art":"dj","nr":3}}]})";

struct Pegel {
  float grp_db, pad_db;
};

static float db(float lin) { return lin > 1e-10f ? 20.0f * std::log10(lin) : -200.0f; }

static Pegel fahre(const std::string& ab, const char* name, float trim_db, float fader_db) {
  arr35::Lauf x(ab, name);
  x.teil("pad/1/fader", fader_db, 0.0, 0.0);
  x.teil("pad/1/trim", trim_db, 0.0, 0.0);
  {
    cdj::Befehl b = x.neu(cdj::Befehl::CONTAINER_QUELLE, "andreas");
    b.nr = 3;
    b.an = cdj::Kern::CONTAINER_ART_MODUL;
    x.sende(b);
  }
  x.ordner.roh(1, PROJEKT);
  cdj::ArrLadeErgebnis e = cdj::lade_wiedergabe(x.ordner.pfad, 1, x.cache);
  PRUEF(e.snap != nullptr);
  {
    cdj::Befehl b = x.neu(cdj::Befehl::ARR_LADEN, "andreas");
    b.zeiger = e.snap.release();
    b.arr_nr = 1;
    x.sende(b);
  }
  auto kit = std::make_unique<cdj::Kit>();   // a constant 0.1 sound of 10000 frames on stream 5: quiet enough for +18 dB of trim to stay finite
  cdj::KitKlang& kl = kit->klang[0];
  kl.name = "x:0";
  kl.frames = 10000;
  kl.ende = 10000;
  kl.geteilt = std::make_shared<std::vector<float>>(static_cast<size_t>(kl.frames) * 2, 0.1f);
  kit->n = 1;
  cdj::Erzeuger& erz = cdj::KernPruefZugang::erz(*x.kern);
  erz.setze_strom(5, kit.get());
  auto f = std::make_unique<cdj::ErzFenster>();
  f->strom = 5;
  f->sendung = 1;
  f->ab_beat = 0.0;
  f->bis_beat = 64.0;
  for (int i = 0; i < 3; ++i) f->ev[f->n++] = cdj::ErzEv{6.0 + i, 0, 1, 1.0f};
  erz.fenster(*f, 0.0);
  cdj::Arrangement& arr = const_cast<cdj::Arrangement&>(x.kern->arrangement());
  cdj::Mixer& mx = cdj::KernPruefZugang::mixer(*x.kern);
  x.start(0.0, 0);
  float spg = 0.0f, spp = 0.0f;
  const int64_t bis = static_cast<int64_t>(10.0 * SPB);
  while (x.kern->sample() < bis) {
    x.lauf(x.kern->sample() + k35::N);
    spg = std::max(spg, arr.spitze_gruppe_lesen(0));
    spp = std::max(spp, mx.spitze_lesen(2));   // container C = strip 2 (pad/1)
  }
  erz.setze_strom(5, nullptr);
  return {db(spg), db(spp)};
}

int main() {
  k35::Arbeitsbestand arb("test_kern_modul_platz_pegel_ab");
  const std::string ab = arb.pfad;
  const Pegel p1 = fahre(ab, "test_kern_modul_platz_p1", 0.0f, 0.0f);
  std::printf("P1: trim 0, fader 0: grp %.2f dBFS, pad/1 %.2f dBFS\n", p1.grp_db, p1.pad_db);
  PRUEF(p1.grp_db > -40.0f);
  PRUEF(std::fabs(p1.pad_db - p1.grp_db) < 0.3f);
  const Pegel p2 = fahre(ab, "test_kern_modul_platz_p2", 0.0f, -8.0f);
  std::printf("P2: trim 0, fader -8: grp %.2f, pad/1 %.2f (diff %.2f, expected -8)\n", p2.grp_db, p2.pad_db, p2.pad_db - p2.grp_db);
  PRUEF(std::fabs((p2.pad_db - p2.grp_db) - -8.0f) < 0.3f);
  const Pegel p3 = fahre(ab, "test_kern_modul_platz_p3", 18.1f, -8.0f);
  std::printf("P3: trim +18.1, fader -8: grp %.2f, pad/1 %.2f (diff %.2f, expected +10.1)\n", p3.grp_db, p3.pad_db, p3.pad_db - p3.grp_db);
  PRUEF(std::fabs((p3.pad_db - p3.grp_db) - 10.1f) < 0.3f);
  PRUEF_ENDE();
}
