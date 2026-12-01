// The toolchain string of the build, for bit-exact oracles (test_mixer_orakel, test_render_produktion_bitgleich).
// A digest only holds on the toolchain it was recorded on; the oracles compare this string to decide between strict digests and a tolerance on sums.
// CYPHERDJ_RUSTC_VERSION is set by CMake for the targets that print the rustc version of the hall and compressor libraries.
#pragma once

#include <gnu/libc-version.h>

#include <string>

namespace toolchain {

#ifdef CYPHERDJ_RUSTC_VERSION
constexpr const char* RUSTC_TEXT = CYPHERDJ_RUSTC_VERSION;
#else
constexpr const char* RUSTC_TEXT = "unknown";
#endif

inline std::string toolchain_text() {
  std::string s;
#ifdef __clang__
  s += "clang ";
#else
  s += "gcc ";
#endif
  s += __VERSION__;
#ifdef __OPTIMIZE__
  s += " | opt=on";
#else
  s += " | opt=off";
#endif
#ifdef __FAST_MATH__
  s += " | fast-math";
#endif
#ifdef __FP_FAST_FMA
  s += " | fma=hw";
#else
  s += " | fma=none";
#endif
#ifdef __STRICT_ANSI__
  s += " | std=iso";
#else
  s += " | std=gnu";
#endif
#ifdef __AVX2__
  s += " | avx2";
#endif
#ifdef __x86_64__
  s += " | x86_64";
#endif
  s += " | glibc ";
  s += gnu_get_libc_version();
  s += " | rustc ";
  s += RUSTC_TEXT;
  return s;
}

}  // namespace toolchain
