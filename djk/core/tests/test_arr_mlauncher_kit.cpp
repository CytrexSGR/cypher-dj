// Groove machines K4: the transport exemption of the machine tracks, the kit at a launch, the live command (addendum L) and the fill row.
// The sink here is a recording stand-in: it logs every note, every geraet_wert call and counts the transport calls per track.
// Cases: (1) the kit goes to the sink at the launch sample, before the first note-on, and before nothing else; (2) the live command: refusals (no snapshot, unknown id, no machine track,
// parameter and value range), applied at the start of the next block, the last value of a knob wins; (3) a swap sends the kit again, then the live values (they win); a new launch sets the
// base again and voids them; (4) transport start, stop and an all-off do not touch a machine track (no transport_start, transport_abbruch, alle_aus, its notes go on) and still reach a
// normal track; (5) the fill row maschine/<platz>/fill (set at once and as a course of a block) picks the f variant; (6) no allocation, no lock in the new paths.
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <limits>
#include <memory>
#include <string>
#include <vector>

#include "arr_build.h"
#include "bk_help.h"
#include "cypherdj/arr_bk_sink.h"
#include "cypherdj/arr_intern_sink.h"
#include "cypherdj/arr_rb_sink.h"
#include "check.h"
#include "alloc_intercept.h"   // last: replaces malloc and relatives

namespace cdj {
struct ArrRbPruefZugang {   // friend of ArrRbSenke: the set log, read between blocks on the driving thread
  static uint64_t n(const ArrRbSenke& s) { return s.protokoll_n_; }
  static void eintrag(const ArrRbSenke& s, uint64_t i, std::string& name, float& wert) {
    const ArrRbSenke::Protokoll* e = s.protokoll_lies(i);
    name = e ? e->name : "";
    wert = e ? e->wert : 0.0f;
  }
};
}  // namespace cdj

using namespace arrtest;
using cdj::ArrArt;
using cdj::LaunchGrund;

namespace {

struct Ereignis {
  char art;        // 'n' note-on, 'o' note-off, 'g' geraet_wert
  int spur;
  int64_t ziel;
  int ton;         // pitch, or the parameter of a 'g'
  float wert;
  int64_t block_s0;
};

struct RecSenke : cdj::ArrSenke {
  std::vector<Ereignis> log;
  int64_t s0 = 0;
  int ts[4] = {}, ta[4] = {}, aa[4] = {};   // transport_start, transport_abbruch, alle_aus per track
  int64_t vorhalt() const noexcept override { return 0; }
  void note(int spur, int64_t ziel, uint8_t ton, uint8_t, bool an) noexcept override { log.push_back({an ? 'n' : 'o', spur, ziel, ton, 0.0f, s0}); }
  void geraet_wert(int spur, int param, float wert, int64_t ziel) noexcept override { log.push_back({'g', spur, ziel, param, wert, s0}); }
  void alle_aus(int spur, int64_t) noexcept override { if (spur >= 0 && spur < 4) ++aa[spur]; }
  void transport_start(int spur, int64_t) noexcept override { if (spur >= 0 && spur < 4) ++ts[spur]; }
  void transport_abbruch(int spur) noexcept override { if (spur >= 0 && spur < 4) ++ta[spur]; }
  void block(int, int64_t, int, float*, float*) noexcept override {}
  std::vector<Ereignis> von(int spur) const {
    std::vector<Ereignis> r;
    for (const Ereignis& e : log)
      if (e.spur == spur) r.push_back(e);
    return r;
  }
};

struct Ev {
  double beat;
  int ton, vel, art;
};
struct Pass {
  std::vector<Ev> n, f;
  bool hat_f = false;
};
Ev an(double beat, int ton) { return {beat, ton, 100, 1}; }
Ev aus(double beat, int ton) { return {beat, ton, 0, 0}; }
Pass nur(std::vector<Ev> n) {
  Pass p;
  p.n = std::move(n);
  return p;
}

cdj::ArrMzStrom* bau_strom(double P, const Pass& ein, const std::vector<Pass>& schleife, const std::vector<std::pair<int, float>>& kit = {}) {
  int ne = 0;
  const auto zaehle = [&](const Pass& p) { ne += static_cast<int>(p.n.size() + p.f.size()); };
  zaehle(ein);
  for (const Pass& p : schleife) zaehle(p);
  cdj::ArrMzStrom* s = cdj::ArrMzStrom::neu(ne, 0);
  auto* ev = const_cast<cdj::ArrMzEreignis*>(s->ereignisse);
  int ie = 0;
  const auto fuelle = [&](const Pass& p, cdj::ArrMzPass& z) {
    int v = 0;
    for (const auto* l : {&p.n, &p.f}) {
      const bool da = v == 0 || p.hat_f;
      z.liste[v].von = ie;
      z.liste[v].n = da ? static_cast<int>(l->size()) : -1;
      if (da)
        for (const Ev& e : *l) {
          cdj::ArrMzEreignis& x = ev[ie++];
          x.beat = e.beat;
          x.ton = static_cast<uint8_t>(e.ton);
          x.vel = static_cast<uint8_t>(e.vel);
          x.art = static_cast<uint8_t>(e.art);
          x.n_regler = 0;
          x.regler_von = 0;
        }
      ++v;
    }
    z.liste[2].von = ie;
    z.liste[2].n = -1;
  };
  s->pass_beats = P;
  fuelle(ein, s->einlauf);
  s->n_schleife = static_cast<int>(schleife.size());
  for (size_t i = 0; i < schleife.size(); ++i) fuelle(schleife[i], s->schleife[i]);
  s->n_kit = static_cast<int32_t>(kit.size());
  for (size_t i = 0; i < kit.size(); ++i) s->kit[i] = cdj::ArrMzKit{static_cast<uint8_t>(kit[i].first), kit[i].second};
  return s;
}

const uint64_t ID = cdj::arr_id("m1");

// track 1 = the machine track "m1" (device rb338 or bk), track 2 = a normal instrument track without machine cells
cdj::ArrSnapshot* bauen(cdj::ArrMzStrom* strom, const char* geraet = "rb338") {
  Bau b;
  b.spur(1, ArrArt::intern);
  b.spur(2, ArrArt::intern);
  cdj::ArrSnapshot* s = b.fertig();
  cdj::ArrSpur& sp = s->spur[0];
  sp.kennung = ID;
  std::snprintf(sp.kennung_text, sizeof sp.kennung_text, "m1");
  std::snprintf(sp.geraet, sizeof sp.geraet, "%s", geraet);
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
    t.vor_block = [this](int64_t s) { rec.s0 = s; };
    t.k.neu(120.0, 0);
  }
  ~Rig() { t.arr.setze_senke_intern(nullptr); }
  void bis(double beat) { t.lauf(static_cast<int64_t>(std::llround(t.k.sample_at(beat)))); }
  int64_t smp(double beat) const { return static_cast<int64_t>(std::llround(t.k.sample_at(beat))); }
};

