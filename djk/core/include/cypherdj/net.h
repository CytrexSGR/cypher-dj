// Nicht-Echtzeit-Faden des Kerns: nimmt OSC-Befehle über UDP an (INTERFACES.md §4.1, §4.2, ROADMAP Z1), prüft
// Form (Adresse und Typen gegen die erzeugte osc_addresses.h) und Bereiche, reicht sie über den Befehlsring in den
// Callback und schickt die Ereignisse des Callbacks als /uhr, /takt, /q, /e/luecke, /e/quantum und 20-mal je Sekunde
// /zustand/kern an alle Abonnenten (§5). Abonnenten: höchstens 8, gestrichen nach 5 s ohne /k/hallo (§4.1).
// Scheibe 01, erweitert in Scheibe 08.
#pragma once
#include <map>
#include <string>

#include <array>
#include <atomic>
#include <cstddef>
#include <cstdint>
#include <deque>
#include <memory>
#include <string>
#include <utility>
#include <vector>

#include "cypherdj/arr_export_run.h"
#include "cypherdj/arr_loader.h"
#include "cypherdj/recording_thread.h"
#include "cypherdj/core.h"
#include "cypherdj/keylock_render.h"
#include "cypherdj/kit_cache.h"
#include "cypherdj/osc.h"
#include "cypherdj/pult_table.h"
#include "cypherdj/signalbox/controls.h"
#include "cypherdj/telemetry.h"
#include "cypherdj/state_file.h"

namespace cdj {

constexpr int MAX_ABONNENTEN = 8;
// Largest latency (samples) an effect graph may report on a strip or send insert (/k/kanal/graph, not master). The core keeps no
// latency account: the strip sounds that many samples late, nothing is compensated. Same bound as an insert stage of a production
// track (ui/graph_slots.ts LATENZ_INSERT_MAX). Master takes 0: its sum stays sample exact (recording, limiter chain, published beat).
constexpr uint32_t LATENZ_KANAL_INSERT_MAX = 128;
constexpr int64_t SPEKTRUM_ABSTAND_NS = 40'000'000LL;  // 1.15 A7b, §5.5e: 25 Hz
constexpr int64_t ZUSTAND_ABSTAND_NS = 50'000'000LL;  // §5.4: 20 Hz
constexpr const char* KERN_VERSION = "0.5.0-djk31";
// The replay of the remembered control rows to a new subscriber is spread over the rounds of the net thread: in one go (about 21,000 datagrams, measured
// 2026-12-22) the receive buffer of the page server overflowed and the tail was lost for good. 32 rows each 2 ms are 16,000 rows a second.
constexpr int NACHREICHEN_JE_RUNDE = 32;
constexpr int64_t NACHREICHEN_ABSTAND_NS = 2'000'000LL;

struct Abonnent {
  char name[48];
  int port;
  bool aktiv;
  int64_t zuletzt_ns;        // CLOCK_MONOTONIC des letzten /k/hallo
  int32_t protokoll;         // Scheibe 18: für den Neustart-Zustand (§6.3)
  int32_t hallo_generation;  // Scheibe 18: Generation seines letzten /k/hallo, -1: in dieser noch keins
};

// 1.15 A7b (D11, D12): the analysis side of the spectrum path, on the network thread. tick(jetzt_ns) is called by the 2 ms loop; every 40 ms it
// follows the source change of the Mixer (generation read before and after analysiere(), cut with verwerfe_bis()), calls analysiere() and returns
// the frame to send (0 or 1: the levels after the frames the ring held, numbered since the last cut). Frames are tagged with the source read
// together with the generation they belong to, never with the current selection. Testable without a socket.
struct SpektrumRahmen {
  std::string kanal;    // "deck/1" ... "bus/4" or "master"
  int32_t rahmen = 0;   // frames computed since the last source change
  std::string pegel;    // 29 integers in 0.1 dB, comma separated
};
class SpektrumSender {
 public:
  explicit SpektrumSender(const Mixer& m) : mixer_(m) {}
  std::vector<SpektrumRahmen> tick(int64_t jetzt_ns);
  // The text of the contract: round(10 x db) per band, floor -2000 (silence), comma separated, no spaces.
  static std::string kodiere(const float* db, int n);
  // Name of a selector value: 1..18 the mixer channel, 19 "master", else "".
  static const char* quelle_name(int sel);
  // Test seam (null in operation): called with stage 0 right after the first generation read (before source and cut are loaded), stage 1 after the generation was read (before analysiere), 2 after the second read (before tagging).
  using Haken = void (*)(void* ctx, int stufe);
  void setze_haken(Haken h, void* ctx) { haken_ = h; haken_ctx_ = ctx; }
  uint32_t bediente_generation() const { return bedient_; }

