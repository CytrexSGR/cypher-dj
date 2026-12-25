// AM-2: a native insert stage with latency (eq 69, saett 80, lim 86 samples) changes the length of the path. When it is put into a playing strip, taken out again or switched on,
// the output must not jump: the path crosses between the undelayed input and the stage (a playing 100 Hz sine has sample steps of 0.0065). Once the crossing is over the sound is
// that of a stage that was there from the start (sample for sample while the stage is off), and after a removal sample for sample that of a strip that never had one.
// The same with other stages behind it in the chain: the stage that goes out fades where it stood, so the followers get a continuous signal and it never gets theirs.
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <memory>
#include <vector>

#include "arr_build.h"
#include "cypherdj/arr_inserts.h"
#include "check.h"

using namespace arrtest;
using cdj::ArrArt;
using cdj::ArrInsArt;
using cdj::ArrStufe;

static const char* NAMEN[] = {"eq", "saett", "lim"};
static const ArrInsArt ARTEN[] = {ArrInsArt::eq, ArrInsArt::saett, ArrInsArt::lim};
static constexpr int64_t REIN = 150000, DRIN = 40000, RAUS = 40000;   // swap in at REIN (rounded up to a block), out DRIN later, run RAUS more
static constexpr int64_t EINGESCHWUNGEN = 20000;                      // samples after a swap from which the sound is compared bit for bit
static constexpr double SCHRITT_MAX = 0.012;                          // the sine alone: 0.0065
static constexpr double CROSSING = 0.0025;                            // what a crossing of two shifted copies of it may add per sample (1.0 / 480)

static void setze(Treiber& t, int art, float an) {
  char p[64];
  std::snprintf(p, sizeof p, "ins/%s/1/an", NAMEN[art]);
  const int r = t.tab.suche(p);
  PRUEF(r >= 0);
  t.arr.setze_sofort(r, an);
}
static cdj::ArrSnapshot* bau(const Audio* ton, int art, bool pm, bool mit, int64_t nr) {
  Bau b(nr);
  b.spur(1, ArrArt::audio).clip(1, "c1", 0.0, 16.0, &ton->a);
  if (mit) {
    if (pm) b.pm_kette({ArrStufe{ARTEN[art], 0, true}});
    else b.kette(1, {ArrStufe{ARTEN[art], 0, true}});
  }
  return b.fertig();
}
// the largest sample step of the PM sum in [von, bis)
static double schritt(const std::vector<float>& x, int64_t von, int64_t bis) {
  double m = 0.0;
  for (int64_t i = std::max<int64_t>(von, 1); i < bis; ++i) m = std::max(m, std::fabs(static_cast<double>(x[static_cast<size_t>(i)]) - x[static_cast<size_t>(i - 1)]));
  return m;
}
static double abstand(const std::vector<float>& a, const std::vector<float>& b, int64_t von, int64_t bis) {
  double m = 0.0;
  for (int64_t i = von; i < bis; ++i) m = std::max(m, std::fabs(static_cast<double>(a[static_cast<size_t>(i)]) - b[static_cast<size_t>(i)]));
  return m;
}

// ---- chains with followers --------------------------------------------------------------------------------------------------------------------------------------------------------------
using Kette = std::vector<ArrStufe>;
static const ArrStufe EQ{ArrInsArt::eq, 0, true}, SAETT{ArrInsArt::saett, 0, true}, LIM{ArrInsArt::lim, 0, true}, UTIL{ArrInsArt::utility, 0, true}, HOST{ArrInsArt::host, 0, true};

static cdj::ArrSnapshot* ketten_bau(const Audio* ton, const Kette& k, bool pm, int64_t nr) {
  Bau b(nr);
  b.spur(1, ArrArt::audio).clip(1, "c1", 0.0, 16.0, &ton->a);
  cdj::ArrSnapshot* s = b.fertig();
  cdj::ArrKette& ziel = s->kette[pm ? cdj::ARR_KETTE_PM : 0];
  ziel.n = 0;
  for (const ArrStufe& x : k) ziel.st[ziel.n++] = x;
  return s;
}
static void zeile(Treiber& t, const char* pfad, float v) {
  const int r = t.tab.suche(pfad);
  PRUEF(r >= 0);
  t.arr.setze_sofort(r, v);
}
static double spitze(const std::vector<float>& x, int64_t von, int64_t bis) {
  double m = 0.0;
  for (int64_t i = von; i < bis; ++i) m = std::max(m, std::fabs(static_cast<double>(x[static_cast<size_t>(i)])));
  return m;
}

