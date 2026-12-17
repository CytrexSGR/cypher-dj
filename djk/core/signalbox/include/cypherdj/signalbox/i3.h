// Stellwerk-RT (Scheibe 20, Task 13): Hörschein-Register und Prüfer I3a (INTERFACES §17, §4.5).
// Echtzeit: HoerscheinRegister hat feste 32 Plätze, keine Allokation; PrueferI3::vor_teilstart ohne Allokation,
// I/O, Sperre, std::map, std::string.
//
// Schaltbar (Rev. 2, Review B3): Vorgabe AUS. Ausgeschaltet gibt vor_teilstart immer Grund::kein zurück, damit
// bestehende Kern-Tests, die Kanäle mit Quelle `pruefstand` (core35.h) oder `cypher` (test_core_stop.cpp) ohne
// Hörschein öffnen, weiter das prüfen, was sie prüfen sollen. Im Betrieb schaltet main.cpp ihn über den
// Konfig-Schlüssel `hoerschein_pflicht` an (Vorgabe false since 2026-12-16).
#pragma once
#include <cstdint>

#include "cypherdj/signalbox/checker.h"

namespace cypherdj::stellwerk {

// What sounds on a channel (§4.5 `inhalt`, without the generator part: the deck case for I3a, with schuss_nr the pad shot for I3b).
struct Inhalt {
  char material_id[17] = {};
  int32_t bpm_milli = 0;
  int32_t fassung = 0;
  int32_t schuss_nr = 0;   // rollslip task 16: `/s<n>` of a pad shot (n >= 1); 0 = a deck (or an old pass without the suffix)
};

// Ein registrierter Hörschein (§4.5 `/k/hoerschein`).
struct Schein {
  char hs_id[48] = {};
  char kanal[16] = {};
  Inhalt inhalt;
  double bpm = 0.0;
  double gueltig_bis = 0.0;
  double quell_von = 0.0;
  double quell_bis = 0.0;
  bool belegt = false;
};

// Echtzeit: feste 32 Plätze, keine Allokation (§4.5: "höchstens 32 gleichzeitig").
class HoerscheinRegister {
 public:
  static constexpr int MAX = 32;

  // Gleiche hs_id ersetzt den bestehenden Platz. Ist das Register voll: zuerst einen abgelaufenen Platz
  // (gueltig_bis < beat_jetzt) verdrängen, sonst den mit dem kleinsten gueltig_bis.
  void setze(const Schein& s, double beat_jetzt);
  void weg(const char* hs_id);
  const Schein* finde(const char* hs_id) const;
  const Schein* platz(int i) const { return i >= 0 && i < MAX && s_[i].belegt ? &s_[i] : nullptr; }   // I3b walks all passes

 private:
  Schein s_[MAX] = {};
};

// Der Kern liefert, was auf einem Kanal klingt und, bei Decks, die Quellposition (§4.5 `quell_von`/`quell_bis`).
class DeckModell {
 public:
  virtual ~DeckModell() = default;
  virtual bool inhalt(int kanal, Inhalt& aus) const = 0;               // false: nichts geladen
  virtual double quell_beat_bei(int kanal, int64_t sample) const = 0;  // NaN außer Decks
  // Container core K8 (D-V6): the number (1..4) of the player whose track sounds on this channel strip, 0 when no player does: the strip is no container
  // strip, or the input of its container is a module or nothing (art modul, leer). The hearing license is bound to the player: the key of a Hoerschein
  // is "deck/<player>", never the path of the container strip; a strip without a player is free.
  virtual int player(int kanal) const = 0;
};

class PrueferI3 final : public Pruefer {
 public:
  PrueferI3(const HoerscheinRegister& r, const DeckModell& d) : reg_(r), deck_(d) {}

  void schalte(bool an) { an_ = an; }
  bool geschaltet() const { return an_; }

  Grund vor_teilstart(const Sicht& s, const TeilSicht& t) override;

  // I3b (rollslip task 16, spec 3.7): may a shot of Cypher sound on the open pad `pad` (1 or 2) at `start_sample`? True when the check is off or a
  // registered pass names that pad (key "pad/<pad>", or "deck/<pad + 2>", the player behind it), exactly this content including the shot number,
  // is measured within 0.5 % of the tempo at the start and has not expired. Andreas and a closed pad are the caller's business. No allocation.
  bool schuss_erlaubt(const Uhr& uhr, int pad, const Inhalt& inhalt, int64_t start_sample) const;

 private:
  const HoerscheinRegister& reg_;
  const DeckModell& deck_;
  bool an_ = false;   // Vorgabe aus (Rev. 2, Review B3)
};

}  // namespace cypherdj::stellwerk
