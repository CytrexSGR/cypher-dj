// Live performance state of the keys (sustain pedal, CC64) that every instrument kind shares. Callback thread only, no allocation, no lock.
//
// The pedal is bookkeeping on the key events, not a feature of a sink: while the pedal is down, the off of a key is held back (not handed to
// any instrument), and when the pedal goes up the held-back offs are released together, at the stamp of the pedal event. So a Baukasten graph, a
// host plugin, a kit and an RB-338 all hold their notes the same way, and a plugin never sees CC64 (no second pedal inside the plugin).
//   * A key struck again while its off is held back clears the held-back off (the instruments retrigger on the new on, as for any repeated key);
//     the next release of that key is held back again while the pedal is down.
//   * A key that is still physically down when the pedal goes up is not released (it has no held-back off).
//   * The pedal is down from value 64 up (the MIDI convention); a repeated down or up changes nothing.
//   * One state for all midi_ein places and channels (like the held bit per pitch of the live keys).
#pragma once

#include <cstdint>

namespace cdj {

// Pitch bend of the keyboard wheel (0xE0): 14 bit, 8192 = centre. The range of the wheel in semitones is a default of the Baukasten sinks (the host plugins have their own
// range and get the raw bend), and the glide that keeps the wheel free of zipper steps: the bend of one cycle is reached linearly over BEND_GLEIT samples (5 ms at 48 kHz).
constexpr int BEND_MITTE = 8192;
constexpr float BEND_BEREICH_ST = 2.0f;
constexpr int64_t BEND_GLEIT = 240;
// The 14-bit value of a 3-byte pitch bend message.
inline int bend_wert(uint8_t lsb, uint8_t msb) noexcept { return (static_cast<int>(msb & 0x7f) << 7) | (lsb & 0x7f); }
// Semitones of a 14-bit wheel value for a range: exactly 0 at the centre, never beyond +-range.
inline float bend_halbtoene(int wert14, float bereich = BEND_BEREICH_ST) noexcept {
  const int w = wert14 < 0 ? 0 : (wert14 > 16383 ? 16383 : wert14);
  return static_cast<float>(w - BEND_MITTE) / static_cast<float>(BEND_MITTE) * bereich;
}

// The mod wheel (CC1) as the 0..1 value the instruments see: 0 exactly at 0, 1 at 127. MOD_GLEIT: glide of a Baukasten sink in samples (5 ms at 48 kHz; the 7-bit steps would zipper).
constexpr int64_t MOD_GLEIT = 240;
inline float mod_wert(int cc) noexcept {
  const int w = cc < 0 ? 0 : (cc > 127 ? 127 : cc);
  return static_cast<float>(w) / 127.0f;
}

class Pedal {
 public:
  bool unten() const noexcept { return unten_; }
  // One key event. true: hand it on as it is. false: an off held back by the pedal (released by pedal() or dropped by leeren()).
  bool taste(uint8_t ton, bool an) noexcept {
    ton &= 0x7f;
    const uint64_t m = uint64_t{1} << (ton & 63);
    uint64_t& h = gehalten_[ton >> 6];
    if (an) {
      h &= ~m;
      return true;
    }
    if (!unten_) return true;
    h |= m;
    return false;
  }
  // CC64 with its value. Returns true when the pedal went up and lose[0..1] now holds the keys whose off was held back (bit = note) to release; the set is empty afterwards.
  bool pedal(uint8_t wert, uint64_t lose[2]) noexcept {
    const bool jetzt = (wert & 0x7f) >= 64;
    if (jetzt == unten_) return false;
    unten_ = jetzt;
    if (jetzt) return false;
    lose[0] = gehalten_[0];
    lose[1] = gehalten_[1];
    gehalten_[0] = gehalten_[1] = 0;
    return (lose[0] | lose[1]) != 0;
  }
  // Everything is closed elsewhere (a midi_ein went away): forget the pedal and the held-back offs.
  void leeren() noexcept {
    unten_ = false;
    gehalten_[0] = gehalten_[1] = 0;
  }
  int gehalten() const noexcept { return __builtin_popcountll(gehalten_[0]) + __builtin_popcountll(gehalten_[1]); }

 private:
  bool unten_ = false;
  uint64_t gehalten_[2] = {0, 0};
};

}  // namespace cdj
