// Return pan (8E-6, task A): a pan lane on a RETURN strip, a pan modulator on a return and the hand override of ret/<r>/pan.
// Wire: format cypherdj-arr/3 (and /4), `returns[].auto` takes at most one `fader` and one `pan` lane (absolute, pan -1..1); `mod[].ziele[]` takes {ret, ziel: "pan", tiefe -1..1}.
// The core plays the pan lane in the slot ARR_SPUREN + r, field 1 (ARR_AUTO_PAN), with the machinery of a track pan lane (blend, hold, cursors, hand override). The return mixer reads
// the pan per sample through balance_gain (the far side fades down to silence, the centre is 0 dB on both sides).
// Measured on return 1, fed by a pre send of a constant clip (0.25) without Hall: the master left channel is 0.25 * gl, the right one 0.25 * gr.
// Cases:
//   (a) loader   a return with a fader and a pan lane loads (ret_pan, ret_pan_da), pan alone loads, /4 loads; the prescan reserve holds every lane; /2 refuses by name;
//                pan out of range, pan twice, three lanes, mute/solo/geraet, a relative pan lane are refused; a group pan lane stays refused with the old text
//   (b) envelope -1 -> +1 over 16 beats: L and R follow balance_gain of the lane; the jump form
//   (c) no leak: return 2 and the fader of return 1 are untouched
//   (d) a constant pan lane equal to the Stellwerk value changes nothing
//   (e) stop and swap blend back to the Stellwerk pan over 480 samples, linear in the pan value
//   (f) the hand: ret/1/pan is bound to slot ARR_SPUREN field 1; grip, re-enable, pickup
//   (g) a pan modulator on a return, alone and on top of a pan lane; the base value stays
//   (h) a project without a return pan lane gives the output hash taken with the code before this change
//   (i) no allocation in 2000 blocks with a pan lane and a pan modulator
// Mutations (CMakeLists.txt): ARR_RET_PAN_ALS_FADER (b red), ARR_RET_PAN_OHNE_GRIFF (f red), ARR_RET_STOPP_HART (e red).
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <memory>
#include <string>
#include <vector>

#include "arr_build.h"
#include "arr_file.h"
#include "cypherdj/arr_playback.h"
#include "check.h"
#include "measure.h"
#include "alloc_intercept.h"   // last: replaces malloc and relatives. Exactly one translation unit per program includes it.

namespace cdj {
struct ArrPruefZugang {   // friend of Arrangement: the lane buffer of a slot and field
  static const float* auto_buf(const Arrangement& a, int slot, int feld) { return a.auto_buf_[slot][feld]; }
};
}  // namespace cdj

using namespace arrtest;
using cdj::ArrArt;
using cdj::ArrAutoPunkt;
using Z = cdj::ArrPruefZugang;

