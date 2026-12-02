// Strand 13 slice 5 (task 5.2): linear-phase EQ stages in the arrangement core. A stage PROPERTY `linear` on an eq stage (ArrStufe::linear, playback field `linear`) runs the slot on one of
// ARR_LIN_MOTOREN engines (FIR, eq_lin.h, latency 2048 samples); the rows 1..58 of the stage feed a design thread through a mailbox, the callback never waits for it.
// Cases:
// 1 verzoegerung (the stage delays the path by exactly EQ_LIN_LATENZ = 2048 samples, bands off: the impulse comes out whole; a bypassed linear stage keeps the delay (D10); a normal eq
//   delays by its own 69, as the control that the measurement sees a delay at all; the snapshot's pdc.gesamt is 2048),
// 2 pdc_ausrichtung (two tracks with one click each, one of them through a linear stage: ONE click in the sum; with the table zeroed there are TWO, 2048 samples apart),
// 3 gain_kommt_an (synchronous design: a Bell +6 dB on a 200 Hz sine arrives within 3 blocks of 1024 and ends at the level of the normal eq within 0.5 dB; no step above 0.05 on the way;
//   the metric bites: a hard jump of the same signal shows a step above 0.05; a stage that is bypassed first and switched on with the change does not click either),
// 4 asynchron (the design thread: the same change arrives within 4 s (it takes a few ms), no step above 0.05, and no allocation, no lock and no sleep in the blocks, also over a swap that removes the stage),
// 5 lader (the playback file: `linear` on an eq stage loads with latenz 2048; 16 linear stages load, the 17th is refused with zu_viele_linear; `linear` on a saturator or a non-boolean is refused),
// 6 motoren (a stage that stays keeps its engine; a stage that stays and turns linear takes one; a stage that leaves and one that enters in the same swap exchange the engine; 16 engines are exhausted by 16 stages and a tail is cut to make room),
// 7 groessen (the sizes: ArrStufe did not grow, the pool constants),
// 8 live_ist_iir (owner decision 2026-12-02: linear phase is a render-only property. A playback loaded for real time (lade_wiedergabe offline false, the default) turns `linear` into the normal IIR EQ stage: no engine,
//   latency and pdc.gesamt of a normal eq (not 2048), no zu_viele_linear for 17 stages, and the output through the stage with bands set is bit-equal to the same project without `linear`),
// 9 statisch (the stage is a STATIC EQ in both modes: a live load of a linear stage with a dynamic band and a key is bit-equal to the same stage with dynamics and key off; the plain stage with them differs).
// Cases 5 and 6 and the offline half of 5 load with offline true (the render's way); the offline render keeps the alignment check in test_render_eq_linear.
// Mutations (CMakeLists.txt): INS_LIN_OHNE_LATENZ (1, 2: the arrangement does not know the delay), INS_LIN_BYPASS_KALT (3: a bypassed stage does not convolve, its switch-on clicks).
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <memory>
#include <string>
#include <thread>
#include <vector>

#include "arr_build.h"
#include "arr_file.h"
#include "cypherdj/arr_inserts.h"
#include "cypherdj/arr_pdc.h"
#include "cypherdj/arr_playback.h"
#include "check.h"
#include "alloc_intercept.h"   // last: replaces malloc and relatives. Exactly one translation unit per program includes it.

using namespace arrtest;
using cdj::ArrArt;
using cdj::ArrInsArt;
using cdj::ArrStufe;

#define TR(x) auto x##_p = std::make_unique<Treiber>(); Treiber& x = *x##_p;
static constexpr int64_t V = 537;
static constexpr double PI = 3.14159265358979323846;

static int reg(Treiber& t, const std::string& pfad) {
  const int r = t.tab.suche(pfad.c_str());
  if (r < 0) std::fprintf(stderr, "no row %s\n", pfad.c_str());
  PRUEF(r >= 0);
  return r;
}
static void setze(Treiber& t, const std::string& pfad, float w) { t.arr.setze_sofort(reg(t, pfad), w); }

static ArrStufe eq_stufe(int slot, bool linear) {
  ArrStufe s{ArrInsArt::eq, static_cast<uint8_t>(slot), true};
  s.linear = linear;
  if (linear) s.latenz = static_cast<uint16_t>(cdj::EQ_LIN_LATENZ);
  return s;
}

struct Lage {
  int64_t pos = -1;       // index of the largest |sample| at the PM tap
  double spitze = 0.0;
  int gesamt = 0;         // pdc.gesamt of the snapshot
  int treffer = 0;        // samples above a tenth of the peak
};
static Lage messe(const Treiber& t) {
  Lage l;
  for (int64_t i = 0; i < static_cast<int64_t>(t.pml.size()); ++i)
    if (std::fabs(t.pml[i]) > l.spitze) { l.spitze = std::fabs(t.pml[i]); l.pos = i; }
  for (float x : t.pml) l.treffer += std::fabs(x) > 0.1 * l.spitze ? 1 : 0;
  l.gesamt = t.arr.snapshot()->pdc.gesamt;
  return l;
}

