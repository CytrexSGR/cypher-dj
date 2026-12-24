// Reference generator for the EQ and filter picture (public/face/eq_channel.js): runs the REAL core DSP (Isolator, DjFilter) on an impulse and writes the
// magnitude response in dB at a few frequencies as JSON to stdout. Only reads the core; no audio device, no network.
// Build (three translation units):
//   g++ -std=c++20 -O1 -I djk/core/dsp/include djk/ui/tests/support/eq_channel_reference.cpp djk/core/dsp/src/isolator.cpp \
//       djk/core/dsp/src/djfilter.cpp djk/core/dsp/src/biquad.cpp -o "$OUT/eq_channel_reference"
//   "$OUT/eq_channel_reference" > djk/ui/tests/support/eq_channel_reference.json
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <memory>
#include <vector>

#include <cypherdj/dsp/djfilter.h>
#include <cypherdj/dsp/isolator.h>

using namespace cypherdj::dsp;

int main() {
  constexpr double kPi = 3.14159265358979323846;
  constexpr int kLen = 1 << 16;   // 1.4 s: the slowest case (low-pass at 60 Hz, Q 4) has decayed far below the float resolution
  struct Case { double low, mid, high, k, q; };   // linear band gains, filter knob, filter Q
  const Case cases[] = {
      {1, 1, 1, 0, 0.707},       {0, 1, 1, 0, 0.707},       {1, 0, 1, 0, 0.707},      {1, 1, 0, 0, 0.707},
      {0.5, 1, 1.9952623149688795, 0, 0.707}, {0, 0, 1, 0, 0.707},     {1, 1, 1, -0.5, 0.707},   {1, 1, 1, 0.5, 0.707},
      {1, 1, 1, -1, 4},          {1, 1, 1, 1, 0.5},         {1, 1, 1, 0.03, 4},       {0, 1, 0.25, -0.35, 2},
  };
  const double freqs[] = {20, 40, 60, 100, 160, 246, 300, 400, 700, 1000, 1600, 2484, 3000, 4000, 8000, 12000, 16000, 20000};
  std::printf("[\n");
  for (size_t c = 0; c < sizeof cases / sizeof cases[0]; c++) {
    const Case& s = cases[c];
    auto iso = std::make_unique<Isolator>();
    DjFilter filter;
    filter.setze_guete(s.q);
    std::vector<float> l(kLen, 0.f), r(kLen, 0.f);
    l[0] = r[0] = 1.f;
    float gl[kMaxFrames], gm[kMaxFrames], gh[kMaxFrames];
    double k[kMaxFrames];
    std::fill(gl, gl + kMaxFrames, static_cast<float>(s.low));
    std::fill(gm, gm + kMaxFrames, static_cast<float>(s.mid));
    std::fill(gh, gh + kMaxFrames, static_cast<float>(s.high));
    std::fill(k, k + kMaxFrames, s.k);
    for (int at = 0; at < kLen; at += kMaxFrames) {
      const int n = std::min(kMaxFrames, kLen - at);
      iso->verarbeite(&l[at], &r[at], &l[at], &r[at], n, gl, gm, gh);
      filter.verarbeite(&l[at], &r[at], n, k);
    }
    std::printf("  {\"low\": %.17g, \"mid\": %.17g, \"high\": %.17g, \"k\": %.17g, \"q\": %.17g, \"db\": [", s.low, s.mid, s.high, s.k, s.q);
    for (size_t j = 0; j < sizeof freqs / sizeof freqs[0]; j++) {
      double re = 0, im = 0;
      const double w = 2.0 * kPi * freqs[j] / kAbtastrate;
      for (int i = 0; i < kLen; i++) { re += l[i] * std::cos(w * i); im -= l[i] * std::sin(w * i); }
      const double mag = std::sqrt(re * re + im * im);
      std::printf("%s[%g, %.6f]", j ? ", " : "", freqs[j], mag > 1e-10 ? 20.0 * std::log10(mag) : -200.0);
    }
    std::printf("]}%s\n", c + 1 < sizeof cases / sizeof cases[0] ? "," : "");
  }
  std::printf("]\n");
}
