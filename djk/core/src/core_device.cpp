// External instruments (spec 2026-12-23 I5 to I7): the core side of a device port, one MIDI cable to hardware. The clock of a port runs while a device of that cable sits
// on a place (/k/ext/clock), Start and Stop follow the user (/k/ext/run), and everything leaves `lead` samples early (/k/ext/lead), so that the device's sound, which
// comes back that late, lands on the beat. ALIGN (/k/ext/probe) measures that time itself: it listens to the noise floor of the input, sends Start before the next clock
// tick (or a test note) and takes the first sample above the floor. Callback thread only, no allocation, no lock.
#include <algorithm>
#include <cmath>
#include <cstring>

#include "cypherdj/core.h"

namespace cdj {

namespace {
constexpr int PROBE_BEFORE = 4800;       // 100 ms of the input before the event: its peak sets the threshold
constexpr int PROBE_LISTEN = 24000;      // 500 ms for an answer
constexpr int PROBE_NOTE = 2400;         // the length of a test note
constexpr float PROBE_FLOOR = 0.002f;    // at least -54 dBFS, and four times the peak before: a line input rests near -90, a quiet drum machine hits at -35
constexpr int LEAD_MAX = 24000;

int device_of(int port) noexcept {
  for (int d = 0; d < PULT_DEVICE_PORTS_N; ++d)
    if (PULT_DEVICE_PORT[d] == port) return d;
  return -1;
}
float betrag(const float* x, int i) noexcept { return x && std::isfinite(x[i]) ? std::fabs(x[i]) : 0.0f; }
}  // namespace

const ClockAus* Kern::device_aus(int port) const noexcept {
  const int d = device_of(port);
  return d < 0 ? nullptr : &dev_[d].aus;
}

void Kern::device_neu_verbunden(int port) noexcept {
  if (const int d = device_of(port); d >= 0) dev_neu_.fetch_or(1u << d, std::memory_order_release);
}

void Kern::device_befehl(const Befehl& c, double beat0) {
  const auto ab = [&](const char* grund) { quittung(c.id, c.quelle, 6, sample_, beat0, grund); };
  const bool cypher = !std::strcmp(c.quelle, "cypher");
  if (cypher && sw_->ki_gestoppt()) return ab("ki_gestoppt");
  const int d = device_of(c.nr);
  if (d < 0) return ab("ausserhalb_bereich");
  DevicePort& p = dev_[d];
  const bool probing = probe_.state != DeviceProbe::idle && probe_.d == d;
  switch (c.art) {
    case Befehl::EXT_CLOCK:
      if (c.an != 0 && c.an != 1) return ab("ausserhalb_bereich");
      if (!c.an) {
        if (probing) probe_fertig(-1);
        p.cypher = false;
      }
      p.clock.clock(c.an != 0);
      break;
    case Befehl::EXT_RUN:
      if (c.an != 0 && c.an != 1) return ab("ausserhalb_bereich");
      if (c.an) {
        if (!p.clock.on()) return ab("ausserhalb_bereich");
        if (probing) return ab("ueberlappung");
        if (p.clock.state() == DeviceClock::stopped) p.cypher = cypher;
        p.clock.run(true);
      } else {
        if (probing) probe_fertig(-1);
        p.cypher = false;
        p.clock.run(false);
      }
      break;
    case Befehl::EXT_LEAD:
      if (c.versatz_f < 0 || c.versatz_f > LEAD_MAX) return ab("ausserhalb_bereich");
      p.lead = c.versatz_f;
      break;
    case Befehl::EXT_PROBE:
      if (c.deck < 1 || c.deck > EIN_PAARE || (c.form != 0 && c.form != 1) || c.fassung < 1 || c.fassung > 16 || c.politik < 0 || c.politik > 127 || !p.clock.on())
        return ab("ausserhalb_bereich");
      if (probe_.state != DeviceProbe::idle || p.clock.state() != DeviceClock::stopped) return ab("ueberlappung");
      probe_ = DeviceProbe{};
      probe_.state = DeviceProbe::before;
      probe_.id = c.id;
      probe_.d = d;
      probe_.paar = c.deck;
      probe_.art = c.form;
      probe_.kanal = c.fassung;
      probe_.ton = c.politik;
      std::memcpy(probe_.quelle, c.quelle, sizeof probe_.quelle);
      probe_.ab = sample_ + PROBE_BEFORE;
      break;
    default:
      return ab("ausserhalb_bereich");
  }
  quittung(c.id, c.quelle, 1, sample_, beat0);
  quittung(c.id, c.quelle, 3, sample_, beat0);
}

void Kern::device_zyklus(const Karte& k, int64_t n0, int n) noexcept {
  const uint32_t neu = dev_neu_.exchange(0, std::memory_order_acquire);
  if (neue_zeitachse_ && probe_.state != DeviceProbe::idle) probe_fertig(-1);
  if (probe_note_aus_ >= 0 && (neue_zeitachse_ || probe_note_aus_ < n0 + n)) {
    midi_aus_[probe_note_port_ - 1].schreibe(neue_zeitachse_ ? 0 : std::max<int64_t>(probe_note_aus_ - n0, 0), static_cast<uint8_t>(0x80 | probe_note_kanal_),
                                             static_cast<uint8_t>(probe_note_ton_), 0);
    probe_note_aus_ = -1;
  }
  if (probe_.state == DeviceProbe::before && n0 >= probe_.ab) {
    probe_.schwelle = std::max(PROBE_FLOOR, 4.0f * probe_.ruhe);
    if (probe_.art == 1) {
      const int port = PULT_DEVICE_PORT[probe_.d];
      midi_aus_[port - 1].schreibe(0, static_cast<uint8_t>(0x90 | (probe_.kanal - 1)), static_cast<uint8_t>(probe_.ton), 100);
      probe_note_port_ = port;
      probe_note_kanal_ = probe_.kanal - 1;
      probe_note_ton_ = probe_.ton;
      probe_note_aus_ = n0 + PROBE_NOTE;
      probe_.ab = n0;
      probe_.state = DeviceProbe::listening;
    } else if (dev_[probe_.d].clock.probe()) {
      probe_.state = DeviceProbe::armed;
    } else {
      probe_fertig(-1);
    }
  }
  for (int d = 0; d < PULT_DEVICE_PORTS_N; ++d) {
    DevicePort& p = dev_[d];
    if (neu & (1u << d)) p.clock.reconnected();
    if (p.cypher && sw_->ki_gestoppt()) {   // Stop Cypher stops what Cypher started
      p.clock.run(false);
      p.cypher = false;
    }
    p.aus.leer();
    const int start = p.clock.zyklus(k, n0, n, p.lead, takt_beats_, neue_zeitachse_, p.aus);
    if (start >= 0 && probe_.state == DeviceProbe::armed && probe_.d == d) {
      probe_.ab = n0 + start;
      probe_.schwelle = std::max(PROBE_FLOOR, 4.0f * probe_.ruhe);
      probe_.state = DeviceProbe::listening;
    }
    const int an = p.clock.on() ? 1 : 0, lauf = p.clock.state();
    if (an == p.gemeldet_an && lauf == p.gemeldet_lauf && p.lead == p.gemeldet_lead) continue;
    const bool erst = p.gemeldet_an < 0 && !an && p.lead == 0;   // nothing to say about a port that was never used
    p.gemeldet_an = an;
    p.gemeldet_lauf = lauf;
    p.gemeldet_lead = p.lead;
    if (erst) continue;
    Ereignis e{};
    e.art = Ereignis::EXT;
    e.sample = n0;
    e.deck = PULT_DEVICE_PORT[d];
    e.status = an;
    e.fassung = lauf;
    e.teil = static_cast<int32_t>(p.lead);
    melde(e);
  }
}

void Kern::ext_zyklus(const Karte& k, int64_t n0, int n) noexcept {
  arr_->ext_vorschau_leeren();
  sw_->wartende([&](int regler, double beat, float nach) { arr_->ext_vorschau(regler, beat, nach); });
  for (auto& s : arr_ext_) s->zyklus_ende(k, n0, n, midi_aus_[s->port() - 1]);
}

void Kern::device_hoeren(int64_t s0, int m) noexcept {
  if (probe_.state == DeviceProbe::idle) return;
  const int k = probe_.paar - 1;
  const float* l = ein_da_[k][0] ? quell_.ein_l[k] : nullptr;
  const float* r = ein_da_[k][1] ? quell_.ein_r[k] : nullptr;
  for (int i = 0; i < m; ++i) {
    const float v = std::max(betrag(l, i), betrag(r, i));
    if (probe_.state != DeviceProbe::listening) {
      probe_.ruhe = std::max(probe_.ruhe, v);
      continue;
    }
    const int64_t seit = s0 + i - probe_.ab;
    if (seit < 0) continue;
    if (v > probe_.schwelle) return probe_fertig(static_cast<int>(seit));
    if (seit >= PROBE_LISTEN) return probe_fertig(-1);
  }
}

void Kern::probe_fertig(int samples) noexcept {
  if (probe_.art == 0) dev_[probe_.d].clock.probe_end();   // Stop: the device started for the measurement only
  probe_.state = DeviceProbe::idle;
  Ereignis e{};
  e.art = Ereignis::EXT_PROBE;
  e.sample = sample_;
  e.id = probe_.id;
  e.deck = PULT_DEVICE_PORT[probe_.d];
  e.status = samples;
  e.nframes = zyklus_n_;
  melde(e);
}

}  // namespace cdj
