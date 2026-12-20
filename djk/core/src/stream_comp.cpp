// Live stream compressor, see stream_comp.h.
#include "cypherdj/stream_comp.h"
#include "cypherdj/mixer.h"

#include <algorithm>
#include <cmath>
#include <cstring>

namespace cdj {

StromKomp::StromKomp(int sr) {
  for (auto& k : komp_) k = std::make_unique<Komp>(sr);
}

float StromKomp::spitze_db(std::atomic<float>& a) noexcept {
  const float v = a.exchange(0.0f, std::memory_order_relaxed);
  return v > 1e-10f ? 20.0f * std::log10(v) : -200.0f;
}

// Folds the peak of max(|l|, |r|) of n samples into a (a non-finite or absurd sample is ignored, like the channel compressor's peak).
void StromKomp::spitze_falten(std::atomic<float>& a, const float* l, const float* r, int n) noexcept {
  float p = a.load(std::memory_order_relaxed);
  for (int i = 0; i < n; ++i) {
    const float x = std::fabs(l[i]), y = std::fabs(r[i]);
    const float v = x > y ? x : y;
    if (v > p && v < 1e9f) p = v;
  }
  a.store(p, std::memory_order_relaxed);
}

void StromKomp::block(float* const* l, float* const* r, int n, const Einstellung* e) noexcept {
  if (n <= 0) return;
  n = std::min(n, MAX_BLOCK);
  bool laeuft[STROEME];
  bool irgendwer = false;
  for (int s = 0; s < STROEME; ++s) {
    laeuft[s] = e[s].an || pos_[s] > 0;
    irgendwer = irgendwer || laeuft[s];
  }
  if (!irgendwer) return;   // the common case: nothing is touched
  // raw key copies first: a key stream may be compressed itself in this block
  for (int s = 0; s < STROEME; ++s) braucht_[s] = false;
  for (int s = 0; s < STROEME; ++s)
    if (laeuft[s] && e[s].sc >= 1 && e[s].sc <= STROEME && e[s].sc - 1 != s) braucht_[e[s].sc - 1] = true;
  const size_t b = sizeof(float) * static_cast<size_t>(n);
  for (int c = 0; c < STROEME; ++c)
    if (braucht_[c]) {
      std::memcpy(schl_l_[c], l[c], b);
      std::memcpy(schl_r_[c], r[c], b);
    }
  for (int s = 0; s < STROEME; ++s) {
    if (!laeuft[s]) continue;
    const Einstellung& w = e[s];
    Komp& k = *komp_[s];
    if (!lief_[s]) {   // comes on from rest: a fresh compressor, no gain reduction left from before
      k.leeren();
      lief_[s] = true;
    }
    CypherKompEinstellung ke{w.schwelle, w.ratio, 6.0, w.attack, w.release, w.makeup, w.mix, 0.0};
    k.setze(ke);
    float* const sl = l[s];
    float* const sr = r[s];
    std::memcpy(trocken_l_, sl, b);
    std::memcpy(trocken_r_, sr, b);
    spitze_falten(ein_[s], sl, sr, n);
    const int c = w.sc - 1;
    if (c >= 0 && c < STROEME && c != s) k.block_sc(sl, sr, schl_l_[c], schl_r_[c], n);
    else k.block(sl, sr, n);
    bool endlich = true;
    for (int i = 0; i < n; ++i) endlich = endlich && std::isfinite(sl[i]) && std::isfinite(sr[i]);
    if (!endlich) {   // the compressor must not pass a NaN on: the dry signal goes through, the compressor starts clear and fades in again from dry
      std::memcpy(sl, trocken_l_, b);
      std::memcpy(sr, trocken_r_, b);
      k.leeren();
      pos_[s] = 0;   // the next healthy block crossfades dry -> wet by the counter (no hard return to the wet signal)
      ++nicht_endlich_;
    } else if (!(w.an && pos_[s] == BLENDE)) {   // a switch in progress (or the end of one): crossfade dry -> wet by the counter
      int p = pos_[s];
      const int schritt = w.an ? 1 : -1;
      for (int i = 0; i < n; ++i) {
        p = std::min(std::max(p + schritt, 0), BLENDE);
        const float g = static_cast<float>(p) / static_cast<float>(BLENDE);
        sl[i] = trocken_l_[i] + g * (sl[i] - trocken_l_[i]);
        sr[i] = trocken_r_[i] + g * (sr[i] - trocken_r_[i]);
      }
      pos_[s] = p;
    }
    gr_[s].store(k.gr_db(), std::memory_order_relaxed);
    spitze_falten(aus_[s], sl, sr, n);
    if (!w.an && pos_[s] == 0) {   // faded out: stop computing, clear
      k.leeren();
      lief_[s] = false;
      gr_[s].store(0.0f, std::memory_order_relaxed);
    }
  }
}

}  // namespace cdj

namespace cdj {

MixZuweisung strom_komp_zuweisung(const char* pfad, int feld) noexcept {
  MixZuweisung z;
  int n = 0;   // strom/<n>/komp/<field>: the stream number after the first slash (1 or 2 digits)
  for (const char* c = pfad + 6; *c >= '0' && *c <= '9'; ++c) n = n * 10 + (*c - '0');
  if (n < 1 || n > StromKomp::STROEME) { z.rolle = MixRolle::spaeter; return z; }
  z.rolle = MixRolle::komp;
  z.kanal = static_cast<int8_t>(MIX_QUELLEN + n - 1);
  z.feld = static_cast<int8_t>(feld);
  return z;
}

void Mixer::strom_stufen(float* const* l, float* const* r, int n) noexcept {
  if (!strom_komp_) return;
  const auto ganz1 = [](float w) { return std::lround(w) == 1; };
  bool eine = false;   // the cheap test first: nothing on and nothing fading out means the whole stage is skipped, before any setting is read
  for (int s = 0; s < StromKomp::STROEME; ++s) eine = eine || ganz1(komp_w_[MIX_QUELLEN + s][0].w) || strom_komp_->blende(s) > 0;
  if (!eine) return;
  StromKomp::Einstellung e[StromKomp::STROEME];
  for (int s = 0; s < StromKomp::STROEME; ++s) {
    const Wert* w = komp_w_[MIX_QUELLEN + s];
    e[s].an = ganz1(w[0].w);
    e[s].schwelle = w[1].w;
    e[s].ratio = w[2].w;
    e[s].attack = w[3].w;
    e[s].release = w[4].w;
    e[s].makeup = w[5].w;
    e[s].mix = w[6].w;
    e[s].sc = static_cast<int>(std::lround(w[7].w));
  }
  strom_komp_->block(l, r, n, e);
}

}  // namespace cdj
