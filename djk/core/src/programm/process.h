// cypherdj-kern: the JACK callback process() and the state it shares with main() (moved out of main.cpp, behaviour unchanged).
// Program code, not library: built only into cypherdj-kern (djk/core/CMakeLists.txt), never into
// cypherdj_kernbib (src/*.cpp is globbed into the library, src/programm/ is not). Every global is defined once in process.cpp.
#pragma once

#include <jack/jack.h>
#include <sched.h>
#include <time.h>

#include <atomic>
#include <cstdint>

#include "cypherdj/edges.h"
#include "cypherdj/core.h"
#include "cypherdj/restart.h"
#include "cypherdj/pult_table.h"
#include "cypherdj/ring.h"
#include "cypherdj/self_guard.h"
#include "cypherdj/telemetry.h"

namespace programm {

extern std::atomic<bool> g_stop;
extern char g_faehig_pfad[160];  // S7: kern-faehigkeiten.json, beim sauberen Ende gelöscht (kein Rest mit toter PID)
extern jack_client_t* g_client;
extern cdj::Kern* g_kern;
extern cdj::Zyklusmesser* g_messer;
extern cdj_ring_kopf* g_ring;
extern jack_port_t* g_aus[CDJ_RING_KANAELE];
extern cdj::Betrieb* g_betrieb;  // Scheibe 18
extern std::atomic<int> g_cb_tid;       // Scheibe 31: Faden des Callbacks, für die Seitenfehler-Zählung (M8)
extern jack_port_t* g_notbahn_vor;  // nie gelesen, Ziel der Notbahn-Kante (--vor)
extern std::atomic<int> g_cb_prio;     // Keylock Task 2.5 (Vertrag 12): Echtzeit-Priorität des JACK-Fadens, 0 ohne
// mehrkern fix round: the JACK thread stays on the reserved physical core (CPUs of the first allowed core), set once in the thread-init callback, never in process().
// The callback is registered only when the pool really has workers. It prints nothing (it runs in the JACK thread): the result goes to g_jack_pin
// (-1 not called yet, 0 pinned, else the error number) and hall_prio reports it once the JACK thread is known to be running.
extern cpu_set_t g_jack_cpus;
extern std::atomic<int> g_jack_pin;
void jack_faden_init(void*);
extern std::atomic<uint64_t> g_graph_ereignisse;  // Fixup M1: Zähler für die Diagnosezeile im Verbinder
extern cdj::WaechterSeite* g_ws;  // Scheibe 18: Selbst-Wächter, nullptr wenn aus
extern cdj::CallbackMark* g_mark;  // "inside the callback" (stall.h): in g_ws with the self-watchdog on, else this process's own
extern jack_port_t* g_hand_led;   // slice 35 B3: LED feedback to the controller (§7.1)
extern jack_port_t* g_hand_in;    // Scheibe 35: JACK-MIDI vom Controller (§7.1)
extern jack_port_t* g_ein[cdj::EIN_PAARE][2];  // I08: ein_<k>_L/R
extern jack_port_t* g_midi_ein[cdj::MIDI_EIN_PORTS];  // I08: midi_ein_1..8
extern jack_port_t* g_midi_aus[cdj::ERZ_MIDI_PORTS];  // Studio S5: §7.1 midi_aus_1 bis _4
extern jack_port_t* g_clock;  // Link and clock task 6: the MIDI clock output `clock` (one-byte events, core_clock.cpp)
// Slice 3 (F06/B10/B17): All-Off nach Neuverbindung eines MIDI-Ausgangs. Der Verbinder setzt je Port zwei Fälligkeiten
// (mono_ns; 0 = keine), process() sendet und löscht sie. g_allaus_pos/_maske nur im Callback.
extern cdj::AllAusPlan g_allaus_plan[cdj::ERZ_MIDI_PORTS];                  // Verbinder setzt, process() arbeitet ab
extern std::atomic<uint64_t> g_allaus_gesendet[cdj::ERZ_MIDI_PORTS];   // B17: vollständig geschriebene All-Offs
extern std::atomic<uint64_t> g_allaus_luecken[cdj::ERZ_MIDI_PORTS];    // Zyklen, in denen ein Write scheiterte
extern uint8_t g_allaus_tab[cdj::ALLE_AUS_N][3];  // einmal in main() gefüllt, vor jack_activate
extern jack_port_t* g_rueck[cdj::PULT_STREAM_RETURNS][2];                    // Studio S5: §8 rueck_erz_1_L/R bis _<stream returns of pult.json>
// D1 K2b (Spec 2.4): Wirt-Slots des Arrangements, §7.1 arr_midi_<s> hinaus, §8 arr_rueck_<s>_L/R herein, je mit All-Off-Plan
extern jack_port_t* g_arr_midi[cdj::ARR_WIRT_SLOTS];
extern jack_port_t* g_arr_rueck[cdj::ARR_WIRT_SLOTS][2];
// Plan 1.11 T3: effect hosts h = 1..ARR_INS_HOST, send arr_ins_<h>_L/R (out), return arr_insret_<h>_L/R (in)
extern jack_port_t* g_ins_aus[cdj::ARR_INS_HOST][2];
extern jack_port_t* g_ins_rueck[cdj::ARR_INS_HOST][2];
extern jack_port_t* g_ins_key[cdj::ARR_INS_HOST][2];   // strand 2 task 3.3: sidechain key arr_inskey_<h>_L/R (out), the plugin's third and fourth input
extern cdj::AllAusPlan g_arr_allaus_plan[cdj::ARR_WIRT_SLOTS];
extern std::atomic<uint64_t> g_arr_allaus_gesendet[cdj::ARR_WIRT_SLOTS];
extern std::atomic<uint64_t> g_arr_allaus_luecken[cdj::ARR_WIRT_SLOTS];
// Review K2b F9: Verlust-Zähler der Senken, im Callback nach zyklus() gespiegelt (der Hauptfaden liest nur die Atomics):
// MidiAus::verloren je Wirt-Slot, ArrRbSenke::verloren() und parameter_abgelehnt(). Nur Diagnose, kein Vertragsfeld.
extern std::atomic<uint64_t> g_arr_midi_verloren[cdj::ARR_WIRT_SLOTS];
extern std::atomic<uint64_t> g_arr_rb_verloren, g_arr_rb_abgelehnt;

void on_signal(int);
// jack_on_shutdown: the server closed the connection, the process ends (ADR 016 addendum 2026-12-24)
void server_gone(void*);

// inline (was file-static in main.cpp): process() keeps calling it without a call through another translation unit
inline int64_t mono_ns() {
  timespec ts;
  clock_gettime(CLOCK_MONOTONIC, &ts);
  return (int64_t)ts.tv_sec * 1000000000LL + ts.tv_nsec;
}

// Fixup M1: Graph hat sich geändert (JACK-Benachrichtigungsfaden): Karenz des Selbst-Wächters verlängern, zählen.
void graph_ereignis();

// Diagnose Baukasten S3b (Spitzen im Maximum): mit CYPHERDJ_STOLPER=1 misst der Callback je Zyklus Faden-CPU-Zeit,
// Seitenfehler und Kontextwechsel (4 Systemaufrufe) und legt Zyklen über 1500 µs in ein vorbelegtes Feld; Ausgabe am Ende.
struct Stolper { int64_t zyklus, t_ns, wall_ns, vor_ns, cpu_ns, aufwach_ns; long minflt, majflt, nvcsw, nivcsw; };
extern bool g_stolper_an;
extern Stolper g_stolper[64];
extern std::atomic<int> g_stolper_n;

// The JACK process callback (jack_set_process_callback in main()).
int process(jack_nframes_t n, void*);

}  // namespace programm
