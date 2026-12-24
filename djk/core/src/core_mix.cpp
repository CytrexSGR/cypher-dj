// 1.15 A6: /zustand/mix feed (Kern::mix_zustand), modelled on Kern::komp_zustand (core_deck.cpp). Runs in the callback thread right
// after the cycle's clock events, so the Mixer getters read the DSP objects the same thread ran in the previous block.
#include <cstdio>

#include "cypherdj/core.h"

namespace cdj {

// Per channel with a running tool (gate on a source channel, multiband or channel limiter on a bus) at every multiple of 4800 samples (10 Hz): one
// MIX_ZUSTAND event, pfad = channel, pegel[0] gate, pegel[1..3] multiband low/mid/high, pegel[4] channel limiter, all reductions in dB
// >= 0 (D10). A channel whose tools all switch off publishes nothing any more (the page shows "–", no reading, 500 ms after the last event).
// The channel limiter (A5b) is a criterion since A5c: a bus whose only running tool is the limiter publishes too (kanal_limiter_aktiv).
void Kern::mix_zustand(int64_t n0, int n) {
  constexpr int64_t ABSTAND = 4800;
  const int64_t naechstes = (n0 + ABSTAND - 1) / ABSTAND * ABSTAND;
  if (naechstes >= n0 + n || !mixer_) return;
  for (int k = 0; k < MIX_KANAELE; ++k) {
    if (!mixer_->gate_aktiv(k) && !mixer_->mb_aktiv(k) && !mixer_->kanal_limiter_aktiv(k)) continue;
    const int bus = bus_of_mix_index(k) - 1;   // 0-based bus index, -1 for a place strip
    Ereignis e{};
    e.art = Ereignis::MIX_ZUSTAND;
    e.sample = n0;
    std::snprintf(e.pfad, sizeof e.pfad, "%s", Mixer::kanal_name(k));
    e.pegel[0] = mixer_->gate_reduktion_db(k);
    e.pegel[1] = mixer_->mb_reduktion_db(bus, 0);
    e.pegel[2] = mixer_->mb_reduktion_db(bus, 1);
    e.pegel[3] = mixer_->mb_reduktion_db(bus, 2);
    e.pegel[4] = mixer_->kanal_limiter_reduktion_db(bus);
    melde(e);
  }
}

}  // namespace cdj
