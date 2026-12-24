// SEQ scenes, acceptance 2026-12-02: the mute of a track fades over ARR_STUMM_BLENDE (480) samples and starts at the sample of the step. A scene step ON the bar
// therefore left the entering pattern's one at a fraction of its level (measured on a test instance: 0.001 instead of 0.035). The page server sends the mute rows
// SZENEN_BLENDE_SAMPLES (640, ui/areas/proj/szenen_bar.ts) before the bar; this test pins what the mixer owes that lead: a step 640 samples before the bar is
// at full level ON the bar (>= 90 %), a step on the bar is not (control: < 10 % four samples after it).
#include "arr_build.h"
#include "check.h"

using namespace arrtest;
using cdj::ArrArt;

static constexpr int64_t V = 537;
static constexpr int LEAD = 640;   // = SZENEN_BLENDE_SAMPLES of the page server
static const double VOLL = 0.5;    // the clip value: the track strip at centre pan is 0 dB (balance law, ADR 053)

// Blocks of 256 start at 99840 + 256 k; the bar (the one) is the block start 101888. The unmute step lies `vorlauf_samples` before it, at its own sample.
static double pegel_an_der_eins(int vorlauf_samples, int nach) {
  auto a = Audio::gleich(400000);
  Treiber t;
  Bau b;
  b.spur(1, ArrArt::audio).clip(1, "c1", 0.0, 8.0, &a->a);
  t.laden(b.fertig());
  t.arr.start(0.0, 2, false, 0, V, 256, t.k);
  t.lauf(99840);
  const int mu = t.tab.suche("spur/1/mute");
  t.arr.setze_sofort(mu, 1.0f);
  const int64_t eins = 101888;
  const int64_t schritt = eins - vorlauf_samples;
  const int64_t block = 99840 + ((schritt - 99840) / 256) * 256;   // the block that holds the step
  t.lauf(block);                                                    // muted and settled before it
  float vl[256];
  for (int i = 0; i < 256; ++i) vl[i] = block + i < schritt ? 1.0f : 0.0f;
  t.arr.verlauf(mu, vl);
  t.lauf(block + 256);
  t.arr.setze_sofort(mu, 0.0f);
  t.lauf(eins + 512);
  return t.l[eins + nach] / VOLL;
}

int main() {
  {   // 1: step 640 samples before the bar (the page server's lead): full level on the one
    const double p = pegel_an_der_eins(LEAD, 0);
    std::printf("mit Vorlauf: Pegel auf der Eins %.4f\n", p);
    PRUEF(p >= 0.9);
    PRUEF(p <= 1.001);   // not above full: a reference below the real full level would quietly lower the 90 % above
  }
  {   // 2: control, the old way: step ON the bar (block start): four samples after it the entering pattern is nearly silent
    const double p = pegel_an_der_eins(0, 4);
    std::printf("ohne Vorlauf: Pegel Eins+4 %.4f\n", p);
    PRUEF(p < 0.1);
  }
  PRUEF_ENDE();
}
