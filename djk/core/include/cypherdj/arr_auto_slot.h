// Automation slots of the Arrangement (W2-K1: out of arrangement.h, which must not grow). The lane machinery (auto_block and its state arrays) runs over the ARR_SPUREN
// tracks (slot = track), the ARR_RETURNS returns (slot ARR_SPUREN + r, field 0 fader and 1 pan) and the ARR_GRUPPEN groups (slot ARR_AUTO_GRP0 + g, field 0 = fader only).
// The groups come last, so no track or return slot moves. The PM has no slot: the master takes no volume curve.
#pragma once

#include "cypherdj/arr_playback.h"

namespace cdj {

constexpr int ARR_AUTO_GRP0 = ARR_SPUREN + ARR_RETURNS;
constexpr int ARR_AUTO_SLOTS = ARR_AUTO_GRP0 + ARR_GRUPPEN;
// The one mapping between an automation slot and its strip (the w_ index of the Arrangement; the strip index is the chain index, ARR_KETTE_PM = ARR_PM and
// ARR_KETTE_RET0 = ARR_RET0, static_assert in arrangement.h): a track is itself, return slot ARR_SPUREN + r is strip ARR_RET0 + r, group slot ARR_AUTO_GRP0 + g is strip
// ARR_SPUREN + g. The reverse gives -1 for the PM and anything that is not a strip.
constexpr inline int auto_slot_streifen(int slot) {
  return slot < ARR_SPUREN ? slot : slot < ARR_AUTO_GRP0 ? ARR_KETTE_RET0 + (slot - ARR_SPUREN) : ARR_SPUREN + (slot - ARR_AUTO_GRP0);
}
constexpr inline int streifen_auto_slot(int s) {
  return s >= 0 && s < ARR_SPUREN ? s
         : s >= ARR_SPUREN && s < ARR_KETTE_PM ? ARR_AUTO_GRP0 + (s - ARR_SPUREN)
         : s >= ARR_KETTE_RET0 && s < ARR_KETTE_RET0 + ARR_RETURNS ? ARR_SPUREN + (s - ARR_KETTE_RET0)
                                                                   : -1;
}
static_assert(auto_slot_streifen(0) == 0 && auto_slot_streifen(ARR_SPUREN) == ARR_KETTE_RET0 && auto_slot_streifen(ARR_AUTO_GRP0) == ARR_SPUREN &&
                  auto_slot_streifen(ARR_AUTO_SLOTS - 1) == ARR_KETTE_PM - 1 && streifen_auto_slot(ARR_KETTE_PM) == -1 && streifen_auto_slot(ARR_KETTEN) == -1 &&
                  streifen_auto_slot(ARR_KETTE_RET0 + ARR_RETURNS - 1) == ARR_AUTO_GRP0 - 1 && streifen_auto_slot(ARR_SPUREN + 3) == ARR_AUTO_GRP0 + 3,
              "the slot and strip mappings are each other's inverse");

}  // namespace cdj
