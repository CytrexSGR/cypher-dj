// Card t_7458afe1 ("core dropout, 256 frames" when a project is opened): the swap block of a playback runs on the track pool.
// Opening a project swaps every track at once. Before this fix the swap block ran every Baukasten track serially on the callback: a track whose
// instance is taken over or changed was never lane-capable, and a block in which any sink fades a track out (n_weg) ran the whole phase serially.
// With the seven Baukasten graphs of a synth project that one block took 5.8 to 11.9 ms against a period of 5.33 ms (block 256): one period lost.
//   1 uebernahme:  8 bk tracks appear in an empty playback; the swap block (first take-over of every instance) forks, workers compute units, bit-equal to the serial world
//   2 wechsel:     the same 8 tracks get other instances (bk -> bk, old fades, new takes over in one block): the swap block forks, bit-equal
//   3 weg:         8 bk tracks become 7 with other instances, track 8 leaves the playback (its sink fades it: n_weg): the swap block forks, the fading track runs
//                  in the serial remainder (fade, then its new sink), bit-equal; the next block forks again
//   4 weg_ohne_snap: the playback is unloaded (no snapshot): the fades run serially as before, bit-equal
//   6 geraetewechsel: 8 rb338 tracks become 8 bk tracks (a device change on every track, the old sink fades inside the track's block): the swap block forks, bit-equal
//   5 wechsel_in_ruhe: as 2, but the old instances fell silent first (transport standing): an instance at rest has no fade block (it was reset when it went to
//                  rest and sounds nothing), so the swap computes only the new instances and the ones still sounding; bit-equal
// Counters: blenden() of the bk sink is the number of fade blocks rendered (2: one per track; 5: one per track not at rest, at least one track at rest).
#include <cstdio>
#include <cstring>
#include <memory>
#include <string>

#include "arr_build.h"
#include "bk_help.h"
#include "cypherdj/arr_bk_sink.h"
#include "cypherdj/arr_intern_sink.h"
#include "cypherdj/arr_rb_sink.h"
#include "cypherdj/reverb_pool.h"
#include "check.h"

using namespace arrtest;
using cdj::ArrArt;

