// 8E-4d (ADR 024 amendment): the reader of one kit voice, shared by the kit sinks (arrangement kit sink and Erzeuger).
// A voice plays the window [a, b) of a sound at a rate (varispeed, Catmull-Rom through warp_lies, the interpolator of deck, launcher and
// warp), with a linear attack, a release at the window end or, for a held sound, after the note off (a held sound also ramps out over
// max(release, 5 ms) at the window end), all counted in output samples since the onset (shapes (k+1)/(n+1) like the click ramps of the Erzeuger).
// Fast path (schnell): rate exactly 1, no attack, no release, no hold. Then the sinks run their old integer loop over d[2 * pos] unchanged,
// bit for bit; schritt() is the general path. Inline, POD, no allocation: it runs in the callback.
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

  // Sets the reader up for an onset; false when the einsatz has no data.
  bool starte(const KitEinsatz& e) noexcept {
    if (!e.klang || e.b <= e.a) return false;
    d = e.klang->daten.data();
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

  // Fast path only: is the window done?
  bool schnell_fertig() const noexcept { return pos >= b; }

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
    float g = 1.0f;
    if (los >= 0 && t >= los) {
      const int64_t k = t - los;
      if (k >= rel_halt) return false;
      g = static_cast<float>(rel_halt - k) / static_cast<float>(rel_halt + 1);
    } else if (!halten && rel > 0 && t >= laenge - rel) {
      g = static_cast<float>(laenge - t) / static_cast<float>(rel + 1);
    }
    if (halten && t >= laenge - rel_halt) {   // review 2026-12-01: a held sound also ends with a ramp at the window end (hold longer than the
      // window, or an off less than the release before the end); the smaller of this ramp and the release after the off applies
      const float ge = static_cast<float>(laenge - t) / static_cast<float>(rel_halt + 1);
      if (ge < g) g = ge;
    }
    if (t < att) g *= static_cast<float>(t + 1) / static_cast<float>(att + 1);
    const double fr = (rate > 0.0 ? static_cast<double>(a) : static_cast<double>(b - 1)) + static_cast<double>(t) * rate;
    float sl, sr;
    if (rate == 1.0) {   // integer frames (an envelope without pitch): exact samples, no interpolation
      const int64_t i = a + t;
      sl = d[2 * i];
      sr = d[2 * i + 1];
    } else {
      warp_lies(d, n, fr, sl, sr);
    }
    l = sl * g;
    r = sr * g;
    ++t;
    return true;
  }
};

}  // namespace cdj
