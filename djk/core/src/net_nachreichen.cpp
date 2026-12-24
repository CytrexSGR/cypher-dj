// The replay of the remembered control rows to a new subscriber (network thread; the audio thread is not involved). The kern reports a control only when it
// changes, so whoever comes later gets every remembered row once, and a row lost on the way stays unknown to that subscriber. It therefore goes out in
// small portions (net.h NACHREICHEN_JE_RUNDE, NACHREICHEN_ABSTAND_NS) between the clock, the receipts and the live changes, the desk rows first.
// /e/replay 1 before the first portion and /e/replay 0 after the last row tell the subscriber when a row it has not seen is really not there. The second
// field is the number of rows remembered at that moment: whoever holds as many has lost none, and every other row stands at its start value.
#include <string_view>

#include "cypherdj/net.h"
#include "cypherdj/pult_table.h"

namespace cdj {

namespace v = cypherdj::osc;

namespace {
bool pooled(std::string_view p) { return p.starts_with("ins/"); }

// 0 the desk (the strips of the places and busses, the sends, master, cue, crossfader), 1 everything else, 2 the insert pool
int stufe_von(std::string_view p) {
  if (pooled(p)) return 2;
  if (p.find("/bk/") != std::string_view::npos) return 1;   // the graph knobs of a strip are many and none of them is a level
  const bool streifen = member_of_path(PultEntity::place, p) || member_of_path(PultEntity::bus, p) || member_of_path(PultEntity::send, p);
  return streifen || p.starts_with("master/") || p.starts_with("cue/") || p == "xfader" ? 0 : 1;
}
}  // namespace

void Netz::sende_regler_runde(int platz) {
  Nachreichen& n = nach_[platz];
  int gesendet = 0;
  while (n.stufe < kNachreichenFertig) {
    for (auto it = n.nach.empty() ? regler_stand_.begin() : regler_stand_.upper_bound(n.nach); it != regler_stand_.end(); ++it) {
      if (gesendet == NACHREICHEN_JE_RUNDE) return;
      n.nach = it->first;
      if (stufe_von(it->first) != n.stufe) continue;
      osc::Schreiber r(v::e_regler);
      r.s(it->first.c_str()).f(it->second).s("frei").h(stand_sample_).d(stand_beat_);
      an_port(abo_[platz].port, r);
      ++gesendet;
    }
    ++n.stufe;
    n.nach.clear();
  }
  sende_replay(abo_[platz].port, false);   // reached once: a finished replay is not visited again
}

void Netz::sende_replay(int port, bool running) {
  osc::Schreiber s(v::e_replay);
  // keylock does not count: the hello brings it on its own, also when it is no remembered row
  s.i(running ? 1 : 0).i(static_cast<int32_t>(regler_stand_.size() - regler_stand_.count("keylock")));
  an_port(port, s);
}

void Netz::uebernimm_regler(const std::vector<std::pair<std::string, float>>& zeilen) {
  for (const auto& [pfad, wert] : zeilen) regler_stand_.insert_or_assign(pfad, wert);
}

void Netz::regler_nachreichen(int64_t jetzt_ns) {
  if (jetzt_ns - nachgereicht_ns_ < NACHREICHEN_ABSTAND_NS) return;
  nachgereicht_ns_ = jetzt_ns;
  for (int i = 0; i < MAX_ABONNENTEN; ++i) {
    if (!abo_[i].aktiv) nach_[i] = {};   // gone (tschuess or silent): nothing more for this slot
    else if (nach_[i].stufe < kNachreichenFertig) sende_regler_runde(i);
  }
}

}  // namespace cdj
