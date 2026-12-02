// The multiband stage of the arrangement inserts (moved out of arr_inserts.cpp to keep that file under its size limit): rechne_mb() runs one block of a multiband slot, with the
// crossover change handled by a second object that warms up and is crossed over to (mb_warm, mb_wirksam). Runs in the audio callback: no lock, no allocation.
#include "cypherdj/arr_inserts.h"

#include "cypherdj/arr_arbeit.h"

#include <algorithm>
#include <cmath>

namespace cdj {

// Warm-up length for the crossovers (as Mixer::mb_warm): `basis` samples at 100 Hz and above; an empty Linkwitz-Riley 8 settles in time proportional to 1 / f, so below 100 Hz it grows in
// proportion, at most INS_MB_WARM_MAX.
int ArrInserts::mb_warm(float gt, float gh, int basis) {
  const float f = std::fmin(gt, gh);
  const float faktor = f < INS_MB_WARM_HZ ? INS_MB_WARM_HZ / std::fmax(f, 1.0f) : 1.0f;
  return std::min(INS_MB_WARM_MAX, static_cast<int>(static_cast<float>(basis) * faktor));
}

// The crossovers as the module applies them (MultibandKompressor::setze_grenzen: tief in [20 Hz, 0.45 fs], hoch in [tief, 0.45 fs]); a NaN keeps the one before. A move of a row that the
// clamp hides (hoch under tief) is no change.
static void mb_wirksam(float tief, float hoch, float alt_t, float alt_h, float& t, float& h) {
  const float hi = static_cast<float>(0.45 * INS_LIM_FS);
  t = std::isnan(tief) ? alt_t : std::clamp(tief, static_cast<float>(cypherdj::dsp::kMbGrenzeMinHz), hi);
  h = std::isnan(hoch) ? alt_h : std::clamp(hoch, t, hi);
}

// strand 1 slice 4: one block of the multiband slot i in place. The crossovers (the effective ones of the rows, angewandt_ 1 and 2) are compared every block with those of the object that is or
// becomes the active one; a move under a running stage goes the mixer's way (Mixer::mb_block): the resting object is emptied, takes the new crossovers and runs on the live input UNHEARD until it
// has settled (an empty Linkwitz-Riley 8 overshoots, a cold object crossed in at once dipped a block by 9 dB), then it takes over the dynamics of the active one and the output crosses over
// (S-curve, INS_MB_BLENDE samples, over as many blocks as it needs). A newer target during the warm-up goes in place when it is small (within INS_MB_WARM_SPRUNG of the anchor), else it waits,
// like one that arrives during the crossfade: it is read again when the change is over. At most one extra module call per block (the resting object), no allocation.
// A non-finite input sample passes untouched (the module would count it as 0 and so hide a NaN that a stage before holds), so the guard in stufe() sees it; its reset (mb_leere) makes the next
// block give the newest crossovers to the active object at once, so a change in that block is not lost.
void ArrInserts::rechne_mb(int i, float* l, float* r, int m, ArrArbeit* a, const float* kl, const float* kr) {
  for (int t = 0; t < m; ++t)
    if (!std::isfinite(l[t]) || !std::isfinite(r[t])) return;
  cypherdj::dsp::MultibandKompressor& A = *mb_[i][mb_b_[i] ? 1 : 0];
  cypherdj::dsp::MultibandKompressor& B = *mb_[i][mb_b_[i] ? 0 : 1];
  const float* const w = angewandt_[INS_G_MB0 + i];
  float gt, gh;
  mb_wirksam(w[1], w[2], mb_gt_[i], mb_gh_[i], gt, gh);
  const bool anders = gt != mb_gt_[i] || gh != mb_gh_[i];
  if (!mb_lief_[i] || !a) {   // starting from a reset: the crossovers go in at once, there is nothing running to cross over from (no scratch is not reached: stufe() always hands its lane)
    if (!mb_lief_[i] || anders) A.setze_grenzen(gt, gh);
    mb_gt_[i] = gt;
    mb_gh_[i] = gh;
    mb_gb_an_[i] = false;
    mb_gpos_[i] = 0;
    mb_gwarm_[i] = 0;
  } else if (!mb_gb_an_[i] && anders) {   // a crossover moved under a running signal: a new change starts with an empty resting object
    B.leeren();
    B.setze_grenzen(gt, gh);
    mb_gb_an_[i] = true;
    mb_gpos_[i] = 0;
    mb_gwarm_[i] = mb_gbasis_[i] = mb_warm(gt, gh, INS_MB_WARM);
    mb_gwarm_ges_[i] = 0;
    mb_gat_[i] = gt;
    mb_gah_[i] = gh;
    mb_gdyn_[i] = false;
    mb_gt_[i] = gt;
    mb_gh_[i] = gh;
  } else if (mb_gb_an_[i] && mb_gwarm_[i] > 0 && anders) {   // still warming up: a small newer target goes in place (the warm-up is extended a little, never restarted); a big one waits
    const float gs = INS_MB_WARM_SPRUNG;
    if (std::fabs(gt - mb_gat_[i]) <= gs * mb_gat_[i] && std::fabs(gh - mb_gah_[i]) <= gs * mb_gah_[i]) {
      B.setze_grenzen(gt, gh);
      const int platz = std::max(mb_gbasis_[i] + mb_warm(gt, gh, INS_MB_WARM_VERLAENGERUNG) - mb_gwarm_ges_[i], 0);
      mb_gwarm_[i] = std::max(mb_gwarm_[i], std::min(mb_warm(gt, gh, INS_MB_WARM_REST), platz));
      mb_gt_[i] = gt;
      mb_gh_[i] = gh;
    }
  }
  mb_lief_[i] = true;
  if (!mb_gb_an_[i]) {
    A.verarbeite(l, r, l, r, m, kl, kr);
    return;
  }
  if (mb_gwarm_[i] == 0 && !mb_gdyn_[i]) {   // the crossfade starts with this block: now the dynamics of the active object go over (settings, detector states, gain ramps)
    B.uebernehme_dynamik(A);
    mb_gdyn_[i] = true;
  }
  float* const bl = a->bke_l[0];
  float* const br = a->bke_r[0];
  B.verarbeite(l, r, bl, br, m, kl, kr);   // first: it reads the input that A overwrites; strand 13 slice 4: both objects hear the same key
  A.verarbeite(l, r, l, r, m, kl, kr);
  if (mb_gwarm_[i] > 0) {   // warming up: B runs but is not heard
    mb_gwarm_[i] = mb_gwarm_[i] > m ? mb_gwarm_[i] - m : 0;
    mb_gwarm_ges_[i] += m;
    return;
  }
  int gp = mb_gpos_[i];
  for (int t = 0; t < m; ++t) {
    if (gp < INS_MB_BLENDE) ++gp;
    const float u = static_cast<float>(gp) * (1.0f / static_cast<float>(INS_MB_BLENDE));
    const float gw = gp == INS_MB_BLENDE ? 1.0f : u * u * (3.0f - 2.0f * u);
    l[t] += gw * (bl[t] - l[t]);
    r[t] += gw * (br[t] - r[t]);
  }
  mb_gpos_[i] = gp;
  if (gp >= INS_MB_BLENDE) {   // the crossfade is over: the second object is the active one from the next block on
    mb_b_[i] = !mb_b_[i];
    mb_gb_an_[i] = false;
    mb_gpos_[i] = 0;
  }
}

}  // namespace cdj
