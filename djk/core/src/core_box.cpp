// Crate browser in the callback (rollslip task 19, spec 3.8, INTERFACES 7.3 point 9): the list arrives ready (Befehl::KISTE, parsed in the net
// thread), the encoder moves the selection, the load key starts the normal deck load for the selected entry. No allocation, no lock, no I/O.
#include <cstring>

#include "cypherdj/core.h"

namespace cdj {

// Take the new list; the old one goes back to the net thread (Ereignis::SCHUSS_FREI status 2). The selection stays on the same material when the
// new list still holds it, else it is clamped into the list. A list the full event ring does not take waits in kiste_alt_offen_ for the next
// swap (a second one in a row, with the ring still full, is lost: 12 KB, only when the 8192-slot ring overflowed twice).
void Kern::kiste_tausch(const Befehl& c) {
  const double beat0 = plan_.karte().beat_at(static_cast<double>(sample_));
  const KisteListe* neu = static_cast<const KisteListe*>(c.zeiger);
  const KisteListe* alt = kiste_;
  char gewaehlt[24] = "";
  if (alt && kiste_index_ >= 0 && kiste_index_ < alt->anzahl()) std::memcpy(gewaehlt, alt->eintrag(kiste_index_).material_id, sizeof gewaehlt);
  kiste_ = neu;
  const int n = neu ? neu->anzahl() : 0;
  int idx = kiste_index_;
  for (int i = 0; gewaehlt[0] && i < n; ++i)
    if (std::strcmp(neu->eintrag(i).material_id, gewaehlt) == 0) idx = i;
  kiste_index_ = n == 0 ? 0 : idx < 0 ? 0 : idx >= n ? n - 1 : idx;
  quittung(c.id, c.quelle, 1, sample_, beat0);
  quittung(c.id, c.quelle, 2, sample_, beat0);
  quittung(c.id, c.quelle, 3, sample_, beat0);
  auto zurueck = [&](const KisteListe* l) {
    Ereignis x{};
    x.art = Ereignis::SCHUSS_FREI;
    x.status = 2;
    x.sample = sample_;
    x.zeiger = l;
    return ereignisse_->schiebe(x);
  };
  if (kiste_alt_offen_ && zurueck(kiste_alt_offen_)) kiste_alt_offen_ = nullptr;
  if (alt && alt != neu && !zurueck(alt) && !kiste_alt_offen_) kiste_alt_offen_ = alt;
}

// Encoder steps (relative, spec 3.8): the selection moves over the loadable entries and stops at the ends of the list. Returns the position of
// the selected material in kiste.json (INTERFACES 5.8), which differs from the list index when an entry has no version at the set base
// (0 without a list).
int Kern::kiste_wahl(int rasten) noexcept {
  const int n = kiste_ ? kiste_->anzahl() : 0;
  if (n == 0) {
    kiste_index_ = 0;
    return 0;
  }
  const int64_t neu = static_cast<int64_t>(kiste_index_) + rasten;
  kiste_index_ = neu < 0 ? 0 : neu >= n ? n - 1 : static_cast<int>(neu);
  return kiste_->eintrag(kiste_index_).datei_index;
}

// The load key (taste/kiste_laden with the deck as value, or the deck action laden): the selected entry goes through the same path as /k/deck/laden
// with source andreas, so a running open deck refuses with deck_hoerbar. The id is negative (never one a sender used); the receipts and /e/geladen
// tell the rest. false: no list, no such entry or no such deck.
bool Kern::kiste_laden(int deck) {
  if (!kiste_ || kiste_index_ < 0 || kiste_index_ >= kiste_->anzahl() || deck < 1 || deck > DECKS) return false;
  const KisteEintrag& e = kiste_->eintrag(kiste_index_);
  Befehl c{};
  c.art = Befehl::DECK_LADEN;
  c.id = --kiste_id_;
  std::strncpy(c.quelle, "andreas", sizeof c.quelle - 1);
  c.deck = deck;
  std::memcpy(c.material_id, e.material_id, sizeof c.material_id);
  c.bpm = e.basis_bpm;
  c.fassung = e.fassung;
  c.mit_stems = e.mit_stems;
  einsortieren31(c);
  return true;
}

}  // namespace cdj
