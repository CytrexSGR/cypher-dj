// Beat FX per Strudel stream: spur/<n>/fx/1 and /fx/2 of a `strom` track (the page's erz/<n>/fx/<u> alias) open the beat FX instance of the track, like the one of a launcher track (test_arr_spur_lane case 3).
// Until now only a track with cells held a pool slot, so the rows of a strom track were switches that did nothing. The pool is the 8 launcher tracks plus 8 stream tracks (ARR_FX_POOL).
// 128 BPM: 22 500 samples per beat, blocks of 256. The stream is a 2250-sample burst of a sine, then silence, so the echo repeats stand out.
// Cases: F1 a strom track holds a pool slot, the slot follows the stream (the track moves to another index, the slot stays), a track that leaves gives it back
//        F2 FX 1 (unit 0, echo 0.25 beat) assigned from the start: the repeats are in the DJ pair; unit configured with the row off is bit-equal to a run without any unit setting
//        F3 FX 2 (unit 1) the same, and the two units are separate rows
//        F4 closing the row after the burst lets the repeats ring out (the tail is there; the dry run is silent behind the burst)
//        F5 eight strom tracks hold eight different slots at once, none of them the slot of a launcher track
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <memory>
#include <set>
#include <vector>

#include "arr_build.h"
#include "cypherdj/arr_stream_sink.h"
#include "cypherdj/quellpuffer.h"
#include "check.h"

bool g_waechter = false;

using namespace arrtest;
using cdj::ArrArt;

static constexpr int64_t V = 537;
static constexpr int KAN = cdj::PULT_PLACES;   // one DJ output per place of pult.json
static constexpr int STROM = 5;
static constexpr int64_t BL = 256;
static constexpr int64_t K = 184 * 256;       // after the count-in and the blends, on a block start
static constexpr int64_t BURST = 2250;
static constexpr int64_t E = K + 4 * 22500;   // four beats behind the burst
#define TR(n) auto n##_p = std::make_unique<Treiber>(); Treiber& n = *n##_p;

static float burst_wert(int64_t s) { return s >= K && s < K + BURST ? 0.4f * std::sin(0.05f * static_cast<float>(s % 100000)) : 0.0f; }

struct Bank {
  std::unique_ptr<float[]> mem{new float[cdj::QP_PUFFER * cdj::MIX_BLOCK]()};
  cdj::Quellpuffer q;
  Bank() { q.binde(mem.get()); }
};

// the DJ pair of channel 3 (pair index 2) of a run in which the stream `fluss` carries the burst; `schritt(blockanfang)` runs before the block
template <class F>
static std::vector<float> lauf(Treiber& t, cdj::Quellpuffer& q, int fluss, int64_t bis, F schritt) {
  std::vector<float> aus;
  float b[6][cdj::ARR_BLOCK];
  float dl[KAN][cdj::ARR_BLOCK], dr[KAN][cdj::ARR_BLOCK];
  while (t.s < bis) {
    const int n = t.n;
    schritt(t.s);
    q.leeren(n);
    for (int i = 0; i < n; ++i) {
      q.strom_l[fluss - 1][i] = burst_wert(t.s + i);
      q.strom_r[fluss - 1][i] = burst_wert(t.s + i);
    }
    for (auto& x : b) std::fill(x, x + n, 0.0f);
    float* pl[KAN];
    float* pr[KAN];
    for (int c = 0; c < KAN; ++c) {
      std::fill(dl[c], dl[c] + n, 0.0f);
      std::fill(dr[c], dr[c] + n, 0.0f);
      pl[c] = dl[c];
      pr[c] = dr[c];
    }
    t.arr.dj_ausgang(pl, pr);
    t.arr.block(t.k, t.s, n, b[0], b[1], b[2], b[3], b[4], b[5]);
    aus.insert(aus.end(), dl[2], dl[2] + n);
    t.s += n;
  }
  return aus;
}
static auto nichts = [](int64_t) {};

// track `nr` on `strom` into group 1 into DJ output 3 (pair index 2)
static cdj::ArrSnapshot* snap(int nr, int strom) {
  Bau b(1);
  b.spur(nr, ArrArt::strom).ausgang(nr, 1);
  cdj::ArrSnapshot* s = b.fertig();
  s->spur[nr - 1].strom = static_cast<int8_t>(strom);
  s->live = true;
  s->gruppe_dj[0] = 3;
  return s;
}
static int reg(Treiber& t, const char* pfad) {
  const int r = t.tab.suche(pfad);
  if (r < 0) std::fprintf(stderr, "no row %s\n", pfad);
  PRUEF(r >= 0);
  return r;
}
static double spitze(const std::vector<float>& x, int64_t von, int64_t bis) {
  double m = 0.0;
  for (int64_t i = von; i < bis && i < static_cast<int64_t>(x.size()); ++i) m = std::max(m, static_cast<double>(std::fabs(x[static_cast<size_t>(i)])));
  return m;
}
static bool gleich(const std::vector<float>& a, const std::vector<float>& b) {
  return a.size() == b.size() && std::memcmp(a.data(), b.data(), a.size() * sizeof(float)) == 0;
}

