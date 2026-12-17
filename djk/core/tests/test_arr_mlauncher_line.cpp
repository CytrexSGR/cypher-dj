// Controller on a groove machine (S4): the row spur/<slot>/bk/<k> of a machine track is a transient override that the core reports in every block until the next playback build, and
// that wins over the base values (live value, cell kit). A controller grip lands there (the hand path writes the row), so without an end the grip would cover the housing knob
// (POST /maschine/live = geraet_wert_live) and every later cell kit until a project write. The rule pinned here: a base value of a machine track ends the override of THAT knob.
//   1 a row written, then a live value of the same knob: the override is gone (bk_ueber_da false), the sink gets no report of it, the live value reaches the sink as base
//   2 a row written, then a cell started whose kit carries the knob: the override is gone at the launch, the kit reaches the sink as base; a knob the kit does not carry keeps its override
//   3 the hand again: a row written after the launch wins again (reported in every block) until the next live value or kit
//   4 the row of a knob and a live value of another knob: the other override stays
//   5 an RB-338 machine track has no row (not a bk track): a live value changes nothing there (no crash, no report)
#include <cmath>
#include <cstdio>
#include <cstring>
#include <memory>
#include <vector>

#include "arr_build.h"
#include "check.h"

using namespace arrtest;
using cdj::ArrArt;
using cdj::LaunchGrund;

namespace {

struct Ev { char art; int spur; int param; float wert; int block; };

struct RecSenke final : cdj::ArrSenke {
  std::vector<Ev> log;
  int cur = 0;
  int64_t vorhalt() const noexcept override { return 0; }
  void note(int, int64_t, uint8_t, uint8_t, bool) noexcept override {}
  void alle_aus(int, int64_t) noexcept override {}
  void transport_start(int, int64_t) noexcept override {}
  void block(int, int64_t, int, float*, float*) noexcept override {}
  void geraet_wert(int spur, int param, float wert, int64_t) noexcept override { log.push_back({'g', spur, param, wert, cur}); }
  void auto_parameter(int spur, int param, float wert) noexcept override { log.push_back({'a', spur, param, wert, cur}); }
  // the last report of `art` for (spur 0, param) in block `b`: -1 when none
  float letzter(char art, int param, int b) const {
    float w = -1.0f;
    for (const Ev& e : log) if (e.art == art && e.param == param && e.block == b && e.spur == 0) w = e.wert;
    return w;
  }
  int zaehle(char art, int param, int von, int bis) const {
    int n = 0;
    for (const Ev& e : log) if (e.art == art && e.param == param && e.block >= von && e.block <= bis) ++n;
    return n;
  }
};

CypherBk* attrappe() { static int x; return reinterpret_cast<CypherBk*>(&x); }

struct Ereignis { double beat; int ton; int vel; int art; };

cdj::ArrMzStrom* bau_strom(const std::vector<std::pair<int, float>>& kit) {
  cdj::ArrMzStrom* s = cdj::ArrMzStrom::neu(2, 0);
  auto* ev = const_cast<cdj::ArrMzEreignis*>(s->ereignisse);
  const Ereignis e[2] = {{0.0, 60, 100, 1}, {1.0, 60, 0, 0}};
  for (int i = 0; i < 2; ++i) {
    ev[i].beat = e[i].beat; ev[i].ton = static_cast<uint8_t>(e[i].ton); ev[i].vel = static_cast<uint8_t>(e[i].vel);
    ev[i].art = static_cast<uint8_t>(e[i].art); ev[i].n_regler = 0; ev[i].regler_von = 0;
  }
  s->pass_beats = 2.0;
  s->einlauf.liste[0].von = 0; s->einlauf.liste[0].n = 2;
  s->einlauf.liste[1].von = 2; s->einlauf.liste[1].n = -1;
  s->einlauf.liste[2].von = 2; s->einlauf.liste[2].n = -1;
  s->n_schleife = 1;
  s->schleife[0] = s->einlauf;
  s->n_kit = static_cast<int32_t>(kit.size());
  for (size_t i = 0; i < kit.size(); ++i) s->kit[i] = cdj::ArrMzKit{static_cast<uint8_t>(kit[i].first), kit[i].second};
  return s;
}

const uint64_t ID = cdj::arr_id("m1");

// track 1 = the machine track "m1" (bk or rb338), slot 1 of the rows when bk
cdj::ArrSnapshot* bauen(cdj::ArrMzStrom* strom, const char* geraet) {
  Bau b;
  b.spur(1, ArrArt::intern);
  cdj::ArrSnapshot* s = b.fertig();
  cdj::ArrSpur& sp = s->spur[0];
  sp.kennung = ID;
  std::snprintf(sp.kennung_text, sizeof sp.kennung_text, "m1");
  std::snprintf(sp.geraet, sizeof sp.geraet, "%s", geraet);
  if (std::strcmp(geraet, "bk") == 0) { std::snprintf(sp.graph, sizeof sp.graph, "t"); sp.bk = attrappe(); sp.bk_gen = 1; }
  sp.maschine = 1;
  sp.n_mzellen = 1;
  sp.mzellen[0] = strom;
  s->mstroeme.push_back(strom);
  return s;
}

struct Rig {
  Treiber t;
  RecSenke rec;
  Rig() {
    t.arr.setze_senke_intern(&rec);
    t.vor_block = [this](int64_t) { ++rec.cur; };
    t.k.neu(120.0, 0);
  }
  ~Rig() { t.arr.setze_senke_intern(nullptr); }
  void block() { t.lauf(t.s + t.n); }
  void bis(double beat) { t.lauf(static_cast<int64_t>(std::llround(t.k.sample_at(beat)))); }
};

}  // namespace

