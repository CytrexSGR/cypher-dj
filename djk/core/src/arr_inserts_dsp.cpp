// The DSP setters of the arrangement inserts (moved out of arr_inserts.cpp, Z-plan W2-K4): setze_dsp() gives the parameter set of a slot to its module,
// setze_komp() that of a komp slot. The rows are named by the generated parameter indices INS_P_<ART>_<NAME> (cypherdj/ins_param.inc, from
// docs/interfaces/insert_module.json); a new pool row is a line in the contract, its Rolle entry and one DSP line here. Runs in the audio callback.
#include "cypherdj/arr_inserts.h"

#include "cypherdj/cypher_bk_ffi.h"

#include <algorithm>
#include <cmath>
#include <cstring>

namespace cdj {

// Gives the parameter set of a slot to its module when a value changed since the last block (the first block always).
void ArrInserts::setze_dsp(int s, int m) {
  if (s < ARR_INS_KOMP) {   // strand 13 slice 1: the komp values 1..8 go to setze, the switches glue (10) and auto (11) to setze_charakter; the key (9) is not a module setting
    setze_komp(s, m);
    return;
  }
  if (s < INS_G_SAETT0 && lin_motor_[s - INS_G_EQ0] >= 0) {   // strand 13 slice 5: a linear-phase eq stage reads the static rows only
    setze_lin(s, m);
    return;
  }
  const int n = ins_hat_sc_zeile(ins_schl_index(s)) ? ins_sc_param(s) : n_param(s);   // eq, mb: the key (eq 85, mb 33, the last row) is not a module setting; the values 1 .. n - 1 are
  float e[INS_PARAM_MAX];
  for (int k = 1; k < n; ++k) e[k] = eff(s, k, m);
  if (s < INS_G_SAETT0 && stat_[s - INS_G_EQ0])   // a static EQ (live twin of a linear stage): no dynamic bands, as in the linear render
    for (int b = 0; b < 8; ++b) e[INS_EQ_DYN0 + b * INS_EQ_DYN_PARAM + INS_P_EQ_D_DYN] = 0.0f;
  const bool neu = !gesetzt_[s];
  if (!neu && std::memcmp(e + 1, angewandt_[s] + 1, sizeof(float) * static_cast<size_t>(n - 1)) == 0) return;
  if (s < INS_G_SAETT0) {
    EqNativ& q = *eq_[s - ARR_INS_KOMP];
    const float* alt = angewandt_[s];
    if (neu || e[INS_P_EQ_OUT] != alt[INS_P_EQ_OUT] || e[INS_P_EQ_PROPQ] != alt[INS_P_EQ_PROPQ]) q.setze_global(e[INS_P_EQ_PROPQ] >= 0.5f, static_cast<double>(e[INS_P_EQ_OUT]));
    for (int b = 0; b < 8; ++b) {
      const int o = INS_P_EQ_B0 + b * INS_EQ_BAND_PARAM;
      if (!neu && std::memcmp(e + o, alt + o, sizeof(float) * INS_EQ_BAND_PARAM) == 0) continue;   // setze_band only for a band that changed
      q.setze_band(b, CypherEqBand{static_cast<double>(e[o + INS_P_EQ_B_FREQ]), static_cast<double>(e[o + INS_P_EQ_B_GAIN]), static_cast<double>(e[o + INS_P_EQ_B_Q]),
                                      static_cast<uint8_t>(e[o + INS_P_EQ_B_AN] >= 0.5f ? 1 : 0), static_cast<uint8_t>(std::lround(e[o + INS_P_EQ_B_TYP])),
                                      static_cast<uint8_t>(std::lround(e[o + INS_P_EQ_B_STEIL])), static_cast<uint8_t>(std::lround(e[o + INS_P_EQ_B_PLATZ]))});
    }
    // strand 5 slice 2: the dynamic bands (d<m>: dyn step row 0..4, rounded; schwelle and bereich dB) and the detector times of the stage, only on change
    for (int b = 0; b < 8; ++b) {
      const int o = INS_EQ_DYN0 + b * INS_EQ_DYN_PARAM;
      if (!neu && std::memcmp(e + o, alt + o, sizeof(float) * INS_EQ_DYN_PARAM) == 0) continue;
      const float dv = e[o + INS_P_EQ_D_DYN];
      q.setze_dyn(b, std::isfinite(dv) ? static_cast<int>(std::lround(std::clamp(dv, 0.0f, 4.0f))) : 0, static_cast<double>(e[o + INS_P_EQ_D_SCHWELLE]), static_cast<double>(e[o + INS_P_EQ_D_BEREICH]));
    }
    if (neu || e[INS_EQ_DYN_ATTACK] != alt[INS_EQ_DYN_ATTACK] || e[INS_EQ_DYN_RELEASE] != alt[INS_EQ_DYN_RELEASE])
      q.setze_dyn_zeiten(static_cast<double>(e[INS_EQ_DYN_ATTACK]), static_cast<double>(e[INS_EQ_DYN_RELEASE]));
  } else if (s < INS_G_LIM0) {
    // strand 5 slice 1: the clip curve (step row, rounded, 0 Tanh .. 2 Hard) and the ceiling (dBFS); the defaults (0, 0 dB) leave the saturation bit-identical
    const float kv = e[INS_P_SAETT_KURVE];
    saett_[s - INS_G_SAETT0]->setze_form(std::isfinite(kv) ? static_cast<int>(std::lround(std::clamp(kv, 0.0f, 2.0f))) : 0, static_cast<double>(e[INS_P_SAETT_DECKE]));
    // strand 13 slice 2: the knee of the Hard curve (dB, the module clamps to 0..12 and ignores a non-finite value); 0, the default of a project without the row, is the sharp corner of before
    if (neu || e[INS_SAETT_KNIE] != angewandt_[s][INS_SAETT_KNIE]) saett_[s - INS_G_SAETT0]->setze_knie(static_cast<double>(e[INS_SAETT_KNIE]));
#ifdef CYPHERDJ_MUTATION_INS_SAETT_AUS_NACH_DRIVE
    saett_[s - INS_G_SAETT0]->setze(static_cast<double>(e[INS_P_SAETT_OUT]), static_cast<double>(e[INS_P_SAETT_DRIVE]), static_cast<double>(e[INS_P_SAETT_MIX]));   // error case: drive and output gain swapped
#else
    saett_[s - INS_G_SAETT0]->setze(static_cast<double>(e[INS_P_SAETT_DRIVE]), static_cast<double>(e[INS_P_SAETT_OUT]), static_cast<double>(e[INS_P_SAETT_MIX]));
#endif
  } else if (s >= INS_G_HOST0) {
    // plan 1.11: a host stage has no setting to give (the row an is read by the chain); it must never fall into the limiter branch below
  } else if (s >= INS_G_BILD0) {   // strand 5 slice 3: the imager ramps a changed width and crosses its filter sets on a crossover move over 10 ms itself
    cypherdj::dsp::ImagerParameter p;
    p.grenze_tief_hz = e[INS_P_BILD_GRENZE_TIEF];
    p.grenze_hoch_hz = e[INS_P_BILD_GRENZE_HOCH];
    p.breite_tief = e[INS_P_BILD_BREITE_TIEF];
    p.breite_mitte = e[INS_P_BILD_BREITE_MITTE];
    p.breite_hoch = e[INS_P_BILD_BREITE_HOCH];
    p.mono_unter_hz = e[INS_P_BILD_MONO_UNTER];
    bild_[s - INS_G_BILD0]->setze(p);
  } else if (s >= INS_G_TRANS0) {   // strand 5 slice 3: the shaper smooths its gain (0.2 ms), mix and output level (2 ms) itself
    cypherdj::dsp::TransientParameter p;
    p.angriff_db = e[INS_P_TRANS_ANGRIFF];
    p.halten_db = e[INS_P_TRANS_HALTEN];
    p.tempo_ms = e[INS_P_TRANS_TEMPO];
    p.ausgang_db = e[INS_P_TRANS_OUT];
    p.mix = e[INS_P_TRANS_MIX];
    trans_[s - INS_G_TRANS0]->setze(p);
  } else if (s >= INS_G_MB0) {   // strand 1 slice 4: the bands go to the active object (and to the resting one while a crossover change runs); the crossovers are read by rechne_mb every block
    const int i = s - INS_G_MB0;
    cypherdj::dsp::MultibandKompressor& A = *mb_[i][mb_b_[i] ? 1 : 0];
    cypherdj::dsp::MultibandKompressor& B = *mb_[i][mb_b_[i] ? 0 : 1];
    const float* alt = angewandt_[s];
    for (int b = 0; b < cypherdj::dsp::MultibandKompressor::kBaender; ++b) {
      const int o = INS_P_MB_B0 + b * INS_MB_BAND_PARAM;
      const int u = INS_MB_AUF0 + b * INS_MB_AUF_PARAM;   // strand 13 slice 4: the upward rows of the band
      if (!neu && std::memcmp(e + o, alt + o, sizeof(float) * INS_MB_BAND_PARAM) == 0 && std::memcmp(e + u, alt + u, sizeof(float) * INS_MB_AUF_PARAM) == 0) continue;   // setze_band only for a band that changed
      cypherdj::dsp::MbBandEinstellung be;   // aufholen_auto stays on (the module default and the mixer's): compressing a band makes it denser, not quieter
      be.schwelle_db = e[o + INS_P_MB_B_SCHWELLE];
      be.verhaeltnis = e[o + INS_P_MB_B_RATIO];
      be.anstieg_ms = e[o + INS_P_MB_B_ATTACK];
      be.abklingen_ms = e[o + INS_P_MB_B_RELEASE];
      be.knie_db = e[o + INS_P_MB_B_KNIE];
      be.aufholen_db = e[o + INS_P_MB_B_MAKEUP];
      be.umgehen = e[o + INS_P_MB_B_UMGEHEN] >= 0.5f;
      be.auf_schwelle_db = e[u + INS_P_MB_U_SCHWELLE];       // strand 13 slice 4: ratio 1 (the default of a project without the rows) leaves the band as before, bit-identical
      be.auf_verhaeltnis = e[u + INS_P_MB_U_RATIO];
      be.auf_bereich_db = e[u + INS_P_MB_U_BEREICH];
      A.setze_band(static_cast<cypherdj::dsp::Band>(b), be);
      if (mb_gb_an_[i]) B.setze_band(static_cast<cypherdj::dsp::Band>(b), be);
    }
  } else if (s >= INS_G_GATE0) {   // strand 1 slice 4
    cypherdj::dsp::GateParameter g;
    g.schwelle_db = e[INS_P_GATE_SCHWELLE];
    g.hysterese_db = e[INS_P_GATE_HYSTERESE];
    g.ratio = e[INS_P_GATE_RATIO];
    g.bereich_db = e[INS_P_GATE_BEREICH];
    g.attack_ms = e[INS_P_GATE_ATTACK];
    g.hold_ms = e[INS_P_GATE_HOLD];
    g.release_ms = e[INS_P_GATE_RELEASE];
    gate_[s - INS_G_GATE0]->setze(g);
  } else if (s >= INS_G_BK0) {   // arr-bk slice 3: the knobs k1..k64 (rows 1..64) go to the instance; the first application (also after a take-over) jumps, later changes are smoothed over 20 ms by the instance
    const BkSlot& b = bk_[s - INS_G_BK0];
    // a sleeping stage runs no device call, and the glide of a knob runs inside that call: while it sleeps a changed knob jumps (the device then holds the value a never-slept twin has long reached), so the waking block
    // starts on the latest values (D3). A knob change does not wake the stage.
    const bool schlaeft = bk_ruhe_ && b.schlaf;
    if (CypherBk* h = b.h)
      for (int k = 1; k <= BK_KNOEPFE; ++k) {
        if (neu || (schlaeft && e[k] != angewandt_[s][k])) cypher_bk_regler_sofort(h, static_cast<uint32_t>(k), e[k]);
        else if (e[k] != angewandt_[s][k]) cypher_bk_regler(h, static_cast<uint32_t>(k), e[k]);
      }
  } else if (s >= INS_G_UTIL0) {
#ifdef CYPHERDJ_MUTATION_INS_UTIL_BREITE_FEST
    cypherdj::dsp::UtilityParameter p = util_einstellung(e);   // error case: the stage ignores the breite row and keeps the width at 100 %
    p.breite_prozent = 100.0f;
    util_[s - INS_G_UTIL0]->setze(p);
#else
    util_[s - INS_G_UTIL0]->setze(util_einstellung(e));   // arr-fx slice 1: the module ramps a changed matrix over 10 ms itself
#endif
  } else {
    cypherdj::dsp::KanalLimiter& q = *lim_[s - INS_G_LIM0];
#ifdef CYPHERDJ_MUTATION_INS_LIM_DECKE_FEST
    q.setze_decke_db(-1.0f);   // error case: the stage ignores the decke row and stays at the default ceiling
#else
    q.setze_decke_db(e[INS_P_LIM_DECKE]);
#endif
    q.setze_abklingen_ms(e[INS_P_LIM_ABKLINGEN]);
  }
  std::memcpy(angewandt_[s] + 1, e + 1, sizeof(float) * static_cast<size_t>(n - 1));
  gesetzt_[s] = true;
}

// strand 13 slice 5: a linear-phase eq stage. The rows 1..ARR_LIN_WERTE (out, propq, b1..b8) go to the design mailbox of the stage's engine when one changed since the last block (the first block always);
// nothing is computed here, and the callback never waits for the design. The dynamic rows, the detector times and the key row are not read.
void ArrInserts::setze_lin(int s, int m) {
  float e[ARR_LIN_WERTE + 1];
  for (int k = 1; k <= ARR_LIN_WERTE; ++k) e[k] = eff(s, k, m);
  if (gesetzt_[s] && std::memcmp(e + 1, angewandt_[s] + 1, sizeof(float) * ARR_LIN_WERTE) == 0) return;
  lin_->veroeffentliche(lin_motor_[s - INS_G_EQ0], e + 1);
  std::memcpy(angewandt_[s] + 1, e + 1, sizeof(float) * ARR_LIN_WERTE);
  gesetzt_[s] = true;
}

// strand 13 slice 1: a komp slot. setze() only when one of the values 1..8 changed (the block of today, so an old project stays bit-identical), setze_charakter() only when
// glue or auto changed (the first block always: a new owner starts with the switches of its rows, a slot taken over from a glue stage loses glue).
void ArrInserts::setze_komp(int s, int m) {
  float e[INS_KOMP_PARAM];
  for (int k = 1; k < INS_KOMP_SC; ++k) e[k] = eff(s, k, m);
  e[INS_KOMP_SC] = 0.0f;
  e[INS_KOMP_GLUE] = eff(s, INS_KOMP_GLUE, m) >= 0.5f ? 1.0f : 0.0f;
  e[INS_KOMP_AUTO] = eff(s, INS_KOMP_AUTO, m) >= 0.5f ? 1.0f : 0.0f;
  const bool neu = !gesetzt_[s];
  const float* alt = angewandt_[s];
  if (neu || std::memcmp(e + 1, alt + 1, sizeof(float) * (INS_KOMP_SC - 1)) != 0)
    komp_[s]->setze(CypherKompEinstellung{e[INS_P_KOMP_SCHWELLE], e[INS_P_KOMP_RATIO], e[INS_P_KOMP_KNIE], e[INS_P_KOMP_ATTACK], e[INS_P_KOMP_RELEASE],
                                           e[INS_P_KOMP_MAKEUP], e[INS_P_KOMP_MIX], e[INS_P_KOMP_SCHP]});
  if (neu || e[INS_KOMP_GLUE] != alt[INS_KOMP_GLUE] || e[INS_KOMP_AUTO] != alt[INS_KOMP_AUTO])
    komp_[s]->setze_charakter(e[INS_KOMP_GLUE] >= 0.5f, e[INS_KOMP_AUTO] >= 0.5f);
  std::memcpy(angewandt_[s] + 1, e + 1, sizeof(float) * (INS_KOMP_PARAM - 1));
  gesetzt_[s] = true;
}

}  // namespace cdj
