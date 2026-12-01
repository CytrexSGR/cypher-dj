// Hand-Weg: Naht zum Stellwerk (Scheibe 11). Macht aus einer Regler-Ausgabe des Übersetzers einen stellwerk::Griff,
// den der Kern (Scheibe 35) mit Stellwerk::hand() einreicht, und baut denselben Griff aus /test/hand (§19.0), damit
// Prüfeingang und Controller dieselbe Semantik haben (erster Wert nur Stellung, Totzone 3/128: beides im Stellwerk).
// Echtzeitfest.
#pragma once
#include <cstdint>

#include "hand/mapping.h"
#include "hand/translator.h"
#include "cypherdj/signalbox/signalbox.h"
// stellwerk = cypherdj::stellwerk (Alias in hand/mapping.h); erneute, gleichlautende Deklaration ist erlaubt.
namespace stellwerk = cypherdj::stellwerk;

namespace hand {

// Remembers, for a few regulators, the position that earlier stufen presses of the SAME cycle have already queued, so that
// two presses before one Stellwerk::prozess() make two steps (the Stellwerk value only moves when the cycle is processed).
// Fixed size, no allocation, no lock; audio thread only. A full table falls back to the plain behaviour (one step from the value).
struct StufenMerker {
  static constexpr int PLAETZE = 8;
  struct Platz {
    int16_t regler = -1;
    int64_t zyklus = 0;    // start sample of the cycle the position belongs to
    float position = 0.0f; // value after the presses queued so far in that cycle
  } platz[PLAETZE];
};

// false für Ausgaben ohne Griff (deck, tempo, taste). wert_jetzt = Stellwerk::wert(regler) im Moment des Aufrufs;
// gebraucht nur für regler_umschalten (Schalter an -> relativ -1, aus -> relativ +1, Festlegung F5).
// g->kurve zeigt in das Mapping, solange es lebt (eigene Kurve), sonst nullptr (Standard-Kurve des Reglers).
// merker + zyklus (start sample of the current cycle): optional; with them several stufen presses of one cycle add up.
bool zu_griff(const Ausgabe& a, const Mapping& m, float wert_jetzt, stellwerk::Griff* g, StufenMerker* merker = nullptr,
              int64_t zyklus = 0);

// /test/hand ,sfh: pfad, midi_roh (0 bis 1), sample -> absoluter Griff mit Standard-Kurve. false: Pfad unbekannt oder
// deck/<n>/transport.
bool test_hand_griff(const stellwerk::ReglerTabelle& tab, const char* pfad, float midi_roh, int64_t sample,
                     stellwerk::Griff* g);

}  // namespace hand
