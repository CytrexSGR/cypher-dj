// Container core K8: the container inputs. A container (A..D = deck/1, deck/2, pad/1, pad/2) hears the player of its strip (art 1, default), the DJ pair of the arrangement
// (art 2), an audio input pair (art 3) or nothing (art 0). The sources have a weight each (0..CONTAINER_BLENDE) that steps one per sample toward its target, so a change blends linearly
// over 480 samples and a change inside a blend continues from the weight reached. The sample is used first, then the weights step: the first sample of a change still has the old weights and
// the new source is complete after exactly CONTAINER_BLENDE samples. Real-time safe: integers and float multiplies, no allocation.
#include <algorithm>
#include <cmath>
#include <cstring>

#include "cypherdj/core.h"

namespace cdj {

static_assert(ARR_FX3_BLENDE == MIX_ZIEL_BLENDE, "the FX 3 share of an arrangement track blends like the mixer channels' (Mixer::fx3_zuweisung_setze)");
static_assert(Mixer::FX_EINHEITEN == ARR_FX_EINHEITEN && ARR_FX_EINHEITEN == PULT_FENCED_BEAT_UNITS, "tripwire fenced-beat-units: the beat FX units of the mixer, the arrangement and pult.json fenced.beat_units are one number; the effect-unit fence (insert chains) is phase 3");
static_assert(ARR_LAUNCH_SPUREN == PULT_FENCED_LAUNCHER_TRACKS, "tripwire fenced-launcher-tracks: the launcher tracks are pult.json fenced loop_decks x loop_tracks; the loop-deck fence (one 8-track player) is phase 3");
static_assert(ARR_ZELLEN == PULT_FENCED_LOOP_CELLS, "tripwire fenced-loop-cells: the loop cells are pult.json fenced.loop_cells; the loop-deck fence is phase 3");

void Kern::container_fuellen(int m) noexcept {
  ein_verz_schreiben(m);
  for (int c = 0; c < PULT_CONTAINER; ++c) {
    const int k = dj_kanal_[c];
    if (k < 0) continue;
    const int art = container_art_[c];
    const int zp = art == CONTAINER_ART_PLAYER ? CONTAINER_BLENDE : 0;
    const int zm = art == CONTAINER_ART_MODUL ? CONTAINER_BLENDE : 0;
    int gp = container_gp_[c], gm = container_gm_[c];
    const int player = player_of_place(c + 1);   // binding: the player this place hears; none: the player branch is silent
    const float* pl = player != PULT_NO_PLAYER ? quell_.player_l[player - 1] : nullptr;
    const float* pr = player != PULT_NO_PLAYER ? quell_.player_r[player - 1] : nullptr;
    const bool modul = dj_gereicht_[c];   // the pair was zeroed, handed to and filled by Arrangement::block in this sub-block
    float* l = mixer_->eingang_l(k);
    float* r = mixer_->eingang_r(k);
    float* ml = l;
    float* mr = r;
    constexpr float EINS = 1.0f / static_cast<float>(CONTAINER_BLENDE);
    const int gm0 = gm;
    const float ag = player != PULT_NO_PLAYER ? decks_->auto_g[player - 1] : 0.0f;   // the loudness calibration of the player: a constant gain between loads
    for (int i = 0; i < m; ++i) {
      if (gp > 0 && pl) {
        const float w = static_cast<float>(gp) * EINS * ag;   // the loudness calibration of the player belongs to the player branch: in front of the blend, never on the module
        l[i] += pl[i] * w;
        r[i] += pr[i] * w;
      }
      if (modul && gm > 0) {
        const float w = static_cast<float>(gm) * EINS;
        ml[i] += dj_aus_l_[c][i] * w;
        mr[i] += dj_aus_r_[c][i] * w;
      }
      if (gp != zp) gp += gp < zp ? 1 : -1;
      if (gm != zm) gm += gm < zm ? 1 : -1;
    }
    container_gp_[c] = gp;
    container_gm_[c] = gm;
    input_fuellen(c, m, l, r);
    if (modul && k < MIX_QUELLEN && arr_->dj_fx3_da(c + 1)) {   // loop lane strip K4: the diverted FX 3 share, weighted by the same module weight (gm, per sample, from the value this sub-block started with), then through the strip's fader
      float* fl3 = mixer_->arr_fx3_eingang_l(k);
      float* fr3 = mixer_->arr_fx3_eingang_r(k);
      int g3 = gm0;
      for (int i = 0; i < m; ++i) {
        const float w = static_cast<float>(g3) * EINS;
        fl3[i] = dj_fx3_l_[c][i] * w;
        fr3[i] = dj_fx3_r_[c][i] * w;
        if (g3 != zm) g3 += g3 < zm ? 1 : -1;
      }
      mixer_->arr_fx3_markiere(k);
    }
    if (modul && k < MIX_QUELLEN) {   // Strudel machine W2-G: the stream send shares (room -> fx/3, delay -> fx/4), weighted like the FX 3 share, then through the strip's trim and fader
      for (int q = 0; q < 2; ++q) {
        if (!arr_->dj_rack_da(c + 1, q)) continue;
        float* rl = mixer_->rack_send_eingang_l(k, q);
        float* rr = mixer_->rack_send_eingang_r(k, q);
        int g3 = gm0;
        for (int i = 0; i < m; ++i) {
          const float w = static_cast<float>(g3) * EINS;
          rl[i] = dj_rack_->l[c][q][i] * w;
          rr[i] = dj_rack_->r[c][q][i] * w;
          if (g3 != zm) g3 += g3 < zm ? 1 : -1;
        }
        mixer_->rack_send_markiere(k, q);
      }
    }
  }
  ein_verz_pos_ = (ein_verz_pos_ + m) % EIN_VERZ_RING;
}

// The delay lines of the input pairs (spec I7) get this sub-block at the write position, whether a place reads them late or not: a delay set now has its past at once.
void Kern::ein_verz_schreiben(int m) noexcept {
  for (int p = 0; p < EIN_PAARE; ++p)
    for (int seite = 0; seite < 2; ++seite) {
      float* ring = ein_verz_.get() + static_cast<size_t>(p * 2 + seite) * EIN_VERZ_RING;
      const float* x = ein_da_[p][seite] ? (seite ? quell_.ein_r[p] : quell_.ein_l[p]) : nullptr;
      const int bis_ende = std::min(m, EIN_VERZ_RING - ein_verz_pos_);
      if (x) {
        std::memcpy(ring + ein_verz_pos_, x, sizeof(float) * static_cast<size_t>(bis_ende));
        std::memcpy(ring, x + bis_ende, sizeof(float) * static_cast<size_t>(m - bis_ende));
      } else {
        std::memset(ring + ein_verz_pos_, 0, sizeof(float) * static_cast<size_t>(bis_ende));
        std::memset(ring, 0, sizeof(float) * static_cast<size_t>(m - bis_ende));
      }
    }
}

void Kern::ein_verz_lesen(int paar, int seite, int ab, int m, float* aus) const noexcept {
  const float* ring = ein_verz_.get() + static_cast<size_t>(paar * 2 + seite) * EIN_VERZ_RING;
  for (int i = 0, j = (ab % EIN_VERZ_RING + EIN_VERZ_RING) % EIN_VERZ_RING; i < m; ++i) {
    aus[i] = ring[j];
    if (++j == EIN_VERZ_RING) j = 0;
  }
}

// Called after container_fuellen: the write position already stands behind this sub-block.
void Kern::ein_verzoegert(const float** el, const float** er, int m) noexcept {
  for (int c = 0; c < PULT_CONTAINER; ++c) {
    const int paar = container_paar_soll_[c], verz = container_verz_soll_[c];
    if (container_art_[c] != CONTAINER_ART_INPUT || paar < 1 || verz <= 0) continue;
    for (int seite = 0; seite < 2; ++seite) {
      const float*& x = seite ? er[paar - 1] : el[paar - 1];
      if (!x) continue;
      ein_verz_lesen(paar - 1, seite, ein_verz_pos_ - m - verz, m, ein_spur_[paar - 1][seite]);
      x = ein_spur_[paar - 1][seite];
    }
  }
}

// The input branch of container c (spec 2026-12-23 I1): the pair ein_<paar> of this sub-block (quell_.ein_l/r, stage 1) with the input weight. A number that is none reads as
// zero, the rest is clamped to +-8, as on the host returns; a port that is not there is silent. Pair change: the old pair runs down to weight zero, then the new one comes up,
// so at no sample two pairs sound and nothing jumps.
void Kern::input_fuellen(int c, int m, float* l, float* r) noexcept {
  const bool an = container_art_[c] == CONTAINER_ART_INPUT;
  int g = container_gi_[c];
  int paar = container_paar_[c];
  const int soll = container_paar_soll_[c];
  int verz = container_verz_[c];
  const int verz_soll = container_verz_soll_[c];
  if (g == 0) {
    paar = soll;
    verz = verz_soll;
  }
  if (g == 0 && !(an && paar > 0)) {   // nothing sounds and nothing is wanted: the common case of every other place
    container_paar_[c] = paar;
    container_verz_[c] = verz;
    return;
  }
  constexpr float EINS = 1.0f / static_cast<float>(CONTAINER_BLENDE);
  const auto port = [this, m](int p, int seite, int spaet) -> const float* {
    if (p < 1 || !ein_da_[p - 1][seite]) return nullptr;
    if (spaet == 0) return seite ? quell_.ein_r[p - 1] : quell_.ein_l[p - 1];
    float* aus = seite ? ein_alt_r_ : ein_alt_l_;
    ein_verz_lesen(p - 1, seite, ein_verz_pos_ - spaet, m, aus);
    return aus;
  };
  const auto sauber = [](float v) { return std::isfinite(v) ? std::clamp(v, -8.0f, 8.0f) : 0.0f; };
  const float* il = port(paar, 0, verz);
  const float* ir = port(paar, 1, verz);
  for (int i = 0; i < m; ++i) {
    if (g > 0) {
      const float w = static_cast<float>(g) * EINS;
      if (il) l[i] += sauber(il[i]) * w;
      if (ir) r[i] += sauber(ir[i]) * w;
    }
    const int ziel = an && paar == soll && verz == verz_soll && paar > 0 ? CONTAINER_BLENDE : 0;
    if (g != ziel) g += g < ziel ? 1 : -1;
    if (g == 0 && (paar != soll || verz != verz_soll)) {
      paar = soll;
      verz = verz_soll;
      il = port(paar, 0, verz);
      ir = port(paar, 1, verz);
    }
  }
  container_gi_[c] = g;
  container_paar_[c] = paar;
  container_verz_[c] = verz;
}

// P3 T1: the DJ key of each container is what it hears from its PLAYER (the module part is the arrangement's own output, a cycle: never a key). Steady player: the player buffer
// itself (pointer, bit-identical to the binding before); steady modul or leer: nullptr, the arrangement's silent key; during a blend: the player times the player weight, stepped
// exactly like container_fuellen (the sample first, then the step) from the weight this sub-block starts with. The weight is NOT stored: container_fuellen steps the real one later
// in the same sub-block. Like the container input before it, the key excludes the loudness calibration auto_g. Real-time: pointer stores, in a blend at most 2 x m multiplies.
void Kern::container_schluessel(int m) noexcept {
  for (int c = 0; c < PULT_CONTAINER; ++c) {
    const int player = player_of_place(c + 1);
    if (player == PULT_NO_PLAYER) { schl_l_[c] = schl_r_[c] = nullptr; continue; }   // no player: the silent key, as for art modul and leer
    const int p = player - 1;
    const int zp = container_art_[c] == CONTAINER_ART_PLAYER ? CONTAINER_BLENDE : 0;
    int g = container_gp_[c];
    if (g == zp) {
      schl_l_[c] = g > 0 ? quell_.player_l[p] : nullptr;
      schl_r_[c] = g > 0 ? quell_.player_r[p] : nullptr;
      continue;
    }
    constexpr float EINS = 1.0f / static_cast<float>(CONTAINER_BLENDE);
    const float* pl = quell_.player_l[p];
    const float* pr = quell_.player_r[p];
    float* kl = schl_cont_l_[c];
    float* kr = schl_cont_r_[c];
    for (int i = 0; i < m; ++i) {
      const float w = static_cast<float>(g) * EINS;
      kl[i] = pl[i] * w;
      kr[i] = pr[i] * w;
      if (g != zp) g += g < zp ? 1 : -1;
    }
    schl_l_[c] = kl;
    schl_r_[c] = kr;
  }
}

// player d (0-based) is what its place hears: the place bound to player d + 1 (player_of_place) has art player
bool Kern::player_gehoert(int d) const noexcept {
  for (int c = 0; c < PULT_PLACES; ++c)
    if (player_of_place(c + 1) == d + 1) return container_art_[c] == CONTAINER_ART_PLAYER;
  return false;
}

}  // namespace cdj