// the log of track 0 as text: "g2=0.70 g5=0.20 n60 o60 ..."
std::string text(const std::vector<Ereignis>& l, size_t ab = 0) {
  std::string r;
  for (size_t i = ab; i < l.size(); ++i) {
    char b[32];
    if (l[i].art == 'g') std::snprintf(b, sizeof b, "g%d=%.2f", l[i].ton, static_cast<double>(l[i].wert));
    else std::snprintf(b, sizeof b, "%c%d", l[i].art, l[i].ton);
    if (!r.empty()) r += ' ';
    r += b;
  }
  return r;
}

// The REAL sinks (fix round 2): a driver with the rb and bk sinks behind the intern sink. Track 1 is the machine track.
struct EchtRig {
  Treiber t;
  cdj::ArrRbSenke rb{t.arr};
  std::unique_ptr<cdj::ArrBkSenke> bk_h{std::make_unique<cdj::ArrBkSenke>(t.arr)};
  cdj::ArrInternSenke intern{t.arr, &rb, bk_h.get(), nullptr};
  EchtRig() {
    t.arr.setze_senke_intern(&intern);
    t.k.neu(120.0, 0);
  }
  ~EchtRig() { t.arr.setze_senke_intern(nullptr); }
  void bis(double beat) { t.lauf(static_cast<int64_t>(std::llround(t.k.sample_at(beat)))); }
};

// A machine track with the cells `ströme` (cell numbers 1..n); `bk` null: rb338 with the device value cutoff = `geraet_w` (< 0: none); else a bk track naming k9 = `geraet_w` (< 0: none).
cdj::ArrSnapshot* bauen_echt(const std::vector<cdj::ArrMzStrom*>& stroeme, CypherBk* bk, float geraet_w) {
  Bau b;
  b.spur(1, ArrArt::intern);
  cdj::ArrSnapshot* s = b.fertig();
  cdj::ArrSpur& sp = s->spur[0];
  sp.kennung = ID;
  std::snprintf(sp.kennung_text, sizeof sp.kennung_text, "m1");
  std::snprintf(sp.geraet, sizeof sp.geraet, "%s", bk ? "bk" : "rb338");
  sp.maschine = 1;
  sp.n_mzellen = static_cast<int>(stroeme.size());
  for (size_t i = 0; i < stroeme.size(); ++i) {
    sp.mzellen[i] = stroeme[i];
    s->mstroeme.push_back(stroeme[i]);
  }
  if (bk) {
    if (geraet_w >= 0.0f) bkt::spur(s, 1, bk, 1, {{"k9", geraet_w}});
    else bkt::spur(s, 1, bk, 1, {});
  } else if (geraet_w >= 0.0f) {
    std::snprintf(sp.param[0].name, sizeof sp.param[0].name, "cutoff");
    sp.param[0].wert = geraet_w;
    sp.n_param = 1;
  }
  return s;
}

