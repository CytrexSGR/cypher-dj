// Plan 1.11 T4: the effect-host stage, see arr_host_stufe.h.
#include "cypherdj/arr_host_stufe.h"

#include <algorithm>
#include <cmath>
#include <cstring>

namespace cdj {

ArrHostStufe::ArrHostStufe() = default;

void ArrHostStufe::leere(int h) noexcept {
  if (h >= 1 && h <= ARR_INS_HOST) h_[h - 1].pos = 0;
}

void ArrHostStufe::trocken_leere(int h, int latenz) noexcept {
  if (h < 1 || h > ARR_INS_HOST) return;
  Wirt& w = h_[h - 1];
  if (latenz >= 0) w.lat = std::clamp(latenz, 0, ARR_HOST_LAT_MAX - 1);
  w.c = 0;           // entry: the strip plays the undelayed input until the stage's own output has history
  w.vor = w.lat;
  std::memset(w.ring_l, 0, sizeof w.ring_l);
  std::memset(w.ring_r, 0, sizeof w.ring_r);
  w.w = 0;
}

uint64_t ArrHostStufe::wachter_zaehler() const noexcept {
  uint64_t n = 0;
  for (const Wirt& w : h_) n += w.wachter.load(std::memory_order_relaxed);
  return n;
}

void ArrHostStufe::block(int h, const float* ein_l, const float* ein_r, float* aus_l, float* aus_r, int m, int latenz, bool an, bool gesund,
                         float* trocken_l, float* trocken_r, bool drin, const float* sch_l, const float* sch_r) noexcept {
  if (h < 1 || h > ARR_INS_HOST || m <= 0) return;
  Wirt& w = h_[h - 1];
  if (sch_l && sch_r && w.key_l && w.key_r) {   // strand 2 task 3.3: the key goes out unchanged; it never meets the strip signal
    std::memcpy(w.key_l, sch_l, sizeof(float) * static_cast<size_t>(m));
    std::memcpy(w.key_r, sch_r, sizeof(float) * static_cast<size_t>(m));
  }
  constexpr int MASKE = ARR_HOST_LAT_MAX - 1;
  const int n = std::clamp(latenz, 0, ARR_HOST_LAT_MAX - 1);
  const bool rueck_da = w.rueck_l && w.rueck_r;
  w.lat = n;
  const int cz = drin ? HOST_BLENDE : 0;
  int c = w.c, vor = w.vor;
  const int lese_n = n;
  const bool misst = w.messung.load(std::memory_order_acquire);
  int ruhe = w.ruhe;
  if (w.fehl.exchange(false, std::memory_order_acq_rel)) ruhe = 0;   // an outage since the last block, however short
  int pos = w.pos;
  int wp = w.w;
  uint64_t wach = 0;
  for (int t = 0; t < m; ++t) {
    const float xl = ein_l[t], xr = ein_r[t];
    w.ring_l[wp] = xl;
    w.ring_r[wp] = xr;
    const int rp = (wp - lese_n) & MASKE;
    const float dl = w.ring_l[rp], dr = w.ring_r[rp];
    wp = (wp + 1) & MASKE;
    if (w.aus_l) w.aus_l[t] = xl;
    if (w.aus_r) w.aus_r[t] = xr;
    if (trocken_l) {
      trocken_l[t] = dl;
      trocken_r[t] = dr;
    }
    if (gesund) {   // D6: the return fades in only after HOST_GESUND_HALTE healthy samples
      if (ruhe < HOST_GESUND_HALTE) ++ruhe;
    } else {
      ruhe = 0;
    }
    const bool still = false;   // D7: NO stall rule. T1 measured that exact zeros do not separate a dead host from a legitimately silent plugin; only the health flag switches
    const int ziel = an && gesund && rueck_da && ruhe >= HOST_GESUND_HALTE && !misst && !still ? HOST_BLENDE : 0;
    if (pos < ziel) ++pos;
    else if (pos > ziel) --pos;
    float yl, yr;   // the stage output before the entry/exit blend
    if (pos == 0 && ziel == 0) {   // the dry path: the return is not even read (a dead host's buffer may hold anything)
      yl = dl;
      yr = dr;
    } else {
    float rl = rueck_da ? w.rueck_l[t] : 0.0f, rr = rueck_da ? w.rueck_r[t] : 0.0f;
    bool tat = false;
    if (!std::isfinite(rl)) { rl = 0.0f; tat = true; }
    else if (rl > HOST_RUECK_MAX || rl < -HOST_RUECK_MAX) { rl = std::clamp(rl, -HOST_RUECK_MAX, HOST_RUECK_MAX); tat = true; }
    if (!std::isfinite(rr)) { rr = 0.0f; tat = true; }
    else if (rr > HOST_RUECK_MAX || rr < -HOST_RUECK_MAX) { rr = std::clamp(rr, -HOST_RUECK_MAX, HOST_RUECK_MAX); tat = true; }
    if (tat) ++wach;
    if (pos >= HOST_BLENDE) {
      yl = rl;
      yr = rr;
    } else {
      const float g = static_cast<float>(pos) * (1.0f / static_cast<float>(HOST_BLENDE));
      yl = dl + g * (rl - dl);
      yr = dr + g * (rr - dr);
    }
    }
    if (vor > 0) --vor;
    else if (c < cz) ++c;
    else if (c > cz) --c;
    if (c >= HOST_BLENDE) {
      aus_l[t] = yl;
      aus_r[t] = yr;
    } else {
      const float g = static_cast<float>(c) * (1.0f / static_cast<float>(HOST_BLENDE));
      aus_l[t] = xl + g * (yl - xl);
      aus_r[t] = xr + g * (yr - xr);
    }
  }
  w.c = c;
  w.vor = vor;
  w.pos = pos;
  w.ruhe = ruhe;
  w.w = wp;
  if (wach) w.wachter.fetch_add(wach, std::memory_order_relaxed);
}

}  // namespace cdj
