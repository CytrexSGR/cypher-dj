// Strudel machine (drum rack), plan 2026-12-16 W2-A: the per-voice sound path of the stream kit player. Standalone, inline, POD, no allocation, no
// lock, no syscall: it runs in the callback (listed in tests/test_realtime_sources.py). It reads kit_param.h (the parameter struct and every limit)
// and extends nothing else; the voice start of the Erzeuger (W2-C) merges pad defaults and per-hit tail values into one KitKlangParam and hands it
// to KitKlangweg::starte(). KitLeser (kit_voice.h) carries the three parameters that live in the reader: decay and sustain of the amplitude
// envelope, accelerate and loop (kit_leser_erweitern below wires them).
//
// Chain (superdough order, superdough.mjs): gain -> stage A (low pass, or band pass when there is no cutoff) -> stage B (high pass) -> coarse ->
// crush -> shape -> distort -> pan. Every stage is skipped when its parameter is absent (the bit in KitKlangParam::gesetzt is clear), so a voice
// with gesetzt == 0 (neutral()) is not touched at all: the caller keeps the old fast path bit for bit.
//
// Reference (pinned in tests/test_kit_klangweg.cpp, checked against ~/strudel/packages/superdough, package.json 1.3.0, git 8f81463, helpers.mjs,
// worklets.mjs, superdough.mjs, sampler.mjs):
//  - filters: Web Audio BiquadFilter semantics (the RBJ biquads superdough builds). Low and high pass take Q in dB (linear Q' = 10^(dB/20), the
//    gain at the cutoff is Q'); band pass takes a linear Q with 0 dB peak. Here a TPT state variable filter (Zavalishin): g = tan(pi fc / fs) is
//    the same prewarp as the RBJ cookbook, so the magnitude response is the biquad's (the test compares them). 24 dB (`ftype` 2) is two of the
//    same filter in series with the same Q, as superdough does; `ftype` 1 (ladder) is approximated by that cascade (angenaehert() says so).
//  - filter envelope (createFilter + getParamADSR, exponential): the envelope is on when any of lpenv, lpattack, lpdecay, lpsustain, lprelease is
//    set; the cutoff then moves from `cutoff` up to cutoff * 2^lpenv (negative lpenv: the other way round) in the attack, to
//    cutoff + lpsustain * (peak - cutoff) in the decay, holds, and returns to `cutoff` in the release; exponential ramps between the points. When
//    none of the four times is set the defaults are [0.005, 0.14, 0, 0.1]. Times follow getADSRValues (attack and decay at least 0.001 s, release at
//    least 0.01 s, lpsustain absent: 1 when decay is absent, else 0.001).
//  - amplitude envelope: getADSRValues too (kit_huelle below), linear ramps.
//  - pan: StereoPannerNode with 2 * pan - 1 (Web Audio spec, stereo input), exact at the onset sample.
//  - shape: (1 + s) x / (1 + s |x|) with s = 2 shape / (1 - shape) (the shape worklet, shapevol 1); distort: the same curve with k = expm1(distort)
//    (distort worklet, distorttype 0 = scurve, distortvol 1); crush: round(x * 2^(bits-1)) / 2^(bits-1) (round half up, like Math.round); coarse:
//    sample and hold, a new sample when (n mod coarse) < 1, n counted from the voice onset (the worklet counts in its 128-sample quantum, so only
//    a coarse that divides 128 is phase-identical to it).
//  - gain multiplies at the input of the chain (superdough has its gain node first), so it drives the nonlinear stages; velocity (the `vel` of
//    starte) multiplies the same way (superdough: gain *= velocity).
//  Deviations (the plan's table names them): `bandf` together with `cutoff` is ignored (stage A is one filter); the filter envelope acts on the
//  low pass only (hpenv and bpenv stay deaf); coarse and crush apply to both channels with one shared phase.
//
// Control rate: the filter envelope moves the stage A coefficients every KW_TAKT = 16 samples; between two points they change linearly per
// sample. Onset, pan, gain and sends are exact at the onset sample. tan() is called at control rate only. Filter states are flushed to zero
// below 1e-15 at every control point (independent of FTZ/DAZ; the caller still runs the voice loop under cypherdj::dsp::DenormalSchutz).
#pragma once

