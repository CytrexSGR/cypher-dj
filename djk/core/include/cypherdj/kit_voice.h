// 8E-4d (ADR 024 amendment): the reader of one kit voice, shared by the kit sinks (arrangement kit sink and Erzeuger).
// A voice plays the window [a, b) of a sound at a rate (varispeed, Catmull-Rom through warp_lies, the interpolator of deck, launcher and
// warp), with a linear attack, a release at the window end or, for a held sound, after the note off (a held sound also ramps out over
// max(release, 5 ms) at the window end), all counted in output samples since the onset (shapes (k+1)/(n+1) like the click ramps of the Erzeuger).
// Fast path (schnell): rate exactly 1, no attack, no release, no hold. Then the sinks run their old integer loop over d[2 * pos] unchanged,
// bit for bit; schritt() is the general path. Inline, POD, no allocation: it runs in the callback.
// Rack W2-A (plan 2026-12-16): three optional extensions, all off by default (a voice that never calls their setters reads bit for bit as
// before): a decay to a sustain level after the attack (setze_huelle; superdough getADSRValues rules live in kit_klangweg.h), the accelerate
// glide (setze_beschleunigung, our own definition, see there) and a loop of the held sound (setze_schleife). The three use the running read
// position `ph` of the pitch wheel path.
#pragma once

#include <cmath>
#include <cstdint>

#include "cypherdj/kit.h"
#include "cypherdj/warp_mapping.h"

namespace cdj {

struct KitLeser {
  const float* d = nullptr;   // the sound data (L R interleaved)
  int64_t n = 0;              // frames of the sound file (warp_lies reads silence outside)
  int64_t a = 0, b = 0;       // window [a, b)
  int64_t pos = 0;            // fast path: the next frame
  bool schnell = true;
  double rate = 1.0;          // signed
  int64_t t = 0;              // output samples since the onset (general path)
  int64_t laenge = 0;         // output samples of the window at this rate
  int att = 0, rel = 0;
  bool halten = false;
  int64_t los = -1;           // output sample of the note off (hold end), -1: still held / not a held sound
  int rel_halt = 0;           // release after the note off: max(rel, KIT_HALT_AUS_MIN)
  // Live pitch wheel (keyboard): a factor on the rate that moves while the voice sounds. Off (bend_an false) until setze_bend() is called with a factor other than 1, so a voice that
  // never saw the wheel reads exactly as before, bit for bit. On, the read position is a running sum (ph, phase-continuous across a change of the factor) instead of the closed form.
  bool bend_an = false;
  double bend = 1.0, bend_ziel = 1.0, bend_d = 0.0;   // the factor in force, the factor it moves to, its step per output sample
  double ph = 0.0;                                      // the read position (a frame of the sound), bend_an only
  // Rack W2-A. Amplitude decay: after the attack the level falls linearly to `sus` over `dec` output samples and stays there until the release.
  int dec = 0;
  float sus = 1.0f;
  // Accelerate: a second rate factor that moves linearly from 1 to bes_ziel over the nominal window duration, then stays.
  bool beschl_an = false;
  double bes = 1.0, bes_ziel = 1.0, bes_d = 0.0;
  // Loop of a held sound: while the position runs past l_b (forward) or below l_a (reversed) it wraps into [l_a, l_b) (frames of the sound).
  bool schleife = false;
  double l_a = 0.0, l_b = 0.0;

  // Sets the reader up for an onset; false when the einsatz has no data.
  bool starte(const KitEinsatz& e) noexcept {
    if (!e.klang || e.b <= e.a) return false;
    d = e.klang->ptr();
    n = e.klang->frames;
    a = e.a;
    b = e.b;
    rate = e.rate;
    att = e.att;
    rel = e.rel;
    halten = e.halten;
    los = -1;
    rel_halt = rel > KIT_HALT_AUS_MIN ? rel : KIT_HALT_AUS_MIN;
    t = 0;
    schnell = rate == 1.0 && att == 0 && rel == 0 && !halten;
    pos = rate < 0.0 ? b - 1 : a;
    const double m = std::fabs(rate), w = static_cast<double>(b - a);
    if (rate > 0.0) {   // the samples k with a + k * rate < b
      laenge = static_cast<int64_t>(std::ceil(w / m));
      while (laenge > 0 && static_cast<double>(a) + static_cast<double>(laenge - 1) * rate >= static_cast<double>(b)) --laenge;
      while (static_cast<double>(a) + static_cast<double>(laenge) * rate < static_cast<double>(b)) ++laenge;
    } else {            // the samples k with (b - 1) + k * rate >= a
      laenge = static_cast<int64_t>(std::floor((w - 1.0) / m)) + 1;
      while (laenge > 0 && static_cast<double>(b - 1) + static_cast<double>(laenge - 1) * rate < static_cast<double>(a)) --laenge;
      while (static_cast<double>(b - 1) + static_cast<double>(laenge) * rate >= static_cast<double>(a)) ++laenge;
    }
    return laenge > 0;
  }

