// One-source binding probe, the test program (spec docs/superpowers/specs/2026-12-20-one-source.md, "Proof", "One source", item 2).
//
// Why it exists: under the identity binding (place k hears player k) a mix-up of place index and player index is bit-equal, so no other
// test can see it. This program is built a second time, with the core library, the signal box and the hand library, against the generated
// pult_table.h of tests/binding_probe/make_binding_probe.py: the binding is {2,1,4,3} and the pad places are 2 and 4 (not the last two).
// Every expectation below is computed from that header (player_of_place, kind_of_place, place_of_pad, strip_of_place, mix_index_of_place,
// envelope_slot_of_place, PULT_REC_CODE); nothing about the binding is typed here.
//
//   --part routing   R1 strips: player k is loaded and started, its carrier sounds on the strip of the place bound to k and nowhere else.
//                    R2 pad shots: a shot to pad q sounds on the strip of place_of_pad(q) and on no other strip.
//                    R3 REC taps: the recording of each REC code of kind place carries the player bound to that place.
//   --part reports   L1 level reports: a pad-kind place always reports, a deck-kind place reports only with a player (or a group) behind it,
//                    and the level of a player shows on the place bound to it.
//                    L2 envelope occupancy: the envelope slot of the place bound to a loaded player carries that player's peak.
//                    The sites of this part are in core_melden.cpp (pegel_melden) and core_signalbox.cpp (huellen_block): it is green only
//                    once chain E2 task T3 is merged, and red on the branch of chain E1 alone by design.
//
// No record mode: every expectation is a ratio or a bound written in the source. Written 2026-12-20 on the train E base (train D tip).
// Never loosen a check to make it green; a failing check is a finding. No /dev/shm/cypherdj* path is used (the work folders are per process).
#include <algorithm>
#include <cmath>
#include <complex>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <iterator>
#include <string>
#include <vector>

#include "arr_run.h"
#include "cypherdj/recording_thread.h"
#include "cypherdj/hulls.h"
#include "cypherdj/pult_table.h"
#include "cypherdj/schuss.h"
#include "core35.h"

bool g_waechter = false;

static_assert(cdj::player_of_place(1) == 2 && cdj::kind_of_place(2) == cdj::PultPlaceKind::pad,
              "built against the binding probe header (tests/binding_probe/make_binding_probe.py)");

using namespace k35;

