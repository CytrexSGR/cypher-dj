// Strudel machine (drum rack), plan 2026-12-16 W2-C: the logic that belongs to the table in kit_param.h (which stays POD and constants only).
// Used by the tail parser (net_erz.cpp, net thread) and by the voice start (generator_kit.cpp, callback), so the wire clamp and the merge rule exist once.
//   kit_param_setze  writes one tail value into a KitKlangParam: clamped to the row of KIT_PARAM_FELDER, the bit in `gesetzt` set
//   kit_param_mische the merge of the pad defaults and the per-hit values: a per-hit value overrides, except gain (multiplies) and nudge (adds)
// Inline, allocation free, no lock: it runs in the callback.
#pragma once

#include <algorithm>
#include <cmath>
#include <cstdint>

#include "cypherdj/kit_param.h"

namespace cdj {

// The value of parameter i (the member the row names), as a float.
inline float kit_param_hole(const KitKlangParam& p, int i) noexcept {
  switch (i) {
    case KP_PAN: return p.pan;
    case KP_CUTOFF: return p.cutoff;
    case KP_RESONANCE: return p.resonance;
    case KP_HCUTOFF: return p.hcutoff;
    case KP_HRESONANCE: return p.hresonance;
    case KP_BANDF: return p.bandf;
    case KP_BANDQ: return p.bandq;
    case KP_LPENV: return p.lpenv;
    case KP_LPATTACK: return p.lpattack;
    case KP_LPDECAY: return p.lpdecay;
    case KP_LPSUSTAIN: return p.lpsustain;
    case KP_LPRELEASE: return p.lprelease;
    case KP_FTYPE: return static_cast<float>(p.ftype);
    case KP_SHAPE: return p.shape;
    case KP_DISTORT: return p.distort;
    case KP_CRUSH: return p.crush;
    case KP_COARSE: return p.coarse;
    case KP_DECAY: return p.decay;
    case KP_SUSTAIN: return p.sustain;
    case KP_ROOM: return p.room;
    case KP_DELAY: return p.delay;
    case KP_GAIN: return p.gain;
    case KP_ACCELERATE: return p.accelerate;
    case KP_LOOP: return p.loop ? 1.0f : 0.0f;
    case KP_LOOP_BEGIN: return p.loop_begin;
    case KP_LOOP_END: return p.loop_end;
    case KP_NUDGE: return p.nudge;
    default: return 0.0f;
  }
}

// Writes the member of parameter i without touching `gesetzt`.
inline void kit_param_schreibe(KitKlangParam& p, int i, float w) noexcept {
  switch (i) {
    case KP_PAN: p.pan = w; break;
    case KP_CUTOFF: p.cutoff = w; break;
    case KP_RESONANCE: p.resonance = w; break;
    case KP_HCUTOFF: p.hcutoff = w; break;
    case KP_HRESONANCE: p.hresonance = w; break;
    case KP_BANDF: p.bandf = w; break;
    case KP_BANDQ: p.bandq = w; break;
    case KP_LPENV: p.lpenv = w; break;
    case KP_LPATTACK: p.lpattack = w; break;
    case KP_LPDECAY: p.lpdecay = w; break;
    case KP_LPSUSTAIN: p.lpsustain = w; break;
    case KP_LPRELEASE: p.lprelease = w; break;
    case KP_FTYPE: p.ftype = static_cast<uint8_t>(w); break;
    case KP_SHAPE: p.shape = w; break;
    case KP_DISTORT: p.distort = w; break;
    case KP_CRUSH: p.crush = w; break;
    case KP_COARSE: p.coarse = w; break;
    case KP_DECAY: p.decay = w; break;
    case KP_SUSTAIN: p.sustain = w; break;
    case KP_ROOM: p.room = w; break;
    case KP_DELAY: p.delay = w; break;
    case KP_GAIN: p.gain = w; break;
    case KP_ACCELERATE: p.accelerate = w; break;
    case KP_LOOP: p.loop = w != 0.0f; break;
    case KP_LOOP_BEGIN: p.loop_begin = w; break;
    case KP_LOOP_END: p.loop_end = w; break;
    case KP_NUDGE: p.nudge = w; break;
    default: break;
  }
}

// A tail value on the wire to the value of parameter i: clamped to [min, max] of its row (+-Inf lands on the limit), a switch becomes 0 or 1, the
// filter type the nearest of 0..2. NaN is the caller's format error and is never passed in (it would come back as the lower limit).
inline float kit_param_klemme(int i, float w) noexcept {
  if (i < 0 || i >= KP_ANZAHL) return 0.0f;
  const KitParamFeld& f = KIT_PARAM_FELDER[i];
  if (std::isnan(w)) return static_cast<float>(f.min);
  if (f.art == KP_SCHALTER) return w != 0.0f ? 1.0f : 0.0f;
  const float c = std::clamp(w, static_cast<float>(f.min), static_cast<float>(f.max));
  return f.art == KP_WAHL ? std::floor(c + 0.5f) : c;
}

// One tail pair into p: clamp, write, set the bit.
inline void kit_param_setze(KitKlangParam& p, int i, float w) noexcept {
  if (i < 0 || i >= KP_ANZAHL) return;
  kit_param_schreibe(p, i, kit_param_klemme(i, w));
  p.gesetzt |= 1u << i;
}

// The pad defaults and the values one hit carried, as one parameter set. Only bits in the result's `gesetzt` count: a clear bit means neutral.
inline KitKlangParam kit_param_mische(const KitKlangParam& pad, const KitKlangParam& treffer) noexcept {
  KitKlangParam out = pad;
  for (int i = 0; i < KP_ANZAHL; ++i) {
    const uint32_t bit = 1u << i;
    if (!(treffer.gesetzt & bit)) continue;
    const KitParamFeld& f = KIT_PARAM_FELDER[i];
    float w = kit_param_hole(treffer, i);
    if ((pad.gesetzt & bit) && f.kombi == KP_MULTIPLIZIERT) w *= kit_param_hole(pad, i);
    else if ((pad.gesetzt & bit) && f.kombi == KP_ADDIERT) w = std::clamp(w + kit_param_hole(pad, i), static_cast<float>(f.min), static_cast<float>(f.max));
    kit_param_schreibe(out, i, w);
    out.gesetzt |= bit;
  }
  return out;
}

}  // namespace cdj
