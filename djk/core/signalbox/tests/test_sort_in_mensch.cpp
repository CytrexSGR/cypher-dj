// The human wins against the agent (bug hunt QH-2): a grip of andreas on a control (a part with the mark `hand`) ends cypher's
// running and waiting parts on the same control (reason hand) instead of being refused, or being overwritten by a ramp that was
// booked before. Every other part keeps the overlap rule of §17 I4, also one of source andreas: the page server writes as
// andreas when it restores a project or tidies up, and nobody touched anything then.
#include "check.h"
#include "scenario.h"

using namespace probe;

namespace {
float wert(Lauf& l, const char* pfad) { return l.sw->wert(l.r(pfad)); }
// what POST /regler and a project edit of the page send for him
int64_t griff_part(Lauf& l, const char* pfad, double ab, float nach, int politik = 1) {
  const int64_t id = l.naechste_id++;
  l.sw->teil(TeilBefehl{id, Quelle::andreas, "", 0, pfad, ab, 0, nach, 0, politik, "", "hand"});
  l.nachlese_ereignisse();
  return id;
}
}  // namespace

FALL(a_running_ramp_of_the_agent_ends_and_his_value_holds) {
  for (const char* pfad : {"pad/1/bk/1", "deck/1/eq/hoch", "color/param"}) {
    Lauf l;
    l.bis(T(2));
    const float ziel = pfad[0] == 'd' ? -20.0f : 0.9f, mensch = pfad[0] == 'd' ? -3.0f : 0.1f;
    const int64_t agent = l.teil(pfad, B(2) + 1, 32, ziel);
    l.bis(T(4));
    const int64_t er = griff_part(l, pfad, B(4), mensch);
    l.bis(T(14));
    PRUEFE(l.bei(er, Status::abgelehnt) < 0);
    PRUEFE(l.bei(er, Status::angenommen) >= 0);
    PRUEFE(l.bei(agent, Status::abgebrochen) >= 0);
    PRUEFE(l.grund(agent, Status::abgebrochen) == Grund::hand);
    PRUEFE_NAH(wert(l, pfad), mensch, 1e-5);
  }
}

FALL(b_a_booked_ramp_of_the_agent_does_not_run_over_him) {
  Lauf l;
  l.bis(T(2));
  const int64_t agent = l.teil("color/param", B(6), 8, 1.0f);
  griff_part(l, "color/param", B(3), 0.1f);
  l.bis(T(12));
  PRUEFE(l.grund(agent, Status::abgebrochen) == Grund::hand);
  PRUEFE(l.bei(agent, Status::gestartet) < 0);
  PRUEFE_NAH(wert(l, "color/param"), 0.1f, 1e-5);
}

FALL(c_the_coupled_parts_of_the_agent_end_with_it) {
  Lauf l;
  const int64_t a = l.teil("deck/1/eq/tief", B(2), 16, -20, "p", 0, "swap");
  const int64_t b = l.teil("deck/2/eq/tief", B(2), 16, 0, "p", 1, "swap");
  l.bis(T(4));
  griff_part(l, "deck/1/eq/tief", B(4), -3);
  l.bis(T(5));
  PRUEFE(l.grund(a, Status::abgebrochen) == Grund::hand);
  PRUEFE(l.grund(b, Status::abgebrochen) == Grund::hand);
}

FALL(d_a_refused_part_of_his_ends_nothing) {
  Lauf l;
  const int64_t agent = l.teil("color/param", B(2), 16, 1.0f);
  l.bis(T(4));
  const int64_t er = griff_part(l, "color/param", B(4), 7.0f);        // out of range
  const int64_t spaet = griff_part(l, "color/param", 1, 0.2f, 0);     // too late, policy musik
  l.bis(T(5));
  PRUEFE(l.grund(er, Status::abgelehnt) == Grund::ausserhalb_bereich);
  PRUEFE(l.bei(spaet, Status::verspaetet_verworfen) >= 0);
  PRUEFE(l.bei(agent, Status::abgebrochen) < 0);
}

FALL(e_every_other_pair_keeps_the_overlap_rule) {
  Lauf l;
  const Quelle paare[][2] = {{Quelle::andreas, Quelle::cypher}, {Quelle::cypher, Quelle::cypher},
                             {Quelle::andreas, Quelle::andreas}, {Quelle::leitstand, Quelle::andreas}};
  const char* pfade[] = {"deck/1/eq/hoch", "deck/1/eq/mitte", "deck/1/eq/tief", "deck/1/filter"};
  for (int i = 0; i < 4; ++i) {
    const int64_t erst = l.teil(pfade[i], B(2), 16, 0, "", 0, "", paare[i][0]);
    const int64_t dann = l.teil(pfade[i], B(3), 4, 0, "", 0, "", paare[i][1]);
    PRUEFE(l.grund(dann, Status::abgelehnt) == Grund::ueberlappung);
    PRUEFE(l.bei(erst, Status::abgebrochen) < 0);
  }
}

// A restore after a core restart, a module blend or emptied module called by the agent: source andreas, but no hand. A ramp that
// runs and a part booked far behind it on the same control both stay.
FALL(f_a_part_of_andreas_without_the_mark_ends_nothing) {
  Lauf l;
  const int64_t rampe = l.teil("color/param", B(2), 16, 1.0f);
  const int64_t spaeter = l.teil("color/param", B(80), 8, 0.3f, "set", 0);
  l.bis(T(4));
  const int64_t wieder = l.teil("color/param", B(4), 0, 0.1f, "", 0, "", Quelle::andreas, 1);
  l.bis(T(6));
  PRUEFE(l.grund(wieder, Status::abgelehnt) == Grund::ueberlappung);
  PRUEFE(l.bei(rampe, Status::abgebrochen) < 0);
  PRUEFE(l.bei(spaeter, Status::abgebrochen) < 0);
}

PRUEF_MAIN
