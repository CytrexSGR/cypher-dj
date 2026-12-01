// Inline read helpers of the deck (real-time path). Header-only so that deck.cpp and deck_scrub.cpp both inline them.
// Moved unchanged out of deck.cpp (file split W1-K5); the anonymous namespace keeps one private copy per translation unit.
#pragma once

#include <cmath>
#include <cstdint>

#include <cypherdj/deck.h>
#include <cypherdj/dsp/values.h>

namespace cdj {

namespace {

// Ein Frame des Materials mit den Stem-Gewichten g (nur bei Stems); außerhalb der Datei Stille.
// Summenreihenfolge drums, bass, vocals, other: ((d + b) + v) + o, wie die Offline-Summe (Festlegung F3).
inline void lies(const Material* m, int64_t f, const float* g, float& l, float& r) noexcept {
  if (!m || f < 0 || f >= m->frames) {
    l = r = 0.0f;
    return;
  }
  const int64_t i = 2 * f;
  if (m->n_quellen == 1) {
    l = m->quelle[0][i];
    r = m->quelle[0][i + 1];
    return;
  }
  float a = m->quelle[0][i] * g[0], b = m->quelle[0][i + 1] * g[0];
  for (int k = 1; k < m->n_quellen; ++k) {
    a = a + m->quelle[k][i] * g[k];
    b = b + m->quelle[k][i + 1] * g[k];
  }
  l = a;
  r = b;
}


// Catmull-Rom wie die frühere LoopBoxen::spiele_frei (ADR 026); auf einer Geraden exakt
inline float catmull(float y0, float y1, float y2, float y3, float x) noexcept {
  return y1 + 0.5f * x * (y2 - y0 + x * (2.0f * y0 - 5.0f * y1 + 4.0f * y2 - y3 + x * (3.0f * (y1 - y2) + y3 - y0)));
}

// Gebrochenes Frame pos mit den Stem-Gewichten g; außerhalb der Datei Stille (über lies)
inline void lies_frei(const Material* m, double pos, const float* g, float& l, float& r) noexcept {
  const int64_t i1 = static_cast<int64_t>(std::floor(pos));
  const float x = static_cast<float>(pos - static_cast<double>(i1));
  float a[4][2];
  for (int j = 0; j < 4; ++j) lies(m, i1 - 1 + j, g, a[j][0], a[j][1]);
  l = catmull(a[0][0], a[1][0], a[2][0], a[3][0], x);
  r = catmull(a[0][1], a[1][1], a[2][1], a[3][1], x);
}

inline float lin(float db) noexcept { return static_cast<float>(cypherdj::dsp::db_zu_linear(db)); }

}  // namespace

}  // namespace cdj