// The chain `a` is played, `b` is what is left of it: b -> a (stages come in) -> b (they go out), or through `zwischen` one block before b. eq_an: the row ins/eq/1/an.
// The utility is at -24 dB, so a stage in front of it that fades behind the chain comes out 24 dB too loud. A host stage in the chain is a plug-in that answers a constant 0.5.
static void mit_nachfolgern(const Audio* ton, const char* name, const Kette& a, const Kette& b, bool pm, float eq_an, const Kette* zwischen = nullptr) {
  std::vector<float> send_l(cdj::ARR_BLOCK), send_r(cdj::ARR_BLOCK), ret(cdj::ARR_BLOCK, 0.5f);
  // a plug-in's answer only fades in after a second of health: that chain stays longer before it is taken apart
  const bool plug_in = std::any_of(a.begin(), a.end(), [](const ArrStufe& x) { return x.art == ArrInsArt::host; });
  const int64_t bleibt = plug_in ? 90000 : DRIN, ruhig_ab = plug_in ? 60000 : EINGESCHWUNGEN;
  const auto lauf = [&](const Kette& anfang, bool wechsel, int64_t* s1, int64_t* s2) {
    auto tp = std::make_unique<Treiber>();
    Treiber& t = *tp;
    zeile(t, "ins/eq/1/an", eq_an);
    zeile(t, "ins/saett/1/an", 1.0f);
    zeile(t, "ins/lim/1/an", 1.0f);
    zeile(t, "ins/utility/1/an", 1.0f);
    zeile(t, "ins/utility/1/gain", -24.0f);
    zeile(t, "ins/host/1/an", 1.0f);
    t.vor_block = [&](int64_t) {
      t.arr.host_stufe().setze_zeiger(1, send_l.data(), send_r.data(), ret.data(), ret.data());
      t.arr.host_stufe().setze_gesund(1, true);
    };
    t.laden(ketten_bau(ton, anfang, pm, 1));
    t.arr.start(0.0, 2, false, 0, 537, 256, t.k);
    t.lauf(REIN);
    if (s1) *s1 = t.s;
    if (wechsel) t.laden(ketten_bau(ton, a, pm, 2));
    t.lauf(t.s + bleibt);
    if (s2) *s2 = t.s;
    if (wechsel) {
      if (zwischen) {
        t.laden(ketten_bau(ton, *zwischen, pm, 3));
        t.lauf(t.s + 256);
      }
      t.laden(ketten_bau(ton, b, pm, 4));
    }
    t.lauf(t.s + RAUS);
    return std::move(t.pml);
  };
  int64_t s1 = 0, s2 = 0;
  const std::vector<float> gewechselt = lauf(b, true, &s1, &s2);
  const std::vector<float> immer = lauf(a, false, nullptr, nullptr);
  const std::vector<float> nie = lauf(b, false, nullptr, nullptr);
  // what the two running chains do by themselves bounds what a change between them may do
  const double sa = schritt(immer, 100000, s1), sb = schritt(nie, 100000, s1), pa = spitze(immer, 100000, s1), pb = spitze(nie, 100000, s1);
  const double s_grenze = std::max(sa, sb) + CROSSING, p_grenze = std::max(pa, pb) * 1.05 + 0.005;
  const double rein = schritt(gewechselt, s1, s1 + 4096), raus = schritt(gewechselt, s2, s2 + 4096);
  const double rein_p = spitze(gewechselt, s1, s1 + 4096), raus_p = spitze(gewechselt, s2, s2 + 4096);
  const double drin = abstand(gewechselt, immer, s1 + ruhig_ab, s2);
  const double danach = abstand(gewechselt, nie, s2 + EINGESCHWUNGEN, s2 + RAUS);
  if (plug_in) PRUEF(abstand(immer, nie, 100000, s1) > 0.01);   // positive control: the plug-in's answer is in the sum
  std::printf("%-44s %-7s eq an=%d: put in step %.4f peak %.4f, taken out step %.4f peak %.4f (bounds %.4f %.4f); settled %.2g, after %.2g\n", name, pm ? "PM" : "track 1",
              static_cast<int>(eq_an), rein, rein_p, raus, raus_p, s_grenze, p_grenze, drin, danach);
  PRUEF(pa > 0.02 && pb > 0.02);   // positive control: both chains are audible
  PRUEF(rein < s_grenze && rein_p < p_grenze);
  PRUEF(raus < s_grenze && raus_p < p_grenze);
  PRUEF(drin < 1e-6);
  PRUEF(danach < 1e-6);
}