// one impulse track, `kette` nullptr: no chain; `eq_an` the row ins/eq/1/an
static Lage impuls_lauf(const ArrStufe* st, bool eq_an) {
  auto au = Audio::impuls(400000);
  TR(t)
  t.arr.setze_lin_synchron();
  Bau b(1);
  b.spur(1, ArrArt::audio).clip(1, "c1", 0.0, 8.0, &au->a);
  if (st) b.kette(1, {*st});
  t.laden(b.fertig());
  setze(t, "ins/eq/1/an", eq_an ? 1.0f : 0.0f);
  t.arr.start(0.0, 2, false, 0, V, 256, t.k);
  t.lauf(140000);
  return messe(t);
}

// two impulse tracks (equal level, both centred), a chain on track 1 only; zero_pdc: the delay compensation table is wiped (the positive control)
static Lage summe_lauf(const ArrStufe* st, bool zero_pdc) {
  auto au = Audio::impuls(400000);
  TR(t)
  t.arr.setze_lin_synchron();
  Bau b(1);
  b.spur(1, ArrArt::audio).spur(2, ArrArt::audio);
  b.clip(1, "c1", 0.0, 8.0, &au->a).clip(2, "c2", 0.0, 8.0, &au->a);
  if (st) b.kette(1, {*st});
  cdj::ArrSnapshot* s = b.fertig();
  if (zero_pdc) s->pdc = cdj::ArrPdcTabelle{};
  t.laden(s);
  setze(t, "ins/eq/1/an", 1.0f);
  t.arr.start(0.0, 2, false, 0, V, 256, t.k);
  t.lauf(140000);
  return messe(t);
}

// a 200 Hz sine through one eq stage (linear or normal) with band 1 a Bell at 200 Hz; blocks of 1024. After PRE blocks the gain goes to +6 dB; the PM tap of every block is kept.
struct Sinus {
  std::unique_ptr<Treiber> tp = std::make_unique<Treiber>();
  std::unique_ptr<Audio> au = Audio::sinus(400000, 200.0, 0.25f);
  int pre = 100;   // the transport starts on the next bar (quant 2): the clip sounds from sample 90000, so the sine is in for about 12 blocks before the change
  std::vector<double> rms;   // per block of 1024
  size_t k_aender = 0;       // block index of the first block after the change
  void lauf(bool linear, bool synchron, bool bypass_vorher = false) {
    Treiber& t = *tp;
    t.n = 1024;
    if (synchron) t.arr.setze_lin_synchron();
    Bau b(1);
    b.spur(1, ArrArt::audio).clip(1, "c1", 0.0, 8.0, &au->a);
    b.kette(1, {eq_stufe(0, linear)});
    t.laden(b.fertig());
    setze(t, "ins/eq/1/an", bypass_vorher ? 0.0f : 1.0f);
    setze(t, "ins/eq/1/b1/an", 1.0f);
    setze(t, "ins/eq/1/b1/typ", 0.0f);
    setze(t, "ins/eq/1/b1/freq", 200.0f);
    setze(t, "ins/eq/1/b1/q", 1.0f);
    setze(t, "ins/eq/1/b1/gain", 0.0f);
    t.arr.start(0.0, 2, false, 0, V, 1024, t.k);
    blocke(pre);
    k_aender = rms.size();
    setze(t, "ins/eq/1/an", 1.0f);
    setze(t, "ins/eq/1/b1/gain", 6.0f);
    blocke(14);
  }
  void blocke(int n) {
    for (int i = 0; i < n; ++i) {
      const size_t v = tp->pml.size();
      tp->lauf(tp->s + 1024);
      double q = 0.0;
      for (size_t j = v; j < v + 960; ++j) q += static_cast<double>(tp->pml[j]) * tp->pml[j];   // 960 samples are four whole periods of 200 Hz: no ripple of the measurement
      rms.push_back(std::sqrt(q / 960.0));
    }
  }
  double stufe(size_t k) const { return rms[k]; }
  double max_schritt(size_t von_block) const {   // largest |x[n] - x[n-1]| of the PM tap from that block on
    double m = 0.0;
    for (size_t j = von_block * 1024 + 1; j < tp->pml.size(); ++j) m = std::max(m, static_cast<double>(std::fabs(tp->pml[j] - tp->pml[j - 1])));
    return m;
  }
};