namespace {

constexpr int M = 256;
constexpr int N = 8;

struct Welt {
  Treiber t;
  std::unique_ptr<cdj::ArrRbSenke> rb_heap{std::make_unique<cdj::ArrRbSenke>(t.arr)};
  std::unique_ptr<cdj::ArrBkSenke> bk_heap{std::make_unique<cdj::ArrBkSenke>(t.arr)};
  cdj::ArrInternSenke intern{t.arr, rb_heap.get(), bk_heap.get(), nullptr};
  float out[6][cdj::ARR_BLOCK] = {};
  Welt() { t.arr.setze_senke_intern(&intern); }
  void laden(cdj::ArrSnapshot* s, int64_t s0) {
    t.s = s0;
    t.laden(s);
  }
  void block(int64_t s0) {
    for (auto& x : out) std::fill(x, x + cdj::ARR_BLOCK, 0.0f);
    t.arr.block(t.k, s0, M, out[0], out[1], out[2], out[3], out[4], out[5]);
  }
};

struct Pool {
  cdj::HallPool p;
  static cdj::HallPoolEinstellung einst() {
    cdj::HallPoolEinstellung e;
    e.faeden = 3;
    e.frist_us = 1000000;   // no late event from SCHED_OTHER wake jitter
    e.bloecke_us = 5333;
    return e;
  }
  Pool() : p(einst()) { p.setze_fifo_test(true); }
};

cdj::SpurTest kein_tor() {   // as test_arr_spur_pool: the time gates off, every live unit counts
  cdj::SpurTest t;
  t.min_last = 0;
  t.grenze_ns = 10'000'000'000LL;
  t.warte_spaet_ns = 10'000'000'000LL;
  return t;
}

// n bk tracks 1..n with the instances h (generation gen), knob 1 per track
cdj::ArrSnapshot* snap(int64_t nr, int n, CypherBk* const* h, uint64_t gen) {
  Bau b(nr);
  for (int i = 0; i < n; ++i) b.spur(i + 1, ArrArt::intern);
  cdj::ArrSnapshot* s = b.fertig();
  for (int i = 0; i < n; ++i) bkt::spur(s, i + 1, h[i], gen, {{"k1", 0.9f - 0.1f * static_cast<float>(i)}});
  return s;
}

cdj::ArrSnapshot* rb_snap(int64_t nr) {   // N rb338 tracks
  Bau b(nr);
  for (int i = 0; i < N; ++i) b.spur(i + 1, ArrArt::intern);
  cdj::ArrSnapshot* s = b.fertig();
  for (int i = 0; i < N; ++i) {
    cdj::ArrSpur& sp = s->spur[i];
    std::snprintf(sp.geraet, sizeof sp.geraet, "rb338");
    std::snprintf(sp.param[0].name, sizeof sp.param[0].name, "cutoff");
    sp.param[0].wert = 0.2f + 0.05f * static_cast<float>(i);
    sp.n_param = 1;
  }
  return s;
}

void speise(cdj::ArrSenke& s, int spur, int b, int64_t s0) {
  if (b == 0) s.transport_start(spur, s0);
  if (b % 7 == 0) s.note(spur, s0 + (b * 5 + spur * 11) % M, static_cast<uint8_t>(40 + spur * 2), 100, true);
  if (b % 7 == 4) s.note(spur, s0 + (b * 3 + spur * 7) % M, static_cast<uint8_t>(40 + spur * 2), 0, false);
}

bool gleich(const Welt& a, const Welt& r) {
  for (int i = 0; i < cdj::ARR_SPUREN; ++i)
    if (std::memcmp(a.t.arr.spur_bus_l(i), r.t.arr.spur_bus_l(i), sizeof(float) * M) != 0 ||
        std::memcmp(a.t.arr.spur_bus_r(i), r.t.arr.spur_bus_r(i), sizeof(float) * M) != 0)
      return false;
  for (int o = 0; o < 6; ++o)
    if (std::memcmp(a.out[o], r.out[o], sizeof(float) * M) != 0) return false;
  return true;
}

double energie(const Welt& w) {
  double e = 0.0;
  for (int i = 0; i < M; ++i) e += static_cast<double>(w.out[0][i]) * w.out[0][i];
  return e;
}

// art 0: nothing before, 1: N bk tracks with other instances before, 2: as 1 and the new playback has N-1 tracks (track N leaves), 3: as 1 and the playback is unloaded,
// 4: as 1 with 300 silent blocks before the swap (the instances that fall exactly silent go to rest), 5: N rb338 tracks before
void lauf(int art, const char* name) {
  // two sets per world, the pool world and the serial reference, so no instance is shared between them
  CypherBk *alt_a[N], *alt_r[N], *neu_a[N], *neu_r[N];
  const std::string synth = bkt::beispiel("synth-mono");
  for (int i = 0; i < N; ++i) {
    const std::string g = i % 2 ? synth : std::string(bkt::G_T);
    alt_a[i] = bkt::neu(g);
    alt_r[i] = bkt::neu(g);
    neu_a[i] = bkt::neu(g);
    neu_r[i] = bkt::neu(g);
  }
  {
    Pool pool;
    Welt a, ref;
    a.t.arr.setze_hall_pool(&pool.p);
    a.t.arr.setze_spur_pool(1);
    a.t.arr.setze_spur_test(kein_tor());
    cdj::SpurHaken hk;
    hk.warte_worker = 3;   // the first unit of lane 0 waits until every worker computed one: a fork is visible on every lane, no race in the assertions
    a.t.arr.setze_spur_haken(&hk);
    int b = 0;
    bool ok = true;
    double e = 0.0;
    auto bloecke = [&](int n, int spuren) {
      for (int k = 0; k < n; ++k, ++b) {
        const int64_t s0 = static_cast<int64_t>(b) * M;
        for (int i = 0; i < spuren; ++i) {
          speise(a.intern, i, b, s0);
          speise(ref.intern, i, b, s0);
        }
        a.block(s0);
        ref.block(s0);
        ok = ok && gleich(a, ref);
        e += energie(a);
      }
    };
    if (art == 5) {
      a.laden(rb_snap(1), 0);
      ref.laden(rb_snap(1), 0);
      bloecke(20, N);
    } else if (art > 0) {
      a.laden(snap(1, N, alt_a, 1), 0);
      ref.laden(snap(1, N, alt_r, 1), 0);
      bloecke(20, N);   // the old instances play (take-over done, notes sounding)
      if (art == 4) {
        for (int i = 0; i < N; ++i) {   // every note ends, then silence
          a.intern.alle_aus(i, static_cast<int64_t>(b) * M);
          ref.intern.alle_aus(i, static_cast<int64_t>(b) * M);
        }
        bloecke(300, 0);
      }
    } else {
      bloecke(3, 0);    // an empty arrangement runs
    }
    const cdj::ArrSpurLauf& sl = a.t.arr.spur_lauf();
    const int64_t s1 = static_cast<int64_t>(b) * M;
    const int n_neu = art == 2 ? N - 1 : N;
    if (art == 3) {
      a.laden(nullptr, s1);
      ref.laden(nullptr, s1);
    } else {
      a.laden(snap(2, n_neu, neu_a, 2), s1);
      ref.laden(snap(2, n_neu, neu_r, 2), s1);
    }
    const uint64_t par0 = sl.z.blocks_parallel, w0 = sl.einheiten_worker(), weg0 = sl.z.seriell_weg, bl0 = a.bk_heap->blenden();
    const int ruhend = a.bk_heap->ruhend();
    bloecke(1, art == 3 ? 0 : n_neu);   // the swap block
    const uint64_t par1 = sl.z.blocks_parallel, w1 = sl.einheiten_worker();
    if (art == 3) {
      PRUEF(par1 == par0);              // no snapshot: no plan, the fades run in the old serial order
      PRUEF(sl.z.seriell_weg == weg0 + 1);
    } else {
      PRUEF(par1 == par0 + 1);          // the swap block forked
      PRUEF(w1 >= w0 + 3);              // every worker computed at least one unit of the swap block
      PRUEF(sl.z.seriell_weg == weg0);  // a fading track does not make the whole phase serial any more
    }
    const uint64_t bl = a.bk_heap->blenden() - bl0;
    if (art == 1) PRUEF(ruhend == 0 && bl == static_cast<uint64_t>(N));          // every old instance sounded: one fade block each
    if (art == 4) PRUEF(ruhend >= 1 && bl == static_cast<uint64_t>(N - ruhend));  // an instance at rest has no fade block
    bloecke(20, art == 3 ? 0 : n_neu);
    if (art != 3) PRUEF(sl.z.blocks_parallel == par1 + 20);   // and the blocks after it fork too
    PRUEF(ok);
    PRUEF(e > 0.0);   // not silence: equality means something
    std::printf("case %s: gleich=%d swap_fork=%llu swap_worker_units=%llu ruhend=%d blenden=%llu energie=%.3g\n", name, ok ? 1 : 0, (unsigned long long)(par1 - par0),
                (unsigned long long)(w1 - w0), ruhend, (unsigned long long)bl, e);
  }
  for (int i = 0; i < N; ++i) {
    cypher_bk_frei(alt_a[i]);
    cypher_bk_frei(alt_r[i]);
    cypher_bk_frei(neu_a[i]);
    cypher_bk_frei(neu_r[i]);
  }
}

}  // namespace

int main() {
  lauf(0, "1 uebernahme");
  lauf(1, "2 wechsel");
  lauf(2, "3 weg");
  lauf(3, "4 weg_ohne_snap");
  lauf(4, "5 wechsel_in_ruhe");
  lauf(5, "6 geraetewechsel");
  PRUEF_ENDE();
}
