// Out-of-class inline bodies of small Arrangement members (pure move out of arrangement.h, no change of behaviour). Declarations and their comments stay in
// the class; include arrangement.h, not this file.
#pragma once

#include "cypherdj/arrangement.h"

namespace cdj {

inline void Arrangement::setze_nur_schluessel(int streifen, bool ziel_aus, bool sends_aus) {
  if (streifen < 0 || streifen >= ARR_STREIFEN) return;
  nur_ziel_aus_[streifen] = ziel_aus;
  nur_sends_aus_[streifen] = sends_aus;
  nur_schl_ = true;
}

inline void Arrangement::setze_trocken_aus() {
  trocken_aus_ = true;
  nur_schl_ = true;
}

inline void Arrangement::setze_senke_wirt(int slot, ArrSenke* s) {
  if (slot >= 1 && slot <= ARR_WIRT_SLOTS) senke_wirt_[slot - 1] = s;
  spur_plan_gueltig_ = false;
}

inline void Arrangement::setze_color(int art, float param, double samples_pro_beat) noexcept {
  col_art_ = art >= 1 && art <= cypherdj::dsp::kColorArtMax ? art : 0;
  col_param_ = param;
  col_spb_ = samples_pro_beat;
}

inline void Arrangement::dj_ausgang(float* const (&l)[DJ_KANAELE], float* const (&r)[DJ_KANAELE]) noexcept {
  for (int i = 0; i < DJ_KANAELE; ++i) {
    dj_aus_l_[i] = l[i];
    dj_aus_r_[i] = r[i];
  }
}

inline void Arrangement::dj_fx3_ausgang(float* const (&l)[DJ_KANAELE], float* const (&r)[DJ_KANAELE]) noexcept {
  for (int i = 0; i < DJ_KANAELE; ++i) {
    dj_fx3_l_[i] = l[i];
    dj_fx3_r_[i] = r[i];
  }
}

inline bool Arrangement::dj_kanal_aktiv(int nr) const noexcept {
  if (!snap_ || dj_master_ || nr < 1 || nr > DJ_KANAELE) return false;
  for (int g = 0; g < ARR_GRUPPEN; ++g)
    if (snap_->gruppe_dj[g] == nr || (dj_rest_n_ > 0 && dj_rest_[g] == nr)) return true;
  for (int r = 0; r < ARR_RETURNS; ++r)   // KZ3: a return on this channel (or its held tail) as well
    if (snap_->ret_dj[r] == nr || (dj_rest_n_ > 0 && ret_dj_rest_[r] == nr)) return true;
  return false;
}

inline void Arrangement::setze_hall_pool(HallPool* p) {
  spur_abkopplung_aufloesen(0);   // task 2.2: a worker the track phase left behind still uses this arrangement: it ends and is collected before the pool goes (main at exit)
  ret_.setze_pool(p);
  spur_pool_ = p;
  spur_plan_gueltig_ = false;   // the lane count follows the pool: the plan is rebuilt at the start of the next block
}

inline void Arrangement::setze_spur_bahnen(int n) {
  spur_bahnen_soll_ = n < 0 ? 0 : (n > ARR_ARBEIT_BAHNEN ? ARR_ARBEIT_BAHNEN : n);
  spur_plan_gueltig_ = false;
}

inline void Arrangement::setze_karten_generation(const uint32_t* g) {
  karte_gen_ = g;
  karte_gen_gesehen_ = g ? *g : 0;
}

inline bool Arrangement::hole_export_fertig(int32_t& status, int64_t& ende_s) {
  if (!exp_fertig_da_) return false;
  exp_fertig_da_ = false;
  status = exp_fertig_status_;
  ende_s = exp_fertig_ende_;
  return true;
}

inline int64_t Arrangement::sample_von_p(const Karte& k, double p, double urs) const {
  return std::llround(k.sample_at(p + urs - start_beat_));
}

inline bool Arrangement::klammer() const {
  return loop_an_ && klammer_vorn_;
}

inline int Arrangement::zell_slot(int feld) {
  if (feld == ARR_F_FILTER) return 0;
  for (int r = 0; r < ARR_RETURNS; ++r)
    if (feld == arr_f_send(r)) return 1 + r;
  return -1;
}

}  // namespace cdj
