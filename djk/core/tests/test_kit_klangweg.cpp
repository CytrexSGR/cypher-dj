// Strudel machine, plan 2026-12-16 W2-A: the per-voice sound path kit_klangweg.h and the three KitLeser extensions (decay/sustain, accelerate, loop).
// These tests MEASURE sound (response of the filters, curves, envelopes), they do not just call the code.
//
// Pinned reference (read first, before the code, from ~/strudel/packages/superdough: package.json 1.3.0, git 8f81463; the plan names 1.2.6, the
// parts below are unchanged between the two as far as the checkout shows):
//  - helpers.mjs createFilter: Web Audio BiquadFilter nodes; `q` default 1; low and high pass take Q in dB (Web Audio: Q' = 10^(Q/20)), band pass
//    takes a linear Q; 24 dB (`ftype` "24db") = a second node of the same type with the same params; "ladder" is a worklet (approximated here).
//  - filter envelope: hasEnvelope when env or any of attack/decay/sustain/release is set; env default 1 (octave), anchor 0: min = f, max = 2^env f
//    (env < 0: swapped), getADSRValues(.., 'exponential', [0.005, 0.14, 0, 0.1]), getParamADSR exponential ramps, sustain value
//    min + s (max - min), release to min.
//  - getADSRValues: attack/decay >= 0.001 s, release >= 0.01 s, sustain: given -> min(s, 1); else 1 when decay is absent, 0.001 when present.
//  - shape worklet: s = 2 shape / (1 - shape) (shape >= 1 -> 1 - 4e-10), y = (1 + s) x / (1 + s |x|) * postgain (shapevol default 1).
//  - distort: k = expm1(distort), scurve y = (1 + k) x / (1 + k |x|) * postgain (distortvol default 1, distorttype 0).
//  - crush: y = round(x * 2^(crush-1)) / 2^(crush-1); coarse: a new sample when (n mod coarse) < 1, else the previous output.
//  - pan: StereoPannerNode(2 * pan - 1), Web Audio stereo rule (x = pan <= 0 ? pan + 1 : pan; gL = cos(x pi/2), gR = sin(x pi/2)).
// accelerate has no superdough implementation: the glide is OUR definition (rate * (1 + acc * min(t, W) / W), W the nominal window duration),
// pinned by the zero-crossing tests below. All frequencies below sit on the 10 Hz grid of a 4800-sample analysis window at 48 kHz.
#include <algorithm>
#include <cmath>
#include <complex>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <functional>
#include <vector>

#include "cypherdj/dsp/denormal.h"
#include "cypherdj/kit.h"
#include "cypherdj/kit_klangweg.h"
#include "cypherdj/kit_param.h"
#include "cypherdj/kit_voice.h"
#include "alloc_intercept.h"   // last: replaces malloc and relatives. Exactly one translation unit per program includes it.
#include "check.h"

using namespace cdj;

namespace {

constexpr double SR = 48000.0;
constexpr int NA = 4800;   // analysis window

double db(double x) { return 20.0 * std::log10(std::max(x, 1e-12)); }

uint32_t lcg_zustand = 12345u;
double rausch() {   // uniform white noise in [-1, 1)
  lcg_zustand = lcg_zustand * 1664525u + 1013904223u;
  return static_cast<double>(lcg_zustand >> 8) / 8388608.0 - 1.0;
}

// amplitude of the component at f (on the 10 Hz grid) in y[off, off + NA)
double amp(const std::vector<float>& y, double f, size_t off = 0) {
  double c = 0.0, s = 0.0;
  for (int i = 0; i < NA; ++i) {
    const double w = 2.0 * M_PI * f * i / SR;
    c += y[off + i] * std::cos(w);
    s += y[off + i] * std::sin(w);
  }
  return 2.0 * std::sqrt(c * c + s * s) / NA;
}

// Gain in dB of a voice (KitKlangweg) for a sine at f, after a settling time.
double voice_gain_db(const KitKlangParam& p, double f, int64_t halte = -1) {
  KitKlangweg w;
  w.starte(p, SR, halte);
  const int settle = 12000;
  std::vector<float> y(NA);
  for (int i = 0; i < settle + NA; ++i) {
    float l = static_cast<float>(0.5 * std::sin(2.0 * M_PI * f * i / SR)), r = l;
    w.schritt(l, r);
    if (i >= settle) y[i - settle] = l;
  }
  // the analysis window starts at sample `settle`: its phase offset is a multiple of 2 pi only when settle * f / SR is an integer; amplitude does not care
  return db(amp(y, f) / 0.5);
}

KitKlangParam param(std::initializer_list<int> bits) {
  KitKlangParam p;
  for (int b : bits) p.gesetzt |= 1u << b;
  return p;
}

// the magnitude of an RBJ biquad (the Web Audio BiquadFilterNode, spec "Filters characteristics"), q linear, at f
double rbj_betrag(int art, double f0, double q, double f) {
  const double w0 = 2.0 * M_PI * f0 / SR, cs = std::cos(w0), sn = std::sin(w0), al = sn / (2.0 * q);
  double b0, b1, b2;
  if (art == KW_LP) { b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = b0; }
  else if (art == KW_HP) { b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = b0; }
  else { b0 = al; b1 = 0; b2 = -al; }
  const double a0 = 1 + al, a1 = -2 * cs, a2 = 1 - al;
  const double w = 2.0 * M_PI * f / SR;
  const std::complex<double> z1 = std::polar(1.0, -w), z2 = std::polar(1.0, -2 * w);
  return std::abs((b0 + b1 * z1 + b2 * z2) / (a0 + a1 * z1 + a2 * z2));
}

// One KwStufe on a sine: gain in dB
double stufe_gain_db(int art, int casc, double fc, double q, double f) {
  KwStufe st;
  st.setze(art, casc, fc, q, SR);
  std::vector<float> y(NA);
  for (int i = 0; i < 12000 + NA; ++i) {
    double x0 = 0.5 * std::sin(2.0 * M_PI * f * i / SR), x1 = x0;
    st.schritt(x0, x1);
    if (i >= 12000) y[i - 12000] = static_cast<float>(x0);
  }
  return db(amp(y, f) / 0.5);
}

// white noise through a stage: gain in dB around f (7 bins of 10 Hz, 108 segments of 4800 samples)
double stufe_rausch_db(int art, int casc, double fc, double q, double f) {
  KwStufe st;
  st.setze(art, casc, fc, q, SR);
  const int segs = 108;
  double pin = 0.0, pout = 0.0;
  std::vector<float> xin(NA), yout(NA);
  for (int sgm = 0; sgm < segs + 2; ++sgm) {
    for (int i = 0; i < NA; ++i) {
      double x0 = 0.5 * rausch(), x1 = x0;
      xin[i] = static_cast<float>(x0);
      st.schritt(x0, x1);
      yout[i] = static_cast<float>(x0);
    }
    if (sgm < 2) continue;   // settle
    for (int kb = -3; kb <= 3; ++kb) {
      const double fb = f + 10.0 * kb;
      const double a = amp(xin, fb), b = amp(yout, fb);
      pin += a * a;
      pout += b * b;
    }
  }
  return 10.0 * std::log10(pout / pin);
}

// A sound of n frames, L R from f(i)
struct Klang {
  KitKlang k;
  Klang(int64_t n, const std::function<float(int64_t)>& f) {
    k.frames = n;
    k.daten.resize(2 * n);
    for (int64_t i = 0; i < n; ++i) k.daten[2 * i] = k.daten[2 * i + 1] = f(i);
  }
  KitEinsatz einsatz(double rate = 1.0, bool halten = false) const {
    KitEinsatz e;
    e.klang = &k;
    e.a = 0;
    e.b = k.frames;
    e.rate = rate;
    e.halten = halten;
    return e;
  }
};

}  // namespace

