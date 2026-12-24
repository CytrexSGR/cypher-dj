// One source (spec docs/superpowers/specs/2026-12-20-one-source.md, "Initial values"): an array of N elements that all hold `value`.
// A member sized by a count of djk/contract/pult.json is initialised with it, so a larger count fills the new slots with the same
// value and never with zero. Constructors only; nothing here runs in the audio callback.
#pragma once

#include <array>
#include <cstddef>

namespace cdj {

template <typename T, std::size_t N>
constexpr std::array<T, N> filled(T value) noexcept {
  std::array<T, N> a{};
  for (T& x : a) x = value;
  return a;
}

}  // namespace cdj
