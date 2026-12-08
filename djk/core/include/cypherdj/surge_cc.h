// Surge CC table: row (lane parameter of a `geraet.cc<c>` target) -> MIDI CC number. The one copy in the core; hosts/carla/surge_cc.json
// (the table the Carla host maps and the UI reads) must say the same, tests/test_surge_cc_table.py compares them.
#pragma once

#include <cstdint>

namespace cdj {

constexpr int SURGE_CC_N = 24;
constexpr uint8_t SURGE_CC[SURGE_CC_N] = {74, 71, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111,
                                          112, 113, 114, 115, 116, 117, 118, 119, 20, 21, 22, 23};

}  // namespace cdj
