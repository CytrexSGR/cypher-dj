// The core's self-watchdog (slice 18, plan finding B5): a small process of its own next to the core that kills it with SIGKILL
// when it hangs. Why a process: a stopped core (SIGSTOP) has all its threads stopped, a watchdog thread would stand with them.
// Why at all: systemd checks WatchdogSec with 250 ms accuracy (sd-event), the death was measured up to 450 ms after the hang, and
// for that long the fallback path waits over its edge (stand 16, sigstop-kern). The systemd watchdog stays as the second line.
// What is killed (2026-12-24, stall.h; ADR 016 addendum): the real-time counter w (the ring, INTERFACES §6.1) has stood for
// `ms` and the core is at fault. While the audio server calls nobody, or the callback thread only waits for a CPU, there is no
// kill for up to kServerStallLimitNs: one journal line says so, a second one how long it lasted.
// Armed once the counter has risen; ende != 0 means an orderly end (no kill). Dies with the core (PR_SET_PDEATHSIG). Call before
// any thread exists (before jack_client_open).
#pragma once

#include <sys/types.h>

#include <cstddef>
#include <cstdint>

#include "cypherdj/stall.h"

namespace cdj {

// Shared anonymous page between the core and the watchdog: the callback writes w and its mark, the main thread ende = 1 at an
// orderly end. The watchdog holds nothing else of the core: it releases the ring after the fork (loesen), so that it does not
// count as a second holder of /dev/shm/cypherdj/bus (test bench 16, RingWaechter; measured 2026-09-26 in the cross-check).
struct WaechterSeite {
  uint64_t zaehler;  // w
  int ende;
  int64_t scharf_ab;  // 2026-09-27: 0 = outputs not yet connected; else mono_ns from which the watchdog may arm.
                      // Also the grace before every later graph change (the connector sets it before jack_connect, a port callback
                      // on graph changes): inside it the limit is at least 300 ms (counted from the start of the standstill), or
                      // `ms` counted from max(start, scharf_ab), so that a standstill running over the end of the grace counts
                      // from the end only.
  CallbackMark callback;
};
WaechterSeite* waechter_seite() noexcept;  // nullptr on failure

// seite must lie in MAP_SHARED memory. loesen/n: a mapping the watchdog releases at once (the ring), or nullptr. grace
// (2026-09-27): false = armed with the first rise of w (slice 18); true = only once scharf_ab is set and reached (main: after
// the outputs are connected plus a grace, because rebuilding the graph on a real card held the cycle for a measured 100.5 ms).
// Returns the pid of the watchdog, 0 with ms <= 0 (off), -1 on failure (fork).
pid_t starte_selbstwaechter(const WaechterSeite* seite, int ms, void* loesen = nullptr, size_t n = 0, bool grace = false) noexcept;

}  // namespace cdj
