// The deck model the signalbox reads (moved out of core_deck.cpp, which had reached the file limit; unchanged).
// Ohr T14 (§17 I3a): DeckModell-Adapter für PrueferI3 (signalbox/i3.h). `kanal` ist der Kanal-Index der
// ReglerTabelle (d.kanal in i3.cpp), nicht die Deck-Nummer; tab_ ist eine eigene, aber baugleiche Tabelle (§1.5 fest
// verdrahtet), damit dieses Objekt schon vor dem Stellwerk selbst existieren kann (core.cpp: erst Prüfer, dann
// Stellwerk). Kein I/O, keine Allokation: nur Feldzugriffe auf das schon geladene Material.
#include <cmath>
#include <cstddef>
#include <cstring>

#include "cypherdj/core.h"
#include "cypherdj/pult_table.h"

namespace cdj {

namespace {

void kopiere(char* ziel, const char* quelle, size_t n) {
  size_t i = 0;
  if (quelle)
    for (; i + 1 < n && quelle[i]; ++i) ziel[i] = quelle[i];
  ziel[i] = '\0';
}

}  // namespace

bool Kern::DeckModellImpl::deck_nr_von_kanal(int kanal, int& deck_nr) const {
  // K8: `kanal` is a container strip (deck/1, deck/2, pad/1, pad/2) whose art is player; the answer is the player number of that container (PULT_CONTAINER_PLAYER)
  if (kanal < 0 || kanal >= tab_.kanaele()) return false;
  const char* name = tab_.kanal_name(kanal);
  if (!name) return false;
  for (int c = 0; c < PULT_CONTAINER; ++c) {
    if (std::strcmp(name, PULT_CONTAINER_PFAD[c]) != 0) continue;
    if (art_[c] != CONTAINER_ART_PLAYER) return false;
    deck_nr = PULT_CONTAINER_PLAYER[c];
    return true;
  }
  return false;
}

int Kern::DeckModellImpl::player(int kanal) const {
  int n = 0;
  return deck_nr_von_kanal(kanal, n) ? n : 0;
}

bool Kern::DeckModellImpl::inhalt(int kanal, cypherdj::stellwerk::Inhalt& aus) const {
  int deck_nr = 0;
  if (!deck_nr_von_kanal(kanal, deck_nr) || !decks_) return false;
  const Deck& dk = decks_->deck[deck_nr - 1];
  const Material* m = dk.material();
  if (!m) return false;
  kopiere(aus.material_id, m->material_id, sizeof aus.material_id);
  aus.bpm_milli = static_cast<int32_t>(std::llround(m->basis_bpm * 1000.0));
  aus.fassung = m->fassung;
  return true;
}

double Kern::DeckModellImpl::quell_beat_bei(int kanal, int64_t sample) const {
  int deck_nr = 0;
  if (!deck_nr_von_kanal(kanal, deck_nr) || !decks_) return std::nan("");
  const Deck& dk = decks_->deck[deck_nr - 1];
  if (!dk.geladen()) return std::nan("");
  return dk.quell_beat_bei(sample);
}

}  // namespace cdj
