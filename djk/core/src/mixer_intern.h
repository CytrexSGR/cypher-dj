// Shared internals of the mixer translation units (mixer.cpp, mixer_setup.cpp, mixer_dynamik.cpp, mixer_graph.cpp,
// mixer_spectrum.cpp): the mix-tool field constants and the hot inline helpers, moved verbatim from mixer.cpp. Only those files include it.
#pragma once
#include "cypherdj/mixer.h"

#include <cmath>

namespace cdj {

namespace sw = cypherdj::stellwerk;
namespace dsp = cypherdj::dsp;

namespace {


// 1.15 A3: where the gate and utility fields sit inside the slots of one channel, and which field is which (the order of the rows in
// signalbox/tool_controls.h). Constants, so the callback does not walk the table. Pinned by their effect in test_mixer_wz_felder
// (hold/attack, phase_r/dc, balance) and test_mixer_gate/test_mixer_utility (the others), and by test_mixer_werkzeug (the row order).
constexpr int V_GATE = wz_versatz(MixWerkzeug::gate), V_UTIL = wz_versatz(MixWerkzeug::utility);
#ifdef CYPHERDJ_MUTATION_WZ_HOLD_ATTACK_VERTAUSCHT   // error case: the fields hold and attack swapped
constexpr int G_AN = 0, G_SCHWELLE = 1, G_HYSTERESE = 2, G_RATIO = 3, G_BEREICH = 4, G_ATTACK = 6, G_HOLD = 5, G_RELEASE = 7, G_SC = 8;
#else
constexpr int G_AN = 0, G_SCHWELLE = 1, G_HYSTERESE = 2, G_RATIO = 3, G_BEREICH = 4, G_ATTACK = 5, G_HOLD = 6, G_RELEASE = 7, G_SC = 8;
#endif
#ifdef CYPHERDJ_MUTATION_WZ_PHASER_DC_VERTAUSCHT   // error case: the fields phase_r and dc swapped
constexpr int U_BALANCE = 0, U_BREITE = 1, U_BASSMONO = 2, U_PHASE_L = 3, U_PHASE_R = 6, U_TAUSCH = 5, U_DC = 4;
#else
constexpr int U_BALANCE = 0, U_BREITE = 1, U_BASSMONO = 2, U_PHASE_L = 3, U_PHASE_R = 4, U_TAUSCH = 5, U_DC = 6;
#endif

// 1.15 A4: where the multiband fields sit inside its slots (the order of the rows in signalbox/tool_controls.h): mb/an, mb/grenze_tief,
// mb/grenze_hoch, then three bands of seven (schwelle, ratio, attack, release, knie, makeup, umgehen). Pinned by effect in
// test_mixer_wz_felder (attack/release, tief/hoch, knie) and test_mixer_multiband (the rest).
constexpr int V_MB = wz_versatz(MixWerkzeug::multiband);
#ifdef CYPHERDJ_MUTATION_MB_GRENZEN_VERTAUSCHT   // error case: the crossover fields tief and hoch swapped
constexpr int M_AN = 0, M_TIEF = 2, M_HOCH = 1, M_BAND0 = 3, M_BAND_FELDER = 7;
#else
constexpr int M_AN = 0, M_TIEF = 1, M_HOCH = 2, M_BAND0 = 3, M_BAND_FELDER = 7;
#endif
#ifdef CYPHERDJ_MUTATION_MB_ATTACK_RELEASE_VERTAUSCHT   // error case: the band fields attack and release swapped
constexpr int MF_SCHWELLE = 0, MF_RATIO = 1, MF_ATTACK = 3, MF_RELEASE = 2, MF_KNIE = 4, MF_MAKEUP = 5, MF_UMGEHEN = 6;
#else
constexpr int MF_SCHWELLE = 0, MF_RATIO = 1, MF_ATTACK = 2, MF_RELEASE = 3, MF_KNIE = 4, MF_MAKEUP = 5, MF_UMGEHEN = 6;
#endif

// 1.15 A5b: the limiter fields inside its slots (lim/an, lim/decke, lim/abklingen in the order of the rows in signalbox/tool_controls.h)
constexpr int V_LIM = wz_versatz(MixWerkzeug::limiter);
constexpr int LM_AN = 0, LM_DECKE = 1, LM_ABKLINGEN = 2;

inline float s_kurve(float u) { return u * u * (3.0f - 2.0f * u); }
inline int ganz(float w) { return static_cast<int>(std::lround(w)); }
inline float lin(float db) { return static_cast<float>(dsp::db_zu_linear(db)); }

// Addiert a·g (g je Sample oder konstant) auf z.
inline void addiere(float* z, const float* a, int n, float g) {
  if (g == 1.0f) {
    for (int i = 0; i < n; ++i) z[i] += a[i];
  } else if (g != 0.0f) {
    for (int i = 0; i < n; ++i) z[i] += a[i] * g;
  }
}

}  // namespace

}  // namespace cdj
