// Time signature phase 2, T2: the arrangement counts bars of n beats (INTERFACES §4.2 /k/taktart). Metronome accent on project multiples of n, count-in of n beats per
// bar, start quant 2 and stop quant 2 on the bar grid of n, REC start inside a running transport at the next project bar, count-in of a recording from the core path.
// 128 BPM = 22 500 samples per beat. Part A drives the Arrangement alone, part B the Kern (command TAKTART, REC_START). Mutations: ARR_TAKTART_VIER, REC_TAKT_VIER.
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <new>
#include <string>
#include <vector>

#include "arr_build.h"
#include "arr_run.h"
#include "cypherdj/recording_thread.h"
#include "check.h"

bool g_waechter = false;
static long g_allokationen = 0;
void* operator new(std::size_t n) {
  if (g_waechter) ++g_allokationen;
  void* p = std::malloc(n ? n : 1);
  if (!p) throw std::bad_alloc();
  return p;
}
void operator delete(void* p) noexcept { std::free(p); }
void operator delete(void* p, std::size_t) noexcept { std::free(p); }

using namespace arrtest;
using cdj::ArrArt;

static constexpr int64_t V = 537;
static constexpr int64_t BEAT = 22500;
static const double G = 0.50118723;   // -6 dB

static std::vector<int64_t> klicks(const std::vector<float>& x, int64_t von, int64_t bis) {
  std::vector<int64_t> k;
  for (int64_t i = von; i < bis && i < static_cast<int64_t>(x.size()); ++i)
    if (std::fabs(x[i]) > 0.05f && (k.empty() || i - k.back() > 1000)) k.push_back(i);
  return k;
}
static float sig(int64_t s) { return 0.0001f * static_cast<float>(s % 9973 + 1); }

