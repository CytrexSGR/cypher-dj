// D1 K1 Slice 7: Metronom des Moduls Arrangement (Spec D1 2.6). Eigener Klick-Renderer auf ganzen Projekt-Beats (nicht
// Kern-Beats wie der Prüfklick), Betonung bei p mod 4 == 0 mit dem vollen Pegel, sonst halber Pegel; Pegel aus pegel_db.
// Klickform wie der Prüfklick (click.h: 2 kHz, abklingend, 96 Samples). Ziel 0 master: in die Master-Summe VOR dem
// Limiter; Ziel 1 cue: in die PFL-Summe. Gesperrt (Prüfmodus, Render): klingt nicht.
// 1.10 slice 4b T13 (closes risk R3): the click is summed outside the PM tap (the master or the cue sum of the caller), so the latency compensation of the mixer does not
// reach it. The audio of the production sounds the largest path latency later than the transport; the click is placed that much later too, so that it stays on the
// beat that is heard. The export has no click (locked in the render).
// Live capture K1 (plan 2026-12-16, INTERFACES §4.7 /k/live/klick): a second click that does not depend on the production transport. It sits on whole CORE beats
// (the beats of /uhr and /takt), accent on the first beat of each bar of takt_nd() beats, the same level, target, form and latency position as the production click, and
// it sounds with nothing loaded and with the transport stopped. Either a continuous click from a beat on, or a count-in that ends exactly before a beat.
#include <algorithm>
#include <cmath>

#include "cypherdj/arrangement.h"

