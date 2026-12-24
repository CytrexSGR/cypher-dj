// I08 (Feature I08, Plan 2026-10-22-i08): Audio-Eingänge des Kerns, ein_1..4_L/R. Nur Zeiger auf die JACK-Puffer des laufenden Zyklus,
// Spitzen und die Lage des letzten Impulses (Messung MIDI gegen Audio). Echtzeit: keine Allokation, keine Sperre, kein I/O.
// Rein Header: der Kern führt keine zusätzliche .cpp (CMakeLists.txt, explizite Quellenlisten).
#pragma once

#include <array>
#include <cmath>
#include <cstdint>

#include "cypherdj/filled.h"
#include "cypherdj/pult_table.h"

namespace cdj {

constexpr int EIN_PAARE = PULT_INPUT_PAIRS;   // the external audio input pairs ein_1..n (djk/contract/pult.json inputs.audio_pairs)
constexpr int MIDI_EIN_PORTS = PULT_MIDI_IN_PORTS;  // raw MIDI inputs midi_ein_1..n, each with its own learn table (pult.json inputs.midi_in_ports)
constexpr float EIN_FLANKE_SCHWELLE = 0.1f;  // |linker Kanal| ab diesem Wert ist ein Ausschlag
constexpr int EIN_FLANKE_RUHE = 64;          // so viele Samples darunter vorher: dann ist es eine Flanke

class EingangsBank {
 public:
  // paar 1..4; nullptr = Port fehlt. main.cpp setzt es vor jedem zyklus() mit den JACK-Puffern dieses Zyklus.
  void zeiger(int paar, const float* l, const float* r) noexcept {
    if (paar >= 1 && paar <= EIN_PAARE) { l_[paar - 1] = l; r_[paar - 1] = r; }
  }
  // 1.8 S2a: read access for the recording tap. The pointers of this cycle (start of the cycle buffer, the caller adds the sub-block offset);
  // nullptr outside 1..4 or without a port.
  const float* links(int paar) const noexcept { return paar >= 1 && paar <= EIN_PAARE ? l_[paar - 1] : nullptr; }
  const float* rechts(int paar) const noexcept { return paar >= 1 && paar <= EIN_PAARE ? r_[paar - 1] : nullptr; }
  bool da(int paar) const noexcept { return paar >= 1 && paar <= EIN_PAARE && l_[paar - 1] && r_[paar - 1]; }
  // Spitze und Flanke über m Samples ab Index off der Zyklus-Puffer; s0 = Kern-Sample von Index off.
  void messe(int64_t s0, int off, int m) noexcept {
    for (int k = 0; k < EIN_PAARE; ++k) {
      if (!l_[k] || !r_[k]) continue;
      const float* a = l_[k] + off;
      const float* b = r_[k] + off;
      float sp = sp_[k];
      int ruhe = ruhe_[k];
      for (int i = 0; i < m; ++i) {
        const float x = std::fabs(a[i]);
        const float y = std::fmax(x, std::fabs(b[i]));
        sp = std::fmax(sp, std::isfinite(y) ? y : 8.0f);
        if (x >= EIN_FLANKE_SCHWELLE) {
          if (ruhe >= EIN_FLANKE_RUHE) flanke_[k] = s0 + i;
          ruhe = 0;
        } else if (ruhe < EIN_FLANKE_RUHE) {
          ++ruhe;
        }
      }
      sp_[k] = sp;
      ruhe_[k] = ruhe;
    }
  }
  // Spitze (linear, höchstens 8,0) seit dem letzten Lesen; setzt zurück. 0 ohne Zeiger oder außerhalb 1..4.
  float spitze_lesen(int paar) noexcept {
    if (paar < 1 || paar > EIN_PAARE) return 0.0f;
    const float v = sp_[paar - 1];
    sp_[paar - 1] = 0.0f;
    return v;
  }
  // The buffers of pair 1..4 for this cycle (voice channel, voice.h); nullptr without a port or outside 1..4.
  const float* l(int paar) const noexcept { return paar >= 1 && paar <= EIN_PAARE ? l_[paar - 1] : nullptr; }
  const float* r(int paar) const noexcept { return paar >= 1 && paar <= EIN_PAARE ? r_[paar - 1] : nullptr; }
  // Neue Zeitachse (/k/set/neu): die letzten Flanken gehören zur alten Achse.
  void achse_neu() noexcept { for (int k = 0; k < EIN_PAARE; ++k) flanke_[k] = -1; }
  // Kern-Sample der letzten Flanke (linker Kanal), −1 ohne.
  int64_t flanke(int paar) const noexcept { return paar >= 1 && paar <= EIN_PAARE ? flanke_[paar - 1] : -1; }

 private:
  const float* l_[EIN_PAARE] = {};
  const float* r_[EIN_PAARE] = {};
  float sp_[EIN_PAARE] = {};
  std::array<int, EIN_PAARE> ruhe_ = filled<int, EIN_PAARE>(EIN_FLANKE_RUHE);
  std::array<int64_t, EIN_PAARE> flanke_ = filled<int64_t, EIN_PAARE>(-1);
};

}  // namespace cdj