int main() {
  const int K9 = 8, K3 = 2;   // 0-based knob indices of the rows spur/1/bk/9 and spur/1/bk/3
  {  // 1: a live value ends the override of its knob
    Rig x;
    x.t.laden(bauen(bau_strom({}), "bk"));
    const int r = x.t.tab.suche("spur/1/bk/9");
    PRUEF(r >= 0);
    x.t.arr.setze_sofort(r, 0.9f);
    PRUEF(x.t.arr.bk_ueber_da(0, K9));
    x.block();
    PRUEF(std::fabs(x.rec.letzter('a', K9, x.rec.cur) - 0.9f) < 1e-6f);   // the row is reported while it stands
    PRUEF(x.t.arr.geraet_wert_live(ID, K9, 0.3f) == LaunchGrund::ok);
    x.block();
    PRUEF(!x.t.arr.bk_ueber_da(0, K9));
    PRUEF(x.rec.letzter('a', K9, x.rec.cur) < 0.0f);                       // no report of the old row value any more
    PRUEF(std::fabs(x.rec.letzter('g', K9, x.rec.cur) - 0.3f) < 1e-6f);   // the live value is the base
    x.block();
    PRUEF(x.rec.zaehle('a', K9, x.rec.cur, x.rec.cur) == 0);
  }
  {  // 2 + 3: a started cell with a kit ends the override of the knobs of the kit only; a row written later wins again
    Rig x;
    x.t.laden(bauen(bau_strom({{K9, 0.2f}}), "bk"));
    const int r9 = x.t.tab.suche("spur/1/bk/9"), r3 = x.t.tab.suche("spur/1/bk/3");
    PRUEF(r9 >= 0 && r3 >= 0);
    x.t.arr.setze_sofort(r9, 0.9f);
    x.t.arr.setze_sofort(r3, 0.6f);
    x.block();
    PRUEF(x.t.arr.launch_start(ID, 1, x.t.k.beat_at(static_cast<double>(x.t.s)) + 1.0, 0.0, 1, false) == LaunchGrund::ok);
    x.bis(x.t.k.beat_at(static_cast<double>(x.t.s)) + 1.5);
    PRUEF(!x.t.arr.bk_ueber_da(0, K9));                                    // the kit knob: the hand is over
    PRUEF(x.t.arr.bk_ueber_da(0, K3));                                     // another knob: the row stays
    bool kit_da = false;
    for (const Ev& e : x.rec.log) if (e.art == 'g' && e.param == K9 && std::fabs(e.wert - 0.2f) < 1e-6f) kit_da = true;
    PRUEF(kit_da);
    x.block();
    PRUEF(x.rec.letzter('a', K9, x.rec.cur) < 0.0f && std::fabs(x.rec.letzter('a', K3, x.rec.cur) - 0.6f) < 1e-6f);
    x.t.arr.setze_sofort(r9, 0.7f);                                        // the hand again, after the launch
    x.block();
    PRUEF(std::fabs(x.rec.letzter('a', K9, x.rec.cur) - 0.7f) < 1e-6f);
    x.block();
    PRUEF(std::fabs(x.rec.letzter('a', K9, x.rec.cur) - 0.7f) < 1e-6f);   // held until the next live value or kit
  }
  {  // 4: a live value of another knob leaves the override alone
    Rig x;
    x.t.laden(bauen(bau_strom({}), "bk"));
    x.t.arr.setze_sofort(x.t.tab.suche("spur/1/bk/9"), 0.9f);
    PRUEF(x.t.arr.geraet_wert_live(ID, K3, 0.4f) == LaunchGrund::ok);
    x.block();
    PRUEF(x.t.arr.bk_ueber_da(0, K9));
    PRUEF(std::fabs(x.rec.letzter('a', K9, x.rec.cur) - 0.9f) < 1e-6f);
  }
  {  // 5: an RB-338 machine track has no rows: the live value goes through as before
    Rig x;
    x.t.laden(bauen(bau_strom({{3, 0.1f}}), "rb338"));
    PRUEF(x.t.arr.geraet_wert_live(ID, 3, 0.4f) == LaunchGrund::ok);
    x.block();
    PRUEF(std::fabs(x.rec.letzter('g', 3, x.rec.cur) - 0.4f) < 1e-6f);
    PRUEF(!x.t.arr.bk_ueber_da(0, 3));
  }
  PRUEF_ENDE();
  return 0;
}
