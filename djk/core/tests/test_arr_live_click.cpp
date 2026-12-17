// Live capture K1 (INTERFACES §4.7 /k/live/klick): a click that does not depend on the production transport. Part A drives the Arrangement alone with no project loaded
// (the quiet path of block()): the continuous click on whole core beats from ab_beat on with the accent on the bar grid of takt_nd(), the count-in that ends right before ab_beat
// with the accent at j % n == 0, beats before 0, one click where both kinds meet, the stop, the lock, the hold-back while the production click sounds. Part B drives the Kern
// (command LIVE_KLICK: receipts 1 and 3, ki_gestoppt for cypher, ausserhalb_bereich). 128 BPM = 22 500 samples per beat, the core beat c sits at sample 22 500 * c.
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

#include "arr_build.h"
#include "arr_run.h"
#include "check.h"

bool g_waechter = false;

using namespace arrtest;
using cdj::ArrArt;

static constexpr int64_t BEAT = 22500;
static constexpr int64_t V = 537;
static const double G = 0.50118723;   // -6 dB

// the click positions (the first sample above the threshold after a gap) in [von, bis)
static std::vector<int64_t> klicks(const std::vector<float>& x, int64_t von, int64_t bis) {
  std::vector<int64_t> k;
  for (int64_t i = von < 0 ? 0 : von; i < bis && i < static_cast<int64_t>(x.size()); ++i)
    if (std::fabs(x[i]) > 0.05f && (k.empty() || i - k.back() > 1000)) k.push_back(i);
  return k;
}

// the expected click: core beat -> full (accent) or half level
struct Soll {
  int beat;
  bool akzent;
};
static void pruefe_klicks(const Treiber& t, int von_beat, int bis_beat, const std::vector<Soll>& soll, int64_t versatz = 0) {
  const auto k = klicks(t.ml, von_beat * BEAT - 100, bis_beat * BEAT - 100);
  std::printf("  beats %d..%d: %zu clicks (expected %zu):", von_beat, bis_beat, k.size(), soll.size());
  for (const int64_t s : k) std::printf(" %.3f(%.2f)", static_cast<double>(s) / BEAT, static_cast<double>(t.ml[s]));
  std::printf("\n");
  PRUEF(k.size() == soll.size());
  for (size_t i = 0; i < k.size() && i < soll.size(); ++i) {
    PRUEF(k[i] == soll[i].beat * BEAT + versatz);
    PRUEF_NAH(t.ml[k[i]], soll[i].akzent ? G : 0.5 * G, 1e-6);
  }
}

