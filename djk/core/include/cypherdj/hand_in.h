// Scheibe 35, Kern-Hand: übersetzt ein JACK-MIDI-Ereignis vom Eingang cypherdj-kern:hand_in (INTERFACES §7.1)
// mit der Hand-Bibliothek (djk/core/hand, Scheibe 19) über das Mapping (§7.2) in eine Aktion des Kerns: einen Griff
// fürs Stellwerk (§7.3 Punkte 1 bis 3), eine Deck-Taste (play, cue), eine Taste (§5.8) oder eine Raste des
// Tempo-Encoders. Jede Aktion trägt das Sample ihres Versatzes: Zyklusanfang plus Versatz (§7.3 Punkt 1).
// Teil A (MVP) des Plans 35: Umschalt, Nudge, Tap, Laden aus der Kiste kommen mit Teil B.
//
// Echtzeitfest: keine Allokation, keine Sperre, kein I/O.
#pragma once
#include <cstddef>
#include <cstdint>
#include <cstring>

#include "cypherdj/input.h"
#include "cypherdj/member_number.h"
#include "cypherdj/pult_table.h"
#include "cypherdj/signalbox/signalbox.h"
#include "hand/mapping.h"
#include "hand/seam_signalbox.h"
#include "hand/translator.h"

namespace cdj {

// arr: D1 K1, arr/start_stopp; seite: modul/<...> (page target); steuermakro: steuermakro/<n> (control macro, the kern fans it out)
enum class HandArt : uint8_t { griff, deck, taste, tempo, arr, seite, steuermakro };

struct HandAktion {
  HandArt art = HandArt::taste;
  int64_t sample = 0;                    // Sample, an dem die Aktion wirkt
  cypherdj::stellwerk::Griff griff{};    // art griff
  uint8_t deck = 0;                      // art deck: 1 bis 4
  hand::DeckAktion aktion = hand::DeckAktion::play;
  hand::Quant quant = hand::Quant::sofort;
  hand::Taste taste = hand::Taste::annehmen;
  int32_t wert = 0;                      // deck, taste: 1 Druck, 0 Loslassen, oder Rasten; tempo: Rasten
  int16_t eintrag = -1;                  // index of the mapping entry that produced the action (learn page targets task 1), -1 unknown
  float x = 0;                           // art steuermakro: knob position 0..1 (CC / 127)
};

class HandEin {
 public:
  HandEin() : ueb_(nullptr) {}
  // nullptr: kein Controller, jedes Ereignis bleibt ohne Wirkung.
  void mapping(const hand::Mapping* m) { ueb_.mapping(m); }
  const hand::Mapping* mapping() const { return ueb_.mapping(); }
  // Ein Ereignis aus jack_midi_event_get im Block [s0, s0 + n). sw liefert den Ist-Wert eines Schalters (Taste an
  // kill/*, pfl). Rückgabe 1 mit Aktion in *aus, 0 ohne Wirkung.
  int ereignis(const uint8_t* daten, size_t groesse, uint32_t versatz, int64_t s0, uint32_t n,
               const cypherdj::stellwerk::Stellwerk& sw, HandAktion* aus);
  const hand::UebersetzerZaehler& zaehler() const { return ueb_.zaehler(); }
  // /k/hand/stellung: the endless encoders on core row `regler` count on from the position the bridge gave the device (every translator).
  void stellung(int16_t regler, double x) {
    ueb_.stellung(regler, x);
    for (auto& u : ueb_ein_) u.stellung(regler, x);
  }

  // S19: the learn tables (slots 1..8) of the raw inputs midi_ein_1..8, port 0-based. Same translation as ereignis(), own translator and
  // mapping per port: an event is translated only with the table of its port. An unknown port has no table.
  void mapping_ein(const hand::Mapping* m, int port = 0) {
    if (port >= 0 && port < MIDI_EIN_PORTS) ueb_ein_[port].mapping(m);
  }
  const hand::Mapping* mapping_ein(int port = 0) const {
    return port >= 0 && port < MIDI_EIN_PORTS ? ueb_ein_[port].mapping() : nullptr;
  }
  int ereignis_ein(const uint8_t* daten, size_t groesse, uint32_t versatz, int64_t s0, uint32_t n,
                   const cypherdj::stellwerk::Stellwerk& sw, HandAktion* aus, int port = 0);