// The last value the rb sink set for `name` after its last reset to the defaults at or after log index `ab` (NaN: none).
float rb_nach_vorgaben(const cdj::ArrRbSenke& rb, uint64_t ab, const char* name) {
  const uint64_t n = cdj::ArrRbPruefZugang::n(rb);
  uint64_t von = ab;
  std::string nm;
  float w = 0.0f;
  for (uint64_t i = ab; i < n; ++i) {
    cdj::ArrRbPruefZugang::eintrag(rb, i, nm, w);
    if (nm == "<vorgaben>") von = i;
  }
  float r = std::numeric_limits<float>::quiet_NaN();
  for (uint64_t i = von; i < n; ++i) {
    cdj::ArrRbPruefZugang::eintrag(rb, i, nm, w);
    if (nm == name) r = w;
  }
  return r;
}

CypherBk* bk_knopf9() {
  std::string g = bkt::G_T;
  const size_t pos = g.find("\"nr\":1,");
  PRUEF(pos != std::string::npos);
  g.replace(pos, 7, "\"nr\":9,");
  return bkt::neu(g);
}

const std::vector<Pass> HALTEN{nur({an(0.0, 57), aus(7.5, 57)})};
cdj::ArrMzStrom* lang(const std::vector<std::pair<int, float>>& kit) { return bau_strom(8.0, HALTEN[0], HALTEN, kit); }

}  // namespace