int main() {
  auto ton = Audio::sinus(400000, 100.0, 0.5f);
  for (int pm = 0; pm < 2; ++pm) {
    for (int an = 0; an < 2; ++an) {
      mit_nachfolgern(ton.get(), "eq in front of utility -24 dB", {EQ, UTIL}, {UTIL}, pm, static_cast<float>(an));
      mit_nachfolgern(ton.get(), "eq in front of a limiter", {EQ, LIM}, {LIM}, pm, static_cast<float>(an));
      mit_nachfolgern(ton.get(), "eq in front of saturator and limiter", {EQ, SAETT, LIM}, {SAETT, LIM}, pm, static_cast<float>(an));
    }
    mit_nachfolgern(ton.get(), "eq and saturator in front of a limiter", {EQ, SAETT, LIM}, {LIM}, pm, 1.0f);
    mit_nachfolgern(ton.get(), "eq and saturator around a utility", {EQ, UTIL, SAETT}, {UTIL}, pm, 1.0f);
    const Kette ohne_eq{UTIL, LIM};
    mit_nachfolgern(ton.get(), "eq, then the utility behind it one block on", {EQ, UTIL, LIM}, {LIM}, pm, 1.0f, &ohne_eq);
    mit_nachfolgern(ton.get(), "utility (no latency) in front of a limiter", {UTIL, LIM}, {LIM}, pm, 1.0f);
    mit_nachfolgern(ton.get(), "plug-in in front of utility -24 dB", {HOST, UTIL}, {UTIL}, pm, 1.0f);
  }
  for (int art = 0; art < 3; ++art)
    for (int pm = 0; pm < 2; ++pm)
      for (int an = 0; an < 2; ++an) {
        const auto lauf = [&](bool von_anfang, bool wechsel, int64_t* s1, int64_t* s2) {
          auto tp = std::make_unique<Treiber>();
          Treiber& t = *tp;
          setze(t, art, static_cast<float>(an));
          t.laden(bau(ton.get(), art, pm, von_anfang, 1));
          t.arr.start(0.0, 2, false, 0, 537, 256, t.k);
          t.lauf(REIN);
          if (s1) *s1 = t.s;
          if (wechsel) t.laden(bau(ton.get(), art, pm, true, 2));
          t.lauf(t.s + DRIN);
          if (s2) *s2 = t.s;
          if (wechsel) t.laden(bau(ton.get(), art, pm, false, 3));
          t.lauf(t.s + RAUS);
          return std::move(t.pml);
        };
        int64_t s1 = 0, s2 = 0;
        const std::vector<float> gewechselt = lauf(false, true, &s1, &s2);
        const std::vector<float> immer = lauf(true, false, nullptr, nullptr);
        const std::vector<float> nie = lauf(false, false, nullptr, nullptr);
        const double vorher = schritt(gewechselt, 100000, s1);
        const double rein = schritt(gewechselt, s1, s1 + 4096);
        const double raus = schritt(gewechselt, s2, s2 + 4096);
        const double drin = abstand(gewechselt, immer, s1 + EINGESCHWUNGEN, s2);
        const double danach = abstand(gewechselt, nie, s2 + EINGESCHWUNGEN, s2 + RAUS);
        std::printf("swap %-5s on %s an=%d: step before %.4f, put in %.4f, taken out %.4f; settled against from-start %.2g, after removal against never %.2g\n", NAMEN[art],
                    pm ? "PM     " : "track 1", an, vorher, rein, raus, drin, danach);
        const double grenze = std::max(SCHRITT_MAX, schritt(immer, 100000, s1) + CROSSING);   // the running saturator alone already steps 0.013
        PRUEF(vorher > 0.005);   // positive control: the sine plays
        PRUEF(rein < grenze);
        PRUEF(raus < grenze);
        PRUEF(an ? drin < 1e-6 : drin == 0.0);   // a running saturator keeps a rounding trace of its later start (8.9e-8); an off stage is the delayed input itself
        PRUEF(danach == 0.0);
      }
  // switching the stage off and on again while it plays: the module starts cleared and answers zeros for its latency, which must not reach the output
  for (int art = 0; art < 3; ++art) {
    auto tp = std::make_unique<Treiber>();
    Treiber& t = *tp;
    setze(t, art, 1.0f);
    t.laden(bau(ton.get(), art, false, true, 1));
    t.arr.start(0.0, 2, false, 0, 537, 256, t.k);
    t.lauf(REIN);
    const int64_t s1 = t.s;
    for (int i = 0; i < 8; ++i) {   // eight switches, each at another phase of the sine
      setze(t, art, 0.0f);
      t.lauf(t.s + 2048 + 256 * i);
      setze(t, art, 1.0f);
      t.lauf(t.s + 2048);
    }
    const double before = schritt(t.pml, 100000, s1), s = schritt(t.pml, s1, t.s);
    std::printf("switch %-5s off and on: largest step %.4f (running before %.4f)\n", NAMEN[art], s, before);
    PRUEF(s < std::max(SCHRITT_MAX, before + CROSSING));
  }
  PRUEF_ENDE();
}
