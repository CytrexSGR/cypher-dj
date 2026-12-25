// Mixer (mixer.h): channel dynamics: bus limiter, compressor, utility, gate, multiband (moved verbatim from mixer.cpp).
#include "mixer_intern.h"
#include "cypherdj/cypher_bk_ffi.h"
#include <cypherdj/dsp/denormal.h>

#include <algorithm>
#include <cmath>
#include <cstring>

namespace cdj {

// 1.15 A5b: the channel limiter. Built here, once, while the callback is stopped; L comes from the limiter object (the four are identical).
void Mixer::setze_kanal_limiter(double vorhalt_ms, bool echtspitze) {
  for (int b = 0; b < MIX_BUSSE; ++b) {
    lim_[b].reset();
    lim_lief_[b] = false;
    lim_pos_[b] = lim_warm_[b] = 0;
    lim_decke_[b] = lim_abkl_[b] = NAN;
    lim_red_[b].store(0.0f, std::memory_order_relaxed);
  }
  if (!(vorhalt_ms > 0.0)) {   // 0 (the default): nothing built, L = 0, the old paths
    setze_kanal_latenz(0);
    return;
  }
  dsp::KanalLimiterEinstellung e;
  e.vorhalt_ms = static_cast<float>(vorhalt_ms);
  e.echtspitze = echtspitze;
  for (auto& l : lim_) l = std::make_unique<dsp::KanalLimiter>(dsp::kAbtastrate, e);
  setze_kanal_latenz(lim_[0]->latenz_samples());
}

float Mixer::kanal_limiter_reduktion_db(int bus) const {
  if (bus < 0 || bus >= MIX_BUSSE) return 0.0f;
  return lim_red_[bus].load(std::memory_order_relaxed);
}

void Mixer::lim_zuruecksetzen(int b) noexcept {
  if (lim_[b]) lim_[b]->leeren();
  lim_lief_[b] = false;
  lim_pos_[b] = lim_warm_[b] = 0;
  lim_red_[b].store(0.0f, std::memory_order_relaxed);
}

// Limiter of bus k after its delay line: (ein_l, ein_r) is the undelayed bus signal, (l, r) the delayed one (the dry signal of the crossfade).
// The object is called while the switch is on or the crossfade (480 samples, S-curve, D7) is still open; when the fade-out ends it is reset and not
// called any more (D6). After a start it runs unheard for L samples (its own delay must fill first, else the crossfade would fade in silence).
void Mixer::lim_block(int k, int n, bool an, const float* ein_l, const float* ein_r, float* l, float* r) {
  const int b = k - MIX_QUELLEN;
  dsp::KanalLimiter* lim = lim_[b].get();
  if (!lim_lief_[b]) {
    lim_lief_[b] = true;
    lim_warm_[b] = kanal_latenz_;
    lim_pos_[b] = 0;
  }
  const float decke = wz_wert(k, V_LIM + LM_DECKE, n), abkl = wz_wert(k, V_LIM + LM_ABKLINGEN, n);
  if (decke != lim_decke_[b]) {
    lim->setze_decke_db(decke);
    lim_decke_[b] = decke;
  }
  if (abkl != lim_abkl_[b]) {
    lim->setze_abklingen_ms(abkl);
    lim_abkl_[b] = abkl;
  }
  constexpr int BL = LIM_BLENDE_SAMPLES;
  int& pos = lim_pos_[b];
  int& warm = lim_warm_[b];
  if (an && warm == 0 && pos == BL && BL > 0) {
    lim->verarbeite(ein_l, ein_r, l, r, n);   // fully in: straight into the bus output
  } else {
    lim->verarbeite(ein_l, ein_r, lim_aus_l_, lim_aus_r_, n);
    for (int i = 0; i < n; ++i) {
      float w;
      if (warm > 0) {
        --warm;
        w = 0.0f;
      } else if (BL == 0) {
        w = an ? 1.0f : 0.0f;
        pos = an ? 1 : 0;
      } else {
        if (an) {
          if (pos < BL) ++pos;
        } else if (pos > 0) {
          --pos;
        }
        w = s_kurve(static_cast<float>(pos) / static_cast<float>(BL));
      }
      if (w >= 1.0f) {
        l[i] = lim_aus_l_[i];
        r[i] = lim_aus_r_[i];
      } else {
        l[i] += w * (lim_aus_l_[i] - l[i]);
        r[i] += w * (lim_aus_r_[i] - r[i]);
      }
    }
  }
  const float red = -lim->groesste_absenkung_db();   // since the last call = this block; resets
  lim_red_[b].store(an && warm == 0 ? red : 0.0f, std::memory_order_relaxed);   // not audible yet (warm-up) counts as 0
  if (!an && pos == 0) {   // switched off and faded out (or never heard): reset, not called any more
    lim_zuruecksetzen(b);
  }
}

// Switching the strip compressor or the gate fades over STUFE_BLENDE_SAMPLES (S-curve) between the dry tap, kept in mb_tr_ (free here: the multiband
// runs on the buses, after the stages of its strip), and the processed one in l, r. `an` false fades out; at pos 0 the samples are the dry ones exactly.
void Mixer::stufe_blende(int n, bool an, int& pos, float* l, float* r) noexcept {
  for (int i = 0; i < n; ++i) {
    if (an) {
      if (pos < STUFE_BLENDE_SAMPLES) ++pos;
    } else if (pos > 0) {
      --pos;
    }
    const float w = s_kurve(static_cast<float>(pos) / static_cast<float>(STUFE_BLENDE_SAMPLES));
    l[i] = mb_tr_l_[i] + w * (l[i] - mb_tr_l_[i]);
    r[i] = mb_tr_r_[i] + w * (r[i] - mb_tr_r_[i]);
  }
}

// Kompressor des Quellkanals k auf dem Abgriff (nach EQ/Filter, vor dem Fader); Werte am Blockende wie duck/*, das Knie
// fest 6 dB, kein Sidechain im Kern
void Mixer::komp_block(int k, int n, bool an) {
  const bool blende = !(an && komp_pos_[k] == STUFE_BLENDE_SAMPLES);
  if (blende) {
    std::memcpy(mb_tr_l_, kz_[k]->abgriff_schreibbar(0), sizeof(float) * static_cast<size_t>(n));
    std::memcpy(mb_tr_r_, kz_[k]->abgriff_schreibbar(1), sizeof(float) * static_cast<size_t>(n));
  }
  const Wert* w = komp_w_[k];
  CypherKompEinstellung e{w[1].w, w[2].w, 6.0, w[3].w, w[4].w, w[5].w, w[6].w, 0.0};
  komp_[k]->setze(e);
  // Sidechain (komp/sc): Schlüssel ist der Eingang des Quellkanals (vor Trim und EQ); er liegt für alle Kanäle schon vor,
  // ehe die Kanalschleife läuft, also ohne Verzug, gleich in welcher Reihenfolge die Kanäle gerechnet werden
  const int sc = ganz(w[7].w) - 1;
  // T9: the peak of max(|l|, |r|) of the tap before and after the compressor, folded into the peak since the last reading (a non-finite sample is ignored)
  auto spitze = [n](const float* l, const float* r, float p) {
    for (int t = 0; t < n; ++t) {
      const float a = std::fabs(l[t]), b = std::fabs(r[t]);
      const float v = a > b ? a : b;
      if (v > p && v < 1e9f) p = v;
    }
    return p;
  };
  komp_ein_[k].store(spitze(kz_[k]->abgriff_schreibbar(0), kz_[k]->abgriff_schreibbar(1), komp_ein_[k].load(std::memory_order_relaxed)), std::memory_order_relaxed);
  if (sc >= 0 && sc < MIX_QUELLEN && sc != k)
    komp_[k]->block_sc(kz_[k]->abgriff_schreibbar(0), kz_[k]->abgriff_schreibbar(1), ein_l_[sc], ein_r_[sc], n);
  else
    komp_[k]->block(kz_[k]->abgriff_schreibbar(0), kz_[k]->abgriff_schreibbar(1), n);
  if (blende) stufe_blende(n, an, komp_pos_[k], kz_[k]->abgriff_schreibbar(0), kz_[k]->abgriff_schreibbar(1));
  komp_aus_[k].store(spitze(kz_[k]->abgriff_schreibbar(0), kz_[k]->abgriff_schreibbar(1), komp_aus_[k].load(std::memory_order_relaxed)), std::memory_order_relaxed);
  komp_lief_[k] = true;
  komp_gr_[k].store(komp_[k]->gr_db(), std::memory_order_relaxed);
  if (!an && komp_pos_[k] == 0) {   // faded out: the next switching on starts without the old reduction
    komp_[k]->leeren();
    komp_lief_[k] = false;
    komp_gr_[k].store(0.0f, std::memory_order_relaxed);
    komp_ein_[k].store(0.0f, std::memory_order_relaxed);   // T9: no stale peak when the stage comes back
    komp_aus_[k].store(0.0f, std::memory_order_relaxed);
  }
}

// 1.15 A3: a mix-tool slot (D9): the value w, and with a per-sample course its last sample vl[n-1] (the value this block ends on).
// The compressor (komp_block) reads only w, which the previous block's nachfuehren has set to its own vl[n-1]: the tools read one
// block earlier on a ramp.
float Mixer::wz_wert(int k, int pos, int n) const {
  const Wert& w = wz_w_[k][pos];
  return w.vl ? w.vl[n - 1] : w.w;
}

// Utility parameters of channel k from the slots. True if any of them is not neutral (the object must run).
bool Mixer::util_gefordert(int k, int n, dsp::UtilityParameter& p) const {
  p.balance = wz_wert(k, V_UTIL + U_BALANCE, n);
  p.breite_prozent = wz_wert(k, V_UTIL + U_BREITE, n);
  p.bass_mono_hz = wz_wert(k, V_UTIL + U_BASSMONO, n);
  p.phase_umkehren_l = ganz(wz_wert(k, V_UTIL + U_PHASE_L, n)) == 1;
  p.phase_umkehren_r = ganz(wz_wert(k, V_UTIL + U_PHASE_R, n)) == 1;
  p.seiten_tauschen = ganz(wz_wert(k, V_UTIL + U_TAUSCH, n)) == 1;
  p.dc_sperre = ganz(wz_wert(k, V_UTIL + U_DC, n)) == 1;
  return p.balance != 0.0f || p.breite_prozent != 100.0f || p.bass_mono_hz != 0.0f || p.phase_umkehren_l || p.phase_umkehren_r ||
         p.seiten_tauschen || p.dc_sperre;
}

// Utility of channel k on the tap (after trim/EQ/kill/filter/colour, before the gate). It ramps inside the object (D7). Once the
// parameters are neutral again and its ramps are over it is reset and not called any more (D6).
void Mixer::util_block(int k, int n, const dsp::UtilityParameter& p, bool neutral) {
  util_[k]->setze(p);
  float* l = kz_[k]->abgriff_schreibbar(0);
  float* r = kz_[k]->abgriff_schreibbar(1);
  util_[k]->verarbeite(l, r, l, r, n);
  util_lief_[k] = true;
  if (neutral && !util_[k]->faehrt()) {
    util_[k]->leeren();
    util_lief_[k] = false;
  }
}

// Gate of source channel k on the tap, after the utility and before the compressor. Sidechain (gate/sc) as komp/sc: the INPUT of
// the source channel sc - 1 (before trim and EQ, there for all channels before the channel loop runs); 0 or the own index: the
// own signal.
void Mixer::gate_block(int k, int n, bool an) {
  dsp::GateParameter p;
  p.schwelle_db = wz_wert(k, V_GATE + G_SCHWELLE, n);
  p.hysterese_db = wz_wert(k, V_GATE + G_HYSTERESE, n);
  p.ratio = wz_wert(k, V_GATE + G_RATIO, n);
  p.bereich_db = wz_wert(k, V_GATE + G_BEREICH, n);
  p.attack_ms = wz_wert(k, V_GATE + G_ATTACK, n);
  p.hold_ms = wz_wert(k, V_GATE + G_HOLD, n);
  p.release_ms = wz_wert(k, V_GATE + G_RELEASE, n);
  gate_[k]->setze(p);
  // Switched on (or reset by the F01 guard): starts OPEN, so a running signal sees no step and it closes the regular way. AFTER setze(),
  // because leeren_offen() starts the hold with the hold time the gate holds now.
  if (!gate_lief_[k]) gate_[k]->leeren_offen();
  float* l = kz_[k]->abgriff_schreibbar(0);
  float* r = kz_[k]->abgriff_schreibbar(1);
  const int sc = ganz(wz_wert(k, V_GATE + G_SC, n)) - 1;
  const float* scl = nullptr;
  const float* scr = nullptr;
  if (sc >= 0 && sc < MIX_QUELLEN && sc != k) {
    scl = ein_l_[sc];
    scr = ein_r_[sc];
  }
  const bool blende = !(an && gate_pos_[k] == STUFE_BLENDE_SAMPLES);
  if (blende) {
    std::memcpy(mb_tr_l_, l, sizeof(float) * static_cast<size_t>(n));
    std::memcpy(mb_tr_r_, r, sizeof(float) * static_cast<size_t>(n));
  }
  gate_[k]->verarbeite(l, r, l, r, n, scl, scr);
  if (blende) stufe_blende(n, an, gate_pos_[k], l, r);
  gate_lief_[k] = true;
  if (!an && gate_pos_[k] == 0) {   // faded out: reset, not called any more (D6)
    gate_[k]->leeren();
    gate_lief_[k] = false;
  }
}

// Multiband of bus k on the tap (l, r), after the utility and the compressor, before the graph and the fader. The object is called while the
// switch is on or the crossfade (D7, 480 samples, S-curve, dry -> processed) is still open; when the fade-out ends it is reset and not called
// any more (D6). Parameters as the compressor reads them (D9: the slot value, with a course its last sample).
// Warm-up length for the crossovers (gt, gh): `basis` samples at 100 Hz and above; an empty Linkwitz-Riley 8 settles in time proportional to
// 1 / f, so below 100 Hz it grows in proportion (basis * 100 / f), at most MB_WARM_MAX.
int Mixer::mb_warm(float gt, float gh, int basis) {
  const float f = std::fmin(gt, gh);
  const float faktor = f < MB_WARM_HZ ? MB_WARM_HZ / std::fmax(f, 1.0f) : 1.0f;
  return std::min(MB_WARM_MAX, static_cast<int>(static_cast<float>(basis) * faktor));
}

void Mixer::mb_block(int k, int n, bool an, float* l, float* r) {
  const int b = k - MIX_QUELLEN;
  // The library counts a non-finite input sample as 0 and so would swallow a NaN that the stages before it (EQ, filter states) hold for
  // good: the sum would stay finite, the F01 guard would never fire and the bus would stay silent. A non-finite tap passes untouched, the
  // guard sees it and resets everything including this object.
  for (int i = 0; i < n; ++i)
    if (!std::isfinite(l[i]) || !std::isfinite(r[i])) return;
  dsp::MultibandKompressor* A = mb_akt(b);
  dsp::MultibandKompressor* B = mb_ruhend(b);
  const float gt = wz_wert(k, V_MB + M_TIEF, n), gh = wz_wert(k, V_MB + M_HOCH, n);
  if (!mb_lief_[b]) {   // starting from a reset: the crossovers go in at once, there is nothing running to cross over from
    A->setze_grenzen(gt, gh);
    mb_gt_[b] = gt;
    mb_gh_[b] = gh;
    mb_gb_an_[b] = false;
    mb_gpos_[b] = 0;
  } else if (!mb_gb_an_[b] && (gt != mb_gt_[b] || gh != mb_gh_[b])) {
    // A crossover moved under a running signal. Coefficients switched at once with the states kept step and overshoot (measured: 1.47 from
    // a 0.5 sine), so the idle object gets the new crossovers, empty filters and the dynamics of the active one, and the output crosses over.
    // The newest target is simply read again when a crossfade is over (no queue, no restart of a running one).
    B->leeren();
    B->setze_grenzen(gt, gh);
    mb_gb_an_[b] = true;
    mb_gpos_[b] = 0;
    mb_gwarm_[b] = mb_warm(gt, gh, MB_WARM_SAMPLES);   // first the new object warms up unheard (empty filters would overshoot), then the output crosses over
    mb_gbasis_[b] = mb_gwarm_[b];
    mb_gwarm_ges_[b] = 0;
    mb_gat_[b] = gt;   // the anchor: the crossovers at this leeren(); small or big is always measured against it
    mb_gah_[b] = gh;
    mb_gdyn_[b] = false;
    mb_gt_[b] = gt;   // what the object that becomes active has
    mb_gh_[b] = gh;
    ++mb_blenden_[b];
  } else if (mb_gb_an_[b] && mb_gwarm_[b] > 0 && (gt != mb_gt_[b] || gh != mb_gh_[b])) {
    // Still warming up (nothing heard yet): a newer target, e.g. the next step of a knob being turned. The ANCHOR is the pair of crossovers at the
    // last leeren() of the second object (mb_gat_/mb_gah_).
    // - Small (BOTH crossovers within MB_WARM_SPRUNG, 10 percent, of the anchor): it goes into the object in place. The filter state stays, the
    //   unheard coefficient switch settles in the rest of the warm-up, and the warm-up is NOT restarted: with an update every 1..3 blocks a
    //   restart would never let it end (measured 2026-11-03: the active crossover stayed at 480 Hz for 2 s, target 20 kHz). It is extended
    //   (to a least rest of MB_WARM_REST samples) only while it has run no longer than its base length + MB_WARM_VERLAENGERUNG samples (scaled for deep crossovers like the warm-up itself); after that
    //   it ends, the output crosses over, and the target stays pending.
    // - Big: the object is NOT touched, the target is only kept pending, like one that arrives during the crossfade. Old states under far
    //   different coefficients ring as long as empty ones need to settle (peak 1.38x the twin's at 200 -> 20 Hz when done in place), and
    //   a restart inside the warm-up could never end under steady big steps. After the crossfade a new cycle starts: leeren(), full warm-up.
    // Measuring against the anchor (not against the last target) keeps a chain of small steps from adding up to a big one (tief 400 -> 20 in steps of
    // x0.90: 10 percent each, 20x in all).
    const float gs = MB_WARM_SPRUNG;
    const bool klein = std::fabs(gt - mb_gat_[b]) <= gs * mb_gat_[b] && std::fabs(gh - mb_gah_[b]) <= gs * mb_gah_[b];
    if (klein) {
      B->setze_grenzen(gt, gh);
      const int platz = std::max(mb_gbasis_[b] + mb_warm(gt, gh, MB_WARM_VERLAENGERUNG) - mb_gwarm_ges_[b], 0);
      mb_gwarm_[b] = std::max(mb_gwarm_[b], std::min(mb_warm(gt, gh, MB_WARM_REST), platz));
      mb_gt_[b] = gt;
      mb_gh_[b] = gh;
    }
  }
  const bool gblende = mb_gb_an_[b];
  if (gblende && mb_gwarm_[b] == 0 && !mb_gdyn_[b]) {   // the crossfade starts with this block: now the dynamics of the active object go over
    B->uebernehme_dynamik(*A);
    mb_gdyn_[b] = true;
  }
  for (int bi = 0; bi < dsp::MultibandKompressor::kBaender; ++bi) {
    const int pos = V_MB + M_BAND0 + M_BAND_FELDER * bi;
    dsp::MbBandEinstellung e;
    e.schwelle_db = wz_wert(k, pos + MF_SCHWELLE, n);
    e.verhaeltnis = wz_wert(k, pos + MF_RATIO, n);
    e.anstieg_ms = wz_wert(k, pos + MF_ATTACK, n);
    e.abklingen_ms = wz_wert(k, pos + MF_RELEASE, n);
    e.knie_db = wz_wert(k, pos + MF_KNIE, n);
    e.aufholen_db = wz_wert(k, pos + MF_MAKEUP, n);
    e.aufholen_auto = mb_auto_;
    e.umgehen = ganz(wz_wert(k, pos + MF_UMGEHEN, n)) == 1;
    A->setze_band(static_cast<dsp::Band>(bi), e);
    if (gblende) B->setze_band(static_cast<dsp::Band>(bi), e);
  }
  constexpr int BL = MB_BLENDE_SAMPLES;
  int& pos = mb_pos_[b];
  if (an && pos == BL && !gblende) {
    A->verarbeite(l, r, l, r, n);   // fully in, no crossover crossfade: in place, no copy
  } else {
    std::memcpy(mb_tr_l_, l, sizeof(float) * static_cast<size_t>(n));
    std::memcpy(mb_tr_r_, r, sizeof(float) * static_cast<size_t>(n));
    A->verarbeite(mb_tr_l_, mb_tr_r_, l, r, n);   // l, r now hold the processed signal; the dry one is in mb_tr_
    if (gblende) B->verarbeite(mb_tr_l_, mb_tr_r_, mb_b_l_, mb_b_r_, n);
    int& gp = mb_gpos_[b];
    const bool warm = gblende && mb_gwarm_[b] > 0;   // warming up: B runs but is not heard
    if (warm) {
      mb_gwarm_[b] = mb_gwarm_[b] > n ? mb_gwarm_[b] - n : 0;
      mb_gwarm_ges_[b] += n;
    }
    for (int i = 0; i < n; ++i) {
      if (gblende && !warm) {
        if (gp < MB_BLENDE_SAMPLES) ++gp;
        const float gw = s_kurve(static_cast<float>(gp) / static_cast<float>(MB_BLENDE_SAMPLES));
        l[i] += gw * (mb_b_l_[i] - l[i]);
        r[i] += gw * (mb_b_r_[i] - r[i]);
      }
      float w;
      if (BL == 0) {
        w = an ? 1.0f : 0.0f;
      } else {
        if (an) {
          if (pos < BL) ++pos;
        } else if (pos > 0) {
          --pos;
        }
        w = s_kurve(static_cast<float>(pos) / static_cast<float>(BL));
      }
      l[i] = mb_tr_l_[i] + w * (l[i] - mb_tr_l_[i]);
      r[i] = mb_tr_r_[i] + w * (r[i] - mb_tr_r_[i]);
    }
    if (BL == 0) pos = an ? BL : 0;
    if (gblende && !warm && gp >= MB_BLENDE_SAMPLES) {   // the crossfade is over: the second object is the active one from the next block on
      mb_wahl_[b] = !mb_wahl_[b];
      mb_gb_an_[b] = false;
      gp = 0;
    }
  }
  mb_lief_[b] = true;
  if (!an && pos == 0) {
    mb_akt(b)->leeren();
    mb_ruhend(b)->leeren();
    mb_gb_an_[b] = false;
    mb_gpos_[b] = 0;
    mb_gwarm_[b] = 0;
    mb_lief_[b] = false;
  }
}

}  // namespace cdj
