// Reference generator for the Beat FX picture (public/beat_fx_model.js): runs the REAL BeatFx unit of the core on an impulse (the gate: on a constant)
// and writes what comes out as JSON to stdout. The Cypher Hall is stubbed (REVERB is not measured here). Only reads the core; no audio device, no network.
// Build (two translation units):
//   g++ -std=c++20 -O1 -I djk/core/include -I djk/core/dsp/include djk/ui/tests/support/beat_fx_reference.cpp djk/core/src/beatfx.cpp -o "$OUT/beat_fx_reference"
//   "$OUT/beat_fx_reference" > djk/ui/tests/support/beat_fx_reference.json
#include <algorithm>
#include <cstdio>
#include <vector>

#include "cypherdj/beatfx.h"

extern "C" {
CypherHallEinstellung cypher_hall_vorgabe() { return {}; }
CypherHall* cypher_hall_neu(double) { return reinterpret_cast<CypherHall*>(1); }
void cypher_hall_frei(CypherHall*) {}
void cypher_hall_setze(CypherHall*, CypherHallEinstellung) {}
void cypher_hall_leeren(CypherHall*) {}
void cypher_hall_block(CypherHall*, const float*, const float*, float*, float*, size_t) {}
}

namespace {
constexpr int SPB = 4800;        // samples per beat
constexpr int WARM = 2000;       // silence before the impulse: the wet ramp (480) is over
constexpr int WINDOWS = 5;       // the impulse itself and four repeats

struct Run { std::vector<float> l, r; };
Run run(int art, double beats, float wet, float param, int frames, bool constant) {
  cdj::BeatFx fx;
  fx.setze(art, beats, wet, param, true);
  Run out{std::vector<float>(frames, constant ? 1.0f : 0.0f), std::vector<float>(frames, constant ? 1.0f : 0.0f)};
  if (!constant) out.l[WARM] = out.r[WARM] = 1.0f;
  for (int at = 0; at < frames; at += 256) {
    const int n = std::min(256, frames - at);
    fx.block(out.l.data() + at, out.r.data() + at, n, static_cast<double>(at) / SPB, 1.0 / SPB);
  }
  return out;
}
}  // namespace

int main() {
  struct Case { int art; double beats; float wet, param; };
  const Case cases[] = {
      {1, 0.5, 0.5f, 0.5f}, {1, 1, 1.0f, 1.0f}, {1, 0.25, 0.8f, 0.0f},   // ECHO
      {6, 1, 0.5f, 1.0f},   {6, 2, 0.7f, 0.2f},                          // DELAY
      {7, 0.5, 0.5f, 0.5f}, {7, 1, 0.9f, 1.0f},                          // PING PONG
      {12, 4, 0.5f, 0.5f},  {12, 4, 1.0f, 1.0f},                         // SPIRAL
      {9, 1, 0.6f, 0.5f},   {10, 1, 1.0f, 0.5f},                         // ROLL, SLIP ROLL
  };
  std::printf("{\"samplesPerBeat\": %d, \"echoes\": [\n", SPB);
  bool first = true;
  for (const Case& c : cases) {
    const int d = static_cast<int>(c.beats * SPB);
    const Run o = run(c.art, c.beats, c.wet, c.param, WARM + WINDOWS * d, false);
    std::printf("%s  {\"art\": %d, \"beats\": %g, \"wet\": %g, \"param1\": %g", first ? "" : ",\n", c.art, c.beats, c.wet, c.param);
    for (const auto* side : {&o.l, &o.r}) {
      std::printf(", \"%s\": [", side == &o.l ? "l" : "r");
      for (int w = 0; w < WINDOWS; ++w) {   // the sum of a window is the gain of that repeat (low-pass and all-pass have gain 1 for it)
        double sum = 0;
        for (int i = std::max(0, WARM + w * d - 8); i < WARM + (w + 1) * d - 8 && i < static_cast<int>(side->size()); ++i) sum += (*side)[i];
        std::printf("%s%.5f", w ? ", " : "", sum);
      }
      std::printf("]");
    }
    std::printf("}");
    first = false;
  }
  std::printf("\n], \"gate\": [\n");
  const Case gates[] = {{8, 1, 1.0f, 0.5f}, {8, 2, 0.5f, 0.0f}, {8, 0.5, 0.8f, 1.0f}};
  const double at[] = {0.05, 0.3, 0.6, 0.95};   // position in the period
  first = true;
  for (const Case& c : gates) {
    const int d = static_cast<int>(c.beats * SPB);
    const Run o = run(c.art, c.beats, c.wet, c.param, 4 * d, true);
    std::printf("%s  {\"art\": 8, \"beats\": %g, \"wet\": %g, \"param1\": %g, \"samples\": [", first ? "" : ",\n", c.beats, c.wet, c.param);
    for (int i = 0; i < 4; ++i) std::printf("%s{\"p\": %g, \"gain\": %.5f}", i ? ", " : "", at[i], o.l[2 * d + static_cast<int>(at[i] * d)]);
    std::printf("]}");
    first = false;
  }
  std::printf("\n]}\n");
}