namespace cdj {

namespace {
constexpr double EPS = 1e-9;
}  // namespace

void Arrangement::klick_form_bauen() {
  for (int i = 0; i < ARR_KLICK_LAENGE; ++i)
    klick_form_[i] = static_cast<float>(std::exp(-i / 12.0) * std::cos(2.0 * M_PI * 2000.0 * i / 48000.0));
}

void Arrangement::metronom(bool an, float pegel_db, int ziel) {
  metro_an_ = an;
  metro_g_ = std::pow(10.0f, pegel_db / 20.0f);
  metro_ziel_ = ziel == 1 ? 1 : 0;
  geaendert_ = true;
}


// Live capture K1: `takte` 0 sets or clears the continuous click (first click on the first whole core beat at or after ab_beat); `takte` above 0 sets or clears the count-in of that
// many bars of n beats that ends right before ab_beat (clicks on ab_beat - j for j = takte * n .. 1, accent where j is a multiple of n). The bar length n is the one of the command (the
// count-in is a fixed list of beats); the continuous click reads takt_nd() as it is when a click is placed. Callback thread.
void Arrangement::live_klick(bool an, double ab_beat, int takte, int n_beats) noexcept {
  if (takte <= 0) {
    lk_an_ = an;
    lk_ab_ = ab_beat;
    return;
  }
  lk_ein_n_ = an ? takte * std::max(n_beats, 1) : 0;
  lk_ein_ende_ = ab_beat;
  lk_ein_takt_ = std::max(n_beats, 1);
}

void Arrangement::metronom_segment(const Karte& k, int64_t a, int64_t b, int64_t s0) {
  int64_t einsatz[8];
  float pegel[8];
  int n = 0;
  bool produktion_klickt = false;   // the production click (running transport) or its count-in sounds in this call: the live click is held back so a beat never gets two clicks
  if (status_ == ArrStatus::spielt && metro_an_ && !metronom_gesperrt_) {
    produktion_klickt = true;
    const int64_t v = pdc_latenz();
    const double nd = takt_nd();
    const double p_lo = projekt_beat(k, static_cast<double>(a - v) - 0.5);
    const double p_hi = projekt_beat(k, static_cast<double>(b - v) - 0.5);
    for (double p = std::ceil(p_lo - EPS); p < p_hi && n < 8; p += 1.0) {
      if (klammer() && p >= bis_) break;
      const int64_t s = sample_von_p(k, p, ursprung_);
      if (s < a - v || s >= b - v) continue;
      einsatz[n] = s + v;
      pegel[n++] = std::fabs(p - nd * std::floor(p / nd + EPS)) < 1e-6 ? metro_g_ : 0.5f * metro_g_;
    }
  }
  // 1.8 S4a.2 (D7): the count-in. While the start waits, the clicks sit on the CORE beats kb .. kb + V - 1 (kb: the first quant point), the first of each bar accented.
  // They do not depend on the switch (metro_an_), only on the lock (render, probe). After the entry the switch decides as before.
  if (status_ == ArrStatus::wartet && vorzaehl_n_ > 0 && !metronom_gesperrt_) {
    produktion_klickt = true;
    // 1.8 T0: like the running click, the count-in sits late by the largest path latency (the audio that follows it is heard that much later): window [a - v, b - v), click at s + v.
    const int64_t v = pdc_latenz();
    const double c_lo = k.beat_at(static_cast<double>(a - v) - 0.5) - vorzaehl_kb_;
    for (int i = std::max(0, static_cast<int>(std::ceil(c_lo - EPS))); i < vorzaehl_n_ && n < 8; ++i) {
      const int64_t s = std::llround(k.sample_at(vorzaehl_kb_ + i));
      if (s < a - v) continue;
      if (s >= b - v) break;
      einsatz[n] = s + v;
      pegel[n++] = i % static_cast<int>(takt_nd()) == 0 ? metro_g_ : 0.5f * metro_g_;
    }
  }
  // Live capture K1: the continuous click and the count-in of /k/live/klick. Not tied to the switch metro_an_ nor to the transport; only the lock (render, probe) and the production click
  // (above) hold it back. The window and the latency position are those of the production count-in: clicks of beat c with sample s in [a - v, b - v) sound at s + v.
  if (live_klick_aktiv() && !metronom_gesperrt_) {
    const int64_t v = pdc_latenz();
    const double c_lo = k.beat_at(static_cast<double>(a - v) - 0.5);
    const double c_hi = k.beat_at(static_cast<double>(b - v) - 0.5);
    const double nd = takt_nd();
    if (!produktion_klickt) {
      if (lk_ein_n_ > 0) {   // the count-in: ab - j for j = n .. 1, ascending in beat
        // the clicks of this window are the j with ab - j in [c_lo, c_hi); a margin of one on each side, the exact test is the sample window below (doubles first: ab_beat is not bounded)
        const double jh = std::max(0.0, std::min(static_cast<double>(lk_ein_n_), std::ceil(lk_ein_ende_ - c_lo) + 1.0));
        const double jl = std::min(std::max(1.0, std::floor(lk_ein_ende_ - c_hi) - 1.0), jh + 1.0);
        for (int j = static_cast<int>(jh); j >= static_cast<int>(jl) && n < 8; --j) {
          const double c = lk_ein_ende_ - j;
          if (c < 0.0) continue;   // before core beat 0: no click
          const int64_t s = std::llround(k.sample_at(c));
          if (s < a - v || s >= b - v) continue;
          einsatz[n] = s + v;
          pegel[n++] = j % lk_ein_takt_ == 0 ? metro_g_ : 0.5f * metro_g_;
        }
      }
      if (lk_an_) {   // the continuous click: whole core beats from the first one at or after lk_ab_
        const double erst = std::max(std::ceil(c_lo - EPS), std::ceil(lk_ab_ - EPS));
        for (double c = erst; c < c_hi + 1.0 && n < 8; c += 1.0) {
          const int64_t s = std::llround(k.sample_at(c));
          if (s < a - v) continue;
          if (s >= b - v) break;
          const double d = lk_ein_ende_ - c;   // a beat the count-in already clicks gets that one click (its accent wins)
          const double jj = std::round(d);
          if (lk_ein_n_ > 0 && jj >= 1.0 && jj <= lk_ein_n_ && std::fabs(d - jj) < 1e-6) continue;
          einsatz[n] = s + v;
          pegel[n++] = std::fabs(c - nd * std::floor(c / nd + EPS)) < 1e-6 ? metro_g_ : 0.5f * metro_g_;
        }
      }
      for (int i = 1; i < n; ++i)   // both kinds may meet in one block (a fractional ab_beat): the writer below wants ascending samples
        for (int j = i; j > 0 && einsatz[j] < einsatz[j - 1]; --j) {
          std::swap(einsatz[j], einsatz[j - 1]);
          std::swap(pegel[j], pegel[j - 1]);
        }
    }
    if (lk_ein_n_ > 0 && c_hi >= lk_ein_ende_) lk_ein_n_ = 0;   // the window has passed ab_beat: the count-in is spent
  }
  if (!metro_l_ || !metro_r_) return;
  int j = 0;
  for (int64_t t = a; t < b; ++t) {
    while (j < n && einsatz[j] == t) {
      klick_rest_ = ARR_KLICK_LAENGE;
      klick_pegel_ = pegel[j++];
    }
    if (klick_rest_ > 0) {
      const float v = klick_pegel_ * klick_form_[ARR_KLICK_LAENGE - klick_rest_];
      metro_l_[t - s0] += v;
      metro_r_[t - s0] += v;
      --klick_rest_;
    }
  }
}

}  // namespace cdj
