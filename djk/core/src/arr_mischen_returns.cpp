// Arrangement::mischen, phase three (Z-plan W2-K2, moved out of arr_output.cpp): the sends of a strip into the returns (sends_bereiten, used by the track
// and the group phase) and the return strips: the Hall of each return, its insert chain, the fader loop into the PM sum or a DJ pair, the pre/post keys and taps,
// the PM-return delay places. Real-time: audio callback, no allocation, no lock.
#include <algorithm>
#include <cmath>
#include <cstring>

#include "arr_gain_intern.h"
#include "arr_mischen_intern.h"
#include "cypherdj/arrangement.h"

namespace cdj {

// Send einer Quelle (Spur oder Gruppe) in die Returns vorbereiten: aktiv = der Return rechnet, und der Send hat einen Verlauf oder liegt über −120 dB
// (sonst bleibt ein Projekt ohne Sends bitgleich, AK1). Gibt die Zahl der aktiven Sends zurück.
int Arrangement::sends_bereiten(const MischLage& L, int streifen, MischSend* sd, int dj) {
  const int m = L.m;
  int n = 0;
  for (int r = 0; r < ARR_RETURNS; ++r) {
    const Wert sw_ = wert_ueber(streifen, arr_f_send(r));   // S1b K5: a cell envelope wins over the knob
    // send automation: cell envelope > lane > knob. A track only (a group has no lane); the lane plan holds the gain ramp of this block
    const bool zelle_da = streifen >= 0 && streifen < ARR_SPUREN && zell_ueber_[streifen][arr_f_send(r)].da && zell_ueber_[streifen][arr_f_send(r)].zeile >= 0;
    const SendPlan* sl = streifen >= 0 && streifen < ARR_SPUREN && !zelle_da && send_plan_[streifen][r].da ? &send_plan_[streifen][r] : nullptr;
#ifdef CYPHERDJ_MUTATION_ARR_SENDMASKE_AUS
    const bool fremd = false;   // error case: the mask is off, a row write crosses modules
#else
    const bool fremd = snap_ && snap_->send_maske && snap_->ret_da[r] && snap_->ret_dj[r] != dj;
#endif
    if (sl) {   // the lane: exact 0 at -200 dB (db_lin), such a send does not feed the return at all
      const bool zwei = sl->ts < m;
      sd[r].aktiv = !fremd && ret_.rechnet(r, L.da(r)) && (sl->a0 > 0.0f || sl->b0 > 0.0f || (zwei && (sl->a1 > 0.0f || sl->b1 > 0.0f)));
      sd[r].vl = nullptr;
      sd[r].rampe = sl->a0 != sl->b0 || zwei;
      sd[r].a0 = sl->a0, sd[r].b0 = sl->b0, sd[r].a1 = sl->a1, sd[r].b1 = sl->b1;
      sd[r].ts = sl->ts, sd[r].m = m;
      sd[r].lin = sl->a0;
    } else {
    sd[r].aktiv = !fremd && ret_.rechnet(r, L.da(r)) && (sw_.vl || sw_.w > -120.0f);
    sd[r].vl = sw_.vl;
    sd[r].lin = db_lin(sw_.w);
    }
    if (!sd[r].aktiv) continue;
    ++n;
    if (!ret_.benutzt(r)) {
      ret_.leere_eingang(r, m);
      ret_.benutzt(r) = true;
    }
  }
  return n;
}

void Arrangement::mischen_returns(const MischLage& L) {
  const int m = L.m;
  const size_t bytes = L.bytes;
  const bool rs_vl = L.rs_vl, rs_fest = L.rs_fest, dj_rest_gilt = L.dj_rest_gilt;
  // 2b. Returns → PM (before the PM fader, P2). The input goes through the Cypher Hall of the return (hall on: wet only, off: dry, 480 samples blend).
  // Presence fade 480 samples (P9), mute fade like a group, solo only by solo of another return (P7): a solo on a track or group does not silence a return.
  float hx[ARR_RETURNS][ARR_HALL_PARAM] = {};
  bool han[ARR_RETURNS] = {}, hrech[ARR_RETURNS] = {};
  for (int r = 0; r < ARR_RETURNS; ++r) {
    const int s = ARR_RET0 + r;
    for (int k = 0; k < ARR_HALL_PARAM; ++k) {
      const Wert& hw = w_[s][5 + k];
      hx[r][k] = std::clamp(hw.vl ? hw.vl[m - 1] : hw.w, 0.0f, 1.0f);   // the Hall takes the value at the end of the block (its setze is rationed)
    }
    han[r] = (w_[s][4].vl ? w_[s][4].vl[m - 1] : w_[s][4].w) >= 0.5f;
    hrech[r] = ret_.rechnet(r, L.da(r));
    if (hrech[r] && !ret_.benutzt(r)) {
      ret_.leere_eingang(r, m);
      ret_.benutzt(r) = true;
    }
  }
#ifdef CYPHERDJ_MUTATION_INS_RET_VOR_HALL
  // error case: the chain of a return sits in front of the Hall (over the send sum, in place)
  for (int r = 0; r < ARR_RETURNS; ++r)
    if (hrech[r] && ins_.hat(ARR_KETTE_RET0 + r))
      ins_.kette(ARR_KETTE_RET0 + r, snap_ ? &snap_->kette[ARR_KETTE_RET0 + r] : nullptr, ret_.ein_l(r), ret_.ein_r(r), m);
#endif
  ret_.hall_vorlauf(m, hx, han, hrech);
  ret_.hall_parallel(m);   // mehrkern task 4: the Halls on the HallPool (no-op without a pool)
  for (int r = 0; r < ARR_RETURNS; ++r) {
    const int s = ARR_RET0 + r;
    const bool dd = L.da(r);
    const Wert& fa = w_[s][0];
    const Wert& pa = w_[s][1];
    const Wert& mu = w_[s][2];
    const Wert& so = w_[s][3];
    float& dg = ret_.da_g(r);
    if (!ret_.rechnet(r, dd)) {   // does not exist and no fade running: nothing sounds, the mute fade stands on its target
      const int e = m - 1;
      const bool stumm_e = (mu.vl ? mu.vl[e] : mu.w) >= 0.5f;
      const bool solo_e = (so.vl ? so.vl[e] : so.w) >= 0.5f;
      ms_gain_[s] = (stumm_e || ((rs_vl || rs_fest) && L.rs_bei(e) && !solo_e)) ? 0.0f : 1.0f;
      continue;
    }
    float lin = db_lin(fa.w), gl = 1.0f, gr = 1.0f;
    balance_gain(pa.w, gl, gr);
    float sp = spitze_[s];
    float g_ms = ms_gain_[s];
    const float dz = dd ? 1.0f : 0.0f;
    const float az = han[r] ? 1.0f : 0.0f;
    float& ag = ret_.an_g(r);
    const bool nass = ret_.hall_laeuft(r);
    if (nass && !ret_.hall_vorab(r)) ret_.hall_block(r, m);
    const float* bl = ret_.ein_l(r);
    const float* br = ret_.ein_r(r);
    const float* nl = nass ? ret_.nass_l(r) : nullptr;
    const float* nr = nass ? ret_.nass_r(r) : nullptr;
    // 1.10 slice 4a T3: the insert chain of a return, over the Hall output (the dry/wet blend of the return input) and before the return fader. The blend is
    // written over the input buffer, then the chain runs in place, and the strip loop below reads the result. A return without a chain (or tail) takes
    // no pass and keeps its output bit-equal to the build before this slice. The wet/dry weight ag advances here on a copy; the loop below advances the real one.
    bool vorgemischt = false;
    float* kpl[ARR_INS_SCHL];   // structural keys of this return (slice 5 U2a): pre = the Hall blend before the chain, post = after fader, fades and presence; mostly none
    float* kpr[ARR_INS_SCHL];
    float* kql[ARR_INS_SCHL];
    float* kqr[ARR_INS_SCHL];
    const int nkp = ins_.ziele(ARR_SCHL_RET, ARR_SCHL_PRE, r + 1, kpl, kpr);
    const int nkq = ins_.ziele(ARR_SCHL_RET, ARR_SCHL_POST, r + 1, kql, kqr);
    const float gz = nur_schl_ && nur_ziel_aus_[s] ? 0.0f : 1.0f;   // 1.10 T9: render-only key mask (live: 1.0f)
    const bool abg_pre = abg_ziel(2, 0) && abg_->nr == r + 1, abg_post = abg_ziel(2, 1) && abg_->nr == r + 1;   // 1.10 slice 7: the taps of this return
#ifndef CYPHERDJ_MUTATION_INS_RET_VOR_HALL
    if (ins_.hat(ARR_KETTE_RET0 + r)) {
      float* el = ret_.ein_l(r);
      float* er = ret_.ein_r(r);
      float agl = ag;
      for (int t = 0; t < m; ++t) {
        if (agl < az) agl = std::min(az, agl + 1.0f / ARR_RET_BLENDE);
        else if (agl > az) agl = std::max(az, agl - 1.0f / ARR_RET_BLENDE);
        el[t] = el[t] * (1.0f - agl) + (nl ? nl[t] * agl : 0.0f);
        er[t] = er[t] * (1.0f - agl) + (nr ? nr[t] * agl : 0.0f);
      }
#ifndef CYPHERDJ_MUTATION_SC_RET_PRE_NACH_KETTE   // error case: the copy sits behind the chain (below)
      for (int q = 0; q < nkp; ++q) {   // the pre key of a return with a chain: the blend, as it goes into the chain
        std::memcpy(kpl[q], el, bytes);
        std::memcpy(kpr[q], er, bytes);
      }
#endif
      if (abg_pre) abg_ernte(el, er, m);   // tap, return pre with a chain: the Hall blend as it goes into the chain
      ins_.kette(ARR_KETTE_RET0 + r, snap_ ? &snap_->kette[ARR_KETTE_RET0 + r] : nullptr, el, er, m);
#ifdef CYPHERDJ_MUTATION_SC_RET_PRE_NACH_KETTE
      for (int q = 0; q < nkp; ++q) {
        std::memcpy(kpl[q], el, bytes);   // error case: the return pre key is the chain output
        std::memcpy(kpr[q], er, bytes);
      }
#endif
      vorgemischt = true;
    }
#endif
    // 1.10 slice 4b T13: the output of the return waits for the longest arrival at the PM sum; it adds into a sum of its own that is delayed and then joins the PM sum
    // loop deck channel strip KZ3: a return of the live container can lead into a DJ pair (the group rule above: held tail after a swap, never in the offline switch, never without the pair). The post-fader
    // sample then goes into the pair and into nothing of the PM (no PM sum, no PM-return delay place, no feed of it); the return's own taps and keys above stay.
    const int dn = snap_ ? (snap_->ret_dj[r] ? snap_->ret_dj[r] : (dj_rest_gilt ? ret_dj_rest_[r] : 0)) : 0;
    const bool dj_ziel = dn > 0 && !dj_master_ && dj_aus_l_[dn - 1] && dj_aus_r_[dn - 1];
    int d_ret = dj_ziel ? 0 : L.pd(PDC_PM_RET0 + r);
#ifdef CYPHERDJ_MUTATION_PDC_DOPPELT
    d_ret += L.pd(PDC_RETSPUR0 + r);   // error case: the send path is delayed once at the return input and once more at the return output
#endif
    float* rpm_l = dj_ziel ? dj_aus_l_[dn - 1] : pm_l_;
    float* rpm_r = dj_ziel ? dj_aus_r_[dn - 1] : pm_r_;
    const bool ret_sep = !dj_ziel && (d_ret > 0 || pdc_.kreuzt(PDC_PM_RET0 + r, d_ret));   // plan 1.11 (fix round 2): as the groups above, a side sum feeds the ring when there is no delay
#ifdef CYPHERDJ_MUTATION_HOST_PM_NICHT_GEFUETTERT
    float* rfl = nullptr;   // error case: PM_RET is fed only while delayed
    float* rfr = nullptr;
#else
    float* rfl = ret_sep || dj_ziel ? nullptr : pdcs_l_;
    float* rfr = ret_sep || dj_ziel ? nullptr : pdcs_r_;
#endif
    if (ret_sep) {
      rpm_l = pdcs_l_;
      rpm_r = pdcs_r_;
      std::memset(rpm_l, 0, bytes);
      std::memset(rpm_r, 0, bytes);
    } else if (rfl) {
      std::memset(rfl, 0, bytes);
      std::memset(rfr, 0, bytes);
    }
    for (int t = 0; t < m; ++t) {
      if (fa.vl && (t == 0 || fa.vl[t] != fa.vl[t - 1])) lin = db_lin(fa.vl[t]);
      if (pa.vl) balance_gain(pa.vl[t], gl, gr);
      const bool stumm = (mu.vl ? mu.vl[t] : mu.w) >= 0.5f;
      const bool solo = (so.vl ? so.vl[t] : so.w) >= 0.5f;
#ifdef CYPHERDJ_MUTATION_ARR_RET_SOLO_AUS
      const bool fremd = false;   // error case: a return solo does not silence the other returns
#else
      const bool fremd = (rs_vl || rs_fest) && L.rs_bei(t);
#endif
      const float ziel = (stumm || (fremd && !solo)) ? 0.0f : 1.0f;
      if (g_ms < ziel) g_ms = std::min(ziel, g_ms + 1.0f / ARR_STUMM_BLENDE);
      else if (g_ms > ziel) g_ms = std::max(ziel, g_ms - 1.0f / ARR_STUMM_BLENDE);
      if (dg < dz) dg = std::min(dz, dg + 1.0f / ARR_RET_BLENDE);
      else if (dg > dz) dg = std::max(dz, dg - 1.0f / ARR_RET_BLENDE);
      if (ag < az) ag = std::min(az, ag + 1.0f / ARR_RET_BLENDE);
      else if (ag > az) ag = std::max(az, ag - 1.0f / ARR_RET_BLENDE);
      const float ql = vorgemischt ? bl[t] : bl[t] * (1.0f - ag) + (nl ? nl[t] * ag : 0.0f);   // dry share falling, wet share rising
      const float qr = vorgemischt ? br[t] : br[t] * (1.0f - ag) + (nr ? nr[t] * ag : 0.0f);
      const float l = ql * lin * gl * g_ms * dg;
      const float rr = qr * lin * gr * g_ms * dg;
      if (abg_pre && !vorgemischt) {   // tap, return pre without a chain: the blend in front of the fader
        abg_l_[t] = ql;
        abg_r_[t] = qr;
      }
      if (abg_post) {   // tap, return post
#ifdef CYPHERDJ_MUTATION_ABGRIFF_VOR_FADER
        abg_l_[t] = ql;   // error case: in front of the return fader
        abg_r_[t] = qr;
#else
        abg_l_[t] = l;
        abg_r_[t] = rr;
#endif
      }
      if (!vorgemischt)   // the pre key of a return without a chain: the blend in front of the fader (with a chain it was copied above, before the chain)
        for (int q = 0; q < nkp; ++q) {
          kpl[q][t] = ql;
          kpr[q][t] = qr;
        }
      for (int q = 0; q < nkq; ++q) {   // the capture point of the return post
#ifdef CYPHERDJ_MUTATION_NUR_SCHLUESSEL_STUMM
        kql[q][t] = l * gz;   // error case (T9): the render mask zeroes the key as well
        kqr[q][t] = rr * gz;
#else
        kql[q][t] = l;
        kqr[q][t] = rr;
#endif
      }
#ifdef CYPHERDJ_MUTATION_ARR_RET_NACH_PM_FADER
      ret_.ein_l(r)[t] = l;   // error case: the return output is added after the PM fader (collected here, added below)
      ret_.ein_r(r)[t] = rr;
#else
      rpm_l[t] += l * gz;
      rpm_r[t] += rr * gz;
      if (rfl) {
        rfl[t] += l * gz;
        rfr[t] += rr * gz;
      }
#endif
      sp = std::max(sp, std::max(std::fabs(l), std::fabs(rr)));
    }
    if (nkp) ins_.fertig(ARR_SCHL_RET, ARR_SCHL_PRE, r + 1, m);
    if (nkq) ins_.fertig(ARR_SCHL_RET, ARR_SCHL_POST, r + 1, m);
    if ((abg_pre && !vorgemischt) || abg_post) abg_ernte(abg_l_, abg_r_, m);
    if (ret_sep) {
      pdc_.verzoegere(PDC_PM_RET0 + r, d_ret, rpm_l, rpm_r, m);
      for (int t = 0; t < m; ++t) {
        pm_l_[t] += rpm_l[t];
        pm_r_[t] += rpm_r[t];
      }
    } else if (rfl) {
      pdc_.verzoegere(PDC_PM_RET0 + r, 0, rfl, rfr, m);   // feed only (see above)
    }
    ms_gain_[s] = g_ms;
    spitze_[s] = sp;
    if (az == 0.0f && ag == 0.0f) ret_.schlafen(r);   // hall off and faded: no tail may hang on for later
    if (!dd && dg == 0.0f) ret_.schlafen(r);          // the return is gone (P9, P15): state to zero after the fade
  }
}

}  // namespace cdj