  // The wheel factor f: reached linearly over `gleit` output samples (0: at once). The first call with f != 1 switches the voice to the running position at the position it is at.
  // The length is recomputed for the rest of the window at the new rate, so the end ramps and the end of the voice follow the pitch.
  // Switches the voice to the running read position at the position it is at (a no-op once on).
  void lauf_an() noexcept {
    if (bend_an) return;
    if (schnell) t = pos - a;   // the fast path counts frames in pos only (it has rate 1: the frame is a + t)
    ph = (rate > 0.0 ? static_cast<double>(a) : static_cast<double>(b - 1)) + static_cast<double>(t) * rate;
    bend_an = true;
    schnell = false;
    bend = 1.0;
  }

  void setze_bend(double f, int64_t gleit) noexcept {
    if (!bend_an) {
      if (f == 1.0) return;
      lauf_an();
    }
    bend_ziel = f;
    if (gleit > 0) {
      bend_d = (f - bend) / static_cast<double>(gleit);
    } else {
      bend = f;
      bend_d = 0.0;
    }
    if (schleife) return;   // a looping voice has no window end
    const double m = std::fabs(rate) * f;
    const double rest = rate > 0.0 ? (static_cast<double>(b) - ph) / m : (ph - static_cast<double>(a)) / m + 1.0;
    laenge = t + (rest > 0.0 ? static_cast<int64_t>(std::ceil(rest)) : 0);
    if (!beschl_an || rest <= 0.0) return;
    // With accelerate, `rest` is what the factor bes still has to sum up to, not a number of samples. A gliding bend covers less on the way:
    // add that back, then solve for the samples k (factor still gliding up to kg samples from here, constant afterwards).
    const double g = static_cast<double>(gleit > 0 ? gleit : 0);
    const double x = std::max(rest + (bend_ziel - bend) / f * g * (bes / 2.0 + (bes != bes_ziel ? bes_d * g / 6.0 : 0.0)), 0.0);
    double k = x / bes;
    if (bes != bes_ziel) {
      const double kg = (bes_ziel - bes) / bes_d, bis_dahin = bes * kg + bes_d * kg * kg / 2.0;
      k = x <= bis_dahin ? (std::sqrt(std::max(bes * bes + 2.0 * bes_d * x, 0.0)) - bes) / bes_d : kg + (x - bis_dahin) / bes_ziel;
    }
    laenge = t + static_cast<int64_t>(std::ceil(k)) + 2;   // as in setze_beschleunigung: the position test in schritt() ends the voice exactly
  }

  // Amplitude envelope with decay (call right after starte(), before the first schritt()): attack and release in output samples, the decay
  // to the sustain level `s` over `d` samples. d == 0 or s >= 1: no decay stage (attack and release as before).
  void setze_huelle(int att_, int d, float s, int rel_) noexcept {
    att = att_;
    rel = rel_;
    rel_halt = rel > KIT_HALT_AUS_MIN ? rel : KIT_HALT_AUS_MIN;
    dec = (d > 0 && s < 1.0f) ? d : 0;
    sus = dec > 0 ? s : 1.0f;
    if (att > 0 || rel > 0 || dec > 0) schnell = false;
  }

  // Accelerate (call right after starte()): the rate is rate * (1 + acc * min(t, W) / W), W = the nominal window duration in output samples
  // (the window at the base rate). Our own definition (superdough has none): the factor is 1 at the onset and 1 + acc from W on. The voice ends
  // when the read position leaves the window, which for acc > 0 happens before W. false: nothing set (acc 0 or out of range).
  bool setze_beschleunigung(double acc) noexcept {
    if (!(acc != 0.0) || !(acc > -1.0) || !(acc <= 7.0)) return false;
    lauf_an();
    const double w = static_cast<double>(b - a), m = std::fabs(rate);
    const double nenn = std::max(w / m, 1.0);   // W
    beschl_an = true;
    bes = 1.0;
    bes_ziel = 1.0 + acc;
    bes_d = acc / nenn;
    // output samples until the position leaves the window: the root of u + acc * u^2 / 2 = 1 (u in units of W) while the glide runs,
    // afterwards the rest at the final factor
    const double u = acc > 0.0 ? (-1.0 + std::sqrt(1.0 + 2.0 * acc)) / acc : 1.0 + (-acc / 2.0) / (1.0 + acc);
    laenge = static_cast<int64_t>(std::ceil(u * nenn)) + 2;   // the position test in schritt() ends the voice exactly
    return true;
  }