int main() {
  {  // 1 verzoegerung
    const ArrStufe lin = eq_stufe(0, true);
    const ArrStufe norm = eq_stufe(0, false);
    const Lage ohne = impuls_lauf(nullptr, true);
    const Lage mit = impuls_lauf(&lin, true);
    const Lage byp = impuls_lauf(&lin, false);
    const Lage nrm = impuls_lauf(&norm, true);
    std::printf("1: impulse at %lld without a stage, %lld linear (peak %.4f, gesamt %d), %lld linear bypassed, %lld normal eq (gesamt %d)\n", static_cast<long long>(ohne.pos),
                static_cast<long long>(mit.pos), mit.spitze, mit.gesamt, static_cast<long long>(byp.pos), static_cast<long long>(nrm.pos), nrm.gesamt);
    PRUEF(ohne.pos >= 0 && ohne.spitze > 0.1);
    PRUEF((mit.pos - ohne.pos) == (cdj::EQ_LIN_LATENZ));
    PRUEF((byp.pos - ohne.pos) == (cdj::EQ_LIN_LATENZ));                    // D10: a bypass never shifts the path
    PRUEF((nrm.pos - ohne.pos) == (cdj::ins_latenz(ArrInsArt::eq)));         // the control: the same measurement sees the delay of a normal eq
    PRUEF((mit.gesamt) == (cdj::EQ_LIN_LATENZ));
    PRUEF((byp.gesamt) == (cdj::EQ_LIN_LATENZ));
    PRUEF(std::fabs(mit.spitze - ohne.spitze) < 1e-3 * ohne.spitze + 1e-6);   // bands off: the impulse comes out whole
    PRUEF(mit.treffer == 1);
    PRUEF(cdj::ins_latenz(lin) == cdj::EQ_LIN_LATENZ && cdj::ins_latenz(eq_stufe(5, true)) == cdj::EQ_LIN_LATENZ && cdj::ins_latenz(norm) == cdj::ins_latenz(ArrInsArt::eq));
    ArrStufe saett{ArrInsArt::saett, 0, true};
    saett.linear = true;
    PRUEF(cdj::ins_latenz(saett) == cdj::ins_latenz(ArrInsArt::saett));   // the property is the eq's only
  }

  {  // 2 pdc_ausrichtung
    const ArrStufe lin = eq_stufe(0, true);
    const Lage ref = summe_lauf(nullptr, false);
    const Lage mit = summe_lauf(&lin, false);
    const Lage ohne_pdc = summe_lauf(&lin, true);
    std::printf("2: two clicks: no stage peak %.3f at %lld; linear on one track: peak %.3f at %lld, %d samples above a tenth; table wiped: peak %.3f, %d samples\n", ref.spitze,
                static_cast<long long>(ref.pos), mit.spitze, static_cast<long long>(mit.pos), mit.treffer, ohne_pdc.spitze, ohne_pdc.treffer);
    PRUEF(ref.treffer == 1);
    PRUEF(mit.treffer == 1);                                           // one click in the sum
    PRUEF((mit.pos - ref.pos) == (cdj::EQ_LIN_LATENZ));                // the whole mix is later by the one latency
    PRUEF(std::fabs(mit.spitze - ref.spitze) < 1e-3 * ref.spitze + 1e-6);   // and both tracks arrive at full level together
    PRUEF(ohne_pdc.treffer == 2);                                      // positive control: without the compensation the two clicks are apart
  }

  {  // 3 gain_kommt_an
    Sinus lin;
    lin.lauf(true, true);
    Sinus norm;
    norm.lauf(false, true);
    const size_t k = lin.k_aender;
    const double vorher = lin.stufe(k - 1);
    const double ziel = norm.stufe(norm.rms.size() - 1);
    std::printf("3: rms before %.4f; linear after the change by block:", vorher);
    for (size_t i = 0; i < 6; ++i) std::printf(" %.4f", lin.stufe(k + i));
    std::printf("; end linear %.4f normal %.4f; max step linear %.4f normal %.4f\n", lin.stufe(lin.rms.size() - 1), ziel, lin.max_schritt(k - 1), norm.max_schritt(k - 1));
    PRUEF(vorher > 0.05);
    PRUEF(std::fabs(lin.stufe(k - 1) - lin.stufe(k - 2)) < 0.01 * vorher);      // settled before the change
    PRUEF(lin.stufe(k + 2) > 1.68 * vorher);                                   // within 3 blocks of the change the level is within 1.5 dB of +6 dB
    PRUEF(std::fabs(20.0 * std::log10(lin.stufe(lin.rms.size() - 1) / ziel)) < 0.5);   // and ends where the normal eq ends
    PRUEF(lin.max_schritt(k - 1) < 0.05);                                      // no click on the way
    {   // the metric bites: the same signal with a hard doubling at a peak
      std::vector<float> x(lin.tp->pml.begin(), lin.tp->pml.end());
      size_t p = (k + 6) * 1024;
      while (p + 1 < x.size() && std::fabs(x[p]) < 0.9 * 2.0 * 0.25 * 0.5) ++p;   // near a crest
      for (size_t j = p; j < x.size(); ++j) x[j] *= 2.0f;
      double m = 0.0;
      for (size_t j = (k - 1) * 1024 + 1; j < x.size(); ++j) m = std::max(m, static_cast<double>(std::fabs(x[j] - x[j - 1])));
      std::printf("3: positive control: a hard jump gives a step of %.4f\n", m);
      PRUEF(m > 0.05);
    }
    // a stage that is bypassed before the change and switched on with it: the delay stays (the latency never moves), the level arrives the same way
    Sinus byp;
    byp.lauf(true, true, true);
    std::printf("3: bypassed, then on with +6 dB: rms %.4f then %.4f, max step %.4f\n", byp.stufe(byp.k_aender - 1), byp.stufe(byp.k_aender + 2), byp.max_schritt(byp.k_aender - 1));
    PRUEF(byp.stufe(byp.k_aender + 2) > 1.68 * byp.stufe(byp.k_aender - 1));
    PRUEF(byp.max_schritt(byp.k_aender - 1) < 0.05);
  }

  {  // 4 asynchron
    TR(t)
    auto au = Audio::sinus(400000, 200.0, 0.25f);
    t.n = 1024;
    Bau b(1);
    b.spur(1, ArrArt::audio).clip(1, "c1", 0.0, 8.0, &au->a);
    b.kette(1, {eq_stufe(0, true)});
    t.laden(b.fertig());
    setze(t, "ins/eq/1/an", 1.0f);
    setze(t, "ins/eq/1/b1/an", 1.0f);
    setze(t, "ins/eq/1/b1/typ", 0.0f);
    setze(t, "ins/eq/1/b1/freq", 200.0f);
    setze(t, "ins/eq/1/b1/q", 1.0f);
    setze(t, "ins/eq/1/b1/gain", 6.0f);
    t.arr.start(0.0, 2, false, 0, V, 1024, t.k);
    PRUEF(!t.arr.inserts().lin().synchron());
    // blocks by hand, so that the harness (vector growth) is not what the allocation catcher counts
    float b6[6][cdj::ARR_BLOCK];
    std::vector<double> rms;
    std::vector<float> aus;
    AbfangZahlen zaehl;
    const auto block = [&]() {
      for (auto& x : b6) std::fill(x, x + 1024, 0.0f);
      abfang_an();
      t.arr.block(t.k, t.s, 1024, b6[0], b6[1], b6[2], b6[3], b6[4], b6[5]);
      (void)abfang_aus();
      zaehl += abfang_zahlen();
      double q = 0.0;
      for (int j = 0; j < 960; ++j) q += static_cast<double>(t.arr.pm_l()[j]) * t.arr.pm_l()[j];
      rms.push_back(std::sqrt(q / 960.0));
      aus.insert(aus.end(), t.arr.pm_l(), t.arr.pm_l() + 1024);
      t.s += 1024;
    };
    // the level the normal eq reaches with the same rows is the target. The first part runs with 0 dB (the kernel is flat), the gain goes to +6 dB with the sine in; the design
    // lands within a few ms of wall time, so the blocks run with a short sleep between them (real time would be 21 ms a block)
    Sinus norm;
    norm.lauf(false, true);
    const double ziel = norm.stufe(norm.rms.size() - 1);
    setze(t, "ins/eq/1/b1/gain", 0.0f);
    for (int i = 0; i < 100; ++i) block();
    const double vorher = rms.back();
    const size_t k = rms.size();
    setze(t, "ins/eq/1/b1/gain", 6.0f);
    const auto t0 = std::chrono::steady_clock::now();
    bool da = false;
    for (int i = 0; i < 2000 && !da; ++i) {
      block();
      std::this_thread::sleep_for(std::chrono::milliseconds(2));
      da = std::fabs(20.0 * std::log10(std::max(rms.back(), 1e-9) / ziel)) < 0.5 && rms.size() > k + 3;
      if (std::chrono::steady_clock::now() - t0 > std::chrono::seconds(4)) break;
    }
    const double sek = std::chrono::duration<double>(std::chrono::steady_clock::now() - t0).count();
    const double erste = rms[k];
    const size_t n_tausch = aus.size();   // from here on the chain is swapped out: that step is not the subject of this check
    // the stage leaves the chain: its tail runs out, still without a lock or an allocation in the blocks; the next swap gives the engine back to the pool
    Bau b2(2);
    b2.spur(1, ArrArt::audio).clip(1, "c1", 0.0, 8.0, &au->a);
    t.laden(b2.fertig());
    for (int i = 0; i < 8; ++i) block();
    Bau b3(3);
    b3.spur(1, ArrArt::audio).clip(1, "c1", 0.0, 8.0, &au->a);
    t.laden(b3.fertig());
    block();
    std::printf("4: async: the +6 dB (normal eq %.4f) arrived after %zu blocks, %.3f s of wall time (the first block after the change was %.4f, before %.4f); designs %llu; in the blocks: %ld allocations, %ld frees, %ld locks, %ld sleeps\n",
                ziel, rms.size() - k, sek, erste, vorher, static_cast<unsigned long long>(t.arr.inserts().lin().entwuerfe()), zaehl.alloc, zaehl.frei, zaehl.sperren, zaehl.schlafen);
    PRUEF(da);
    PRUEF(vorher > 0.05);                                       // the sine is in before the change (erste is printed: it shows that the design came from the thread, a few blocks after the change)
    PRUEF(t.arr.inserts().lin().entwuerfe() >= 1);
    double schritt = 0.0;
    for (size_t j = 90 * 1024; j < n_tausch; ++j) schritt = std::max(schritt, static_cast<double>(std::fabs(aus[j] - aus[j - 1])));
    std::printf("4: max step from the sine onset to the swap %.4f\n", schritt);
    PRUEF(schritt < 0.05);   // the kernel crossover is a click-free crossfade, also when the design lands at an arbitrary moment
    PRUEF(t.arr.inserts().lin_motor(cdj::INS_G_EQ0) == -1);   // the tail has run out: the engine is back in the pool
#if ALLOC_ABFANG_VERFUEGBAR
    PRUEF(zaehl.summe() == 0);   // no allocation, no lock, no sleep in the callback, with the design thread running, a swap and a tail in the window
#else
    std::printf("4: allocation catcher not available (sanitizer): skipped, not passed\n");
#endif
  }

  {  // 5 lader
    arrdatei::Ordner o("test_arr_inserts_eq_linear");
    const std::string a = o.audio('a', 48000);
    cdj::SpeicherKonto konto(100LL << 20);
    cdj::ArrAudioCache cache(&konto, 50LL << 20, false);
    int nr_datei = 100;
    // n tracks, each with one eq stage (slot i + 1); the first `n_linear` of them linear
    const auto lade = [&](int n, int n_linear, const std::string& zusatz = "") {
      std::string spuren;
      for (int i = 1; i <= n; ++i) {
        std::string st = "{\"art\":\"eq\",\"slot\":" + std::to_string(i) + ",\"an\":" + (i % 2 ? "true" : "false") + (i <= n_linear ? ",\"linear\":true" : "") + zusatz + "}";
        spuren += (i > 1 ? "," : "") + std::string("{\"nr\":") + std::to_string(i) + ",\"art\":\"audio\",\"clips\":[" + o.clip(("c" + std::to_string(i)).c_str(), 0.0, 1.0, a, 48000) + "],\"chain\":[" + st + "]}";
      }
      const int64_t nr = nr_datei++;
      o.roh(nr, "{\"format\":\"cypherdj-arr/2\",\"nr\":" + std::to_string(nr) + ",\"spuren\":[" + spuren + "]}");
      return cdj::lade_wiedergabe(o.pfad, nr, cache, true);   // offline: the render's load keeps `linear` (a real-time load drops it, case 8)
    };
    {
      cdj::ArrLadeErgebnis e = lade(16, 16);
      PRUEF(e.snap && e.grund.empty());
      if (e.snap) {
        bool alle = true;
        for (int i = 0; i < 16; ++i) {
          const ArrStufe& st = e.snap->kette[i].st[0];
          alle = alle && st.art == ArrInsArt::eq && st.linear && st.latenz == cdj::EQ_LIN_LATENZ;
        }
        PRUEF(alle);
        PRUEF((e.snap->pdc.gesamt) == (cdj::EQ_LIN_LATENZ));   // bypassed ones (the even slots) count too
      }
      cdj::gib_wiedergabe(e.snap.release(), cache);
    }
    {
      cdj::ArrLadeErgebnis e = lade(17, 17);
      std::printf("5: 17 linear stages: grund '%s', meldung '%s'\n", e.grund.c_str(), e.meldung.c_str());
      PRUEF(!e.snap);
      PRUEF(e.grund == "zu_gross");
      PRUEF(e.meldung.find("zu_viele_linear") != std::string::npos);
      cdj::gib_wiedergabe(e.snap.release(), cache);
    }
    {
      cdj::ArrLadeErgebnis e = lade(17, 16);   // 17 eq stages, 16 of them linear: loads
      PRUEF(e.snap && e.grund.empty());
      if (e.snap) PRUEF(!e.snap->kette[16].st[0].linear && e.snap->kette[16].st[0].latenz == 0);
      cdj::gib_wiedergabe(e.snap.release(), cache);
    }
    {
      cdj::ArrLadeErgebnis e = lade(1, 0);   // no field: a normal stage (old files load as before)
      PRUEF(e.snap && e.grund.empty());
      if (e.snap) PRUEF(!e.snap->kette[0].st[0].linear && cdj::ins_latenz(e.snap->kette[0].st[0]) == cdj::ins_latenz(ArrInsArt::eq));
      cdj::gib_wiedergabe(e.snap.release(), cache);
    }
    const auto grund = [&](const std::string& st) {
      const int64_t nr = nr_datei++;
      o.roh(nr, "{\"format\":\"cypherdj-arr/2\",\"nr\":" + std::to_string(nr) + ",\"spuren\":[{\"nr\":1,\"art\":\"audio\",\"clips\":[" + o.clip("c1", 0.0, 1.0, a, 48000) + "],\"chain\":[" + st + "]}]}");
      cdj::ArrLadeErgebnis x = cdj::lade_wiedergabe(o.pfad, nr, cache, true);
      const std::string g = x.grund + (x.snap ? "+snap" : "");
      cdj::gib_wiedergabe(x.snap.release(), cache);
      return g;
    };
    PRUEF(grund("{\"art\":\"eq\",\"slot\":1,\"linear\":false}") == "+snap");
    PRUEF(grund("{\"art\":\"saett\",\"slot\":1,\"linear\":true}") == "format");   // the property belongs to the eq
    PRUEF(grund("{\"art\":\"komp\",\"slot\":1,\"linear\":false}") == "format");
    PRUEF(grund("{\"art\":\"eq\",\"slot\":1,\"linear\":1}") == "format");          // a number is no switch
    PRUEF(grund("{\"art\":\"eq\",\"slot\":1,\"linear\":true,\"latenz\":5}") == "format");   // latenz belongs to the host stage
  }

  {  // 6 motoren
    using cdj::INS_G_EQ0;
    TR(t)
    auto au = Audio::sinus(400000, 200.0, 0.25f);
    t.arr.setze_lin_synchron();
    cdj::ArrInserts& ins = const_cast<cdj::ArrInserts&>(t.arr.inserts());
    const auto snap = [&](std::initializer_list<int> linear_slots, std::initializer_list<int> normal_slots, int64_t nr) {
      Bau b(nr);
      int sp = 1;
      for (int sl : linear_slots) { b.spur(sp, ArrArt::audio).clip(sp, "c1", 0.0, 8.0, &au->a); b.kette(sp, {eq_stufe(sl, true)}); ++sp; }
      for (int sl : normal_slots) { b.spur(sp, ArrArt::audio).clip(sp, "c1", 0.0, 8.0, &au->a); b.kette(sp, {eq_stufe(sl, false)}); ++sp; }
      return b.fertig();
    };
    t.laden(snap({0, 1, 2}, {3}, 1));
    t.arr.start(0.0, 2, false, 0, V, 256, t.k);
    t.lauf(t.s + 1024);
    const int m0 = ins.lin_motor(INS_G_EQ0), m1 = ins.lin_motor(INS_G_EQ0 + 1), m2 = ins.lin_motor(INS_G_EQ0 + 2);
    std::printf("6: engines of the linear slots 0..2: %d %d %d, normal slot 3: %d; latencies %d %d %d %d\n", m0, m1, m2, ins.lin_motor(INS_G_EQ0 + 3), ins.latenz(INS_G_EQ0),
                ins.latenz(INS_G_EQ0 + 1), ins.latenz(INS_G_EQ0 + 2), ins.latenz(INS_G_EQ0 + 3));
    PRUEF(m0 >= 0 && m1 >= 0 && m2 >= 0 && m0 != m1 && m1 != m2 && m0 != m2);
    PRUEF(ins.lin_motor(INS_G_EQ0 + 3) == -1);
    PRUEF(ins.latenz(INS_G_EQ0) == cdj::EQ_LIN_LATENZ && ins.latenz(INS_G_EQ0 + 3) == cdj::ins_latenz(ArrInsArt::eq));
    t.laden(snap({0, 1, 2}, {3}, 2));   // the same stages again: the engines stay
    t.lauf(t.s + 1024);
    PRUEF(ins.lin_motor(INS_G_EQ0) == m0 && ins.lin_motor(INS_G_EQ0 + 1) == m1 && ins.lin_motor(INS_G_EQ0 + 2) == m2);
    t.laden(snap({0}, {1, 2, 3}, 3));   // slots 1 and 2 turn into normal EQs: the engines go back, the latency too
    t.lauf(t.s + 1024);
    PRUEF(ins.lin_motor(INS_G_EQ0) == m0 && ins.lin_motor(INS_G_EQ0 + 1) == -1 && ins.lin_motor(INS_G_EQ0 + 2) == -1);
    PRUEF(ins.latenz(INS_G_EQ0 + 1) == cdj::ins_latenz(ArrInsArt::eq));
    {   // a stage that stays and turns linear (normal to linear, the way the page's switch does it): it takes an engine, the latency moves to 2048, the others keep theirs
      t.laden(snap({0, 1}, {2, 3}, 31));
      t.lauf(t.s + 1024);
      const int mneu = ins.lin_motor(INS_G_EQ0 + 1);
      PRUEF(mneu >= 0 && mneu != ins.lin_motor(INS_G_EQ0));
      PRUEF(ins.lin_motor(INS_G_EQ0 + 2) == -1 && ins.lin_motor(INS_G_EQ0 + 3) == -1);
      PRUEF(ins.latenz(INS_G_EQ0 + 1) == cdj::EQ_LIN_LATENZ);
      PRUEF(ins.latenz(INS_G_EQ0 + 2) == cdj::ins_latenz(ArrInsArt::eq));
      PRUEF(t.arr.inserts().lin_motor(INS_G_EQ0) == m0);   // the stage that stayed linear kept its engine
      t.laden(snap({0}, {1, 2, 3}, 32));   // and back: restore the state the following block expects
      t.lauf(t.s + 1024);
    }
    {   // 16 linear stages fill the pool; slot 0 leaves while slot 20 enters in the same swap (the tail of slot 0 is cut for the engine)
      Bau b(4);
      for (int sp = 1; sp <= 16; ++sp) { b.spur(sp, ArrArt::audio).clip(sp, "c1", 0.0, 8.0, &au->a); b.kette(sp, {eq_stufe(sp - 1, true)}); }
      t.laden(b.fertig());
      t.lauf(t.s + 1024);
      std::vector<int> belegt;
      for (int e = 0; e < 16; ++e) belegt.push_back(ins.lin_motor(INS_G_EQ0 + e));
      std::sort(belegt.begin(), belegt.end());
      bool alle = true;
      for (int e = 0; e < 16; ++e) alle = alle && belegt[static_cast<size_t>(e)] == e;
      PRUEF(alle);   // sixteen different engines, none left over
      Bau c(5);
      for (int sp = 1; sp <= 16; ++sp) { c.spur(sp, ArrArt::audio).clip(sp, "c1", 0.0, 8.0, &au->a); c.kette(sp, {eq_stufe(sp == 1 ? 20 : sp - 1, true)}); }
      t.laden(c.fertig());
      t.lauf(t.s + 1024);
      PRUEF(ins.lin_motor(INS_G_EQ0 + 20) >= 0);
      PRUEF(ins.lin_motor(INS_G_EQ0) == -1);   // its tail was cut for the engine
      int n = 0;
      for (int e = 0; e < cdj::ARR_INS_EQ; ++e) n += ins.lin_motor(INS_G_EQ0 + e) >= 0 ? 1 : 0;
      PRUEF(n <= cdj::ARR_LIN_MOTOREN);
      t.lauf(t.s + 8 * 1024);   // the tail of the stage that left runs out, its engine is free again
      n = 0;
      for (int e = 0; e < cdj::ARR_INS_EQ; ++e) n += ins.lin_motor(INS_G_EQ0 + e) >= 0 ? 1 : 0;
      std::printf("6: engines in use after the exchange %d\n", n);
      PRUEF(n == 16);
      PRUEF(ins.lin_motor(INS_G_EQ0) == -1);
    }
  }

  {  // 7 groessen
    std::printf("7: sizeof(ArrStufe) %zu, sizeof(ArrKette) %zu, engines %d, values per stage %d, dry ring %d\n", sizeof(ArrStufe), sizeof(cdj::ArrKette), cdj::ARR_LIN_MOTOREN, cdj::ARR_LIN_WERTE,
                cdj::ARR_LIN_RING);
    PRUEF(sizeof(ArrStufe) == 64);   // the field sits in the padding after latenz: the stage did not grow
    PRUEF(cdj::ARR_LIN_MOTOREN == 16 && cdj::EQ_LIN_LATENZ == 2048 && cdj::ARR_LIN_RING == cdj::EQ_LIN_LATENZ);
    PRUEF(cdj::ARR_LIN_WERTE == cdj::INS_EQ_STATISCH - 1);
    PRUEF(cdj::EQ_LIN_LATENZ < cdj::ARR_PDC_RING);   // one stage fits a delay place with room for others
    PRUEF(cdj::EqLin::latenz() == cdj::EQ_LIN_LATENZ);
  }

  {  // 8 live_ist_iir
    arrdatei::Ordner o("test_arr_inserts_eq_linear8");
    const std::string a = o.audio('a', 48000);
    const std::string sin = o.sinus('b', 400000, 200.0, 0.25f);
    cdj::SpeicherKonto konto(100LL << 20);
    cdj::ArrAudioCache cache(&konto, 50LL << 20, false);
    int nr_datei = 200;
    // the structure: n tracks with one eq stage each, the first n_linear with `linear`; `live` true is the default load of the playback in force
    const auto lade = [&](int n, int n_linear, bool live, const std::string& quelle, int clip_frames) {
      std::string spuren;
      for (int i = 1; i <= n; ++i) {
        std::string st = "{\"art\":\"eq\",\"slot\":" + std::to_string(i) + ",\"an\":true" + (i <= n_linear ? ",\"linear\":true" : "") + "}";
        spuren += (i > 1 ? "," : "") + std::string("{\"nr\":") + std::to_string(i) + ",\"art\":\"audio\",\"clips\":[" + o.clip(("c" + std::to_string(i)).c_str(), 0.0, 8.0, quelle, clip_frames) + "],\"chain\":[" + st + "]}";
      }
      const int64_t nr = nr_datei++;
      o.roh(nr, "{\"format\":\"cypherdj-arr/2\",\"nr\":" + std::to_string(nr) + ",\"spuren\":[" + spuren + "]}");
      return live ? cdj::lade_wiedergabe(o.pfad, nr, cache) : cdj::lade_wiedergabe(o.pfad, nr, cache, true);
    };
    {   // the structure of a live load: 17 linear stages load (the limit is the render's), none keeps the property or the 2048 latency
      cdj::ArrLadeErgebnis e = lade(17, 17, true, a, 48000);
      PRUEF(e.snap && e.grund.empty());
      if (e.snap) {
        bool keine = true;
        for (int i = 0; i < 17; ++i) keine = keine && !e.snap->kette[i].st[0].linear && e.snap->kette[i].st[0].statisch && e.snap->kette[i].st[0].latenz == 0;
        PRUEF(keine);
        std::printf("8: live load of 17 linear stages: pdc.gesamt %d (a normal eq: %d)\n", e.snap->pdc.gesamt, cdj::ins_latenz(ArrInsArt::eq));
        PRUEF(e.snap->pdc.gesamt == cdj::ins_latenz(ArrInsArt::eq));   // the latency of the normal EQ, not 2048
        PRUEF(e.snap->pdc.gesamt < cdj::EQ_LIN_LATENZ);
      }
      cdj::gib_wiedergabe(e.snap.release(), cache);
    }
    {   // the offline load of the same file keeps 2048 (the control that the file has the property)
      cdj::ArrLadeErgebnis e = lade(1, 1, false, a, 48000);
      PRUEF(e.snap && e.grund.empty());
      if (e.snap) PRUEF(e.snap->kette[0].st[0].linear && e.snap->pdc.gesamt == cdj::EQ_LIN_LATENZ);
      cdj::gib_wiedergabe(e.snap.release(), cache);
    }
    {   // the output: a 200 Hz sine through the stage with a +6 dB Bell, live load of a `linear` file against the live load of the same file without `linear`
      std::vector<float> aus[2];
      for (int v = 0; v < 2; ++v) {
        cdj::ArrLadeErgebnis e = lade(1, v == 0 ? 1 : 0, true, sin, 400000);
        PRUEF(e.snap && e.grund.empty());
        if (!e.snap) continue;
        TR(t)
        t.n = 1024;
        const cdj::ArrSnapshot* roh = e.snap.get();
        t.laden(e.snap.release());
        setze(t, "ins/eq/1/an", 1.0f);
        setze(t, "ins/eq/1/b1/an", 1.0f);
        setze(t, "ins/eq/1/b1/typ", 0.0f);
        setze(t, "ins/eq/1/b1/freq", 200.0f);
        setze(t, "ins/eq/1/b1/q", 1.0f);
        setze(t, "ins/eq/1/b1/gain", 6.0f);
        PRUEF(t.arr.inserts().lin_motor(cdj::INS_G_EQ0) == -1);   // no engine in use
        t.arr.start(0.0, 2, false, 0, V, 1024, t.k);
        t.lauf(t.s + 24 * 1024 + 100 * 1024);
        aus[v] = t.pml;
        PRUEF(t.arr.snapshot() == roh && t.arr.inserts().lin_motor(cdj::INS_G_EQ0) == -1);
      }
      double spitze = 0.0;
      for (float x : aus[0]) spitze = std::max(spitze, static_cast<double>(std::fabs(x)));
      std::printf("8: live output of the linear file against the plain file: %zu samples, peak %.3f, bit-equal %s\n", aus[0].size(), spitze, aus[0] == aus[1] ? "yes" : "no");
      PRUEF(!aus[0].empty() && aus[0].size() == aus[1].size());
      PRUEF(spitze > 0.2);   // the sine plays (positive control)
      PRUEF(aus[0] == aus[1]);
    }
    {   // 9 static in both modes: a live load of a linear stage with a dynamic band and a key sounds like the same stage with dynamics and key off (as the linear render, which ignores both)
      std::vector<float> aus[3];
      for (int v = 0; v < 3; ++v) {   // 0 linear file, dynamics + key on; 1 linear file, dynamics + key off; 2 plain file (no linear), dynamics + key on (positive control)
        const int64_t nr = nr_datei++;
        const std::string st = std::string("{\"art\":\"eq\",\"slot\":1,\"an\":true") + (v == 2 ? "" : ",\"linear\":true") + "}";
        o.roh(nr, "{\"format\":\"cypherdj-arr/2\",\"nr\":" + std::to_string(nr) + ",\"spuren\":[{\"nr\":1,\"art\":\"audio\",\"clips\":[" + o.clip("c1", 0.0, 8.0, sin, 400000) +
                             "],\"chain\":[" + st + "]},{\"nr\":2,\"art\":\"audio\",\"clips\":[" + o.clip("c2", 0.0, 8.0, sin, 400000) + "]}]}");
        cdj::ArrLadeErgebnis e = cdj::lade_wiedergabe(o.pfad, nr, cache);
        PRUEF(e.snap && e.grund.empty());
        if (!e.snap) continue;
        PRUEF(v == 2 ? !e.snap->kette[0].st[0].statisch : e.snap->kette[0].st[0].statisch);
        TR(t)
        t.n = 1024;
        t.laden(e.snap.release());
        setze(t, "ins/eq/1/an", 1.0f);
        setze(t, "ins/eq/1/b1/an", 1.0f);
        setze(t, "ins/eq/1/b1/typ", 0.0f);
        setze(t, "ins/eq/1/b1/freq", 200.0f);
        setze(t, "ins/eq/1/b1/q", 1.0f);
        setze(t, "ins/eq/1/b1/gain", 6.0f);
        const bool dyn = v != 1;
        setze(t, "ins/eq/1/d1/dyn", dyn ? 1.0f : 0.0f);
        setze(t, "ins/eq/1/d1/schwelle", -30.0f);
        setze(t, "ins/eq/1/d1/bereich", -12.0f);
        setze(t, "ins/eq/1/sc", dyn ? 2.0f : 0.0f);
        t.arr.start(0.0, 2, false, 0, V, 1024, t.k);
        t.lauf(t.s + 24 * 1024 + 100 * 1024);
        aus[v] = t.pml;
      }
      double spitze = 0.0, abstand = 0.0;
      for (size_t i = 0; i < aus[0].size() && i < aus[2].size(); ++i) {
        spitze = std::max(spitze, static_cast<double>(std::fabs(aus[0][i])));
        abstand = std::max(abstand, static_cast<double>(std::fabs(aus[0][i] - aus[2][i])));
      }
      std::printf("9: static live: peak %.3f, linear-file vs plain-file (dynamics on) max difference %.4f, linear on vs dynamics off bit-equal %s\n", spitze, abstand, aus[0] == aus[1] ? "yes" : "no");
      PRUEF(!aus[0].empty() && aus[0].size() == aus[1].size() && aus[0].size() == aus[2].size());
      PRUEF(spitze > 0.2);
      PRUEF(aus[0] == aus[1]);   // dynamic band and key have no effect on the linear stage
      PRUEF(abstand > 0.01);     // positive control: on the plain stage the dynamic band does act, the test would see it
    }
  }

  PRUEF_ENDE();
}