namespace {
ArrAutoPunkt pt(double beat, float wert, uint8_t form = 0) { return ArrAutoPunkt{beat, wert, form}; }
constexpr int64_t V = 537;
constexpr double SPB_D = 22500.0;   // samples per beat at 128 BPM
constexpr int SLOT1 = cdj::ARR_SPUREN + 0;   // automation slot of return 1
constexpr int SLOT2 = cdj::ARR_SPUREN + 1;
constexpr int PAN = cdj::ARR_AUTO_PAN;
constexpr double X0 = 0.25;   // the return output per side at centre pan and 0 dB
double gl_von(double p) { return p > 0.0 ? 1.0 - std::min(p, 1.0) : 1.0; }
double gr_von(double p) { return p < 0.0 ? 1.0 + std::max(p, -1.0) : 1.0; }
int reg(Treiber& t, const char* pfad) {
  const int r = t.tab.suche(pfad);
  PRUEF(r >= 0);
  return r;
}
void setze(Treiber& t, const char* pfad, float w) { t.arr.setze_sofort(reg(t, pfad), w); }
void start0(Treiber& t) { t.arr.start(0.0, 0, false, 0, V, 256, t.k); }
double hoechst_abs(const std::vector<float>& v, int64_t von, int64_t bis) {
  double m = 0.0;
  for (int64_t i = von; i < bis && i < static_cast<int64_t>(v.size()); ++i) m = std::max(m, static_cast<double>(std::fabs(v[i])));
  return m;
}
uint64_t fnv(const std::vector<float>& v, uint64_t h) { return messen::fnv_vh(v, h); }
uint64_t hash_aus(const Treiber& t) {
  uint64_t h = 1469598103934665603ULL;
  for (const auto* v : {&t.l, &t.r, &t.ml, &t.mr, &t.cl, &t.cr, &t.pml, &t.pmr}) h = fnv(*v, h);
  return h;
}

// ---- modulators by hand, numbered as the reader does (test_arr_mod) ----
cdj::ArrModZiel pan_ziel(int slot, float tiefe) {
  cdj::ArrModZiel z{};
  z.art = 0;
  z.slot = static_cast<int16_t>(slot);
  z.feld = static_cast<uint8_t>(PAN);
  z.tiefe = tiefe;
  return z;
}
cdj::ArrSnapshot* mit_lfo(cdj::ArrSnapshot* s, int form, double takt, cdj::ArrModZiel z) {
  cdj::ArrMod md{};
  md.nr = 1;
  md.form = static_cast<uint8_t>(form);
  md.takt = takt;
  md.glatt_ms = 1.0f;
  md.saat = 2166136261u;
  z.puffer = 0;
  md.z[md.n++] = z;
  s->mod_feld[0].slot = z.slot;
  s->mod_feld[0].feld = z.feld;
  s->n_mod_felder = 1;
  s->mod[s->n_mod++] = md;
  return s;
}

// ---- (a) loader ---------------------------------------------------------------------------------------------------------------------------------------------------------------
void lader_faelle() {
  arrdatei::Ordner o("test_arr_auto_ret_pan");
  const std::string a = o.audio('a', 48000);
  cdj::SpeicherKonto konto(100LL << 20);
  cdj::ArrAudioCache cache(&konto, 50LL << 20, false);
  const std::string spur = "{\"nr\":1,\"art\":\"audio\",\"ausgang\":{\"art\":\"gruppe\",\"nr\":1},\"clips\":[" + o.clip("c1", 0.0, 4.0, a, 48000) + "]}";
  const auto lane = [](const char* punkte, const char* ziel = "fader", const char* extra = "") {
    return std::string("{\"ziel\":\"") + ziel + "\",\"punkte\":" + punkte + extra + "}";
  };
  const auto strang = [](int nr, const std::string& auto_liste) {
    return "{\"nr\":" + std::to_string(nr) + ",\"ausgang\":{\"art\":\"master\"}" + (auto_liste.empty() ? "" : ",\"auto\":[" + auto_liste + "]") + "}";
  };
  const std::string g1 = strang(1, "");
  int64_t nr = 500;
  std::string meldung;
  const auto grund = [&](const std::string& gruppen, const std::string& returns, const char* format, const std::string& zusatz = "") {
    ++nr;
    std::ofstream(o.pfad + "/wiedergabe-" + std::to_string(nr) + ".json") << "{\"format\":\"" << format << "\",\"nr\":" << nr << ",\"spuren\":[" << spur << "],\"gruppen\":["
                                                                           << gruppen << "],\"returns\":[" << returns << "]" << zusatz << "}";
    cdj::ArrLadeErgebnis e = cdj::lade_wiedergabe(o.pfad, nr, cache);
    meldung = e.meldung;
    if (!e.snap) std::printf("   refused: %s\n", e.meldung.c_str());
    const std::string g = e.grund + (e.snap ? "+snap" : "");
    cdj::gib_wiedergabe(e.snap.release(), cache);
    PRUEF(cache.eintraege() == 0 && konto.gesperrt() == 0);
    return g;
  };
  const char* V3 = "cypherdj-arr/3";
  const std::string fader = lane("[[0,-200,0],[16,0,0]]"), pan = lane("[[0,-1,0],[16,1,0]]", "pan");
  {  // lader_ret_pan_ok: return 3 with a fader and a pan lane; the pointer check over track, return fader, return pan and group lanes (the prescan reserve)
    ++nr;
    const std::string sp = "{\"nr\":1,\"art\":\"audio\",\"ausgang\":{\"art\":\"gruppe\",\"nr\":1},\"clips\":[" + o.clip("c1", 0.0, 4.0, a, 48000) + "],\"auto\":[" +
                           lane("[[0,0,0],[4,-6,0],[8,-12,0]]") + "," + lane("[[0,-0.5,0],[8,0.5,0]]", "pan") + "]}";
    std::ofstream(o.pfad + "/wiedergabe-" + std::to_string(nr) + ".json")
        << "{\"format\":\"cypherdj-arr/3\",\"nr\":" << nr << ",\"spuren\":[" << sp << "],\"gruppen\":[" << strang(1, lane("[[0,-3,0],[2,-9,2]]")) << "],\"returns\":["
        << strang(1, "") << "," << strang(3, fader + "," + lane("[[0,-1,0],[8,0.25,2],[16,1,0]]", "pan")) << "," << strang(4, pan) << "]}";
    cdj::ArrLadeErgebnis e = cdj::lade_wiedergabe(o.pfad, nr, cache);
    if (!e.snap) std::printf("lader_ret_pan_ok: %s %s\n", e.grund.c_str(), e.meldung.c_str());
    PRUEF(e.snap && e.grund.empty());
    if (e.snap) {
      const cdj::ArrSnapshot& s = *e.snap;
      PRUEF(s.ret_fader_da[2] && s.ret_pan_da[2] && !s.ret_fader_da[3] && s.ret_pan_da[3] && !s.ret_pan_da[0] && !s.ret_fader_da[0]);
      PRUEF(s.ret_pan[2].ziel == PAN && !s.ret_pan[2].relativ && s.ret_pan[2].n == 3 && s.ret_fader[2].ziel == cdj::ARR_AUTO_FADER && s.ret_fader[2].n == 2);
      if (s.ret_pan[2].n == 3) PRUEF(s.ret_pan[2].p[0].wert == -1.0f && s.ret_pan[2].p[1].wert == 0.25f && s.ret_pan[2].p[1].form == 2 && s.ret_pan[2].p[2].wert == 1.0f);
      PRUEF(s.n_auto_lanes == 2 + 1 + 3);   // track 2, group 1, return 3 two, return 4 one
      const cdj::ArrAutoPunkt* p0 = s.auto_punkte.data();
      const cdj::ArrAutoPunkt* p1 = p0 + s.auto_punkte.size();
      const auto drin = [&](const cdj::ArrAutoLane& l) { return l.n > 0 && l.p >= p0 && l.p + l.n <= p1; };
      PRUEF(s.auto_punkte.capacity() == s.auto_punkte.size() && s.auto_punkte.size() == 3 + 2 + 2 + 2 + 3 + 2);
      PRUEF(drin(s.spur[0].auto_lanes[0]) && drin(s.spur[0].auto_lanes[1]) && drin(s.grp_fader[0]) && drin(s.ret_fader[2]) && drin(s.ret_pan[2]) && drin(s.ret_pan[3]));
    }
    cdj::gib_wiedergabe(e.snap.release(), cache);
  }
  PRUEF(grund(g1, strang(1, pan), V3) == "+snap");                                          // pan alone
  PRUEF(grund(g1, strang(1, pan + "," + fader), V3) == "+snap");                            // either order
  PRUEF(grund("{\"nr\":1,\"ausgang\":{\"art\":\"dj\",\"nr\":1}}", "{\"nr\":1,\"ausgang\":{\"art\":\"dj\",\"nr\":1},\"auto\":[" + pan + "]}", "cypherdj-arr/4",
              ",\"live\":true") == "+snap");   // /4: a live return (into a DJ output) takes it too
  PRUEF(grund(g1, strang(1, pan), "cypherdj-arr/2") == "format");
  PRUEF(meldung.find("returns[0].auto exists only in cypherdj-arr/3") != std::string::npos);
  PRUEF(grund(g1, strang(1, lane("[[0,1.5,0]]", "pan")), V3) == "format");                 // outside -1..1
  PRUEF(grund(g1, strang(1, lane("[[0,-1,0]]", "pan")), V3) == "+snap");                   // the edge is fine
  PRUEF(grund(g1, strang(1, pan + "," + pan), V3) == "format");
  PRUEF(meldung.find("returns[nr 1].auto[1].ziel pan twice on one return") != std::string::npos);
  PRUEF(grund(g1, strang(1, fader + "," + fader), V3) == "format");
  PRUEF(meldung.find("returns[nr 1].auto[1].ziel fader twice on one return") != std::string::npos);
  PRUEF(grund(g1, strang(1, fader + "," + pan + "," + pan), V3) == "format");
  PRUEF(meldung.find("returns[nr 1].auto: one fader and one pan lane per return") != std::string::npos);
  for (const char* z : {"mute", "solo", "geraet.cutoff"}) {
    PRUEF(grund(g1, strang(1, lane("[[0,0,2]]", z)), V3) == "format");
    PRUEF(meldung.find(std::string("returns[nr 1].auto[0].ziel ") + z + ": a return takes a fader or pan lane only") != std::string::npos);
  }
  PRUEF(grund(g1, strang(1, lane("[[0,0,0]]", "pan", ",\"relativ\":true")), V3) == "format");
  PRUEF(meldung.find("returns[nr 1].auto[0].a return pan lane is absolute (no relative lane)") != std::string::npos);
  PRUEF(grund(g1, strang(1, lane("[[0,0,0]]", "fader", ",\"relativ\":true")), V3) == "format");
  PRUEF(meldung.find("returns[nr 1].auto[0].a return fader lane is absolute (no relative lane)") != std::string::npos);   // byte-equal to the old text
  // a group pan lane stays refused, with the old text
  PRUEF(grund(strang(1, lane("[[0,0,0]]", "pan")), "", V3) == "format");
  PRUEF(meldung.find("gruppen[nr 1].auto[0].ziel pan: a group takes a fader lane only") != std::string::npos);
  PRUEF(grund(strang(1, fader + "," + fader), "", V3) == "format");
  PRUEF(meldung.find("gruppen[nr 1].auto: one fader lane per group") != std::string::npos);
}

// ---- core cases ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// track 1 plays a constant 0.25 into return 1 over a pre send (the direct path is silent), no Hall unless `hall`. `lane` the pan lane of return 1, `fader` its fader lane.
// With `r2` track 2 plays into return 2 the same way.
cdj::ArrSnapshot* ret_projekt(const cdj::ArrAudio* a, const std::vector<ArrAutoPunkt>& lane, int64_t nr = 1, bool r2 = false, const std::vector<ArrAutoPunkt>& fader = {}) {
  Bau b(nr);
  b.spur(1, ArrArt::audio).clip(1, "c1", 0.0, 40.0, a).ret(1);
  if (r2) b.spur(2, ArrArt::audio).clip(2, "c2", 0.0, 40.0, a).ret(2);
  if (!lane.empty()) b.ret_lane(1, lane, PAN);
  if (!fader.empty()) b.ret_lane(1, fader);
  cdj::ArrSnapshot* s = b.fertig();
  s->ret_pre[0] = true;
  s->ret_pre[1] = true;
  return s;
}
void ret_aufbau(Treiber& t, float pan = 0.0f, bool hall = false) {
  setze(t, "spur/1/fader", -200.0f);
  setze(t, "spur/1/send/1", 0.0f);
  setze(t, "spur/2/fader", -200.0f);
  setze(t, "spur/2/send/2", 0.0f);
  setze(t, "ret/1/fader", 0.0f);
  setze(t, "ret/1/pan", pan);
  for (const char* p : {"ret/1/hall/an", "ret/2/hall/an"}) setze(t, p, hall ? 1.0f : 0.0f);
}
std::unique_ptr<Treiber> lauf_ret(const cdj::ArrAudio* a, const std::vector<ArrAutoPunkt>& lane, int64_t bis, float pan = 0.0f) {
  auto t = std::make_unique<Treiber>();
  ret_aufbau(*t, pan);
  t->laden(ret_projekt(a, lane));
  start0(*t);
  t->lauf(bis);
  return t;
}

// (h) a project with returns and NO return pan lane: Stellwerk pan on both returns, a Stellwerk course on ret/2/pan, a return fader lane, a track pan lane.
// The hash was taken with the code BEFORE this change (int-0112 @ 575ca11a5) and is pinned here.
uint64_t szenario_ohne_pan_lane(const cdj::ArrAudio* a, const cdj::ArrAudio* sin, bool mit_tausch) {
  auto tp = std::make_unique<Treiber>();
  Treiber& t = *tp;
  auto bauen = [&](int64_t nr) {
    Bau b(nr);
    b.spur(1, ArrArt::audio).clip(1, "c1", 0.0, 20.0, a).spur(2, ArrArt::audio).clip(2, "c2", 0.0, 20.0, sin).ret(1).ret(2);
    b.lane(2, {pt(0.0, -0.5f), pt(12.0, 0.7f)}, cdj::ARR_AUTO_PAN);
    b.ret_lane(1, {pt(0.0, -3.0f), pt(10.0, -12.0f)});
    cdj::ArrSnapshot* s = b.fertig();
    s->ret_pre[0] = true;
    return s;
  };
  setze(t, "spur/1/fader", -200.0f);
  setze(t, "spur/1/send/1", 0.0f);
  setze(t, "spur/2/send/2", -6.0f);
  setze(t, "ret/1/pan", -0.5f);
  setze(t, "ret/2/pan", 0.25f);
  setze(t, "ret/1/hall/an", 0.0f);
  static float kurs[cdj::ARR_BLOCK];
  const int r_p = reg(t, "ret/2/pan");
  t.vor_block = [&](int64_t s) {   // a Stellwerk course on ret/2/pan in some blocks: the return loop reads pa.vl per sample there
    if (s < 60000 || s >= 90000) return;
    for (int i = 0; i < t.n; ++i) kurs[i] = 0.25f - 0.9f * static_cast<float>((s + i - 60000) / 30000.0);
    t.arr.verlauf(r_p, kurs);
  };
  t.laden(bauen(1));
  start0(t);
  t.lauf(40000);
  if (mit_tausch) t.laden(bauen(2));
  t.lauf(120000);
  t.arr.stopp(0, t.s, t.k);
  t.lauf(t.s + 20000);
  return hash_aus(t);
}
// Re-pinned 2026-12-22 (ADR 053, balance pan law on tracks). Old against new build: without the track pan lane and the pre send every output sample is sqrt(2) times
// the old one (to 2e-7 of the peak with the Hall of return 2 off; 2e-5 with it on, rounding in its feedback), nothing else moved.
constexpr uint64_t HASH_OHNE_PAN_LANE_VOR = 0x0cf1a5da764d089bULL;
constexpr uint64_t HASH_OHNE_PAN_LANE_VOR_TAUSCH = 0xeabed31d60900703ULL;

void kern_faelle() {
  auto a = Audio::gleich(1200000, 0.25f);
  {  // (b) ret_pan_huellkurve: -1 -> +1 over 16 beats; at every checked sample L and R are X0 * balance_gain(lane value)
    auto t = lauf_ret(&a->a, {pt(0.0, -1.0f), pt(16.0, 1.0f)}, 500000);
    const int64_t s0 = t->arr.zustand(t->k, t->s).ursprung_sample;
    double schlimmst = 0.0;
    for (double b : {1.0, 4.0, 8.0, 12.0, 15.0}) {
      const int64_t sm = s0 + static_cast<int64_t>(b * SPB_D);
      const double p = -1.0 + b / 8.0;
      schlimmst = std::max({schlimmst, std::fabs(t->l[sm] / X0 - gl_von(p)), std::fabs(t->r[sm] / X0 - gr_von(p))});
    }
    std::printf("b: largest deviation of L/R from balance_gain(lane) %.5f\n", schlimmst);
    PRUEF(schlimmst <= 2e-3);
    PRUEF_NAH(t->l[s0 + static_cast<int64_t>(1 * SPB_D)] / X0, 1.0, 1e-6);    // left of centre: L full, R falls
    PRUEF_NAH(t->r[s0 + static_cast<int64_t>(15 * SPB_D)] / X0, 1.0, 1e-6);   // right of centre: R full
    PRUEF_NAH(t->l[s0 + static_cast<int64_t>(17 * SPB_D)] / X0, 0.0, 1e-6);   // after the last point: hard right, L silent
    PRUEF(std::fabs(t->r[s0 + 100]) < 0.01);                                     // the start: hard left, R about silent
  }
  {  // (b) ret_pan_sprung_form
    auto t = lauf_ret(&a->a, {pt(0.0, -0.5f), pt(8.0, -0.5f), pt(8.0, 0.6f, 2), pt(16.0, 0.6f)}, 500000);
    const int64_t s0 = t->arr.zustand(t->k, t->s).ursprung_sample, s8 = s0 + static_cast<int64_t>(8 * SPB_D);
    PRUEF_NAH(t->r[s8 - 1] / X0, 0.5, 1e-5);
    PRUEF_NAH(t->l[s8 - 1] / X0, 1.0, 1e-5);
    PRUEF_NAH(t->l[s8] / X0, 0.4, 1e-5);
    PRUEF_NAH(t->r[s8] / X0, 1.0, 1e-5);
    PRUEF_NAH(t->l[s0 + static_cast<int64_t>(12 * SPB_D)] / X0, 0.4, 1e-5);
  }
  {  // (c) ret_pan_kein_leck: a constant lane at +1 on return 1 equals the Stellwerk pan +1 bit for bit, next to return 2 (centre); return 2 and the fader slot of return 1 never play
    auto u = std::make_unique<Treiber>();
    ret_aufbau(*u, 0.0f);
    u->laden(ret_projekt(&a->a, {pt(0.0, 1.0f), pt(16.0, 1.0f)}, 1, true));
    start0(*u);
    u->lauf(300000);
    auto w = std::make_unique<Treiber>();
    ret_aufbau(*w, 1.0f);
    w->laden(ret_projekt(&a->a, {}, 1, true));
    start0(*w);
    w->lauf(300000);
    double d = 0.0;
    for (int64_t i = 0; i < 300000; ++i) d = std::max({d, static_cast<double>(std::fabs(u->l[i] - w->l[i])), static_cast<double>(std::fabs(u->r[i] - w->r[i]))});
    PRUEF(d < 1e-6);
    PRUEF_NAH(u->l[200000], X0, 1e-6);         // L: return 2 only (centre, 0 dB)
    PRUEF_NAH(u->r[200000], 2.0 * X0, 1e-6);   // R: both returns, return 1 at full level (its fader untouched)
    PRUEF(!u->arr.auto_gespielt(SLOT2, PAN) && !u->arr.auto_gespielt(SLOT1, cdj::ARR_AUTO_FADER) && u->arr.auto_gespielt(SLOT1, PAN));
  }
  {  // (d) ret_pan_lane_gleich_stellwerk
    auto ohne = lauf_ret(&a->a, {}, 200000, -0.3f);
    auto mit = lauf_ret(&a->a, {pt(0.0, -0.3f), pt(100.0, -0.3f)}, 200000, -0.3f);
    double d = 0.0;
    for (int64_t i = 0; i < 200000; ++i) d = std::max({d, static_cast<double>(std::fabs(ohne->l[i] - mit->l[i])), static_cast<double>(std::fabs(ohne->r[i] - mit->r[i]))});
    PRUEF(d < 1e-6);
    PRUEF(std::fabs(mit->r[150000]) > 0.1);
  }
  {  // (h) ret_pan_ohne_lane_unveraendert
    auto s = Audio::sinus(600000, 220.0, 0.3f);
    auto a2 = Audio::gleich(600000, 0.25f);
    const uint64_t h = szenario_ohne_pan_lane(&a2->a, &s->a, false), h2 = szenario_ohne_pan_lane(&a2->a, &s->a, true);
    std::printf("h: without a return pan lane: hash %016llx, with swap %016llx\n", static_cast<unsigned long long>(h), static_cast<unsigned long long>(h2));
    PRUEF(h == HASH_OHNE_PAN_LANE_VOR);
    PRUEF(h2 == HASH_OHNE_PAN_LANE_VOR_TAUSCH);
  }
  {  // (e) ret_pan_stop: lane -0.8, Stellwerk +0.4, Hall on (the tail rings on through the return pan). The lane buffer of the pan field runs from -0.8 to +0.4 in 480 samples,
     // linear in the pan value; the audio before equals the -0.8 reference, after the blend the +0.4 reference bit for bit
    auto lauf = [&](const std::vector<ArrAutoPunkt>& lane, float pan, std::vector<float>* buf, int64_t& halt) {
      auto t = std::make_unique<Treiber>();
      ret_aufbau(*t, pan, true);
      t->laden(ret_projekt(&a->a, lane));
      start0(*t);
      float b[6][cdj::ARR_BLOCK];
      halt = -1;
      while (t->s < 150000) {
        if (halt < 0 && t->s >= 120000) {
          halt = t->s + 64;
          t->arr.stopp(0, halt, t->k);
        }
        for (auto& x : b) std::fill(x, x + t->n, 0.0f);
        t->arr.block(t->k, t->s, t->n, b[0], b[1], b[2], b[3], b[4], b[5]);
        t->l.insert(t->l.end(), b[0], b[0] + t->n);
        t->r.insert(t->r.end(), b[1], b[1] + t->n);
        if (buf) buf->insert(buf->end(), Z::auto_buf(t->arr, SLOT1, PAN), Z::auto_buf(t->arr, SLOT1, PAN) + t->n);
        t->s += t->n;
      }
      return t;
    };
    std::vector<float> buf;
    int64_t halt = 0, h2 = 0, h3 = 0;
    auto lane = lauf({pt(0.0, -0.8f), pt(100.0, -0.8f)}, 0.4f, &buf, halt);
    auto r8 = lauf({}, -0.8f, nullptr, h2);
    auto r4 = lauf({}, 0.4f, nullptr, h3);
    PRUEF(halt == h2 && halt == h3);
    PRUEF_NAH(buf[halt - 1], -0.8, 1e-6);
    double groesster = 0.0;
    for (int64_t x = halt; x < halt + 600; ++x) groesster = std::max(groesster, std::fabs(static_cast<double>(buf[x]) - buf[x - 1]));
    std::printf("e: stop blend, largest pan step %.6f (linear step %.6f)\n", groesster, 1.2 / 480.0);
    PRUEF(groesster <= 1.2 / 480.0 + 1e-5);
    for (int j : {0, 119, 239, 359, 478}) PRUEF_NAH(buf[halt + j], -0.8 + 1.2 * (j + 1) / 480.0, 1e-4);
    double d_vor = 0.0, d_nach = 0.0;
    for (int64_t i = 60000; i < halt; ++i) d_vor = std::max({d_vor, static_cast<double>(std::fabs(lane->l[i] - r8->l[i])), static_cast<double>(std::fabs(lane->r[i] - r8->r[i]))});
    for (int64_t i = halt + 600; i < halt + 20000; ++i) d_nach = std::max({d_nach, static_cast<double>(std::fabs(lane->l[i] - r4->l[i])), static_cast<double>(std::fabs(lane->r[i] - r4->r[i]))});
    PRUEF(d_vor < 1e-6);
    PRUEF(d_nach < 1e-6);
    PRUEF(hoechst_abs(r4->r, halt + 600, halt + 3000) > 0.005);   // positive control: the tail rings on, the pan is audible on it
    PRUEF_NAH(lane->arr.wert(cdj::ARR_RET0 + 0, PAN), 0.4, 1e-6);   // the base value stayed the Stellwerk value
  }
  {  // (e) ret_pan_tausch_ohne_klick: a swap to the project without the lane while it plays: blend to the Stellwerk pan, no jump, then equal to the reference
    auto lauf = [&](const std::vector<ArrAutoPunkt>& lane, float pan) {
      auto t = std::make_unique<Treiber>();
      ret_aufbau(*t, pan);
      t->laden(ret_projekt(&a->a, lane, 1));
      start0(*t);
      t->lauf(60000);
      t->laden(ret_projekt(&a->a, {}, 2));
      t->lauf(120000);
      return t;
    };
    auto lane = lauf({pt(0.0, 0.9f), pt(100.0, 0.9f)}, -0.2f);
    auto ref = lauf({}, -0.2f);
    const int64_t tausch_s = ((60000 + 255) / 256) * 256;
    double d_nach = 0.0, st = 0.0;
    for (int64_t i = tausch_s + 1500; i < 110000; ++i) d_nach = std::max({d_nach, static_cast<double>(std::fabs(lane->l[i] - ref->l[i])), static_cast<double>(std::fabs(lane->r[i] - ref->r[i]))});
    for (int64_t i = tausch_s - 50; i < tausch_s + 1500; ++i) st = std::max({st, std::fabs(static_cast<double>(lane->l[i + 1] - lane->l[i])), std::fabs(static_cast<double>(lane->r[i + 1] - lane->r[i]))});
    std::printf("e: swap, largest sample step %.6f (linear blend step %.6f)\n", st, X0 * 1.1 / 480.0);
    PRUEF(d_nach < 1e-6);
    PRUEF(st <= 1.5 * X0 * 1.1 / 480.0);
    PRUEF_NAH(lane->l[tausch_s - 10] / X0, 0.1, 1e-5);   // positive control: the lane played before the swap
  }
}

// ---- (f) the hand -------------------------------------------------------------------------------------------------------------------------------------------------------------
struct Szene {
  std::unique_ptr<Audio> au = Audio::gleich(1200000, 0.25f);
  Treiber t;
  float hand[cdj::ARR_BLOCK];   // the Stellwerk course of ret/1/pan
  int r;
  explicit Szene(std::vector<ArrAutoPunkt> lane) {
    r = t.tab.suche("ret/1/pan");
    PRUEF(r >= 0);
    ret_aufbau(t);
    t.laden(ret_projekt(&au->a, lane));
  }
  void starten() { PRUEF(t.arr.start(0.0, 0, false, 0, V, 256, t.k)); }
  int64_t start_sample() { return t.arr.zustand(t.k, t.s).ursprung_sample; }
  void hand_setzen(float v) {
    std::fill(hand, hand + cdj::ARR_BLOCK, v);
    t.arr.verlauf(r, hand);
  }
  int64_t block_bei(double beat) { return (static_cast<int64_t>(start_sample() + beat * SPB_D) / 256 + 1) * 256; }
  template <class F> void lauf(int64_t bis, F&& vor) {
    t.vor_block = [&](int64_t s0) { vor(s0); };
    t.lauf(bis);
    t.vor_block = nullptr;
  }
  void lauf(int64_t bis) { t.lauf(bis); }
  double gl(int64_t s) const { return t.l[static_cast<size_t>(s)] / X0; }
};

void hand_faelle() {
  const std::vector<ArrAutoPunkt> LANE{pt(0, 0.f), pt(16, 1.f)};   // right of centre: gl = 1 - p, linear in the pan value
  constexpr float H = 0.8f;
  const auto lane_p = [](Szene& z, int64_t s) { return static_cast<double>(s - z.start_sample()) / SPB_D / 16.0; };
  {  // binding and pickup
    Szene z(LANE);
    PRUEF(z.t.arr.auto_regler(SLOT1, PAN) == z.r);
    PRUEF(z.t.arr.auto_regler(SLOT1, cdj::ARR_AUTO_FADER) == z.t.tab.suche("ret/1/fader"));
    PRUEF(z.t.arr.auto_regler(cdj::ARR_SPUREN + 7, PAN) == z.t.tab.suche("ret/8/pan"));
    for (int f : {2, 3}) PRUEF(z.t.arr.auto_regler(SLOT1, f) == -1);
    PRUEF(z.t.arr.auto_regler(cdj::ARR_AUTO_GRP0, PAN) == -1);   // a group pan is not bound
    z.starten();
    z.lauf(z.block_bei(6.0));
    float w = 99.0f;
    PRUEF(z.t.arr.auto_gespielt(SLOT1, PAN));
    PRUEF(z.t.arr.auto_lane_wert(z.r, w));
    PRUEF(w > 0.3f && w < 0.45f);
    PRUEF(!z.t.arr.auto_lane_wert(z.r, w));   // once per override start
  }
  {  // grip in the middle of a block: the lane up to the grip sample, the 480 blend to the hand value (linear in the pan, so in gl), then the hand
    Szene z(LANE);
    z.starten();
    const int64_t G = z.block_bei(6.0), sg = G + 100;
    bool ok = false;
    z.lauf(G + 8000, [&](int64_t s0) {
      if (s0 != G) return;
      z.hand_setzen(H);
      ok = z.t.arr.auto_uebersteuern(SLOT1, PAN, true, sg);
    });
    PRUEF(ok && z.t.arr.auto_uebersteuert(SLOT1, PAN));
    for (int64_t s = sg - 600; s < sg; s += 7) PRUEF_NAH(z.gl(s), 1.0 - lane_p(z, s), 2e-3);
    const double g0 = z.gl(sg - 1), gh = 1.0 - H;
    for (int j = 0; j < 480; ++j) PRUEF_NAH(z.gl(sg + j), g0 + (gh - g0) * (j + 1) / 480.0, 2e-4);
    for (int64_t s = sg + 480; s < sg + 4000; ++s) PRUEF_NAH(z.gl(s), gh, 1e-6);
    PRUEF(!z.t.arr.auto_uebersteuern(SLOT1, 2, true, sg));   // mute of a return has no lane
  }
  {  // re-enable: back to the lane over 480 samples, then exactly the lane; "all back" releases too
    Szene z(LANE), ref(LANE);
    z.starten();
    ref.starten();
    const int64_t G = z.block_bei(4.0), sg = G + 100, R = z.block_bei(8.0), sr = R + 37;
    z.lauf(R + 12000, [&](int64_t s0) {
      if (s0 == G) {
        z.hand_setzen(H);
        PRUEF(z.t.arr.auto_uebersteuern(SLOT1, PAN, true, sg));
      }
      if (s0 == R) PRUEF(z.t.arr.auto_uebersteuern(SLOT1, PAN, false, sr));
    });
    ref.lauf(R + 12000);
    PRUEF(!z.t.arr.auto_uebersteuert(SLOT1, PAN));
    for (int64_t s = sr - 300; s < sr; ++s) PRUEF_NAH(z.gl(s), 1.0 - H, 1e-6);
    for (int j = 0; j < 480; ++j) PRUEF_NAH(z.gl(sr + j), (1.0 - H) + (ref.gl(sr + j) - (1.0 - H)) * (j + 1) / 480.0, 2e-3);
    for (int64_t s = sr + 520; s < sr + 6000; ++s) PRUEF_NAH(z.gl(s), ref.gl(s), 1e-4);   // the hold window of a pan lane may sit elsewhere after the re-enable
    Szene e(LANE);
    e.starten();
    const int64_t G2 = e.block_bei(4.0);
    e.lauf(G2 + 512, [&](int64_t s0) {
      if (s0 != G2) return;
      e.hand_setzen(H);
      PRUEF(e.t.arr.auto_uebersteuern(SLOT1, PAN, true, G2 + 10));
    });
    PRUEF(e.t.arr.auto_uebersteuert(SLOT1, PAN));
    e.t.arr.auto_alle_freigeben(e.t.s);
    PRUEF(!e.t.arr.auto_uebersteuert(SLOT1, PAN));
  }
}

// ---- (g) modulator --------------------------------------------------------------------------------------------------------------------------------------------------------------
void mod_faelle() {
  auto a = Audio::gleich(1200000, 0.25f);
  {  // a square LFO (takt 4) of depth 0.5 on the pan of return 1, base 0.8: plays 1.0 (clamped) and 0.3; L follows; the base stays 0.8
    Treiber t;
    ret_aufbau(t, 0.8f);
    t.laden(mit_lfo(ret_projekt(&a->a, {}), 3, 4.0, pan_ziel(SLOT1, 0.5f)));
    start0(t);
    std::vector<float> buf;
    float b[6][cdj::ARR_BLOCK];
    while (t.s < 140000) {
      for (auto& x : b) std::fill(x, x + t.n, 0.0f);
      t.arr.block(t.k, t.s, t.n, b[0], b[1], b[2], b[3], b[4], b[5]);
      t.l.insert(t.l.end(), b[0], b[0] + t.n);
      t.r.insert(t.r.end(), b[1], b[1] + t.n);
      buf.insert(buf.end(), Z::auto_buf(t.arr, SLOT1, PAN), Z::auto_buf(t.arr, SLOT1, PAN) + t.n);
      t.s += t.n;
    }
    const int64_t s0 = t.arr.zustand(t.k, t.s).ursprung_sample;
    const int64_t b1 = s0 + static_cast<int64_t>(1.0 * SPB_D), b3 = s0 + static_cast<int64_t>(3.0 * SPB_D);
    std::printf("g: modulator alone, pan at beat 1 %.4f, at beat 3 %.4f\n", buf[b1], buf[b3]);
    PRUEF_NAH(buf[b1], 1.0, 1e-6);
    PRUEF_NAH(buf[b3], 0.3, 1e-4);
    PRUEF_NAH(t.l[b1] / X0, 0.0, 1e-6);
    PRUEF_NAH(t.l[b3] / X0, 0.7, 1e-4);
    float hoechst = -2.0f, tiefst = 2.0f;
    for (int64_t s = s0; s < s0 + static_cast<int64_t>(5 * SPB_D); ++s) hoechst = std::max(hoechst, buf[s]), tiefst = std::min(tiefst, buf[s]);
    PRUEF(hoechst <= 1.0f && tiefst >= 0.3f - 1e-4f);
    PRUEF_NAH(t.arr.wert(cdj::ARR_RET0 + 0, PAN), 0.8, 1e-6);
  }
  {  // on top of a pan lane (constant 0.2, Stellwerk -0.6): the offset adds after the lane: 0.7 and -0.3; the base stays -0.6
    Treiber t;
    ret_aufbau(t, -0.6f);
    t.laden(mit_lfo(ret_projekt(&a->a, {pt(0.0, 0.2f), pt(100.0, 0.2f)}), 3, 4.0, pan_ziel(SLOT1, 0.5f)));
    start0(t);
    t.lauf(140000);
    const int64_t s0 = t.arr.zustand(t.k, t.s).ursprung_sample;
    const int64_t b1 = s0 + static_cast<int64_t>(1.0 * SPB_D), b3 = s0 + static_cast<int64_t>(3.0 * SPB_D);
    PRUEF_NAH(t.l[b1] / X0, 0.3, 1e-4);   // pan 0.7
    PRUEF_NAH(t.r[b3] / X0, 0.7, 1e-4);   // pan -0.3
    PRUEF_NAH(t.arr.wert(cdj::ARR_RET0 + 0, PAN), -0.6, 1e-6);
  }
}

// ---- (i) no allocation ----------------------------------------------------------------------------------------------------------------------------------------------------------
void alloc_fall() {
  auto a = Audio::gleich(1200000, 0.25f);
  auto tp = std::make_unique<Treiber>();
  Treiber& t = *tp;
  ret_aufbau(t, 0.1f, true);
  cdj::ArrSnapshot* s0 = mit_lfo(ret_projekt(&a->a, {pt(0.0, -1.0f), pt(8.0, 1.0f), pt(16.0, -0.2f, 1)}, 1, true, {pt(0.0, -6.0f), pt(8.0, 0.0f)}), 0, 2.0, pan_ziel(SLOT1, 0.3f));
  cdj::ArrSnapshot* s1 = mit_lfo(ret_projekt(&a->a, {pt(0.0, 0.5f), pt(8.0, -0.5f)}, 2, true), 1, 1.0, pan_ziel(SLOT1, -0.4f));
  cdj::ArrSnapshot* s2 = ret_projekt(&a->a, {}, 3, true);
  t.laden(s0);
  start0(t);
  t.lauf(20000);
  float bf[6][cdj::ARR_BLOCK];
  int64_t s = t.s;
  std::vector<const cdj::ArrSnapshot*> alt;
  alt.reserve(4);
  int gespielt = 0;
  abfang_an();
  for (int blk = 0; blk < 2000; ++blk) {
    if (blk == 700) alt.push_back(t.arr.tausche(s1, s, t.k));
    if (blk == 1300) alt.push_back(t.arr.tausche(s2, s, t.k));
    for (auto& x : bf) std::fill(x, x + 256, 0.0f);
    t.arr.block(t.k, s, 256, bf[0], bf[1], bf[2], bf[3], bf[4], bf[5]);
    gespielt += t.arr.auto_gespielt(SLOT1, PAN) ? 1 : 0;
    s += 256;
  }
  const long im_fenster = abfang_aus();
  std::printf("i: allocations in 2000 blocks = %ld, blocks with the pan lane %d\n", im_fenster, gespielt);
  PRUEF(gespielt > 1200);
  if (ALLOC_ABFANG_VERFUEGBAR) PRUEF(im_fenster == 0);
  for (const cdj::ArrSnapshot* x : alt) delete x;
}
}  // namespace

int main() {
  lader_faelle();
  kern_faelle();
  hand_faelle();
  mod_faelle();
  alloc_fall();
  PRUEF_ENDE();
}