  // Loop of a held sound (call right after starte()): [begin, end) are fractions of the WHOLE sound buffer, clamped into the window. false:
  // not looping (no hold, or the clamped loop is shorter than 2 frames).
  bool setze_schleife(double begin_frac, double end_frac) noexcept {
    if (!halten) return false;   // without a note off a loop would never end
    const double la = std::clamp(begin_frac * static_cast<double>(n), static_cast<double>(a), static_cast<double>(b));
    const double lb = std::clamp(end_frac * static_cast<double>(n), static_cast<double>(a), static_cast<double>(b));
    if (!(lb - la >= 2.0)) return false;
    lauf_an();
    schleife = true;
    l_a = la;
    l_b = lb;
    laenge = INT64_MAX / 4;
    return true;
  }

  // The note off of a held sound: the release starts at the current output sample.
  void loslassen() noexcept {
    if (halten && los < 0) {
      los = t;
      schnell = false;
    }
  }
  // The hold end known in advance (Erzeuger: llround(sample_at(beat + dauer)) - onset): the release starts at output sample t_los.
  void loslassen_bei(int64_t t_los) noexcept {
    if (halten && los < 0) {
      los = t_los > 0 ? t_los : 0;
      schnell = false;
    }
  }
  bool offen() const noexcept { return halten && los < 0; }

  // General path: the next output sample (no gain applied beyond the envelope); false when the voice has ended (nothing written).
  bool schritt(float& l, float& r) noexcept {
    if (schnell) {   // the same values as the integer loop (the sinks inline that loop themselves on the fast path)
      if (pos >= b) return false;
      l = d[2 * pos];
      r = d[2 * pos + 1];
      ++pos;
      return true;
    }
    if (t >= laenge) return false;
    if (beschl_an && !schleife && (rate > 0.0 ? ph >= static_cast<double>(b) : ph < static_cast<double>(a))) return false;
    float g = 1.0f;
    int64_t tr = -1;   // output sample where the release that applies started (-1: none), the decay stage freezes there
    if (los >= 0 && t >= los) {
      const int64_t k = t - los;
      if (k >= rel_halt) return false;
      g = static_cast<float>(rel_halt - k) / static_cast<float>(rel_halt + 1);
      tr = los;
    } else if (!halten && rel > 0 && t >= laenge - rel) {
      g = static_cast<float>(laenge - t) / static_cast<float>(rel + 1);
      tr = laenge - rel;
    }
    if (halten && t >= laenge - rel_halt) {   // review 2026-12-01: a held sound also ends with a ramp at the window end (hold longer than the
      // window, or an off less than the release before the end); the smaller of this ramp and the release after the off applies
      const float ge = static_cast<float>(laenge - t) / static_cast<float>(rel_halt + 1);
      if (ge < g) {
        g = ge;
        tr = laenge - rel_halt;
      }
    }
    if (dec > 0) {   // attack and decay as one level, frozen at the start of the release (the release then runs from that level)
      const int64_t te = (tr >= 0 && tr < t) ? tr : t;
      if (te < att) {
        g *= static_cast<float>(te + 1) / static_cast<float>(att + 1);
      } else if (te - att < dec) {
        g *= 1.0f + (sus - 1.0f) * (static_cast<float>(te - att) / static_cast<float>(dec));
      } else {
        g *= sus;
      }
    } else if (t < att) {
      g *= static_cast<float>(t + 1) / static_cast<float>(att + 1);
    }
    const double fr = bend_an ? ph : (rate > 0.0 ? static_cast<double>(a) : static_cast<double>(b - 1)) + static_cast<double>(t) * rate;
    float sl, sr;
    if (rate == 1.0 && !bend_an) {   // integer frames (an envelope without pitch): exact samples, no interpolation
      const int64_t i = a + t;
      sl = d[2 * i];
      sr = d[2 * i + 1];
    } else {
      warp_lies(d, n, fr, sl, sr);
    }
    l = sl * g;
    r = sr * g;
    if (bend_an) {
      if (bend != bend_ziel) {
        bend += bend_d;
        if (bend_d == 0.0 || (bend_d > 0.0 ? bend >= bend_ziel : bend <= bend_ziel)) bend = bend_ziel;
      }
      if (beschl_an && bes != bes_ziel) {
        bes += bes_d;
        if (bes_d > 0.0 ? bes >= bes_ziel : bes <= bes_ziel) bes = bes_ziel;
      }
      ph += rate * bend * bes;   // bes is exactly 1 unless accelerate is on: the product is then the old rate * bend
      if (schleife) {
        const double len = l_b - l_a;
        if (rate > 0.0) {
          if (ph >= l_b) ph = l_a + std::fmod(ph - l_a, len);
        } else if (ph < l_a) {
          const double rest = std::fmod(l_a - ph, len);
          ph = rest > 0.0 ? l_b - rest : l_a;
        }
      }
    }
    ++t;
    return true;
  }
};

}  // namespace cdj
