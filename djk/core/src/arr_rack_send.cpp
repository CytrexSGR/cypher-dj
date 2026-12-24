// Strudel machine W2-G: the group chain and the add of the stream send share of one track (see arr_rack_send.h). Real-time: no allocation, no lock.
#include <algorithm>

#include "arr_gain_intern.h"
#include "cypherdj/arrangement.h"
#include "cypherdj/arr_rack_send.h"

namespace cdj {

static_assert(ARR_RACK_DJ == Arrangement::DJ_KANAELE && ARR_RACK_DJ == PULT_PLACES, "tripwire rack-send-places: ArrRackSend holds one pair per DJ channel, and a DJ channel is a place of pult.json");

void Arrangement::dj_rack_ausgang(float* const (&l)[ARR_RACK_DJ][2], float* const (&r)[ARR_RACK_DJ][2]) noexcept {
  for (int k = 0; k < DJ_KANAELE; ++k)
    for (int s = 0; s < ARR_RACK_SENDS; ++s) {
      rack_.l[k][s] = l[k][s];
      rack_.r[k][s] = r[k][s];
    }
}

// The share of track i after its own strip (rack_.x_*, wanted sends in `welche`) times the group chain, into the pair of DJ channel dj_k. The group gain is what the FX 3 diversion applies: the fade product of the
// target group and its ancestors (gsend, the same fades the group loop uses) times the fader of the group and of every enclosing group, per sample, exactly the values the group loop applies to its own sum.
void Arrangement::rack_teilen(int zg, const float* gbl, int dj_k, int m, unsigned welche) noexcept {
  const Wert* gf[ARR_GRUPPEN];
  float gl[ARR_GRUPPEN];
  int n = 0;
  if (zg > 0)
    for (int e = zg - 1; e >= 0 && n < ARR_GRUPPEN; e = gziel_[e] - 1) {
      gf[n] = &w_[ARR_SPUREN + e][0];
      gl[n] = db_lin(gf[n]->w);
      ++n;
    }
  for (int s = 0; s < ARR_RACK_SENDS; ++s) {
    if (!(welche & (1u << s))) continue;
    float* pl = rack_.l[dj_k - 1][s];
    float* pr = rack_.r[dj_k - 1][s];
    if (!rack_.da[dj_k - 1][s]) {   // the first writer of the block zeroes the pair
      std::memset(pl, 0, sizeof(float) * static_cast<size_t>(m));
      std::memset(pr, 0, sizeof(float) * static_cast<size_t>(m));
      rack_.da[dj_k - 1][s] = true;
    }
    if (s > 0) {   // the fader values of the chain were advanced for send 0: walk them again from the start
      for (int q = 0; q < n; ++q) gl[q] = db_lin(gf[q]->w);
    }
    for (int t = 0; t < m; ++t) {
      float gk = 1.0f;
      if (zg > 0) {
        gk = gbl ? gbl[t] : 1.0f;
        for (int q = 0; q < n; ++q) {
          if (gf[q]->vl) gl[q] = db_lin(gf[q]->vl[t]);
          gk *= gl[q];
        }
      }
      pl[t] += rack_.x_l[s][t] * gk;
      pr[t] += rack_.x_r[s][t] * gk;
    }
  }
}

}  // namespace cdj
