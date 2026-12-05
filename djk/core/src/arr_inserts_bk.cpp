// The Baukasten effect stage of the arrangement inserts (moved out of arr_inserts.cpp to keep that file under its size limit): the ownership of an instance, the sleep of a quiet stage
// and rechne_bk(), which runs one block of a bk slot. Runs in the audio callback: no lock, no allocation.
#include "cypherdj/arr_inserts.h"

#include "cypherdj/arr_arbeit.h"
#include "cypherdj/cypher_bk_ffi.h"

#include <cypherdj/dsp/denormal.h>

#include <algorithm>
#include <cmath>
#include <cstring>

namespace cdj {

// arr-bk slice 3: the slot has no owner any more (tail ended, stage removed, rest): the instance is not ours any more, so it is unpublished and the loader may free it.
void ArrInserts::bk_besitz_frei(int s) {
  if (s < INS_G_BK0 || s >= INS_G_GATE0) return;
  BkSlot& b = bk_[s - INS_G_BK0];
  b.h = nullptr;
  b.gen = 0;
  b.alt = nullptr;
  b.blende.store(nullptr, std::memory_order_release);
  b.aktiv.store(nullptr, std::memory_order_release);
  bk_ruhe_neu(b);
  gesetzt_[s] = false;
}

// The sleep state of a stage whose instance just changed (take-over, new owner) or went away: the bound is read from the device once (a plain field of the instance, no allocation, no lock), and a
// stage that may sleep starts asleep (a new or reset instance has no input yet and answers zeros). The counter is a test hook and starts over with the instance.
void ArrInserts::bk_ruhe_neu(BkSlot& b) {
  b.grenze = b.h ? cypher_bk_ruhe(b.h) : 0;
  b.halte = b.grenze > 0 ? std::max<int64_t>(INS_BK_RUHE_MIN, static_cast<int64_t>(std::min<uint64_t>(b.grenze, uint64_t{1} << 40)) + INS_BK_RUHE_PUFFER_PLUS) : 0;
  b.schlaf = b.grenze > 0;
  b.stille = b.schlaf ? b.halte : 0;
  b.geschlafen = 0;
  b.gerufen = 0;
}

// V3: time runs on while a stage sleeps. At the wake the device is told how many samples it slept, so free-running phases (LFO, clocks, chorus, reverb modulation, pitch heads) stand where they
// would have, and smoothers take the targets the knobs were moved to meanwhile. One call, O(1), before the waking block.
void ArrInserts::bk_wecken(BkSlot& b) {
  if (b.geschlafen > 0 && b.h) cypher_bk_schlaf_vorbei(b.h, static_cast<uint64_t>(b.geschlafen));
  b.geschlafen = 0;
  b.schlaf = false;
  b.stille = 0;
}

bool ArrInserts::nutzt(const CypherBk* h) const noexcept {
  if (!h) return false;
  for (const BkSlot& b : bk_)   // aktiv first, blende second: tausche() publishes blende before it overwrites aktiv
    if (b.aktiv.load(std::memory_order_acquire) == h || b.blende.load(std::memory_order_acquire) == h) return true;
  return false;
}

// arr-bk slice 3: one block of the Baukasten effect graph of slot s, in place from the caller's point of view. cypher_bk_effekt takes separate input and output, so the graph writes into the
// scratch of the lane and the result is copied back. A changed instance (tausche() set `alt`) is rendered too, on the same input, and the two outputs are crossfaded linearly over this block;
// the old instance is then reset and unpublished. The output is clamped to INS_BK_AUS_MAX (a non-finite sample is left to the guard in stufe(), which silences the block and counts it).
void ArrInserts::rechne_bk(int s, float* l, float* r, int m, ArrArbeit& a) {
  BkSlot& b = bk_[s - INS_G_BK0];
  if (!b.h || m <= 0 || m > INS_BLOCK) return;   // no instance (a hand-built snapshot): the stage passes the signal through
  float* const nl = a.bke_l[0];
  float* const nr = a.bke_r[0];
  cypherdj::dsp::DenormalSchutz schutz;
  // Stage sleep (D1): only a stage of an eligible graph, and only when the live core switched the feature on. `laut` is true for a peak at or above the threshold and for a NaN (!(x < s)), so a non-finite
  // input wakes the stage and reaches the guard in stufe() as it does today. The scan is branch-free and is the only cost the awake stage adds.
  if (bk_ruhe_ && bk_sonder_ && b.schlaf) {   // a freeze, tap or export run computes every block like the offline render: a sleeping stage wakes (the device keeps its state) and starts a new quiet count
    bk_wecken(b);
  }
  const bool ruhe = bk_ruhe_ && !bk_sonder_ && b.grenze > 0;
  bool laut_ein = false;
  if (ruhe) {
    for (int t = 0; t < m; ++t) laut_ein |= !(std::fabs(l[t]) < INS_BK_RUHE_SCHWELLE) | !(std::fabs(r[t]) < INS_BK_RUHE_SCHWELLE);
    if (b.schlaf && laut_ein) bk_wecken(b);   // wake: this whole block is computed, the device keeps the state it had (and is told how long it slept), the knobs were applied by setze_dsp while it slept
  }
  if (ruhe && b.schlaf) {   // asleep: the device would answer zeros
    b.geschlafen += m;
    std::memset(nl, 0, sizeof(float) * static_cast<size_t>(m));
    std::memset(nr, 0, sizeof(float) * static_cast<size_t>(m));
  } else {
    cypher_bk_takt(b.h, takt_beat0_, takt_bps_);
    ++b.gerufen;
    if (cypher_bk_effekt(b.h, l, r, nl, nr, static_cast<size_t>(m)) != 0) ++a.nan_zaehler;   // a panic inside gives silence, a reset and rc -1: the output is zeros, the event is counted
  }
  if (b.alt) {
    float* const ol = a.bke_l[1];
    float* const orr = a.bke_r[1];
    cypher_bk_takt(b.alt, takt_beat0_, takt_bps_);
    cypher_bk_effekt(b.alt, l, r, ol, orr, static_cast<size_t>(m));
    for (int t = 0; t < m; ++t) {
#ifdef CYPHERDJ_MUTATION_INS_BK_WECHSEL_HART
      const float g = 0.0f;   // error case: the old instance is cut at the first sample of the block (a step)
#else
      const float g = static_cast<float>(m - 1 - t) / static_cast<float>(m);
#endif
      nl[t] += g * (ol[t] - nl[t]);
      nr[t] += g * (orr[t] - nr[t]);
    }
    cypher_bk_zuruecksetzen(b.alt);   // a later take-over of the same instance (an undo) starts clean
    b.alt = nullptr;
    b.blende.store(nullptr, std::memory_order_release);
  }
  for (int t = 0; t < m; ++t) {
    l[t] = std::isfinite(nl[t]) ? std::clamp(nl[t], -INS_BK_AUS_MAX, INS_BK_AUS_MAX) : nl[t];
    r[t] = std::isfinite(nr[t]) ? std::clamp(nr[t], -INS_BK_AUS_MAX, INS_BK_AUS_MAX) : nr[t];
  }
  if (ruhe && !b.schlaf) {   // an awake stage counts its quiet samples; the output is read after the clamp (a non-finite sample is not quiet either)
    bool laut = laut_ein;
    // the inner peak of the graph (V1): sound still held in its audio memory or on its audio nodes keeps the stage awake, also when the output is silent (a loop at mix 0). Read after every computed
    // block, so it starts over; a NaN is not below the threshold.
    laut |= !(cypher_bk_innere_spitze(b.h) < INS_BK_RUHE_SCHWELLE);
    for (int t = 0; t < m; ++t) laut |= !(std::fabs(l[t]) < INS_BK_RUHE_SCHWELLE) | !(std::fabs(r[t]) < INS_BK_RUHE_SCHWELLE);
    b.stille = laut ? 0 : std::min<int64_t>(b.stille + m, b.halte);
    if (b.stille >= b.halte) b.schlaf = true;
  }
}

}  // namespace cdj