namespace {

constexpr int PLAYERS = cdj::PULT_PLAYERS;   // a binding is a permutation of the players over the places that have one
constexpr double FREQ[PLAYERS] = {250.0, 500.0, 1000.0, 2000.0};   // the carrier of player k + 1 (bin aligned over WINDOW)
const char* const MATERIAL[PLAYERS] = {"c1c0000000000b61", "c1c0000000000b62", "c1c0000000000b63", "c1c0000000000b64"};
constexpr int64_t WINDOW = 48000;           // one second: every carrier above has a whole number of periods, so the other bins stay at zero
constexpr int64_t WIN_FROM = 60160;         // block aligned (235 * 256)
constexpr int64_t WIN_TO = WIN_FROM + WINDOW;
constexpr double RATIO_DB = 40.0;
constexpr double PI = 3.14159265358979323846;

static_assert(PLAYERS == 4, "the probe carriers are written for four players");

std::string strip_of(int place) { return std::string(cdj::strip_of_place(place)); }

// Power of every carrier in a signal (direct DFT at the carrier frequencies, absolute sample index, so blocks add up).
struct Carriers {
  std::complex<double> acc[PLAYERS];
  void add(const float* x, int n, int64_t n0, int64_t from, int64_t to) {
    for (int i = 0; i < n; ++i) {
      const int64_t t = n0 + i;
      if (t < from || t >= to) continue;
      for (int f = 0; f < PLAYERS; ++f) acc[f] += static_cast<double>(x[i]) * std::polar(1.0, -2.0 * PI * FREQ[f] * static_cast<double>(t) / 48000.0);
    }
  }
  double power(int f) const { return std::norm(acc[f]); }
  // the carrier (0-based) that dominates every other by at least RATIO_DB, else -1
  int dominant() const {
    int best = 0;
    for (int f = 1; f < PLAYERS; ++f)
      if (power(f) > power(best)) best = f;
    if (power(best) <= 0.0) return -1;
    for (int f = 0; f < PLAYERS; ++f)
      if (f != best && 10.0 * std::log10(power(best) / std::max(power(f), 1e-300)) < RATIO_DB) return -1;
    return best;
  }
  int strongest() const {
    int best = 0;
    for (int f = 1; f < PLAYERS; ++f)
      if (power(f) > power(best)) best = f;
    return best;
  }
  bool silent() const { return power(strongest()) == 0.0; }
  // the signal of a place: the carrier of its player, or nothing at all for a place without one
  bool carries(int player) const { return player == cdj::PULT_NO_PLAYER ? silent() : dominant() == player - 1; }
};

void make_material(const std::string& dir) {
  for (int k = 0; k < PLAYERS; ++k) {
    const std::string extra = "--freq " + std::to_string(static_cast<int>(FREQ[k])) + " --ohne-klick --traeger 0.25";
    traeger(dir, MATERIAL[k], extra.c_str());
  }
}

// open every place fader (the load of a player closes the fader of its place; the values are set after the loads)
void open_faders(Lauf& x) {
  PRUEF(x.kern->regler_setzen("keylock", 0.0));
  for (int p = 1; p <= cdj::PULT_PLACES; ++p) PRUEF(x.kern->regler_setzen((strip_of(p) + "/fader").c_str(), 0.0));
}

// ---- R1: the strips -----------------------------------------------------------------------------------------------------------------------
void part_r1(const std::string& dir) {
  Lauf x(dir, "config/controller/softcontroller.json");
  for (int k = 1; k <= PLAYERS; ++k) x.laden(k, MATERIAL[k - 1]);
  x.zyklen(10 * N);
  open_faders(x);
  for (int k = 1; k <= PLAYERS; ++k) x.start(k, 2.0);
  // the carrier of a material (carrier_rendition.py --freq --ohne-klick) is on its right channel: tap 1
  Carriers tap[cdj::PULT_PLACES + 1];
  while (x.kern->sample() < WIN_TO) {
    const int64_t n0 = x.kern->sample();
    x.zyklen(n0 + N);
    for (int p = 1; p <= cdj::PULT_PLACES; ++p) tap[p].add(x.kern->mixer().kanalzug(cdj::mix_index_of_place(p)).abgriff(1), N, n0, WIN_FROM, WIN_TO);
  }
  for (int p = 1; p <= cdj::PULT_PLACES; ++p) {
    const int k = cdj::player_of_place(p);
    const bool ok = tap[p].carries(k);
    if (!ok)
      std::fprintf(stderr, "place %d (strip %s) does not carry player %d: powers %.4g %.4g %.4g %.4g\n", p, strip_of(p).c_str(), k, tap[p].power(0),
                   tap[p].power(1), tap[p].power(2), tap[p].power(3));
    PRUEF(ok);
  }
}

// ---- R2: the pad shots --------------------------------------------------------------------------------------------------------------------
void part_r2(const std::string& dir) {
  constexpr int64_t SHOT_FRAMES = 3000;
  for (int q = 1; q <= cdj::PULT_PAD_PLACES_N; ++q) {
    Lauf x(dir, "config/controller/softcontroller.json");
    x.zyklen(10 * N);
    open_faders(x);
    auto* p = new cdj::SchussPuffer();
    p->daten.assign(2 * static_cast<size_t>(SHOT_FRAMES), 0.5f);
    cdj::Befehl b = x.neu(cdj::Befehl::SCHUSS, "andreas");
    b.deck = q;
    b.ab_beat = 8.0;
    b.nr = 1;
    b.wert = 0.0f;
    b.politik = 0;
    b.fassung = 1;
    b.zeiger = p;
    std::snprintf(b.material_id, sizeof b.material_id, "%s", "f0000000000000b6");
    x.sende(b);
    const int64_t S = 8 * SPB;
    float peak[cdj::PULT_PLACES + 1] = {};
    while (x.kern->sample() < S + SHOT_FRAMES + 1000) {
      const int64_t n0 = x.kern->sample();
      x.zyklen(n0 + N);
      for (int pl = 1; pl <= cdj::PULT_PLACES; ++pl) {
        const float* t = x.kern->mixer().kanalzug(cdj::mix_index_of_place(pl)).abgriff(0);
        for (int i = 0; i < N; ++i) peak[pl] = std::max(peak[pl], std::fabs(t[i]));
      }
    }
    const int want = cdj::place_of_pad(q);
    for (int pl = 1; pl <= cdj::PULT_PLACES; ++pl) {
      const bool ok = pl == want ? peak[pl] > 0.01f : peak[pl] < 1e-6f;
      if (!ok) {
        if (pl == want) std::fprintf(stderr, "pad %d: the shot is silent on %s (peaks:", q, strip_of(want).c_str());
        else std::fprintf(stderr, "pad %d: the shot sounds on %s instead of only %s (peaks:", q, strip_of(pl).c_str(), strip_of(want).c_str());
        for (int j = 1; j <= cdj::PULT_PLACES; ++j) std::fprintf(stderr, " %s %.6f", strip_of(j).c_str(), static_cast<double>(peak[j]));
        std::fprintf(stderr, ")\n");
      }
      PRUEF(ok);
    }
    bool frei = false;
    for (const auto& e : x.ev)
      if (e.art == cdj::Ereignis::SCHUSS_FREI && e.zeiger == p) frei = true;
    if (frei) delete p;
  }
}

// ---- R3: the REC taps ---------------------------------------------------------------------------------------------------------------------
std::string lies(const std::string& p) {
  std::ifstream f(p, std::ios::binary);
  return std::string((std::istreambuf_iterator<char>(f)), std::istreambuf_iterator<char>());
}

// one take with the codes[0..n_codes) armed together; at most REC_MAX_ARM tracks can be armed at once
void take_of_places(const std::string& dir, const int* codes, const int* members, int n_codes) {
  const int track0 = 4;   // tracks 4.. as in test_kern_rec_container
  const std::string name = "binding_probe_rec_" + std::to_string(codes[0]);
  arr35::Lauf x(dir, name.c_str());
  const std::string ordner = dir + "/rec" + std::to_string(codes[0]);
  PRUEF(std::system(("mkdir -p " + ordner).c_str()) == 0);
  cdj::AufnahmeFaden faden(ordner);
  const std::string a = x.ordner.impuls('a', 48000);
  x.lauf(10 * N);
  x.laden(5, "{\"nr\":1,\"art\":\"audio\",\"clips\":[" + x.ordner.clip("c1", 0.0, 0.5, a, 48000) + "]}");   // the take needs an arrangement to run on
  x.lauf(12 * N);
  for (int k = 1; k <= PLAYERS; ++k) x.k35::Lauf::laden(k, MATERIAL[k - 1]);
  x.lauf(x.kern->sample() + 10 * N);
  open_faders(x);
  std::vector<cdj::RecSpur*> ps;
  for (int i = 0; i < n_codes; ++i) {
    ps.push_back(cdj::RecSpur::neu(track0 + i, codes[i]));
    faden.anmelden(ps[i]);
    const int64_t ra = x.rec_spur(track0 + i, 1, codes[i], ps[i]);
    x.lauf(x.kern->sample() + 3 * N);
    PRUEF(x.quittung(ra, 3) != nullptr);
  }
  for (int k = 1; k <= PLAYERS; ++k) x.k35::Lauf::start(k, 2.0);
  const int64_t r60 = x.rec_start(60, 0);
  x.start(0.0, 0);
  for (int i = 0; i < 900; ++i) { x.lauf(x.kern->sample() + N); faden.durchgang(); }
  PRUEF(x.quittung(r60, 2) != nullptr);
  x.stopp(0);
  for (int i = 0; i < 40; ++i) { x.lauf(x.kern->sample() + N); faden.durchgang(); }
  for (int i = 0; i < 20; ++i) faden.durchgang();
  std::vector<int64_t> frames(track0 + n_codes, 0);
  cdj::TakeMeldung mt;
  while (faden.hole_meldung(mt)) {
    if (mt.kennung != 60 || mt.spur < track0 || mt.spur >= track0 + n_codes) continue;
    PRUEF(mt.status == 0 && mt.luecken == 0);
    frames[mt.spur] = mt.frames;
  }
  for (int i = 0; i < n_codes; ++i) {
    const int spur = track0 + i;
    PRUEF(frames[spur] >= WIN_FROM + WINDOW);
    const std::string roh = lies(ordner + "/aufnahme-" + std::to_string(spur) + "-60.f32");
    PRUEF(static_cast<int64_t>(roh.size()) == frames[spur] * 8);
    std::vector<float> left;
    for (int64_t f = 0; f < frames[spur] && static_cast<size_t>(8 * f + 8) <= roh.size(); ++f) {
      float v;
      std::memcpy(&v, roh.data() + 8 * f + 4, 4);   // right channel: the carrier
      left.push_back(v);
    }
    Carriers c;
    if (static_cast<int64_t>(left.size()) >= WIN_FROM + WINDOW) c.add(left.data() + WIN_FROM, static_cast<int>(WINDOW), WIN_FROM, WIN_FROM, WIN_TO);
    const int bound = cdj::player_of_place(members[i]);
    const bool ok = c.carries(bound);
    if (!ok) std::fprintf(stderr, "REC code %d (place %d) records player %d instead of %d\n", codes[i], members[i], c.strongest() + 1, bound);
    PRUEF(ok);
  }
  for (int i = 0; i < n_codes; ++i) {
    const int64_t rd = x.rec_spur(track0 + i, 0, 0, nullptr);
    x.lauf(x.kern->sample() + 3 * N);
    PRUEF(x.quittung(rd, 3) != nullptr && x.kern->aufnahme().spur(track0 + i) == nullptr);
    faden.abmelden(ps[i]);
    cdj::RecSpur::frei(ps[i]);
  }
}

void part_r3(const std::string& dir) {
  int codes[cdj::PULT_REC_CODES_N];
  int members[cdj::PULT_REC_CODES_N];
  int n_codes = 0;
  for (const cdj::PultRecCode& c : cdj::PULT_REC_CODE)
    if (c.kind == cdj::PultRecKind::place && c.active) {
      codes[n_codes] = c.code;
      members[n_codes] = c.member;
      ++n_codes;
    }
  PRUEF(n_codes == cdj::PULT_PLACES);
  for (int from = 0; from < n_codes; from += cdj::REC_MAX_ARM)
    take_of_places(dir, codes + from, members + from, std::min(cdj::REC_MAX_ARM, n_codes - from));
}

// ---- L1 and L2: level reports and envelope occupancy -------------------------------------------------------------------------------------
void part_reports(const std::string& dir) {
  constexpr int64_t RUN_TO = 120000;
  Lauf x(dir, "config/controller/softcontroller.json");
  auto* h = static_cast<cdj_huellen_kopf*>(std::aligned_alloc(64, CDJ_HUELLEN_BYTES));
  cdj_huellen_init(h);
  x.kern->verbinde_huellen(h);
  const int player = 1;   // only player 1 is loaded
  const int bound_place = [&] {
    for (int p = 1; p <= cdj::PULT_PLACES; ++p)
      if (cdj::player_of_place(p) == player) return p;
    return 0;
  }();
  x.laden(player, MATERIAL[player - 1]);
  x.zyklen(10 * N);
  open_faders(x);
  x.start(player, 2.0);
  x.zyklen(WIN_FROM);
  const uint64_t r0 = cdj_lade(&h->w);
  x.zyklen(WIN_TO);
  const uint64_t r1 = cdj_lade(&h->w);
  x.zyklen(RUN_TO);
  // L1: the report rounds are the samples of the master reports inside the window
  std::vector<int64_t> rounds;
  for (const auto& e : x.alle(cdj::Ereignis::PEGEL, "master"))
    if (e.sample >= WIN_FROM && e.sample < WIN_TO) rounds.push_back(e.sample);
  PRUEF(rounds.size() >= 10);
  bool l1 = true;
  for (int p = 1; p <= cdj::PULT_PLACES; ++p) {
    const auto ev = x.alle(cdj::Ereignis::PEGEL, strip_of(p).c_str());
    size_t in_rounds = 0;
    float last = -200.0f;
    for (const auto& e : ev)
      if (e.sample >= WIN_FROM && e.sample < WIN_TO) {
        ++in_rounds;
        last = e.pegel[0];
      }
    const bool pad = cdj::kind_of_place(p) == cdj::PultPlaceKind::pad;
    const bool loaded = p == bound_place;
    if (pad || loaded) l1 = l1 && in_rounds == rounds.size();   // reports in every round
    else l1 = l1 && ev.empty();                                  // an empty deck-kind place reports nothing
    if (loaded) l1 = l1 && last > -60.0f;
  }
  if (!l1) std::fprintf(stderr, "level reports do not follow the kind and the binding (core_melden.cpp pegel_melden, chain E2 task T3)\n");
  PRUEF(l1);
  // L2: the envelope slot of the place bound to the loaded player carries its peak
  const int slot = cdj::envelope_slot_of_place(bound_place);
  float peak = 0.0f;
  PRUEF(r1 - r0 < CDJ_HUELLEN_CAP);
  if (slot >= 0)
    for (uint64_t r = r0; r < r1; ++r) peak = std::max(peak, cdj_huellen_ort(h, r, static_cast<unsigned>(slot))->spitze);
  if (!(peak > 0.01f))
    std::fprintf(stderr, "envelope slot of place %d is not occupied by its bound player (core_signalbox.cpp huellen_block, chain E2 task T3)\n", bound_place);
  PRUEF(peak > 0.01f);
  x.kern->verbinde_huellen(nullptr);
  std::free(h);
}

}  // namespace

int main(int argc, char** argv) {
  const std::string part = argc == 3 && std::string(argv[1]) == "--part" ? argv[2] : "";
  if (part != "routing" && part != "reports") {
    std::fprintf(stderr, "usage: test_binding_probe --part routing|reports\n");
    return 2;
  }
  Arbeitsbestand ab(part == "routing" ? "test_binding_probe" : "test_binding_probe_reports");
  make_material(ab.pfad);
  if (part == "routing") {
    part_r1(ab.pfad);
    part_r2(ab.pfad);
    part_r3(ab.pfad);
  } else {
    part_reports(ab.pfad);
  }
  PRUEF_ENDE();
}
