// Helpers shared by the net-thread OSC files (netz*.cpp): bounded string copy and the check of the six sources (§1.4).
#pragma once

#include <cstddef>
#include <cstring>

#include "cypherdj/osc.h"

namespace cdj::netz_hilfe {

inline void kopiere(char* ziel, const char* quelle, size_t n) {
  std::strncpy(ziel, quelle, n - 1);
  ziel[n - 1] = '\0';
}

// §1.4: the six sources
inline bool quelle_ok(const char* q) {
  for (const auto& n : cypherdj::osc::werte::quelle)
    if (n == q) return true;
  return false;
}

}  // namespace cdj::netz_hilfe