int main() {
  // ---------------------------------------------------------------------------------------------------------------------------------------
  // 1. the filters are the Web Audio biquads: TPT magnitude vs the RBJ biquad, across the audio band (LP, HP: Q in dB; BP: linear Q; 12 and 24 dB)
  {
    const double freqs[] = {100, 200, 500, 800, 1000, 1200, 2000, 4000, 8000, 12000};
    for (double rdb : {0.0, 6.0, 12.0, 20.0}) {
      const double q = std::pow(10.0, rdb / 20.0);
      for (int casc : {1, 2}) {
        KitKlangParam lp = param({KP_CUTOFF, KP_RESONANCE, KP_FTYPE});
        lp.cutoff = 1000.0f; lp.resonance = static_cast<float>(rdb); lp.ftype = casc == 1 ? 0 : 2;
        KitKlangParam hp = param({KP_HCUTOFF, KP_HRESONANCE, KP_FTYPE});
        hp.hcutoff = 1000.0f; hp.hresonance = static_cast<float>(rdb); hp.ftype = casc == 1 ? 0 : 2;
        for (double f : freqs) {
          PRUEF_NAH(voice_gain_db(lp, f), casc * db(rbj_betrag(KW_LP, 1000.0, q, f)), 0.06 * casc);
          PRUEF_NAH(voice_gain_db(hp, f), casc * db(rbj_betrag(KW_HP, 1000.0, q, f)), 0.06 * casc);
        }
      }
    }
    for (double bq : {0.5, 1.0, 4.0, 10.0}) {
      KitKlangParam bp = param({KP_BANDF, KP_BANDQ});
      bp.bandf = 1000.0f; bp.bandq = static_cast<float>(bq);
      for (double f : freqs) PRUEF_NAH(voice_gain_db(bp, f), db(rbj_betrag(KW_BP, 1000.0, bq, f)), 0.06);
    }
    // the superdough defaults: a bare cutoff means Q 1 dB, a bare hcutoff the same
    KitKlangParam lp = param({KP_CUTOFF});
    lp.cutoff = 1000.0f;
    PRUEF_NAH(voice_gain_db(lp, 1000.0), db(rbj_betrag(KW_LP, 1000.0, std::pow(10.0, 1.0 / 20.0), 1000.0)), 0.06);
  }

  // 2. the plan's numbers: linear Q 0.7071 (Butterworth), sine and white noise
  {
    const double q = std::sqrt(0.5);
    PRUEF_NAH(stufe_gain_db(KW_LP, 1, 1000, q, 1000), -3.01, 0.5);
    PRUEF_NAH(stufe_gain_db(KW_LP, 1, 1000, q, 2000), -12.0, 1.0);
    PRUEF_NAH(stufe_gain_db(KW_LP, 2, 1000, q, 2000), -24.0, 1.5);   // ftype 2: two in series
    PRUEF_NAH(stufe_gain_db(KW_HP, 1, 1000, q, 1000), -3.01, 0.5);   // HP mirror
    PRUEF_NAH(stufe_gain_db(KW_HP, 1, 1000, q, 500), -12.0, 1.0);
    PRUEF_NAH(stufe_gain_db(KW_HP, 2, 1000, q, 500), -24.0, 1.5);
    PRUEF_NAH(stufe_rausch_db(KW_LP, 1, 1000, q, 1000), -3.01, 0.5);   // noise: the same numbers
    PRUEF_NAH(stufe_rausch_db(KW_LP, 1, 1000, q, 2000), -12.0, 1.0);
    PRUEF_NAH(stufe_rausch_db(KW_LP, 2, 1000, q, 2000), -24.0, 1.5);
    PRUEF_NAH(stufe_rausch_db(KW_HP, 1, 1000, q, 500), -12.0, 1.0);
    // band pass: peak 0 dB at the centre, falling on both sides
    PRUEF_NAH(stufe_gain_db(KW_BP, 1, 1000, 4.0, 1000), 0.0, 0.1);
    PRUEF(stufe_gain_db(KW_BP, 1, 1000, 4.0, 500) < -10.0 && stufe_gain_db(KW_BP, 1, 1000, 4.0, 2000) < -10.0);
    // resonance 20 dB: a peak of +20 dB at the cutoff (and nowhere higher than +22)
    KitKlangParam lp = param({KP_CUTOFF, KP_RESONANCE});
    lp.cutoff = 1000.0f; lp.resonance = 20.0f;
    PRUEF_NAH(voice_gain_db(lp, 1000.0), 20.0, 2.0);
    double peak = -100.0;
    for (double f = 800; f <= 1200; f += 10) peak = std::max(peak, voice_gain_db(lp, f));
    PRUEF_NAH(peak, 20.0, 2.0);
    // ftype 1 (ladder) is approximated by the 24 dB cascade and says so
    KitKlangParam ld = param({KP_CUTOFF, KP_FTYPE});
    ld.cutoff = 1000.0f; ld.ftype = 1;
    KitKlangweg w;
    w.starte(ld, SR, -1);
    PRUEF(w.angenaehert() && w.a.n == 2);
    ld.ftype = 2;
    w.starte(ld, SR, -1);
    PRUEF(!w.angenaehert() && w.a.n == 2);
    ld.ftype = 0;
    w.starte(ld, SR, -1);
    PRUEF(!w.angenaehert() && w.a.n == 1);
  }

  // 3. pan: 0, 0.5, 1 on a stereo source against the StereoPannerNode formulas, to 1e-6
  {
    for (double pan : {0.0, 0.25, 0.5, 0.75, 1.0}) {
      KitKlangParam p = param({KP_PAN});
      p.pan = static_cast<float>(pan);
      KitKlangweg w;
      w.starte(p, SR, -1);
      const double x = 2.0 * pan - 1.0;
      for (int i = 0; i < 40; ++i) {
        const float il = 0.8f * static_cast<float>(std::sin(i * 0.3)), ir = 0.6f * static_cast<float>(std::cos(i * 0.17));
        float l = il, r = ir;
        w.schritt(l, r);
        const double xx = x <= 0 ? x + 1 : x, gl = std::cos(xx * M_PI / 2), gr = std::sin(xx * M_PI / 2);
        const double el = x <= 0 ? il + ir * gl : il * gl, er = x <= 0 ? ir * gr : ir + il * gr;
        PRUEF_NAH(l, el, 1e-6);
        PRUEF_NAH(r, er, 1e-6);
      }
    }
    // pan 0: all energy left
    KitKlangParam p = param({KP_PAN});
    p.pan = 0.0f;
    KitKlangweg w;
    w.starte(p, SR, -1);
    double el = 0, er = 0;
    for (int i = 0; i < 4800; ++i) {
      float l = 0.5f * static_cast<float>(std::sin(i * 0.2)), r = l;
      w.schritt(l, r);
      el += l * l;
      er += r * r;
    }
    PRUEF(er <= el * 1e-9 && el > 1.0);
  }

  // 4. shape, distort (superdough curves), crush, coarse
  {
    const double shapes[] = {0.0, 0.2, 0.5, 0.9, 1.0};
    for (double sh : shapes) {
      KitKlangParam p = param({KP_SHAPE});
      p.shape = static_cast<float>(sh);
      KitKlangweg w;
      w.starte(p, SR, -1);
      const double s_in = sh < 1 ? sh : 1.0 - 4e-10, s = 2.0 * s_in / (1.0 - s_in);
      for (int i = 0; i < 400; ++i) {
        const float x = static_cast<float>(std::sin(i * 0.05));
        float l = x, r = x;
        w.schritt(l, r);
        PRUEF_NAH(l, (1 + s) * x / (1 + s * std::fabs(x)), 1e-5);
        PRUEF_NAH(r, l, 0.0);
      }
    }
    for (double d : {0.0, 0.5, 1.0, 3.0, 10.0}) {
      KitKlangParam p = param({KP_DISTORT});
      p.distort = static_cast<float>(d);
      KitKlangweg w;
      w.starte(p, SR, -1);
      const double k = std::expm1(d);
      for (int i = 0; i < 400; ++i) {
        const float x = static_cast<float>(std::sin(i * 0.05));
        float l = x, r = x;
        w.schritt(l, r);
        PRUEF_NAH(l, (1 + k) * x / (1 + k * std::fabs(x)), 1e-5);
      }
    }
    // crush 4: steps of 1/8 (2^(4-1)), 16 steps over [-1, 1] (17 values with both ends)
    KitKlangParam c = param({KP_CRUSH});
    c.crush = 4.0f;
    KitKlangweg w;
    w.starte(c, SR, -1);
    std::vector<float> werte;
    for (int i = 0; i < 4800; ++i) {
      const float x = static_cast<float>(std::sin(i * 0.01));
      float l = x, r = x;
      w.schritt(l, r);
      PRUEF_NAH(l, std::floor(x * 8.0 + 0.5) / 8.0, 1e-7);
      PRUEF_NAH(l * 8.0, std::round(l * 8.0), 1e-5);   // on the 1/8 grid
      werte.push_back(l);
    }
    std::sort(werte.begin(), werte.end());
    werte.erase(std::unique(werte.begin(), werte.end()), werte.end());
    PRUEF(werte.size() >= 16 && werte.size() <= 17);
    // coarse 4: every value is held for 4 samples
    KitKlangParam co = param({KP_COARSE});
    co.coarse = 4.0f;
    w.starte(co, SR, -1);
    float prev[4] = {};
    for (int i = 0; i < 64; ++i) {
      const float x = 0.01f * static_cast<float>(i + 1);
      float l = x, r = -x;
      w.schritt(l, r);
      if (i % 4 == 0) {
        prev[0] = x;
        PRUEF_NAH(l, x, 1e-7);
      } else {
        PRUEF_NAH(l, prev[0], 1e-7);
        PRUEF_NAH(r, -prev[0], 1e-7);
      }
    }
    // coarse 2.5: the superdough rule (n mod 2.5) < 1 takes a new sample at n = 0, 3, 5, 8, 10 ...
    co.coarse = 2.5f;
    w.starte(co, SR, -1);
    float letzt = 0;
    for (int i = 0; i < 40; ++i) {
      const float x = 0.01f * static_cast<float>(i + 1);
      float l = x, r = x;
      w.schritt(l, r);
      if (std::fmod(static_cast<double>(i), 2.5) < 1.0) letzt = x;
      PRUEF_NAH(l, letzt, 1e-7);
    }
    // gain multiplies at the input: with a shaper after it the gain changes the curve (superdough order), and gain 2 doubles a linear path
    KitKlangParam g = param({KP_GAIN});
    g.gain = 2.0f;
    w.starte(g, SR, -1);
    float l = 0.9f, r = -0.9f;
    w.schritt(l, r);
    PRUEF_NAH(l, 1.8, 1e-6);   // no clamp to 1
    w.starte(g, SR, -1, 0.5f);   // velocity 0.5 x gain 2 = level 1
    l = 0.9f; r = 0.9f;
    w.schritt(l, r);
    PRUEF_NAH(l, 0.9, 1e-6);
    KitKlangParam gs = param({KP_GAIN, KP_SHAPE});
    gs.gain = 4.0f; gs.shape = 0.5f;
    w.starte(gs, SR, -1);
    l = 0.2f; r = 0.2f;
    w.schritt(l, r);
    PRUEF_NAH(l, 3.0 * 0.8 / (1.0 + 2.0 * 0.8), 1e-6);   // shape s = 2 after gain 4: 0.923 (the shaper without gain would give 0.429)
  }

  // ---------------------------------------------------------------------------------------------------------------------------------------
  // 5. amplitude envelope (getADSRValues rules) through the KitLeser on a DC sound
  {
    const int64_t N = 96000;
    Klang dc(N, [](int64_t) { return 1.0f; });
    // the rules as numbers
    {
      const KitHuelle n = kit_huelle(false, 0, false, 0, false, 0, false, 0);
      PRUEF(!n.aktiv);
      const KitHuelle d = kit_huelle(false, 0, true, 0.1, false, 0, false, 0);   // decay without sustain: sustain 0.001
      PRUEF(d.aktiv && d.sus == 0.001f && d.dec == 4800 && d.att == 48 && d.rel == 480);
      const KitHuelle a = kit_huelle(true, 0.01, false, 0, false, 0, false, 0);   // attack alone: sustain 1
      PRUEF(a.sus == 1.0f && a.att == 480);
      const KitHuelle ad = kit_huelle(true, 0.01, true, 0.1, false, 0, false, 0);   // attack and decay: 0.001
      PRUEF(ad.sus == 0.001f);
      const KitHuelle ds = kit_huelle(false, 0, true, 0.1, true, 0.5, false, 0);
      PRUEF(ds.sus == 0.5f);
      const KitHuelle r = kit_huelle(false, 0, false, 0, false, 0, true, 0.001);   // release below 0.01 is raised to 0.01
      PRUEF(r.rel == 480 && r.sus == 1.0f);
      const KitHuelle r2 = kit_huelle(false, 0, false, 0, false, 0, true, 0.5);
      PRUEF(r2.rel == 24000);
      const KitHuelle ue = kit_huelle(false, 0, false, 0, true, 7.0, false, 0);   // sustain above 1 is capped
      PRUEF(ue.sus == 1.0f);
    }
    // decay 0.1 s, sustain 0.5: -6 dB at 100 ms (+-1 ms), then the sustain level holds
    {
      KitKlangParam p = param({KP_DECAY, KP_SUSTAIN});
      p.decay = 0.1f; p.sustain = 0.5f;
      KitLeser l;
      PRUEF(l.starte(dc.einsatz()));
      kit_leser_erweitern(l, p, false, 0, false, 0);
      std::vector<float> y;
      float a, b;
      while (l.schritt(a, b)) y.push_back(a);
      PRUEF(y.size() > 90000);
      int64_t erst = -1;
      for (size_t i = 100; i < y.size(); ++i)   // after the 1 ms attack
        if (y[i] <= 0.5012f) { erst = static_cast<int64_t>(i); break; }   // -6 dB
      PRUEF(erst >= 99 * 48 && erst <= 101 * 48);
      PRUEF_NAH(db(y[4800]), -6.0, 0.1);
      PRUEF_NAH(y[5000], 0.5, 1e-6);
      PRUEF_NAH(y[60000], 0.5, 1e-6);   // sustain holds until the release at the window end
      PRUEF(y[y.size() - 1] < 0.01f);   // the release (480 samples) at the window end
      PRUEF(y.size() <= 96000u);
    }
    // decay without sustain: the sound falls to 0.001 and stays
    {
      KitKlangParam p = param({KP_DECAY});
      p.decay = 0.1f;
      KitLeser l;
      PRUEF(l.starte(dc.einsatz()));
      kit_leser_erweitern(l, p, false, 0, false, 0);
      std::vector<float> y;
      float a, b;
      while (l.schritt(a, b)) y.push_back(a);
      PRUEF_NAH(y[24000], 0.001, 1e-6);
    }
    // release below 0.01 s is raised to 0.01 s: a held sound ends 480 samples after the off (not before 479)
    {
      KitKlangParam p = param({KP_DECAY});
      p.decay = 0.05f;
      KitLeser l;
      PRUEF(l.starte(dc.einsatz(1.0, true)));
      kit_leser_erweitern(l, p, false, 0, true, 0.001);
      l.loslassen_bei(20000);
      int64_t n = 0;
      float a, b, letzt = 0;
      while (l.schritt(a, b)) {
        ++n;
        letzt = a;
      }
      PRUEF(n == 20000 + 480);
      PRUEF(letzt < 0.01f);
    }
    // the release runs from the level the decay has reached when the note goes off in the middle of the decay
    {
      KitKlangParam p = param({KP_DECAY, KP_SUSTAIN});
      p.decay = 0.2f; p.sustain = 0.2f;
      KitLeser l;
      PRUEF(l.starte(dc.einsatz(1.0, true)));
      kit_leser_erweitern(l, p, false, 0, true, 0.01);
      l.loslassen_bei(48 + 4800);   // half way down the decay: level 0.6
      std::vector<float> y;
      float a, b;
      while (l.schritt(a, b)) y.push_back(a);
      PRUEF_NAH(y[48 + 4800 - 1], 0.6, 0.01);
      PRUEF(y[48 + 4800 + 1] < 0.6f && y[48 + 4800 + 1] > 0.58f);   // no jump up: the level is frozen, the ramp starts from it
      PRUEF(y[48 + 4800 + 240] < 0.35f && y[48 + 4800 + 240] > 0.25f);
      PRUEF(y.size() == 48 + 4800 + 480);
    }
  }

  // ---------------------------------------------------------------------------------------------------------------------------------------
  // 6. accelerate (our own definition): instantaneous frequency by zero crossings; the end of the voice from the closed form
  {
    const int64_t N = 96000;
    Klang sin441(N, [](int64_t i) { return static_cast<float>(std::sin(2.0 * M_PI * 441.0 * i / 48000.0)); });
    auto kreuzungen = [](const std::vector<float>& y, size_t a, size_t b) {
      int c = 0;
      for (size_t i = std::max<size_t>(a, 1); i < b && i < y.size(); ++i)
        if (y[i - 1] < 0.0f && y[i] >= 0.0f) ++c;
      return c;
    };
    for (double acc : {1.0, 3.0}) {
      KitLeser l;
      PRUEF(l.starte(sin441.einsatz()));
      PRUEF(l.setze_beschleunigung(acc));
      std::vector<float> y;
      float a, b;
      while (l.schritt(a, b)) y.push_back(a);
      const double u = (-1.0 + std::sqrt(1.0 + 2.0 * acc)) / acc;   // the voice leaves the window at u * W
      PRUEF_NAH(static_cast<double>(y.size()), u * N, 4.0);
      // the local rate factor in two segments of 0.05 W against 1 + acc * t / W
      const size_t W = N;
      for (double t0 : {0.02, 0.2, 0.4}) {
        if (t0 + 0.05 > u) continue;
        const int c = kreuzungen(y, static_cast<size_t>(t0 * W), static_cast<size_t>((t0 + 0.05) * W));
        const double erw = 441.0 / 48000.0 * (0.05 * W) * (1.0 + acc * (t0 + 0.025));
        PRUEF_NAH(c, erw, std::max(1.5, erw * 0.03));
      }
    }
    // the factor at the nominal end: acc 1 doubles the rate at t = W (the closed form puts the position at 1.5 w there)
    // negative: acc -0.5, the rate falls to 0.5 at W and the voice ends after 1.5 W
    {
      KitLeser l;
      PRUEF(l.starte(sin441.einsatz()));
      PRUEF(l.setze_beschleunigung(-0.5));
      int64_t n = 0;
      float a, b;
      while (l.schritt(a, b)) ++n;
      PRUEF_NAH(static_cast<double>(n), 1.5 * N, 4.0);
    }
    // reversed playback glides too
    {
      KitLeser l;
      PRUEF(l.starte(sin441.einsatz(-1.0)));
      PRUEF(l.setze_beschleunigung(1.0));
      int64_t n = 0;
      float a, b;
      while (l.schritt(a, b)) ++n;
      PRUEF_NAH(static_cast<double>(n), (-1.0 + std::sqrt(3.0)) * N, 4.0);
    }
    // out of range or zero: not set
    {
      KitLeser l;
      PRUEF(l.starte(sin441.einsatz()));
      PRUEF(!l.setze_beschleunigung(0.0) && !l.setze_beschleunigung(-1.0) && !l.setze_beschleunigung(8.0));
      PRUEF(l.schnell && !l.beschl_an);
    }
  }

  // 6b. the pitch wheel on an accelerate voice: the voice still ends where its read position leaves the window (not early, and the release ramp is not skipped)
  {
    const int64_t N = 48000;
    Klang dc(N, [](int64_t) { return 1.0f; });
    const double hoch = std::pow(2.0, 2.0 / 12.0);
    for (double acc : {-0.5, 1.0})
      for (double rate : {1.0, -1.0})
        for (int64_t wann : {int64_t{0}, int64_t{20000}})
          for (int64_t gleit : {int64_t{0}, int64_t{480}})
            for (int zurueck = 0; zurueck < 2; ++zurueck) {   // zurueck: the wheel goes up and back to the centre
              int64_t n[2] = {0, 0};
              float letzt = 1.0f;
              for (int orakel = 0; orakel < 2; ++orakel) {   // 1: the end comes from the read position alone
                KitEinsatz e = dc.einsatz(rate);
                e.rel = 480;
                KitLeser l;
                PRUEF(l.starte(e));
                PRUEF(l.setze_beschleunigung(acc));
                float a = 0.0f, b = 0.0f;
                auto rad = [&](double f) {
                  l.setze_bend(f, gleit);
                  if (orakel) l.laenge = INT64_MAX / 4;
                };
                for (int64_t i = 0;; ++i) {
                  if (i == wann) rad(hoch);
                  if (zurueck && i == wann + 1000) rad(1.0);
                  if (!l.schritt(a, b)) break;
                  ++n[orakel];
                  if (!orakel) letzt = a;
                }
              }
              const bool gut = std::llabs(n[0] - n[1]) <= 4 && std::fabs(letzt) < 0.05f;
              if (!gut)
                std::printf("wheel on accelerate %+.1f rate %+.0f at %lld glide %lld back %d: %lld samples, the position allows %lld, last level %.3f\n", acc, rate,
                            static_cast<long long>(wann), static_cast<long long>(gleit), zurueck, static_cast<long long>(n[0]), static_cast<long long>(n[1]), letzt);
              PRUEF(gut);
            }
  }

  // ---------------------------------------------------------------------------------------------------------------------------------------
  // 7. loop of a held sound: [0.25, 0.5) of the whole buffer repeats with its own length while held, then the release
  {
    const int64_t N = 4800;
    Klang rs(N, [](int64_t) { return static_cast<float>(rausch()); });
    KitKlangParam p = param({KP_LOOP, KP_LOOP_BEGIN, KP_LOOP_END});
    p.loop = true; p.loop_begin = 0.25f; p.loop_end = 0.5f;
    KitLeser l;
    PRUEF(l.starte(rs.einsatz(1.0, true)));
    PRUEF(kit_leser_erweitern(l, p, false, 0, false, 0));
    std::vector<float> y;
    float a, b;
    for (int i = 0; i < 6000; ++i) {
      PRUEF(l.schritt(a, b));
      y.push_back(a);
    }
    const int64_t P = 1200;   // the loop length in frames
    for (int64_t t = 0; t < 1200; ++t) PRUEF(y[t] == rs.k.daten[2 * t]);   // the way in is the sound itself
    for (int64_t t = 1200; t < 2400; ++t) PRUEF(y[t] == rs.k.daten[2 * t]);   // up to the loop end
    for (int64_t t = 1200; t + P < 6000; ++t) {
      if (y[t + P] != y[t]) { PRUEF(y[t + P] == y[t]); break; }   // period = the loop window
    }
    // after the note off the voice releases and ends (the release lasts at least 5 ms) and keeps looping meanwhile
    l.loslassen();
    int64_t n = 0;
    while (l.schritt(a, b)) {
      ++n;
      if (n > 5000) break;
    }
    PRUEF(n == KIT_HALT_AUS_MIN);
    // without a hold a loop is refused (it would never end); a loop shorter than 2 frames too
    KitLeser l2;
    PRUEF(l2.starte(rs.einsatz(1.0, false)));
    PRUEF(!kit_leser_erweitern(l2, p, false, 0, false, 0) && !l2.schleife);
    KitLeser l3;
    PRUEF(l3.starte(rs.einsatz(1.0, true)));
    PRUEF(!l3.setze_schleife(0.5, 0.5001) && !l3.schleife);
    // a loop at another rate wraps phase-continuously: the period in output samples is the loop length / rate
    KitLeser l4;
    PRUEF(l4.starte(rs.einsatz(2.0, true)));
    PRUEF(l4.setze_schleife(0.25, 0.5));
    std::vector<float> z;
    for (int i = 0; i < 3000; ++i) {
      PRUEF(l4.schritt(a, b));
      z.push_back(a);
    }
    for (int64_t t = 700; t + 600 < 3000; ++t) PRUEF_NAH(z[t + 600], z[t], 1e-5);   // 1200 frames / 2 = 600 output samples
    // reversed: the loop runs backwards and wraps below its begin
    KitLeser l5;
    PRUEF(l5.starte(rs.einsatz(-1.0, true)));
    PRUEF(l5.setze_schleife(0.25, 0.5));
    std::vector<float> v;
    for (int i = 0; i < 6000; ++i) {
      PRUEF(l5.schritt(a, b));
      v.push_back(a);
    }
    for (int64_t t = 3000; t + P < 6000; ++t) PRUEF_NAH(v[t + P], v[t], 1e-5);
  }

  // ---------------------------------------------------------------------------------------------------------------------------------------
  // 8. the filter envelope: the cutoff follows getParamADSR (exponential), measured on the filter and against the closed form of the reference
  {
    KitKlangParam p = param({KP_CUTOFF, KP_LPENV});
    p.cutoff = 500.0f; p.lpenv = 2.0f;   // defaults [0.005, 0.14, 0, 0.1]
    KitKlangweg w;
    w.starte(p, SR, 48000);   // hold 1 s
    PRUEF(w.f & KitKlangweg::F_ENV);
    for (double ts : {0.0, 0.001, 0.0025, 0.005, 0.02, 0.07, 0.145, 0.3, 0.9}) {
      const int64_t t = static_cast<int64_t>(std::lround(ts * SR));
      const double tt = static_cast<double>(t) / SR;
      double ref;
      if (tt <= 0.005) ref = 500.0 * std::pow(4.0, tt / 0.005);
      else if (tt <= 0.145) ref = 2000.0 * std::pow(500.0 / 2000.0, (tt - 0.005) / 0.14);
      else ref = 500.0;
      PRUEF_NAH(w.cutoff_bei(t), ref, 1e-6 * ref);
    }
    // release after the hold: back to the minimum (here already there: sustain 0 -> the sweep ended at `cutoff`)
    PRUEF_NAH(w.cutoff_bei(48000 + 2400), 500.0, 1e-6);
    // inverted sweep (lpenv < 0): superdough swaps min and max, so with the default ADSR the cutoff starts at 2^|env| f, dips to f at the end of
    // the attack and returns to 2^|env| f over the decay (its sustain value is the new min)
    KitKlangParam n = param({KP_CUTOFF, KP_LPENV});
    n.cutoff = 500.0f; n.lpenv = -2.0f;
    w.starte(n, SR, 48000);
    PRUEF_NAH(w.cutoff_bei(0), 2000.0, 1e-6);
    PRUEF_NAH(w.cutoff_bei(240), 500.0, 1e-6);
    PRUEF_NAH(w.cutoff_bei(6960), 2000.0, 1e-6);
    // explicit ADSR with a sustain and a release: peak 1 octave, sustain 0.5 of the way (linear value), release exponential to the cutoff
    KitKlangParam e = param({KP_CUTOFF, KP_LPENV, KP_LPATTACK, KP_LPDECAY, KP_LPSUSTAIN, KP_LPRELEASE});
    e.cutoff = 400.0f; e.lpenv = 1.0f; e.lpattack = 0.01f; e.lpdecay = 0.1f; e.lpsustain = 0.5f; e.lprelease = 0.2f;
    w.starte(e, SR, 24000);   // hold 0.5 s
    PRUEF_NAH(w.cutoff_bei(480), 800.0, 1e-3);          // the attack end
    PRUEF_NAH(w.cutoff_bei(480 + 4800), 600.0, 1e-3);   // sustain value 400 + 0.5 * (800 - 400)
    PRUEF_NAH(w.cutoff_bei(12000), 600.0, 1e-3);
    PRUEF_NAH(w.cutoff_bei(24000), 600.0, 1e-3);        // the hold end
    PRUEF_NAH(w.cutoff_bei(24000 + 4800), 600.0 * std::pow(400.0 / 600.0, 0.5), 1e-3);
    PRUEF_NAH(w.cutoff_bei(24000 + 9600), 400.0, 1e-3);
    // a hold shorter than the attack: the sweep stops at the linear value of the ramp (getParamADSR), then releases
    w.starte(e, SR, 240);   // hold 5 ms of a 10 ms attack: value at the hold end 400 + 0.5 * 400 = 600
    PRUEF_NAH(w.cutoff_bei(240), 600.0, 1e-3);
    PRUEF_NAH(w.cutoff_bei(120), 400.0 * std::pow(1.5, 0.5), 1e-3);
    // release only (no env value): the defaults [0.001, 0.001, 1, r]: the filter jumps up in 1 ms and holds the top (a quirk kept from superdough)
    KitKlangParam q = param({KP_CUTOFF, KP_LPRELEASE});
    q.cutoff = 500.0f; q.lprelease = 0.1f;
    w.starte(q, SR, -1);
    PRUEF_NAH(w.cutoff_bei(48), 1000.0, 1e-3);   // env default 1 octave
    PRUEF_NAH(w.cutoff_bei(4800), 1000.0, 1e-3);
    // the note off of a live key: the release starts from the level at that moment (no jump)
    w.starte(p, SR, -1);
    for (int i = 0; i < 100; ++i) {
      float l = 0.0f, r = 0.0f;
      w.schritt(l, r);
    }
    const double vor = w.cutoff_bei(100);
    w.loslassen();
    PRUEF_NAH(w.cutoff_bei(100), vor, 1e-9);
    PRUEF(w.cutoff_bei(100 + 480) <= vor && w.cutoff_bei(100 + 48000) == 500.0);

    // measured on the filter: a 1500 Hz tone passes the opened filter and is cut at the base cutoff; no click from the control-rate steps
    KitKlangParam m = param({KP_CUTOFF, KP_LPENV});
    m.cutoff = 500.0f; m.lpenv = 2.0f;
    w.starte(m, SR, -1);
    std::vector<float> y;
    double maxstep = 0.0;
    float vl = 0.0f;
    for (int i = 0; i < 48000; ++i) {
      float l = static_cast<float>(0.5 * std::sin(2.0 * M_PI * 1500.0 * i / SR)), r = l;
      w.schritt(l, r);
      y.push_back(l);
      maxstep = std::max(maxstep, static_cast<double>(std::fabs(l - vl)));
      vl = l;
    }
    auto spitze = [&](size_t a, size_t b) {
      float mx = 0;
      for (size_t i = a; i < b; ++i) mx = std::max(mx, std::fabs(y[i]));
      return static_cast<double>(mx);
    };
    PRUEF(spitze(200, 480) > 3.0 * spitze(40000, 48000));   // open at the peak of the attack, shut after the decay
    PRUEF(spitze(40000, 48000) < 0.1);
    PRUEF(maxstep < 0.5 * 2.0 * M_PI * 1500.0 / SR * 1.6);   // no step beyond what the (resonating) tone itself does
  }

  // ---------------------------------------------------------------------------------------------------------------------------------------
  // 9. neutral: nothing set -> the klangweg does not touch the samples, the leser alone is bit for bit what it was
  {
    const int64_t N = 20000;
    Klang rs(N, [](int64_t) { return static_cast<float>(rausch()); });
    for (int fall = 0; fall < 3; ++fall) {
      KitLeser l1, l2;
      const double rate = fall == 0 ? 1.0 : 1.31;
      PRUEF(l1.starte(rs.einsatz(rate)));
      PRUEF(l2.starte(rs.einsatz(rate)));
      if (fall == 2) {   // attack and release, no new feature
        l1.att = l2.att = 100;
        l1.rel = l2.rel = 200;
        l1.schnell = l2.schnell = false;
      }
      KitKlangParam p;   // gesetzt == 0
      KitKlangweg w;
      w.starte(p, SR, -1);
      PRUEF(w.neutral());
      kit_leser_erweitern(l2, p, false, 0, false, 0);   // nothing set: no change
      PRUEF(l2.schnell == l1.schnell);
      float a1, b1, a2, b2;
      int n = 0;
      for (;;) {
        const bool o1 = l1.schritt(a1, b1), o2 = l2.schritt(a2, b2);
        PRUEF(o1 == o2);
        if (!o1 || !o2) break;
        w.schritt(a2, b2);
        if (std::memcmp(&a1, &a2, 4) != 0 || std::memcmp(&b1, &b2, 4) != 0) {
          PRUEF(false);
          break;
        }
        ++n;
      }
      PRUEF(n > 10000);
    }
  }

  // ---------------------------------------------------------------------------------------------------------------------------------------
  // 10. denormals: 10 s of silence after a resonant hit leave no subnormal number anywhere (with and without the FTZ/DAZ guard)
  {
    for (int mit_schutz = 0; mit_schutz < 2; ++mit_schutz) {
      KitKlangParam p = param({KP_CUTOFF, KP_RESONANCE, KP_HCUTOFF, KP_HRESONANCE, KP_FTYPE, KP_LPENV, KP_LPRELEASE});
      p.cutoff = 300.0f; p.resonance = 40.0f; p.hcutoff = 60.0f; p.hresonance = 30.0f; p.ftype = 2; p.lpenv = 3.0f; p.lprelease = 0.5f;
      KitKlangweg w;
      w.starte(p, SR, 4800);
      long sub = 0, sub_zust = 0;
      {
        cypherdj::dsp::DenormalSchutz* schutz = mit_schutz ? new cypherdj::dsp::DenormalSchutz() : nullptr;
        for (int i = 0; i < 48000 * 10; ++i) {
          float l = i < 64 ? 0.9f : 0.0f, r = l;
          w.schritt(l, r);
          if (std::fpclassify(l) == FP_SUBNORMAL || std::fpclassify(r) == FP_SUBNORMAL) ++sub;
          if ((i & 15) == 0) {
            for (int c = 0; c < 2; ++c)
              for (int ch = 0; ch < 2; ++ch) {
                if (std::fpclassify(w.a.ic1[c][ch]) == FP_SUBNORMAL || std::fpclassify(w.a.ic2[c][ch]) == FP_SUBNORMAL ||
                    std::fpclassify(w.b.ic1[c][ch]) == FP_SUBNORMAL || std::fpclassify(w.b.ic2[c][ch]) == FP_SUBNORMAL)
                  ++sub_zust;
              }
          }
        }
        delete schutz;
      }
      PRUEF(sub == 0);
      PRUEF(sub_zust == 0);
      PRUEF(w.a.ic1[0][0] == 0.0 && w.b.ic2[1][1] == 0.0);   // flushed to exact zero after the ringing died
    }
  }

  // ---------------------------------------------------------------------------------------------------------------------------------------
  // 11. real time: 1000 blocks of 128 samples with a voice that has everything on (decay, accelerate, filters with envelope, drive, pan, loop)
  {
    const int64_t N = 48000;
    Klang rs(N, [](int64_t) { return static_cast<float>(0.5 * rausch()); });
    KitKlangParam p = param({KP_CUTOFF, KP_RESONANCE, KP_HCUTOFF, KP_LPENV, KP_LPATTACK, KP_FTYPE, KP_SHAPE, KP_DISTORT, KP_CRUSH, KP_COARSE,
                             KP_PAN, KP_GAIN, KP_DECAY, KP_SUSTAIN, KP_ACCELERATE, KP_ROOM, KP_DELAY});
    p.cutoff = 900.0f; p.resonance = 12.0f; p.hcutoff = 120.0f; p.lpenv = 2.5f; p.lpattack = 0.01f; p.ftype = 2; p.shape = 0.4f; p.distort = 0.5f;
    p.crush = 10.0f; p.coarse = 2.0f; p.pan = 0.2f; p.gain = 1.5f; p.decay = 0.3f; p.sustain = 0.4f; p.accelerate = 0.5f; p.room = 0.3f; p.delay = 0.2f;
    cypherdj::dsp::DenormalSchutz schutz;
    abfang_an();
    long summe = 0;
    for (int voice = 0; voice < 4; ++voice) {
      KitLeser l;
      l.starte(rs.einsatz(1.0, voice & 1));
      KitKlangweg w;
      w.starte(p, SR, -1);
      kit_leser_erweitern(l, p, true, 0.002, true, 0.05);
      for (int blk = 0; blk < 250; ++blk) {
        for (int i = 0; i < 128; ++i) {
          float a, b;
          if (!l.schritt(a, b)) { a = b = 0.0f; }
          w.schritt(a, b);
          summe += a != a;   // NaN guard
        }
        if (blk == 100) { l.loslassen(); w.loslassen(); }
      }
    }
    const long z = abfang_aus();
    if (ALLOC_ABFANG_VERFUEGBAR) PRUEF(z == 0);
    else std::printf("alloc check skipped (sanitizer)\n");
    PRUEF(summe == 0);
  }

  PRUEF_ENDE();
}