int main() {
  {  // A1: continuous click in 4/4 from ab_beat 2.5: first click on the whole beat 3, accent on 4 and 8, no project, transport stopped, production switch off
    Treiber t;
    t.arr.metronom(false, -6.0f, 0);
    t.arr.live_klick(true, 2.5, 0, 4);
    PRUEF(t.arr.live_klick_aktiv());
    t.lauf(12 * BEAT);
    pruefe_klicks(t, 0, 12, {{3, false}, {4, true}, {5, false}, {6, false}, {7, false}, {8, true}, {9, false}, {10, false}, {11, false}});
  }
  {  // A2: ab_beat 0 clicks on beat 0 at once; 3/4 accents at 0, 3, 6; 7/4 at 0 and 7
    for (const int n : {3, 7}) {
      Treiber t;
      t.arr.takt_beats(n);
      t.arr.metronom(false, -6.0f, 0);
      t.arr.live_klick(true, 0.0, 0, n);
      t.lauf(9 * BEAT);
      std::vector<Soll> soll;
      for (int b = 0; b < 9; ++b) soll.push_back({b, b % n == 0});
      pruefe_klicks(t, 0, 9, soll);
    }
  }
  {  // A3: the continuous click reads the bar length as it is when it places a click: 4/4 up to beat 5, then 3/4: accents on 4 (4/4) and 6, 9 (3/4)
    Treiber t;
    t.arr.metronom(false, -6.0f, 0);
    t.arr.live_klick(true, 0.0, 0, 4);
    t.lauf(5 * BEAT + 4000);
    t.arr.takt_beats(3);
    t.lauf(10 * BEAT);
    pruefe_klicks(t, 0, 10, {{0, true}, {1, false}, {2, false}, {3, false}, {4, true}, {5, false}, {6, true}, {7, false}, {8, false}, {9, true}});
  }
  {  // A4: count-in of 2 bars in 4/4 that ends before ab_beat 11: clicks on 3 .. 10 (j = 8 .. 1), accents on 3 and 7 (j % 4 == 0, not the core grid), none on 11, then silence
    Treiber t;
    t.arr.metronom(false, -6.0f, 0);
    t.arr.live_klick(true, 11.0, 2, 4);
    PRUEF(t.arr.live_klick_aktiv());
    t.lauf(14 * BEAT);
    pruefe_klicks(t, 0, 14, {{3, true}, {4, false}, {5, false}, {6, false}, {7, true}, {8, false}, {9, false}, {10, false}});
    PRUEF(!t.arr.live_klick_aktiv());   // spent after the last click
  }
  {  // A5: count-in of 1 bar in 3/4 ending before beat 8: clicks on 5, 6, 7, the accent on 5 only
    Treiber t;
    t.arr.takt_beats(3);
    t.arr.metronom(false, -6.0f, 0);
    t.arr.live_klick(true, 8.0, 1, 3);
    t.lauf(10 * BEAT);
    pruefe_klicks(t, 0, 10, {{5, true}, {6, false}, {7, false}});
  }
  {  // A6: beats before core beat 0 are skipped: ab_beat 2 with 1 bar of 4 leaves the beats 0 and 1 (j = 2, 1), both without the accent (j = 4 would have been on beat -2)
    Treiber t;
    t.arr.metronom(false, -6.0f, 0);
    t.arr.live_klick(true, 2.0, 1, 4);
    t.lauf(4 * BEAT);
    pruefe_klicks(t, 0, 4, {{0, false}, {1, false}});
  }
  {  // A7: a beat that carries both clicks gets one click and the count-in wins: continuous from 0, count-in of 1 bar before 6 (beats 2 .. 5, accent on 2). Core beat 4 is on the
     // core grid, but it is j = 2 of the count-in: half level, once. Each beat 0 .. 7 has exactly one click.
    Treiber t;
    t.arr.metronom(false, -6.0f, 0);
    t.arr.live_klick(true, 0.0, 0, 4);
    t.arr.live_klick(true, 6.0, 1, 4);
    t.lauf(8 * BEAT);
    pruefe_klicks(t, 0, 8, {{0, true}, {1, false}, {2, true}, {3, false}, {4, false}, {5, false}, {6, false}, {7, false}});
  }
  {  // A8: an = 0 stops the continuous click; an = 0 with takte above 0 cancels only the count-in; a new start replaces the earlier one
    Treiber t;
    t.arr.metronom(false, -6.0f, 0);
    t.arr.live_klick(true, 0.0, 0, 4);
    t.lauf(3 * BEAT + 4000);
    t.arr.live_klick(false, 0.0, 0, 4);
    PRUEF(!t.arr.live_klick_aktiv());
    t.lauf(8 * BEAT);
    pruefe_klicks(t, 0, 8, {{0, true}, {1, false}, {2, false}, {3, false}});
    Treiber u;
    u.arr.metronom(false, -6.0f, 0);
    u.arr.live_klick(true, 0.0, 0, 4);
    u.arr.live_klick(true, 9.0, 2, 4);
    u.arr.live_klick(false, 0.0, 2, 4);   // cancels the count-in, the continuous click stays
    PRUEF(u.arr.live_klick_aktiv());
    u.lauf(6 * BEAT);
    pruefe_klicks(u, 0, 6, {{0, true}, {1, false}, {2, false}, {3, false}, {4, true}, {5, false}});
    Treiber w;
    w.arr.metronom(false, -6.0f, 0);
    w.arr.live_klick(true, 6.0, 0, 4);
    w.arr.live_klick(true, 2.0, 0, 4);    // replaces the first start
    w.lauf(5 * BEAT);
    pruefe_klicks(w, 0, 5, {{2, false}, {3, false}, {4, true}});
  }
  {  // A9: the click sounds a block that arrives late as well: ab_beat in the past starts on the next whole beat
    Treiber t;
    t.arr.metronom(false, -6.0f, 0);
    t.lauf(3 * BEAT + 100);
    t.arr.live_klick(true, 1.0, 0, 4);   // beat 1 is long gone: the first click is beat 4
    t.lauf(7 * BEAT);
    pruefe_klicks(t, 3, 7, {{4, true}, {5, false}, {6, false}});
  }
  {  // A10: the lock (test mode, render) keeps it quiet, the click sounds as soon as the lock is lifted
    Treiber t;
    t.arr.metronom(false, -6.0f, 0);
    t.arr.sperre_metronom(true);
    t.arr.live_klick(true, 0.0, 0, 4);
    t.lauf(3 * BEAT);
    PRUEF(klicks(t.ml, 0, 3 * BEAT).empty());
    t.lauf(3 * BEAT + 4000);   // beat 3 passed under the lock: it is not caught up
    t.arr.sperre_metronom(false);
    t.lauf(6 * BEAT);
    pruefe_klicks(t, 3, 6, {{4, true}, {5, false}});
  }
  {  // A11: independent of the production transport and its switch: a running transport with the production click off carries the live click on the core beats
    Treiber t;
    t.laden(Bau().spur(1, ArrArt::audio).fertig());
    t.arr.metronom(false, -6.0f, 0);
    t.arr.start(0.0, 0, false, 0, V, 256, t.k);
    t.arr.live_klick(true, 0.0, 0, 4);
    t.lauf(7 * BEAT + 2000);
    const auto k = klicks(t.ml, 0, 7 * BEAT + 2000);
    PRUEF(k.size() == 8);
    for (size_t i = 0; i < k.size(); ++i) PRUEF(k[i] == static_cast<int64_t>(i) * BEAT + t.arr.pdc_latenz());
  }
  {  // A12: the production click holds the live click back: both on, the beats carry the production clicks only (project beat p at 793 + p * BEAT), eight of them, each of one level
    Treiber t;
    t.laden(Bau().spur(1, ArrArt::audio).fertig());
    t.arr.metronom(true, -6.0f, 0);
    t.arr.start(0.0, 0, false, 0, V, 256, t.k);
    t.arr.live_klick(true, 1.0, 0, 4);   // from beat 1: the transport has entered (sample 793) long before, so every block is the production click's
    t.lauf(7 * BEAT + 2000);
    const auto k = klicks(t.ml, 0, 7 * BEAT + 2000);
    PRUEF(k.size() == 8);
    for (size_t i = 0; i < k.size(); ++i) {
      PRUEF(k[i] == 793 + static_cast<int64_t>(i) * BEAT);
      PRUEF_NAH(t.ml[k[i]], i % 4 == 0 ? G : 0.5 * G, 1e-6);
    }
  }
  // part B: the Kern, command LIVE_KLICK, target cue (the click is easy to read there)
  k35::Arbeitsbestand ab("test_arr_live_klick");
  arr35::Lauf x(ab.pfad, "test_arr_live_klick");
  using B = cdj::Befehl;
  const int N = k35::N;
  x.lauf(6 * N);
  x.metronom(false, -6.0f, 1);
  auto live = [&](const char* quelle, int an, double ab_beat, int takte) {
    B b = x.neu(B::LIVE_KLICK, quelle);
    b.an = an;
    b.ab_beat = ab_beat;
    b.nr = takte;
    return x.sende(b);
  };
  {  // B1: andreas, continuous click from beat 3 on: receipts 1 and 3 (no 2), the clicks on the core beats 3 and 4 in the cue sum, the accent on 4 (the Kern is in 4/4)
    const int64_t id = live("andreas", 1, 3.0, 0);
    x.lauf(x.kern->sample() + 10 * BEAT / N * N);
    PRUEF(x.quittung(id, 1) != nullptr && x.quittung(id, 3) != nullptr && x.quittung(id, 6) == nullptr && x.quittung(id, 2) == nullptr);
    const auto kl = klicks(x.cue_l, 2 * BEAT, 6 * BEAT);
    PRUEF(kl.size() == 3);   // beats 3, 4, 5
    if (kl.size() == 3) {
      PRUEF(kl[0] == 3 * BEAT + x.vh && kl[1] == 4 * BEAT + x.vh);
      PRUEF_NAH(std::fabs(x.cue_l[kl[1]]), 2.0 * std::fabs(x.cue_l[kl[0]]), 1e-4);
    }
    live("andreas", 0, 0.0, 0);
    x.lauf(x.kern->sample() + 3 * N);
  }
  {  // B2: ranges: an = 2, a negative or non-finite ab_beat and takte above 16 are refused ausserhalb_bereich at the backstop of the Kern, the click stays off
    const int64_t a = live("andreas", 2, 20.0, 0);
    const int64_t b = live("andreas", 1, -1.0, 0);
    const int64_t c = live("andreas", 1, 20.0, 17);
    const int64_t d = live("andreas", 1, std::nan(""), 0);
    x.lauf(x.kern->sample() + 3 * N);
    for (const int64_t id : {a, b, c, d}) PRUEF(x.quittung(id, 6) && x.quittung(id, 6)->grund == "ausserhalb_bereich" && !x.quittung(id, 1));
  }
  {  // B3: Stop Cypher: the source cypher is refused ki_gestoppt, andreas is not
    const int64_t vorher = live("cypher", 1, 30.0, 0);
    x.lauf(x.kern->sample() + 3 * N);
    PRUEF(x.quittung(vorher, 1) != nullptr && x.quittung(vorher, 3) != nullptr);   // before the stop: negative control
    live("andreas", 0, 0.0, 0);
    x.sende(x.neu(B::KI_STOPP, "andreas"));
    x.lauf(x.kern->sample() + 3 * N);
    const int64_t cy = live("cypher", 1, 30.0, 0);
    const int64_t an = live("andreas", 1, 30.0, 0);
    x.lauf(x.kern->sample() + 3 * N);
    PRUEF(x.quittung(cy, 6) && x.quittung(cy, 6)->grund == "ki_gestoppt" && !x.quittung(cy, 1));
    PRUEF(x.quittung(an, 1) != nullptr && x.quittung(an, 3) != nullptr);
    live("andreas", 0, 0.0, 0);
    x.lauf(x.kern->sample() + 3 * N);
  }
  PRUEF_ENDE();
}