 private:
  // The part after the translator is mapping-generic: it reads entry e of mapping m (shared by both slots).
  int wandle(hand::Ausgabe a, const hand::Mapping& m, const uint8_t* daten, size_t groesse, int64_t s0, uint32_t n,
             const cypherdj::stellwerk::Stellwerk& st, HandAktion* aus);
  hand::Uebersetzer ueb_;
  hand::StufenMerker stufen_;  // stufen presses already queued in the current cycle (two presses = two steps)
  hand::Uebersetzer ueb_ein_[MIDI_EIN_PORTS];  // one per midi_ein port (default: no mapping)
};

// Slice 35 part B3: LED names the kern derives from its own state (INTERFACES 7.4: loop, KI stop). /k/led refuses them.
// Returns the deck 1 to PULT_PLAYERS for deck<n>_loop, 10 + deck for deck<n>_roll (rollslip), 0 for ki_gestoppt, -1 for every other name.
inline constexpr int LED_ROLL_BASE = 10;   // deck<n>_roll answers LED_ROLL_BASE + n
static_assert(PULT_PLAYERS < LED_ROLL_BASE, "led_kern_eigen: deck<n>_roll is coded as 10 + player (pult.json players)");
inline int led_kern_eigen(const char* n) {
  if (std::strcmp(n, "ki_gestoppt") == 0) return 0;
  const char* nach = nullptr;
  const int deck = std::strncmp(n, "deck", 4) == 0 ? read_member_number(n + 4, PULT_PLAYERS, &nach) : 0;
  if (deck != 0 && std::strcmp(nach, "_loop") == 0) return deck;
  if (deck != 0 && std::strcmp(nach, "_roll") == 0) return LED_ROLL_BASE + deck;
  return -1;
}

static_assert(read_member_number("10", PULT_PLAYERS, nullptr) == 0, "deck_taste_pfad reads a one-digit player (r = p + 7 is a text contract of djk/contract/check_name_lists.py); more players in pult.json need that contract changed first");
// /test/hand deck/<n>/play und deck/<n>/cue (Plan 35 E5 a): dieselbe Deck-Taste wie aus MIDI. true mit deck 1 bis PULT_PLAYERS (eine Ziffer) und
// play (true) oder cue (false), wenn der Pfad genau so lautet.
inline bool deck_taste_pfad(const char* p, int* deck, bool* play) {
  const char* nach = nullptr;
  const int n = (p[0] == 'd' && p[1] == 'e' && p[2] == 'c' && p[3] == 'k' && p[4] == '/') ? read_member_number(p + 5, PULT_PLAYERS, &nach) : 0;
  if (n == 0 || nach != p + 6 || *nach != '/') return false;   // one digit: the line below is read by djk/contract/check_name_lists.py
  const char* r = p + 7;
  const bool ist_play = r[0] == 'p' && r[1] == 'l' && r[2] == 'a' && r[3] == 'y' && r[4] == '\0';
  const bool ist_cue = r[0] == 'c' && r[1] == 'u' && r[2] == 'e' && r[3] == '\0';
  if (!ist_play && !ist_cue) return false;
  *deck = n;
  *play = ist_play;
  return true;
}

// /test/hand taste/<name> (Zusatz Scheibe 35, Annahme-Weg der Oberfläche): dieselbe Taste wie am Controller, Namen aus §5.8
// ohne die Encoder-Werte (autonomie, spielart, laenge, kiste_wahl). midi_roh ab 0,5 ist der Druck, darunter das Loslassen.
// /test/hand arr/start_stopp (D1 K1): dieselbe Hand-Zielart wie aus dem Mapping (§7.2)
inline bool arr_taste_pfad(const char* p) { return std::strcmp(p, "arr/start_stopp") == 0; }

inline bool test_taste_pfad(const char* p, hand::Taste* t) {
  if (std::strncmp(p, "taste/", 6) != 0) return false;
  hand::Taste k;
  if (!hand::taste_aus_text(p + 6, &k)) return false;
  if (k == hand::Taste::autonomie || k == hand::Taste::spielart || k == hand::Taste::laenge ||
      k == hand::Taste::kiste_wahl)
    return false;
  *t = k;
  return true;
}

// Z2 (ROADMAP Abschnitt 3) für Portnamen aus dem Mapping: unter einer Prüfinstanz heißt jeder eigene ALSA-Client
// "cypherdj-<name>-<i>" (der Softcontroller aus 19 hängt die Instanz an). Aus "Midi-Bridge:cypherdj-softcontroller:hand
// (capture)" wird "Midi-Bridge:cypherdj-softcontroller-i:hand (capture)". Fremde Clients (Andreas' Gerät) bleiben.
// Rückgabe false, wenn aus zu klein ist.
bool hand_port_name(const char* name, const char* instanz, char* aus, size_t max);

}  // namespace cdj
