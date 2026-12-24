// AM-2: a native insert stage with latency (eq 69, saett 80, lim 86 samples) changes the length of the path. When it is put into a playing strip, taken out again or switched on,
// the output must not jump: the path crosses between the undelayed input and the stage (a playing 100 Hz sine has sample steps of 0.0065). Once the crossing is over the sound is
// that of a stage that was there from the start (sample for sample while the stage is off), and after a removal sample for sample that of a strip that never had one.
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

int main() {
  auto ton = Audio::sinus(400000, 100.0, 0.5f);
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
