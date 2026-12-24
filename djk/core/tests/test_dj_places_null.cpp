// One-source net, pin 5 (spec 2026-12-20-one-source, "Proof", part "The net comes first"): a null test through the four DJ places.
//
// Why it exists: test_null_test.cpp nulls the arrangement path only; nothing nulls the four DJ places (deck/1, deck/2, pad/1, pad/2). A place
// whose path differs from the others (an initial value, a gain, a sign, a missing or doubled feed from its player, pad-kind processing) would
// pass every other test. Here the same material plays on all four decks, two of the four places are phase-inverted by their utility
// (util/phase_l and util/phase_r, a matrix {-1, 0, 0, -1} that gives exactly -x), and the master must be exactly 0.0f over the window.
//
// Three pairings (+ keeps the sign, - inverts):
//   P1: invert deck/2 and pad/2   (A+ B- C+ D-)  pairs places of the same kind
//   P2: invert pad/1 and pad/2    (A+ B+ C- D-)  pairs a deck place with a pad place
//   P3: invert deck/2 and pad/1   (A+ B- C- D+)  pairs a deck place with a pad place
// so a single place whose path differs breaks at least two pairings. Control N: P1 plus pad/2/trim 0.1 (D is no longer the exact mirror of
// C), the master must not be zero there; it shows that the check sees a difference of one place. Control S: no inversion, the master must carry
// the sum of the four places (largest |sample| above 0.1); without it a silent master would pass every null.
// In every run the four place taps of the envelope ring (slots 0, 1, 12, 13) must carry signal in the window, so the null is a cancellation
// and not silence.
//
// There is no record mode: the expectation is exact zero, written in the source. Written 2026-12-20 on base commit 6155f8eb8 (tip of train
// B, product code unchanged by this strand). Never loosen a check to a tolerance to make it green; a failing check is a finding.
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <algorithm>
#include <string>

#include "cypherdj/hulls.h"
#include "core35.h"

bool g_waechter = false;

using namespace k35;

namespace {

constexpr const char* MATERIAL = "c1c0000000000e01";
constexpr int64_t WIN_FROM = 60000;
constexpr int64_t WIN_TO = 110000;
constexpr int64_t RUN_TO = 120000;
constexpr float LOUD = 0.01f;

struct Pairing {
  const char* name;
  bool invert[4];   // deck/1, deck/2, pad/1, pad/2
  float trim_d;     // trim of pad/2 in dB, 0 = leave
  float min_abs;    // 0 = the master must be exactly zero, else the largest |sample| must be above this
};

const char* const PLACE[4] = {"deck/1", "deck/2", "pad/1", "pad/2"};
const int TAP_SLOT[4] = {0, 1, 12, 13};  // envelope ring slots of the four place taps (core_signalbox.cpp)

struct Result {
  float max_abs = 0.0f;
  int64_t first_nonzero = -1;
  float tap_peak[4] = {0, 0, 0, 0};
};

Result run(const std::string& dir, const Pairing& p) {
  Lauf x(dir, "config/controller/softcontroller.json");
  auto* h = (cdj_huellen_kopf*)std::aligned_alloc(64, CDJ_HUELLEN_BYTES);
  cdj_huellen_init(h);
  x.kern->verbinde_huellen(h);
  for (int d = 1; d <= 4; ++d) x.laden(d, MATERIAL);
  // The control values are set after the loads on purpose: the deck load command closes the place fader, sets PFL to 0 and resets the stems,
  // so only these rows are overwritten, and only by the load (without the later writes the place faders stay closed and every null would pass vacuously).
  x.zyklen(10 * N);
  PRUEF(x.kern->regler_setzen("keylock", 0.0));
  for (int i = 0; i < 4; ++i) {
    PRUEF(x.kern->regler_setzen((std::string(PLACE[i]) + "/fader").c_str(), 0.0));
    if (p.invert[i]) {
      PRUEF(x.kern->regler_setzen((std::string(PLACE[i]) + "/util/phase_l").c_str(), 1.0));
      PRUEF(x.kern->regler_setzen((std::string(PLACE[i]) + "/util/phase_r").c_str(), 1.0));
    }
  }
  if (p.trim_d != 0.0f) PRUEF(x.kern->regler_setzen("pad/2/trim", p.trim_d));
  for (int d = 1; d <= 4; ++d) x.start(d, 2.0);
  x.zyklen(WIN_FROM);
  const uint64_t r0 = cdj_lade(&h->w);
  x.zyklen(WIN_TO);
  const uint64_t r1 = cdj_lade(&h->w);
  PRUEF(r1 - r0 < CDJ_HUELLEN_CAP);
  x.zyklen(RUN_TO);
  Result res;
  for (int64_t n = WIN_FROM; n < WIN_TO; ++n) {
    const float m = std::max(std::fabs(x.l[n]), std::fabs(x.r[n]));
    if (m != 0.0f && res.first_nonzero < 0) res.first_nonzero = n;
    res.max_abs = std::max(res.max_abs, m);
  }
  for (uint64_t r = r0; r < r1; ++r)
    for (int i = 0; i < 4; ++i) res.tap_peak[i] = std::max(res.tap_peak[i], cdj_huellen_ort(h, r, TAP_SLOT[i])->spitze);
  x.kern->verbinde_huellen(nullptr);
  std::free(h);
  return res;
}

}  // namespace

