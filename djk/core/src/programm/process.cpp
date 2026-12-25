// cypherdj-kern: the JACK callback process() and the globals it shares with main() (moved out of main.cpp; the callback is
// unchanged, the globals are defined here once and declared extern in process.h). Program code, not library (see process.h).
#include "process.h"

#include <jack/midiport.h>
#include <pthread.h>
#include <sys/resource.h>
#include <time.h>
#include <unistd.h>

#include <atomic>
#include <cstring>
#include <utility>

#include "cypherdj/output.h"
#include "cypherdj/midi_output.h"

namespace programm {

std::atomic<bool> g_stop{false};
char g_faehig_pfad[160] = "";  // S7: kern-faehigkeiten.json, beim sauberen Ende gelöscht (kein Rest mit toter PID)
jack_client_t* g_client = nullptr;
cdj::Kern* g_kern = nullptr;
cdj::Zyklusmesser* g_messer = nullptr;
cdj_ring_kopf* g_ring = nullptr;
jack_port_t* g_aus[CDJ_RING_KANAELE];
static uint64_t g_eingeblendet = 0;  // nur im Callback
cdj::Betrieb* g_betrieb = nullptr;  // Scheibe 18
std::atomic<int> g_cb_tid{0};       // Scheibe 31: Faden des Callbacks, für die Seitenfehler-Zählung (M8)
jack_port_t* g_notbahn_vor = nullptr;  // nie gelesen, Ziel der Notbahn-Kante (--vor)
std::atomic<int> g_cb_prio{-1};     // Keylock Task 2.5 (Vertrag 12): Echtzeit-Priorität des JACK-Fadens, 0 ohne
// mehrkern fix round: the JACK thread stays on the reserved physical core (CPUs of the first allowed core), set once in the thread-init callback, never in process().
// The callback is registered only when the pool really has workers. It prints nothing (it runs in the JACK thread): the result goes to g_jack_pin
// (-1 not called yet, 0 pinned, else the error number) and hall_prio reports it once the JACK thread is known to be running.
cpu_set_t g_jack_cpus;
std::atomic<int> g_jack_pin{-1};
void jack_faden_init(void*) {
  g_jack_pin.store(pthread_setaffinity_np(pthread_self(), sizeof g_jack_cpus, &g_jack_cpus), std::memory_order_release);
}
std::atomic<uint64_t> g_graph_ereignisse{0};  // Fixup M1: Zähler für die Diagnosezeile im Verbinder
cdj::WaechterSeite* g_ws = nullptr;  // Scheibe 18: Selbst-Wächter, nullptr wenn aus
static cdj::CallbackMark g_mark_own{};
cdj::CallbackMark* g_mark = &g_mark_own;
jack_port_t* g_hand_led = nullptr;   // slice 35 B3: LED feedback to the controller (§7.1)
jack_port_t* g_hand_in = nullptr;    // Scheibe 35: JACK-MIDI vom Controller (§7.1)
jack_port_t* g_ein[cdj::EIN_PAARE][2] = {};  // I08: ein_<k>_L/R
jack_port_t* g_midi_ein[cdj::MIDI_EIN_PORTS] = {};  // I08: midi_ein_1..8
jack_port_t* g_midi_aus[cdj::ERZ_MIDI_PORTS] = {};  // Studio S5: §7.1 midi_aus_1 bis _4
jack_port_t* g_clock = nullptr;  // Link and clock task 6
// Slice 3 (F06/B10/B17): All-Off nach Neuverbindung eines MIDI-Ausgangs. Der Verbinder setzt je Port zwei Fälligkeiten
// (mono_ns; 0 = keine), process() sendet und löscht sie. g_allaus_pos/_maske nur im Callback.
cdj::AllAusPlan g_allaus_plan[cdj::ERZ_MIDI_PORTS];                  // Verbinder setzt, process() arbeitet ab
std::atomic<uint64_t> g_allaus_gesendet[cdj::ERZ_MIDI_PORTS] = {};   // B17: vollständig geschriebene All-Offs
std::atomic<uint64_t> g_allaus_luecken[cdj::ERZ_MIDI_PORTS] = {};    // Zyklen, in denen ein Write scheiterte
uint8_t g_allaus_tab[cdj::ALLE_AUS_N][3];  // einmal in main() gefüllt, vor jack_activate
jack_port_t* g_rueck[cdj::PULT_STREAM_RETURNS][2] = {};                    // Studio S5: §8 rueck_erz_1_L/R bis _<stream returns of pult.json>
// D1 K2b (Spec 2.4): Wirt-Slots des Arrangements, §7.1 arr_midi_<s> hinaus, §8 arr_rueck_<s>_L/R herein, je mit All-Off-Plan
jack_port_t* g_arr_midi[cdj::ARR_WIRT_SLOTS] = {};
jack_port_t* g_arr_rueck[cdj::ARR_WIRT_SLOTS][2] = {};
// Plan 1.11 T3: effect hosts h = 1..ARR_INS_HOST, send arr_ins_<h>_L/R (out), return arr_insret_<h>_L/R (in)
jack_port_t* g_ins_aus[cdj::ARR_INS_HOST][2] = {};
jack_port_t* g_ins_rueck[cdj::ARR_INS_HOST][2] = {};
jack_port_t* g_ins_key[cdj::ARR_INS_HOST][2] = {};   // strand 2 task 3.3: sidechain key arr_inskey_<h>_L/R (out), the plugin's third and fourth input
cdj::AllAusPlan g_arr_allaus_plan[cdj::ARR_WIRT_SLOTS];
std::atomic<uint64_t> g_arr_allaus_gesendet[cdj::ARR_WIRT_SLOTS] = {};
std::atomic<uint64_t> g_arr_allaus_luecken[cdj::ARR_WIRT_SLOTS] = {};
// Review K2b F9: Verlust-Zähler der Senken, im Callback nach zyklus() gespiegelt (der Hauptfaden liest nur die Atomics):
// MidiAus::verloren je Wirt-Slot, ArrRbSenke::verloren() und parameter_abgelehnt(). Nur Diagnose, kein Vertragsfeld.
std::atomic<uint64_t> g_arr_midi_verloren[cdj::ARR_WIRT_SLOTS] = {};
std::atomic<uint64_t> g_arr_rb_verloren{0}, g_arr_rb_abgelehnt{0};

void on_signal(int) { g_stop = true; }

// The sound server closed the connection (PipeWire restarted or stopped): this client is dead, only a new process gets a new one.
// Without this the watchdogs take it for a server that is only silent and wait kServerStallLimitNs. _exit, as after a watchdog
// kill: the state file stays for the next core. jack.h allows async-signal-safe calls only.
void server_gone(void*) {
  if (g_stop.load()) return;  // an orderly end is under way
  static const char line[] = "The audio server closed the connection: the core ends for a fresh start\n";
  const ssize_t written = write(2, line, sizeof line - 1);
  (void)written;
  _exit(1);
}

// Fixup M1: Graph hat sich geändert (JACK-Benachrichtigungsfaden): Karenz des Selbst-Wächters verlängern, zählen.
void graph_ereignis() {
  if (g_ws && cdj::karenz_verlaengern(&g_ws->scharf_ab, mono_ns() + 500000000LL))  // nur echte Verlängerungen zählen
    g_graph_ereignisse.fetch_add(1, std::memory_order_relaxed);
}

// D1 K2b: MIDI eines Wirt-Slots des Arrangements in diesem Zyklus: All-Off-Plan zuerst (F06), dann die Ereignisse nach
// Versatz (midi_output.h), in derselben Reihenfolge wie die Schleife der Studio-Ströme midi_aus_<p> in process(), die
// wörtlich bleibt (Spec 6.28). Nur im Callback.
static void midi_ausgeben(jack_port_t* port, jack_nframes_t n, int64_t jetzt_ns, cdj::AllAusPlan& plan,
                          std::atomic<uint64_t>& gesendet, std::atomic<uint64_t>& luecken, const cdj::MidiAus& m) {
  if (!port) return;
  void* mb = jack_port_get_buffer(port, n);
  jack_midi_clear_buffer(mb);
  const auto r = cdj::midi_zyklus(plan, jetzt_ns, g_allaus_tab, m, n,
                                  [&](uint32_t t, const uint8_t* b) { return jack_midi_event_write(mb, t, b, 3) == 0; });
  if (r == cdj::AllAusPlan::GESENDET) gesendet.fetch_add(1, std::memory_order_relaxed);
  else if (r == cdj::AllAusPlan::PUFFER_VOLL) luecken.fetch_add(1, std::memory_order_relaxed);
}

bool g_stolper_an = false;
Stolper g_stolper[64];
std::atomic<int> g_stolper_n{0};
static int64_t g_stolper_zyklus = 0;
static int64_t faden_cpu_ns() {
  timespec ts;
  clock_gettime(CLOCK_THREAD_CPUTIME_ID, &ts);
  return (int64_t)ts.tv_sec * 1000000000LL + ts.tv_nsec;
}

int process(jack_nframes_t n, void*) {
  const cdj::InCallback in_callback(g_mark);  // first of all: "inside" until the callback returns, on every path (stall.h)
  int64_t st_t0 = 0, st_cpu0 = 0, st_vor = 0;
  rusage st_r0{};
  if (g_stolper_an) {
    st_t0 = mono_ns();
    st_cpu0 = faden_cpu_ns();
    getrusage(RUSAGE_THREAD, &st_r0);
  }
  if (g_cb_tid.load(std::memory_order_relaxed) == 0) {  // Scheibe 31: einmal im ersten Zyklus (ein Systemaufruf)
    g_cb_tid.store(gettid(), std::memory_order_relaxed);
    // Keylock Task 2.5 (Vertrag 12): Priorität aus dem JACK-Faden selbst, einmal; sched_getscheduler/sched_getparam mit
    // 0 = dieser Faden sind reine Systemaufrufe (pthread_getschedparam nähme die Sperre des Fadens in glibc)
    const int pol = sched_getscheduler(0) & ~SCHED_RESET_ON_FORK;  // Prüfung F5: rtkit setzt das Bit mit
    sched_param sp{};
    const bool rt = (pol == SCHED_FIFO || pol == SCHED_RR) && sched_getparam(0, &sp) == 0;
    g_cb_prio.store(rt ? sp.sched_priority : 0, std::memory_order_release);
  }
  jack_nframes_t cf;
  jack_time_t cu, nu;
  float per;
  jack_get_cycle_times(g_client, &cf, &cu, &nu, &per);
  g_betrieb->zyklus_anfang(cf, (int64_t)cu * 1000, *g_kern);  // 18: erster Zyklus nach Neustart auf den Anker
  g_messer->anfang(cf, cu, mono_ns(), n, g_kern->sample());  // Lücken, Quantum, Aufwachen; Prüf-Last (10 K1b)
  if (g_hand_in) {  // Scheibe 35: jedes Ereignis roh mit Versatz, übersetzt wird in zyklus() (Plan 35 E1)
    void* mb = jack_port_get_buffer(g_hand_in, n);
    const uint32_t ne = jack_midi_get_event_count(mb);
    for (uint32_t i = 0; i < ne; ++i) {
      jack_midi_event_t ev;
      if (jack_midi_event_get(&ev, mb, i) == 0) g_kern->hand_midi(ev.buffer, ev.size, ev.time);
    }
  }
  for (int p = 0; p < cdj::MIDI_EIN_PORTS; ++p) {  // I08: rohe MIDI-Eingänge midi_ein_1..8, jedes Ereignis mit Versatz und Port
    if (!g_midi_ein[p]) continue;
    void* mb = jack_port_get_buffer(g_midi_ein[p], n);
    const uint32_t ne = jack_midi_get_event_count(mb);
    for (uint32_t i = 0; i < ne; ++i) {
      jack_midi_event_t ev;
      if (jack_midi_event_get(&ev, mb, i) == 0) g_kern->midi_ein(ev.buffer, ev.size, ev.time, p);
    }
  }
  for (int k = 0; k < cdj::EIN_PAARE; ++k)  // I08: Audio-Eingänge dieses Zyklus
    g_kern->ein(k + 1, g_ein[k][0] ? (const float*)jack_port_get_buffer(g_ein[k][0], n) : nullptr,
                g_ein[k][1] ? (const float*)jack_port_get_buffer(g_ein[k][1], n) : nullptr);
  for (int e = 0; e < cdj::PULT_STREAM_RETURNS; ++e)  // Studio S5: Rückwege dieses Zyklus; unverbunden liefert JACK Nullen
    g_kern->rueck(e + 1, g_rueck[e][0] ? (const float*)jack_port_get_buffer(g_rueck[e][0], n) : nullptr,
                  g_rueck[e][1] ? (const float*)jack_port_get_buffer(g_rueck[e][1], n) : nullptr);
  for (int s = 0; s < cdj::ARR_WIRT_SLOTS; ++s)  // D1 K2b: Rückwege der Wirt-Slots in die Spur, die den Slot spielt
    g_kern->arr_rueck(s + 1, g_arr_rueck[s][0] ? (const float*)jack_port_get_buffer(g_arr_rueck[s][0], n) : nullptr,
                      g_arr_rueck[s][1] ? (const float*)jack_port_get_buffer(g_arr_rueck[s][1], n) : nullptr);
  for (int h = 0; h < cdj::ARR_INS_HOST; ++h) {  // plan 1.11 T3: effect-host sends (zeroed, the stage writes into them) and returns; pointer stores only
    float* al = g_ins_aus[h][0] ? (float*)jack_port_get_buffer(g_ins_aus[h][0], n) : nullptr;
    float* ar = g_ins_aus[h][1] ? (float*)jack_port_get_buffer(g_ins_aus[h][1], n) : nullptr;
    if (al) std::memset(al, 0, n * sizeof(float));
    if (ar) std::memset(ar, 0, n * sizeof(float));
    g_kern->ins_aus(h + 1, al, ar);
    g_kern->ins_rueck(h + 1, g_ins_rueck[h][0] ? (const float*)jack_port_get_buffer(g_ins_rueck[h][0], n) : nullptr,
                      g_ins_rueck[h][1] ? (const float*)jack_port_get_buffer(g_ins_rueck[h][1], n) : nullptr);
    float* kl = g_ins_key[h][0] ? (float*)jack_port_get_buffer(g_ins_key[h][0], n) : nullptr;   // strand 2 task 3.3: the key ports, zeroed like the sends (a stage without key leaves them silent)
    float* kr = g_ins_key[h][1] ? (float*)jack_port_get_buffer(g_ins_key[h][1], n) : nullptr;
    if (kl) std::memset(kl, 0, n * sizeof(float));
    if (kr) std::memset(kr, 0, n * sizeof(float));
    g_kern->ins_schluessel(h + 1, kl, kr);
  }
  g_kern->zyklus((int)n, (int64_t)cu * 1000);                // cu: Blockanfang in µs (CLOCK_MONOTONIC)
  if (g_hand_led) {  // slice 35 B3: only changed LEDs (and a full refresh after a new connection), at most 16 per cycle
    void* lb = jack_port_get_buffer(g_hand_led, n);
    jack_midi_clear_buffer(lb);
    uint8_t led[cdj::Kern::LED_MAX_JE_ZYKLUS][3];
    const int nl = g_kern->hand_led_hole(led, cdj::Kern::LED_MAX_JE_ZYKLUS);
    for (int i = 0; i < nl; ++i) jack_midi_event_write(lb, 0, led[i], 3);
  }
  if (g_stolper_an) st_vor = mono_ns();
  for (int p = 0; p < cdj::ERZ_MIDI_PORTS; ++p) {  // Studio S5: MIDI dieses Zyklus, nach Versatz sortiert
    if (!g_midi_aus[p]) continue;
    void* mb = jack_port_get_buffer(g_midi_aus[p], n);
    jack_midi_clear_buffer(mb);
    if (const cdj::ClockAus* uhr = g_kern->device_aus(p + 1)) {   // a device port: its clock bytes and notes in one ascending stream
      const auto r = cdj::device_port_zyklus(g_allaus_plan[p], (int64_t)cu * 1000, g_allaus_tab, g_kern->midi_aus(p + 1), *uhr, n,
                                             [&](uint32_t t, const uint8_t* b, int len) { return jack_midi_event_write(mb, t, b, static_cast<size_t>(len)) == 0; });
      if (r == cdj::AllAusPlan::GESENDET) g_allaus_gesendet[p].fetch_add(1, std::memory_order_relaxed);
      else if (r == cdj::AllAusPlan::PUFFER_VOLL) g_allaus_luecken[p].fetch_add(1, std::memory_order_relaxed);
      continue;
    }
    {  // F06: All-Off vor den regulären Ereignissen bei t=0 (Plan und Fortsetzung bei vollem Puffer: edges.h)
      const auto r = g_allaus_plan[p].zyklus((int64_t)cu * 1000, [&](int i) { return jack_midi_event_write(mb, 0, g_allaus_tab[i], 3) == 0; });
      if (r == cdj::AllAusPlan::GESENDET) g_allaus_gesendet[p].fetch_add(1, std::memory_order_relaxed);
      else if (r == cdj::AllAusPlan::PUFFER_VOLL) g_allaus_luecken[p].fetch_add(1, std::memory_order_relaxed);
    }
    const cdj::MidiAus& m = g_kern->midi_aus(p + 1);
    int idx[cdj::ERZ_MIDI_EV];
    for (int i = 0; i < m.n; ++i) idx[i] = i;
    for (int i = 1; i < m.n; ++i)  // Einfügesortierung, stabil (On nach Off am selben Sample bleibt so)
      for (int j = i; j > 0 && m.ev[idx[j]].t < m.ev[idx[j - 1]].t; --j) std::swap(idx[j], idx[j - 1]);
    for (int i = 0; i < m.n; ++i) {
      const auto& ev = m.ev[idx[i]];
      if (ev.t < n) jack_midi_event_write(mb, ev.t, ev.b, 3);
    }
  }
  for (int s = 0; s < cdj::ARR_WIRT_SLOTS; ++s)  // D1 K2b: Wirt-Slots des Arrangements (Noten um 2n vorgezogen)
    midi_ausgeben(g_arr_midi[s], n, (int64_t)cu * 1000, g_arr_allaus_plan[s], g_arr_allaus_gesendet[s],
                  g_arr_allaus_luecken[s], g_kern->arr_midi_aus(s + 1));
  if (g_clock) {  // Link and clock task 6: 0xF8 / 0xFA / 0xFC of this cycle, one byte each
    void* mb = jack_port_get_buffer(g_clock, n);
    jack_midi_clear_buffer(mb);
    cdj::clock_ausgeben(g_kern->clock_aus(), n, [&](uint32_t t, uint8_t b) { return jack_midi_event_write(mb, t, &b, 1) == 0; });
  }
  for (int s = 0; s < cdj::ARR_WIRT_SLOTS; ++s)  // F9: Zähler fortlaufend seit Start, gespiegelt für die Diagnosezeile
    g_arr_midi_verloren[s].store((uint64_t)g_kern->arr_midi_aus(s + 1).verloren, std::memory_order_relaxed);
  g_arr_rb_verloren.store(g_kern->arr_rb().verloren(), std::memory_order_relaxed);
  g_arr_rb_abgelehnt.store(g_kern->arr_rb().parameter_abgelehnt(), std::memory_order_relaxed);
  if (g_kern->neue_zeitachse()) g_messer->neue_generation();
  float* aus[CDJ_RING_KANAELE];
  for (int k = 0; k < (int)CDJ_RING_KANAELE; ++k) aus[k] = (float*)jack_port_get_buffer(g_aus[k], n);
  cdj_ausgang(cdj_ring_daten(g_ring), cdj_lade(&g_ring->w) - n, (int)n, aus, &g_eingeblendet);  // Block dieses Zyklus
  g_betrieb->zyklus_ende(cf, (int64_t)cu * 1000, n, *g_kern);  // 18: Anker, Karte, Befehle ins Echtzeit-Fach
  if (g_ws) __atomic_store_n(&g_ws->zaehler, cdj_lade(&g_ring->w), __ATOMIC_RELEASE);  // 18: Lebenszeichen an den Wächter
  g_messer->ende(mono_ns(), g_kern->wartend(), g_kern->generation(), g_kern->sample() - (int64_t)n);
  if (g_stolper_an) {
    const int64_t t1 = mono_ns();
    if (t1 - st_t0 > 1500000) {
      const int i = g_stolper_n.load(std::memory_order_relaxed);
      if (i < 64) {
        rusage r1{};
        getrusage(RUSAGE_THREAD, &r1);
        g_stolper[i] = {g_stolper_zyklus, st_t0, t1 - st_t0, st_vor - st_t0, faden_cpu_ns() - st_cpu0, st_t0 - (int64_t)cu * 1000,
                        r1.ru_minflt - st_r0.ru_minflt, r1.ru_majflt - st_r0.ru_majflt, r1.ru_nvcsw - st_r0.ru_nvcsw,
                        r1.ru_nivcsw - st_r0.ru_nivcsw};
        g_stolper_n.store(i + 1, std::memory_order_release);
      }
    }
    ++g_stolper_zyklus;
  }
  return 0;
}

}  // namespace programm
