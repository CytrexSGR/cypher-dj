// Live tap (INTERFACES 4.13 /k/scope/tap, 6.6 ring): the command and the slots outside the arrangement. A place is read at its strip tap (behind the
// whole channel strip, in front of the fader, the point of the envelope ring), a stream at its raw buffer. The arrangement writes its own points
// (arr_scope.cpp). Master and cue need no slot: they are in the audio ring. Real time: no allocation, no lock, no system call.
#include "cypherdj/core.h"
#include "cypherdj/pult_table.h"
#include "cypherdj/scope_point.h"

namespace cdj {

// The command is checked here as well as in the net thread; it changes no sound, so it is applied at once and every source may send it.
void Kern::scope_command(const Befehl& c, double beat0) {
  ScopePoint p;
  p.kind = c.deck;
  p.nr = c.fassung;
  p.point = c.politik;
  p.art = c.form;
  if (!scope_.attached()) {
    quittung(c.id, c.quelle, 6, sample_, beat0, "datei_fehlt");
    return;
  }
  if (c.nr < 0 || c.nr >= SCOPE_SLOTS || !scope_point_valid(p)) {
    quittung(c.id, c.quelle, 6, sample_, beat0, "ausserhalb_bereich");
    return;
  }
  quittung(c.id, c.quelle, 1, sample_, beat0);
  scope_.select(c.nr, p);
  quittung(c.id, c.quelle, 3, sample_, beat0);
}

// One sub-block of m samples of every place or stream slot. An empty place (input art "leer", or a deck or pad place whose player holds nothing and that
// no module feeds) is silent and says so.
void Kern::scope_write(int m) {
  for (int s = 0; s < SCOPE_SLOTS; ++s) {
    const ScopePoint& p = scope_.point(s);
    if (p.kind == CDJ_SCOPE_PLACE) {
      const int k = mix_index_of_place(p.nr);
      const int art = container_art_[p.nr - 1];
      bool da = art != CONTAINER_ART_LEER;
      const PultPlaceKind kind = kind_of_place(p.nr);
      if (art == CONTAINER_ART_PLAYER && (kind == PultPlaceKind::deck || kind == PultPlaceKind::pad)) {
        const int player = player_of_place(p.nr);
        da = (player != PULT_NO_PLAYER && decks_->deck[player - 1].geladen()) || deck_gereicht(k);
      }
      scope_.write(s, da ? mixer_->kanalzug(k).abgriff(0) : nullptr, da ? mixer_->kanalzug(k).abgriff(1) : nullptr, m, da);
    } else if (p.kind == CDJ_SCOPE_STREAM) {
      scope_.write(s, quell_.strom_l[p.nr - 1], quell_.strom_r[p.nr - 1], m, true);
    }
  }
}

}  // namespace cdj