int main() {
  Arbeitsbestand ab("test_dj_places_null");
  traeger(ab.pfad, MATERIAL, "--freq 1000 --ohne-klick --traeger 0.25");

  const Pairing pairings[5] = {
      {"P1 invert deck/2 + pad/2", {false, true, false, true}, 0.0f, 0.0f},
      {"P2 invert pad/1 + pad/2", {false, false, true, true}, 0.0f, 0.0f},
      {"P3 invert deck/2 + pad/1", {false, true, true, false}, 0.0f, 0.0f},
      {"N  P1 + pad/2/trim 0.1 (control)", {false, true, false, true}, 0.1f, 1e-4f},
      {"S  no inversion (the places sum)", {false, false, false, false}, 0.0f, 0.1f},
  };
  for (const Pairing& p : pairings) {
    const Result r = run(ab.pfad, p);
    std::printf("%s: largest |sample| %.9g (first nonzero %lld), taps deck/1 %.4f deck/2 %.4f pad/1 %.4f pad/2 %.4f\n", p.name,
                (double)r.max_abs, (long long)r.first_nonzero, (double)r.tap_peak[0], (double)r.tap_peak[1], (double)r.tap_peak[2],
                (double)r.tap_peak[3]);
    // all four places carry signal, so a null is a cancellation and not silence
    for (int i = 0; i < 4; ++i) {
      if (!(r.tap_peak[i] > LOUD))
        std::fprintf(stderr, "%s: place %s (slot %d) carries no signal in the window: peak %.6f\n", p.name, PLACE[i], TAP_SLOT[i],
                     (double)r.tap_peak[i]);
      PRUEF(r.tap_peak[i] > LOUD);
    }
    if (p.min_abs == 0.0f) {
      if (r.max_abs != 0.0f)
        std::fprintf(stderr, "%s: the master is not exactly zero: largest |sample| %.9g, first nonzero sample %lld\n", p.name,
                     (double)r.max_abs, (long long)r.first_nonzero);
      PRUEF(r.max_abs == 0.0f);
    } else {
      if (!(r.max_abs > p.min_abs))
        std::fprintf(stderr, "%s: the control does not differ from zero: largest |sample| %.9g (expected above %g)\n", p.name,
                     (double)r.max_abs, (double)p.min_abs);
      PRUEF(r.max_abs > p.min_abs);
    }
  }
  PRUEF_ENDE();
}
