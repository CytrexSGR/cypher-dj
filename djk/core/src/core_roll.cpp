// Note repeat (§4.11 /k/arr/roll): the command and the hits of each cycle. The grid and the lease live in roll_table.h; a hit is the same call as a held
// key (Arrangement::live_note), stamped at its sample inside the cycle, so no arm and no transport are needed. Callback thread, no allocation.
#include <cmath>
#include <cstring>

#include "cypherdj/core.h"

namespace cdj {

void Kern::roll_befehl(const Befehl& c, double beat0) {
  auto ab = [&](const char* grund) { quittung(c.id, c.quelle, 6, sample_, beat0, grund); };
  const bool cypher = !std::strcmp(c.quelle, "cypher");
  if (cypher && sw_->ki_gestoppt()) return ab("ki_gestoppt");
  if (c.nr < 1 || c.nr > ARR_SPUREN) return ab("spur_bereich");
  const bool aus = c.fassung == 0 || c.wert_beats == 0.0;
  if (c.politik < 0 || c.politik > 127 || c.fassung < 0 || c.fassung > 127) return ab("ausserhalb_bereich");
  if (!aus && (!(c.wert_beats >= ROLL_LEN_MIN - 1e-9 && c.wert_beats <= ROLL_LEN_MAX + 1e-9) || !std::isfinite(c.ab_beat) ||
               !(c.wert >= 0.5f && c.wert <= 0.8001f)))
    return ab("ausserhalb_bereich");
  const uint8_t ton = static_cast<uint8_t>(c.politik);
  if (aus) {
    rolls_.end(c.nr - 1, ton, [this](int spur0, int offset, uint8_t t, uint8_t vel, bool an) {
      arr_->live_note(spur0, Arrangement::live_ziel(sample_, static_cast<uint32_t>(offset), zyklus_n_), t, vel, an);
    });
  } else if (!rolls_.set(c.nr - 1, ton, static_cast<uint8_t>(c.fassung), c.wert_beats, c.ab_beat, c.wert, cypher)) {
    return ab("kein_platz");
  }
  quittung(c.id, c.quelle, 1, sample_, beat0);
  quittung(c.id, c.quelle, 3, sample_, beat0);
}

void Kern::roll_zyklus(const Karte& karte, double beat0, int64_t n0, int n) {
  if (rolls_.active() == 0) return;
  rolls_.cycle(
      beat0, karte.beat_at(static_cast<double>(n0 + n)), n0, n, sw_->ki_gestoppt(), [&](double beat) { return karte.sample_at(beat); },
      [this, n0](int spur0, int offset, uint8_t ton, uint8_t vel, bool an) {
        arr_->live_note(spur0, Arrangement::live_ziel(n0, static_cast<uint32_t>(offset), zyklus_n_), ton, vel, an);
      });
}

}  // namespace cdj
