// Deck: audible scrubbing (scrub_*). Split out of deck.cpp (W1-K5), moved unchanged.
#include <algorithm>
#include <cmath>
#include <cstdio>

#include <cypherdj/deck.h>

#include "deck_read.h"

namespace cdj {

// ---- Hörbares Ziehen (Scrub) --------------------------------------------------------------------------------------------
// Die Hand liefert alle ~16 ms eine Strecke (Treppe). Daraus wird eine stetige Strecke t (linear über die Zeit bis zur nächsten
// Meldung, geschätzt aus dem Abstand der letzten beiden), Ziel z = Grundlage + t. Die Leseposition folgt: Rate = Geschwindigkeit
// des Ziels + Lagefehler / TAU, die Rate selbst ändert sich höchstens um SCRUB_BESCHL je Sample (stetig, kein Sprung), und
// die Lautstärke sinkt unter SCRUB_STILL linear auf 0, damit eine stehende Nadel Stille ist und nicht Gleichspannung.
// Gelesen wird gebrochen (Catmull-Rom) mit den Stem-Gewichten des Decks.
void Deck::scrub_an(int64_t s, double delta_f) noexcept {
  if (!m_ || loop_l_ > 0) return;  // ohne Material nichts zu ziehen; mit Loop bleibt es beim Sprung der Seite
  if (scrub_an_ && scrub_aus_) scrub_ab();  // die Ausblende läuft noch: abbrechen, neu ansetzen (selten)
  if (scrub_an_) {
    if (scrub_los_) {  // neuer Griff während des Ausschwingens: an der alten Zielstelle anknüpfen
      scrub_basis_ += scrub_t_ziel_;
      scrub_t_ -= scrub_t_ziel_;
      scrub_t_ziel_ = 0.0;
      scrub_los_ = false;
      scrub_s_zuletzt_ = s - 800;
    }
    scrub_ziel(s, delta_f);
    return;
  }
  const double tempo = (k_ && laeuft_) ? k_->bpm_at(static_cast<double>(s)) / m_->basis_bpm : 1.0;
  scrub_folgt_ = laeuft_ && stopp_rest_ == 0;
  scrub_pos_ = laeuft_ ? kopf_bei(s) : static_cast<double>(pos_f_);
  scrub_rate_ = laeuft_ ? tempo : 0.0;  // ein laufendes Deck läuft im Griff erst einmal weiter (Rate stetig)
  scrub_laut_ = std::min(1.0, std::fabs(scrub_rate_) / SCRUB_STILL);
  scrub_basis_ = scrub_pos_;
  scrub_t_ = scrub_t_v_ = scrub_t_ziel_ = 0.0;
  scrub_t_rest_ = 0;
  scrub_n_ = 0;
  scrub_aus_ = scrub_los_ = false;
  scrub_s_zuletzt_ = s - 800;
  scrub_an_ = true;
  scrub_ziel(s, delta_f);
}

void Deck::scrub_ziel(int64_t s, double delta_f) noexcept {
  if (!scrub_an_ || scrub_aus_ || !std::isfinite(delta_f)) return;
  const int64_t dt = s - scrub_s_zuletzt_;
  const int L = static_cast<int>(std::clamp<int64_t>(dt, SCRUB_STUFE_MIN, SCRUB_STUFE_MAX));
  scrub_t_ziel_ = delta_f;
  scrub_t_v_ = (delta_f - scrub_t_) / static_cast<double>(L);
  scrub_t_rest_ = L;
#ifdef CYPHERDJ_MUTATION_SCRUB_OHNE_GLAETTUNG
  scrub_t_ = delta_f;  // Fehlerfall: die Handstufe gilt sofort (Treppe), nur die Geschwindigkeit bleibt (siehe scrub_block)
#endif
  scrub_s_zuletzt_ = s;
}

void Deck::scrub_los(int64_t s, double delta_f) noexcept {
  if (!scrub_an_ || scrub_aus_) return;
  scrub_ziel(s, delta_f);
  scrub_los_ = true;
  scrub_s_los_ = s;
}

// Ausschwingen vorbei (Blockende s): das Deck übernimmt an der Leseposition, das Ziehen blendet SCRUB_BLENDE Samples aus.
void Deck::scrub_ende(int64_t s) noexcept {
  const double frames = static_cast<double>(m_->frames);
  const double f = std::clamp(scrub_pos_, 0.0, frames);
  scrub_aus_ = true;
  if (laeuft_) {
    const int64_t fi = std::llround(f);
    loop_l_ = 0;  // Ziehen verlässt einen Loop, der unterwegs scharf wurde (am Griff gibt es keinen)
    anker_s_ = s;
    anker_f_ = fi;
    anker_b_ = k_ ? k_->beat_at(static_cast<double>(s)) : 0.0;
    loop_kopf_gesetzt(fi);
    kl_ereignis(s);  // Keylock: neuer Ansatz an der neuen Stelle (Brücke im Varispeed), wie nach einem Sprung
  } else {
    pos_f_ = std::clamp<int64_t>(std::llround(f), 0, m_->frames);
  }
}

void Deck::scrub_block(int64_t s, int n, float* l, float* r, int vl_off) noexcept {
  const double frames = static_cast<double>(m_->frames);
  if (scrub_folgt_ && !laeuft_) scrub_folgt_ = false;  // das Deck ist unterwegs stehen geblieben (Stopp, Ende): Hand hält die Stelle
  const double tempo = (scrub_folgt_ && k_) ? k_->bpm_at(static_cast<double>(s)) / m_->basis_bpm : 1.0;
  const double folge = scrub_folgt_ ? tempo : 0.0;
  const bool verlauf = stem_vl_[0] || stem_vl_[1] || stem_vl_[2] || stem_vl_[3];
  float g[STEM_ANZAHL] = {stem_lin_[0], stem_lin_[1], stem_lin_[2], stem_lin_[3]};
  constexpr double RAND = 4096.0;  // Spielraum hinter den Materialgrenzen (dort ist Stille), dann klemmt die Position
  for (int i = 0; i < n; ++i) {
#ifdef CYPHERDJ_MUTATION_SCRUB_OHNE_GLAETTUNG
    if (scrub_t_rest_ > 0) --scrub_t_rest_;  // Fehlerfall: die Strecke bleibt die Treppe der Hand
#else
    if (scrub_t_rest_ > 0) {
      scrub_t_ += scrub_t_v_;
      if (--scrub_t_rest_ == 0) scrub_t_ = scrub_t_ziel_;
    }
#endif
    const double z = std::clamp(scrub_basis_ + scrub_t_, 0.0, frames);
    const double vz = (scrub_t_rest_ > 0 ? scrub_t_v_ : 0.0) + folge;
    const double soll = std::clamp(vz + (z - scrub_pos_) / SCRUB_TAU, -SCRUB_RATE_MAX, SCRUB_RATE_MAX);
#ifdef CYPHERDJ_MUTATION_SCRUB_OHNE_GLAETTUNG
    if (i == 0) scrub_pos_ = z;  // Fehlerfall: die Position springt am Blockanfang auf die Hand (Sägezahn), die Rate ist die der Hand
    scrub_rate_ = std::clamp(vz, -SCRUB_RATE_MAX, SCRUB_RATE_MAX);
    (void)soll;
#else
    scrub_rate_ += std::clamp(soll - scrub_rate_, -SCRUB_BESCHL, SCRUB_BESCHL);
#endif
    scrub_basis_ += folge;
    if (verlauf)
      for (int k = 0; k < STEM_ANZAHL; ++k)
        if (stem_vl_[k]) g[k] = lin(stem_vl_[k][vl_off + i]);
    float a, b;
    lies_frei(m_, scrub_pos_, g, a, b);
    const double lz = std::min(1.0, std::fabs(scrub_rate_) / SCRUB_STILL);  // Ziel der Lautstärke: Stillstand = Stille
    scrub_laut_ += std::clamp(lz - scrub_laut_, -SCRUB_LAUT_SCHRITT, SCRUB_LAUT_SCHRITT);  // weich, sonst knackt die Umkehr (Rate ≈ 0)
    const float lautst = static_cast<float>(scrub_laut_) * scrub_gewicht(i);
    l[i] += a * lautst;
    r[i] += b * lautst;
    scrub_pos_ = std::clamp(scrub_pos_ + scrub_rate_, -RAND, frames + RAND);  // gelesen wird an der Stelle, dann weiter
  }
  scrub_n_ = std::clamp(scrub_n_ + (scrub_aus_ ? -n : n), 0, SCRUB_BLENDE);
  if (!scrub_los_ && !scrub_aus_ && s + n - scrub_s_zuletzt_ > SCRUB_WACHHUND) {  // Wachhund: das Los kam nie an
    scrub_los_ = true;
    scrub_s_los_ = s + n;
  }
  if (!laeuft_) pos_f_ = std::clamp<int64_t>(std::llround(std::clamp(scrub_pos_, 0.0, frames)), 0, m_->frames);  // die Anzeige folgt
  if (scrub_aus_) {
    if (scrub_n_ == 0) scrub_ab();
    return;
  }
  if (scrub_los_) {
    const double z = std::clamp(scrub_basis_ + scrub_t_, 0.0, frames);
    const bool da = scrub_t_rest_ == 0 && std::fabs(z - scrub_pos_) < 0.5 && std::fabs(scrub_rate_ - folge) < 0.005;
    if (da || s + n - scrub_s_los_ > SCRUB_AUSSCHWING_MAX) scrub_ende(s + n);
  }
}

}  // namespace cdj
