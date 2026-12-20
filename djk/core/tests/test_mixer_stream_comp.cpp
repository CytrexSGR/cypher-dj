// Live stream compressor (stream_comp.h, Mixer::strom_stufen): strom/<n>/komp/<field> acts in place on the stream buffers.
//  (a) every stream off: the buffers are bit for bit the input, also after a stream was switched on and off again (state cleared, fade over)
//  (b) stream 1 on, T -20, R 4 on a 0 dBFS sine: its level falls about 15 dB, stream 2 stays untouched
//  (c) the switch is smooth: no sample-to-sample step larger than the signal itself while the stage fades in and out (no click)
//  (d) sc = 2: stream 1 follows the RAW buffer of stream 2 (a loud key compresses a quiet stream 1, an own key does not)
//  (e) the table rows exist with the defaults of the container rows and sit in the mixer map (field and stream)
//  (f) a non-finite compressor output is replaced by the dry signal and the stage fades back in from dry (no hard return)
//  (h) the stage levels (strom_komp_ein_db / strom_komp_aus_db) of stream 1: the input peak reads the 0 dBFS sine, the output peak about 15 dB lower, a second reading without
//      a block in between is silence (read AND RESET), a stream that never ran reads -200 on both
//  (g) a ramp on schwelle (verlauf + verarbeite) moves the compression
#include <cmath>
#include <cstdio>
#include <cstring>
#include <memory>
#include <string>
#include <vector>

#include "cypherdj/mixer.h"
#include "check.h"

namespace sw = cypherdj::stellwerk;

constexpr int N = 256;
constexpr double PI = 3.14159265358979323846;

struct Lauf {
  sw::ReglerTabelle tab;
  std::unique_ptr<cdj::Mixer> m;
  float l[16][N], r[16][N];
  float* lp[16];
  float* rp[16];
  long t = 0;
  Lauf() : m(std::make_unique<cdj::Mixer>(tab)) {
    for (int s = 0; s < 16; ++s) { lp[s] = l[s]; rp[s] = r[s]; }
  }
  void setze(const std::string& pfad, float w) {
    const int ix = tab.suche(pfad.c_str());
    PRUEF(ix >= 0);
    m->setze_sofort(ix, w);
  }
  void an(int s, float w) { setze("strom/" + std::to_string(s) + "/komp/an", w); }
  // one block: the sine of amplitude a[s] on stream s (index s - 1), 0 = silence; the buffers keep the input in ein_l
  float ein_l[16][N];
  void block(const float* a, int nan_bei = -1) {
    for (int s = 0; s < 16; ++s)
      for (int i = 0; i < N; ++i) {
        const float x = a[s] == 0.0f ? 0.0f : static_cast<float>(a[s] * std::sin(2.0 * PI * (s + 1) * 250.0 * (t + i) / 48000.0));
        l[s][i] = r[s][i] = ein_l[s][i] = x;
      }
    t += N;
    if (nan_bei >= 0) l[0][nan_bei] = r[0][nan_bei] = NAN;   // after ein_l was taken: the stage sees a NaN in the stream
    m->strom_stufen(lp, rp, N);
  }
};

static double spitze_db(const float* x, int n) {
  float p = 0.0f;
  for (int i = 0; i < n; ++i) p = std::fmax(p, std::fabs(x[i]));
  return 20.0 * std::log10(std::fmax(p, 1e-9f));
}

