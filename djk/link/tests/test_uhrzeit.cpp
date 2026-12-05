// The bridge runs Link on the clock the core stamps /uhr with (CLOCK_MONOTONIC, spec L4).
#include <cstdint>
#include <cstdio>
#include <ctime>
#include <type_traits>

#include "link_clock.h"

static int64_t monotonic_us() {
  timespec ts;
  clock_gettime(CLOCK_MONOTONIC, &ts);
  return static_cast<int64_t>(ts.tv_sec) * 1000000 + ts.tv_nsec / 1000;
}

// (b) the type is the library's CLOCK_MONOTONIC clock, not the raw one
static_assert(std::is_same_v<cdj::link::BrueckenUhr, ableton::platforms::linux_::Clock<CLOCK_MONOTONIC>>,
              "bridge clock must be CLOCK_MONOTONIC");

int main() {
  // (a) the library's micros() lies between two readings of CLOCK_MONOTONIC
  cdj::link::BrueckenUhr uhr;
  for (int i = 0; i < 1000; ++i) {
    const int64_t t0 = monotonic_us();
    const int64_t u = uhr.micros().count();
    const int64_t t1 = monotonic_us();
    if (!(t0 <= u && u <= t1)) {
      std::fprintf(stderr, "round %d: %lld <= %lld <= %lld violated\n", i, (long long)t0, (long long)u, (long long)t1);
      return 1;
    }
  }
  std::puts("test_uhrzeit: ok");
  return 0;
}