int main() {
  const float NAN_W = std::numeric_limits<float>::quiet_NaN();
  {  // 1: the kit goes to the sink at the launch sample, before the first note-on of pass 0
    Rig x;
    auto* s = bau_strom(2.0, nur({an(0.0, 60), aus(0.5, 60)}), {nur({an(0.0, 62), aus(0.5, 62)})}, {{2, 0.7f}, {5, 0.2f}});
    x.t.laden(bauen(s));
    PRUEF(x.t.arr.launch_start(ID, 1, 4.0, 0.0, 1, false) == LaunchGrund::ok);
    x.bis(3.0);
    PRUEF(x.rec.von(0).empty());   // nothing before the launch
    x.bis(4.4);
    const auto l = x.rec.von(0);
    PRUEF(text(l) == "g2=0.70 g5=0.20 n60");
    PRUEF(l.size() == 3 && l[0].ziel == x.smp(4.0) && l[1].ziel == x.smp(4.0) && l[2].ziel == x.smp(4.0));
    PRUEF(x.rec.von(1).empty());   // the other track is not touched
    x.bis(6.4);   // pass seam: the kit is not sent again at a seam
    PRUEF(text(x.rec.von(0)) == "g2=0.70 g5=0.20 n60 o60 n62");
  }
  {  // 2: the live command
    Rig x;
    PRUEF(x.t.arr.geraet_wert_live(ID, 3, 0.4f) == LaunchGrund::nicht_geladen);   // nothing loaded
    auto* s = bau_strom(2.0, nur({an(0.0, 60), aus(1.0, 60)}), {nur({an(0.0, 60), aus(1.0, 60)})});
    x.t.laden(bauen(s));
    PRUEF(x.t.arr.geraet_wert_live(cdj::arr_id("nope"), 3, 0.4f) == LaunchGrund::spur_bereich);
    PRUEF(x.t.arr.geraet_wert_live(0, 3, 0.4f) == LaunchGrund::spur_bereich);
    PRUEF(x.t.arr.geraet_wert_live(ID, 8, 0.4f) == LaunchGrund::ausserhalb_bereich);    // rb338 has the parameters 0..7
    PRUEF(x.t.arr.geraet_wert_live(ID, -1, 0.4f) == LaunchGrund::ausserhalb_bereich);
    PRUEF(x.t.arr.geraet_wert_live(ID, 3, 1.5f) == LaunchGrund::ausserhalb_bereich);
    PRUEF(x.t.arr.geraet_wert_live(ID, 3, -0.1f) == LaunchGrund::ausserhalb_bereich);
    PRUEF(x.t.arr.geraet_wert_live(ID, 3, NAN_W) == LaunchGrund::ausserhalb_bereich);
    PRUEF(x.t.arr.geraet_wert_live(ID, 3, std::numeric_limits<float>::infinity()) == LaunchGrund::ausserhalb_bereich);
    x.bis(1.0);
    PRUEF(x.rec.log.empty());   // refused values reach nothing
    // accepted: recorded now, in the sink at the start of the next block; the last value of a knob wins; also with nothing playing
    PRUEF(x.t.arr.geraet_wert_live(ID, 3, 0.4f) == LaunchGrund::ok);
    PRUEF(x.t.arr.geraet_wert_live(ID, 6, 0.9f) == LaunchGrund::ok);
    PRUEF(x.t.arr.geraet_wert_live(ID, 3, 0.6f) == LaunchGrund::ok);
    PRUEF(x.rec.log.empty());
    x.t.lauf(x.t.s + 256);
    PRUEF(text(x.rec.log) == "g3=0.60 g6=0.90");
    PRUEF(x.rec.log.size() == 2 && x.rec.log[0].ziel == x.rec.log[0].block_s0 && x.rec.log[0].spur == 0);
    x.t.lauf(x.t.s + 256);
    PRUEF(x.rec.log.size() == 2);   // sent once
  }
  {  // 2b: a bk machine track takes the knobs 0..63
    Rig x;
    auto* s = bau_strom(2.0, nur({an(0.0, 60), aus(1.0, 60)}), {nur({an(0.0, 60), aus(1.0, 60)})});
    x.t.laden(bauen(s, "bk"));
    PRUEF(x.t.arr.geraet_wert_live(ID, 63, 0.5f) == LaunchGrund::ok);
    PRUEF(x.t.arr.geraet_wert_live(ID, 64, 0.5f) == LaunchGrund::ausserhalb_bereich);
    x.t.lauf(x.t.s + 256);
    PRUEF(text(x.rec.log) == "g63=0.50");
  }
  {  // 3: a swap sends the kit again and then the live values; a new launch sets the base again and voids them
    Rig x;
    auto* s = bau_strom(2.0, nur({an(0.0, 60), aus(1.0, 60)}), {nur({an(0.0, 60), aus(1.0, 60)})}, {{3, 0.1f}, {4, 0.2f}});
    x.t.laden(bauen(s));
    PRUEF(x.t.arr.launch_start(ID, 1, 0.0, 0.0, 1, false) == LaunchGrund::ok);
    x.bis(1.0);
    PRUEF(x.t.arr.geraet_wert_live(ID, 3, 0.8f) == LaunchGrund::ok);
    x.t.lauf(x.t.s + 256);
    const size_t vor = x.rec.log.size();
    PRUEF(x.rec.log.size() >= 2 && text(x.rec.log, vor - 1) == "g3=0.80");
    auto* s2 = bau_strom(2.0, nur({an(0.0, 60), aus(1.0, 60)}), {nur({an(0.0, 60), aus(1.0, 60)})}, {{3, 0.1f}, {4, 0.2f}});
    x.t.laden(bauen(s2));
    x.t.lauf(x.t.s + 256);
    PRUEF(text(x.rec.log, vor) == "g3=0.10 g4=0.20 g3=0.80");   // the kit of the held stream, then the live value over it
    const size_t nach_tausch = x.rec.log.size();
    x.t.lauf(x.t.s + 256);
    PRUEF(x.rec.log.size() == nach_tausch || text(x.rec.log, nach_tausch).find('g') == std::string::npos);   // not again in the next block
    // a new launch of the cell: its kit sets the base again, the live value is void
    const double b0 = x.t.k.beat_at(static_cast<double>(x.t.s)) + 2.0;
    PRUEF(x.t.arr.launch_start(ID, 1, b0, 0.0, 2, false) == LaunchGrund::ok);
    x.bis(b0 + 0.25);
    const size_t vor2 = x.rec.log.size();
    auto* s3 = bau_strom(2.0, nur({an(0.0, 60), aus(1.0, 60)}), {nur({an(0.0, 60), aus(1.0, 60)})}, {{3, 0.1f}, {4, 0.2f}});
    x.t.laden(bauen(s3));
    x.t.lauf(x.t.s + 256);
    PRUEF(text(x.rec.log, vor2) == "g3=0.10 g4=0.20");   // after the relaunch no live value is left to send
  }
  {  // 3b: a value sent for the start that waits (geraet_wert_start) wins over the kit of that start, is in the sink before the first note and is not heard earlier
    for (const bool spielt : {false, true}) {
      Rig x;
      auto* s = bau_strom(2.0, nur({an(0.0, 60), aus(0.5, 60)}), {nur({an(0.0, 60), aus(0.5, 60)})}, {{2, 0.7f}});
      x.t.laden(bauen(s));
      if (spielt) {
        PRUEF(x.t.arr.launch_start(ID, 1, 0.0, 0.0, 1, false) == LaunchGrund::ok);
        x.bis(1.0);
      }
      PRUEF(x.t.arr.launch_start(ID, 1, 4.0, 0.0, 2, false) == LaunchGrund::ok);
      PRUEF(x.t.arr.geraet_wert_live(ID, 2, 0.3f) == LaunchGrund::ok);   // an older hand turn: void at the start, as ever
      x.t.lauf(x.t.s + 256);
      PRUEF(x.t.arr.geraet_wert_start(ID, 2, 0.1f, 4.0) == LaunchGrund::ok);
      const size_t vor = x.rec.log.size();
      x.bis(3.9);
      std::string frueh;
      for (size_t i = vor; i < x.rec.log.size(); ++i)
        if (x.rec.log[i].art == 'g') frueh += text({x.rec.log[i]});
      // a playing unit hears nothing of it before the start; a silent one gets it ahead, so its smoothers have arrived when the first note comes
      PRUEF(frueh == (spielt ? "" : "g2=0.10"));
      const size_t davor = x.rec.log.size();
      x.bis(4.3);
      PRUEF(text(x.rec.log, davor) == "g2=0.70 g2=0.10 n60");
      auto* s2 = bau_strom(2.0, nur({an(0.0, 60), aus(0.5, 60)}), {nur({an(0.0, 60), aus(0.5, 60)})}, {{2, 0.7f}});
      const size_t nach = x.rec.log.size();
      x.t.laden(bauen(s2));
      x.t.lauf(x.t.s + 256);
      PRUEF(text(x.rec.log, nach) == "g2=0.70 g2=0.10");   // it is the live value of the track from then on
    }
  }
  {  // 3c: refusals, and a value dies with the start it was sent for
    Rig x;
    PRUEF(x.t.arr.geraet_wert_start(ID, 2, 0.1f, 4.0) == LaunchGrund::nicht_geladen);
    auto* s = bau_strom(2.0, nur({an(0.0, 60), aus(0.5, 60)}), {nur({an(0.0, 60), aus(0.5, 60)})}, {{2, 0.7f}});
    x.t.laden(bauen(s));
    PRUEF(x.t.arr.geraet_wert_start(ID, 2, 0.1f, 4.0) == LaunchGrund::zu_spaet);   // nothing waits
    PRUEF(x.t.arr.launch_start(ID, 1, 4.0, 0.0, 1, false) == LaunchGrund::ok);
    PRUEF(x.t.arr.geraet_wert_start(ID, 2, 0.1f, 8.0) == LaunchGrund::zu_spaet);   // another beat
    PRUEF(x.t.arr.geraet_wert_start(ID, 8, 0.1f, 4.0) == LaunchGrund::ausserhalb_bereich);
    PRUEF(x.t.arr.geraet_wert_start(cdj::arr_id("nope"), 2, 0.1f, 4.0) == LaunchGrund::spur_bereich);
    PRUEF(x.t.arr.geraet_wert_start(ID, 2, 0.1f, 4.0) == LaunchGrund::ok);
    PRUEF(x.t.arr.launch_start(ID, 1, 6.0, 0.0, 2, false) == LaunchGrund::ok);   // replaced: the value of the first start goes with it
    x.bis(6.3);
    PRUEF(text(x.rec.von(0)) == "g2=0.10 g2=0.70 n60");   // 0.10 = what the silent track took at once; the second start has its kit only
    PRUEF(x.t.arr.launch_stopp(ID, 8.0, 3, false) == LaunchGrund::ok);
    PRUEF(x.t.arr.geraet_wert_start(ID, 2, 0.1f, 8.0) == LaunchGrund::zu_spaet);   // a waiting stop takes no value
  }
  {  // 3d: discarding a waiting start or stop (verwerfen): the track goes on as if it had never been sent
    for (const bool stopp : {false, true}) {
      Rig x;
      auto* s = bau_strom(2.0, nur({an(0.0, 60), aus(0.5, 60)}), {nur({an(0.0, 62), aus(0.5, 62)}), nur({an(0.0, 64), aus(0.5, 64)})}, {{2, 0.7f}});
      x.t.laden(bauen(s));
      PRUEF(x.t.arr.launch_start(ID, 1, 0.0, 0.0, 1, false) == LaunchGrund::ok);
      x.bis(1.0);
      cdj::LaunchMeldung m[8];
      x.t.arr.launch_meldungen(m, 8);
      PRUEF((stopp ? x.t.arr.launch_stopp(ID, 4.0, 7, false) : x.t.arr.launch_start(ID, 1, 4.0, 0.0, 7, false)) == LaunchGrund::ok);
      PRUEF(x.t.arr.launch_verwerfen(ID, 6.0, 1.0) == LaunchGrund::ok);   // no launch waits for 6 and none of it can have run: nothing to do
      PRUEF(x.t.arr.launch_meldungen(m, 8) == 0);
      PRUEF(x.t.arr.launch_verwerfen(ID, 4.0, 1.0) == LaunchGrund::ok);
      PRUEF(x.t.arr.launch_meldungen(m, 8) == 1 && m[0].id == 7 && m[0].status == 7);
      const size_t vor = x.rec.log.size();
      x.bis(6.3);
      PRUEF(text(x.rec.log, vor) == "n62 o62 n64 o64 n62");   // pass 1, 2, 3 go on: no restart at beat 4, no kit again
    }
  }
  {  // 3e: too late, and unknown tracks
    Rig x;
    auto* s = bau_strom(2.0, nur({an(0.0, 60), aus(0.5, 60)}), {nur({an(0.0, 60), aus(0.5, 60)})});
    x.t.laden(bauen(s));
    PRUEF(x.t.arr.launch_verwerfen(cdj::arr_id("nope"), 4.0, 1.0) == LaunchGrund::spur_bereich);
    PRUEF(x.t.arr.launch_start(ID, 1, 2.0, 0.0, 1, false) == LaunchGrund::ok);
    x.bis(2.5);
    PRUEF(x.t.arr.launch_verwerfen(ID, 2.0, 2.5) == LaunchGrund::zu_spaet);   // it has run
    x.bis(3.0);
    PRUEF(x.t.arr.launch_start(ID, 1, 8.0, 0.0, 2, false) == LaunchGrund::ok);
    PRUEF(x.t.arr.geraet_wert_start(ID, 2, 0.1f, 8.0) == LaunchGrund::ok);
    PRUEF(x.t.arr.launch_verwerfen(ID, 8.0, 3.0) == LaunchGrund::ok);
    const size_t vor = x.rec.log.size();
    x.bis(9.0);
    PRUEF(text(x.rec.log, vor).find('g') == std::string::npos);   // its value went with it
  }
  {  // 4: the transport does not touch a machine track
    Rig x;
    auto* s = bau_strom(4.0, nur({an(0.0, 60), aus(3.5, 60)}), {nur({an(0.0, 60), aus(3.5, 60)})});
    x.t.laden(bauen(s));
    PRUEF(x.t.arr.launch_start(ID, 1, 0.0, 0.0, 1, false) == LaunchGrund::ok);
    x.bis(1.0);
    PRUEF(text(x.rec.von(0)) == "n60");
    PRUEF(x.t.arr.start(0.0, 0, false, x.t.s, 0, x.t.n, x.t.k));
    PRUEF(x.rec.ts[0] == 0 && x.rec.ts[1] == 1);   // the normal track resets, the machine track does not
    x.t.lauf(x.t.s + 256);
    x.t.arr.stopp(0, x.t.s, x.t.k);
    x.t.lauf(x.t.s + 1024);
    PRUEF(x.rec.ta[0] == 0 && x.rec.aa[0] == 0);   // no abort call and no all-off for the machine track
    PRUEF(x.rec.ts[0] == 0);
    PRUEF(text(x.rec.von(0)) == "n60");   // its note was not cut: no off from the transport
    PRUEF(x.rec.aa[1] >= 1 || x.rec.ta[1] >= 1);   // the normal track got its stop
    x.bis(3.5);
    PRUEF(text(x.rec.von(0)) == "n60 o60");   // the launcher ends the note itself
    // a start that is aborted while it waits (quant: the entry lies ahead)
    PRUEF(x.t.arr.start(1000.0, 0, false, x.t.s, 0, x.t.n, x.t.k));
    x.t.arr.stopp(0, x.t.s, x.t.k);
    PRUEF(x.rec.ta[0] == 0 && x.rec.aa[0] == 0);
  }
  {  // 5: the fill row maschine/1/fill: set at once and as a course of a block
    Rig x;
    Pass p = nur({an(0.5, 60), aus(0.9, 60)});
    p.f = {an(0.5, 70), aus(0.9, 70)};
    p.hat_f = true;
    auto* s = bau_strom(2.0, p, {p});
    x.t.laden(bauen(s));
    const int r = x.t.tab.suche("maschine/1/fill");
    PRUEF(r >= 0);
    const auto fill_zeile = [&](int platz) { return x.t.tab.suche(("maschine/" + std::to_string(platz) + "/fill").c_str()); };
    PRUEF(fill_zeile(cdj::PULT_MACHINE_PLACES) >= 0 && fill_zeile(cdj::PULT_MACHINE_PLACES + 1) < 0);   // every machine place of pult.json, not the loop player
    PRUEF(x.t.tab.def(r).vorgabe == 0.0f);
    PRUEF(x.t.arr.launch_start(ID, 1, 0.0, 0.0, 1, false) == LaunchGrund::ok);
    x.bis(1.0);
    PRUEF(text(x.rec.von(0)) == "n60 o60");   // default: the normal variant
    x.t.arr.setze_sofort(r, 1.0f);
    x.bis(3.0);
    PRUEF(text(x.rec.von(0), 2) == "n70 o70");   // the pass at beat 2 plays the fill variant
    x.t.arr.setze_sofort(r, 0.0f);
    x.bis(5.0);
    PRUEF(text(x.rec.von(0), 4) == "n60 o60");
    // as a course: the block takes the last sample (the buffer goes in per block, here a constant one)
    static float eins[256];
    std::fill(eins, eins + 256, 1.0f);
    const size_t vor = x.rec.von(0).size();
    const int64_t bis_s = x.smp(7.0);
    while (x.t.s < bis_s) {
      x.t.arr.verlauf(r, eins);
      x.t.lauf(x.t.s + 256);
    }
    PRUEF(text(x.rec.von(0), vor) == "n70 o70");
  }
  {  // 7 (fix round 2, real rb sink): a live value stays through a relaunch of a cell whose kit does not carry that parameter, also across a swap with a changed device value; a parameter the kit
     // carries is the kit's again
    for (int kit_art = 0; kit_art < 2; ++kit_art) {   // 0: an empty kit (also what `perform` sends), 1: a kit that carries resonanz (3) but not cutoff (2)
      EchtRig x;
      x.t.laden(bauen_echt({lang({{2, 0.7f}}), lang(kit_art ? std::vector<std::pair<int, float>>{{3, 0.2f}} : std::vector<std::pair<int, float>>{})}, nullptr, 0.1f));
      PRUEF(x.t.arr.launch_start(ID, 1, 0.0, 0.0, 1, false) == LaunchGrund::ok);
      x.bis(1.0);
      PRUEF(x.t.arr.geraet_wert_live(ID, 3, 0.8f) == LaunchGrund::ok);   // resonanz
      PRUEF(x.t.arr.geraet_wert_live(ID, 2, 0.9f) == LaunchGrund::ok);   // cutoff
      x.bis(2.0);
      const double b0 = x.t.k.beat_at(static_cast<double>(x.t.s)) + 1.0;
      PRUEF(x.t.arr.launch_start(ID, 2, b0, 0.0, 2, false) == LaunchGrund::ok);   // the relaunch: cell 2
      x.bis(b0 + 1.0);
      const uint64_t vor = cdj::ArrRbPruefZugang::n(x.rb);
      x.t.laden(bauen_echt({lang({{2, 0.7f}}), lang(kit_art ? std::vector<std::pair<int, float>>{{3, 0.2f}} : std::vector<std::pair<int, float>>{})}, nullptr, 0.4f));   // the device value changed
      x.bis(b0 + 2.0);
      PRUEF(cdj::ArrRbPruefZugang::n(x.rb) > vor);
      const float res = rb_nach_vorgaben(x.rb, vor, "resonanz"), cut = rb_nach_vorgaben(x.rb, vor, "cutoff");
      PRUEF(cut == 0.9f);                       // cutoff: no kit carries it, the live value stays (it did jump back to the device value 0.4)
      if (kit_art == 0) PRUEF(res == 0.8f);     // empty kit: the live value of resonanz stays
      else PRUEF(res == 0.2f);                  // the kit carries resonanz: the live value is void, the kit holds
    }
  }
  {  // 8 (fix round 2, real bk sink): the same through a launch of an empty kit and a swap that changes the device value of the knob; the level after the swap is the live one (1.0 against the device 0.5)
    double e[2] = {};
    for (int live = 0; live < 2; ++live) {
      EchtRig x;
      CypherBk* h = bk_knopf9();
      x.t.laden(bauen_echt({lang({}), lang({})}, h, 0.5f));
      PRUEF(x.t.arr.launch_start(ID, 1, 0.0, 0.0, 1, false) == LaunchGrund::ok);
      x.bis(1.0);
      if (live) PRUEF(x.t.arr.geraet_wert_live(ID, 8, 1.0f) == LaunchGrund::ok);
      x.bis(2.0);
      const double b0 = x.t.k.beat_at(static_cast<double>(x.t.s)) + 1.0;
      PRUEF(x.t.arr.launch_start(ID, 2, b0, 0.0, 2, false) == LaunchGrund::ok);
      x.bis(b0 + 1.0);
      x.t.laden(bauen_echt({lang({}), lang({})}, h, 0.6f));   // the device value of knob 9 changed: the sink drops its base value, the launcher must send it again
      const size_t von = x.t.l.size() + 256 * 8;
      x.bis(b0 + 3.0);
      for (size_t i = von; i < x.t.l.size(); ++i) e[live] += static_cast<double>(x.t.l[i]) * x.t.l[i];
      cypher_bk_frei(h);
    }
    PRUEF(e[0] > 1e-3);   // positive control: the machine sounds
    // live 1.0 against the device 0.6: amplitude ratio 1.0/0.6, energy ratio (1/0.6)^2 = 2.78
    PRUEF(e[1] / e[0] > 2.5 && e[1] / e[0] < 3.1);
  }
  {  // 9 (fix round 2): a live value recorded before an unload is gone: it does not act on the same-numbered track of the next project
    Rig x;
    auto* s = bau_strom(2.0, nur({an(0.0, 60), aus(1.0, 60)}), {nur({an(0.0, 60), aus(1.0, 60)})});
    x.t.laden(bauen(s));
    PRUEF(x.t.arr.geraet_wert_live(ID, 3, 0.4f) == LaunchGrund::ok);   // recorded, not yet applied (no block ran)
    x.t.laden(nullptr);                                                // unload through the quiet path: no block between
    auto* s2 = bau_strom(2.0, nur({an(0.0, 60), aus(1.0, 60)}), {nur({an(0.0, 60), aus(1.0, 60)})});
    x.t.laden(bauen(s2));
    x.t.lauf(x.t.s + 1024);
    PRUEF(text(x.rec.log).find('g') == std::string::npos);
    // a value recorded after the load of the next project still arrives
    PRUEF(x.t.arr.geraet_wert_live(ID, 3, 0.5f) == LaunchGrund::ok);
    x.t.lauf(x.t.s + 256);
    PRUEF(text(x.rec.log) == "g3=0.50");
  }
  {  // 10 (fix round 2): after a swap that changes the device of the machine track, the kit of the held stream and the live values (parameter numbers of the old device) are not sent
    Rig x;
    auto* s = bau_strom(8.0, nur({an(0.0, 60), aus(7.5, 60)}), {nur({an(0.0, 60), aus(7.5, 60)})}, {{2, 0.7f}});
    x.t.laden(bauen(s, "rb338"));
    PRUEF(x.t.arr.launch_start(ID, 1, 0.0, 0.0, 1, false) == LaunchGrund::ok);
    x.bis(1.0);
    PRUEF(x.t.arr.geraet_wert_live(ID, 3, 0.8f) == LaunchGrund::ok);
    x.t.lauf(x.t.s + 256);
    const size_t vor = x.rec.log.size();
    auto* s2 = bau_strom(8.0, nur({an(0.0, 60), aus(7.5, 60)}), {nur({an(0.0, 60), aus(7.5, 60)})}, {{2, 0.7f}});
    x.t.laden(bauen(s2, "bk"));   // the device is another one now
    x.t.lauf(x.t.s + 512);
    PRUEF(text(x.rec.log, vor).find('g') == std::string::npos);
    // control: the same swap with the same device sends them again (case 3)
    auto* s3 = bau_strom(8.0, nur({an(0.0, 60), aus(7.5, 60)}), {nur({an(0.0, 60), aus(7.5, 60)})}, {{2, 0.7f}});
    x.t.laden(bauen(s3, "bk"));
    x.t.lauf(x.t.s + 256);
    PRUEF(text(x.rec.log, vor).find('g') == std::string::npos);   // the live value of the old device was dropped for good
  }
  {  // 6: no allocation, no lock, no sleep in the new paths (kit at a launch, live command, block start, fill row)
    if (!ALLOC_ABFANG_VERFUEGBAR) {
      std::printf("case 6 skipped (sanitizer build): allocation watcher not available\n");
    } else {
      Rig x;
      x.rec.log.reserve(1 << 16);
      Pass p = nur({an(0.5, 60), aus(1.0, 60)});
      p.f = {an(0.5, 70), aus(1.0, 70)};
      p.hat_f = true;
      auto* a = bau_strom(2.0, p, {p}, {{1, 0.3f}, {2, 0.4f}});
      auto* b = bau_strom(1.0, nur({an(0.0, 64), aus(0.5, 64)}), {nur({an(0.25, 65), aus(0.5, 65)})}, {{5, 0.5f}});
      Bau bb;
      bb.spur(1, ArrArt::intern);
      cdj::ArrSnapshot* sn = bb.fertig();
      cdj::ArrSpur& sp = sn->spur[0];
      sp.kennung = ID;
      std::snprintf(sp.kennung_text, sizeof sp.kennung_text, "m1");
      std::snprintf(sp.geraet, sizeof sp.geraet, "rb338");
      sp.maschine = 1;
      sp.n_mzellen = 2;
      sp.mzellen[0] = a;
      sp.mzellen[1] = b;
      sn->mstroeme.push_back(a);
      sn->mstroeme.push_back(b);
      x.t.laden(sn);
      const int r = x.t.tab.suche("maschine/1/fill");
      PRUEF(x.t.arr.launch_start(ID, 1, 0.0, 0.0, 1, false) == LaunchGrund::ok);
      x.bis(1.0);
      static float eins[256];
      std::fill(eins, eins + 256, 1.0f);
      long zaehler = 0;
      int64_t s = x.t.s;
      for (int i = 0; i < 400; ++i, s += 256) {
        abfang_an();
        const double b0 = x.t.k.beat_at(static_cast<double>(s));
        if (i % 20 == 3) x.t.arr.geraet_wert_live(ID, i % 7, 0.5f);
        if (i == 50) x.t.arr.launch_start(ID, 2, b0 + 0.25, 0.0, 2, false);
        if (i == 100) x.t.arr.setze_sofort(r, 1.0f);
        if (i >= 150 && i < 200) x.t.arr.verlauf(r, eins);
        if (i == 250) x.t.arr.launch_start(ID, 1, b0 - 1.0, 0.0, 4, false);   // late
        x.rec.s0 = s;
        x.t.arr.mlaunch_block(x.t.k, s, 256);
        abfang_aus();
        zaehler += abfang_zahlen().summe();
      }
      PRUEF(zaehler == 0);
      PRUEF(x.rec.log.size() >= 20);
      abfang_an();
      int* q = new int(3);
      const long gegenprobe = abfang_aus();
      delete q;
      PRUEF(gegenprobe >= 1);   // positive control
    }
  }
  PRUEF_ENDE();
}