// one run: track 1 on STROM; `fx` = the row (0 none, 1 or 2) switched on from the start; `einheiten` = both units configured (echo, phaser)
static std::vector<float> lauf_mit(int fx, bool einheiten, int64_t zu_bei = -1) {
  TR(t)
  Bank bk;
  cdj::ArrStromSenke se(t.arr, bk.q);
  t.arr.setze_senke_strom(&se);
  if (einheiten) {
    t.arr.fx_einheit_setze(0, cdj::BeatFx::ECHO, 0.25, 1.0f, 0.5f, true);
    t.arr.fx_einheit_setze(1, cdj::BeatFx::ECHO, 0.5, 1.0f, 0.5f, true);
  }
  t.arr.fx_takt(0.0, 1.0 / 22500.0);
  const int row = fx > 0 ? reg(t, fx == 1 ? "spur/1/fx/1" : "spur/1/fx/2") : -1;
  if (row >= 0) t.arr.setze_sofort(row, 1.0f);
  t.laden(snap(1, STROM));
  t.arr.start(0.0, 0, false, 0, V, 256, t.k);
  return lauf(t, bk.q, STROM, E, [&](int64_t st) {
    if (row >= 0 && zu_bei >= 0 && st == zu_bei) t.arr.setze_sofort(row, 0.0f);
  });
}

int main() {
  const int64_t A = K + 5625 + 600, B = K + 5625 + 1600;   // inside the first echo repeat of unit 0 (0.25 beat = 5625 samples behind the burst)
  const int64_t A2 = K + 11250 + 600, B2 = K + 11250 + 1600;   // inside the first repeat of unit 1 (0.5 beat)
  const std::vector<float> trocken = lauf_mit(0, false);
  PRUEF(spitze(trocken, K, K + BURST) > 0.1);          // the stream plays dry
  PRUEF(spitze(trocken, K + BURST + 300, E) == 0.0);   // silent behind the burst

  // F1 slots
  {
    TR(t)
    Bank bk;
    cdj::ArrStromSenke se(t.arr, bk.q);
    t.arr.setze_senke_strom(&se);
    t.laden(snap(1, STROM));
    const int s1 = t.arr.fx_slot(0);
    PRUEF(s1 >= 0);
    t.laden(snap(3, STROM));   // the same stream on track 3: the slot stays with the stream
    PRUEF(t.arr.fx_slot(2) == s1);
    PRUEF(t.arr.fx_slot(0) < 0);
    t.laden(snap(1, 7));       // another stream: another identity, the slot is free to move
    PRUEF(t.arr.fx_slot(0) >= 0);
    Bau leer(1);
    cdj::ArrSnapshot* s = leer.fertig();
    s->live = true;
    t.laden(s);
    PRUEF(t.arr.fx_slot(0) < 0 && t.arr.fx_slot(2) < 0);
    std::printf("F1: strom track holds a pool slot, the slot follows the stream, a gone track gives it back\n");
  }

  // F2 FX 1
  {
    const std::vector<float> fx = lauf_mit(1, true);
    const std::vector<float> aus = lauf_mit(0, true);
    const double rep = spitze(fx, A, B);
    std::printf("F2: echo repeat of FX 1 on a strom track: peak %.4f (dry %.4f)\n", rep, spitze(trocken, A, B));
    PRUEF(rep > 0.01);                                 // the repeat is there
    PRUEF(spitze(trocken, A, B) == 0.0);               // and not in the dry run
    PRUEF(gleich(aus, trocken));                       // units configured, row off: bit-equal to no unit at all
  }

  // F3 FX 2, the units are separate
  {
    const std::vector<float> fx2 = lauf_mit(2, true);
    const std::vector<float> fx1 = lauf_mit(1, true);
    std::printf("F3: FX 2 repeat at 0.5 beat: %.4f, FX 1 does not make it: %.4f\n", spitze(fx2, A2, B2), spitze(fx1, A2, B2));
    PRUEF(spitze(fx2, A2, B2) > 0.01);
    PRUEF(spitze(fx2, A, B) == 0.0);                   // unit 1 does not repeat at 0.25 beat
    PRUEF(spitze(fx1, A, B) > 0.01);
    PRUEF(spitze(fx1, A2, B2) < spitze(fx1, A, B));    // unit 0 repeats at its own spacing, fading
  }

  // F4 close the row behind the burst: the tail rings out
  {
    const std::vector<float> zu = lauf_mit(1, true, K + 4 * BL);
    std::printf("F4: row closed behind the burst: repeat peak %.4f\n", spitze(zu, A, B));
    PRUEF(spitze(zu, A, B) > 0.01);
  }

  // F5 eight strom tracks, eight slots
  {
    TR(t)
    Bank bk;
    cdj::ArrStromSenke se(t.arr, bk.q);
    t.arr.setze_senke_strom(&se);
    const int ids[8] = {1, 2, 3, 5, 6, 7, 9, 10};
    Bau b(1);
    for (int i = 0; i < 8; ++i) b.spur(i + 1, ArrArt::strom).ausgang(i + 1, 1);
    cdj::ArrSnapshot* s = b.fertig();
    for (int i = 0; i < 8; ++i) s->spur[i].strom = static_cast<int8_t>(ids[i]);
    s->live = true;
    s->gruppe_dj[0] = 3;
    t.laden(s);
    std::set<int> belegt;
    for (int i = 0; i < 8; ++i) {
      PRUEF(t.arr.fx_slot(i) >= 0);
      belegt.insert(t.arr.fx_slot(i));
    }
    PRUEF(belegt.size() == 8);
    std::printf("F5: eight stream tracks, eight different slots\n");
  }

  PRUEF_ENDE();
  return 0;
}
