// D1 K2b: Wirt-Slot des Arrangements (arr_instrument_host_sink.h).
#include "cypherdj/arr_instrument_host_sink.h"

#include <algorithm>
#include <cmath>

namespace cdj {

int64_t ArrWirtSenke::vorhalt() const noexcept {
  return erz_midi_vorhalt(*n_);
}

// Sende-Sample = Ziel − Vorhalt, nie vor dem Zyklusanfang (ein Off aus Stopp oder Tausch kann schon fällig sein)
void ArrWirtSenke::schreibe(int64_t ziel, uint8_t st, uint8_t d1, uint8_t d2) noexcept {
  const int64_t t = std::max<int64_t>(ziel - vorhalt() - *s0_, 0);
  midi_.schreibe(t, st, d1, d2);
}

// Fix F7: der Zyklusanfang des Kerns läuft nur vorwärts, außer bei /k/set/neu (sample_ = 0). Dann gehören offene
// Messungen zur alten Achse: verwerfen, sonst blockiert ihr Ziel (weit hinter der neuen Zeit) die Messung der neuen Noten.
void ArrWirtSenke::achse() noexcept {
  if (*s0_ < zeit_) {
    n_offen_ = 0;
    still_ = ARR_A4_STILLE;
    letzter_s0_ = -1;
    for (int i = 0; i < SURGE_CC_N; ++i) {
      letzter_[i] = -1;
      note_ab_[i] = 0;
    }
  }
  zeit_ = *s0_;
}

void ArrWirtSenke::note(int, int64_t ziel, uint8_t ton, uint8_t vel, bool an) noexcept {
  achse();
  if (an) {
    schreibe(ziel, 0x90, ton & 0x7f, std::clamp<uint8_t>(vel, 1, 127));
    if (n_offen_ == ARR_A4_OFFEN) {   // Messpunkt A4: die älteste offene Messung fällt weg
      std::copy(offen_ + 1, offen_ + n_offen_, offen_);
      --n_offen_;
    }
    offen_[n_offen_++] = ziel;
  } else {
    schreibe(ziel, 0x80, ton & 0x7f, 0);
  }
}

void ArrWirtSenke::bend_rad(int, int64_t ziel, int wert14) noexcept {
  achse();
  schreibe(ziel, 0xE0, static_cast<uint8_t>(wert14 & 0x7f), static_cast<uint8_t>((wert14 >> 7) & 0x7f));
}

void ArrWirtSenke::mod_rad(int, int64_t ziel, int wert7) noexcept {
  achse();
  schreibe(ziel, 0xB0, 1, static_cast<uint8_t>(wert7 & 0x7f));
}

void ArrWirtSenke::transport_start(int, int64_t) noexcept {
  for (int i = 0; i < SURGE_CC_N; ++i) {
    letzter_[i] = -1;
    note_ab_[i] = 0;
  }
}

static int cc_wert(float w) { return std::clamp(static_cast<int>(std::lround(std::clamp(w, 0.0f, 1.0f) * 127.0f)), 0, 127); }

void ArrWirtSenke::auto_parameter(int, int param, float wert) noexcept {
  if (param < 0 || param >= SURGE_CC_N) return;
  achse();
  if (note_ab_[param] > *s0_) return;   // a per-note CC of this row is still ahead of its note: the block value must not overwrite it
  const int v = cc_wert(wert);
  if (v == letzter_[param]) return;
  letzter_[param] = v;
  midi_.schreibe(0, 0xB0, SURGE_CC[param], static_cast<uint8_t>(v));
}

// One quantum BEFORE the note-on (sent at ziel - vorhalt): at ziel - vorhalt - n, not before the cycle start (then it is as early as possible, still ahead of the note).
void ArrWirtSenke::note_regler(int, int64_t ziel, int param, float wert, bool relativ) noexcept {
  if (relativ || param < 0 || param >= SURGE_CC_N) return;
  achse();
  const int v = cc_wert(wert);
  midi_.schreibe(std::max<int64_t>(ziel - vorhalt() - *n_ - *s0_, 0), 0xB0, SURGE_CC[param], static_cast<uint8_t>(v));
  letzter_[param] = v;
  note_ab_[param] = ziel - vorhalt();
}

void ArrWirtSenke::alle_aus(int, int64_t ziel) noexcept { schreibe(ziel, 0xB0, 123, 0); }   // All Notes Off, Kanal 1

bool ArrWirtSenke::spur_weg(int spur, int64_t s, bool andere_spur) noexcept {
  if (andere_spur) return false;   // eine weitere Spur spielt den Slot: kein CC 123, ihr Rückweg bleibt
  alle_aus(spur, s);
  ausblenden_ = true;
  return true;
}

void ArrWirtSenke::messen(const float* x, int64_t s0, int m) noexcept {
  for (int i = 0; i < m; ++i) {
    const int64_t s = s0 + i;
    if (x[i] > ARR_A4_SCHWELLE) {
      if (still_ >= ARR_A4_STILLE && n_offen_ > 0 && s >= offen_[0] - vorhalt()) {
        mess_.schiebe(ArrWirtMessung{slot_, offen_[0], s, vorhalt()});
        std::copy(offen_ + 1, offen_ + n_offen_, offen_);
        --n_offen_;
      }
      still_ = 0;
    } else if (still_ < ARR_A4_STILLE) {
      ++still_;
    }
    while (n_offen_ > 0 && s >= offen_[0] + ARR_A4_FENSTER) {
      mess_.schiebe(ArrWirtMessung{slot_, offen_[0], -1, vorhalt()});
      std::copy(offen_ + 1, offen_ + n_offen_, offen_);
      --n_offen_;
    }
  }
}

void ArrWirtSenke::block(int, int64_t s0, int m, float* l, float* r) noexcept {
  achse();
  if (s0 == letzter_s0_) return;   // derselbe Slot auf einer weiteren Spur: der Rückweg ging schon in die erste
  letzter_s0_ = s0;
  if (m <= 0 || m > ARR_BLOCK) return;
  const int64_t o = s0 - *s0_;
  const bool da = rl_ && rr_ && o >= 0 && o + m <= *n_;
  const bool aus = ausblenden_;
  ausblenden_ = false;
  for (int i = 0; i < m; ++i) {
    float a = 0.0f, c = 0.0f;
    if (da) {
      a = rl_[o + i];
      c = rr_[o + i];
      if (!std::isfinite(a) || !std::isfinite(c)) {   // wie der Rückweg der DJ-Wirte (Audit F01)
        a = c = 0.0f;
        ++unendlich_;
      }
      a = std::clamp(a, -8.0f, 8.0f);
      c = std::clamp(c, -8.0f, 8.0f);
      if (aus) {   // Fix F2: letzter Block des Slots auf dieser Spur, linear auf 0
        const float g = static_cast<float>(m - 1 - i) / static_cast<float>(m);
        a *= g;
        c *= g;
      }
    }
    l[i] += a;
    r[i] += c;
    mess_puf_[i] = std::max(std::fabs(a), std::fabs(c));
  }
  messen(mess_puf_, s0, m);
}

}  // namespace cdj