#include <algorithm>
#include <cmath>
#include <cstdint>

#include "cypherdj/kit_param.h"
#include "cypherdj/kit_voice.h"

namespace cdj {

constexpr int KW_TAKT = 16;            // samples between two coefficient updates (power of two)
constexpr double KW_PI = 3.14159265358979323846;
constexpr double KW_FLUSH = 1e-15;     // filter states below this magnitude become exactly 0

// ---------------------------------------------------------------------------------------------------------------------------------------------
// Amplitude envelope rules (superdough getADSRValues with linear curve, as the sampler uses it). Attack and decay are at least 0.001 s, the
// release at least 0.01 s. Sustain: given -> itself (at most 1); not given -> 1 when the decay is not given, 0.001 when it is (an attack alone
// keeps 1, a decay alone gives a decay-only envelope). Nothing given: not active, the sound's own attack and release stay.
struct KitHuelle {
  bool aktiv = false;
  int att = 0, dec = 0, rel = 0;   // output samples
  float sus = 1.0f;
};

inline KitHuelle kit_huelle(bool a_set, double a_s, bool d_set, double d_s, bool s_set, double s_v, bool r_set, double r_s, double sr = 48000.0) noexcept {
  KitHuelle h;
  if (!a_set && !d_set && !s_set && !r_set) return h;
  h.aktiv = true;
  const double sus = s_set ? s_v : ((a_set && !d_set) || (!a_set && !d_set)) ? 1.0 : 0.001;
  const double a = std::max(a_set ? a_s : 0.0, 0.001), d = std::max(d_set ? d_s : 0.0, 0.001), r = std::max(r_set ? r_s : 0.0, 0.01);
  h.att = static_cast<int>(std::lround(a * sr));
  h.dec = static_cast<int>(std::lround(d * sr));
  h.rel = static_cast<int>(std::lround(r * sr));
  h.sus = static_cast<float>(std::min(sus, 1.0));
  return h;
}

// Wires the parameters that live in the reader into a KitLeser right after starte() (before the first schritt()): the amplitude envelope with
// decay and sustain, accelerate, loop. `a_set`/`r_set` say that attack/release came from the hit or the pad (the leser already holds their
// values in att/rel as samples: att_s/rel_s are the same values in seconds for the superdough rules). Returns false when the loop was asked
// for but refused (no hold, window shorter than 2 frames): the voice then plays without it.
inline bool kit_leser_erweitern(KitLeser& l, const KitKlangParam& p, bool a_set, double att_s, bool r_set, double rel_s, double sr = 48000.0) noexcept {
  bool ok = true;
  const bool d_set = (p.gesetzt >> KP_DECAY) & 1u, s_set = (p.gesetzt >> KP_SUSTAIN) & 1u;
  const KitHuelle h = kit_huelle(a_set, att_s, d_set, p.decay, s_set, p.sustain, r_set, rel_s, sr);
  if (h.aktiv) l.setze_huelle(h.att, h.dec, h.sus, h.rel);
  if ((p.gesetzt >> KP_ACCELERATE) & 1u) l.setze_beschleunigung(p.accelerate);
  if ((p.gesetzt >> KP_LOOP) & 1u && p.loop) {
    const double b = ((p.gesetzt >> KP_LOOP_BEGIN) & 1u) ? p.loop_begin : KIT_PARAM_FELDER[KP_LOOP_BEGIN].vorgabe;
    const double e = ((p.gesetzt >> KP_LOOP_END) & 1u) ? p.loop_end : KIT_PARAM_FELDER[KP_LOOP_END].vorgabe;
    ok = l.setze_schleife(b, e);
  }
  return ok;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// One filter stage: a TPT state variable filter per channel, optionally two in series (24 dB). The coefficients a1..a3 are shared by both
// channels and both cascade members; d1..d3 are the per-sample steps while the coefficients move to a target (control rate).
enum KwArt : int { KW_LP = 0, KW_BP = 1, KW_HP = 2 };

struct KwStufe {
  int art = KW_LP;
  int n = 1;               // 1: 12 dB, 2: two in series
  double k = 1.0;          // 1 / Q (linear)
  double a1 = 0.0, a2 = 0.0, a3 = 0.0;
  double d1 = 0.0, d2 = 0.0, d3 = 0.0;
  bool bewegt = false;     // the coefficients step every sample
  double ic1[2][2] = {{0.0, 0.0}, {0.0, 0.0}};   // [cascade member][channel]
  double ic2[2][2] = {{0.0, 0.0}, {0.0, 0.0}};

  static void koeff(double fc, double sr, double k, double& c1, double& c2, double& c3) noexcept {
    const double f = std::clamp(fc, 10.0, 0.45 * sr);
    const double g = std::tan(KW_PI * f / sr);
    c1 = 1.0 / (1.0 + g * (g + k));
    c2 = g * c1;
    c3 = g * c2;
  }
  // q: the LINEAR Q (a low or high pass of the kit takes dB: the caller converts)
  void setze(int art_, int n_, double fc, double q, double sr) noexcept {
    art = art_;
    n = n_ > 1 ? 2 : 1;
    k = 1.0 / std::max(q, 1e-3);
    koeff(fc, sr, k, a1, a2, a3);
    d1 = d2 = d3 = 0.0;
    bewegt = false;
  }
  // The coefficients move linearly to those of fc over `takt` samples.
  void ziel(double fc, double sr, int takt) noexcept {
    double t1, t2, t3;
    koeff(fc, sr, k, t1, t2, t3);
    const double s = 1.0 / static_cast<double>(takt);
    d1 = (t1 - a1) * s;
    d2 = (t2 - a2) * s;
    d3 = (t3 - a3) * s;
    bewegt = true;
  }
  void flush() noexcept {
    for (int c = 0; c < 2; ++c)
      for (int ch = 0; ch < 2; ++ch) {
        if (ic1[c][ch] < KW_FLUSH && ic1[c][ch] > -KW_FLUSH) ic1[c][ch] = 0.0;
        if (ic2[c][ch] < KW_FLUSH && ic2[c][ch] > -KW_FLUSH) ic2[c][ch] = 0.0;
      }
  }
  inline double eins(int c, int ch, double v0) noexcept {
    const double v3 = v0 - ic2[c][ch];
    const double v1 = a1 * ic1[c][ch] + a2 * v3;
    const double v2 = ic2[c][ch] + a2 * ic1[c][ch] + a3 * v3;
    ic1[c][ch] = 2.0 * v1 - ic1[c][ch];
    ic2[c][ch] = 2.0 * v2 - ic2[c][ch];
    return art == KW_LP ? v2 : art == KW_BP ? k * v1 : v0 - k * v1 - v2;
  }
  inline void schritt(double& x0, double& x1) noexcept {
    x0 = eins(0, 0, x0);
    x1 = eins(0, 1, x1);
    if (n > 1) {
      x0 = eins(1, 0, x0);
      x1 = eins(1, 1, x1);
    }
    if (bewegt) {
      a1 += d1;
      a2 += d2;
      a3 += d3;
    }
  }
};

// ---------------------------------------------------------------------------------------------------------------------------------------------
// The filter envelope of stage A (superdough createFilter + getParamADSR, exponential curve), a closed form of the time since the onset: up to three
// breakpoints (seconds, Hz) joined by exponential ramps, then the release. All times in seconds.
struct KwFHuelle {
  bool an = false;
  double fmin = 0.0, fmax = 0.0;      // the two ends of the sweep in Hz (fmin first: where it starts and returns to)
  double a = 0.005, d = 0.14, s = 0.0, r = 0.1;   // after getADSRValues
  double sv = 0.0;                    // fmin + s * (fmax - fmin)
  int np = 0;
  double pt[4] = {}, pv[4] = {};      // breakpoints
  bool halte_bekannt = false;
  double halte = 0.0;                 // seconds, the release starts here (halte_bekannt)
  double v_halte = 0.0;               // the level there

  // f: the cutoff in Hz; env_set/env: lpenv (octaves); a_set.. : lpattack lpdecay lpsustain lprelease given
  void setze(double f, bool env_set, double env, bool a_set, double a_s, bool d_set, double d_s, bool s_set, double s_v, bool r_set,
             double r_s) noexcept {
    an = env_set || a_set || d_set || s_set || r_set;
    if (!an) return;
    if (!a_set && !d_set && !s_set && !r_set) {
      a = 0.005; d = 0.14; s = 0.0; r = 0.1;   // the defaults of createFilter
    } else {
      a = std::max(a_set ? a_s : 0.0, 0.001);
      d = std::max(d_set ? d_s : 0.0, 0.001);
      r = std::max(r_set ? r_s : 0.0, 0.01);
      s = std::min(s_set ? s_v : ((a_set && !d_set) || (!a_set && !d_set)) ? 1.0 : 0.001, 1.0);
    }
    const double e = env_set ? env : 1.0, ea = std::fabs(e);
    double lo = std::clamp(f, 0.0, 20000.0), hi = std::clamp(std::exp2(ea) * f, 0.0, 20000.0);
    if (e < 0.0) std::swap(lo, hi);
    fmin = lo;
    fmax = hi;
    sv = lo + s * (hi - lo);
    halte_bekannt = false;
    bauen(1e30);   // until the release is known: the whole attack and decay
  }
  // The breakpoints for a hold of `dur` seconds (getParamADSR: attack longer than the hold, decay cut by the hold, or the full envelope).
  void bauen(double dur) noexcept {
    pt[0] = 0.0; pv[0] = fmin;
    if (a > dur) {
      np = 2;
      pt[1] = dur; pv[1] = dur * (fmax - fmin) / a + fmin;
    } else if (a + d > dur) {
      np = 3;
      pt[1] = a; pv[1] = fmax;
      pt[2] = dur; pv[2] = (dur - a) * (sv - fmax) / d + fmax;
    } else {
      np = 3;
      pt[1] = a; pv[1] = fmax;
      pt[2] = a + d; pv[2] = sv;
    }
  }
  static double ramp(double v0, double v1, double x) noexcept {   // exponentialRampToValueAtTime, x in [0, 1]
    if (!(v0 > 0.0) || !(v1 > 0.0)) return v0 + (v1 - v0) * x;
    return v0 * std::pow(v1 / v0, x);
  }
  // The level before the release at time ts.
  double vor(double ts) const noexcept {
    if (ts <= 0.0) return pv[0];
    for (int i = 1; i < np; ++i) {
      if (ts < pt[i]) return ramp(pv[i - 1], pv[i], (ts - pt[i - 1]) / (pt[i] - pt[i - 1]));
    }
    return pv[np - 1];   // the last breakpoint holds (sustain) until the release
  }
  // Release known in advance (superdough: the hap end): the envelope is rebuilt with the hold duration.
  void halte_ab(double dur) noexcept {
    if (!an) return;
    halte = std::max(dur, 0.0);
    bauen(halte);
    v_halte = pv[np - 1];   // the last breakpoint is the level at the hold end in all three cases (sustain value in the full envelope)
    halte_bekannt = true;
  }
  // Note off now (live key up): the release runs from the level the envelope has at this moment, no jump.
  void halte_jetzt(double ts) noexcept {
    if (!an || halte_bekannt) return;
    halte = ts;
    v_halte = vor(ts);
    halte_bekannt = true;
  }
  double wert(double ts) const noexcept {
    if (!an) return 0.0;
    if (!halte_bekannt || ts < halte) return vor(ts);
    const double x = (ts - halte) / r;
    return x >= 1.0 ? fmin : ramp(v_halte, fmin, x);
  }
};

// ---------------------------------------------------------------------------------------------------------------------------------------------
struct KitKlangweg {
  enum : uint32_t {
    F_A = 1u << 0, F_B = 1u << 1, F_ENV = 1u << 2, F_COARSE = 1u << 3, F_CRUSH = 1u << 4, F_SHAPE = 1u << 5, F_DIST = 1u << 6, F_PAN = 1u << 7,
    F_GAIN = 1u << 8
  };
  uint32_t f = 0;          // the stages that run; 0: neutral, schritt() does nothing
  double sr = 48000.0;
  int64_t n = 0;           // output samples since the onset
  double ein = 1.0;        // input gain (gain x velocity)
  KwStufe a, b;            // stage A (LP or BP), stage B (HP)
  KwFHuelle fh;            // filter envelope of stage A
  bool ladder = false;     // ftype 1: approximated by the 24 dB cascade
  double coarse_n = 1.0, coarse_ph = 0.0;
  double hold_l = 0.0, hold_r = 0.0;
  double qx = 1.0;         // crush: 2^(bits - 1)
  double k_shape = 0.0, k_dist = 0.0;
  double pan_l = 1.0, pan_r = 0.0;   // the pan gains of the StereoPanner rule
  bool pan_links = false;            // pan <= 0: the right channel folds into the left
  float send_room = 0.0f, send_delay = 0.0f;   // pad/hit sends (W2-G puts them on fx/3 and fx/4); a gain, 0 when not set

  bool neutral() const noexcept { return f == 0; }
  bool angenaehert() const noexcept { return ladder; }

  // p: the merged pad defaults and per-hit values (only bits in p.gesetzt count; a clear bit means neutral). halte: output samples until the
  // note off (the filter envelope releases there); < 0: until loslassen(). vel: velocity 0..1 (1: the caller applies velocity itself).
  void starte(const KitKlangParam& p, double sr_, int64_t halte, float vel = 1.0f) noexcept {
    *this = KitKlangweg();
    sr = sr_;
    auto da = [&](int i) { return ((p.gesetzt >> i) & 1u) != 0; };
    auto wert = [&](int i, double v) { return da(i) ? v : KIT_PARAM_FELDER[i].vorgabe; };
    // input gain
    double g = 1.0;
    if (da(KP_GAIN)) g = p.gain;
    g *= vel;
    ein = g;
    if (g != 1.0) f |= F_GAIN;
    // stage A: low pass when a cutoff is given, else band pass when bandf is given
    const int typ = p.ftype <= 2 ? p.ftype : 0;
    ladder = da(KP_FTYPE) && typ == 1;
    const int casc = da(KP_FTYPE) && typ >= 1 ? 2 : 1;
    if (da(KP_CUTOFF)) {
      const double q = std::pow(10.0, wert(KP_RESONANCE, p.resonance) / 20.0);
      a.setze(KW_LP, casc, p.cutoff, q, sr);
      f |= F_A;
      if (da(KP_LPENV) || da(KP_LPATTACK) || da(KP_LPDECAY) || da(KP_LPSUSTAIN) || da(KP_LPRELEASE)) {
        fh.setze(p.cutoff, da(KP_LPENV), p.lpenv, da(KP_LPATTACK), p.lpattack, da(KP_LPDECAY), p.lpdecay, da(KP_LPSUSTAIN), p.lpsustain,
                 da(KP_LPRELEASE), p.lprelease);
        if (halte >= 0) fh.halte_ab(static_cast<double>(halte) / sr);
        a.setze(KW_LP, casc, fh.wert(0.0), q, sr);   // the envelope starts at its own value (the minimum), not at `cutoff` for an inverted sweep
        f |= F_ENV;
      }
    } else if (da(KP_BANDF)) {
      a.setze(KW_BP, casc, p.bandf, wert(KP_BANDQ, p.bandq), sr);
      f |= F_A;
    }
    if (da(KP_HCUTOFF)) {
      b.setze(KW_HP, casc, p.hcutoff, std::pow(10.0, wert(KP_HRESONANCE, p.hresonance) / 20.0), sr);
      f |= F_B;
    }
    if (da(KP_COARSE)) {
      coarse_n = std::max(1.0, static_cast<double>(p.coarse));
      f |= F_COARSE;
    }
    if (da(KP_CRUSH)) {
      qx = std::exp2(std::max(1.0, static_cast<double>(p.crush)) - 1.0);
      f |= F_CRUSH;
    }
    if (da(KP_SHAPE)) {
      const double s = p.shape < 1.0f ? p.shape : 1.0 - 4e-10;
      k_shape = 2.0 * s / (1.0 - s);
      f |= F_SHAPE;
    }
    if (da(KP_DISTORT)) {
      k_dist = std::expm1(static_cast<double>(p.distort));
      f |= F_DIST;
    }
    if (da(KP_PAN)) {
      const double x = std::clamp(2.0 * static_cast<double>(p.pan) - 1.0, -1.0, 1.0);
      if (x != 0.0) {
        const double xx = x <= 0.0 ? x + 1.0 : x;
        pan_l = std::cos(xx * KW_PI / 2.0);
        pan_r = std::sin(xx * KW_PI / 2.0);
        pan_links = x <= 0.0;
        f |= F_PAN;
      }
    }
    send_room = da(KP_ROOM) ? p.room : 0.0f;
    send_delay = da(KP_DELAY) ? p.delay : 0.0f;
  }

  // The note off at output sample t (known in advance, like KitLeser::loslassen_bei) or now (loslassen). Only the filter envelope cares.
  void loslassen_bei(int64_t t) noexcept {
    if (f & F_ENV) fh.halte_ab(static_cast<double>(t > 0 ? t : 0) / sr);
  }
  void loslassen() noexcept {
    if (f & F_ENV) fh.halte_jetzt(static_cast<double>(n) / sr);
  }
  // The cutoff of stage A (Hz) the envelope asks for at output sample t (test and display).
  double cutoff_bei(int64_t t) const noexcept { return fh.wert(static_cast<double>(t) / sr); }

  // One control point: move the stage A coefficients to the envelope value one control interval ahead, flush the filter states.
  void takt() noexcept {
    if (f & F_ENV) a.ziel(fh.wert(static_cast<double>(n + KW_TAKT) / sr), sr, KW_TAKT);
    if (f & F_A) a.flush();
    if (f & F_B) b.flush();
  }

  // One sample, in place. Neutral: untouched.
  inline void schritt(float& l, float& r) noexcept {
    if (f == 0) return;
    if ((n & (KW_TAKT - 1)) == 0) takt();
    double x0 = l, x1 = r;
    if (f & F_GAIN) {
      x0 *= ein;
      x1 *= ein;
    }
    if (f & F_A) a.schritt(x0, x1);
    if (f & F_B) b.schritt(x0, x1);
    if (f & F_COARSE) {
      if (coarse_ph < 1.0) {
        hold_l = x0;
        hold_r = x1;
      } else {
        x0 = hold_l;
        x1 = hold_r;
      }
      coarse_ph += 1.0;
      if (coarse_ph >= coarse_n) coarse_ph -= coarse_n;
    }
    if (f & F_CRUSH) {
      x0 = std::floor(x0 * qx + 0.5) / qx;
      x1 = std::floor(x1 * qx + 0.5) / qx;
    }
    if (f & F_SHAPE) {
      x0 = (1.0 + k_shape) * x0 / (1.0 + k_shape * std::fabs(x0));
      x1 = (1.0 + k_shape) * x1 / (1.0 + k_shape * std::fabs(x1));
    }
    if (f & F_DIST) {
      x0 = (1.0 + k_dist) * x0 / (1.0 + k_dist * std::fabs(x0));
      x1 = (1.0 + k_dist) * x1 / (1.0 + k_dist * std::fabs(x1));
    }
    if (f & F_PAN) {
      if (pan_links) {
        const double o0 = x0 + x1 * pan_l, o1 = x1 * pan_r;
        x0 = o0;
        x1 = o1;
      } else {
        const double o0 = x0 * pan_l, o1 = x1 + x0 * pan_r;
        x0 = o0;
        x1 = o1;
      }
    }
    l = static_cast<float>(x0);
    r = static_cast<float>(x1);
    ++n;
  }
};

}  // namespace cdj
