// External instruments in the net thread (§4.14, §5.15, spec 2026-12-23): /k/ext/clock, /run, /lead and /probe are checked for their form and handed to the callback
// as they are (the core judges ports and state), the events /e/ext and /e/ext/probe go out, and a new subscriber learns the state of the device ports that were used.
#include <cstring>

#include "cypherdj/net.h"
#include "cypherdj/net_help.h"

namespace cdj {

namespace v = cypherdj::osc;

using netz_hilfe::kopiere;
using netz_hilfe::quelle_ok;

bool Netz::ext_paket(const v::Adresse* a, const osc::Nachricht& m) {
  const bool uhr = a->pfad == v::k_ext_clock.pfad, run = a->pfad == v::k_ext_run.pfad, lead = a->pfad == v::k_ext_lead.pfad, probe = a->pfad == v::k_ext_probe.pfad;
  if (!uhr && !run && !lead && !probe) return false;
  Befehl b{};
  b.id = m.werte[0].h;   // id and quelle lead every one of the four
  kopiere(b.quelle, m.werte[1].s, sizeof b.quelle);
  b.nr = m.werte[2].i;
  bool form = b.nr >= v::bereich::k_ext_clock::port_min && b.nr <= v::bereich::k_ext_clock::port_max;
  if (uhr || run) {
    b.art = uhr ? Befehl::EXT_CLOCK : Befehl::EXT_RUN;
    b.an = m.werte[v::feld::k_ext_clock::an].i;
    form = form && (b.an == 0 || b.an == 1);
  } else if (lead) {
    b.art = Befehl::EXT_LEAD;
    b.versatz_f = m.werte[v::feld::k_ext_lead::samples].i;
    form = form && b.versatz_f >= v::bereich::k_ext_lead::samples_min && b.versatz_f <= v::bereich::k_ext_lead::samples_max;
  } else {
    namespace f = v::feld::k_ext_probe;
    namespace g = v::bereich::k_ext_probe;
    b.art = Befehl::EXT_PROBE;
    b.deck = m.werte[f::paar].i;
    b.form = m.werte[f::art].i;
    b.fassung = m.werte[f::kanal].i;
    b.politik = m.werte[f::ton].i;
    form = form && b.deck >= g::paar_min && b.deck <= g::paar_max && b.form >= g::art_min && b.form <= g::art_max && b.fassung >= g::kanal_min &&
           b.fassung <= g::kanal_max && b.politik >= g::ton_min && b.politik <= g::ton_max;
  }
  if (!quelle_ok(b.quelle)) {
    quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, "ausserhalb_bereich");
  } else if (!std::strcmp(b.quelle, "cypher") && ki_gestoppt_) {   // §4.7 stop key, before the range; the core checks again
    quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, "ki_gestoppt");
  } else if (!form) {
    quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, "ausserhalb_bereich");
  } else {
    einreihen(b);
  }
  return true;
}

bool Netz::ext_ereignis(const Ereignis& e) {
  if (e.art == Ereignis::EXT) {
    for (int d = 0; d < PULT_DEVICE_PORTS_N; ++d)
      if (PULT_DEVICE_PORT[d] == e.deck) ext_stand_[d] = {true, e.status, e.fassung, e.teil};
    osc::Schreiber s(v::e_ext);
    s.i(e.deck).i(e.status).i(e.fassung).i(e.teil);
    an_alle(s);
    return true;
  }
  if (e.art == Ereignis::EXT_PROBE) {
    osc::Schreiber s(v::e_ext_probe);
    s.h(e.id).i(e.deck).i(e.status).i(e.nframes);
    an_alle(s);
    return true;
  }
  return false;
}

void Netz::sende_ext_stand(int nur_port) {
  for (int d = 0; d < PULT_DEVICE_PORTS_N; ++d) {
    if (!ext_stand_[d].da) continue;
    osc::Schreiber s(v::e_ext);
    s.i(PULT_DEVICE_PORT[d]).i(ext_stand_[d].uhr).i(ext_stand_[d].lauf).i(ext_stand_[d].lead);
    if (nur_port) an_port(nur_port, s); else an_alle(s);
  }
}

}  // namespace cdj
