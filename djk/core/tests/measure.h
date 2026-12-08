// Shared measuring helpers of the core tests (check.h holds the assertions, this header the measuring functions).
// Every function is the body of a helper that several test files used to carry as a private copy, character for character:
// a test keeps its own name and signature as a one-line forwarder, so the call sites and their float/double arithmetic stay as they were.
// Variants differ in return type, index type and clamping against size(); they are NOT unified, hence one name per variant.
#pragma once
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <vector>

namespace messen {

inline uint64_t fnv_vh(const std::vector<float>& v, uint64_t h) {
  for (float f : v) {
    uint32_t u;
    std::memcpy(&u, &f, 4);
    for (int i = 0; i < 4; ++i) {
      h ^= (u >> (8 * i)) & 0xff;
      h *= 1099511628211ULL;
    }
  }
  return h;
}

inline double rms_ungeklammert_q(const std::vector<float>& v, int64_t von, int64_t bis) {
  double q = 0.0;
  for (int64_t i = von; i < bis; ++i) q += static_cast<double>(v[i]) * v[i];
  return std::sqrt(q / static_cast<double>(bis - von));
}

inline double rms_geklammert(const std::vector<float>& v, int64_t von, int64_t bis) {
  double q = 0.0;
  for (int64_t i = von; i < bis && i < static_cast<int64_t>(v.size()); ++i) q += static_cast<double>(v[i]) * v[i];
  return std::sqrt(q / static_cast<double>(bis - von));
}

inline double rms_ungeklammert_e(const std::vector<float>& x, int64_t von, int64_t bis) {
  double e = 0.0;
  for (int64_t i = von; i < bis; ++i) e += static_cast<double>(x[i]) * x[i];
  return std::sqrt(e / static_cast<double>(bis - von));
}

inline double spitze_d_ungeklammert(const std::vector<float>& v, int64_t von, int64_t bis) {
  double m = 0.0;
  for (int64_t i = von; i < bis; ++i) m = std::max(m, static_cast<double>(std::fabs(v[i])));
  return m;
}

inline float spitze_f_geklammert_a(const std::vector<float>& v, int64_t a, int64_t b) {
  float m = 0.0f;
  for (int64_t i = std::max<int64_t>(a, 0); i < b && i < static_cast<int64_t>(v.size()); ++i) m = std::max(m, std::fabs(v[i]));
  return m;
}

inline float spitze_f_geklammert_x(const std::vector<float>& x, int64_t von, int64_t bis) {
  float m = 0.0f;
  for (int64_t i = von; i < bis && i < static_cast<int64_t>(x.size()); ++i) m = std::max(m, std::fabs(x[i]));
  return m;
}

}  // namespace messen