int main() {
  float laut[16] = {};
  laut[0] = 1.0f;
  laut[1] = 0.5f;
  // (a) everything off: bit for bit; an -> aus -> bit for bit again
  {
    Lauf a;
    int anders = 0;
    for (int k = 0; k < 60; ++k) {
      if (k == 10) a.an(1, 1.0f);
      if (k == 30) a.an(1, 0.0f);
      a.block(laut);
      const bool gleich = std::memcmp(a.l[0], a.ein_l[0], sizeof(float) * N) == 0 && std::memcmp(a.r[0], a.ein_l[0], sizeof(float) * N) == 0;
      if (k < 10 || k >= 32) anders += !gleich;   // k 30, 31: the fade out (480 samples = two blocks) is still running
      if (k == 20) PRUEF(!gleich);                // positive control: on acts
      PRUEF(std::memcmp(a.l[1], a.ein_l[1], sizeof(float) * N) == 0);   // stream 2 never touched
    }
    PRUEF(anders == 0);
    PRUEF(!a.m->strom_komp_lief(0));
    PRUEF(a.m->strom_komp_gr_db(0) == 0.0f);
  }
  // (b) the characteristic: 0 dBFS, T -20, R 4 -> about -15 dB; stream 2 untouched
  {
    Lauf a;
    a.an(1, 1.0f);
    a.setze("strom/1/komp/schwelle", -20.0f);
    a.setze("strom/1/komp/ratio", 4.0f);
    for (int k = 0; k < 400; ++k) a.block(laut);
    const double v = spitze_db(a.l[0], N);
    std::printf("stream 1 peak %.2f dBFS, gr %.2f dB\n", v, a.m->strom_komp_gr_db(0));
    PRUEF(v < -12.0 && v > -18.0);
    PRUEF(a.m->strom_komp_gr_db(0) > 10.0f);
    PRUEF(std::memcmp(a.l[1], a.ein_l[1], sizeof(float) * N) == 0);
    PRUEF(a.m->strom_komp_lief(0));
    // (h) the peaks hold everything since the last reading (the attack of the first block included): read once to reset, then one settled block
    a.m->strom_komp_ein_db(0);
    a.m->strom_komp_aus_db(0);
    a.block(laut);
    const float ein = a.m->strom_komp_ein_db(0), aus = a.m->strom_komp_aus_db(0);
    std::printf("stage levels: in %.2f dBFS, out %.2f dBFS\n", ein, aus);
    PRUEF(ein > -1.0f && ein < 1.0f);
    PRUEF(aus < ein - 10.0f && aus > ein - 20.0f);
    PRUEF(a.m->strom_komp_ein_db(0) == -200.0f && a.m->strom_komp_aus_db(0) == -200.0f);
    PRUEF(a.m->strom_komp_ein_db(2) == -200.0f && a.m->strom_komp_aus_db(2) == -200.0f);
  }
  // (c) no click: the largest step of the output while switching on and off stays within the step of the input signal (a sine of 250 Hz: 2 pi f / fs = 0.033)
  {
    Lauf a;
    a.setze("strom/1/komp/schwelle", -20.0f);
    a.setze("strom/1/komp/ratio", 8.0f);
    float letzt = 0.0f, grosst = 0.0f;
    for (int k = 0; k < 120; ++k) {
      if (k == 40) a.an(1, 1.0f);
      if (k == 80) a.an(1, 0.0f);
      a.block(laut);
      for (int i = 0; i < N; ++i) {
        if (k > 0) grosst = std::fmax(grosst, std::fabs(a.l[0][i] - letzt));
        letzt = a.l[0][i];
      }
    }
    std::printf("largest step %.4f\n", grosst);
    PRUEF(grosst < 0.05f);   // 0.033 for the input itself plus the gain change of one blend step
  }
  // (d) sidechain: stream 1 quiet (0.1), stream 2 loud (1.0); own key: hardly compressed, key 2: compressed by the loud neighbour
  {
    float leise[16] = {};
    leise[0] = 0.1f;
    leise[1] = 1.0f;
    double eigen = 0, fremd = 0;
    for (int sc = 0; sc <= 2; sc += 2) {
      Lauf a;
      a.an(1, 1.0f);
      a.setze("strom/1/komp/schwelle", -20.0f);
      a.setze("strom/1/komp/ratio", 8.0f);
      a.setze("strom/1/komp/sc", static_cast<float>(sc));
      for (int k = 0; k < 400; ++k) a.block(leise);
      (sc == 0 ? eigen : fremd) = spitze_db(a.l[0], N);
      PRUEF(std::memcmp(a.l[1], a.ein_l[1], sizeof(float) * N) == 0);   // the key stream is not changed by being a key
    }
    std::printf("quiet stream peak: own key %.2f dBFS, key 2 %.2f dBFS\n", eigen, fremd);
    PRUEF(eigen > -21.0);          // 0.1 = -20 dBFS, at the threshold: hardly any reduction
    PRUEF(fremd < eigen - 6.0);    // the loud key pulls it down
  }
  // (e) rows
  {
    sw::ReglerTabelle tab;
    const char* felder[8] = {"an", "schwelle", "ratio", "attack", "release", "makeup", "mix", "sc"};
    const float vorgabe[8] = {0, -18, 4, 10, 120, 0, 1, 0};
    for (int s = 1; s <= 16; ++s)
      for (int f = 0; f < 8; ++f) {
        const std::string p = "strom/" + std::to_string(s) + "/komp/" + felder[f];
        const int ix = tab.suche(p.c_str());
        PRUEF(ix >= 0);
        if (ix < 0) continue;
        const sw::ReglerDef& d = tab.def(ix);
        PRUEF(d.kanal == -1 && !d.nur_hand && d.vorgabe == vorgabe[f]);
        PRUEF(static_cast<int>(d.rolle) == static_cast<int>(sw::Rolle::strom_komp_an) + f);
        cdj::Mixer m(tab);
        PRUEF(m.zuweisung(ix).rolle == cdj::MixRolle::komp && m.zuweisung(ix).kanal == cdj::MIX_QUELLEN + s - 1 && m.zuweisung(ix).feld == f);
        PRUEF(m.wert(ix) == vorgabe[f]);
      }
    PRUEF(tab.suche("strom/17/komp/an") < 0 && tab.suche("strom/0/komp/an") < 0);
    PRUEF(tab.def(tab.suche("strom/1/komp/sc")).max == 16.0f);
  }
  // (f) a NaN in the stream: the block is the dry signal (except the NaN sample itself), the stage starts clear and fades back in from dry
  {
    Lauf a;
    a.an(1, 1.0f);
    for (int k = 0; k < 60; ++k) a.block(laut);
    const double vorher = spitze_db(a.l[0], N);
    PRUEF(vorher < -10.0);   // compressing: 0 dBFS in, T -18, R 4
    a.block(laut, 5);
    bool trocken = true;
    for (int i = 0; i < N; ++i) if (i != 5) trocken = trocken && a.l[0][i] == a.ein_l[0][i] && std::isfinite(a.r[0][i]);
    PRUEF(trocken);
    float letzt = a.l[0][N - 1], grosst = 0.0f;
    double erster = 0;
    for (int k = 0; k < 3; ++k) {   // clean blocks again: finite, no step, the first samples still close to dry
      a.block(laut);
      for (int i = 0; i < N; ++i) {
        PRUEF(std::isfinite(a.l[0][i]) && std::isfinite(a.r[0][i]));
        grosst = std::fmax(grosst, std::fabs(a.l[0][i] - letzt));
        letzt = a.l[0][i];
      }
      if (k == 0) erster = std::fabs(a.l[0][0] - a.ein_l[0][0]);
    }
    std::printf("after NaN: first sample off dry by %.5f, largest step %.4f\n", erster, grosst);
    PRUEF(erster < 0.01);      // starts at the dry signal (counter 1/480), not at the compressed one
    PRUEF(grosst < 0.06f);
    for (int k = 0; k < 40; ++k) a.block(laut);
    PRUEF(spitze_db(a.l[0], N) < -10.0);   // the compressor is back
  }
  // (g) a ramp on schwelle: the course is carried over by verarbeite, the next stage block compresses harder
  {
    Lauf a;
    a.an(1, 1.0f);
    float mid[16] = {};
    mid[0] = 0.5f;   // -6 dBFS
    for (int k = 0; k < 60; ++k) a.block(mid);
    const double p1 = spitze_db(a.l[0], N);
    static float ramp[cdj::MIX_BLOCK];
    for (int i = 0; i < cdj::MIX_BLOCK; ++i) ramp[i] = -18.0f - 30.0f * static_cast<float>(i + 1) / cdj::MIX_BLOCK;   // -18 -> -48
    a.m->verlauf(a.tab.suche("strom/1/komp/schwelle"), ramp);
    static float ml[cdj::MIX_BLOCK], mr[cdj::MIX_BLOCK], cl[cdj::MIX_BLOCK], cr[cdj::MIX_BLOCK];
    a.m->verarbeite(cdj::MIX_BLOCK, ml, mr, cl, cr);
    for (int k = 0; k < 60; ++k) a.block(mid);
    const double p2 = spitze_db(a.l[0], N);
    std::printf("schwelle ramp: peak %.2f -> %.2f dBFS\n", p1, p2);
    PRUEF(p2 < p1 - 6.0);
  }
  std::puts("test_mixer_strom_komp: ok");
  return 0;
}