 private:
  const Mixer& mixer_;
  uint32_t bedient_ = 0;     // generation whose cut was applied
  int quelle_ = 0;           // the source belonging to bedient_
  bool hat_ticks_ = false;
  int64_t letzter_ns_ = 0;
  Haken haken_ = nullptr;
  void* haken_ctx_ = nullptr;
};

class Netz {
 public:
  // port 0 bindet einen freien Port (Tests); port() nennt den gebundenen. frist_ns: Abonnent ohne /k/hallo so lange
  // wird gestrichen (§4.1: 5 s; Tests setzen weniger).
  Netz(int udp_port, bool pruefmodus, Befehlsring* befehle, Ereignisring* ereignisse,
       int64_t frist_ns = 5'000'000'000LL);
  ~Netz();
  bool offen() const { return sock_ >= 0; }
  int port() const { return port_; }
  void laufen(const std::atomic<bool>& stop);         // bis stop: empfangen, verarbeiten, Ereignisse senden
  void paket(const char* p, size_t n);                // ein empfangenes Paket verarbeiten (Uhr: jetzt)
  void paket(const char* p, size_t n, int64_t jetzt_ns);
  void ereignisse_senden();                           // Ereignisse des Callbacks an die Abonnenten
  void zustand_senden(int64_t jetzt_ns);              // /zustand/kern aus dem Fenster der letzten Sekunde
  void abonnenten_pruefen(int64_t jetzt_ns);          // streicht Abonnenten, deren letztes /k/hallo älter als frist_ns ist
  void regler_nachreichen(int64_t jetzt_ns);          // the next rows of every running replay, at most once per NACHREICHEN_ABSTAND_NS
  // The rows a continued core took over from the restart state, before the net thread runs: part of the memory, so that a row a subscriber is not handed
  // was never touched and stands at its start value (/e/replay says how many rows there are)
  void uebernimm_regler(const std::vector<std::pair<std::string, float>>& zeilen);
  int abonnenten() const;
  size_t graph_wartend() const { return graph_wartend_.size(); }  // S16 tests: pending graph entries
  // Scheibe 35, Befund B-O Weg 1 (kern.toml hand_osc): /test/hand auch ohne Prüfmodus annehmen (Hand-Weg der Oberfläche).
  // Alle anderen /test/*-Adressen bleiben an den Prüfmodus gebunden.
  void setze_hand_osc(bool an) { hand_osc_ = an; }
  // Scheibe 35 /k/mapping: Ordner der Mapping-Dateien (<Konfig>/controller), Nicht-Echtzeit-Faden liest und prüft sie
  void setze_controller_ordner(std::string ordner) { controller_ordner_ = std::move(ordner); }
  // Plan 2026-09-27 (ADR 024): Ordner der Kits (~/.config/cypherdj/kits), /erz/strom kit:<name> liest <ordner>/<name>/
  void setze_kit_ordner(std::string ordner) { kit_ordner_ = std::move(ordner); }
  void setze_bk_ordner(std::string ordner) { bk_ordner_ = std::move(ordner); }  // Baukasten S3a
  // MVP 2 (ADR 025): Loop-Ordner (§4.9), /k/loop/laden liest <ordner>/<name>/
  void setze_loop_ordner(std::string ordner) { loop_ordner_ = std::move(ordner); }
  // D1 K1 (Spec 2.1): Ringe zum Arrangement-Lade-Faden; vor dem Netz-Faden. nullptr: /k/arr/laden mit datei_fehlt.
  void verbinde_arr(ArrLaderRinge* r) { arr_ringe_ = r; }
  void verbinde_rec(AufnahmeFaden* f) { rec_faden_ = f; }   // 1.8: der Aufnahme-Faden (main.cpp), Besitz bleibt dort
  void verbinde_spektrum(SpektrumSender* s) { spektrum_ = s; }   // 1.15 A7b: /zustand/spektrum from the 2 ms loop; the owner stays in main.cpp
  void spektrum_senden(int64_t jetzt_ns);                        // 1.15 A7b: one tick of the sender, every frame as /zustand/spektrum
  // Paket K3 (Spec 2.9, 6.14): Arbeitsordner der Instanz, derselbe wie der des Arrangement-Lade-Fadens (der schreibt dort
  // freeze-<spur>-<kennung>.f32). Vor dem Netz-Faden. Leer: /k/arr/freeze mit datei_fehlt abgelehnt.
  void setze_arr_ordner(std::string ordner) { arr_ordner_ = std::move(ordner); }
  // rollslip task 16: the work stock (<ordner>/<material_id>/fassungen/...) where /k/schuss reads its shot files. Before the net thread. Empty: material_fehlt.
  void setze_schuss_ordner(std::string ordner) { schuss_ordner_ = std::move(ordner); }
  // rollslip task 19: the crate file (INTERFACES 6.5) and the set base that picks each entry's version. Before the net thread. Empty: /k/kiste is pruefung.
  void setze_kiste(std::string datei, double set_basis_bpm) { kiste_datei_ = std::move(datei); kiste_basis_ = set_basis_bpm; }
  void kiste_start();   // task 19: read the crate file once at start (a missing file is no event, a broken one is logged); after setze_kiste
  // Keylock Slice 4: Einstellungen des Render-Fadens der REC-Umrechnung (Test-Zugang: Render-Funktion, Priorität). Vor dem
  // ersten Auftrag; der Faden entsteht erst mit ihm.
  void setze_keylock(const KeylockOpt& o) { kl_opt_ = o; }
  // 1.15 A5c: the channel limiter state for /e/kanal_limiter (first /k/hallo of a generation). A plain setter, called once from main.cpp right
  // after Kern::setze_kanal_limiter and before the net thread starts: the values are fixed after start, so no atomic is needed.
  void setze_kanal_limiter(bool gebaut, int latenz_samples) { kl_lim_gebaut_ = gebaut; kl_lim_latenz_ = latenz_samples; }
  // Keylock Slice 3b (F6): Shutdown. Bricht einen laufenden Render ab und startet keinen weiteren (auch nicht aus
  // ereignisse_senden() nach dem Stopp des Netz-Fadens). laufen() ruft es am Ende selbst; Tests rufen es direkt.
  void keylock_beenden();
  // Scheibe 18, Abonnenten über einen Neustart (INTERFACES §4.1, §5.1, §5.9, §6.3). Beide vor dem Netz-Faden.
  // verbinde_zustand: Abonnenten bei jeder Änderung und jedem /k/hallo ins Abonnenten-Fach schreiben, /q/stand aus
  // dem neuesten Echtzeit-Fach lesen. nullptr: wie Scheibe 08 (kein Fach, kein /q/stand).
  void verbinde_zustand(cdj_z_datei* d, uint64_t letzter_abo_stand);
  // setze_abonnenten: gespeicherte Abonnenten übernehmen; ihre 5-s-Frist beginnt mit jetzt_ns neu.
  void setze_abonnenten(const cdj_z_abonnent* a, int n, int64_t jetzt_ns);
  int32_t generation() const { return stand_generation_; }
  // Scheibe 25: Verteilung der Callback-Dauer seit dem Start (für die Schlusszeile des Hauptprogramms)
  const Verteilung& verteilung() const { return verteilung_; }

 private:
  void an_alle(const osc::Schreiber& s);
  void an_port(int port, const osc::Schreiber& s);
  void protokollfehler(const char* adresse, const char* grund, int nur_port);
  void quittung(int64_t id, const char* quelle, int32_t status, int64_t s, double b, const char* grund);
  // melden = false (interne Befehle, Keylock-Variante): bei vollem Ring keine /q-Meldung und keine stderr-Zeile, das meldet der
  // Aufrufer; "keylock" ist keine der sechs Vertragsquellen (osc_addresses.h) und ein Abonnent kennt keine Befehlsnummer 0
  bool einreihen(const Befehl& b, bool melden = true);
  void hallo(const osc::Nachricht& m, int64_t jetzt_ns);
  void sende_container_stand(int nur_port);  // container core K8: /e/container/quelle for the four containers, to one port, 0 = to all
  void sende_neustart(int nur_port);  // Scheibe 18: /e/neustart an einen Port, 0 = an alle
  void sende_stand(int port);         // Scheibe 18: /q/stand je offenem Befehl
  void schreibe_abonnenten();         // Scheibe 18: Abonnenten-Fach
  // Scheibe 31 (net_deck.cpp): /k/deck/laden, entladen, start, stopp annehmen (false: keine dieser Adressen) und
  // /zustand/deck, /e/geladen, /e/frist senden (false: kein Deck-Ereignis)
  bool deck_paket(const cypherdj::osc::Adresse* a, const osc::Nachricht& m);
  // rollslip task 0 (net_ai.cpp, net_schuss.cpp): /k/vorschlag_kanal, /k/kiste, /k/latenz and /k/schuss; false = not one of these addresses (stubs)
  bool ki_paket(const cypherdj::osc::Adresse* a, const osc::Nachricht& m);
  bool schuss_paket(const cypherdj::osc::Adresse* a, const osc::Nachricht& m);
  // live tap (net_scope.cpp): /k/scope/tap, checked and handed to the callback as SCOPE_TAP; false = not this address
  bool scope_paket(const cypherdj::osc::Adresse* a, const osc::Nachricht& m);
  // task 16: SCHUSS_FREI status 1 frees the shot buffer, task 19: status 2 the replaced KisteListe (true); other events false
  bool schuss_ereignis(const Ereignis& e);
  bool kiste_lesen(int64_t id, const char* quelle, bool still);   // task 19 (net_ai.cpp): read + check the crate file, enqueue KISTE (true: enqueued)
  // task 19: a /k/set/neu moves the set base the crate picks its versions at, but only once the callback accepted it (receipt 2; receipt 6 drops it)
  void set_neu_merken(int64_t id, const char* quelle, double bpm);
  void set_neu_quittung(const Ereignis& e);   // QUITTUNG events pass here (net_ai.cpp): receipt 2 of a noted change sets the base, re-reads
  bool deck_ereignis(const Ereignis& e);
  // Plan 2026-09-27 (net_erz.cpp): /erz/strom annehmen (false: keine Erzeuger-Adresse), Fenster-Bundles prüfen und
  // weiterreichen, /erz/quittung senden und Freigaben erledigen (false: kein Erzeuger-Ereignis)
  bool erz_paket(const cypherdj::osc::Adresse* a, const osc::Nachricht& m);
  void erz_bundle(const char* p, size_t n);
  bool erz_ereignis(const Ereignis& e);
  std::string kit_ordner_;
  KitCache kit_cache_;     // rack W1-A: the f32 data of the stream kits, net thread only (kit_cache.h)
  std::string bk_ordner_;  // Baukasten S3a
  // S12 task 1: per stream (1..16) the last ACCEPTED non-graph target (kit:/midi:) net thread only. `bk:`
  // with an empty name replays it, so an instrument graph can be taken off again. Graph targets are never stored.
  std::string erz_vorher_ziel_[PULT_STREAMS];
  // S16 (net_graph.cpp): which graph sits on each graph-capable slot (osc.json graph_platz), net thread only. Changed only when
  // the callback's quittung for the command arrives (1, 2, 3, 5), published as /e/graph; /k/graph/frage answers every slot.
  bool graph_paket(const cypherdj::osc::Adresse* a, const osc::Nachricht& m);  // /k/graph/frage (false: other address)
  void graph_vormerken(int64_t id, const char* quelle, const char* kanal, const char* name, int strom, uint32_t latenz = 0);
  uint32_t graph_kette_latenz(int strip, int slot) const;   // effect chains: latency of the other slots of the chain (waiting entry, else applied)
  void graph_quittung(const Ereignis& e);
  std::string graph_platz_name(const std::string& kanal) const;
  void sende_graph(const char* kanal, const std::string& name);
  struct GraphWartend { int64_t id; std::string quelle, kanal, name; int strom; uint32_t latenz = 0; };
  std::map<std::string, uint32_t> graph_lat_;           // effect chains: latency of the graph applied on a chain slot
  void graph_anwenden(const GraphWartend& w);  // apply one confirmed entry to the mirror, send every changed slot
  std::deque<GraphWartend> graph_wartend_;
  std::map<std::string, std::string> graph_insert_;     // deck/1..4, fx/3, fx/4 -> name
  struct GraphStrom { std::string kanal, name; };
  GraphStrom graph_strom_[PULT_STREAMS];                          // stream n-1 -> mirror slot strom/<n> and graph it carries ("" none)
  // MVP 2 (net_loop.cpp): /k/loop/* annehmen (false: keine Loop-Adresse), /e/loop senden, Freigaben
  bool loop_paket(const cypherdj::osc::Adresse* a, const osc::Nachricht& m);
  bool loop_ereignis(const Ereignis& e);
  std::string loop_ordner_;
  // External instruments (net_ext.cpp): /k/ext/* (false: another address), /e/ext and /e/ext/probe, and the state of the device ports for a new subscriber
  bool ext_paket(const cypherdj::osc::Adresse* a, const osc::Nachricht& m);
  bool ext_ereignis(const Ereignis& e);
  void sende_ext_stand(int nur_port);
  struct ExtStand { bool da = false; int32_t uhr = 0, lauf = 0, lead = 0; };
  ExtStand ext_stand_[PULT_DEVICE_PORTS_N] = {};
  // D1 K1 (net_arr.cpp): /k/arr/* annehmen (false: keine dieser Adressen), Ergebnisse des Lade-Fadens weiterreichen,
  // /zustand/arr senden, abgelöste Schnappschüsse zurück an den Lade-Faden
  bool arr_paket(const cypherdj::osc::Adresse* a, const osc::Nachricht& m);
  bool arr_ereignis(const Ereignis& e);
  void arr_zyklus();
  void arr_zurueck(ArrSnapshot* s);
  ArrLaderRinge* arr_ringe_ = nullptr;
  // plan 1.11 T12 (net_arr_export_run.cpp): /k/arr/export_lauf: check, allocate the job, start its writer thread, queue it to the core; export_zyklus() sends /e/export_lauf when the writer is done
  bool arr_export_paket(const osc::Nachricht& m);
  void export_zyklus();
  std::unique_ptr<ArrExportSchreiber> export_;
  int32_t export_luecken0_ = 0;   // frame_luecken when the run was queued
  // 1.8 (net_rec.cpp): /k/rec/* annehmen (false: keine dieser Adressen), abgelöste RecSpur freigeben, Take-Meldungen des Aufnahme-Fadens als /e/aufnahme senden
  bool rec_paket(const cypherdj::osc::Adresse* a, const osc::Nachricht& m);
  void rec_zyklus();
  void rec_alt_frei(RecSpur* p);
  void rec_midi_alt_frei(RecMidi* p);   // 1.8 T7a: REC_ALT with fassung = 1
  void rec_melden(const TakeMeldung& m);
  AufnahmeFaden* rec_faden_ = nullptr;
  SpektrumSender* spektrum_ = nullptr;   // 1.15 A7b
  // Paket K3 (net_arr_freeze.cpp, Spec 6.29): /k/arr/freeze prüfen und als Auftrag zum Lade-Faden reihen; dessen
  // Ergebnis als Befehl ARR_FREEZE in den Kern; Ereignis ARR_FREEZE zurück an den Lade-Faden; seine Meldung als /e/freeze.
  // Der Netz-Faden legt keinen Puffer an und schreibt keine Datei.
  bool arr_freeze_paket(const osc::Nachricht& m);
  void arr_freeze_ergebnis(const ArrErgebnis& e);
  void arr_freeze_ereignis(const Ereignis& e);
  void arr_freeze_zurueck(ArrFreeze* f);
  void arr_freeze_melden(const ArrFreezeMeldung& m);
  // 1.10 slice 7 (net_arr_tap.cpp): /k/arr/abgriff the same way: check and queue a job for the load thread, its result as command ARR_ABGRIFF, event ARR_ABGRIFF back to the
  // load thread (file, free), its message as /e/abgriff. The net thread allocates no buffer and writes no file.
  bool arr_abgriff_paket(const osc::Nachricht& m);
  // plan 1.11 T5 (net_arr_host.cpp): /k/arr/ins_host and /k/arr/ins_mess: check the fields, hand the command to the callback; the answers /e/ins_host, /e/ins_mess and /zustand/ins_host come from its events
  bool arr_host_paket(const osc::Nachricht& m, bool messung);
  bool arr_host_ereignis(const Ereignis& e);
  void arr_abgriff_ergebnis(const ArrErgebnis& e);
  void arr_abgriff_ereignis(const Ereignis& e);
  void arr_abgriff_zurueck(ArrAbgriff* f);
  void arr_abgriff_melden(const ArrAbgriffMeldung& m);
  std::string arr_ordner_;
  // Keylock Slice 4 (net_loop.cpp): Render-Faden der REC-Umrechnung (Task 7: die Keylock-Varianten der Boxen sind
  // ausgebaut, die Box dehnt live mit dem Dehner). Alles nur im Netz-Faden.
  void keylock_zyklus();             // umgerechnete Mitschnitte abholen, Datei schreiben, /e/mitschnitt
  bool keylock_bereit();             // Render-Faden da (beim ersten Gebrauch gebaut); false: nicht anlegbar (Slice 3b, F5)
  KeylockOpt kl_opt_;
  std::unique_ptr<KeylockRender> kl_;
  bool kl_aus_ = false;              // der Render-Faden ließ sich nicht bauen: nie wieder versuchen
  bool kl_beendet_ = false;          // Shutdown: nichts mehr auslösen oder einreihen
  // Keylock Task 3b: Stand des Reglers keylock aus der letzten /uhr (Ereignis::keylock_aus) für neue Abonnenten (/e/regler)
  bool kl_knopf_aus_ = false;
  // Effekt-Sektion (2026-10-11): letzter Stand jedes gemeldeten Reglers und jeder Box. Der Kern meldet beides nur bei Änderung;
  // ein neuer Abonnent (die Seite nach ihrem Neustart) wüsste sonst nicht, dass ein Kompressor an ist oder welcher Loop in
  // welcher Box läuft (die Loop-Automation plante dann nicht mehr). Nur im Netz-Faden.
  std::map<std::string, float> regler_stand_;
  // The replay per subscriber slot: the pass (desk rows, then the others, then the insert pool; kNachreichenFertig = none) and the last row visited.
  // The values are read when a row goes out, so a change during the replay is never followed by an older value.
  static constexpr int kNachreichenFertig = 3;
  struct Nachreichen { int stufe = kNachreichenFertig; std::string nach; };
  Nachreichen nach_[MAX_ABONNENTEN];
  int64_t nachgereicht_ns_ = 0;
  void sende_regler_runde(int platz);
  void sende_replay(int port, bool running);          // /e/replay: the replay of the rows begins (true) or is complete (false)
  bool kl_lim_gebaut_ = false;     // 1.15 A5c: set once before the net thread runs
  int kl_lim_latenz_ = 0;
  bool kl_knopf_bekannt_ = false;  // mindestens eine /uhr gesehen (sonst bekommt ein neuer Abonnent nichts)
  int sock_ = -1;
  int port_ = 0;
  bool pruefmodus_;
  bool hand_osc_ = false;
  std::string controller_ordner_;
  std::string schuss_ordner_;
  std::string kiste_datei_;      // task 19
  double kiste_basis_ = 128.0;   // task 19
  struct SetNeuOffen { int64_t id; char quelle[24]; double bpm; };   // task 19: /k/set/neu not yet answered by the callback (net thread only)
  std::vector<SetNeuOffen> set_neu_offen_;
  int64_t frist_ns_;
  Befehlsring* befehle_;
  Ereignisring* ereignisse_;
  Abonnent abo_[MAX_ABONNENTEN] = {};
  Zustandsfenster fenster_;
  int64_t stand_sample_ = 0;
  double stand_beat_ = 0.0;
  double stand_bpm_ = 0.0;
  int32_t stand_generation_ = 0;
  int64_t neustart_sample_ = 0;                    // Scheibe 18: erstes Sample der laufenden Generation
  std::array<int32_t, PULT_PLACES> container_stand_ = [] { std::array<int32_t, PULT_PLACES> a{}; a.fill(1); return a; }();   // container core K8: the last reported input art of the places (1 player = the default of the core)
  int32_t fx_routing_stand_ = 0;                   // Ohr T17: zuletzt gemeldetes FX-Routing (0 Post Fader = Vorgabe des Kerns)
  cdj_z_datei* zustand_ = nullptr;                 // Scheibe 18
  FachSchreiber<cdj_z_abos> abo_schreiber_;        // Scheibe 18
  std::unique_ptr<cdj_z_befehl[]> stand_puffer_;   // Scheibe 18: CDJ_Z_BEFEHLE Einträge
  // Scheibe 25
  std::unique_ptr<cypherdj::stellwerk::ReglerTabelle> tabelle_;  // Pfade für /test/hand (dieselbe wie im Stellwerk)
  Verteilung verteilung_;
  int64_t zelle_verloren_gesehen_ = 0;             // loop deck K6: launcher receipts dropped, as last logged (from ZELLE_ZUSTAND)
  int32_t ki_gestoppt_ = 0;                        // aus /e/ki, für /zustand/kern
  int64_t ereignisse_verloren_ = 0;                // aus dem /uhr-Ereignis (Kern::verloren_), für /zustand/kern (D1 K1 Fix 10)
};

}  // namespace cdj
