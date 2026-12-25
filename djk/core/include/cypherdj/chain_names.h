// Names of the effect-chain slots (INTERFACES section 1.5, "Effect chains"). Every place strip and the DJ master carry CHAIN_SLOTS graph
// slots: slot 1 is the strip itself (deck/1, master), slot n is <strip>.<n>. Strips are numbered places first (0 .. PULT_PLACES - 1), then master.
#pragma once
#include <string_view>

#include "cypherdj/pult_table.h"

namespace cdj {

constexpr int CHAIN_SLOTS = PULT_CHAIN_SLOTS;
constexpr int CHAIN_STRIPS = PULT_PLACES + 1;   // the places, then the master
constexpr int CHAIN_MASTER = PULT_PLACES;       // strip number of the master chain

constexpr const char* chain_strip_path(int strip) noexcept {
  if (strip >= 0 && strip < PULT_PLACES) return PULT_CONTAINER_PFAD[strip];
  return strip == CHAIN_MASTER ? "master" : "";
}

// "deck/1" -> (0, 0), "deck/1.3" -> (0, 2), "master.2" -> (CHAIN_MASTER, 1); false for anything else. slot counts from 0.
constexpr bool chain_slot_of(std::string_view name, int& strip, int& slot) noexcept {
  int s = 0;
  if (name.size() > 2 && name[name.size() - 2] == PULT_CHAIN_SEPARATOR) {
    const char d = name.back();
    if (d < '2' || d > static_cast<char>('0' + CHAIN_SLOTS)) return false;
    s = d - '1';
    name.remove_suffix(2);
  }
  for (int c = 0; c < CHAIN_STRIPS; ++c) {
    if (name != chain_strip_path(c)) continue;
    strip = c;
    slot = s;
    return true;
  }
  return false;
}

// The order of the slots from the value of <strip>/order, a Lehmer code (0 = slot order). perm[position] = slot, both from 0. A code outside the range is taken as 0.
constexpr void chain_order_decode(int code, int (&perm)[CHAIN_SLOTS]) noexcept {
  int count = 1;
  for (int n = 2; n <= CHAIN_SLOTS; ++n) count *= n;
  if (code < 0 || code >= count) code = 0;
  int pool[CHAIN_SLOTS] = {};
  for (int i = 0; i < CHAIN_SLOTS; ++i) pool[i] = i;
  int weight = count / CHAIN_SLOTS;
  for (int i = 0; i < CHAIN_SLOTS; ++i) {
    const int d = code / weight;
    code %= weight;
    perm[i] = pool[d];
    for (int j = d; j + 1 < CHAIN_SLOTS - i; ++j) pool[j] = pool[j + 1];
    if (i + 1 < CHAIN_SLOTS) weight /= CHAIN_SLOTS - 1 - i;
  }
}

}  // namespace cdj
