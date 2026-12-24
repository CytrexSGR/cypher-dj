// Group fader automation (W2-K1, task A): a fader lane on a GROUP strip.
// Wire: format cypherdj-arr/3, `gruppen[].auto = [{"ziel":"fader","punkte":[[beat, dB, form],...]}]`, absolute, one lane per group, only the fader (as a return).
// The core plays it in the automation slot ARR_AUTO_GRP0 + g with the same machinery as a track or return fader lane (blend, step hold, look-ahead, cursors, hand override);
// while it plays it wins over the Stellwerk row grp/<g>/fader. The group post sends use the same gain, so they follow the lane.
// Cases:
//   (a) loader   /3 loads a group lane (grp_fader_da, points, n_auto_lanes); /2 with gruppen[].auto is refused; two lanes, ziel pan, relativ are refused; the texts name the
//                group, the return texts stay byte-equal; pm.auto stays refused; the points of track, return and group lanes all sit inside auto_punkte (the prescan
//                counted the group points before the reserve, nothing moved); a too long group lane is zu_gross
//   (b) envelope -200 -> 0 dB on group 1 fed by two tracks, against the expected curve and against a track lane with the same points; the jump form; the post send follows the lane
//   (c) no leak: the lane of group 1 leaves group 2 and return 1 untouched
//   (d) a constant lane equal to the Stellwerk value changes nothing
//   (e) stop and swap give the group back to the Stellwerk row over the 480 blend, without a click
//   (f) the hand: the regulator grp/1/fader is bound to slot ARR_AUTO_GRP0, grip, re-enable and "all back" on that slot; the pickup value comes from the lane
//   (g) no allocation in 2000 blocks with group lanes and swaps
//   (h) a project without a group lane gives the output hash taken with the code before the group slots
// Mutation (CMakeLists.txt): ARR_GRP_FADER_SLOT_VERSATZ (b red): a group reads the lane of the next group.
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
struct ArrPruefZugang {   // friend of Arrangement: the lane buffer of a slot
  static const float* auto_buf(const Arrangement& a, int slot, int feld = 0) { return a.auto_buf_[slot][feld]; }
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
constexpr int SLOT1 = cdj::ARR_AUTO_GRP0 + 0;   // automation slot of group 1
constexpr int SLOT2 = cdj::ARR_AUTO_GRP0 + 1;
double db_von(double x) { return 20.0 * std::log10(std::max(x, 1e-12)); }
double lin_db(double db) { return db <= -120.0 ? 0.0 : std::pow(10.0, db / 20.0); }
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

// ---- (a) loader ---------------------------------------------------------------------------------------------------------------------------------------------------------------
void lader_faelle() {
  arrdatei::Ordner o("test_arr_auto_gruppe");
  const std::string a = o.audio('a', 48000);
  cdj::SpeicherKonto konto(100LL << 20);
  cdj::ArrAudioCache cache(&konto, 50LL << 20, false);
  const std::string spur = "{\"nr\":1,\"art\":\"audio\",\"ausgang\":{\"art\":\"gruppe\",\"nr\":1},\"clips\":[" + o.clip("c1", 0.0, 4.0, a, 48000) + "]}";
  const auto lane = [](const char* punkte, const char* ziel = "fader", const char* extra = "") {
    return std::string("{\"ziel\":\"") + ziel + "\",\"punkte\":" + punkte + extra + "}";
  };
  const auto grp = [](int nr, const std::string& auto_liste) {
    return "{\"nr\":" + std::to_string(nr) + ",\"ausgang\":{\"art\":\"master\"}" + (auto_liste.empty() ? "" : ",\"auto\":[" + auto_liste + "]") + "}";
  };
  const auto ret = [](int nr, const std::string& auto_liste) {
    return "{\"nr\":" + std::to_string(nr) + ",\"ausgang\":{\"art\":\"master\"}" + (auto_liste.empty() ? "" : ",\"auto\":[" + auto_liste + "]") + "}";
  };
  int64_t nr = 400;
  std::string meldung;
  const auto grund = [&](const std::string& gruppen, const std::string& returns, const char* format, const std::string& zusatz = "", const std::string& spuren = "") {
    ++nr;
    std::ofstream(o.pfad + "/wiedergabe-" + std::to_string(nr) + ".json") << "{\"format\":\"" << format << "\",\"nr\":" << nr << ",\"spuren\":[" << (spuren.empty() ? spur : spuren)
                                                                           << "],\"gruppen\":[" << gruppen << "],\"returns\":[" << returns << "]" << zusatz << "}";
    cdj::ArrLadeErgebnis e = cdj::lade_wiedergabe(o.pfad, nr, cache);
    meldung = e.meldung;
    const std::string g = e.grund + (e.snap ? "+snap" : "");
    cdj::gib_wiedergabe(e.snap.release(), cache);
    PRUEF(cache.eintraege() == 0 && konto.gesperrt() == 0);
    return g;
  };
  const char* V3 = "cypherdj-arr/3";
  const char* V2 = "cypherdj-arr/2";
  const std::string gut = lane("[[0,-200,0],[16,0,0]]");
  {  // lader_grp_fader_ok: /3, group 3 carries a lane, group 1 none
    ++nr;
    std::ofstream(o.pfad + "/wiedergabe-" + std::to_string(nr) + ".json")
        << "{\"format\":\"cypherdj-arr/3\",\"nr\":" << nr << ",\"spuren\":[" << spur << "],\"gruppen\":[" << grp(1, "") << "," << grp(3, gut) << "],\"returns\":[]}";
    cdj::ArrLadeErgebnis e = cdj::lade_wiedergabe(o.pfad, nr, cache);
    PRUEF(e.snap && e.grund.empty());
    if (e.snap) {
      const cdj::ArrSnapshot& s = *e.snap;
      PRUEF(!s.grp_fader_da[0] && !s.grp_fader_da[1] && s.grp_fader_da[2] && !s.grp_fader_da[3]);
      PRUEF(s.grp_fader[2].ziel == cdj::ARR_AUTO_FADER && s.grp_fader[2].n == 2 && !s.grp_fader[2].relativ);
      if (s.grp_fader[2].n == 2) {
        PRUEF(s.grp_fader[2].p[0].beat == 0.0 && s.grp_fader[2].p[0].wert == -200.0f && s.grp_fader[2].p[0].form == 0);
        PRUEF(s.grp_fader[2].p[1].beat == 16.0 && s.grp_fader[2].p[1].wert == 0.0f);
      }
      PRUEF(s.n_auto_lanes == 1);   // the group lane counts (render's gegenprobe and auto_block look at it)
      PRUEF(s.auto_punkte.size() == 2);
      for (int r = 0; r < cdj::ARR_RETURNS; ++r) PRUEF(!s.ret_fader_da[r]);
      PRUEF(s.spur[0].n_auto == 0);
    }
    cdj::gib_wiedergabe(e.snap.release(), cache);
    PRUEF(cache.eintraege() == 0 && konto.gesperrt() == 0);
  }
  {  // lader_vorzaehlung: a track lane, a return lane, an insert lane and two group lanes in one file: every lane points into auto_punkte, which never moved (the prescan
     // counted the group points before the reserve; a push_back beyond it would leave the earlier pointers dangling, outside the final vector)
    ++nr;
    const std::string sp = "{\"nr\":1,\"art\":\"audio\",\"ausgang\":{\"art\":\"gruppe\",\"nr\":1},\"clips\":[" + o.clip("c1", 0.0, 4.0, a, 48000) + "],\"auto\":[" +
                           lane("[[0,0,0],[4,-6,0],[8,-12,0]]") + "," + lane("[[0,-0.5,0],[8,0.5,0]]", "pan") + "]}";
    std::string lang = "[";
    for (int i = 0; i < 300; ++i) lang += std::string(i ? "," : "") + "[" + std::to_string(i) + "," + std::to_string(-(i % 40)) + ",0]";
    lang += "]";
    std::ofstream(o.pfad + "/wiedergabe-" + std::to_string(nr) + ".json")
        << "{\"format\":\"cypherdj-arr/3\",\"nr\":" << nr << ",\"spuren\":[" << sp << "],\"gruppen\":[" << grp(1, lane(lang.c_str())) << "," << grp(16, lane("[[0,-3,0],[2,-9,2]]"))
        << "],\"returns\":[" << ret(2, lane("[[0,-1,0],[4,-2,0],[6,-3,1]]")) << "]}";
    cdj::ArrLadeErgebnis e = cdj::lade_wiedergabe(o.pfad, nr, cache);
    if (!e.snap) std::printf("lader_vorzaehlung: %s %s\n", e.grund.c_str(), e.meldung.c_str());
    PRUEF(e.snap != nullptr);
    if (e.snap) {
      const cdj::ArrSnapshot& s = *e.snap;
      const cdj::ArrAutoPunkt* p0 = s.auto_punkte.data();
      const cdj::ArrAutoPunkt* p1 = p0 + s.auto_punkte.size();
      const auto drin = [&](const cdj::ArrAutoLane& l) { return l.n > 0 && l.p >= p0 && l.p + l.n <= p1; };
      PRUEF(s.auto_punkte.size() == 3 + 2 + 300 + 2 + 3);
      PRUEF(s.auto_punkte.capacity() == s.auto_punkte.size());   // exactly reserved, nothing grew
      PRUEF(s.spur[0].n_auto == 2 && drin(s.spur[0].auto_lanes[0]) && drin(s.spur[0].auto_lanes[1]));
      PRUEF(s.ret_fader_da[1] && drin(s.ret_fader[1]));
      PRUEF(s.grp_fader_da[0] && drin(s.grp_fader[0]) && s.grp_fader[0].n == 300);
      PRUEF(s.grp_fader_da[15] && drin(s.grp_fader[15]) && s.grp_fader[15].n == 2);
      PRUEF(s.n_auto_lanes == 2 + 1 + 2);
      // the values behind the pointers are the file values
      PRUEF(s.spur[0].auto_lanes[0].p[2].wert == -12.0f && s.ret_fader[1].p[2].form == 1 && s.grp_fader[15].p[1].wert == -9.0f && s.grp_fader[15].p[1].form == 2);
      PRUEF(s.grp_fader[0].p[299].beat == 299.0 && s.grp_fader[0].p[299].wert == -19.0f);
    }
    cdj::gib_wiedergabe(e.snap.release(), cache);
  }
  PRUEF(grund(grp(1, ""), "", V3) == "+snap");     // /3 without a lane loads like /2
  PRUEF(grund(grp(1, ""), "", V2) == "+snap");
  // lader_grp_fader_in_v2_abgelehnt: by name, the same text as for a return
  PRUEF(grund(grp(1, gut), "", V2) == "format");
  PRUEF(meldung.find("gruppen[0].auto exists only in cypherdj-arr/3") != std::string::npos);
  PRUEF(grund(grp(1, gut), "", "cypherdj-arr/1") == "format");
  PRUEF(grund(grp(1, gut), "", V3) == "+snap");
  // /4 is /3 plus the live head: a live container group (DJ output) takes the lane as well
  PRUEF(grund("{\"nr\":1,\"ausgang\":{\"art\":\"dj\",\"nr\":1},\"auto\":[" + gut + "]}", "", "cypherdj-arr/4", ",\"live\":true") == "+snap");
  // the other targets, relative, twice: refused, the texts name the group
  PRUEF(grund(grp(1, lane("[[0,0,0]]", "pan")), "", V3) == "format");
  PRUEF(meldung.find("gruppen[nr 1].auto[0].ziel pan: a group takes a fader lane only") != std::string::npos);
  PRUEF(grund(grp(1, lane("[[0,0,2]]", "mute")), "", V3) == "format");
  PRUEF(grund(grp(1, lane("[[0,0,2]]", "solo")), "", V3) == "format");
  PRUEF(grund(grp(1, lane("[[0,0,0]]", "fader")), "", V3) == "+snap");   // positive control
  PRUEF(grund(grp(1, lane("[[0,0,0]]", "fader", ",\"relativ\":true")), "", V3) == "format");
  PRUEF(meldung.find("gruppen[nr 1].auto[0].a group fader lane is absolute (no relative lane)") != std::string::npos);
  PRUEF(grund(grp(1, lane("[[0,0,0]]", "fader", ",\"relativ\":false")), "", V3) == "+snap");
  PRUEF(grund(grp(1, gut + "," + gut), "", V3) == "format");
  PRUEF(meldung.find("gruppen[nr 1].auto: one fader lane per group") != std::string::npos);
  PRUEF(grund(grp(1, lane("[[0,7,0]]")), "", V3) == "format");             // above +6 dB
  PRUEF(grund(grp(1, lane("[[4,0,0],[2,0,0]]")), "", V3) == "format");     // falling beats
  PRUEF(grund("{\"nr\":1,\"ausgang\":{\"art\":\"master\"},\"auto\":{}}", "", V3) == "format");   // not a list
  // the return texts of the shared function (8E-6: a return takes a fader and a pan lane, test_arr_auto_ret_pan)
  PRUEF(grund(grp(1, ""), ret(1, lane("[[0,0,2]]", "mute")), V3) == "format");
  PRUEF(meldung.find("returns[nr 1].auto[0].ziel mute: a return takes a fader or pan lane only") != std::string::npos);
  PRUEF(grund(grp(1, ""), ret(1, lane("[[0,0,0]]", "fader", ",\"relativ\":true")), V3) == "format");
  PRUEF(meldung.find("returns[nr 1].auto[0].a return fader lane is absolute (no relative lane)") != std::string::npos);
  PRUEF(grund(grp(1, ""), ret(1, gut + "," + gut), V3) == "format");
  PRUEF(meldung.find("returns[nr 1].auto[1].ziel fader twice on one return") != std::string::npos);
  // the master stays without a volume curve
  PRUEF(grund(grp(1, ""), "", V3, ",\"pm\":{\"chain\":[],\"auto\":[" + gut + "]}") == "format");
  PRUEF(grund(grp(1, ""), "", V3, ",\"master\":{\"auto\":[" + gut + "]}") == "format");
  // the budget: the group lane points count against the lane limits
  {
    std::string viele = "[";
    for (int i = 0; i < 8193; ++i) viele += std::string(i ? "," : "") + "[" + std::to_string(i) + ",0,0]";
    viele += "]";
    PRUEF(grund(grp(1, lane(viele.c_str())), "", V3) == "zu_gross");
  }
}

// ---- core cases ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// tracks 1 and 2 play a constant into group 1 (both centre, 0 dB); `lane` the fader lane of group 1 (empty: none). With `mit_g2` track 3 plays into group 2 and sends into return 1.
cdj::ArrSnapshot* grp_projekt(const cdj::ArrAudio* a, const std::vector<ArrAutoPunkt>& lane, int64_t nr = 1, bool mit_g2 = false) {
  Bau b(nr);
  b.spur(1, ArrArt::audio).clip(1, "c1", 0.0, 40.0, a).ausgang(1, 1);
  b.spur(2, ArrArt::audio).clip(2, "c2", 0.0, 40.0, a).ausgang(2, 1);
  if (mit_g2) b.spur(3, ArrArt::audio).clip(3, "c3", 0.0, 40.0, a).ausgang(3, 2).ret(1);
  if (!lane.empty()) b.grp_lane(1, lane);
  return b.fertig();
}
void grp_aufbau(Treiber& t, float grp_fader_db = 0.0f) {
  setze(t, "grp/1/fader", grp_fader_db);
  setze(t, "ret/1/hall/an", 0.0f);
}
std::unique_ptr<Treiber> lauf_grp(const cdj::ArrAudio* a, const std::vector<ArrAutoPunkt>& lane, int64_t bis, float grp_fader_db = 0.0f) {
  auto t = std::make_unique<Treiber>();
  grp_aufbau(*t, grp_fader_db);
  t->laden(grp_projekt(a, lane));
  start0(*t);
  t->lauf(bis);
  return t;
}
// a track with the same lane on its fader and no group: the reference machinery
std::unique_ptr<Treiber> lauf_spur(const cdj::ArrAudio* a, const std::vector<ArrAutoPunkt>& lane, int64_t bis) {
  auto t = std::make_unique<Treiber>();
  Bau b(1);
  b.spur(1, ArrArt::audio).clip(1, "c1", 0.0, 40.0, a);
  if (!lane.empty()) b.lane(1, lane);
  t->laden(b.fertig());
  start0(*t);
  t->lauf(bis);
  return t;
}

// (h) a project with groups and NO group lane: a track lane, a pan lane, a return lane, nested-free groups with Stellwerk faders, pan, post sends and a Stellwerk course on
// grp/1/fader. The hash of its whole output was taken with the code BEFORE the group slots (int-0112 @ 73c823af1) and is pinned here.
uint64_t szenario_ohne_grp_lane(const cdj::ArrAudio* a, const cdj::ArrAudio* sin, bool mit_tausch) {
  auto tp = std::make_unique<Treiber>();
  Treiber& t = *tp;
  auto bauen = [&](int64_t nr) {
    Bau b(nr);
    b.spur(1, ArrArt::audio).clip(1, "c1", 0.0, 20.0, a).ausgang(1, 1);
    b.spur(2, ArrArt::audio).clip(2, "c2", 0.0, 20.0, sin).ausgang(2, 1);
    b.spur(3, ArrArt::audio).clip(3, "c3", 0.0, 20.0, sin).ausgang(3, 2);
    b.ret(1).ret(2);
    b.lane(1, {pt(0.0, 0.0f), pt(8.0, -18.0f), pt(16.0, -3.0f, 1)});
    b.lane(3, {pt(0.0, -0.5f), pt(12.0, 0.7f)}, cdj::ARR_AUTO_PAN);
    b.ret_lane(1, {pt(0.0, -3.0f), pt(10.0, -12.0f)});
    return b.fertig();
  };
  setze(t, "grp/1/fader", -4.0f);
  setze(t, "grp/2/fader", -7.0f);
  setze(t, "grp/1/pan", 0.3f);
  setze(t, "grp/1/send/1", -6.0f);
  setze(t, "grp/2/send/2", -9.0f);
  setze(t, "ret/1/hall/an", 0.0f);
  // a Stellwerk course on grp/1/fader in some blocks: the group loop reads fa.vl per sample there
  static float kurs[cdj::ARR_BLOCK];
  const int r_g1 = reg(t, "grp/1/fader");
  t.vor_block = [&](int64_t s) {
    if (s < 60000 || s >= 90000) return;
    for (int i = 0; i < t.n; ++i) kurs[i] = -4.0f - 10.0f * static_cast<float>((s + i - 60000) / 30000.0);
    t.arr.verlauf(r_g1, kurs);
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
// taken from the build of int-0112 @ 73c823af1 (before this task's core change), see the commit message
// Re-pinned 2026-12-22 (ADR 053, balance pan law on tracks). Old against new build: without the track pan lane every output sample is sqrt(2) times the old one
// (to 7e-6 of the peak), nothing else moved; the group pan was a balance before and after.
constexpr uint64_t HASH_OHNE_GRP_LANE_VOR = 0x6146df91a1926f73ULL;
constexpr uint64_t HASH_OHNE_GRP_LANE_VOR_TAUSCH = 0x633365d4b350f163ULL;

void kern_faelle() {
  auto a = Audio::gleich(1200000, 0.25f);
  const std::vector<ArrAutoPunkt> rampe = {pt(0.0, -200.0f), pt(16.0, 0.0f)};
  {  // (b) grp_fader_huellkurve: the output of group 1 follows the lane; the track lane with the same points is the reference
    auto ref = lauf_grp(&a->a, {}, 500000);
    auto t = lauf_grp(&a->a, rampe, 500000);
    auto sp = lauf_spur(&a->a, rampe, 500000);
    auto sp0 = lauf_spur(&a->a, {}, 500000);
    const int64_t s_start = t->arr.zustand(t->k, t->s).ursprung_sample;
    PRUEF(s_start == ref->arr.zustand(ref->k, ref->s).ursprung_sample && s_start == sp->arr.zustand(sp->k, sp->s).ursprung_sample);
    const double x0 = ref->l[s_start + 300000], xs0 = sp0->l[s_start + 300000];
    PRUEF(x0 > 0.2);   // positive control: two tracks sound through the group
    double schlimmst = 0.0;
    for (int b = 1; b <= 19; ++b) {   // the mute rule of the lane: -200 -> 0 over 16 beats is mute at beat 0, then -60 dB rising 3.75 dB per beat (as test_arr_auto_return)
      const int64_t sm = s_start + static_cast<int64_t>(b * SPB_D);
      const double soll = b >= 16 ? 0.0 : -60.0 + 3.75 * b;
      schlimmst = std::max(schlimmst, std::fabs(db_von(std::fabs(t->l[sm]) / x0) - soll));
    }
    double d_max = 0.0;
    for (int64_t i = s_start; i < s_start + static_cast<int64_t>(18 * SPB_D); i += 97) d_max = std::max(d_max, std::fabs(t->l[i] / x0 - sp->l[i] / xs0));
    std::printf("b: largest deviation of the group from the lane %.4f dB, largest difference group/track ratio %.3g\n", schlimmst, d_max);
    PRUEF(schlimmst <= 0.05);
    PRUEF(d_max <= 1e-6);
    PRUEF(std::fabs(t->l[s_start]) < 1e-8);
    PRUEF_NAH(t->l[s_start + static_cast<int64_t>(17 * SPB_D)] / x0, 1.0, 1e-6);
  }
  {  // (b) grp_fader_sprung_form: a jump is taken at its sample
    const std::vector<ArrAutoPunkt> sprung = {pt(0.0, -20.0f), pt(8.0, -20.0f), pt(8.0, -6.0f, 2), pt(16.0, -6.0f)};
    auto ref = lauf_grp(&a->a, {}, 500000);
    auto t = lauf_grp(&a->a, sprung, 500000);
    const int64_t s0 = t->arr.zustand(t->k, t->s).ursprung_sample;
    const double x0 = ref->l[s0 + 300000];
    const int64_t s8 = s0 + static_cast<int64_t>(8 * SPB_D);
    PRUEF_NAH(t->l[s8 - 1] / x0, lin_db(-20.0), 1e-5);
    PRUEF_NAH(t->l[s8] / x0, lin_db(-6.0), 1e-5);
    PRUEF_NAH(t->l[s0 + 100] / x0, lin_db(-20.0), 1e-5);
    PRUEF_NAH(t->l[s0 + static_cast<int64_t>(12 * SPB_D)] / x0, lin_db(-6.0), 1e-5);
  }
  {  // (b) grp_fader_post_send: the post send of group 1 into return 1 follows the lane (the same gain): the return share (send on minus send off) over its unit
    auto lauf = [&](const std::vector<ArrAutoPunkt>& lane, float send_db) {
      auto t = std::make_unique<Treiber>();
      grp_aufbau(*t);
      setze(*t, "grp/1/send/1", send_db);
      Bau b(1);
      b.spur(1, ArrArt::audio).clip(1, "c1", 0.0, 40.0, &a->a).ausgang(1, 1).spur(2, ArrArt::audio).clip(2, "c2", 0.0, 40.0, &a->a).ausgang(2, 1).ret(1);
      if (!lane.empty()) b.grp_lane(1, lane);
      t->laden(b.fertig());
      start0(*t);
      t->lauf(450000);
      return t;
    };
    const std::vector<ArrAutoPunkt> lane = {pt(0.0, -6.0f), pt(16.0, -30.0f)};
    auto an = lauf(lane, 0.0f), aus = lauf(lane, -200.0f), r1 = lauf({}, 0.0f), r0 = lauf({}, -200.0f);
    const int64_t s0 = an->arr.zustand(an->k, an->s).ursprung_sample;
    const double einheit = r1->l[s0 + 400000] - r0->l[s0 + 400000];
    PRUEF(einheit > 0.1);   // positive control: the post send carries the group
    double schlimmst = 0.0;
    for (int b = 1; b <= 15; ++b) {
      const int64_t sm = s0 + static_cast<int64_t>(b * SPB_D);
      schlimmst = std::max(schlimmst, std::fabs(db_von((an->l[sm] - aus->l[sm]) / einheit) - (-6.0 - 1.5 * b)));
    }
    std::printf("b: post send, largest deviation from the lane %.4f dB\n", schlimmst);
    PRUEF(schlimmst <= 0.05);
  }
  {  // (c) grp_fader_kein_leck: the mute lane of group 1 leaves group 2 and return 1 (fed by track 3) untouched: equal to the run with the Stellwerk fader of group 1 at -200 dB
    auto u = std::make_unique<Treiber>();
    grp_aufbau(*u);
    setze(*u, "spur/3/send/1", -3.0f);
    u->laden(grp_projekt(&a->a, {pt(0.0, -200.0f), pt(16.0, -200.0f)}, 1, true));
    start0(*u);
    u->lauf(300000);
    auto w = std::make_unique<Treiber>();
    grp_aufbau(*w, -200.0f);
    setze(*w, "spur/3/send/1", -3.0f);
    w->laden(grp_projekt(&a->a, {}, 1, true));
    start0(*w);
    w->lauf(300000);
    const int64_t su = u->arr.zustand(u->k, u->s).ursprung_sample;
    double d = 0.0;
    for (int64_t i = su; i < su + 200000; ++i) d = std::max(d, static_cast<double>(std::fabs(u->l[i] - w->l[i])));
    PRUEF(d < 1e-6);
    PRUEF(std::fabs(w->l[su + 10000]) > 0.1);   // positive control: group 2 and return 1 do sound
    PRUEF(std::fabs(u->l[su + 10000]) > 0.1);
    PRUEF(!u->arr.auto_gespielt(SLOT2, 0));     // the slot of group 2 never played
    PRUEF(!u->arr.auto_gespielt(cdj::ARR_SPUREN + 0, 0));   // nor the slot of return 1
  }
  {  // (h) grp_fader_ohne_lane_unveraendert
    auto s = Audio::sinus(600000, 220.0, 0.3f);
    auto a2 = Audio::gleich(600000, 0.25f);
    const uint64_t h = szenario_ohne_grp_lane(&a2->a, &s->a, false), h2 = szenario_ohne_grp_lane(&a2->a, &s->a, true);
    std::printf("h: without a group lane: hash %016llx, with swap %016llx\n", static_cast<unsigned long long>(h), static_cast<unsigned long long>(h2));
    PRUEF(h == HASH_OHNE_GRP_LANE_VOR);
    PRUEF(h2 == HASH_OHNE_GRP_LANE_VOR_TAUSCH);
  }
  {  // (d) grp_fader_lane_gleich_stellwerk
    auto ohne = lauf_grp(&a->a, {}, 200000, -6.0f);
    auto mit = lauf_grp(&a->a, {pt(0.0, -6.0f), pt(100.0, -6.0f)}, 200000, -6.0f);
    double d = 0.0;
    for (int64_t i = 0; i < 200000; ++i) d = std::max(d, static_cast<double>(std::fabs(ohne->l[i] - mit->l[i])));
    PRUEF(d < 1e-6);
    PRUEF(std::fabs(mit->l[150000]) > 0.05);
  }
  {  // (e) grp_fader_stop: lane -20 dB, Stellwerk -6 dB. The tracks stop too, so the blend is read in the lane buffer of the slot, which the group fader reads: from the lane
     // value to the Stellwerk value over 480 samples, linear in the gain, no step; then exactly the Stellwerk value
    Treiber t;
    grp_aufbau(t, -6.0f);
    t.laden(grp_projekt(&a->a, {pt(0.0, -20.0f), pt(100.0, -20.0f)}));
    start0(t);
    std::vector<float> buf;
    float b[6][cdj::ARR_BLOCK];
    int64_t halt = -1;
    while (t.s < 140000) {
      if (halt < 0 && t.s >= 120000) {
        halt = t.s + 64;   // the stop falls in the middle of a block
        t.arr.stopp(0, halt, t.k);
      }
      for (auto& x : b) std::fill(x, x + t.n, 0.0f);
      t.arr.block(t.k, t.s, t.n, b[0], b[1], b[2], b[3], b[4], b[5]);
      t.l.insert(t.l.end(), b[0], b[0] + t.n);
      buf.insert(buf.end(), Z::auto_buf(t.arr, SLOT1), Z::auto_buf(t.arr, SLOT1) + t.n);
      t.s += t.n;
    }
    const double g_vor = lin_db(buf[halt - 1]), g_soll = lin_db(-6.0);
    PRUEF_NAH(g_vor, lin_db(-20.0), 1e-5);   // the lane played up to the stop
    PRUEF(std::fabs(t.l[halt - 100]) > 0.01 && std::fabs(t.l[halt - 100]) < 0.06);   // and was heard: about 0.5 * 0.1
    double groesster = 0.0;
    for (int64_t x = halt; x < halt + 600; ++x) groesster = std::max(groesster, std::fabs(lin_db(buf[x]) - lin_db(buf[x - 1])));
    std::printf("e: stop blend, largest gain step %.6f (linear step %.6f)\n", groesster, (g_soll - g_vor) / 480.0);
    PRUEF(groesster <= (g_soll - g_vor) / 480.0 + 1e-5);
    for (int j : {0, 119, 239, 359, 478}) PRUEF_NAH(lin_db(buf[halt + j]), g_vor + (g_soll - g_vor) * (j + 1) / 480.0, 2e-4);
    PRUEF_NAH(lin_db(buf[halt + 479]), g_soll, 1e-5);
    PRUEF_NAH(t.arr.wert(cdj::ARR_SPUREN + 0, 0), -6.0, 1e-6);   // the base value stayed the Stellwerk value
  }
  {  // (e) grp_fader_tausch_ohne_klick: a swap to a project without the lane while it plays: the blend to the Stellwerk row, no jump, then equal to the reference
    auto lauf = [&](const std::vector<ArrAutoPunkt>& lane, float fader_db) {
      auto t = std::make_unique<Treiber>();
      grp_aufbau(*t, fader_db);
      t->laden(grp_projekt(&a->a, lane, 1));
      start0(*t);
      t->lauf(60000);
      t->laden(grp_projekt(&a->a, {}, 2));
      t->lauf(120000);
      return t;
    };
    auto lane = lauf({pt(0.0, -20.0f), pt(100.0, -20.0f)}, -6.0f);
    auto r6 = lauf({}, -6.0f);
    auto r20 = lauf({}, -20.0f);
    const int64_t tausch_s = ((60000 + 255) / 256) * 256;
    double d_vor = 0.0, d_nach = 0.0;
    for (int64_t i = 30000; i < tausch_s; ++i) d_vor = std::max(d_vor, std::fabs(static_cast<double>(lane->l[i] - r20->l[i])));
    for (int64_t i = tausch_s + 1500; i < 110000; ++i) d_nach = std::max(d_nach, std::fabs(static_cast<double>(lane->l[i] - r6->l[i])));
    PRUEF(d_vor < 1e-6);
    PRUEF(d_nach < 1e-6);
    double st_lane = 0.0, st_ref = 0.0;
    for (int64_t i = tausch_s - 50; i < tausch_s + 1500; ++i) {
      st_lane = std::max(st_lane, std::fabs(static_cast<double>(lane->l[i + 1] - lane->l[i])));
      st_ref = std::max(st_ref, std::fabs(static_cast<double>(r6->l[i + 1] - r6->l[i])));
    }
    std::printf("e: swap, largest step with the lane %.6f, reference %.6f\n", st_lane, st_ref);
    PRUEF(st_lane < st_ref + 4.0 * hoechst_abs(r6->l, tausch_s - 50, tausch_s + 1500) * (lin_db(-6.0) - lin_db(-20.0)) / 480.0);
    PRUEF(hoechst_abs(r6->l, tausch_s + 2000, 110000) > 0.01);
  }
}

// ---- (f) the hand -------------------------------------------------------------------------------------------------------------------------------------------------------------
struct Szene {
  std::unique_ptr<Audio> au = Audio::gleich(1200000);
  Treiber t;
  float hand[cdj::ARR_BLOCK];   // the Stellwerk course of grp/1/fader
  int r;
  double x0 = 0.0;              // the output at 0 dB (two tracks of 0.5 at centre)
  explicit Szene(std::vector<ArrAutoPunkt> lane1, std::vector<ArrAutoPunkt> lane2 = {}) {
    r = t.tab.suche("grp/1/fader");
    PRUEF(r >= 0);
    t.arr.setze_sofort(r, 0.0f);
    t.arr.setze_sofort(t.tab.suche("grp/2/fader"), 0.0f);
    Bau b(1);
    b.spur(1, ArrArt::audio).clip(1, "c1", 0.0, 40.0, &au->a).ausgang(1, 1).spur(2, ArrArt::audio).clip(2, "c2", 0.0, 40.0, &au->a).ausgang(2, 2);
    if (!lane1.empty()) b.grp_lane(1, lane1);
    if (!lane2.empty()) b.grp_lane(2, lane2);
    t.laden(b.fertig());
    x0 = 0.5;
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
};
// group 2 (track 2, no lane in the case it has none) sounds next to group 1: the gain of group 1 is (out - group 2 share) / x0; group 2 with no lane stays x0
double gain1(Szene& z, int64_t s) { return (std::fabs(z.t.l[static_cast<size_t>(s)]) - z.x0) / z.x0; }

void hand_faelle() {
  const std::vector<ArrAutoPunkt> LANE{pt(0, 0.f), pt(16, -30.f)};
  constexpr float H = -20.0f;
  const auto lane_db = [](Szene& z, int64_t s) { return -30.0 * static_cast<double>(s - z.start_sample()) / SPB_D / 16.0; };
  {  // (f) binding: the regulator grp/1/fader sits in slot ARR_AUTO_GRP0 field 0, nothing else of a group is bound; the return and track bindings stayed
    Szene z(LANE);
    PRUEF(z.t.arr.auto_regler(SLOT1, 0) == z.r);
    PRUEF(z.t.arr.auto_regler(cdj::ARR_AUTO_GRP0 + 15, 0) == z.t.tab.suche("grp/16/fader"));
    for (int f = 1; f < 4; ++f) PRUEF(z.t.arr.auto_regler(SLOT1, f) == -1);
    PRUEF(z.t.arr.auto_regler(cdj::ARR_SPUREN + 0, 0) == z.t.tab.suche("ret/1/fader"));
    PRUEF(z.t.arr.auto_regler(0, 0) == z.t.tab.suche("spur/1/fader"));
    // the pickup (D2): the first hand step on grp/1/fader while the lane plays takes the lane value
    z.starten();
    z.lauf(z.block_bei(6.0));
    float w = 99.0f;
    PRUEF(z.t.arr.auto_gespielt(SLOT1, 0));
    PRUEF(z.t.arr.auto_lane_wert(z.r, w));
    PRUEF(w < -5.0f && w > -15.0f);
    PRUEF_NAH(w, z.t.arr.auto_letzter_wert(SLOT1, 0), 0.0);
    PRUEF(!z.t.arr.auto_lane_wert(z.r, w));   // once per override start
    PRUEF(!z.t.arr.auto_lane_wert(z.t.tab.suche("grp/1/pan"), w));   // pan of a group has no lane
    PRUEF(!z.t.arr.auto_lane_wert(z.t.tab.suche("grp/2/fader"), w));   // group 2 has no lane
  }
  {  // (f) grip in the middle of a block
    Szene z(LANE);
    z.starten();
    const int64_t G = z.block_bei(6.0), sg = G + 100;
    bool ok = false;
    z.lauf(G + 8000, [&](int64_t s0) {
      if (s0 != G) return;
      z.hand_setzen(H);
      ok = z.t.arr.auto_uebersteuern(SLOT1, 0, true, sg);
    });
    PRUEF(ok);
    PRUEF(z.t.arr.auto_uebersteuert(SLOT1, 0));
    for (int64_t s = sg - 600; s < sg; ++s) PRUEF_NAH(db_von(gain1(z, s)), lane_db(z, s), 0.05);   // the lane plays up to the grip sample
    const double g0 = gain1(z, sg - 1), gh = lin_db(H);
    PRUEF(g0 > 0.2 && g0 < 0.35);
    for (int j = 0; j < 480; ++j) PRUEF_NAH(gain1(z, sg + j), g0 + (gh - g0) * (j + 1) / 480.0, 2e-4);   // linear in the gain
    for (int64_t s = sg + 480; s < sg + 4000; ++s) PRUEF_NAH(gain1(z, s), gh, 2e-4);
  }
  {  // (f) re-enable in the middle of a block: back to the lane over 480 samples, then exactly the lane
    Szene z(LANE), ref(LANE);
    z.starten();
    ref.starten();
    const int64_t G = z.block_bei(4.0), sg = G + 100, R = z.block_bei(8.0), sr = R + 37;
    z.lauf(R + 12000, [&](int64_t s0) {
      if (s0 == G) {
        z.hand_setzen(H);
        PRUEF(z.t.arr.auto_uebersteuern(SLOT1, 0, true, sg));
      }
      if (s0 == R) PRUEF(z.t.arr.auto_uebersteuern(SLOT1, 0, false, sr));
    });
    ref.lauf(R + 12000);
    PRUEF(!z.t.arr.auto_uebersteuert(SLOT1, 0));
    const double gh = lin_db(H);
    for (int64_t s = sr - 300; s < sr; ++s) PRUEF_NAH(gain1(z, s), gh, 2e-4);
    for (int j = 0; j < 480; ++j) PRUEF_NAH(gain1(z, sr + j), gh + (gain1(ref, sr + j) - gh) * (j + 1) / 480.0, 3e-3);
    for (int64_t s = sr + 480 + 40; s < sr + 6000; ++s) PRUEF_NAH(db_von(gain1(z, s)), db_von(gain1(ref, s)), 0.06);
  }
  {  // (f) the lane of group 2 is untouched; a slot without a lane or a field other than the fader refuses; stopped: nothing starts; "all back" releases the group
    Szene z(LANE, LANE);
    PRUEF(!z.t.arr.auto_uebersteuern(SLOT1, 0, true, 0));   // D5: stopped
    z.starten();
    PRUEF(!z.t.arr.auto_uebersteuern(SLOT1 + 2, 0, true, 0));   // group 3 has no lane
    PRUEF(!z.t.arr.auto_uebersteuern(SLOT1, 1, true, 0));       // a group has only the fader field
    const int64_t G = z.block_bei(4.0);
    z.lauf(G + 3000, [&](int64_t s0) {
      if (s0 != G) return;
      z.hand_setzen(H);
      PRUEF(z.t.arr.auto_uebersteuern(SLOT1, 0, true, G + 10));
    });
    PRUEF(z.t.arr.auto_uebersteuert(SLOT1, 0));
    PRUEF(!z.t.arr.auto_uebersteuert(SLOT2, 0));
    PRUEF(z.t.arr.auto_gespielt(SLOT2, 0));   // group 2 plays its own lane on
    z.t.arr.auto_alle_freigeben(z.t.s);
    PRUEF(!z.t.arr.auto_uebersteuert(SLOT1, 0));
  }
}

// ---- (g) no allocation ----------------------------------------------------------------------------------------------------------------------------------------------------------
void alloc_fall() {
  auto a = Audio::gleich(1200000, 0.25f);
  auto tp = std::make_unique<Treiber>();
  Treiber& t = *tp;
  grp_aufbau(t, -6.0f);
  setze(t, "grp/1/send/1", -3.0f);
  cdj::ArrSnapshot* s0 = grp_projekt(&a->a, {pt(0.0, -30.0f), pt(8.0, 0.0f), pt(16.0, -12.0f, 1)}, 1, true);
  cdj::ArrSnapshot* s1 = grp_projekt(&a->a, {pt(0.0, -3.0f), pt(8.0, -40.0f)}, 2, true);
  cdj::ArrSnapshot* s2 = grp_projekt(&a->a, {}, 3, true);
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
    gespielt += t.arr.auto_gespielt(SLOT1, 0) ? 1 : 0;
    s += 256;
  }
  const long im_fenster = abfang_aus();
  std::printf("g: allocations in 2000 blocks = %ld, blocks with the group lane %d\n", im_fenster, gespielt);
  PRUEF(gespielt > 1200);   // the lanes really played
  if (ALLOC_ABFANG_VERFUEGBAR) PRUEF(im_fenster == 0);
  for (const cdj::ArrSnapshot* x : alt) delete x;
}
}  // namespace

int main() {
  lader_faelle();
  kern_faelle();
  hand_faelle();
  alloc_fall();
  PRUEF_ENDE();
}
