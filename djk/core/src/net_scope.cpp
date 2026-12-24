// Live tap in the net thread (INTERFACES 4.13 /k/scope/tap): check the fields and hand the command to the callback, which owns the slots
// (core_scope.cpp). A view changes no sound: every source may send it, also during the AI stop.
#include <cstring>

#include "cypherdj/net.h"
#include "cypherdj/net_help.h"
#include "cypherdj/scope_point.h"

namespace cdj {

namespace v = cypherdj::osc;

bool Netz::scope_paket(const v::Adresse* a, const osc::Nachricht& m) {
  if (a->pfad != v::k_scope_tap.pfad) return false;
  namespace f = v::feld::k_scope_tap;
  Befehl b{};
  b.art = Befehl::SCOPE_TAP;
  b.id = m.werte[f::id].h;
  netz_hilfe::kopiere(b.quelle, m.werte[f::quelle].s, sizeof b.quelle);
  b.nr = m.werte[f::slot].i;
  b.deck = m.werte[f::kind].i;
  b.fassung = m.werte[f::nr].i;
  b.politik = m.werte[f::point].i;
  b.form = m.werte[f::art].i;
  ScopePoint p;
  p.kind = b.deck;
  p.nr = b.fassung;
  p.point = b.politik;
  p.art = b.form;
  if (!netz_hilfe::quelle_ok(b.quelle) || b.nr < 0 || b.nr >= SCOPE_SLOTS || !scope_point_valid(p)) {
    quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, "ausserhalb_bereich");
    return true;
  }
  einreihen(b);
  return true;
}

}  // namespace cdj
