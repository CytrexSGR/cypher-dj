// Live tap (scope_tap.h, INTERFACES 6.6): the end of a block for the points inside the arrangement, and the input of a tapped track. The capture
// points themselves sit where the signals are: the fader loops (arr_mischen_spur/gruppen/returns.cpp), the master (arr_output.cpp), the chains
// (arr_inserts.cpp) and the track units (arrangement.cpp). Real time: no allocation, no lock.
#include "cypherdj/arrangement.h"

namespace cdj {

// The strip input of a tapped track, in front of trim, chain and fader. A track whose chain runs inside its track unit was captured there, in front of
// the trim; here its bus already holds the chain output.
void Arrangement::scope_track_pre(int m) {
  for (int s = 0; s < SCOPE_SLOTS; ++s) {
    const ScopePoint& p = scope_->point(s);
    if (p.kind != CDJ_SCOPE_TRACK || p.point != SCOPE_PRE || p.nr < 1 || p.nr > ARR_SPUREN) continue;
    if (!kette_einheit_.test(p.nr - 1)) scope_->capture(s, bus_l_[p.nr - 1], bus_r_[p.nr - 1], m);
  }
}

bool Arrangement::scope_present(const ScopePoint& p) const {
  if (!snap_) return false;
  switch (p.kind) {
    case CDJ_SCOPE_TRACK: return p.nr >= 1 && p.nr <= ARR_SPUREN && snap_->spur[p.nr - 1].art != ArrArt::leer;
    case CDJ_SCOPE_GROUP: return p.nr >= 1 && p.nr <= ARR_GRUPPEN && grp_belegt_[p.nr - 1];
    case CDJ_SCOPE_RETURN: return p.nr >= 1 && p.nr <= ARR_RETURNS && snap_->ret_da[p.nr - 1];
    case CDJ_SCOPE_PM: return p.nr == 1;
    case CDJ_SCOPE_STAGE: return ins_.owner(p.stage) >= 0;   // a stage that left its chain still counts while its tail runs
    default: return false;
  }
}

// One block of every arrangement slot: what the capture points collected, or zeros (an idle group, a return that did not compute, a point that is gone).
// A track held by a late pool worker is silent; its scratch is not read for the points that worker writes (the input and the stages of that track).
void Arrangement::scope_finish(int m) {
  for (int s = 0; s < SCOPE_SLOTS; ++s) {
    const ScopePoint& p = scope_->point(s);
    if (!p.in_arrangement()) continue;
    const bool da = scope_present(p);
    const int track = p.kind == CDJ_SCOPE_TRACK ? (p.point == SCOPE_PRE ? p.nr - 1 : -1) : p.kind == CDJ_SCOPE_STAGE ? ins_.owner(p.stage) : -1;
    const bool held = spur_abgek_ != 0 && track >= 0 && track < ARR_SPUREN && spur_halter_[track] >= 0;
    const bool got = da && !held && scope_->filled(s);
    scope_->write(s, got ? scope_->left(s) : nullptr, got ? scope_->right(s) : nullptr, m, da);
  }
}

}  // namespace cdj
