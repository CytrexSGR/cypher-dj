// Rollslip Task 9 (INTERFACES 4.8, /erz/cc): the CC lane of a stream. A window replaces the CCs of its range exactly like it replaces the
// events (same counters of /erz/quittung); a MIDI stream sends them as `B0|channel cc round(wert * 127)` at llround(sample_at(beat)) minus the
// same lead as its notes, in front of a note of the same sample (the stable sort of the port output keeps the order of writing). Streams that
// play in the core (kit, graph) accept and count the CCs and sound nothing. Everything here runs in the callback: fixed sizes, no allocation.
#include <algorithm>
#include <cmath>
#include <cstring>

#include "cypherdj/generator.h"

namespace cdj {

void Erzeuger::cc_einsetzen(Strom& s, const ErzFenster& f, double lo, ErzZaehler& z) {
  int w = 0;  // 1. CCs not yet played in [lo, bis) fall away
  for (int i = 0; i < s.n_cc; ++i) {
    const ErzCc& c = s.cc[i];
    if (c.beat >= lo && c.beat < f.bis_beat) ++z.verworfen;
    else s.cc[w++] = c;
  }
  s.n_cc = w;
  for (int j = 0; j < f.n_cc; ++j) {  // 2. insert sorted (after equal beats: the window's order stays); the past and an overflow are not played
    const ErzCc& c = f.cc[j];
    if (c.beat < lo) {
      ++z.zu_spaet;
      continue;
    }
    if (s.n_cc >= ERZ_SCHLANGE) {
      ++z.voll;
      continue;
    }
    int p = s.n_cc;
    while (p > 0 && s.cc[p - 1].beat > c.beat) {
      s.cc[p] = s.cc[p - 1];
      --p;
    }
    s.cc[p] = c;
    ++s.n_cc;
    ++z.eingefuegt;
  }
}

void Erzeuger::cc_block(Strom& s, const Karte& k, int64_t n0, int n, MidiAus* midi, int64_t zyklus_n0) {
  if (s.n_cc == 0) return;
  const bool spielt = midi && s.midi_port > 0 && s.gesetzt && !s.bk;
  const int64_t vor = vorhalt(s);  // the lead of the notes of this stream (kit and graph streams: none)
  const uint8_t ch = (uint8_t)(s.midi_kanal - 1);
  int faellig = 0;
  while (faellig < s.n_cc) {
    const ErzCc& c = s.cc[faellig];
    const int64_t smp = std::llround(k.sample_at(c.beat)) - vor;
    if (smp >= n0 + n) break;  // sorted by beat
    ++faellig;
    if (spielt)
      midi[s.midi_port - 1].schreibe(std::max(smp, n0) - zyklus_n0, (uint8_t)(0xB0 | ch), c.cc & 0x7f,
                                     (uint8_t)std::clamp((int)std::lround(c.wert * 127.0f), 0, 127));
  }
  if (faellig > 0) {
    std::memmove(s.cc, s.cc + faellig, sizeof(ErzCc) * (size_t)(s.n_cc - faellig));
    s.n_cc -= faellig;
  }
}

}  // namespace cdj
