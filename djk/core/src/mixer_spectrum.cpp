// Mixer (mixer.h): spectrum taps (moved verbatim from mixer.cpp).
#include "mixer_intern.h"
#include "cypherdj/cypher_bk_ffi.h"
#include <cypherdj/dsp/denormal.h>

#include <algorithm>
#include <cmath>
#include <cstring>

namespace cdj {

// ---- 1.15 A7b: spectrum path (D11, D12). The one place of this code; the call sites are one line each (verarbeite: block start, after
// kanal(k, n), after the F01 check).
// Bands: 3 per octave, centres 1000 Hz x 2^(i/3) for i = -16 .. 12, i.e. 24.8 Hz .. 16 kHz, 29 bands (asserted in test_mixer_spektrum).
cypherdj::dsp::SpektrumEinstellung Mixer::SpektrumVorgabe() {
  cypherdj::dsp::SpektrumEinstellung e;
  e.baender_pro_oktave = 3;
  e.f_min_hz = 24.0f;      // the lowest centre at or above this is 24.80 Hz (i = -16); i = -17 is 19.7 Hz
  e.f_max_hz = 16000.0f;   // 1000 x 2^4 exactly (i = 12)
  return e;
}

// Audio thread, first thing in a block: the selector is read like every other slot (the value at the end of the block when a course is
// set, D9). A change stores the new source and the write position of the analyser (everything written before it belongs to the old source),
// as a seqlock (D12): the generation goes odd BEFORE the stores and even AFTER them. The stores are release stores, so the odd value is
// visible to anyone who sees a new value; the network thread takes an even generation (acquire), loads source and cut (acquire), takes
// the generation again and uses the pair only if it is unchanged.
void Mixer::spek_blockanfang(int n) noexcept {
  const float w = wz_spektrum_kanal_.vl ? wz_spektrum_kanal_.vl[n - 1] : wz_spektrum_kanal_.w;
  int sel = ganz(w);
  if (sel < 0 || sel > SPEK_MASTER) sel = 0;
  if (sel == spek_ist_) return;
  spek_ist_ = sel;
#ifndef CYPHERDJ_MUTATION_SPEK_OHNE_UNGERADE   // error case: no odd phase (one bump after the stores): a reader between the stores sees the old generation
  spek_gen_.fetch_add(1, std::memory_order_relaxed);   // odd: a change is being written; ordered before the stores by their release
#endif
  if (spek_fenster_haken_) spek_fenster_haken_(spek_fenster_ctx_, 0);
  spek_quelle_.store(sel, std::memory_order_release);
  if (spek_fenster_haken_) spek_fenster_haken_(spek_fenster_ctx_, 1);
#ifdef CYPHERDJ_MUTATION_SPEK_SCHNITT_NULL   // error case: the cut is 0, nothing of the old source is dropped
  spek_schnitt_.store(0, std::memory_order_release);
#else
  spek_schnitt_.store(spek_->schreib_position(), std::memory_order_release);
#endif
  if (spek_fenster_haken_) spek_fenster_haken_(spek_fenster_ctx_, 2);
#ifndef CYPHERDJ_MUTATION_SPEK_GEN_STUMM   // error case: the generation is not bumped, the network thread never sees a change
#ifdef CYPHERDJ_MUTATION_SPEK_OHNE_UNGERADE
  spek_gen_.fetch_add(2, std::memory_order_release);   // the old code: one step per change, the same count as odd + even
#else
  spek_gen_.fetch_add(1, std::memory_order_release);   // even again: source and cut belong together
#endif
#endif
}

void Mixer::spek_abgriff(int k, int n) noexcept {
#ifdef CYPHERDJ_MUTATION_SPEK_IMMER_SCHREIBEN   // error case: the tap writes also while the selector is 0
  if (spek_ist_ == 0 && k != 0) return;
#elif defined(CYPHERDJ_MUTATION_SPEK_TAP_VERSCHOBEN)   // error case: the neighbour channel is tapped
  if (spek_ist_ != k) return;
#else
  if (spek_ist_ != k + 1) return;
#endif
  spek_->schreibe(kz_[k]->abgriff(0), kz_[k]->abgriff(1), n);
}

void Mixer::spek_master(int n) noexcept {
#ifdef CYPHERDJ_MUTATION_SPEK_MASTER_VERSETZT   // error case: the master tap answers to the selector one below (the last strip's number)
  if (spek_ist_ != SPEK_MASTER - 1) return;
#else
  if (spek_ist_ != SPEK_MASTER) return;
#endif
  spek_->schreibe(sum_l_, sum_r_, n);
}

}  // namespace cdj