int main() {
  {  // A1: 3/4: full level at p = 0, 3, 6, half at 1, 2, 4, 5, 7
    Treiber t;
    t.laden(Bau().spur(1, ArrArt::audio).fertig());
    t.arr.takt_beats(3);
    t.arr.metronom(true, -6.0f, 0);
    t.arr.start(0.0, 0, false, 0, V, 256, t.k);
    t.lauf(7 * BEAT + 2000);
    const auto k = klicks(t.ml, 0, 7 * BEAT + 2000);
    PRUEF(k.size() == 8);
    for (size_t i = 0; i < k.size(); ++i) {
      PRUEF(k[i] == 793 + static_cast<int64_t>(i) * BEAT);
      PRUEF_NAH(t.ml[k[i]], i % 3 == 0 ? G : 0.5 * G, 1e-6);
    }
  }
  {  // A2: count-in of 1 bar in 3/4 is 3 beats: 3 clicks (the first accented), entry at kb + 3 beats, then the ordinary clicks with p = 0 accented; 2 bars: 6 clicks, accents on 0 and 3
    for (const int takte : {1, 2}) {
      Treiber t;
      t.laden(Bau().spur(1, ArrArt::audio).fertig());
      t.arr.takt_beats(3);
      t.arr.metronom(true, -6.0f, 0);
      const int vz = 3 * takte;
      t.arr.start(0.0, 0, false, 0, V, 256, t.k, vz);
      const int64_t einsatz = t.arr.einsatz_sample();
      PRUEF(einsatz == 793 + vz * BEAT);
      t.lauf(einsatz + 2 * BEAT + 2000);
      const auto k = klicks(t.ml, 0, einsatz + 2 * BEAT + 2000);
      PRUEF(static_cast<int>(k.size()) == vz + 3);
      for (int i = 0; i < vz && i < static_cast<int>(k.size()); ++i) PRUEF_NAH(t.ml[k[i]], i % 3 == 0 ? G : 0.5 * G, 1e-6);
      if (static_cast<int>(k.size()) == vz + 3) {
        PRUEF(k[vz] == einsatz);
        PRUEF_NAH(t.ml[k[vz]], G, 1e-6);          // the entry is project beat 0
        PRUEF_NAH(t.ml[k[vz + 1]], 0.5 * G, 1e-6);
        PRUEF_NAH(t.ml[k[vz + 2]], 0.5 * G, 1e-6);
      }
    }
  }
  {  // A3: start quant 2 in 3/4 from start beat 1 at core beat 13.33: the entry is on 1 + 3k = 16 (4/4 would take 17)
    Treiber t;
    t.laden(Bau().spur(1, ArrArt::audio).fertig());
    t.arr.takt_beats(3);
    t.arr.start(1.0, 2, false, 300000, V, 256, t.k);
    PRUEF(t.arr.einsatz_sample() == std::llround(t.k.sample_at(16.0)));
    Treiber u;
    u.laden(Bau().spur(1, ArrArt::audio).fertig());
    u.arr.start(1.0, 2, false, 300000, V, 256, u.k);   // negative control: 4/4 stays on 1 + 4k = 17
    PRUEF(u.arr.einsatz_sample() == std::llround(u.k.sample_at(17.0)));
  }
  {  // A4: stop quant 2 in 3/4 at p = 8.5 ends at p = 9 (4/4: 12): no click from p = 10 on, the click of p = 8 is there
    Treiber t;
    t.laden(Bau().spur(1, ArrArt::audio).fertig());
    t.arr.takt_beats(3);
    t.arr.metronom(true, -6.0f, 0);
    t.arr.start(0.0, 0, false, 0, V, 256, t.k);
    t.lauf(793 + static_cast<int64_t>(8.5 * BEAT) / 256 * 256);
    t.arr.stopp(2, t.s, t.k);
    t.lauf(793 + 14 * BEAT);
    const auto k = klicks(t.ml, 0, 793 + 14 * BEAT);
    PRUEF(!k.empty() && k.back() <= 793 + 9 * BEAT);
    PRUEF(k.size() >= 9 && k[8] == 793 + 8 * BEAT);
  }
  {  // A5: a switch from 4 to 3 while playing: the accents of the old grid stay (p = 0, 4), the next one is the next multiple of 3 (6, 9), p = 8 is half
    Treiber t;
    t.laden(Bau().spur(1, ArrArt::audio).fertig());
    t.arr.metronom(true, -6.0f, 0);
    t.arr.start(0.0, 0, false, 0, V, 256, t.k);
    t.lauf(793 + static_cast<int64_t>(5.2 * BEAT) / 256 * 256);
    t.arr.takt_beats(3);
    t.lauf(793 + 11 * BEAT);
    const auto k = klicks(t.ml, 0, 793 + 11 * BEAT);
    PRUEF(k.size() == 11);
    if (k.size() == 11) {
      const int voll[] = {0, 4, 6, 9};
      for (int i = 0; i < 11; ++i) {
        bool v = false;
        for (int x : voll) v = v || x == i;
        PRUEF_NAH(t.ml[k[i]], v ? G : 0.5 * G, 1e-6);
      }
    }
  }
  // part B: the Kern, command TAKTART, 128 BPM
  k35::Arbeitsbestand ab("test_arr_taktart");
  arr35::Lauf x(ab.pfad, "test_arr_taktart");
  x.bewachen = true;
  const std::string ordner = ab.pfad + "/rec";
  PRUEF(std::system(("mkdir -p " + ordner).c_str()) == 0);
  cdj::AufnahmeFaden faden(ordner);
  x.erz_quelle[0] = sig;
  const int N = k35::N;
  const std::string a = x.ordner.impuls('a', 48000);
  x.lauf(10 * N);
  x.laden(5, "{\"nr\":1,\"art\":\"audio\",\"clips\":[" + x.ordner.clip("c1", 0.0, 0.5, a, 48000) + "]}");
  x.lauf(12 * N);
  cdj::RecSpur* p = cdj::RecSpur::neu(3, 11);
  faden.anmelden(p);
  const int64_t rs = x.rec_spur(3, 1, 11, p);
  cdj::Befehl tb = x.neu(cdj::Befehl::TAKTART);
  tb.nr = 3;
  const int64_t tid = x.sende(tb);
  x.lauf(16 * N);
  PRUEF(x.quittung(rs, 3) != nullptr);
  PRUEF(x.quittung(tid, 1) != nullptr && x.quittung(tid, 3) != nullptr && x.quittung(tid, 6) == nullptr);
  auto lauf_bis = [&](int64_t t) { while (x.kern->sample() < t) { x.lauf(x.kern->sample() + N); faden.durchgang(); } };
  auto aus = [&](int64_t t) { lauf_bis(t); for (int i = 0; i < 30; ++i) { x.lauf(x.kern->sample() + N); faden.durchgang(); } for (int i = 0; i < 30; ++i) faden.durchgang(); };
  {  // B1: REC start inside a running 3/4 transport at command beat 10.1 begins at project beat 12 (4/4: 12 as well at 10.1, so also at 7.4 -> 9, 4/4 would say 8)
    for (const double cmd : {10.1, 7.4}) {
      const int64_t sid = x.start(0.0, 0);
      x.lauf(x.kern->sample() + 4 * N);
      PRUEF(x.quittung(sid, 2) != nullptr);
      const int64_t E = x.quittung(sid, 2) ? x.quittung(sid, 2)->sample : -1;
      lauf_bis((E + static_cast<int64_t>(cmd * BEAT)) / N * N + N);
      const int64_t kennung = cmd > 10 ? 301 : 302;
      const int64_t r = x.rec_start(static_cast<int>(kennung), 0);
      lauf_bis(E + 14 * BEAT);
      PRUEF(x.quittung(r, 2) != nullptr && x.quittung(r, 6) == nullptr);
      const double soll = cmd > 10 ? 12.0 : 9.0;
      if (x.quittung(r, 2)) {
        PRUEF(x.quittung(r, 2)->sample == E + static_cast<int64_t>(soll) * BEAT);
        PRUEF(std::fabs(x.quittung(r, 2)->beat - soll) < 1e-6);
      }
      x.rec_stopp();
      aus(x.kern->sample() + 2 * N);
      x.stopp(0);
      aus(x.kern->sample() + 3 * N);
    }
  }
  {  // B2: count-in of 2 bars from the core path in 3/4: the wait is 6 beats, 6 clicks (switch off, target cue), the accent on the 1st and the 4th
    x.metronom(false, 0.0f, 1);
    x.lauf(x.kern->sample() + 3 * N);
    const int64_t rk = x.rec_start(303, 0, 0, "andreas", 2);
    const int64_t sid = x.start(0.0, 0);
    aus(x.kern->sample() + 40 * BEAT / N * N / 2);
    PRUEF(x.quittung(rk, 1) != nullptr && x.quittung(sid, 2) != nullptr && x.quittung(rk, 2) != nullptr);
    const int64_t entry = x.quittung(sid, 2) ? x.quittung(sid, 2)->sample : -1;
    if (x.quittung(rk, 2)) PRUEF(x.quittung(rk, 2)->sample == entry);
    const auto kl = klicks(x.cue_l, entry - 8 * BEAT - 2000, entry + 2 * BEAT);
    PRUEF(kl.size() == 6);
    for (int i = 0; i < 6 && i < static_cast<int>(kl.size()); ++i) {
      PRUEF(kl[i] == entry - (6 - i) * BEAT + x.vh);
      if (i > 0) PRUEF_NAH(std::fabs(x.cue_l[kl[i]]) * (i % 3 == 0 ? 1.0 : 2.0), std::fabs(x.cue_l[kl[0]]), 1e-4);
    }
    x.rec_stopp();
    x.stopp(0);
    aus(x.kern->sample() + 3 * N);
  }
  PRUEF(g_allokationen == 0);
  PRUEF_ENDE();
}
