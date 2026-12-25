// Arrangement::mischen, phase one (Z-plan W2-K2, moved out of arr_output.cpp): one track strip per call, in the order of snap_->spur_ordnung.
// Its insert chain, the delay compensation, the DJ filter or colour FX, the 3-band isolator, the monitor join, the pfl into the cue sum, then the fader loop
// (fader, pan, mute/solo fade, target blend, sends into the returns, post keys, the post tap) and the second pass of the beat FX and the fx/3 share.
// Real-time: runs in the audio callback, no allocation, no lock. The block state it reads is MischLage (arr_mischen_intern.h), set up by mischen().
#include <algorithm>
#include <cmath>

#include "arr_gain_intern.h"
#include "arr_mischen_intern.h"
#include "cypherdj/arrangement.h"

namespace cdj {

namespace {

// The fader loop of a strip whose gains stand still over the block: the products and sums of the sample loop in mischen_spur in the same order, so the result is
// bit-equal, without a branch per sample (the compiler runs it four samples wide). Most of the 128 strips take this way in most blocks.
void summe_fest(const float* bl, const float* br, int m, float lin, float gl, float gr, float g_ms, float gz, float* zl, float* zr) {
  for (int t = 0; t < m; ++t) zl[t] += bl[t] * lin * gl * g_ms * gz;
  for (int t = 0; t < m; ++t) zr[t] += br[t] * lin * gr * g_ms * gz;
}

float spitze_fest(const float* bl, const float* br, int m, float lin, float gl, float gr, float g_ms, float sp) {
  constexpr int B = 8;
  float a[B];
  for (int k = 0; k < B; ++k) a[k] = sp;
  int t = 0;
  for (; t + B <= m; t += B)
    for (int k = 0; k < B; ++k) {
      const float l = std::fabs(bl[t + k] * lin * gl * g_ms), r = std::fabs(br[t + k] * lin * gr * g_ms);
      const float x = l < r ? r : l;
      a[k] = a[k] < x ? x : a[k];
    }
  for (int k = 0; k < B; ++k) sp = std::max(sp, a[k]);
  for (; t < m; ++t) sp = std::max(sp, std::max(std::fabs(bl[t] * lin * gl * g_ms), std::fabs(br[t] * lin * gr * g_ms)));
  return sp;
}

// One send of such a strip. The blend between post and pre is monotonous over the block: equal ends are a constant.
template <class PrePost>
void send_fest(const float* b, int m, float lin, float g, float g_ms, float k_lin, const float* gb, float gs, const float* pre, PrePost pp, float* ein) {
  const bool nur_post = pre[0] <= 0.0f && pre[m - 1] <= 0.0f, nur_pre = pre[0] >= 1.0f && pre[m - 1] >= 1.0f;
  if (nur_post && gb) {
    for (int t = 0; t < m; ++t) ein[t] += b[t] * lin * g * g_ms * (k_lin * gb[t] * gs);
  } else if (nur_post) {
    const float k = k_lin * 1.0f * gs;
    for (int t = 0; t < m; ++t) ein[t] += b[t] * lin * g * g_ms * k;
  } else if (nur_pre && gb) {
    for (int t = 0; t < m; ++t) ein[t] += b[t] * g_ms * (k_lin * gb[t] * gs);
  } else if (nur_pre) {
    const float k = k_lin * 1.0f * gs;
    for (int t = 0; t < m; ++t) ein[t] += b[t] * g_ms * k;
  } else {
    for (int t = 0; t < m; ++t) ein[t] += pp(b[t] * lin * g * g_ms, b[t] * g_ms, pre[t]) * (k_lin * (gb ? gb[t] : 1.0f) * gs);
  }
}

}  // namespace

void Arrangement::mischen_spur(const MischLage& L, int i) {
  const int m = L.m;
  const bool solo_vl = L.solo_vl, solo_fest = L.solo_fest;
  const bool* vsolo_fest = L.vsolo_fest;
  const float* const* gsend = L.gsend;
  if (ins_.hat(i) && !kette_einheit_.test(i)) {   // strand 12 B2: a track of kette_einheit_ ran its chain in its unit
    ins_.kette(i, snap_ ? &snap_->kette[i] : nullptr, bus_l_[i], bus_r_[i], m);
  }
  // 1.10 slice 4b T13: the track is aligned with the track of the longest chain (arrival T_trk); its sends are taken from the aligned signal
  pdc_.verzoegere(PDC_SPUR0 + i, L.pd(PDC_SPUR0 + i), bus_l_[i], bus_r_[i], m);   // plan 1.11: also with d = 0, the ring is fed so that a later swap has the history
  // Loop deck K7b: the DJ filter of the track (spur/<n>/filter, -1 low-pass .. +1 high-pass), behind the chain and the delay compensation, in front of the monitor join and the fader loop.
  // The value is read per sample like the fader (a lane or a stellwerk course in vl, else the base value). Skipped while it is 0 over the whole block and the filter holds no state:
  // that is bit-equal to running it (DjFilter is exactly dry at k = 0). Scratch is a member: no allocation, no lock.
  // Loop lane strip K2: while the colour art is not FILTER the same value drives the track's ColorFx instead of the DjFilter, with the per-sample k the DjFilter would get (cell envelopes included), the
  // switching of the mixer's Kanalzug: an art change clears the states of the instance (and of the DjFilter when it comes from FILTER), the dead zone |k| < 0.05 is bit-dry unless a tail runs, and an idle
  // track (dead zone over the whole block, no tail, states clear) skips the work. With the art FILTER nothing of this runs and the DjFilter path below is what it was.
  {
    const Wert fi = wert_ueber(i, ARR_F_FILTER);   // S1b K5: a cell envelope wins over the knob
    // Colour type per track (spur/<n>/color/art): an own type 0..5 wins over the global one, -1 follows it. A course hands its last sample once per block.
    if (col_eigen_vl_[i]) {
      if (m > 0) col_eigen_[i] = col_eigen_vl_[i][m - 1];
      col_eigen_vl_[i] = nullptr;
    }
    const int eigen = col_eigen_[i] == col_eigen_[i] ? static_cast<int>(std::lround(col_eigen_[i])) : -1;
    const int art_i = eigen >= 0 ? (eigen <= cypherdj::dsp::kColorArtMax ? eigen : 0) : col_art_;
    if (art_i != col_lage_[i]) {   // the art changed since this track last ran its filter stage
      if (col_lage_[i] == 0) filt_[i].leeren();
      col_[i].setze(art_i, col_param_, col_spb_);   // an art change clears the instance (back to FILTER: idle, nothing runs)
      if (art_i == 0) col_[i].leeren();
      col_lage_[i] = static_cast<int8_t>(art_i);
    }
    if (art_i != 0) {
      double kmax = 0.0;
      if (fi.vl) {
        for (int t = 0; t < m; ++t) {
          const float v = fi.vl[t];
          const double k = v != v ? 0.0 : std::min(1.0, std::max(-1.0, static_cast<double>(v)));
          filt_k_[t] = k;
          kmax = std::max(kmax, std::fabs(k));
        }
      } else {
        const double k = fi.w != fi.w ? 0.0 : std::min(1.0, std::max(-1.0, static_cast<double>(fi.w)));
        std::fill(filt_k_, filt_k_ + m, k);
        kmax = std::fabs(k);
      }
      if (!col_[i].ruhig(kmax)) {
        col_[i].setze(art_i, col_param_, col_spb_);
        col_[i].verarbeite(bus_l_[i], bus_r_[i], m, filt_k_);
      }
    } else {
    bool alle_null = !fi.vl && fi.w == 0.0f;
    if (!alle_null || !filt_[i].leer()) {
      if (fi.vl) {
        alle_null = true;
        for (int t = 0; t < m; ++t) {
          const float v = fi.vl[t];
          const double k = v != v ? 0.0 : std::min(1.0, std::max(-1.0, static_cast<double>(v)));   // NaN is centre, the range is -1..+1
          filt_k_[t] = k;
          if (k != 0.0) alle_null = false;
        }
      } else {
        const double k = fi.w != fi.w ? 0.0 : std::min(1.0, std::max(-1.0, static_cast<double>(fi.w)));
        std::fill(filt_k_, filt_k_ + m, k);
        alle_null = k == 0.0;
      }
      if (!alle_null || !filt_[i].leer()) {
        filt_[i].verarbeite(bus_l_[i], bus_r_[i], m, filt_k_);
        filt_[i].abschneiden(1e-300);   // as Kanalzug does: a decayed state becomes exactly 0, so a silent track at k = 0 skips the filter again
      }
    }
    }
  }
  // Loop deck channel strip KZ2: the 3-band isolator of the track (spur/<n>/eq/{tief,mitte,hoch}, dB per sample from ARR_F_EQ0 + 0..2), directly behind the DJ filter. While all three bands are
  // 0 dB (no course, base 0) the track is in bypass and nothing runs: bit-equal. An LR8 split summed at unity is an allpass, not the identity, so entering and leaving the processed state
  // crossfade dry <-> wet over ARR_NAHT samples; after leaving the isolator is cleared. No allocation, no lock: the isolators are heap objects of the constructor, the scratch is a member.
  {
    bool neutral = true;
    for (int b = 0; b < 3; ++b) {
      const Wert& fb = w_[i][ARR_F_EQ0 + b];
      if (fb.vl) {
        for (int t = 0; t < m; ++t) {
          const float v = fb.vl[t];
          if (v != v || v == 0.0f) continue;
          neutral = false;
          break;
        }
      } else if (fb.w == fb.w && fb.w != 0.0f) {
        neutral = false;
      }
      const Wert& fk = w_[i][ARR_F_KILL0 + b];   // container core K7: a kill is not neutral while it is above 0 (anywhere in the block)
      if (fk.vl) {
        for (int t = 0; t < m; ++t) {
          const float v = fk.vl[t];
          if (v != v || v <= 0.0f) continue;
          neutral = false;
          break;
        }
      } else if (fk.w == fk.w && fk.w > 0.0f) {
        neutral = false;
      }
    }
    uint8_t lage = iso_lage_[i];
    if (lage == 0 && !neutral) { lage = 1; iso_blende_[i] = 0; }
    else if (lage == 3 && !neutral) lage = 1;                         // back from the current share, no jump
    else if ((lage == 1 || lage == 2) && neutral) lage = 3;           // a share of ARR_NAHT (running) or the current one (entering) falls to dry
    if (lage != 0) {
      for (int b = 0; b < 3; ++b) {   // gains per sample: NaN is 0 dB, the range is -200..+6; db_lin gives exactly 0 for a kill
        const Wert& fb = w_[i][ARR_F_EQ0 + b];
        if (fb.vl) {
          for (int t = 0; t < m; ++t) {
            const float v = fb.vl[t];
            iso_g_[b][t] = db_lin(v != v ? 0.0f : std::min(6.0f, std::max(-200.0f, v)));
          }
        } else {
          std::fill(iso_g_[b], iso_g_[b] + m, db_lin(fb.w != fb.w ? 0.0f : std::min(6.0f, std::max(-200.0f, fb.w))));
        }
        // Container core K7: the kill (spur/<n>/kill/<band>, 0/1) scales the band gain by (1 - kill), as Kanalzug does; the eq value itself is never touched, so the stored eq returns on release.
        const Wert& fk = w_[i][ARR_F_KILL0 + b];
        if (fk.vl) {
          for (int t = 0; t < m; ++t) {
            const float v = fk.vl[t];
            iso_g_[b][t] *= 1.0f - (v != v ? 0.0f : std::min(1.0f, std::max(0.0f, v)));
          }
        } else if (fk.w == fk.w && fk.w > 0.0f) {
          const float k = 1.0f - std::min(1.0f, fk.w);
          for (int t = 0; t < m; ++t) iso_g_[b][t] *= k;
        }
      }
      const bool blende = lage != 2 || iso_blende_[i] < ARR_NAHT;
      if (blende) {
        std::copy(bus_l_[i], bus_l_[i] + m, iso_trocken_l_);
        std::copy(bus_r_[i], bus_r_[i] + m, iso_trocken_r_);
      }
      iso_[i].verarbeite(bus_l_[i], bus_r_[i], bus_l_[i], bus_r_[i], m, iso_g_[0], iso_g_[1], iso_g_[2]);
      if (blende) {
        int u = iso_blende_[i];
        const int schritt = lage == 3 ? -1 : 1;
        for (int t = 0; t < m; ++t) {
          u = std::min(ARR_NAHT, std::max(0, u + schritt));
          const float a = static_cast<float>(u) / static_cast<float>(ARR_NAHT);   // the wet share
          bus_l_[i][t] = iso_trocken_l_[t] + (bus_l_[i][t] - iso_trocken_l_[t]) * a;
          bus_r_[i][t] = iso_trocken_r_[t] + (bus_r_[i][t] - iso_trocken_r_[t]) * a;
        }
        iso_blende_[i] = static_cast<int16_t>(u);
      }
      iso_[i].abschneiden(1e-300);
      if (lage == 1 && iso_blende_[i] >= ARR_NAHT) lage = 2;
      else if (lage == 3 && iso_blende_[i] <= 0) {   // dry again: clear the state and fall back to bypass
        iso_[i].leeren();
        lage = 0;
      }
    }
    iso_lage_[i] = lage;
  }
  // 1.8 T1 (slice 3b-lite): the dry monitor of an external input joins the track here, after the chain and the delay (no latency of the chains), before the fader loop below
  if (mon_[i].klingt) monitor_spur_addieren(i, m, bus_l_[i], bus_r_[i]);
  // Container core K7: the track pfl (spur/<n>/pfl, rides on the cue field) puts the track signal as it stands here (behind trim, chain, filter, EQ and kill, in front of fader, pan and the mute fade, like the
  // group cue and the PFL of a container strip) into the cue sum; the master path is not touched. With the row at 0 nothing is written: the cue bus stays bit-identical.
  if (cue_l_ && cue_r_) {
    const Wert& pf = w_[i][ARR_F_CUE];
    if (pf.vl) {
      for (int t = 0; t < m; ++t)
        if (pf.vl[t] >= 0.5f) {
          cue_l_[t] += bus_l_[i][t];
          cue_r_[t] += bus_r_[i][t];
        }
    } else if (pf.w >= 0.5f) {
      for (int t = 0; t < m; ++t) {
        cue_l_[t] += bus_l_[i][t];
        cue_r_[t] += bus_r_[i][t];
      }
    }
  }
  // 1. Spuren → Ziel (the fader loop of the track just processed)
  const Wert& fa = w_[i][0];
  const Wert& pa = w_[i][1];
  const Wert& mu = w_[i][2];
  const Wert& so = w_[i][3];
  float lin = db_lin(fa.w), gl = 0.0f, gr = 0.0f;
  constexpr bool fader_schon = false;
  balance_gain(pa.w, gl, gr);   // the pan law of every strip of the arrangement (tracks, groups, returns): centre 0 dB
  float sp = spitze_[i];
  float g_ms = ms_gain_[i];
  const float* bl = bus_l_[i];
  const float* br = bus_r_[i];
  const int zg = ziel_[i];
  float* zl = zg == 0 ? pm_l_ : grp_l_[zg - 1];
  float* zr = zg == 0 ? pm_r_ : grp_r_[zg - 1];
  const bool* gso_t = zg > 0 && solo_vl ? vsolo_t_[zg - 1] : nullptr;   // solo of the group or of an ancestor: the track plays along
  const bool gso_f = zg > 0 && !solo_vl && vsolo_fest[zg - 1];
  float zw = ziel_w_[i];
  bool blende = zw < 1.0f;
  float* al = nullptr;
  float* ar = nullptr;
  if (blende) {
    const int za = ziel_alt_[i];
    al = za == 0 ? pm_l_ : grp_l_[za - 1];
    ar = za == 0 ? pm_r_ : grp_r_[za - 1];
  }
  const int dj_k = snap_ && snap_->spur[i].ausgang > 0 ? L.top_dj(snap_->spur[i].ausgang) : 0;   // the DJ channel the track's top group leads into (0 = none)
  MischSend sd[ARR_RETURNS];
  const int n_sends = sends_bereiten(L, i, sd, dj_k);
  // Loop lane strip K3: the track's beat FX instances (spur/<n>/fx/1, /2). A row switch opens or closes the input of the instance of the track's pool slot (Mixer::fx_zuweisung_setze); an instance that is open
  // or still ringing takes the track's signal after fader, pan and mute/solo fade, FX 1 then FX 2 in series, before it goes into the target. Nothing of this runs for an idle lane: bit-equal.
  const int fx_s = fx_slot_[i];
  bool fx_weg = false;
  if (fx_s >= 0) {
    for (int u = 0; u < ARR_FX_EINHEITEN; ++u) {
      const Wert& fw = w_[i][ARR_F_FX0 + u];
      const bool auf = (fw.vl ? fw.vl[m - 1] : fw.w) >= 0.5f;
      cdj::BeatFx& b = fx_pool_[u * ARR_FX_POOL + fx_s];
      if (auf != fx_auf_[u][fx_s]) {
        fx_auf_[u][fx_s] = auf;
        b.setze(fx_art_[u], fx_beats_[u], fx_wet_[u], fx_p1_[u], fx_an_[u] && auf);
      }
      fx_weg = fx_weg || b.klingt();
    }
  }
  // Loop lane strip K4: spur/<n>/fx/3 with a graph on fx/3 sends what the track adds into its target into the fx/3 bus input instead (scaled by the container strip in the core); assign and release blend over
  // ARR_FX3_BLENDE samples (S-curve, as Mixer::fx3_zuweisung_setze). A track that does not lead into a DJ channel, or without a graph on fx/3, stays on its normal path: never silent.
  const bool fx3_kann = dj_k > 0 && !dj_master_ && dj_fx3_l_[dj_k - 1] && dj_fx3_r_[dj_k - 1] && dj_aus_l_[dj_k - 1];
  {
    const Wert& f3 = w_[i][ARR_F_FX0 + 2];
    const bool wunsch = fx3_kann && fx3_graph_ && (f3.vl ? f3.vl[m - 1] : f3.w) >= 0.5f;
    if (!fx3_kann) {
      fx3_gew_[i] = fx3_von_[i] = 0.0f;
      fx3_rest_[i] = 0;
      fx3_zuw_[i] = false;
    } else if (wunsch != fx3_zuw_[i]) {
      fx3_von_[i] = fx3_gew_[i];   // continue from the weight reached, also when a blend is interrupted
      fx3_zuw_[i] = wunsch;
      fx3_rest_[i] = ARR_FX3_BLENDE;
    }
  }
  const bool fx3 = fx3_kann && (fx3_zuw_[i] || fx3_gew_[i] > 0.0f || fx3_rest_[i] > 0);
  // Strudel machine W2-G: the stream send share of a strom track (kit streams with room / delay). It takes the very gains of the dry stream in the loop below and is added into the DJ pair after the loop. A track
  // that does not lead into a DJ channel, or a stream without a share in this block, does nothing here: the dry path and the diversion stay bit-identical.
  unsigned rk = 0;
  const float* rq[ARR_RACK_SENDS][2] = {};
  if (senke_strom_ && dj_k > 0 && !dj_master_ && dj_aus_l_[dj_k - 1]) {
    for (int q = 0; q < ARR_RACK_SENDS; ++q) {
      rq[q][0] = senke_strom_->send(i, q, 0);
      rq[q][1] = senke_strom_->send(i, q, 1);
      if (rq[q][0] && rq[q][1] && rack_.l[dj_k - 1][q] && rack_.r[dj_k - 1][q]) rk |= 1u << q;
    }
  }
  const bool puffer = fx_weg || fx3;   // what goes into the target is held back for the second pass after this loop
  const float* gbl = zg > 0 ? gsend[zg - 1] : nullptr;   // fade of the target group and of its ancestors: a muted group silences the sends of its members too
  float* kpl[ARR_INS_SCHL + SCOPE_SLOTS];   // structural post keys (slice 5 U1): the key buffers of the stages listening to the post of this track, mostly none
  float* kpr[ARR_INS_SCHL + SCOPE_SLOTS];
  const int nk = ins_.post_ziele(i, kpl, kpr);
  const int nc = nk + (scope_on() ? scope_->targets(CDJ_SCOPE_TRACK, i + 1, SCOPE_POST, kpl + nk, kpr + nk) : 0);   // plus the live tap at the same point
  // 1.10 T9: render-only key mask. Live nur_schl_ is false: one branch per strip and block, the gains stay 1.0f (x * 1.0f is bit-equal)
  const float gz = nur_schl_ && (nur_ziel_aus_[i] || (trocken_aus_ && zg == 0)) ? 0.0f : 1.0f, gs = nur_schl_ && nur_sends_aus_[i] ? 0.0f : 1.0f;   // T10: dry-out too
  const bool abg_post = abg_ && abg_->art == 0 && abg_->punkt == 1 && abg_->nr == i + 1;   // 1.10 slice 7: the tap of this track's post, mostly none
  bool fest = m > 0 && !fa.vl && !pa.vl && !mu.vl && !so.vl && !solo_vl && !blende && !puffer && !rk && nc == 0 && !abg_post;
  if (fest) {   // the mute/solo fade stands on its target
    const bool solo = so.w >= 0.5f;
    fest = g_ms == ((mu.w >= 0.5f || (solo_fest && !solo && !gso_f)) ? 0.0f : 1.0f);
  }
  for (int q = 0; fest && n_sends && q < ARR_RETURNS; ++q) fest = !sd[q].aktiv || (!sd[q].rampe && !sd[q].vl);
  if (fest) {
    summe_fest(bl, br, m, lin, gl, gr, g_ms, gz, zl, zr);
    sp = spitze_fest(bl, br, m, lin, gl, gr, g_ms, sp);
    for (int q = 0; n_sends && q < ARR_RETURNS; ++q) {
      if (!sd[q].aktiv) continue;
      send_fest(bl, m, lin, gl, g_ms, sd[q].lin, gbl, gs, ret_pre_t_[q], MischLage::pre_post, ret_.ein_l(q));
      send_fest(br, m, lin, gr, g_ms, sd[q].lin, gbl, gs, ret_pre_t_[q], MischLage::pre_post, ret_.ein_r(q));
    }
  }
  for (int t = fest ? m : 0; t < m; ++t) {
    if (!fader_schon && fa.vl && (t == 0 || fa.vl[t] != fa.vl[t - 1])) lin = db_lin(fa.vl[t]);   // the same value gives the same gain: pow only on a change
    if (pa.vl && (t == 0 || pa.vl[t] != pa.vl[t - 1])) balance_gain(pa.vl[t], gl, gr);   // the same pan gives the same gains: computed only on a change (E8)
    const bool solo_irgendwo = solo_vl ? solo_t_[t] : solo_fest;
    const bool stumm = (mu.vl ? mu.vl[t] : mu.w) >= 0.5f;
    const bool solo = (so.vl ? so.vl[t] : so.w) >= 0.5f;
    const bool gruppe_solo = gso_t ? gso_t[t] : gso_f;
    const float ziel = (stumm || (solo_irgendwo && !solo && !gruppe_solo)) ? 0.0f : 1.0f;
    if (g_ms < ziel) g_ms = std::min(ziel, g_ms + 1.0f / ARR_STUMM_BLENDE);
    else if (g_ms > ziel) g_ms = std::max(ziel, g_ms - 1.0f / ARR_STUMM_BLENDE);
    const float l = bl[t] * lin * gl * g_ms;
    const float r = br[t] * lin * gr * g_ms;
    if (abg_post) {   // tap, track post: the same sample the track sends on (the monitor joined the bus before this loop, so it is part of it)
      abg_l_[t] = l;
      abg_r_[t] = r;
    }
    for (int q = 0; q < nc; ++q) {   // the capture point of the track post: what the track sends on to its target after fader, pan and mute/solo fade
      kpl[q][t] = l;
      kpr[q][t] = r;
    }
    if (rk) {   // W2-G: the same factors as the dry (fader, pan, mute/solo fade), applied to the send share of the stream
      for (int q = 0; q < ARR_RACK_SENDS; ++q)
        if (rk & (1u << q)) {
          rack_.x_l[q][t] = rq[q][0][t] * lin * gl * g_ms;
          rack_.x_r[q][t] = rq[q][1][t] * lin * gr * g_ms;
        }
    }
    const float lz = l * gz, rz = r * gz;   // what the track adds into its target (the key above is taken before the mask)
    if (puffer) {   // loop lane strip K3/K4: held back, the second pass below runs the fx chain and splits off the fx/3 share (the target blend advances as in the cases below)
      if (blende) {
        zw = std::min(1.0f, zw + 1.0f / ARR_ZIEL_BLENDE);
        blende = zw < 1.0f;
      }
      fxs_l_[t] = lz;
      fxs_r_[t] = rz;
      fxs_zw_[t] = zw;
    } else if (!blende) {
      zl[t] += lz;
      zr[t] += rz;
    } else {
      zw = std::min(1.0f, zw + 1.0f / ARR_ZIEL_BLENDE);
      al[t] += lz * (1.0f - zw);
      ar[t] += rz * (1.0f - zw);
      zl[t] += lz * zw;
      zr[t] += rz * zw;
      blende = zw < 1.0f;
    }
    if (n_sends) {   // post fader, pan and mute/solo of the track (P5), times the fade of its group (P14)
      const float gb = gbl ? gbl[t] : 1.0f;
      // pre tap: the chain output times the mute/solo fade, without fader and pan (spec D6)
      const float pl = bl[t] * g_ms, pr = br[t] * g_ms;
      const float sl = l, sr = r;
      for (int q = 0; q < ARR_RETURNS; ++q) {
        if (!sd[q].aktiv) continue;
        if (sd[q].rampe) {   // send lane: part one over [0, ts), after a loop seam part two
          const MischSend& z = sd[q];
          sd[q].lin = t < z.ts ? z.a0 + (z.b0 - z.a0) * static_cast<float>(t + 1) / static_cast<float>(z.ts)
                               : z.a1 + (z.b1 - z.a1) * static_cast<float>(t - z.ts) / static_cast<float>(std::max(1, z.m - 1 - z.ts));
        } else if (sd[q].vl && (t == 0 || sd[q].vl[t] != sd[q].vl[t - 1])) {
          sd[q].lin = db_lin(sd[q].vl[t]);
        }
        const float k = sd[q].lin * gb * gs;
        ret_.ein_l(q)[t] += L.pre_post(sl, pl, ret_pre_t_[q][t]) * k;
        ret_.ein_r(q)[t] += L.pre_post(sr, pr, ret_pre_t_[q][t]) * k;
      }
    }
    sp = std::max(sp, std::max(std::fabs(l), std::fabs(r)));
  }
  if (puffer) {   // loop lane strip K3/K4: the second pass of the target add
    if (fx_weg) {
      for (int u = 0; u < ARR_FX_EINHEITEN; ++u) {   // FX 1 then FX 2, in series, in place (the Mixer's fx_kette)
        cdj::BeatFx& b = fx_pool_[u * ARR_FX_POOL + fx_s];
        if (b.klingt()) b.block(fxs_l_, fxs_r_, m, fx_beat0_, fx_bps_);
      }
    }
    float* d3l = fx3 ? dj_fx3_l_[dj_k - 1] : nullptr;
    float* d3r = fx3 ? dj_fx3_r_[dj_k - 1] : nullptr;
    // FX 3 is a post-fader send of the track's group (decision 2026-11-23): the diverted portion is multiplied by the fader gain and the mute/solo fade of the group and of every enclosing
    // group, exactly the values the group loop applies to its own sum in this block (fader per sample as there, gsend = the product of the fades). No new smoothing; the group's inserts
    // and balance do not act on the send. The chain of enclosing groups is walked on the stack, nothing is allocated.
    const Wert* g3f[ARR_GRUPPEN];
    float g3l[ARR_GRUPPEN];
    int g3n = 0;
    const float* g3b = nullptr;
    if (fx3 && zg > 0) {
      g3b = gsend[zg - 1];
      for (int e = zg - 1; e >= 0 && g3n < ARR_GRUPPEN; e = gziel_[e] - 1) {
        g3f[g3n] = &w_[ARR_SPUREN + e][0];
        g3l[g3n] = db_lin(g3f[g3n]->w);
        ++g3n;
      }
    }
    if (fx3) dj_fx3_da_[dj_k - 1] = true;
    for (int t = 0; t < m; ++t) {
      float nl = fxs_l_[t], nr = fxs_r_[t];
      if (fx3) {
        float a = fx3_zuw_[i] ? 1.0f : 0.0f;
        if (fx3_rest_[i] > 0) {
          const float v = 1.0f - static_cast<float>(fx3_rest_[i]) / ARR_FX3_BLENDE;
          a = fx3_von_[i] + (a - fx3_von_[i]) * (v * v * (3.0f - 2.0f * v));
          --fx3_rest_[i];
        }
        fx3_gew_[i] = a;
        float gk = 1.0f;   // the group gain of the send: fader of the group and its ancestors times the fade product
        if (g3b) {
          gk = g3b[t];
          for (int q = 0; q < g3n; ++q) {
            if (g3f[q]->vl) g3l[q] = db_lin(g3f[q]->vl[t]);
            gk *= g3l[q];
          }
        }
        d3l[t] += nl * a * gk;
        d3r[t] += nr * a * gk;
        nl *= 1.0f - a;
        nr *= 1.0f - a;
      }
      if (!al) {
        zl[t] += nl;
        zr[t] += nr;
      } else {
        const float w1 = fxs_zw_[t];
        al[t] += nl * (1.0f - w1);
        ar[t] += nr * (1.0f - w1);
        zl[t] += nl * w1;
        zr[t] += nr * w1;
      }
    }
  }
  if (rk) rack_teilen(zg, gbl, dj_k, m, rk);   // W2-G: the group chain of the share and the add into the DJ pair
  ms_gain_[i] = g_ms;
  spitze_[i] = sp;
  ziel_w_[i] = zw;
  if (nk) ins_.post_fertig(i, m);
  if (abg_post) abg_ernte(abg_l_, abg_r_, m);
}

}  // namespace cdj
