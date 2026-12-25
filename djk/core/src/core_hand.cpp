// Scheibe 35 (Teil A, MVP): Kern-Hand (INTERFACES §2 Hand, §5.8, §7.1 bis §7.3, §17 „Die Hand (MIDI) wird nie
// blockiert“; ADR 014, ADR 023 Punkt 2). Die MIDI-Ereignisse eines Zyklus kommen roh über hand_midi() herein und werden
// in zyklus() nach dem Einsortieren der Befehle mit dem Blockanfang übersetzt (hand_in.h, Plan 35 E1): Griffe gehen mit
// ihrem Sample in die Hand-Schlange (Scheibe 25) und von dort ins Stellwerk, das erster Wert, Totzone, Übernahme und
// Halter am selben Sample entscheidet. Echtzeitfest: keine Allokation, keine Sperre, kein I/O.
#include <cmath>
#include <cstring>

#include "cypherdj/core.h"
#include "cypherdj/pult_table.h"
#include "hand/led.h"

namespace cdj {

namespace sw = cypherdj::stellwerk;

namespace {
void kopiere_text(char* ziel, size_t n, const char* q) {
  size_t i = 0;
  for (; i + 1 < n && q && q[i]; ++i) ziel[i] = q[i];
  ziel[i] = '\0';
}
}  // namespace

void Kern::setze_mapping(const hand::Mapping* m) noexcept {
  mapping_ = m;
  hand_ein_.mapping(m);
  led_neu_.store(true, std::memory_order_release);  // B3: the new mapping's LEDs are all unknown to the device
}

void Kern::hand_midi(const uint8_t* daten, size_t groesse, uint32_t versatz) noexcept {
  if (n_midi_ >= MAX_MIDI) {  // Plan 35: höchstens 256 je Zyklus, Überlauf gezählt
    ++hand_ueberlauf_;
    return;
  }
  if (groesse == 0 || groesse > 3) {  // Hand-Nachrichten (Note, CC) haben 3 Bytes; SysEx und Echtzeit-Bytes nicht
    ++hand_ohne_wirkung_;
    return;
  }
  MidiRoh& m = midi_[n_midi_++];
  std::memcpy(m.d, daten, groesse);
  m.groesse = static_cast<uint8_t>(groesse);
  m.versatz = versatz;
}

int Kern::led_zustand(const char* name) const noexcept {
  const int e = led_kern_eigen(name);
  if (e == 0) return sw_->ki_gestoppt() ? 1 : 0;
  if (e > 10) return decks_ && decks_->roll[e - 11].an ? 1 : 0;  // rollslip: deck<n>_roll lights while the roll is on
  if (e > 0) return decks_ && decks_->deck[e - 1].loop_aktiv() && !decks_->roll[e - 1].an ? 1 : 0;  // the roll's loop is not the user's loop
  for (int i = 0; i < n_led_ext_; ++i)
    if (std::strcmp(led_ext_[i].name, name) == 0) return led_ext_[i].zustand;
  return 0;
}

int Kern::hand_led_hole(uint8_t (*aus)[3], int max) noexcept {
  const bool alle = led_neu_.exchange(false, std::memory_order_acq_rel);
  const hand::Mapping* m = mapping_;
  if (!m) return 0;
  if (alle)
    for (int i = 0; i < hand::MAX_LEDS; ++i) led_gesendet_[i] = -1;
  if (max > LED_MAX_JE_ZYKLUS) max = LED_MAX_JE_ZYKLUS;
  int n = 0;
  for (int i = 0; i < m->n_leds && n < max; ++i) {
    const int z = led_zustand(m->led[i].name);
    if (z == led_gesendet_[i]) continue;
    if (hand::led_nachricht(*m, m->led[i].name, z, aus[n]) != 3) continue;
    led_gesendet_[i] = static_cast<int8_t>(z);
    ++n;
  }
  return n;
}

void Kern::setze_lern_mapping(const hand::Mapping* m, int port) noexcept {
  if (port < 0 || port >= MIDI_EIN_PORTS) return;
  lern_mapping_[port] = m;
  hand_ein_.mapping_ein(m, port);
}

// I08: die in midi_ein() gesammelten Ereignisse dieses Zyklus mit dem Kern-Sample der Achse stempeln (nach dem Einsortieren, also nach einem
// /k/set/neu auf der neuen Achse) und, wenn kein anderer Leser eingetragen ist, den Ring räumen (nur der Kern ist dann Leser).
// S19: with a learn table (slots 1..8, one per port) the events of that port are translated as well; the raw ring keeps receiving every event.
void Kern::midi_ein_stempeln(int n) noexcept {
  if (lern_an_ && (lern_rest_ -= n) <= 0) lern_an_ = false;
  {   // 1.8 T7b: a midi_ein went away (any of bits 8..15 of the connection mask fell): a key held on an armed track would never get its off
    const uint32_t vb = ein_verbunden_.load(std::memory_order_relaxed);
    constexpr uint32_t MIDI_BITS = ((1u << PULT_MASK_CONNECTION_MIDI_IN_PORTS_WIDTH) - 1u) << PULT_MASK_CONNECTION_MIDI_IN_PORTS_FROM;
    if ((ein_verb_gesehen_ & ~vb & MIDI_BITS) != 0) {
      arr_->live_alle_aus(sample_);
      erz_->tasten_alle_aus();   // Task N2: the keys held on the stream of /k/live/tasten close as well
      pedal_.leeren();           // everything is closed: the pedal and the offs it held back go with it
      for (int p = 0; p < MIDI_EIN_PORTS; ++p)
        if (((ein_verb_gesehen_ & ~vb) >> (PULT_MASK_CONNECTION_MIDI_IN_PORTS_FROM + p)) & 1u) {
          note_port_weg(p);   // /e/note: the page server learns that the held keys ended
          pad_port_weg(p);    // live capture K2: the held pad hits of the port end with /e/pad vel 0 (live_alle_aus above closed their notes)
          lern_port_weg(p, n);   // and the learned keys held on it are let go
        }
    }
    ein_verb_gesehen_ = vb;
  }
  int bend14 = -1;   // pitch wheel of this cycle: the last 0xE0 on any midi_ein place (coalesced, one event per cycle for the instruments)
  int64_t bend_z = 0;
  int mod7 = -1;     // mod wheel (CC1) of this cycle, coalesced the same way
  int64_t mod_z = 0;
  aufnahme_.midi_beginn();   // 1.8 T7a: the recorder keeps the events of ONE cycle; this stamping runs before arr_->block and before Aufnahme::block of the cycle
  for (int i = 0; i < n_midi_ein_; ++i) {
    const MidiRoh& m = midi_ein_roh_[i];
    midi_ein_.schiebe(sample_, m.versatz, m.d, m.groesse);
    // armed for a key (an 2): the next pad or button press is captured before anything plays it; releases pass
    if (lern_an_ && lern_tasten_ && m.groesse == 3 && ((m.d[0] & 0xF0) == 0x90 || (m.d[0] & 0xF0) == 0xB0) && m.d[2] != 0) {
      lern_melden(1 + m.port, m.d, m.versatz);
      continue;
    }
    // Live capture K2: a note of a pad map (/k/live/pads) is a pad hit. It plays only its target track, is reported as /e/pad and is consumed here: the recorder of the armed track, the
    // armed tracks, the stream of /k/live/tasten, /e/note and the pedal never see it. A note that the learn table of its place maps stays a button and is never a hit.
    bool pad = false;
    if (m.groesse == 3 && ((m.d[0] & 0xF0) == 0x80 || (m.d[0] & 0xF0) == 0x90)) {
      const int kanal = (m.d[0] & 0x0F) + 1;
      const hand::Mapping* pm = m.port < MIDI_EIN_PORTS ? lern_mapping_[m.port] : nullptr;
      const bool gelernt = pm && hand::suche(*pm, hand::NachrichtTyp::note, kanal, m.d[1]) >= 0;
      pad = pad_treffer(m.port, kanal, m.d[1], (m.d[0] & 0xF0) == 0x90 ? m.d[2] : 0, Arrangement::live_ziel(sample_, m.versatz, n), m.versatz, gelernt);
    }
    if (!pad) aufnahme_.midi(sample_ + static_cast<int64_t>(m.versatz), m.d, m.groesse);   // 1.8 T7a: the same stamp as the ring above (cycle start + JACK offset)
    if (m.groesse == 3) {   // 1.8 T7b: live notes on every MIDI-armed instrument track, also when nothing records; the stamp is clamped into the first sub-block
      const uint8_t t = m.d[0] & 0xF0;
      const int64_t z = Arrangement::live_ziel(sample_, m.versatz, n);
      const hand::Mapping* lm = m.port < MIDI_EIN_PORTS ? lern_mapping_[m.port] : nullptr;
      // One key to both consumers: the armed tracks (ascending track order) and the stream of /k/live/tasten. Task N2: a note that the learn table of its place maps is a button,
      // not a key: it only triggers its action. Live capture K2: the armed tracks respect the learn table the same way the stream does (a learned pad no longer plays the armed track).
      auto taste = [&](uint8_t ton, uint8_t vel, bool an) {
        if (lm && hand::suche(*lm, hand::NachrichtTyp::note, (m.d[0] & 0x0F) + 1, ton) >= 0) return;
        aufnahme_.midi_maske().je_bit([&](int b) { arr_->live_note(b, z, ton, vel, an); });
        erz_->taste(ton, vel, an, z);
      };
      if (t == 0xE0) {
        bend14 = bend_wert(m.d[1], m.d[2]);
        bend_z = z;
      } else if (t == 0x80 || t == 0x90) {
        const bool an = t == 0x90 && m.d[2] != 0;
        // the PLAYED key (before the pedal filters); offs the pedal lets go later are not reported again. A pad hit was consumed above.
        if (!pad) {
          note_melden(m.port, m.d[1], an ? m.d[2] : 0, m.versatz);
          if (pedal_.taste(m.d[1], an)) taste(m.d[1], m.d[2], an);   // an off held back by the sustain pedal waits for the pedal
        }
      } else if (t == 0xB0 && m.d[1] == 1 && !(lm && hand::suche(*lm, hand::NachrichtTyp::cc, (m.d[0] & 0x0F) + 1, 1) >= 0)) {
        // mod wheel (a CC1 that the learn table of its place maps is a knob of that table, not the wheel)
        mod7 = m.d[2] & 0x7f;
        mod_z = z;
      } else if (t == 0xB0 && m.d[1] == 64 && !(lm && hand::suche(*lm, hand::NachrichtTyp::cc, (m.d[0] & 0x0F) + 1, 64) >= 0)) {
        // sustain pedal (a CC64 that the learn table of its place maps is a knob of that table, not a pedal): released keys go off together at the stamp of the pedal event
        uint64_t lose[2];
        if (pedal_.pedal(m.d[2], lose))
          for (int b = 0; b < 2; ++b)
            for (uint64_t bits = lose[b]; bits != 0; bits &= bits - 1) taste(static_cast<uint8_t>(b * 64 + __builtin_ctzll(bits)), 0, false);
      }
    }
    // S19 capture: the first 3-byte CC after arming is reported and consumed (also without a learn table)
    if (lern_an_ && !lern_tasten_ && m.groesse == 3 && (m.d[0] & 0xF0) == 0xB0) {
      lern_melden(1 + m.port, m.d, m.versatz);
      continue;
    }
    if (!lern_mapping_[m.port]) continue;
    if (m.groesse == 3) lern_taste_merken(m.port, m.d);
    lern_ein(m.port, m.d, m.groesse, m.versatz, n);
  }
  seite_melden();   // learn page targets task 1: the page target presses of this cycle (slots 1..8), in order, before the wheels
  makro_ausfuehren();   // control macros of this cycle (slots 1..8)
  if (bend14 >= 0) {   // pitch wheel: every armed track and the stream of /k/live/tasten get the value the wheel had at the end of the cycle
    aufnahme_.midi_maske().je_bit([&](int b) { arr_->live_bend(b, bend_z, bend14); });
    erz_->bend(bend14, bend_z);
  }
  if (mod7 >= 0) {   // mod wheel: the same two consumers
    aufnahme_.midi_maske().je_bit([&](int b) { arr_->live_mod(b, mod_z, mod7); });
    erz_->mod(mod7, mod_z);
  }
  n_midi_ein_ = 0;
  if (!midi_ein_extern_.load(std::memory_order_relaxed)) {
    MidiEinEreignis e;
    while (midi_ein_.hole(e)) {}
  }
}

void Kern::lern_ein(int port, const uint8_t* d, size_t groesse, uint32_t versatz, int n) noexcept {
  HandAktion a;
  if (!hand_ein_.ereignis_ein(d, groesse, versatz, sample_, static_cast<uint32_t>(n), *sw_, &a, port)) {
    ++lern_ohne_wirkung_;
    return;
  }
  hand_aktion(a, &lern_ereignisse_, &lern_ohne_wirkung_, 1 + port);
}

void Kern::lern_taste_merken(int port, const uint8_t* d) noexcept {
  const int typ = (d[0] & 0xF0) == 0xB0 ? 0 : 1, kanal = d[0] & 0x0F, nr = d[1] & 0x7F;
  if ((d[0] & 0xF0) != 0x80 && (d[0] & 0xF0) != 0x90 && (d[0] & 0xF0) != 0xB0) return;
  const hand::Mapping& m = *lern_mapping_[port];
  const int i = hand::suche(m, typ == 0 ? hand::NachrichtTyp::cc : hand::NachrichtTyp::note, kanal + 1, static_cast<uint8_t>(nr));
  if (i < 0 || m.eintrag[i].art != hand::Art::taste) return;   // a knob has no release
  const bool druck = typ == 0 ? d[2] >= 64 : (d[0] & 0xF0) == 0x90 && d[2] != 0;   // as Uebersetzer::ereignis reads it
  const uint64_t bit = uint64_t{1} << (nr & 63);
  if (druck) lern_gehalten_[port][typ][kanal][nr >> 6] |= bit; else lern_gehalten_[port][typ][kanal][nr >> 6] &= ~bit;
}

void Kern::lern_port_weg(int port, int n) noexcept {
  if (port < 0 || port >= MIDI_EIN_PORTS) return;
  for (int typ = 0; typ < 2; ++typ)
    for (int kanal = 0; kanal < 16; ++kanal)
      for (int w = 0; w < 2; ++w) {
        for (uint64_t bits = lern_gehalten_[port][typ][kanal][w]; bits != 0; bits &= bits - 1) {
          if (!lern_mapping_[port]) break;
          const uint8_t d[3] = {static_cast<uint8_t>((typ == 0 ? 0xB0 : 0x80) | kanal), static_cast<uint8_t>(w * 64 + __builtin_ctzll(bits)), 0};
          lern_ein(port, d, 3, 0, n);
        }
        lern_gehalten_[port][typ][kanal][w] = 0;
      }
}

void Kern::hand_zyklus(int64_t n0, int n) {
  if (neu_verbunden_.exchange(false, std::memory_order_acq_rel)) sw_->stellung_vergessen();  // §7.3 Punkt 2
  HandAktion a;
  for (int i = 0; i < n_midi_; ++i) {
    const MidiRoh& m = midi_[i];
    // S19 capture: a CC on hand_in is reported (the user picked the wrong input) but not consumed
    if (lern_an_ && m.groesse == 3 && ((m.d[0] & 0xF0) == 0xB0 || (lern_tasten_ && (m.d[0] & 0xF0) == 0x90)) && (!lern_tasten_ || m.d[2] != 0))
      lern_melden(0, m.d, m.versatz);
    if (!hand_ein_.ereignis(m.d, m.groesse, m.versatz, n0, static_cast<uint32_t>(n), *sw_, &a)) {
      ++hand_ohne_wirkung_;
      continue;
    }
    hand_aktion(a, &hand_ereignisse_, &hand_ohne_wirkung_, 0);
  }
  seite_melden();   // learn page targets task 1: the page target presses of slot 0 in this cycle
  makro_ausfuehren();   // control macros of slot 0 in this cycle
  n_midi_ = 0;
}

// S19: report a captured CC (or, armed for keys, a note as nr + 128) as GELERNT and disarm. belegt: the base mapping (slot 0) already uses it.
void Kern::lern_melden(int quelle, const uint8_t* d, uint32_t versatz) noexcept {
  const int kanal = (d[0] & 0x0F) + 1, nr = d[1] & 0x7F;
  const bool note = (d[0] & 0xF0) == 0x90;
  Ereignis x{};
  x.art = Ereignis::GELERNT;
  x.sample = sample_ + versatz;
  x.id = lern_id_;
  x.deck = quelle;
  x.fassung = kanal;
  x.teil = note ? nr + 128 : nr;
  x.neu = d[2] & 0x7F;
  x.status = mapping_ && hand::suche(*mapping_, note ? hand::NachrichtTyp::note : hand::NachrichtTyp::cc, kanal, static_cast<uint8_t>(nr)) >= 0 ? 1 : 0;
  melde(x);
  lern_an_ = false;
}

// Plan 2 task 5 (§5.8 /e/note): one played key of a midi_ein port, stamped like the live note (cycle start + JACK offset);
// a full ring drops it like the other events. note_gehalten_ remembers the keys reported on, for the port loss.
void Kern::note_melden(int port, uint8_t ton, uint8_t vel, uint32_t versatz) noexcept {
  ton &= 0x7F;
  vel &= 0x7F;
  if (port >= 0 && port < MIDI_EIN_PORTS) {
    const uint64_t bit = uint64_t{1} << (ton & 63);
    if (vel != 0) note_gehalten_[port][ton >> 6] |= bit; else note_gehalten_[port][ton >> 6] &= ~bit;
  }
  Ereignis x{};
  x.art = Ereignis::NOTE;
  x.sample = sample_ + versatz;
  x.beat = plan_.karte().beat_at(static_cast<double>(x.sample));
  x.deck = port + 1;
  x.teil = ton;
  x.status = vel;
  melde(x);
}

// Live capture K2 (§4.7 /k/live/pads): see the note book in core.h. A pad hit goes only to its track (the call of /k/arr/note), and the page server learns it as /e/pad.
// Rack W3-C: a spur above PAD_SPUR_STROM is a stream target: the hit plays pad ton_ziel of the kit of stream spur - PAD_SPUR_STROM (Erzeuger::pad at the stamp of the hit,
// velocity / 127); its off plays nothing (a pad is a one-shot) but is reported like any other.
bool Kern::pad_treffer(int port, int kanal, uint8_t ton, uint8_t vel, int64_t z, uint32_t versatz, bool gelernt) noexcept {
  if (port < 0 || port >= MIDI_EIN_PORTS || kanal < 1 || kanal > 16 || ton > 127) return false;
  PadBuch& b = pad_buch_[port][kanal - 1][ton];
  if (vel == 0) {   // an off follows the book, not the map: a map change while the pad is held leaves no hanging note
    if (b.spur == 0) return false;   // no entry: not a pad hit, the note behaves as before
    if (b.spur <= PAD_SPUR_STROM) arr_->live_note(b.spur - 1, z, b.ton_ziel, 0, false);
    pad_melden(port, kanal, ton, 0, b.spur, b.ton_ziel, versatz);
    b = PadBuch{};
    return true;
  }
  if (gelernt) return false;   // a learned note stays a button
  const PadKarte& k = pad_karte_[port][kanal - 1];
  for (int i = 0; i < k.n; ++i) {
    if (k.ton[i] != ton) continue;
    if (b.spur != 0 && b.spur <= PAD_SPUR_STROM) arr_->live_note(b.spur - 1, z, b.ton_ziel, 0, false);   // the same pad again before its off (or after a map change): the earlier note ends first
    if (k.spur[i] > PAD_SPUR_STROM)
      erz_->pad(k.spur[i] - PAD_SPUR_STROM, k.ton_ziel[i], static_cast<float>(vel) / 127.0f, z);
    else
      arr_->live_note(k.spur[i] - 1, z, k.ton_ziel[i], vel, true);
    b.spur = k.spur[i];
    b.ton_ziel = k.ton_ziel[i];
    pad_melden(port, kanal, ton, vel, b.spur, b.ton_ziel, versatz);
    return true;
  }
  return false;
}

void Kern::pad_melden(int port, int kanal, uint8_t ton, uint8_t vel, int spur, uint8_t ton_ziel, uint32_t versatz) noexcept {
  Ereignis x{};
  x.art = Ereignis::PAD;
  x.sample = sample_ + versatz;
  x.beat = plan_.karte().beat_at(static_cast<double>(x.sample));
  x.deck = port + 1;
  x.fassung = kanal;
  x.teil = ton;
  x.status = vel;
  x.alt = spur;
  x.neu = ton_ziel;
  melde(x);
}

// The port went away: its notes were closed by live_alle_aus; the book is emptied and every held pad hit is reported off (at the cycle start).
void Kern::pad_port_weg(int port) noexcept {
  if (port < 0 || port >= MIDI_EIN_PORTS) return;
  for (int kanal = 0; kanal < 16; ++kanal)
    for (int ton = 0; ton < 128; ++ton) {
      PadBuch& b = pad_buch_[port][kanal][ton];
      if (b.spur == 0) continue;
      pad_melden(port, kanal + 1, static_cast<uint8_t>(ton), 0, b.spur, b.ton_ziel, 0);
      b = PadBuch{};
    }
}

// The port went away: the core closes its held keys itself, so every key still reported on gets its /e/note off (at the cycle start).
void Kern::note_port_weg(int port) noexcept {
  for (int b = 0; b < 2; ++b)
    for (uint64_t bits = note_gehalten_[port][b]; bits != 0; bits &= bits - 1) note_melden(port, static_cast<uint8_t>(b * 64 + __builtin_ctzll(bits)), 0, 0);
  note_gehalten_[port][0] = note_gehalten_[port][1] = 0;
}

// The effect of one translated action (shared by slot 0 and slot 1); mit/ohne are the counters of the calling slot.
void Kern::hand_aktion(const HandAktion& a, uint64_t* mit, uint64_t* ohne, int quelle) {
  switch (a.art) {
    case HandArt::griff:  // §7.3 Punkte 1 bis 3: das Stellwerk entscheidet am Sample des Griffs
      if (hand_.rein(HandGriff{a.griff.sample, a.griff.regler, a.griff.x, static_cast<uint8_t>(a.griff.art),
                                a.griff.kurve, a.griff.herkunft}))
        ++*mit;
      else
        ++*ohne;
      break;
    case HandArt::deck:  // Scheibe 35 Teil A: play und cue (Plan 35 E3, E4) run in the core
      if (a.aktion == hand::DeckAktion::play || a.aktion == hand::DeckAktion::cue) {
        if (hand_deck(a.deck, a.aktion, a.quant, a.wert, a.sample)) ++*mit;
        else ++*ohne;
      } else if (a.aktion == hand::DeckAktion::roll || a.aktion == hand::DeckAktion::slip) {  // rollslip task 3: run in the core too
        if (a.aktion == hand::DeckAktion::roll ? hand_roll(a, quelle) : hand_slip(a)) ++*mit;
        else ++*ohne;
      } else if (a.aktion == hand::DeckAktion::laden) {   // rollslip task 19: the crate load key runs in the core (no leitstand, no page server needed)
        if (a.wert != 0 && kiste_laden(a.deck)) ++*mit;
        else ++*ohne;
      } else if (seite_merken(quelle, a.eintrag, a.wert, a.sample, false)) {
        ++*mit;   // learn page targets task 1: every other deck action is reported as /e/seitenziel, the page server runs it
      } else {
        ++*ohne;
      }
      break;
    case HandArt::taste:  // §5.8 /e/taste für jede Taste; die Stopp-Taste wirkt wie /k/ki/stopp (§7.3 Punkt 8, E6)
      hand_taste(a.taste, a.wert, a.sample);
      break;
    case HandArt::arr:  // D1 K1 (§7.2): Transport des Arrangements, vom Kern selbst ausgeführt
      if (arr_hand_start_stopp(a.sample)) ++*mit;
      else ++*ohne;
      break;
    case HandArt::tempo:  // §7.3 Punkt 7: Hand-Tempo kommt mit Scheibe 51
      ++*ohne;
      break;
    case HandArt::seite: {  // learn page targets task 4: modul/<...>, the page server runs it; a knob (art absolut) is coalesced per cycle
      const hand::Mapping* m = seite_mapping(quelle);
      const bool stetig = m && a.eintrag >= 0 && a.eintrag < m->n_eintraege && m->eintrag[a.eintrag].art == hand::Art::absolut;
      if (seite_merken(quelle, a.eintrag, a.wert, a.sample, stetig)) ++*mit;
      else ++*ohne;
      break;
    }
    case HandArt::steuermakro:  // control macros: coalesced per cycle, fanned out by makro_ausfuehren at the end of the cycle
      if (makro_merken(quelle, a.eintrag, a.x, a.sample)) ++*mit;
      else ++*ohne;
      break;
  }
}

// Control macros: buffer one knob move of this cycle. The same source and entry overwrite x and sample of their slot (also when the buffer
// is full); a new one is appended; a full buffer drops and counts. Bounded by MAKRO_JE_ZYKLUS.
bool Kern::makro_merken(int quelle, int16_t eintrag, float x, int64_t sample) noexcept {
  for (int i = 0; i < n_makro_; ++i) {
    MakroMeldung& m = makro_[i];
    if (m.quelle == quelle && m.eintrag == eintrag) {
      m.x = x;
      m.sample = sample;
      return true;
    }
  }
  if (n_makro_ >= MAKRO_JE_ZYKLUS) {
    ++makro_verworfen_;
    return false;
  }
  MakroMeldung& m = makro_[n_makro_++];
  m.sample = sample;
  m.x = x;
  m.eintrag = eintrag;
  m.quelle = static_cast<uint8_t>(quelle);
  return true;
}

// Fan the buffered macros out: one absolute griff per target at the macro's sample, with the target's own curve (a pointer into the loaded
// mapping, the same lifetime rule as Eintrag::kurve). A missing mapping, an entry out of range or without a macro block is skipped; a full
// hand queue counts. At most 16 x 8 griffs per cycle. Then the buffer is empty.
void Kern::makro_ausfuehren() noexcept {
  for (int i = 0; i < n_makro_; ++i) {
    const MakroMeldung& mm = makro_[i];
    const hand::Mapping* m = seite_mapping(mm.quelle);
    if (!m || mm.eintrag < 0 || mm.eintrag >= m->n_eintraege) continue;
    const int b = m->eintrag[mm.eintrag].makro;
    if (b < 0 || b >= m->n_makros) continue;
    const hand::MakroZiele& z = m->makro[b];
    const int kanal = m->eintrag[mm.eintrag].nachricht.kanal;   // 0 = any channel
    const uint8_t herkunft = sw::herkunft_midi(mm.quelle, kanal > 0 ? kanal - 1 : 0);
    for (int k = 0; k < z.n && k < hand::MAX_STEUERMAKRO_ZIELE; ++k) {
      if (hand_.rein(HandGriff{mm.sample, z.ziel[k].regler, mm.x, 0, &z.ziel[k].kurve, herkunft})) ++makro_griffe_;
      else ++makro_verworfen_;
    }
  }
  n_makro_ = 0;
}

// The mapping a page target entry index belongs to: 0 hand_in (slot 0), 1..8 midi_ein_1..8; null when none is loaded.
const hand::Mapping* Kern::seite_mapping(int quelle) const noexcept {
  return quelle == 0 ? mapping_ : (quelle >= 1 && quelle <= MIDI_EIN_PORTS ? lern_mapping_[quelle - 1] : nullptr);
}

// Learn page targets task 1: buffer one page target press of this cycle (fixed array, no allocation). A full buffer drops and counts.
// Task 4: a turning knob (stetig, art absolut) keeps one slot per entry and cycle: a later value of the same entry overwrites wert and
// sample of its slot (the page server gets the last value of the cycle), also when the buffer is full. Presses are never coalesced.
bool Kern::seite_merken(int quelle, int16_t eintrag, int32_t wert, int64_t sample, bool stetig) noexcept {
  if (stetig) {
    for (int i = 0; i < n_seite_; ++i) {   // bounded by SEITE_JE_ZYKLUS
      SeiteMeldung& s = seite_[i];
      if (s.stetig && s.quelle == quelle && s.eintrag == eintrag) {
        s.wert = wert;
        s.sample = sample;
        return true;
      }
    }
  }
  if (n_seite_ >= SEITE_JE_ZYKLUS) {
    ++seite_verworfen_;
    return false;
  }
  SeiteMeldung& m = seite_[n_seite_++];
  m.sample = sample;
  m.wert = wert;
  m.eintrag = eintrag;
  m.quelle = static_cast<uint8_t>(quelle);
  m.stetig = stetig ? 1 : 0;
  return true;
}

// Report the buffered page target presses as Ereignis SEITENZIEL (§5.8 /e/seitenziel) in the order they came, then empty the buffer.
// pfad = the entry's target text from the mapping of its source; a missing mapping or an entry index out of range is skipped.
void Kern::seite_melden() noexcept {
  for (int i = 0; i < n_seite_; ++i) {
    const SeiteMeldung& s = seite_[i];
    const hand::Mapping* m = seite_mapping(s.quelle);
    if (!m || s.eintrag < 0 || s.eintrag >= m->n_eintraege) continue;
    Ereignis x{};
    x.art = Ereignis::SEITENZIEL;
    kopiere_text(x.pfad, sizeof x.pfad, m->eintrag[s.eintrag].ziel);
    x.status = s.wert;
    x.deck = s.quelle;
    x.sample = s.sample;
    x.beat = plan_.karte().beat_at(static_cast<double>(s.sample));
    melde(x);
  }
  n_seite_ = 0;
}

bool Kern::hand_taste(hand::Taste t, int32_t wert, int64_t s) noexcept {
  Ereignis x{};
  x.art = Ereignis::TASTE;
  x.sample = s;
  x.beat = plan_.karte().beat_at(static_cast<double>(s));
  x.status = t == hand::Taste::kiste_wahl ? kiste_wahl(wert) : wert;   // rollslip task 19: kiste_wahl reports the position in kiste.json, not the steps
  kopiere_text(x.pfad, sizeof x.pfad, hand::name(t));
  melde(x);
  if (t == hand::Taste::kiste_laden) kiste_laden(wert);   // task 19: value = deck 1..4 (a mapped key press is 1)
  if (t == hand::Taste::stopp) {
    sw_->ki_stopp(0, sw::Quelle::andreas);  // wirkt ab dem Anfang dieses Zyklus (früher ist beim Stopp die sichere Seite)
  }
  if (t == hand::Taste::cypher_hoeren && wert >= 1 && vorschlag_pfl_ >= 0) {   // rollslip task 7: toggle the PFL of /k/vorschlag_kanal
    const float jetzt = sw_->wert(vorschlag_pfl_);
    hand_.rein(HandGriff{s, vorschlag_pfl_, jetzt >= 0.5f ? -1.0f : 1.0f, static_cast<uint8_t>(sw::GriffArt::relativ), nullptr});
  }
  ++hand_ereignisse_;
  return true;
}

// Frame des Beats im Raster des Decks, der f am nächsten liegt (Quantize für Play und Cue der Hand; Plan Grid: mit Versatz).
static int64_t auf_beat(const Deck& dk, int64_t f) noexcept {
  const Material& m = *dk.material();
  const double q = quell_beat_von(static_cast<double>(f), dk.schlag0(), m.basis_bpm);
  return std::llround(frame_von(std::round(q), dk.schlag0(), m.basis_bpm));
}

int64_t Kern::cue_frame(int d) const noexcept {
  const DeckWerk& w = *decks_;
  if (w.cue_gesetzt[d]) return w.cue_f[d];
  const Deck& dk = w.deck[d];
  const Material* m = dk.material();
  if (!m) return 0;
  const double q = erste_volle_eins(static_cast<double>(m->erste_eins_quell_beat), dk.schlag0(), m->basis_bpm);
  return std::llround(frame_von(q, dk.schlag0(), m->basis_bpm));
}

DeckAktion* Kern::hand_aktion_neu(int d, int art, int64_t s, int64_t f) {
  DeckWerk& w = *decks_;
  for (DeckAktion& x : w.aktion)
    if (!x.belegt) {
      x = DeckAktion{};
      x.belegt = true;
      x.hand = true;
      x.art = static_cast<uint8_t>(art);
      x.politik = 1;  // nie „zu spät“ abbrechen: was vor dem Blockrest liegt, läuft am Blockrest
      x.deck = d + 1;
      x.seq = ++w.seq;
      x.ziel_sample = s;
      x.ziel_frame = f;
      return &x;
    }
  return nullptr;  // 64 wartende Deck-Aktionen: die Taste bleibt ohne Wirkung
}

// SYNC (CDJ phase meter): the bar phase of deck d follows the deck that is playing, not the clock bar. Shared by the hand
// path (quant takt) and /k/deck/start with takt. Reference = lowest running other deck that is neither stopping (ramp or
// waiting stop) nor in cue preview; there is no master-deck concept in the core, the clock is the tempo source. Its track
// beat advances 1:1 with the clock (keylock), so for a start from track beat q_start at clock sample s_ab the answer is
// aus in [0, 4) beats: start at (clock beat of s_ab) + aus, where
//   (q_start - eins_d) = (q_ref - eins_ref)  (mod 4),  q_ref = the reference's track beat at that clock beat.
// false: no usable reference (the caller keeps the clock bar). O(1), no allocation.
bool Kern::sync_takt_aus(int d, double q_start, int64_t s_ab, double* aus) const noexcept {
  const DeckWerk& w = *decks_;
  const Material* m = w.deck[d].material();
  if (!m) return false;
  const Deck* ref = nullptr;
  for (int e = 0; e < DECKS && !ref; ++e) {
    if (e == d || !w.deck[e].laeuft() || w.deck[e].stoppt() || w.vorschau[e] || !w.deck[e].material()) continue;
    bool stoppt = false;
    for (const DeckAktion& x : w.aktion)
      if (x.belegt && x.deck == e + 1 && x.art == 2) stoppt = true;
    if (!stoppt) ref = &w.deck[e];
  }
  if (!ref) return false;
  const double ziel = q_start - m->erste_eins_quell_beat + ref->material()->erste_eins_quell_beat;
  double v = std::fmod(ziel - ref->quell_beat_bei(s_ab), 4.0);
  if (v < 0.0) v += 4.0;
  if (v > 4.0 - 1e-9) v = 0.0;
  *aus = v;
  return true;
}

bool Kern::hand_deck_taste(int deck, bool play, int32_t wert, int64_t s) noexcept {
  // /test/hand (Plan 35 E5 a): Bezugssample max(sample, Zyklusanfang), quant beat (MVP.md: „Start auf dem Beat“)
  return hand_deck(deck, play ? hand::DeckAktion::play : hand::DeckAktion::cue, hand::Quant::beat, wert,
                   s < sample_ ? sample_ : s);
}

// Play und Cue am Sample s (Plan 35 E3 und E4). Der Zustand des Decks ist der am Anfang des Zyklus; wartende Aktionen
// der Hand werden mitgeführt (ein zweiter Druck vor einem wartenden Start nimmt ihn zurück).
bool Kern::hand_deck(int deck, hand::DeckAktion aktion, hand::Quant quant, int32_t wert, int64_t s) {
  if (deck < 1 || deck > DECKS) return false;
  DeckWerk& w = *decks_;
  const int d = deck - 1;
  Deck& dk = w.deck[d];
  const bool play = aktion == hand::DeckAktion::play;
  if (!dk.geladen()) return false;
  const Karte& k = plan_.karte();
  if (wert == 0) {  // Loslassen: nur Cue in der Vorschau wirkt (halten, zurück zum Cue-Punkt)
    if (play || !w.vorschau[d]) return false;
    w.vorschau[d] = false;
    return hand_aktion_neu(d, 4, s, 0) != nullptr;
  }
  sw_->deck_taste(deck, s);  // §7.3 Punkt 5: jede Transport-Taste setzt den Deck-Halter für 32 Beats
  // Plan E9, Review F1: eine Transport-Taste verwirft wartende Sprünge, Hotcues und Loops dieses Decks; ihr Delta galt
  // für den Zustand vor der Taste (gemessen: Deck 14,6 Beats neben dem Ziel)
  for (DeckAktion& x : w.aktion)
    if (x.belegt && !x.hand && x.deck == deck && x.art >= 5 && x.art <= 7) {
      quittung(x.id, x.quelle, 7, sample_, plan_.karte().beat_at(static_cast<double>(sample_)), "abbruch");
      x.belegt = false;
    }
  deck_wartende_verwerfen(deck, false, false);  // waiting starts and stops too: the key decides (DS-2)
  if (!play)  // CUE also takes his own waiting quantised PLAY back (DS-4); a second PLAY does that below
    for (DeckAktion& x : w.aktion)
      if (x.belegt && x.hand && x.deck == deck && x.art == 1) x.belegt = false;
  const int64_t pos = dk.position();
  if (play) {
    if (w.vorschau[d]) {  // Play in der Cue-Vorschau: das Deck bleibt an (CDJ)
      w.vorschau[d] = false;
      return true;
    }
    for (DeckAktion& x : w.aktion)  // wartender Start der Hand: zweiter Druck nimmt ihn zurück
      if (x.belegt && x.hand && x.deck == deck && x.art == 1) {
        x.belegt = false;
        return true;
      }
    if (dk.laeuft()) {  // anhalten: 10-ms-Rampe; der Loop bleibt (Pause, Review F2)
      DeckAktion* x = hand_aktion_neu(d, 2, s, 0);
      if (x) x->loop_halten = true;
      return x != nullptr;
    }
  } else {
    if (dk.laeuft()) {  // Cue laufend: anhalten, nach der Rampe auf den Cue-Punkt
      w.vorschau[d] = false;
      return hand_aktion_neu(d, 4, s, 0) != nullptr;
    }
    const int64_t pos_q = auf_beat(dk, pos);  // Quantize: der Cue-Punkt sitzt immer auf einem Beat des Tracks
    if (pos_q != cue_frame(d)) {  // stehend anderswo: neuer Cue-Punkt
      w.cue_f[d] = pos_q;
      w.cue_gesetzt[d] = true;
      return true;
    }
    w.vorschau[d] = true;  // stehend am Cue-Punkt: Vorschau ab dem Cue-Punkt, solange gedrückt
    return hand_aktion_neu(d, 1, s, cue_frame(d)) != nullptr;
  }
  // Play auf stehendem Deck, bei jedem Master-Tempo: seit Keylock in Echtzeit (ADR 029, 2026-10-08) folgt das Deck jedem
  // Tempo wie der Cypher-Start (/k/deck/start). Die alte Sperre „nur beim Tempo der Basis“ (Plan 31 F8, kein Stretcher im
  // MVP) liess Andreas nach jeder BPM-Änderung kein gestopptes Deck mehr starten (gemessen 2026-10-09 bei 135 BPM).
  // Während einer laufenden Tempo-Rampe bleibt Play ohne Wirkung: die Phase am Ziel-Beat wäre noch nicht bestimmt.
  // A ramp that is only planned is part of the map already (the start beat and its sample are known), it does not block Play.
  const Material* m = dk.material();
  if (k.k_at(static_cast<double>(s)) != 0.0) return false;
  const double master = k.beat_at(static_cast<double>(s));
  if (quant == hand::Quant::sofort) {  // phasentreu: der Frame nahe der Position, dessen Beat-Phase die des Masters ist
    const double phi = master - std::floor(master);
    const double q_pos = quell_beat_von(static_cast<double>(pos), dk.schlag0(), m->basis_bpm);
    const double q = std::round(q_pos - phi) + phi;
    DeckAktion* x = hand_aktion_neu(d, 1, s, std::llround(frame_von(q, dk.schlag0(), m->basis_bpm)));
    if (x) x->loop_halten = true;
    return x != nullptr;
  }
  const double takt_nd = static_cast<double>(takt_beats_);   // time signature phase 2: the clock bar counts n beats; the material bar phase below stays 4
  const double schritt = quant == hand::Quant::takt ? takt_nd : 1.0;  // nächster erreichbarer Beat bzw. Takt-Eins des Masters
  double b = schritt * std::ceil(master / schritt - 1e-9);
  if (quant == hand::Quant::takt) {
    const double q_start = std::round(quell_beat_von(static_cast<double>(pos), dk.schlag0(), m->basis_bpm));
    double aus = 0.0;
    if (sync_takt_aus(d, q_start, s, &aus)) b = master + aus;  // else: the clock bar from above
  }
  int64_t ss = std::llround(k.sample_at(b));
  while (ss < s) {
    b += schritt;
    ss = std::llround(k.sample_at(b));
  }
  // Quantize wie am CDJ: gestartet wird vom nächsten Beat des Tracks, sonst läuft ein mitten im Track gestopptes Deck
  // um den Bruchteil versetzt zum Master (Befund 2026-09-27, Andreas: „nicht mehr sync“).
  DeckAktion* x = hand_aktion_neu(d, 1, ss, auf_beat(dk, pos));
  if (x) {
    x->loop_halten = true;   // Play nach Pause: der Loop bleibt (Review F2)
    x->am_beat = true;       // the press chose beat b: a later storno or ramp must not move the start off it
    x->ab_beat = b;
  }
  return x != nullptr;
}

// Waiting starts and stops of a deck that a newer decision overrides: a transport key of the human, or a stop for now. Parts of a set plan stay;
// without one are a plan "" (the human's page) and "cypher" (the page server sends the agent's commands so). nur_cypher: only the agent's own
// (its stop for now); auch_tasten: the hand's waiting quantised PLAY too (his stop for now).
void Kern::deck_wartende_verwerfen(int deck, bool nur_cypher, bool auch_tasten) noexcept {
  const double beat = plan_.karte().beat_at(static_cast<double>(sample_));
  for (DeckAktion& x : decks_->aktion) {
    if (!x.belegt || x.deck != deck || (x.art != 1 && x.art != 2)) continue;
    if (x.hand) {
      if (auch_tasten && x.art == 1) x.belegt = false;  // no receipt: a key press has none
      continue;
    }
    if ((x.plan[0] && std::strcmp(x.plan, "cypher")) || (nur_cypher && std::strcmp(x.quelle, "cypher"))) continue;
    quittung(x.id, x.quelle, 7, sample_, beat, "abbruch");
    x.belegt = false;
  }
}

void Kern::hand_ausfuehren(DeckAktion& a, int64_t s) {
  DeckWerk& w = *decks_;
  const int d = a.deck - 1;
  Deck& dk = w.deck[d];
  if (!dk.geladen()) return;
  const Karte& k = plan_.karte();
  if (w.roll[d].an && (a.art == 1 || a.art == 2 || a.art == 4)) {  // rollslip: controller play, pause and cue end a roll without return
    roll_slip_loeschen(d, false);
    dk.loop_aus(s);  // the roll's loop goes with it (a pause would otherwise keep it as a user loop)
  }
  if (a.art == 1 || a.art == 2 || a.art == 4) w.schatten[d] = Schatten{};  // §4.4 stop clears the slip shadow: controller play, pause and cue too (the switch stays)
  switch (a.art) {
    case 1: {  // Start am Sample s mit Frame ziel_frame
      dk.start(s, a.ziel_frame, a.loop_halten, a.seq);  // Keylock 6a: Schlüssel eines geplanten Starts
      if (w.stopp_offen[d]) quittung(w.stopp_id[d], w.stopp_quelle[d], 3, s, k.beat_at(static_cast<double>(s)));
      w.stopp_offen[d] = false;
      w.frist_gemeldet[d] = 0;
      const double rest = dk.beats_bis_ende_bei(s);
      static const double FRIST[4] = {128.0, 64.0, 32.0, 16.0};
      for (int i = 0; i < 4; ++i)
        if (rest <= FRIST[i]) w.frist_gemeldet[d] |= static_cast<uint8_t>(1u << i);
      break;
    }
    case 2:  // anhalten mit der 10-ms-Rampe
      dk.stopp(s, a.loop_halten);
      break;
    case 3:  // Position setzen, wenn das Deck inzwischen steht
      if (!dk.laeuft()) dk.setze_position(a.ziel_frame);
      break;
    case 4: {  // anhalten, nach der Rampe auf den Cue-Punkt
      const int64_t ende = dk.stopp(s);
      if (ende > s) hand_aktion_neu(d, 3, ende, cue_frame(d));
      else dk.setze_position(cue_frame(d));
      break;
    }
    case 10:  // rollslip task 3: controller roll, wert_beats > 0 on, 0 release (no receipt; the shadow lives in DeckWerk::roll)
      roll_ausfuehren(a, s);
      break;
    case 11:  // rollslip task 3: controller slip key, a press toggles
      slip_setzen(d, !w.slip[d], s);
      break;
    default: break;
  }
}

}  // namespace cdj
