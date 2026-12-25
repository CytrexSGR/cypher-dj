// D1 K2b: ein Zyklus eines Wirt-Slot-Ausgangs arr_midi_<s> des Kerns ohne JACK, für process() in main.cpp und für Tests:
// zuerst der All-Off-Plan bei Versatz 0 (F06, edges.h), dann die Ereignisse des Zyklus stabil nach Versatz sortiert (ein
// Off vor einem On am selben Sample bleibt davor), nur Versatz < n. Dieselbe Reihenfolge wie die Schleife der
// Studio-Ströme midi_aus_<p> in process(); die bleibt nach Spec 6.28 wörtlich und benutzt diese Funktion nicht.
// schreibe(t, bytes) schreibt drei Bytes und liefert true, wenn sie Platz fanden. Echtzeit: keine Allokation.
#pragma once

#include <cstdint>
#include <utility>

#include "cypherdj/clock_bar.h"
#include "cypherdj/generator.h"
#include "cypherdj/edges.h"

namespace cdj {

// One cycle of a device port (external instruments, spec 2026-12-23 I5): the all-off plan first, then the one-byte clock events (`uhr`, ascending) and the notes (`m`,
// sorted stably here) merged by offset, the clock first on the same sample; only offsets < n. schreibe(t, bytes, length) writes and says whether it fitted.
template <class Schreibe>
AllAusPlan::Ergebnis device_port_zyklus(AllAusPlan& plan, int64_t jetzt_ns, const uint8_t (*allaus)[3], const MidiAus& m, const ClockAus& uhr, uint32_t n,
                                        Schreibe&& schreibe) {
  const AllAusPlan::Ergebnis r = plan.zyklus(jetzt_ns, [&](int i) { return schreibe(0u, allaus[i], 3); });
  int idx[ERZ_MIDI_EV];
  for (int i = 0; i < m.n; ++i) idx[i] = i;
  for (int i = 1; i < m.n; ++i)
    for (int j = i; j > 0 && m.ev[idx[j]].t < m.ev[idx[j - 1]].t; --j) std::swap(idx[j], idx[j - 1]);
  int c = 0;
  for (int i = 0; i <= m.n; ++i) {
    const uint32_t bis = i < m.n ? m.ev[idx[i]].t : n;
    for (; c < uhr.n && uhr.ev[c].t <= bis; ++c)
      if (uhr.ev[c].t < n) schreibe(uhr.ev[c].t, &uhr.ev[c].b, 1);
    if (i < m.n && m.ev[idx[i]].t < n) {   // program change and channel pressure are two bytes long, everything else here three
      const uint8_t art = m.ev[idx[i]].b[0] & 0xF0;
      schreibe(m.ev[idx[i]].t, m.ev[idx[i]].b, art == 0xC0 || art == 0xD0 ? 2 : 3);
    }
  }
  return r;
}

template <class Schreibe>
AllAusPlan::Ergebnis midi_zyklus(AllAusPlan& plan, int64_t jetzt_ns, const uint8_t (*allaus)[3], const MidiAus& m,
                                 uint32_t n, Schreibe&& schreibe) {
  const AllAusPlan::Ergebnis r = plan.zyklus(jetzt_ns, [&](int i) { return schreibe(0u, allaus[i]); });
  int idx[ERZ_MIDI_EV];
  for (int i = 0; i < m.n; ++i) idx[i] = i;
  for (int i = 1; i < m.n; ++i)  // Einfügesortierung, stabil
    for (int j = i; j > 0 && m.ev[idx[j]].t < m.ev[idx[j - 1]].t; --j) std::swap(idx[j], idx[j - 1]);
  for (int i = 0; i < m.n; ++i) {
    const MidiAus::Ev& ev = m.ev[idx[i]];
    if (ev.t < n) schreibe(ev.t, ev.b);
  }
  return r;
}

}  // namespace cdj
