// Reads the member number at the start of `z`: decimal, at least one digit, no leading zero, at most `max_value`.
// Returns the number and sets *end behind its last digit; returns 0 and sets *end to z when there is no such number.
// constexpr, noexcept, no allocation, no formatting: usable on the audio thread. The caller passes the bound from the
// generated header (pult_table.h); this helper knows no count.
#pragma once

namespace cdj {

inline constexpr int read_member_number(const char* z, int max_value, const char** end) noexcept {
  if (end != nullptr) *end = z;
  if (z == nullptr || *z < '1' || *z > '9') return 0;
  int n = 0;
  const char* q = z;
  while (*q >= '0' && *q <= '9') {
    n = n * 10 + (*q - '0');
    if (n > max_value) return 0;
    ++q;
  }
  if (end != nullptr) *end = q;
  return n;
}

}  // namespace cdj
