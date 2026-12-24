// cypherdj-kern: start-up helpers of main() (moved out of main.cpp, behaviour unchanged). Program code, not library (see process.h).
#pragma once

#include <string>

#include "cypherdj/arr_loader.h"
#include "cypherdj/hulls.h"
#include "cypherdj/ring.h"
#include "cypherdj/scope_ring.h"

namespace programm {

// Graph folder of the Baukasten: CYPHERDJ_BK_ORDNER when set and non-empty (a test instance gets its own folder from djk-start), else the owner's
// $HOME/.config/cypherdj/baukasten, byte for byte what was hardcoded here. Read once at start-up, never in the callback.
std::string bk_ordner_vorgabe();

// Legt den Ring an (Größe, Kopf) oder öffnet einen vorhandenen gültigen; nullptr mit Meldung sonst.
cdj_ring_kopf* oeffne_ring(const char* inst);

// Legt den Hüllkurven-Ring an (§6.2) oder öffnet einen vorhandenen gültigen; nullptr mit Meldung sonst.
cdj_huellen_kopf* oeffne_huellen(const char* inst);
// The same for a ring file at `pfad` (oeffne_huellen names the file of the instance); a file of the size from before the extension block is grown.
cdj_huellen_kopf* oeffne_huellen_pfad(const char* pfad);

// Creates (or reuses) the live tap ring of the instance (INTERFACES 6.6); nullptr with a message otherwise. Not essential: the kern runs
// without it and refuses /k/scope/tap.
cdj_scope_head* open_scope_ring(const char* inst);

// Scheibe 31: Seitenfehler eines Fadens dieses Prozesses (Felder 10 und 12 von /proc/self/task/<tid>/stat).
bool seitenfehler(int tid, long long& minflt, long long& majflt);

void hilfe();

// The command line of cypherdj-kern as main() read it (defaults: nothing given).
struct Aufruf {
  const char* konfig_pfad = nullptr;
  const char* konfig_pruefen_pfad = nullptr;  // --konfig-pruefen <file>: check the file and exit (main)
  bool pruefmodus_arg = false, pruef_cue = false, ohne_zustand = false, ohne_sperre = false;
  int waechter_ms = 0;  // Scheibe 18: Selbst-Wächter (0 aus)
  double start_bpm_arg = 0.0;
  int udp_port_arg = 0, last_alle = 0;
  const char *master = nullptr, *cue = nullptr;
  bool ton_frei = false;
  double last_perioden = 0.0;
};
// false: an unknown option or one without its value (main() then prints hilfe() and ends with 2)
bool lies_aufruf(int argc, char** argv, Aufruf& a);

// Registers every JACK port of the kern on g_client (master/cue outputs, notbahn_vor, hand ports, inputs, MIDI, returns,
// host slots, effect-host and key ports) and reports the effect-host port state to g_kern and arr_lader.
void registriere_ports(cdj::ArrLader& arr_lader);

}  // namespace programm
