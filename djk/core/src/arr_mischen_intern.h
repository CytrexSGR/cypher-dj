// Internal to the mixer of the Arrangement (Z-plan W2-K2): the block state that Arrangement::mischen (arr_output.cpp) shares with its phases
// mischen_spur (arr_mischen_track.cpp), mischen_gruppen (arr_mischen_groups.cpp) and mischen_returns (arr_mischen_returns.cpp), and the send of a strip
// into the returns. Not part of the public headers: only the .cpp files of this folder include it. Real-time: one MischLage lives on the stack of
// mischen() per block, the phases read it; nothing here allocates or locks.
#pragma once
#include <algorithm>
#include <cstddef>

#include "cypherdj/arrangement.h"

namespace cdj {

// The pan of a track, group or return strip: a balance. Centre is 0 dB on both sides, the far side fades down to silence, the near side stays at 0 dB.
inline void balance_gain(float pan, float& gl, float& gr) {
  const float p = std::clamp(pan, -1.0f, 1.0f);
  gl = p > 0.0f ? 1.0f - p : 1.0f;
  gr = p < 0.0f ? 1.0f + p : 1.0f;
}

// Send einer Quelle (Spur oder Gruppe) in die Returns (sends_bereiten): aktiv = der Return rechnet, und der Send hat einen Verlauf oder liegt über −120 dB.
struct Arrangement::MischSend {
  bool aktiv = false;
  const float* vl = nullptr;
  float lin = 0.0f;
  // send automation: a lane ramp of this block (auto_send), the gain in closed form per sample so a skipped sample cannot drift it. Part one runs a0 -> b0 over [0, ts), part two
  // (a loop seam inside the block, ts < m) a1 -> b1 over [ts, m). Unused (rampe false) for a cell envelope, a knob and every group.
  bool rampe = false;
  float a0 = 0.0f, b0 = 0.0f, a1 = 0.0f, b1 = 0.0f;
  int ts = 0, m = 0;
};

// What mischen() decides once per block before the strips run, read by every phase. The pointers lead to arrays on the stack of mischen().
struct Arrangement::MischLage {
  MischLage(const Arrangement& a_, int m_) : a(a_), m(m_) {}
  const Arrangement& a;
  int m;                               // samples in this block
  size_t bytes = 0;                    // sizeof(float) * m
  bool dj_rest_gilt = false;           // DJ view places: the held DJ channels of groups that just left still count in this block
  bool solo_vl = false, solo_fest = false;   // solo anywhere (tracks, groups, existing returns): with a course / as a fixed value
  bool rs_vl = false, rs_fest = false;       // a return with solo (P7)
  const bool* benutzt = nullptr;       // [ARR_GRUPPEN] a track or a used child group feeds the group in this block (also in the blend)
  const bool* vsolo_fest = nullptr;    // [ARR_GRUPPEN] the group or an ancestor has solo (without a course)
  const float* const* gsend = nullptr;   // [ARR_GRUPPEN] the product of the mute/solo fades of a group and its ancestors, per sample

  // 1.10 slice 3: a return exists when the playback knows it (ret_da); an unloaded playback knows none (P15)
  bool da(int r) const { return a.snap_ && a.snap_->ret_da[r]; }
  // 1.10 slice 4b T13: the delay of a place of the latency compensation in this playback (arr_pdc.h); 0 = no ring, the place is not touched
  int pd(int key) const { return a.snap_ ? static_cast<int>(a.snap_->pdc.d[key]) : 0; }
  bool solo_bei(int s, int t) const { return (a.w_[s][3].vl ? a.w_[s][3].vl[t] : a.w_[s][3].w) >= 0.5f; }
  // any existing return with solo at sample t (only asked when rs_vl or rs_fest)
  bool rs_bei(int t) const {
    for (int r = 0; r < ARR_RETURNS; ++r)
      if (da(r) && solo_bei(ARR_RET0 + r, t)) return true;
    return false;
  }
  // nested groups: the groups in the order they run (level, then index; the identity without a snapshot) and the level of a group
  int g_ordnung(int k) const { return a.snap_ ? static_cast<int>(a.snap_->gruppen_ordnung[k]) : k; }
  int g_ebene(int g) const { return a.snap_ ? static_cast<int>(a.snap_->gruppen_ebene[g]) : 0; }
  // K5 (D-K3): the structural send mask of a live cypherdj-arr/4 snapshot. A strip whose top group leads into DJ output N reaches only the returns with ret_dj N; the weight of any other send is
  // ignored, whatever a row write set. dj = the DJ output of the strip's top group (0 = none: nothing is masked).
  int top_dj(int g) const {   // g = 1-based group number, 0 = none
    for (int n = 0; g > 0 && n <= ARR_GRUPPEN; ++n) {
      if (a.snap_->gruppe_ausgang[g - 1] <= 0) return static_cast<int>(a.snap_->gruppe_dj[g - 1]);
      g = a.snap_->gruppe_ausgang[g - 1];
    }
    return 0;
  }
  static float pre_post(float post, float pre, float w) { return w <= 0.0f ? post : (w >= 1.0f ? pre : post + (pre - post) * w); }
};

}  // namespace cdj
