// Arrangement::mischen, phase two (Z-plan W2-K2, moved out of arr_output.cpp): the group strips, level by level (children before parents). Per level the
// group pre keys, the group pre taps, the insert chains of the groups, their delay alignment and headphone cue, then the fader loop of every group into its target
// (the PM sum, a parent group or a DJ pair) with its sends; at the end the PM-group delay place. Real-time: audio callback, no allocation, no lock.
#include <algorithm>
#include <cmath>
#include <cstring>

#include "arr_gain_intern.h"
#include "arr_mischen_intern.h"
#include "cypherdj/arrangement.h"

namespace cdj {

void Arrangement::mischen_gruppen(const MischLage& L, [[maybe_unused]] float* aus_l, [[maybe_unused]] float* aus_r) {   // aus_*: the error case ARR_GRUPPE_CUE_MASTER only
  const int m = L.m;
  const size_t bytes = L.bytes;
  const bool* benutzt = L.benutzt;
  const bool solo_vl = L.solo_vl, solo_fest = L.solo_fest, dj_rest_gilt = L.dj_rest_gilt;
  const float* const* gsend = L.gsend;
  // Nested groups, the place where the tracks' sums stand: every group buffer now holds the sum of its DIRECT tracks, and a project without nested groups has exactly one level.
  // Nested groups, delay compensation: the direct-track sum of a group waits in place for the latest child before the children add (place PDC_GRPEIN0 + g, delay ein(g) - T_trk; 0 when no child is late).
  // The ring is fed in every block of a used group, so a stage added later finds history.
  for (int g = 0; g < ARR_GRUPPEN; ++g)
    if (benutzt[g]) pdc_.verzoegere(PDC_GRPEIN0 + g, L.pd(PDC_GRPEIN0 + g), grp_l_[g], grp_r_[g], m);
  const int d_gruppen = L.pd(PDC_PM_GRP);
  float* gpm_l = pm_l_;   // where the top-level groups add: the PM sum, or a sum of their own that is delayed and then joins it (bit-equal without a delay)
  float* gpm_r = pm_r_;
  // plan 1.11 (fix round 2): the place PM_GRP keeps its ring fed also without a delay, so that a stage added on a return chain finds history. Delayed or crossfading: the sum of its own as before.
  // Else the sum goes straight into the PM sum (bit-equal to before) and a SIDE sum of the same terms feeds the ring; the side sum is never read as output.
  const bool grp_sep = d_gruppen > 0 || pdc_.kreuzt(PDC_PM_GRP, d_gruppen);
  bool grp_benutzt = false;
  for (int g = 0; g < ARR_GRUPPEN; ++g) grp_benutzt = grp_benutzt || benutzt[g];
#ifdef CYPHERDJ_MUTATION_HOST_PM_NICHT_GEFUETTERT
  float* gfl = nullptr;   // error case: the place PM_GRP is fed only while delayed (the state of fix round 1)
  float* gfr = nullptr;
#else
  float* gfl = (!grp_sep && grp_benutzt) ? pdcs_l_ : nullptr;   // the side sum (null: nothing to feed)
  float* gfr = (!grp_sep && grp_benutzt) ? pdcs_r_ : nullptr;
#endif
  if (grp_sep) {
    gpm_l = pdcs_l_;
    gpm_r = pdcs_r_;
    std::memset(gpm_l, 0, bytes);
    std::memset(gpm_r, 0, bytes);
  } else if (gfl) {
    std::memset(gfl, 0, bytes);
    std::memset(gfr, 0, bytes);
  }
  // Nested groups: the groups run level by level, lowest first, and inside a level in index order (the order of snap_->gruppen_ordnung). A group of level L adds into its parent's sum buffer,
  // the parent is on a higher level and runs later, so its sum is open (children before parents). One level (a flat project): the four passes below run once over all groups, as before nesting.
  const int ebenen = snap_ ? static_cast<int>(snap_->ebenen) : 1;
  int k0 = 0;
  for (int ee = 0; ee < ebenen && k0 < ARR_GRUPPEN; ++ee) {
    int k1 = k0;
    while (k1 < ARR_GRUPPEN && L.g_ebene(L.g_ordnung(k1)) == ee) ++k1;
    // 1.10 slice 5 U2a: the key `pre` of a group = the sum of its members (tracks and child groups) before ANY chain of the groups of its level. Copied for all groups of the level before the first
    // chain runs, so a group keyed by another group (or a return, or the PM) sees the sum, not the chain output. An unused group has no signal and no capture: its key buffer stays at the zero of the block start.
#ifndef CYPHERDJ_MUTATION_SC_GRUPPE_NACH_KETTE   // error case: the copy sits behind the chains (below)
    for (int k = k0; k < k1; ++k) {
      const int g = L.g_ordnung(k);
      if (benutzt[g]) ins_.kopiere(ARR_SCHL_GRP, ARR_SCHL_PRE, g + 1, grp_l_[g], grp_r_[g], m);
    }
#endif
    for (int k = k0; k < k1; ++k) {
      const int g = L.g_ordnung(k);
      if (abg_ziel(1, 0) && abg_->nr == g + 1 && benutzt[g])   // 1.10 slice 7: tap, group pre = the sum of the members in front of any chain
        abg_ernte(grp_l_[g], grp_r_[g], m);
    }
    // 1.10 slice 4a: the insert chains of the groups, over the sum of the members, before the group fader and the group sends. An unused group has no signal and no pass.
#ifndef CYPHERDJ_MUTATION_INS_GRUPPE_UEBERSPRUNGEN   // error case: the group pass is skipped
    for (int k = k0; k < k1; ++k) {
      const int g = L.g_ordnung(k);
      if (!ins_.hat(ARR_SPUREN + g)) continue;
      if (benutzt[g]) ins_.kette(ARR_SPUREN + g, snap_ ? &snap_->kette[ARR_SPUREN + g] : nullptr, grp_l_[g], grp_r_[g], m);
#ifndef CYPHERDJ_MUTATION_INS_GRUPPE_LEER_LAEUFT
      else ins_.schweige(ARR_SPUREN + g);   // no member, no signal, no pass: the stages are cleared and report nothing (review echtzeit-3)
#endif
    }
#endif
#ifdef CYPHERDJ_MUTATION_SC_GRUPPE_NACH_KETTE
    for (int k = k0; k < k1; ++k) {
      const int g = L.g_ordnung(k);
      if (benutzt[g]) ins_.kopiere(ARR_SCHL_GRP, ARR_SCHL_PRE, g + 1, grp_l_[g], grp_r_[g], m);   // error case: the group pre key is the chain output
    }
#endif
    for (int k = k0; k < k1; ++k) {   // 1.10 slice 4b T13: the group is aligned with the group of the longest arrival (T_G); its sends are taken from the aligned sum
      const int g = L.g_ordnung(k);
      if (benutzt[g]) pdc_.verzoegere(PDC_GRP0 + g, L.pd(PDC_GRP0 + g), grp_l_[g], grp_r_[g], m);
    }
    // Live modules task 6, headphone cue per group: the group signal behind its chain and its delay alignment, in front of fader, balance and the mute/solo fade (so the cue is
    // independent of mute and solo, like the PFL of a DJ channel with the fader down), goes to the PFL input of the mixer. A parent's signal already holds its children. Two cued
    // groups add. Only a used group has a signal. With every row at 0 nothing is written: the master and the cue bus stay bit-identical to a project without the rows.
#if !defined(CYPHERDJ_MUTATION_ARR_GRUPPE_CUE_AUS) && !defined(CYPHERDJ_MUTATION_ARR_GRUPPE_CUE_NACH_FADER)   // error cases: the tap is skipped / taken behind the fader (below)
    if (cue_l_ && cue_r_) {
      for (int k = k0; k < k1; ++k) {
        const int g = L.g_ordnung(k);
        if (!benutzt[g] || w_[ARR_SPUREN + g][ARR_F_CUE].w < 0.5f) continue;
        const float* bl = grp_l_[g];
        const float* br = grp_r_[g];
        for (int t = 0; t < m; ++t) {
          cue_l_[t] += bl[t];
          cue_r_[t] += br[t];
#ifdef CYPHERDJ_MUTATION_ARR_GRUPPE_CUE_MASTER   // error case: the tap also lands on the master (input erz/4)
          aus_l[t] += bl[t];
          aus_r[t] += br[t];
#endif
        }
      }
    }
#endif
    // 2. Gruppen → target (PM sum, or the sum of the parent group). Eine Gruppe ohne Mitglieder rechnet nicht, ihre Blende steht sofort auf dem Ziel (es klingt nichts).
    for (int k = k0; k < k1; ++k) {
      const int g = L.g_ordnung(k);
      const int s = ARR_SPUREN + g;
      const Wert& fa = w_[s][0];
      const Wert& pa = w_[s][1];
      const Wert& mu = w_[s][2];
      const Wert& so = w_[s][3];
      if (!benutzt[g]) {
        const int e = m - 1;
        const bool stumm_e = (mu.vl ? mu.vl[e] : mu.w) >= 0.5f;
        const bool solo_e = (so.vl ? so.vl[e] : so.w) >= 0.5f;
        const bool irgendwo_e = solo_vl ? solo_t_[e] : solo_fest;
        ms_gain_[s] = (stumm_e || (irgendwo_e && !solo_e)) ? 0.0f : 1.0f;
        continue;
      }
      float lin = db_lin(fa.w), gl = 1.0f, gr = 1.0f;
      balance_gain(pa.w, gl, gr);
      float sp = spitze_[s];
      const float* bl = grp_l_[g];
      const float* br = grp_r_[g];
      const int zg = gziel_[g];   // the target: 0 = the PM sum, else the parent group (a higher level: its sum is open)
      // DJ view places (decision 7): a top group with a DJ output adds into the DJ pair of its channel instead of the PM sum, unless the offline switch sends it to the master or the pair is not
      // there (a caller without dj_ausgang): then it is a master group as before. The DJ pair is not the PM: no PM chain, no PM fader, no production master tap, no PM-group delay place.
      const int dn = snap_ ? (snap_->gruppe_dj[g] ? snap_->gruppe_dj[g] : (dj_rest_gilt ? dj_rest_[g] : 0)) : 0;
#ifdef CYPHERDJ_MUTATION_ARR_DJ_OFFLINE_AUS
      const bool dj_ziel = dn > 0 && zg == 0 && dj_aus_l_[dn - 1] && dj_aus_r_[dn - 1];   // error case: the offline switch is ignored
#else
      const bool dj_ziel = dn > 0 && zg == 0 && !dj_master_ && dj_aus_l_[dn - 1] && dj_aus_r_[dn - 1];
#endif
      float* dpl = dj_ziel ? dj_aus_l_[dn - 1] : nullptr;
      float* dpr = dj_ziel ? dj_aus_r_[dn - 1] : nullptr;
      float* zl = dj_ziel ? dpl : zg == 0 ? gpm_l : grp_l_[zg - 1];
      float* zr = dj_ziel ? dpr : zg == 0 ? gpm_r : grp_r_[zg - 1];
      float zw = gziel_w_[g];
      bool blende = zw < 1.0f;
      float* al = nullptr;
      float* ar = nullptr;
      const int za = gziel_alt_[g];
      if (blende) {   // the old target of a blend: a DJ group's tail from the master (it was nested before) goes into the pair too, so nothing of it reaches the master
        al = za == 0 ? (dj_ziel ? dpl : gpm_l) : grp_l_[za - 1];
        ar = za == 0 ? (dj_ziel ? dpr : gpm_r) : grp_r_[za - 1];
      }
      const bool z_pm = zg == 0 && !dj_ziel, a_pm = blende && za == 0 && !dj_ziel;   // the side sum of the PM place is fed by what goes into the PM sum only
      // a group's sends: its own fade is in the signal already; the fades of its ancestors scale them on top (decision 2). A top-level group: nothing more (bit-equal to before nesting)
      const float* ganc = zg > 0 ? gsend[zg - 1] : nullptr;
      MischSend sd[ARR_RETURNS];
      const int n_sends = sends_bereiten(L, s, sd, snap_ ? L.top_dj(g + 1) : 0);
      float* kpl[ARR_INS_SCHL];   // structural post keys of this group (slice 5 U2a): the key buffers of the stages listening to it, mostly none
      float* kpr[ARR_INS_SCHL];
      const int nk = ins_.ziele(ARR_SCHL_GRP, ARR_SCHL_POST, g + 1, kpl, kpr);
      // 1.10 T9, T10: render-only key mask and dry-out (live: both 1.0f). The dry-out zeroes a group only when it goes to the master, as it does a track (zg == 0)
      const float gz = nur_schl_ && (nur_ziel_aus_[s] || (trocken_aus_ && zg == 0)) ? 0.0f : 1.0f, gs = nur_schl_ && nur_sends_aus_[s] ? 0.0f : 1.0f;
      const bool abg_post = abg_ziel(1, 1) && abg_->nr == g + 1;   // 1.10 slice 7: the tap of this group's post
      // The sends of the group arrive where its target expects the output (after the group's output place above). The returns wait for the latest source, so the sends are delayed by
      // T_S - ank(g) at the place PDC_GRPSEND0 + g. One place per group: it delays the pre signal (the sum times the mute/solo fade) and the post signal is rebuilt from it with fader and balance.
      // With a delay of 0 and no crossfade nothing changes: the original expressions below run (bit-equal). The ring is fed in every block of a used group.
      const int d_gs = L.pd(PDC_GRPSEND0 + g);
      const bool gs_verz = d_gs > 0 || pdc_.kreuzt(PDC_GRPSEND0 + g, d_gs);
      {
        const float* gbm = gblende_[g];
        for (int t = 0; t < m; ++t) {
          gsd_l_[t] = bl[t] * gbm[t];
          gsd_r_[t] = br[t] * gbm[t];
        }
        pdc_.verzoegere(PDC_GRPSEND0 + g, d_gs, gsd_l_, gsd_r_, m);
      }
      for (int t = 0; t < m; ++t) {
        if (fa.vl && (t == 0 || fa.vl[t] != fa.vl[t - 1])) lin = db_lin(fa.vl[t]);   // the same value gives the same gain: pow only on a change (a group fader lane runs here)
        if (pa.vl) balance_gain(pa.vl[t], gl, gr);
        const float g_ms = gblende_[g][t];
        const float l = bl[t] * lin * gl * g_ms;
        const float r = br[t] * lin * gr * g_ms;
#ifdef CYPHERDJ_MUTATION_ARR_GRUPPE_CUE_NACH_FADER   // error case: the group cue is taken behind fader, balance and mute fade
        if (cue_l_ && cue_r_ && w_[s][ARR_F_CUE].w >= 0.5f) {
          cue_l_[t] += l;
          cue_r_[t] += r;
        }
#endif
        if (abg_post) {
#ifdef CYPHERDJ_MUTATION_ABGRIFF_VOR_FADER
          abg_l_[t] = bl[t];   // error case: the group tap is taken in front of the group fader
          abg_r_[t] = br[t];
#else
          abg_l_[t] = l;
          abg_r_[t] = r;
#endif
        }
        for (int q = 0; q < nk; ++q) {   // the capture point of the group post: what the group sends on to its target after its fader, balance and mute/solo fade
#ifdef CYPHERDJ_MUTATION_NUR_SCHLUESSEL_STUMM
          kpl[q][t] = l * gz;   // error case (T9): the render mask zeroes the key as well
          kpr[q][t] = r * gz;
#else
          kpl[q][t] = l;
          kpr[q][t] = r;
#endif
        }
        const float lz = l * gz, rz = r * gz;
        if (!blende) {
          zl[t] += lz;
          zr[t] += rz;
#ifdef CYPHERDJ_MUTATION_ARR_DJ_INS_MASTER
          if (dj_ziel) {   // error case: the DJ group is also in the production master
            gpm_l[t] += lz;
            gpm_r[t] += rz;
          }
#endif
          if (gfl && z_pm) {
            gfl[t] += lz;
            gfr[t] += rz;
          }
        } else {   // a target change that blends (decision 4): the old target is still open, so the tail goes there
          zw = std::min(1.0f, zw + 1.0f / ARR_ZIEL_BLENDE);
          al[t] += lz * (1.0f - zw);
          ar[t] += rz * (1.0f - zw);
          zl[t] += lz * zw;
          zr[t] += rz * zw;
          if (gfl) {
            if (a_pm) {
              gfl[t] += lz * (1.0f - zw);
              gfr[t] += rz * (1.0f - zw);
            }
            if (z_pm) {
              gfl[t] += lz * zw;
              gfr[t] += rz * zw;
            }
          }
          blende = zw < 1.0f;
        }
        if (n_sends) {   // the group sends after its own fader, balance and fade (spec 5.4)
          const float ka = ganc ? ganc[t] : 1.0f;
          for (int q = 0; q < ARR_RETURNS; ++q) {
            if (!sd[q].aktiv) continue;
            if (sd[q].vl && (t == 0 || sd[q].vl[t] != sd[q].vl[t - 1])) sd[q].lin = db_lin(sd[q].vl[t]);
#ifdef CYPHERDJ_MUTATION_INS_GRUPPE_PRE_NACH_FADER
            const float pl = l, pr = r;   // error case: the pre tap of a group is taken after its fader
#else
            const float pl = bl[t] * g_ms, pr = br[t] * g_ms;   // pre tap of a group: the chain output times its mute/solo fade
#endif
            if (gs_verz) {   // the delayed pre signal; the post signal is it times fader and balance
              const float dpl = gsd_l_[t], dpr = gsd_r_[t];
              ret_.ein_l(q)[t] += L.pre_post(dpl * lin * gl, dpl, ret_pre_t_[q][t]) * sd[q].lin * gs * ka;
              ret_.ein_r(q)[t] += L.pre_post(dpr * lin * gr, dpr, ret_pre_t_[q][t]) * sd[q].lin * gs * ka;
              continue;
            }
            ret_.ein_l(q)[t] += L.pre_post(l, pl, ret_pre_t_[q][t]) * sd[q].lin * gs * ka;
            ret_.ein_r(q)[t] += L.pre_post(r, pr, ret_pre_t_[q][t]) * sd[q].lin * gs * ka;
          }
        }
        sp = std::max(sp, std::max(std::fabs(l), std::fabs(r)));
      }
      gziel_w_[g] = zw;
      if (nk) ins_.fertig(ARR_SCHL_GRP, ARR_SCHL_POST, g + 1, m);
      if (abg_post) abg_ernte(abg_l_, abg_r_, m);
      spitze_[s] = sp;
    }
    k0 = k1;
  }
  if (grp_sep) {
    pdc_.verzoegere(PDC_PM_GRP, d_gruppen, gpm_l, gpm_r, m);
    for (int t = 0; t < m; ++t) {
      pm_l_[t] += gpm_l[t];
      pm_r_[t] += gpm_r[t];
    }
  } else if (gfl) {
    pdc_.verzoegere(PDC_PM_GRP, 0, gfl, gfr, m);   // feed only: d = 0 and no fade leave the side sum as it is, and nothing reads it
  }
}

}  // namespace cdj
