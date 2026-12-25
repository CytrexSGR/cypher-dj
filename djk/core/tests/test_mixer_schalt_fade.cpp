// Switching the strip compressor and the gate under a running signal does not click (bug hunt MX-2): both fade between the dry and the processed tap,
// as the multiband does. Measured as the largest step of the master between two samples at the switch, against the same signal without a switch.
//   (a) compressor on (make-up 6 dB) and off at a crest of a 100 Hz sine
//   (b) a closed gate switched off at a crest
//   (c) a stage that is on before the first block (restart, stored state) is fully in from the first sample, as before
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <memory>

#include "cypherdj/mixer.h"
#include "check.h"

namespace sw = cypherdj::stellwerk;

namespace {

constexpr int N = 256;
constexpr double PI = 3.14159265358979323846;
constexpr float AMP = 0.35f;

struct Lauf {
  sw::ReglerTabelle tab;
  std::unique_ptr<cdj::Mixer> m;
  float ml[N], mr[N], cl[N], cr[N];
  long t = 0;
  float alt = 0.0f;
  Lauf() : m(std::make_unique<cdj::Mixer>(tab)) { setze("deck/1/fader", 0.0f); }
  void setze(const char* pfad, float w) {
    const int r = tab.suche(pfad);
    PRUEF(r >= 0);
    m->setze_sofort(r, w);
  }
  // one block of the sine on deck/1; the largest step between two samples of the master, the step into this block included
  float block() {
    for (int i = 0; i < N; ++i, ++t) m->eingang_l(0)[i] = m->eingang_r(0)[i] = AMP * static_cast<float>(std::sin(2.0 * PI * 100.0 * t / 48000.0));
    m->verarbeite(N, ml, mr, cl, cr);
    float g = 0.0f;
    for (int i = 0; i < N; ++i) {
      g = std::max(g, std::fabs(ml[i] - alt));
      alt = ml[i];
    }
    return g;
  }
};

// the largest step of the blocks [von, bis)
float ruhe(Lauf& l, int von, int bis) {
  float g = 0.0f;
  for (int k = von; k < bis; ++k) g = std::max(g, l.block());
  return g;
}

// a switch takes effect at the start of a block: run on until the next block starts near a crest of the sine, the worst case
void bis_scheitel(Lauf& l) {
  while (std::fabs(std::sin(2.0 * PI * 100.0 * static_cast<double>(l.t) / 48000.0)) < 0.9) l.block();
}

}  // namespace

int main() {
  // (a) compressor
  {
    Lauf l;
    l.setze("deck/1/komp/schwelle", -18.0f);
    l.setze("deck/1/komp/ratio", 4.0f);
    l.setze("deck/1/komp/makeup", 6.0f);
    const float aus = ruhe(l, 0, 50);
    bis_scheitel(l);
    l.setze("deck/1/komp/an", 1.0f);
    const float an_kante = ruhe(l, 0, 4);
    const float an = ruhe(l, 4, 100);
    bis_scheitel(l);
    l.setze("deck/1/komp/an", 0.0f);
    const float aus_kante = ruhe(l, 0, 4);
    std::printf("compressor: steady off %.4f, on %.4f, at switching on %.4f, at switching off %.4f\n", aus, an, an_kante, aus_kante);
    const float grenze = 2.0f * std::max(aus, an);
    PRUEF(an_kante <= grenze);
    PRUEF(aus_kante <= grenze);
    PRUEF(!l.m->komp_aktiv(0));
  }
  // (b) gate closed, then off
  {
    Lauf l;
    const float offen = ruhe(l, 0, 50);
    l.setze("deck/1/gate/schwelle", 0.0f);
    l.setze("deck/1/gate/bereich", -80.0f);
    l.setze("deck/1/gate/an", 1.0f);
    ruhe(l, 0, 400);
    PRUEF(ruhe(l, 0, 10) < 0.1f * offen);   // positive control: it is closed
    bis_scheitel(l);
    l.setze("deck/1/gate/an", 0.0f);
    const float kante = ruhe(l, 0, 4);
    std::printf("gate: steady open %.4f, at switching a closed gate off %.4f\n", offen, kante);
    PRUEF(kante <= 2.0f * offen);
    PRUEF(!l.m->gate_aktiv(0));
  }
  // (c) on from the start: make-up from the first sample
  {
    Lauf ref, l;
    l.setze("deck/1/komp/schwelle", 0.0f);
    l.setze("deck/1/komp/makeup", 6.0f);
    l.setze("deck/1/komp/an", 1.0f);
    ref.block();
    l.block();
    PRUEF(std::fabs(ref.m->master_summe_l()[20]) > 0.001f);
    PRUEF_NAH(l.m->master_summe_l()[20] / ref.m->master_summe_l()[20], std::pow(10.0, 6.0 / 20.0), 0.01);
  }
  PRUEF_ENDE();
}
