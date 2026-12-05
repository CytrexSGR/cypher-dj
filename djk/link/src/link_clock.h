// The clock of the Link bridge.
#pragma once
#include <ableton/platforms/linux/Clock.hpp>

namespace cdj::link {

// The core stamps /uhr on CLOCK_MONOTONIC, so the bridge runs Link on the same clock
// and needs no offset or drift estimate (ADR 004 rule 7, spec L4).
using BrueckenUhr = ableton::platforms::linux_::ClockMonotonic;

}  // namespace cdj::link
