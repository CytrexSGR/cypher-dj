// Real-time headroom task 2.2: the decoupled track workers of the arrangement (the fade of a dropped track, the collection of a worker the
// track phase left behind at its hard limit, the wait for it). Moved out of arrangement.cpp (size limit); same class, same callback thread.
#include <cstdint>

#include "cypherdj/arrangement.h"
#include "cypherdj/reverb_pool.h"

namespace cdj {

// Decision 1: the fade of a dropped track, linear from its last committed sample to 0 over min(64, m) samples, zeros after (the late worker never writes the bus).
void Arrangement::spur_ersatz(int spur, int m) {
  const int n = m < SPUR_BLENDE ? m : SPUR_BLENDE;
  float* l = bus_l_[spur];
  float* r = bus_r_[spur];
  const float a_l = letzt_l_[spur], a_r = letzt_r_[spur];
  for (int t = 0; t < m; ++t) {
#ifdef CYPHERDJ_MUTATION_SPUR_ERSATZ_SPRUNG
    const float g = 0.0f;   // error case: the dropped track jumps to silence
#else
    const float g = t < n ? 1.0f - static_cast<float>(t) / static_cast<float>(n) : 0.0f;
#endif
    l[t] = a_l * g;
    r[t] = a_r * g;
  }
  letzt_l_[spur] = letzt_r_[spur] = 0.0f;
}

// Workers collected at a block start (bit w): their lane's chain reports are merged (the lane is the worker's, nobody else wrote it), their tracks come back with
// a fade-in, and a note-off the gate swallowed becomes an all-off of the track. Callback thread, every collected worker is FREI.
void Arrangement::spur_einsammeln(uint32_t bits, int64_t s0) {
  if (bits == 0) return;
  for (int w = 0; w < HallPool::MAX_W && w + 1 < ARR_ARBEIT_BAHNEN; ++w)
    if (bits & (1u << w)) ins_.nach_join(&spur_arbeit_[w + 1], 1);
  for (int i = 0; i < ARR_SPUREN; ++i) {
    const int h = spur_halter_[i];
    if (h < 0 || !(bits & (1u << h))) continue;
    spur_halter_[i] = -1;
#ifndef CYPHERDJ_MUTATION_SPUR_OHNE_EINBLENDEN   // error case: the track comes back with a jump from silence
    spur_einblenden_[i] = SPUR_BLENDE;
#endif
    if (spur_aus_verpasst_[i]) {
      spur_aus_verpasst_[i] = false;
      if (ArrSenke* se = senke_roh(snap_, i)) se->alle_aus(i, s0);
    }
  }
  spur_abgek_ &= ~bits;
}

void Arrangement::spur_abkopplung_aufloesen(int64_t s) {
  if (spur_abgek_ == 0 || !spur_pool_) return;
  uint32_t bits = 0;
  for (int w = 0; w < HallPool::MAX_W; ++w)
    if (spur_abgek_ & (1u << w)) {
      if (spur_pool_->abgekoppelt(w)) spur_pool_->warte(w);   // no limit: returns at fertig and collects the worker (HallPool contract)
      bits |= 1u << w;
    }
  spur_einsammeln(bits, s);
}

bool Arrangement::tausch_frei(int64_t s) {
  if (spur_abgek_ == 0 || !spur_pool_) return true;
  uint32_t bits = 0;
  for (int w = 0; w < HallPool::MAX_W; ++w)
    if ((spur_abgek_ & (1u << w)) && (spur_pool_->einsammeln(w) || !spur_pool_->abgekoppelt(w))) bits |= 1u << w;
  spur_einsammeln(bits, s);
  if (spur_abgek_ == 0) return true;
  ++spur_lauf_.z.tausch_verschoben;
  return false;
}

}  // namespace cdj
