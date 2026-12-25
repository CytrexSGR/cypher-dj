// cypherdj-kern, Scheibe 01, 08, 18 und 25: JACK-Client unter pw-jack, eine Uhr, Befehle mit Quittungen, Tempo-Rampen,
// Telemetrie, Prüfklick, Audio-Ring und eigene Ausgänge (10k); Neustart-Zustand, Fortsetzen auf dem Anker, sd_notify (18).
// Aufruf: pw-jack -p 256 cypherdj-kern [--konfig <kern.toml>] [--pruefmodus] [--start-bpm 128] [--udp-port N]
//         [--test-last-alle N --test-last-perioden F]   (nur mit Prüfmodus: künstliche Callback-Last, 10 K1b)
//         [--pruef-cue] [--ohne-zustand]                  (nur mit Prüfmodus, Scheibe 18: Prüfsignal auf dem Cue;
//                                                          Neustart ohne Zustand wie Scheibe 08, Fehlerfall)
//         [--test-lader-ohne-sperre]                      (nur mit Prüfmodus, Scheibe 31: Lader ohne MAP_POPULATE,
//                                                          mlock und sha256, so berührt der Callback die Seiten als
//                                                          Erster: Fehlerfall der Seitenfehler-Zählung M8)
// Scheibe 31: Lade-Faden (loader.h) für /k/deck/laden, /k/deck/entladen; Seitenfehler des Callbacks in der Schlusszeile.
// Scheibe 31, Neustart: das Material der Decks aus dem Neustart-Zustand vor dem ersten Zyklus wieder eingeblendet.
// Scheibe 35 (Teil A): JACK-MIDI-Eingang hand_in; Mapping beim Start aus <Konfig-Ordner nach Z2>/controller/
// <controller_geraet>.json (fehlt oder bricht es: Kern ohne Controller, kein Startfehler); Verbinder im Hauptfaden beim
// Start und alle 500 ms (quelle_port des Mappings -> hand_in, jede neue Verbindung: erster Wert nur Stellung).
//         [--waechter-ms N]                               (Scheibe 18: Selbst-Wächter, tötet bei N ms Stillstand)
// Konfiguration: kern.toml nach INTERFACES.md §2.1 (Vorgabe ~/.config/cypherdj[-<i>]/kern.toml; fehlt sie, gelten
// die Vorgaben aus §2.1), Aufrufparameter gehen vor. Rückgabe 2: Aufruf- oder Konfigurationsfehler (Startfehler).
// Ausgänge (Scheibe 10k, ADR 016 Nachtrag 2026-09-25): master_L/R, cue_L/R mit Riegel und Einblende; mit --master
// <präfix> [--cue <präfix>] verbindet der Kern sie selbst (nur stumm/cypherdj-pruef-*, sonst --ton-frei), ohne bleiben
// sie unverbunden und der Ton geht wie in Scheibe 01 über Ring und Notbahn. Umgebung: CYPHERDJ_INSTANZ (Z2).
#include <fcntl.h>
#include <jack/jack.h>
#include <jack/midiport.h>
#include <pthread.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <sys/resource.h>
#include <time.h>
#include <unistd.h>

#include <algorithm>
#include <atomic>
#include <map>
#include <set>
#include <string>
#include <cerrno>
#include <cmath>
#include <csignal>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <memory>
#include <string>
#include <thread>
#include <utility>
#include <vector>

#include "cypherdj/output.h"
#include "cypherdj/generator.h"
#include "cypherdj/hulls.h"
#include "cypherdj/instance.h"
#include "cypherdj/edges.h"
#include "cypherdj/core.h"
#include "cypherdj/config.h"
#include "cypherdj/arr_loader.h"
#include "cypherdj/graph_factory.h"
#include "cypherdj/reverb_pool.h"
#include "cypherdj/warp_factory.h"
#include "cypherdj/loader.h"
#include "cypherdj/midi_output.h"
#include "cypherdj/midi_port_name.h"
#include "cypherdj/net.h"
#include "cypherdj/latch.h"
#include "cypherdj/restart.h"
#include "cypherdj/pult_table.h"
#include "cypherdj/ring.h"
#include "cypherdj/self_guard.h"
#include "cypherdj/telemetry.h"
#include "cypherdj/watchdog.h"
#include "hand/mapping.h"
#include "programm/process.h"
#include "programm/start.h"

// The JACK callback process() and its globals live in programm/process.cpp, the start-up helpers (command line, rings,
// port registration) in programm/start.cpp: program code, built only into cypherdj-kern.
using namespace programm;

int main(int argc, char** argv) {
  // 1 MiB Stack je Faden statt 8 MiB: mlockall sperrt jeden Stack ganz, nach kill -9 hielt das Abräumen der 16 Stacks
  // den Graphen mit auf (Höchststand je Faden 60 KiB; ~/messungen/2026-10-29-neustart/STILLE.md)
  {
    pthread_attr_t a;
    if (pthread_attr_init(&a) == 0) {
      if (pthread_attr_setstacksize(&a, 1u << 20) != 0 || pthread_setattr_default_np(&a) != 0)
        std::fprintf(stderr, "Faden-Stack: Vorgabe 1 MiB nicht gesetzt\n");
      pthread_attr_destroy(&a);
    }
  }
  const char* inst = cdj_instanz();
  g_stolper_an = std::getenv("CYPHERDJ_STOLPER") != nullptr;  // Diagnose S3b, siehe Stolper
  std::memset(g_stolper, 0, sizeof g_stolper);
  if (g_stolper_an) std::fprintf(stderr, "Stolper: an, Schwelle 1500 us, höchstens 64 Zyklen\n");
  if (cdj_instanz_k(inst) < 0) {
    std::fprintf(stderr, "CYPHERDJ_INSTANZ='%s' ungültig: leer oder ein Buchstabe a bis i\n", inst);
    return 2;
  }
  Aufruf aufruf;
  if (!lies_aufruf(argc, argv, aufruf)) { hilfe(); return 2; }
  if (aufruf.konfig_pruefen_pfad) {  // settings plan T4: check a kern.toml and leave; before any stack, instance or audio setup
    std::string grund;
    const int rc = cdj::konfig_pruefen(aufruf.konfig_pruefen_pfad, grund);
    if (rc != 0) std::fprintf(stderr, "%s\n", grund.c_str());
    return rc;
  }
  const char* const konfig_pfad = aufruf.konfig_pfad;
  const bool pruefmodus_arg = aufruf.pruefmodus_arg, pruef_cue = aufruf.pruef_cue, ohne_zustand = aufruf.ohne_zustand,
             ohne_sperre = aufruf.ohne_sperre, ton_frei = aufruf.ton_frei;
  const int waechter_ms = aufruf.waechter_ms, udp_port_arg = aufruf.udp_port_arg, last_alle = aufruf.last_alle;
  const double start_bpm_arg = aufruf.start_bpm_arg, last_perioden = aufruf.last_perioden;
  const char *const master = aufruf.master, *const cue = aufruf.cue;
  // §2.1: kern.toml lesen; ein unbekannter Schlüssel ist ein Startfehler mit Schlüsselnamen
  cdj::KernKonfig konf;
  const std::string pfad = konfig_pfad ? konfig_pfad : cdj::standard_konfig_pfad(inst);
  try {
    if (konfig_pfad || access(pfad.c_str(), F_OK) == 0) konf = cdj::lies_kern_toml(pfad);
    else std::fprintf(stderr, "%s fehlt: Vorgaben aus INTERFACES.md §2.1\n", pfad.c_str());
  } catch (const cdj::KonfigFehler& e) {
    std::fprintf(stderr, "Startfehler: %s\n", e.what());
    return 2;
  }
  cdj::wende_instanz_an(konf, inst);
  const bool pruefmodus = pruefmodus_arg || konf.pruefmodus;
  const double start_bpm = start_bpm_arg > 0.0 ? start_bpm_arg : konf.start_bpm;
  const int udp_port = udp_port_arg > 0 ? udp_port_arg : konf.udp_port;
  if (!(start_bpm >= 60.0 && start_bpm <= 200.0)) { hilfe(); return 2; }
  if ((last_alle != 0 || last_perioden != 0.0) && (!pruefmodus || last_alle < 1 || !(last_perioden > 0.0))) {
    std::fprintf(stderr, "Startfehler: --test-last-* nur mit Prüfmodus, alle >= 1 und perioden > 0\n");
    return 2;
  }
  if (waechter_ms < 0 || waechter_ms > 1000) {
    std::fprintf(stderr, "Startfehler: --waechter-ms 0..1000\n");
    return 2;
  }
  if ((pruef_cue || ohne_zustand || ohne_sperre) && !pruefmodus) {
    std::fprintf(stderr, "Startfehler: --pruef-cue, --ohne-zustand und --test-lader-ohne-sperre nur mit Prüfmodus\n");
    return 2;
  }

  // Riegel vor allem anderen (INTERFACES §8): ohne Freigabe weder Ring noch JACK-Client
  char ziel[CDJ_RING_KANAELE][256];
  const int n_ziele = master ? (cue ? 4 : 2) : 0;
  for (int k = 0; k < n_ziele; ++k) {
    std::snprintf(ziel[k], sizeof ziel[k], "%s%s", k < 2 ? master : cue, k % 2 ? "R" : "L");
    if (!riegel_erlaubt(ziel[k], ton_frei)) {
      std::fprintf(stderr, "Riegel: %s ist weder stumm noch cypherdj-pruef-*; ohne --ton-frei verbinde ich nichts\n", ziel[k]);
      return 3;
    }
  }
  cdj_ring_kopf* ring = oeffne_ring(inst);
  if (!ring) return 4;
  cdj_huellen_kopf* huellen = oeffne_huellen(inst);  // Ohr (§6.2): nicht lebenswichtig, kein Abbruch bei Fehlschlag
  // Scheibe 18: Selbst-Wächter als eigener Prozess, bevor Fäden existieren (self_guard.h): tötet den Kern, wenn w
  // waechter_ms lang steht und der Kern schuld ist (stall.h), auch bei SIGSTOP; systemd (WatchdogSec) bleibt die zweite Linie
  g_ws = waechter_ms > 0 ? cdj::waechter_seite() : nullptr;
  if (waechter_ms > 0) {
    const pid_t wp = g_ws ? cdj::starte_selbstwaechter(g_ws, waechter_ms, ring, CDJ_RING_BYTES, true) : -1;
    if (wp <= 0) { std::fprintf(stderr, "Selbst-Wächter startet nicht\n"); return 1; }
    std::fprintf(stderr, "Selbst-Wächter %d: SIGKILL when w stands %d ms and the core is at fault, %lld ms when the audio server calls nobody\n",
                 (int)wp, waechter_ms, (long long)(cdj::kServerStallLimitNs / 1000000));
    g_mark = &g_ws->callback;  // before jack_set_process_callback
  }

  char gruppe[64], props[160], name[64];
  cdj_name(gruppe, sizeof gruppe, "cypherdj", inst);
  std::snprintf(props, sizeof props, "{ node.group = \"%s\" node.lock-quantum = true }", gruppe);
  setenv("PIPEWIRE_PROPS", props, 1);  // INTERFACES §8: selbe Gruppe wie die Notbahn, Quantum fest
  cdj_name(name, sizeof name, "cypherdj-kern", inst);

  auto* befehle = new cdj::Befehlsring();      // vor dem Callback angelegt, mlockall unten sperrt sie
  auto* ereignisse = new cdj::Ereignisring();

  cdj::Netz netz(udp_port, pruefmodus, befehle, ereignisse);
  netz.setze_hand_osc(konf.hand_osc);  // Scheibe 35, B-O Weg 1
  const std::string std_pfad_netz = cdj::standard_konfig_pfad(inst);
  netz.setze_controller_ordner(std_pfad_netz.substr(0, std_pfad_netz.rfind('/')) + "/controller");  // Scheibe 35: /k/mapping
  // 1.9 (E5, E17): the kit folder. $CYPHERDJ_KIT_ORDNER when set and non-empty (a test instance with its own copy), else exactly the folder the
  // live studio reads today. The Strudel kits (netz) and the kit tracks of the arrangement (arr_lader below) read the same one.
  const std::string kit_ordner = [] {
    const char* env = std::getenv("CYPHERDJ_KIT_ORDNER");
    if (env && *env) return std::string(env);
    return std::string(std::getenv("HOME") ? std::getenv("HOME") : "") + "/.config/cypherdj/kits";
  }();
  netz.setze_kit_ordner(kit_ordner);  // ADR 024
  netz.setze_bk_ordner(bk_ordner_vorgabe());  // Baukasten S3a
  {  // MVP 2 (ADR 025, §4.9): Loops der Vorgabe-Instanz in ~/.config/cypherdj/loops, einer Prüfinstanz in /dev/shm
    char shm[64];
    cdj_shm_ordner(shm, sizeof shm, inst);
    const std::string loops = inst[0] ? std::string(shm) + "/loops"
                                      : std::string(std::getenv("HOME") ? std::getenv("HOME") : "") + "/.config/cypherdj/loops";
    std::error_code ec;
    std::filesystem::create_directories(loops, ec);
    netz.setze_loop_ordner(loops);
  }
  if (!netz.offen()) { std::fprintf(stderr, "UDP-Port %d nicht zu binden\n", udp_port); return 1; }

  jack_status_t st;
  std::fprintf(stderr, "JACK-Client %s öffnet (mono_ns %lld)\n", name, (long long)mono_ns());  // Scheibe 35: Bezug für Task 7
  g_client = jack_client_open(name, JackNoStartServer, &st);
  if (!g_client) { std::fprintf(stderr, "kein JACK-Server (pw-jack?) status=0x%x\n", (unsigned)st); return 1; }
  if (jack_get_sample_rate(g_client) != 48000) {
    std::fprintf(stderr, "Abtastrate %u statt 48000\n", jack_get_sample_rate(g_client));
    return 1;
  }
  g_kern = new cdj::Kern(start_bpm, ring, befehle, ereignisse);
  g_kern->setze_pruef_cue(pruef_cue);
  g_kern->setze_chain_schutz(true);   // effect chains: under overload one slot is switched off (INTERFACES section 5.5j)
  {   // stage sleep of the Baukasten inserts: a stage with nothing to do costs nothing. CYPHERDJ_INSERT_RUHE=0 turns it off (the render and the tests never turn it on; a freeze, tap or export run suspends it while it runs)
    const char* ruhe = std::getenv("CYPHERDJ_INSERT_RUHE");
    g_kern->setze_arr_insert_ruhe(!(ruhe && std::strcmp(ruhe, "0") == 0));
  }
  {   // task 3.2: an idle instrument track whose graph is eligible sleeps during playback too. CYPHERDJ_SPUR_RUHE=0 turns it off (the render and the tests never turn it on; a freeze, tap or export run suspends it)
    const char* ruhe = std::getenv("CYPHERDJ_SPUR_RUHE");
    g_kern->setze_arr_spur_ruhe(!(ruhe && std::strcmp(ruhe, "0") == 0));
  }
  // Scheibe 35, Plan E7: Mapping beim Start aus <Konfig-Ordner nach Z2>/controller/<controller_geraet>.json. Fehlt oder
  // bricht es, läuft der Kern ohne Controller und meldet den Fehler mit Zeile (die Musik hängt nicht an der Hand).
  const std::string std_pfad = cdj::standard_konfig_pfad(inst);
  const std::string controller_ordner = std_pfad.substr(0, std_pfad.rfind('/')) + "/controller";
  std::unique_ptr<hand::Mapping> mapping;  // bis zur Übergabe an den Kern (Besitz danach dort, /k/mapping gibt es frei)
  char hand_quelle[hand::PORT_TEXT + 16] = "";
  char hand_ziel[hand::PORT_TEXT + 16] = "";  // slice 35 B3: ziel_port of the mapping (LED sink)
  if (!konf.controller_geraet.empty()) {
    const std::string mpfad = controller_ordner + "/" + konf.controller_geraet + ".json";
    auto m = std::make_unique<hand::Mapping>();
    hand::Fehler fe{};
    if (konf.controller_geraet == "lernen") {  // S19: the name is reserved for the learn table (slot 1)
      std::fprintf(stderr, "Mapping: controller_geraet 'lernen' is a reserved name (learn table), kern without controller\n");
    } else if (konf.controller_geraet.find('/') != std::string::npos || konf.controller_geraet[0] == '.') {
      std::fprintf(stderr, "Mapping: controller_geraet '%s' ist kein Gerätename (Kern ohne Controller)\n",
                   konf.controller_geraet.c_str());
    } else if (!hand::lade_datei(mpfad.c_str(), g_kern->stellwerk().tabelle(), m.get(), &fe)) {
      std::fprintf(stderr, "Mapping %s: %s (Kern ohne Controller)\n", mpfad.c_str(), fe.text);  // fe.text trägt Zeile und Art
    } else if (!cdj::hand_port_name(m->quelle_port, inst, hand_quelle, sizeof hand_quelle)) {
      std::fprintf(stderr, "Mapping %s: quelle_port zu lang (Kern ohne Controller)\n", mpfad.c_str());
    } else {
      if (m->ziel_port[0] && !cdj::hand_port_name(m->ziel_port, inst, hand_ziel, sizeof hand_ziel))
        std::fprintf(stderr, "Mapping %s: ziel_port too long (kern without LEDs)\n", mpfad.c_str());
      mapping = std::move(m);
      std::fprintf(stderr, "Mapping %s: Gerät %s, %d Einträge, %d Alias-Einträge erz/<n> übersprungen (ADR 043), Quelle %s\n", mpfad.c_str(),
                   mapping->geraet, mapping->n_eintraege, mapping->n_alias, hand_quelle);
      g_kern->setze_mapping(mapping.release());  // Besitz beim Kern: ein Tausch über /k/mapping gibt es dem Netz-Faden zurück
    }
  }
  // S19 (MIDI learn): one learn table per raw input: <controller folder>/lernen.json translates midi_ein_1 (slot 1), lernen-<k>.json
  // translates midi_ein_<k> (slot k, k 2..8). A missing file means no table, a broken one is logged with the loader's line text and the
  // kern runs without that table: music never depends on the hand.
  for (int k = 1; k <= cdj::MIDI_EIN_PORTS; ++k) {
    const std::string lpfad = controller_ordner + (k == 1 ? std::string("/lernen.json") : "/lernen-" + std::to_string(k) + ".json");
    std::error_code lec;
    if (!std::filesystem::exists(lpfad, lec)) {
      std::fprintf(stderr, "learn mapping %s: no file, no learn table\n", lpfad.c_str());
    } else {
      auto lm = std::make_unique<hand::Mapping>();
      hand::Fehler lfe{};
      if (!hand::lade_datei(lpfad.c_str(), g_kern->stellwerk().tabelle(), lm.get(), &lfe)) {
        std::fprintf(stderr, "learn mapping %s: %s (kern without learn table)\n", lpfad.c_str(), lfe.text);
      } else {
        std::fprintf(stderr, "learn mapping %s: %d entries\n", lpfad.c_str(), lm->n_eintraege);
        g_kern->setze_lern_mapping(lm.release(), k - 1);  // owned by the kern; a swap over /k/mapping hands it back to the net thread
      }
    }
  }
  // Scheibe 31: Lader mit Budget (§2.1 speicher_budget_mib) und Ringen zum Callback, vor mlockall angelegt
  auto* lringe = new cdj::LaderRinge();
  cdj::Lader lader(konf.arbeitsbestand, (int64_t)konf.speicher_budget_mib << 20);
  cdj::LaderOptionen lopt;
  lopt.sperren = !ohne_sperre;
  lopt.pruefsumme = !ohne_sperre;  // sha256 läse jede Seite und nähme dem Fehlerfall seine Seitenfehler
  g_kern->verbinde_lader(lringe);
  // D1 K1 (Spec 2.1): ein Speicher-Konto für Decks und Arrangement; eigener Arrangement-Lade-Faden mit Ringen zum Netz
  auto* konto = new cdj::SpeicherKonto((int64_t)konf.speicher_budget_mib << 20);
  lader.verbinde_konto(konto);
  const std::string arr_ordner = cdj::arr_ordner_von(konf, inst);
  {
    std::error_code ec;
    std::filesystem::create_directories(arr_ordner + "/audio", ec);
    if (ec) std::fprintf(stderr, "Arrangement: Arbeitsordner %s nicht anlegbar: %s\n", arr_ordner.c_str(), ec.message().c_str());
  }
  auto* aringe = new cdj::ArrLaderRinge();
  cdj::ArrLader arr_lader(arr_ordner, konto, (int64_t)konf.arr_budget_mib << 20, !ohne_sperre);
  arr_lader.setze_bk_ordner(bk_ordner_vorgabe());  // S20: graph folder of the kern, for bk project tracks
  arr_lader.setze_bk_leser(g_kern->arr_bk_leser());  // S20: the loader frees a graph instance only when the sink no longer plays it (g_kern is never deleted)
  arr_lader.setze_kit_ordner(kit_ordner);  // 1.9: kit folder of the kern, for kit project tracks
  arr_lader.setze_kit_leser(g_kern->arr_kit_leser());  // 1.9: the loader frees a Kit only when the kit sink no longer plays it
  arr_lader.setze_kit_lader(&cdj::lade_kit);  // 1.9: the cache loads through a function pointer (arr_playback.cpp does not link kit.cpp)
  netz.verbinde_arr(aringe);
  netz.setze_schuss_ordner(konf.arbeitsbestand);  // rollslip task 16: /k/schuss reads <arbeitsbestand>/<id>/fassungen/<v>/schuesse/<nr>.f32
  {  // rollslip task 19: kiste.json lies next to the work stock (the page server writes it); the set base picks each entry's version; read once at start
    std::string bestand = konf.arbeitsbestand;
    while (bestand.size() > 1 && bestand.back() == '/') bestand.pop_back();
    netz.setze_kiste((std::filesystem::path(bestand).parent_path() / "kiste.json").string(), start_bpm);
    netz.kiste_start();
  }
  netz.setze_arr_ordner(arr_ordner);  // Paket K3: Freeze im Arbeitsordner (Spec 6.14), geschrieben vom arr_faden (6.29)
  // 1.13 Slice 2 (ADR 031 Teil 2): das Warp-Werk für COMPLEX und TONES. Pool, Ringe und Bungee-Instanzen entstehen hier, vor jack_activate und mlockall (der Speicher
  // wird mitgesperrt); die Fäden warten auf den Callback, ihre Priorität setzt ein eigener Faden, sobald der JACK-Faden seine kennt. Ohne Bungee im Bau: kein
  // Werk, der Lader lehnt COMPLEX und TONES mit warp_maschine_fehlt ab.
  std::unique_ptr<cdj::WarpWerk> warp_werk = cdj::warp_werk_neu({konf.warp_faeden});
  if (warp_werk) {
    g_kern->setze_arr_warp_werk(warp_werk.get());
    arr_lader.setze_warp_werk(warp_werk.get());
    std::fprintf(stderr, "Warp-Werk: %d Fäden, %d Plätze, Vorlauf %d Frames, Frist %d Samples\n", warp_werk->faeden(), cdj::ARR_WARP_PLAETZE, cdj::ARR_WARP_VORLAUF, cdj::ARR_WARP_FRIST);
  } else {
    std::fprintf(stderr, "Warp-Werk: nicht angelegt (Kern ohne Bungee oder keine Fäden): COMPLEX und TONES werden mit warp_maschine_fehlt abgelehnt\n");
  }
  // Baukasten S3b: das Graph-Werk. Plätze und Fäden entstehen hier, vor jack_activate und mlockall; die Priorität setzt
  // gr_prio, sobald der JACK-Faden seine kennt (ohne Echtzeit-Recht rechnet das Werk synchron im Callback, D10).
  // graph_faeden "auto": by the physical cores of the CPUs this process may use (the unit's CPUAffinity, djk-start KERN_CPUS)
  std::vector<int> graph_cpus;
  {
    cpu_set_t cs;
    CPU_ZERO(&cs);
    if (sched_getaffinity(0, sizeof cs, &cs) == 0)
      for (int c = 0; c < CPU_SETSIZE; ++c)
        if (CPU_ISSET(c, &cs)) graph_cpus.push_back(c);
  }
  const cdj::GraphFaedenWahl graph_wahl =
      cdj::waehle_graph_faeden(konf.graph_faeden, cdj::lies_cpu_topologie(), graph_cpus.empty() ? nullptr : &graph_cpus);
  std::unique_ptr<cdj::GraphWerk> graph_werk = cdj::graph_werk_neu({graph_wahl.faeden});
  g_kern->setze_graph_werk(graph_werk.get());
  std::fprintf(stderr, "Graph-Werk: %d Fäden, %d Plätze, ein Block Vorlauf (threads %d from %s)\n", graph_werk->faeden(), cdj::GW_PLAETZE,
               graph_wahl.faeden, graph_wahl.herkunft.c_str());
  // mehrkern Task 4/5: the Halls of the arrangement's return strips on a HallPool (reverb_pool.h). Threads are created here, before jack_activate and mlockall; the
  // priority is set by hall_prio once the JACK thread knows its own. kern.toml hall_faeden (0 = no pool) and hall_cpus (empty: distinct physical cores, the first
  // core stays free, see waehle_hall_cpus). The deadline is 25 % of the real sub-block of mischen(): min(JACK buffer, MIX_BLOCK) samples at 48 kHz. The pool is
  // destroyed after jack_deactivate (the callback no longer runs), see the end of main.
  const int hall_block_samples = std::min<int>(static_cast<int>(jack_get_buffer_size(g_client)), cdj::MIX_BLOCK);
  const int hall_bloecke_us = static_cast<int>(std::lround(hall_block_samples * 1e6 / 48000.0));   // the rate is 48000 (checked after jack_client_open)
  cdj::HallPoolEinstellung hall_e;
  hall_e.faeden = konf.hall_faeden;
  hall_e.bloecke_us = hall_bloecke_us;
  std::string hall_cpu_text;   // for the start line
  const char* const HALL_FAEDEN_NULL = "hall_faeden = 0";
  std::string hall_aus_grund = HALL_FAEDEN_NULL;   // why there is no pool, for the start line
  std::vector<int> hall_reserviert;                 // CPUs of the core kept for the JACK thread (automatic choice only)
  std::string hall_pin_text;                        // the same as text for the report after jack_activate
  if (hall_e.faeden > 0) {
    // The CPUs this process may use (the unit's CPUAffinity, djk-start KERN_CPUS): the automatic choice stays inside, a pin must not leave it.
    std::vector<int> erlaubt;
    {
      cpu_set_t cs;
      CPU_ZERO(&cs);
      if (sched_getaffinity(0, sizeof cs, &cs) == 0)
        for (int c = 0; c < CPU_SETSIZE; ++c)
          if (CPU_ISSET(c, &cs)) erlaubt.push_back(c);
    }
    const std::vector<int>* maske = erlaubt.empty() ? nullptr : &erlaubt;
    const std::vector<cdj::CpuKern> topo = cdj::lies_cpu_topologie();
    // validated while loading kern.toml; trimmed empty (only blanks) is automatic, like "" (hall_cpus_liste)
    std::vector<int> cpus = cdj::hall_cpus_liste(konf.hall_cpus);
    if (!cpus.empty()) {
      if (static_cast<int>(cpus.size()) < hall_e.faeden) {
        std::fprintf(stderr, "Hall pool: hall_cpus names %zu CPUs for hall_faeden = %d, starting %zu workers\n", cpus.size(), hall_e.faeden, cpus.size());
        hall_e.faeden = static_cast<int>(cpus.size());
      }
      cpus.resize(static_cast<size_t>(hall_e.faeden));   // only the CPUs that are used: in the start line and in the warnings
      for (const std::string& z : cdj::hall_cpus_warnungen(cpus, topo, maske)) std::fprintf(stderr, "Hall pool: warning, %s\n", z.c_str());
      hall_cpu_text = "CPUs ";
      for (size_t c = 0; c < cpus.size(); ++c) hall_cpu_text += (c ? "," : "") + std::to_string(cpus[c]);
      hall_cpu_text += " (hall_cpus)";
      hall_aus_grund = "hall_cpus without a CPU";
    } else {
      const cdj::HallCpuWahl w = cdj::waehle_hall_cpus(topo, hall_e.faeden, maske);
      cpus = w.cpus;
      if (w.unbekannt) hall_cpu_text = "without a fixed CPU";
      else {
        hall_cpu_text = "CPUs ";
        for (size_t c = 0; c < cpus.size(); ++c) hall_cpu_text += (c ? "," : "") + std::to_string(cpus[c]);
        hall_cpu_text += " (own physical cores inside the allowed CPUs, the first core stays free)";
        hall_e.faeden = static_cast<int>(cpus.size());
        hall_aus_grund = "no free physical cores";
        hall_reserviert = w.reserviert;   // the JACK thread goes there, once the pool really has workers (below)
      }
      if (!w.meldung.empty()) std::fprintf(stderr, "Hall pool: %s\n", w.meldung.c_str());
    }
    for (size_t c = 0; c < cpus.size() && c < static_cast<size_t>(cdj::HallPool::MAX_W); ++c) hall_e.cpus[c] = cpus[c];
  }
  std::unique_ptr<cdj::HallPool> hall_pool = std::make_unique<cdj::HallPool>(hall_e);
  g_kern->setze_hall_pool(hall_pool->faeden() > 0 ? hall_pool.get() : nullptr);
  if (hall_pool->faeden() > 0) {
    // Block and deadline are not printed here: jack_get_buffer_size() before jack_activate may differ from the real period (PipeWire reports 1024 here, then the
    // buffer-size callback delivers the quantum). The callback below prints the effective values.
    std::fprintf(stderr, "Hall pool: %d workers (return Halls: return 1 in the callback, returns 2 to %d on the workers), %s, block and deadline follow the JACK buffer size (reported by the buffer-size callback)\n",
                 hall_pool->faeden(), hall_pool->faeden() + 1, hall_cpu_text.c_str());
    if (!hall_reserviert.empty()) {   // pin the JACK thread to the reserved core (thread-init callback, registered before jack_activate, only with workers)
      CPU_ZERO(&g_jack_cpus);
      for (int c : hall_reserviert) { CPU_SET(c, &g_jack_cpus); hall_pin_text += (hall_pin_text.empty() ? "" : ",") + std::to_string(c); }
      jack_set_thread_init_callback(g_client, jack_faden_init, nullptr);
    }
    // the JACK buffer size can change while we run (not with node.lock-quantum, but a plain JACK server): the deadline follows. Registered before jack_activate; runs outside the callback.
    // jack.h (jack_set_buffer_size_callback): "All notification events are received in a separated non RT thread, the code in the supplied function does not need to be
    // suitable for real-time execution." So fprintf is allowed here.
    jack_set_buffer_size_callback(g_client, [](jack_nframes_t n, void* arg) -> int {
      cdj::HallPool* pool = static_cast<cdj::HallPool*>(arg);
      const int block = static_cast<int>(std::min<jack_nframes_t>(n, cdj::MIX_BLOCK));
      const int us = static_cast<int>(std::lround(block * 1e6 / 48000.0));
      pool->setze_bloecke_us(us);
      std::fprintf(stderr, "Hall pool: block %d samples = %d us, deadline %lld us (25%% of the block)\n", block, us, static_cast<long long>(pool->frist_us()));
      return 0;
    }, hall_pool.get());
  } else {
    // the cause, not a guess: asked for 0, no free core in the allowed CPUs, or the threads could not be created
    const char* grund = konf.hall_faeden == 0 ? HALL_FAEDEN_NULL : (hall_e.faeden == 0 ? hall_aus_grund.c_str() : "workers not created");
    std::fprintf(stderr, "Hall pool off (%s)\n", grund);
  }
  {   // effect chains of several strips on the workers. CYPHERDJ_CHAIN_POOL=0 keeps them in the callback, and so does spur_pool = aus
    const char* chains = std::getenv("CYPHERDJ_CHAIN_POOL");
    const bool on = !(chains && std::strcmp(chains, "0") == 0) && konf.spur_pool != "aus" && hall_pool->faeden() > 0;
    g_kern->setze_chain_pool(on);
    std::fprintf(stderr, "Effect chains: %s\n", on ? "several strips at a time on the Hall pool" : "one after the other in the callback");
  }
  {   // mehrkern slice 3.2 task 7: kern.toml spur_pool (aus | an | auto) goes to the arrangement; without a pool there is nothing to fork onto: aus, said at start (no silent no-op)
    const int spur_modus = konf.spur_pool == "aus" ? 0 : (konf.spur_pool == "auto" ? 2 : 1);
    if (hall_pool->faeden() > 0) {
      g_kern->setze_spur_pool(spur_modus);
      if (spur_modus == 0)
        std::fprintf(stderr, "Track phases off by config: spur_pool = aus (the callback computes every track itself)\n");
      else
        std::fprintf(stderr, "Track phases: spur_pool = %s, retried after a switch-off with a doubling back-off (the track sources compute on the Hall pool once every worker runs SCHED_FIFO)\n",
                     konf.spur_pool.c_str());
    } else {
      g_kern->setze_spur_pool(0);
      if (spur_modus == 0)
        std::fprintf(stderr, "Track phases off by config: spur_pool = aus (there is no Hall pool either: %s)\n", konf.hall_faeden == 0 ? "hall_faeden = 0" : "no workers");
      else
        std::fprintf(stderr, "Track phases off: spur_pool = %s asked for, but there is no Hall pool (%s)\n", konf.spur_pool.c_str(), konf.hall_faeden == 0 ? "hall_faeden = 0" : "no workers");
    }
  }
  static cdj::AufnahmeFaden rec_faden(arr_ordner);   // 1.8: Aufnahme-Faden, Take-Dateien im Arbeitsordner (statisch: überlebt den Netz-Faden; sein Destruktor fasst keine RecSpur an)
  rec_faden.starte();
  netz.verbinde_rec(&rec_faden);
  static cdj::SpektrumSender spektrum_sender(g_kern->mixer());   // 1.15 A7b: analysis side of the spectrum path, ticked by the 2 ms loop of the net thread (static: outlives the net thread)
  netz.verbinde_spektrum(&spektrum_sender);
  g_kern->verbinde_huellen(huellen);  // Ohr (§6.2), vor mlockall
  g_kern->connect_scope(open_scope_ring(inst));   // live tap (§6.6), before mlockall; without it /k/scope/tap is refused
  g_kern->setze_deck_konfig((float)konf.ziel_lufs, (float)konf.hoerbar_db);
  g_kern->setze_pruefmodus(pruefmodus);  // Scheibe 25, B7: vor dem Lesen des Neustart-Zustands
  g_kern->setze_filter_guete(konf.filter_guete);  // Scheibe 25: kern.toml filter_guete (A27 Weg a)
  g_kern->setze_limiter_dbtp(konf.limiter_dbtp);
  {   // voice channel (voice.h): before jack_activate
    cdj::StimmEinstellung st;
    st.eingang = konf.stimme_eingang;
    st.duck_db = static_cast<float>(konf.stimme_duck_db);
    st.pegel_db = static_cast<float>(konf.stimme_pegel_db);
    g_kern->stimme_einstellen(st);
    if (st.eingang > 0)
      std::fprintf(stderr, "Voice channel: ein_%d into the master in front of the limiter, music ducked by %.1f dB, voice %+.1f dB\n",
                   st.eingang, st.duck_db, st.pegel_db);
  }  // Scheibe 25: Master-Limiter aus 14, Decke aus kern.toml
  g_kern->setze_kanal_limiter(konf.kanal_limiter_vorhalt_ms, konf.kanal_limiter_echtspitze);  // 1.15 A5b (D8): before the audio starts; 0 (default) builds nothing, L = 0
  netz.setze_kanal_limiter(g_kern->mixer().kanal_limiter_gebaut(), g_kern->mixer().kanal_latenz());  // 1.15 A5c: the real state for /e/kanal_limiter, before the net thread starts (it runs at the end of main)
  g_kern->hoerschein_pflicht(konf.hoerschein_pflicht);  // Ohr T14: kern.toml hoerschein_pflicht (Vorgabe true, §17 I3a)
  std::fprintf(stderr, "Master-Limiter: Decke %.2f dBTP, Vorhalt %d Samples (Cue gleich verzögert)\n", konf.limiter_dbtp,
               g_kern->mixer().limiter_vorhalt());
  std::fprintf(stderr, "Channel limiter (bus/1..4): %s, latency account L = %d samples\n", g_kern->mixer().kanal_limiter_gebaut() ? "built" : "not built", g_kern->mixer().kanal_latenz());
  std::fprintf(stderr, "Filter-Güte %.3f in %d Kanalzügen\n", g_kern->mixer().kanalzug(0).filter_guete(),
               cdj::MIX_KANAELE);
  g_messer = new cdj::Zyklusmesser(ereignisse);
  if (last_alle > 0) g_messer->setze_pruef_last(last_alle, last_perioden);
  registriere_ports(arr_lader);
  g_ring = ring;
  // Scheibe 18: Neustart-Zustand lesen und übernehmen (INTERFACES §6.3), gespeicherte Abonnenten ans Netz
  // Keylock Task 2.5b (Vertrag 17, Prüfung F2): Vorgabe 1 im Betrieb, hier nur angekündigt (kostet nichts); Dehner und
  // Fäden baut keylock_bauen nach READY in einem eigenen Faden, die Decks spielen bis dahin Varispeed
  const bool keylock = g_kern->keylock_nach_konfig(konf.keylock);  // Task 3: kern.toml keylock (§2.1)
  if (konf.keylock_maschine != "r3")  // Bungee S2: kern.toml keylock_maschine; r3 ist der Rückfall und die Vorgabe
    g_kern->setze_keylock_maschine(cdj::DehnerMaschine::Bungee, konf.keylock_maschine == "bungee_fein");
  std::fprintf(stderr, "Keylock-Maschine: %s\n", konf.keylock_maschine.c_str());
  g_betrieb = new cdj::Betrieb();
  const cdj::Wiederaufnahme wa = g_betrieb->starte(cdj::ZustandDatei::pfad_fuer(inst), *g_kern, ohne_zustand);
  std::fprintf(stderr, "Zustand %s: %s, %s, Generation %d, Stand %llu, %d Segmente, %d Befehle, %d Abonnenten\n",
               cdj::ZustandDatei::pfad_fuer(inst).c_str(), wa.meldung.c_str(),
               wa.fortgesetzt ? "fortgesetzt" : "neue Zeitachse", wa.generation, (unsigned long long)wa.stand,
               wa.n_segmente, wa.n_befehle, wa.n_abonnenten);
  // Scheibe 31: Decks aus dem Zustand wieder einblenden (ohne sha256), bevor der erste Zyklus läuft
  if (const int nd = g_kern->decks_nachladen(lader); nd > 0)
    std::fprintf(stderr, "Neustart: %d Deck(s) wieder eingeblendet, %lld MiB gesperrt\n", nd,
                 (long long)(lader.gesperrt() >> 20));
  g_betrieb->netz_anschliessen(netz, mono_ns());
  cdj::alle_aus_ereignisse(g_allaus_tab, cdj::ALLE_AUS_N);  // Tabelle einmal, der Callback liest nur
  jack_set_process_callback(g_client, process, nullptr);
  // Fixup M1: kommt eine Senke oder ein Wirt wieder, baut PipeWire den Graphen um, bevor der 500-ms-Verbinder seine Karenz
  // setzt (w stand dabei 10-20 ms). Jede Port-An-/Abmeldung und jede Verbindungsänderung verlängert die Karenz.
  // Gemessen/gelesen (pipewire-jack 1.6.8): jack_set_graph_order_callback feuert dort nie, do_graph läuft nur bei
  // NOTIFY_TYPE_CONNECT, und das wird nur eingereiht, wenn ein connect_callback gesetzt ist; darum der Port-Connect-Callback.
  // Alle Callbacks kommen aus dem JACK-Benachrichtigungsfaden (jack.h: "separated non RT thread"); nur Atomics, kein I/O.
  jack_set_port_registration_callback(g_client, [](jack_port_id_t, int, void*) { graph_ereignis(); }, nullptr);
  jack_set_port_connect_callback(g_client, [](jack_port_id_t, jack_port_id_t, int, void*) { graph_ereignis(); }, nullptr);
  jack_on_shutdown(g_client, server_gone, nullptr);  // the server closed the connection: a fresh start at once (process.cpp)
  std::signal(SIGINT, on_signal);
  std::signal(SIGTERM, on_signal);
  {  // S7 (Review S7 M5): Fähigkeiten-Datei {pid, nur_cue}, atomar (Temp + rename), vor jack_activate. Der Seiten-Server
     // prüft PID und /proc/<pid>/comm, ehe er den Vorhörer auf rueck_erz_8 schaltet; ein Kern ohne S7 schreibt sie nicht.
    char ordner[128], tmp[176];
    char* pfad = g_faehig_pfad;
    cdj_shm_ordner(ordner, sizeof ordner, inst);
    std::snprintf(pfad, sizeof g_faehig_pfad, "%s/kern-faehigkeiten.json", ordner);
    std::snprintf(tmp, sizeof tmp, "%s.tmp", pfad);
    if (FILE* f = std::fopen(tmp, "w")) {
      // container core K3: the previewer is a service of the core (rueck_erz_8 into the PFL sum), not a strip.
      // huellen_slots: the envelope ring slot of each Baukasten stream (core_signalbox.cpp huellen_block); erz/10 has none. A kern without this key carries
      // stream 6 in slot 8 and stream 7 in slot 9 and nothing for 5, 9, 10: the page server falls back to that table.
      char slots[96];
      size_t sn = 0;
#define CDJ_X_SLOT(strom, slot) sn += static_cast<size_t>(std::snprintf(slots + sn, sizeof slots - sn, "%s\"erz/%d\": %d", sn > 0 ? ", " : "", (strom), (slot)));
      CDJ_HUELLEN_STROM_SLOTS(CDJ_X_SLOT)
#undef CDJ_X_SLOT
      std::fprintf(f, "{\"pid\": %d, \"nur_cue\": \"vorhoer\", \"huellen_slots\": {%s}}\n", (int)getpid(), slots);
      const bool ok = std::fclose(f) == 0;
      if (!ok || std::rename(tmp, pfad) != 0) std::perror(pfad);
    } else {
      std::perror(tmp);
    }
  }
  // vor jack_activate: lief die Sperre danach (rund 17 ms), wartete Zyklus 0 mit seinen ersten Seitenfehlern auf sie
  // (Spitzen bis 17 ms, nur in Zyklus 0; ~/messungen/2026-10-29-mlock/)
  if (mlockall(MCL_CURRENT) != 0) std::perror("mlockall");  // nicht MCL_FUTURE (10 NP K7)
  if (jack_activate(g_client) != 0) {
    std::fprintf(stderr, "jack_activate fehlgeschlagen\n");
    g_kern->keylock_faeden_stoppen();  // Prüfung F4 (seit 2.5b laufen hier noch keine; bleibt als Schutz)
    return 1;
  }
  // Die Kante der Notbahn (vor -> notbahn_vor) vor den Ausgängen selbst verbinden: zog sie erst die Notbahn nach, ordnete
  // PipeWire den Graphen um, während der Kern schon spielte, und der Kern verlor einen Zyklus (Raster 1 Block versetzt,
  // 29.10.). Läuft keine Notbahn, scheitert es still; sie verbindet dann selbst.
  {
    char nb[64], vor[96];
    cdj_name(nb, sizeof nb, "cypherdj-notbahn", inst);
    std::snprintf(vor, sizeof vor, "%s:vor", nb);
    jack_connect(g_client, vor, jack_port_name(g_notbahn_vor));
  }
  // Review Slice 4 Q1: ein gescheitertes Verbinden beim Start ist nicht mehr tödlich. Vorher endete der Kern mit 1, die
  // Unit startete sofort neu, und die Bremse (F20) zählte das als Absturz ohne Fortschritt: fehlte das Ziel nur kurz, war
  // nach drei Runden der Zustand weg. Der 500-ms-Verbinder (Slice 1) holt die Kante nach; djk-start prüft die Ausgänge am
  // Ziel nach dem Start weiterhin.
  for (int k = 0; k < n_ziele; ++k) {
    if (jack_connect(g_client, jack_port_name(g_aus[k]), ziel[k]) != 0)
      std::fprintf(stderr, "Verbinden %s -> %s beim Start gescheitert, der Verbinder versucht es alle 500 ms\n",
                   jack_port_name(g_aus[k]), ziel[k]);
  }
  // 2026-09-27: Selbst-Wächter erst nach dem Verbinden plus 500 ms Karenz scharf (PipeWire baut den Graphen danach
  // asynchron um; am Digital-Out stand w dabei 100,5 ms und der Wächter tötete den frischen Kern)
  if (g_ws) {
    timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    __atomic_store_n(&g_ws->scharf_ab, (int64_t)t.tv_sec * 1000000000LL + t.tv_nsec + 500000000LL, __ATOMIC_RELEASE);
  }
  // Scheibe 18: erst nach dem ersten Zyklus READY=1 und der Netz-Faden, damit /e/neustart die erste Nachricht der
  // neuen Generation ist (§4.1); /k/hallo, die bis dahin kommen, warten im Socket.
  while (!g_stop.load() && !g_betrieb->warte_erster_zyklus(100)) {}
  netz.ereignisse_senden();
  cdj::sd_melde("READY=1");
  if (g_betrieb->fortgesetzt()) {
    const cdj::Fortsetzung& f = g_betrieb->fortsetzung();
    std::fprintf(stderr, "fortgesetzt auf dem Anker: Sample %lld, Quelle %s, %lld Frames laut Treiber, %lld laut Uhr\n",
                 (long long)f.sample, f.quelle == cdj::AnkerQuelle::frames ? "Treiber" : "Uhr",
                 (long long)f.d_frames, (long long)f.d_mono);
  }
  std::fprintf(stderr, "%s läuft: UDP %d, Prüfmodus %s, Start %.3f BPM, Quantum %u, Konfiguration %s, mono_ns %lld\n",
               jack_get_client_name(g_client), netz.port(), pruefmodus ? "an" : "aus", start_bpm,
               jack_get_buffer_size(g_client), pfad.c_str(), (long long)mono_ns());  // Scheibe 35: Bezug für Task 7

  std::fprintf(stderr, "Decks: Arbeitsbestand %s, Budget %d MiB%s, Callback-Faden %d\n", konf.arbeitsbestand.c_str(),
               konf.speicher_budget_mib, ohne_sperre ? ", Lader OHNE Sperre (Prüfschalter)" : "", g_cb_tid.load());
  std::thread faden([&] { netz.laufen(g_stop); });
  std::thread lader_faden([&] { lader.laufen(*lringe, g_stop, lopt); });  // Scheibe 31
  std::thread arr_faden([&] { arr_lader.laufen(*aringe, g_stop); });   // D1 K1: Arrangement-Lade-Faden
  // Keylock Task 2.5b: Dehner und Fäden nach dem ersten Zyklus in einem eigenen Faden (Prüfung F2: nicht im Startpfad);
  // Priorität (Vertrag 12) = JACK-Priorität − 5 aus dem JACK-Faden; Task 2.5c: danach nur den Dehner-Speicher sperren
  // (keylock_bauen sperren = true, kein zweites mlockall); erst nach Netz- und Lade-Faden, damit ihre Stapel schon vorher
  // da sind und nicht als neu gelten.
  std::thread wk_prio;   // 1.13 Slice 2: Priorität der Fäden des Warp-Werks (JACK − 6), sobald der JACK-Faden seine Priorität kennt
  if (warp_werk)
    wk_prio = std::thread([&warp_werk] {
      for (int i = 0; i < 100 && g_cb_prio.load(std::memory_order_acquire) < 0; ++i) usleep(50'000);
      const int jp = g_cb_prio.load(std::memory_order_acquire);
      if (jp > 0) warp_werk->prioritaet(jp);
      else std::fprintf(stderr, "Warp-Werk: JACK-Faden ohne Echtzeit-Priorität (%d), die Fäden bleiben SCHED_OTHER\n", jp);
    });
  std::thread gr_prio;   // Baukasten S3b: Priorität der Fäden des Graph-Werks (JACK − 7)
  if (graph_werk->faeden() > 0)
    gr_prio = std::thread([&graph_werk] {
      for (int i = 0; i < 100 && g_cb_prio.load(std::memory_order_acquire) < 0; ++i) usleep(50'000);
      graph_werk->prioritaet(g_cb_prio.load(std::memory_order_acquire));   // jp <= 0: Meldung, synchron
    });
  std::thread hall_prio;   // mehrkern Task 4: priority of the Hall pool threads (JACK - 1, HallPool::prioritaet), as soon as the JACK thread knows its own
  if (hall_pool->faeden() > 0)
    hall_prio = std::thread([&hall_pool, hall_pin_text] {
      for (int i = 0; i < 100 && g_cb_prio.load(std::memory_order_acquire) < 0; ++i) usleep(50'000);
      hall_pool->prioritaet(g_cb_prio.load(std::memory_order_acquire));   // jp <= 1: message on stderr, the workers stay SCHED_OTHER
      if (!hall_pin_text.empty()) {   // the effect, not the registration: the thread-init callback has run before the first process() call
        const int r = g_jack_pin.load(std::memory_order_acquire);
        if (r == 0) std::fprintf(stderr, "Hall pool: JACK thread pinned to CPUs %s\n", hall_pin_text.c_str());
        else if (r < 0) std::fprintf(stderr, "Hall pool: JACK thread not pinned (callback not called)\n");
        else std::fprintf(stderr, "Hall pool: JACK thread not pinned (error %d)\n", r);
      }
    });
  std::thread kl_bau;
  if (keylock)
    kl_bau = std::thread([] {
      const int64_t t0 = mono_ns();
      const int jp = g_cb_prio.load(std::memory_order_acquire);
      if (jp <= 0) std::fprintf(stderr, "Keylock: JACK-Faden ohne Echtzeit-Priorität (%d), Keylock-Fäden bleiben SCHED_OTHER\n", jp);
      if (g_kern->keylock_bauen(jp, true)) {
        std::fprintf(stderr, "Keylock bereit nach %.1f ms (6 Dehner: 4 Decks, 2 Boxen; %s), die Quellen hängen ab dem nächsten Zyklus\n",
                     (double)(mono_ns() - t0) / 1e6, g_kern->keylock_faeden_laufen() ? "Fäden laufen" : "synchron im Callback, keine Fäden");
      }
    });
  // Scheibe 35, Plan E8: Verbinder im Hauptfaden, beim Start und alle 500 ms, wenn quelle_port da, aber nicht mit
  // hand_in verbunden ist. Jede neue Verbindung: erster Wert nur Stellung (§7.3 Punkt 2). Verbunden wird nur MIDI
  // (kein Ton, kein Riegel nötig, §8).
  uint64_t neuverbindungen = 0;
  // Paket 2 Slice 1 (B1): vor JEDEM eigenen jack_connect eine neue Karenz für den Selbst-Wächter (ein Graph-Umbau
  // hielt w gemessen 100,5 ms an); der Wächter prüft scharf_ab vor jedem Kill.
  // Fixup m1: scheitert der Connect, wird die Karenz zurückgenommen (sonst verlängerte jeder Fehlversuch sie alle 500 ms).
  auto karenz = [&]() {
    return g_ws ? cdj::karenz_beginnen(&g_ws->scharf_ab, mono_ns() + 500000000LL) : cdj::KarenzMarke{0, 0};
  };
  auto karenz_zurueck = [&](cdj::KarenzMarke m) {
    if (g_ws) cdj::karenz_zuruecknehmen(&g_ws->scharf_ab, m);
  };
  cdj::ZielUebergaenge ziel_uebergaenge;  // Fixup m2
  // The server's name of the port a mapping names, empty while it has none. PipeWire 1.0 calls a bridged ALSA port otherwise than 1.6
  // does (midi_port_name.h): when the name itself is not there, the bridge ports are searched.
  auto midi_port = [](const char* want, unsigned long direction) -> std::string {
    if (jack_port_by_name(g_client, want)) return want;
    std::string found;
    if (const char** ports = jack_get_ports(g_client, "^Midi-Bridge:", nullptr, direction)) {
      for (int i = 0; ports[i] && found.empty(); ++i)
        if (cdj::midi_port_is(want, ports[i])) found = ports[i];
      jack_free(ports);
    }
    return found;
  };
  // Paket 2 Slice 1 (F05): Ausgänge g_aus[k] -> ziel[k] stehen im Betrieb nicht nur beim Start. Ziel-Liste ist die vom
  // Riegel beim Start geprüfte (riegel_erlaubt); es kommen keine neuen Ziele dazu.
  std::vector<cdj::Kante> soll_aus;
  for (int k = 0; k < n_ziele; ++k) soll_aus.push_back({jack_port_name(g_aus[k]), ziel[k]});
  std::vector<cdj::Kante> soll_alle = soll_aus;  // Slice 2: dazu die gefilterten Wirt-Kanten aus der Kanten-Datei
  std::vector<cdj::Kante> soll_datei, soll_ein;  // I08: Quelle 1 = Kanten-Datei, Quelle 2 = eingaenge-kanten; soll_alle = soll_aus + beide
  auto soll_neu = [&]() {
    soll_alle = soll_aus;
    soll_alle.insert(soll_alle.end(), soll_datei.begin(), soll_datei.end());
    soll_alle.insert(soll_alle.end(), soll_ein.begin(), soll_ein.end());
  };
  char kdir[128];
  cdj_shm_ordner(kdir, sizeof kdir, inst);
  const std::string kanten_pfad = std::string(kdir) + "/kanten";
  const std::string kern_praefix = std::string(jack_get_client_name(g_client)) + ":";
  struct stat kst_alt {};
  bool kanten_da = false;
  bool lesefehler_gemeldet = false;
  auto lade_kanten_datei = [&]() {  // bei Änderung (mtime, Größe) neu lesen; B9: nur Kern-MIDI-Ausgänge und Rückwege
    struct stat st {};
    if (stat(kanten_pfad.c_str(), &st) != 0) {
      if (kanten_da) { kanten_da = false; soll_datei.clear(); soll_neu(); }
      return;
    }
    if (kanten_da && st.st_mtim.tv_sec == kst_alt.st_mtim.tv_sec && st.st_mtim.tv_nsec == kst_alt.st_mtim.tv_nsec &&
        st.st_size == kst_alt.st_size)
      return;
    FILE* f = std::fopen(kanten_pfad.c_str(), "r");
    if (!f) {  // MINOR-4: Stand erst nach erfolgreichem Öffnen merken, nächster Takt versucht es neu
      if (!lesefehler_gemeldet)
        std::fprintf(stderr, "Kanten-Datei %s nicht lesbar: %s (neuer Versuch alle 500 ms, mono_ns %lld)\n",
                     kanten_pfad.c_str(), std::strerror(errno), (long long)mono_ns());
      lesefehler_gemeldet = true;
      return;
    }
    lesefehler_gemeldet = false;
    kst_alt = st;
    kanten_da = true;
    std::string text;
    char b[4096];
    size_t n;
    bool zu_gross = false;
    while ((n = std::fread(b, 1, sizeof b, f)) > 0) {  // MINOR-5: höchstens 64 KiB
      if (text.size() + n > cdj::KANTEN_DATEI_MAX) { text.append(b, cdj::KANTEN_DATEI_MAX - text.size()); zu_gross = true; break; }
      text.append(b, n);
    }
    std::fclose(f);
    const std::vector<cdj::Kante> alle = cdj::lies_kanten(text);
    size_t doppelt_oder_ueber = 0, reserviert = 0, ueber = 0;
    const std::vector<cdj::Kante> ok = cdj::entdoppeln_begrenzen(cdj::filtere_kanten(alle, kern_praefix, &reserviert),
                                                                 cdj::KANTEN_MAX, &doppelt_oder_ueber, &ueber);
    if (ueber)  // fix B2: an edge over the limit is never healed; say so on its own line, not only inside the sum below
      std::fprintf(stderr, "Edge file %s: %zu edges over the limit of %zu dropped, they are not connected or healed (mono_ns %lld)\n", kanten_pfad.c_str(), ueber,
                   cdj::KANTEN_MAX, (long long)mono_ns());
    if (reserviert)  // D1 K1 (Spec 2.3): Grund reserviert, erz/4 gehört der Produktion
      std::fprintf(stderr, "Kanten-Datei %s: %zu Kanten auf rueck_erz_4 abgelehnt (reserviert)\n", kanten_pfad.c_str(), reserviert);
    soll_datei = ok;
    soll_neu();
    std::fprintf(stderr, "Kanten-Datei %s: %zu Kanten gelesen, %zu angenommen, %zu verworfen (davon %zu Duplikate oder über %zu)%s (mono_ns %lld)\n",
                 kanten_pfad.c_str(), alle.size(), ok.size(), alle.size() - ok.size(), doppelt_oder_ueber,
                 cdj::KANTEN_MAX, zu_gross ? ", Datei über 64 KiB abgeschnitten" : "", (long long)mono_ns());
  };
  // Review-Nachzug (MAJOR 2): ändert sich die Zuordnung oder fällt die Datei weg, werden die Eingangs-Kanten getrennt, die vorher aus dieser Datei
  // kamen und im Soll nicht mehr stehen (sonst liefen alte und neue Quelle summiert in ein_k). Fremde Kanten bleiben unberührt.
  auto ein_setzen = [&](std::vector<cdj::Kante> neu) {
    const std::vector<cdj::Kante> alt = std::move(soll_ein);
    soll_ein = std::move(neu);
    soll_neu();
    for (const cdj::Kante& k : cdj::wegfallende_kanten(alt, soll_alle)) {
      jack_port_t* pa = jack_port_by_name(g_client, k.quelle.c_str());
      if (!pa || !jack_port_connected_to(pa, k.ziel.c_str())) continue;
      const cdj::KarenzMarke km = karenz();
      if (jack_disconnect(g_client, k.quelle.c_str(), k.ziel.c_str()) != 0) { karenz_zurueck(km); continue; }
      std::fprintf(stderr, "Eingangs-Kante getrennt: %s -> %s (mono_ns %lld)\n", k.quelle.c_str(), k.ziel.c_str(), (long long)mono_ns());
    }
  };
  const std::string ein_pfad = std::string(kdir) + "/eingaenge-kanten";  // I08: vom Seiten-Server atomar geschrieben (Temp + rename)
  struct stat ein_st_alt {};
  bool ein_da = false;
  auto lade_ein_kanten = [&]() {
    struct stat st {};
    if (stat(ein_pfad.c_str(), &st) != 0) {
      if (ein_da) { ein_da = false; ein_setzen({}); }
      return;
    }
    if (ein_da && st.st_mtim.tv_sec == ein_st_alt.st_mtim.tv_sec && st.st_mtim.tv_nsec == ein_st_alt.st_mtim.tv_nsec &&
        st.st_size == ein_st_alt.st_size)
      return;
    FILE* f = std::fopen(ein_pfad.c_str(), "r");
    if (!f) return;  // nächster Takt versucht es neu
    ein_st_alt = st;
    ein_da = true;
    std::string text;
    char b[4096];
    size_t n;
    while ((n = std::fread(b, 1, sizeof b, f)) > 0) {
      if (text.size() + n > cdj::KANTEN_DATEI_MAX) { text.append(b, cdj::KANTEN_DATEI_MAX - text.size()); break; }
      text.append(b, n);
    }
    std::fclose(f);
    const std::vector<cdj::Kante> alle = cdj::lies_eingangs_kanten(text, kern_praefix);
    size_t doppelt = 0;
    size_t ein_ueber = 0;
    ein_setzen(cdj::entdoppeln_begrenzen(alle, cdj::KANTEN_MAX, &doppelt, &ein_ueber));
    if (ein_ueber)
      std::fprintf(stderr, "Input edges %s: %zu edges over the limit of %zu dropped (mono_ns %lld)\n", ein_pfad.c_str(), ein_ueber, cdj::KANTEN_MAX, (long long)mono_ns());
    std::fprintf(stderr, "Eingangs-Kanten %s: %zu angenommen (mono_ns %lld)\n", ein_pfad.c_str(), soll_ein.size(), (long long)mono_ns());
  };
  cdj::KantenIst ist_jack{[](void*, const char* p) { return jack_port_by_name(g_client, p) != nullptr; },
                          [](void*, const char* a, const char* b) {
                            // von der eigenen Seite fragen: bei Wirt-Kanten ist a oder b ein fremder Port
                            jack_port_t* pa = jack_port_by_name(g_client, a);
                            if (pa && jack_port_is_mine(g_client, pa)) return jack_port_connected_to(pa, b) != 0;
                            jack_port_t* pb = jack_port_by_name(g_client, b);
                            return pb && jack_port_connected_to(pb, a) != 0;
                          },
                          nullptr};
  uint64_t aus_neu = 0;
  cdj::VerlustBuch buch;  // MINOR-2/6: Verlust einmal je Verlust, Scheitern höchstens alle 10 s, fremde Heilung löscht beides
  auto verbinde_ausgaenge = [&]() {
    lade_kanten_datei();
    lade_ein_kanten();
    buch.geheilte_abgleichen(soll_alle, ist_jack);
    for (const cdj::ZielEreignis& e : ziel_uebergaenge.pruefe(soll_alle, ist_jack))  // Fixup m2: einmalig je Richtung
      std::fprintf(stderr, e.wieder ? "Kante: Ziel wieder da: %s (mono_ns %lld)\n" : "Kante ohne Ziel: %s fehlt (mono_ns %lld)\n",
                   e.ziel.c_str(), (long long)mono_ns());
    for (const cdj::Kante& k : cdj::fehlende_kanten(soll_alle, ist_jack)) {
      if (buch.verlust_melden(k))
        std::fprintf(stderr, "Kante verloren: %s -> %s (mono_ns %lld)\n", k.quelle.c_str(), k.ziel.c_str(), (long long)mono_ns());
      const cdj::KarenzMarke km = karenz();
      if (jack_connect(g_client, k.quelle.c_str(), k.ziel.c_str()) != 0) {  // nächster Versuch in 500 ms
        karenz_zurueck(km);
        if (buch.scheitern_melden(k, mono_ns())) {
          std::fprintf(stderr, "Kante: Verbinden %s -> %s gescheitert, neuer Versuch alle 500 ms, Meldung höchstens alle 10 s (mono_ns %lld)\n",
                       k.quelle.c_str(), k.ziel.c_str(), (long long)mono_ns());
        }
        continue;
      }
      buch.verbunden(k);
      ++aus_neu;
      for (int p = 0; p < cdj::ERZ_MIDI_PORTS; ++p) {  // F06/B10: PipeWire baut asynchron um, deshalb 150 ms und 500 ms später
        if (!g_midi_aus[p] || k.quelle != jack_port_name(g_midi_aus[p])) continue;
        g_allaus_plan[p].setze(mono_ns());
        g_kern->device_neu_verbunden(p + 1);   // a device port: a (new) cable gets a Stop when nothing is meant to run
      }
      for (int s = 0; s < cdj::ARR_WIRT_SLOTS; ++s) {  // D1 K2b: dasselbe für die Wirt-Slots des Arrangements
        if (!g_arr_midi[s] || k.quelle != jack_port_name(g_arr_midi[s])) continue;
        g_arr_allaus_plan[s].setze(mono_ns());
      }
      std::fprintf(stderr, "Kante neu verbunden: %s -> %s (mono_ns %lld, Neuverbindung %llu)\n", k.quelle.c_str(),
                   k.ziel.c_str(), (long long)mono_ns(), (unsigned long long)aus_neu);
    }
    {  // plan 1.11 T5 (D7): the core's own source of effect-host health, once per supervision period and after the connect pass: a host client that vanished, a port that is gone or an edge that
       // cannot be held clears the bit within 500 ms. No I/O, no JACK call beyond the two lookups above; the server's flag is the other source (/k/arr/ins_host).
      const uint32_t maske = cdj::host_kanten_gesund(soll_alle, kern_praefix, ist_jack);
      for (int h = 1; h <= cdj::ARR_INS_HOST; ++h) g_kern->setze_host_kante(h, (maske >> (cdj::PULT_MASK_HOST_INSERT_HOSTS_FROM + h - 1)) & 1u);
    }
  };
  auto verbinde = [&]() {
    verbinde_ausgaenge();
    static_assert(cdj::EIN_PAARE <= cdj::PULT_MASK_CONNECTION_AUDIO_PAIRS_WIDTH && cdj::MIDI_EIN_PORTS <= cdj::PULT_MASK_CONNECTION_MIDI_IN_PORTS_WIDTH, "pult.json masks.connection: /zustand/ein carries one bit per input pair and per MIDI in port");
    uint32_t maske = 0;  // I08: what is connected (the layout of pult.json masks.connection: input pairs, then MIDI in ports)
    for (int k = 0; k < cdj::EIN_PAARE; ++k)
      if (g_ein[k][0] && g_ein[k][1] && jack_port_connected(g_ein[k][0]) > 0 && jack_port_connected(g_ein[k][1]) > 0) maske |= 1u << (cdj::PULT_MASK_CONNECTION_AUDIO_PAIRS_FROM + k);
    for (int p = 0; p < cdj::MIDI_EIN_PORTS; ++p)
      if (g_midi_ein[p] && jack_port_connected(g_midi_ein[p]) > 0) maske |= 1u << (cdj::PULT_MASK_CONNECTION_MIDI_IN_PORTS_FROM + p);
    g_kern->ein_verbunden(maske);
    const std::string led = g_hand_led && hand_ziel[0] ? midi_port(hand_ziel, JackPortIsInput) : std::string();
    if (!led.empty() && !jack_port_connected_to(g_hand_led, led.c_str())) {  // slice 35 B3: LEDs to the device; a new connection resends every LED
      const cdj::KarenzMarke kl = karenz();
      if (jack_connect(g_client, jack_port_name(g_hand_led), led.c_str()) != 0) {
        karenz_zurueck(kl);
      } else {
        g_kern->led_neu_verbunden();
        std::fprintf(stderr, "Hand: %s -> %s verbunden (LEDs)\n", jack_port_name(g_hand_led), led.c_str());
      }
    }
    if (!g_hand_in || !hand_quelle[0]) return;
    const std::string quelle = midi_port(hand_quelle, JackPortIsOutput);
    if (quelle.empty()) return;
    if (jack_port_connected_to(g_hand_in, quelle.c_str())) return;
    const cdj::KarenzMarke km = karenz();
    if (jack_connect(g_client, quelle.c_str(), jack_port_name(g_hand_in)) != 0) {
      karenz_zurueck(km);
      return;
    }
    g_kern->hand_neu_verbunden();
    ++neuverbindungen;
    std::fprintf(stderr, "Hand: %s -> %s verbunden (mono_ns %lld, Verbindung %llu)\n", quelle.c_str(),
                 jack_port_name(g_hand_in), (long long)mono_ns(), (unsigned long long)neuverbindungen);
  };
  int64_t naechster_verbinder = mono_ns() + 500'000'000LL;
  // Scheibe 18, ADR 016 Entscheidung 2: WATCHDOG=1 from a thread of its own (watchdog.h, SystemdWatch): only while the callback
  // runs, or while it stands without the core being at fault; the loop below may hang in jack_connect while the server stands
  cdj::SystemdWatch systemd(cdj::Wachhund::aus_umgebung());
  std::atomic<int64_t> loop_beat{mono_ns()};
  std::thread systemd_thread([&] {
    while (!g_stop.load()) {
      const uint64_t seq = __atomic_load_n(&g_mark->seq, __ATOMIC_ACQUIRE);  // before w (StallJudge::look)
      systemd.look(mono_ns(), seq, cdj_lade(&g_ring->w), g_betrieb->zyklen(), loop_beat.load(),
                   [] { return cdj::probe_core(getpid(), __atomic_load_n(&g_mark->tid, __ATOMIC_RELAXED)); });
      usleep((useconds_t)systemd.takt_us());
    }
  });
  verbinde();  // the first connector turn, after the thread: it may block too
  while (!g_stop.load()) {
    const int64_t jetzt = mono_ns();
    loop_beat.store(jetzt);
    if (jetzt >= naechster_verbinder) {
      verbinde();
      // MVP 2 Scheibe 3 (E4, Review Scheibe 2 Fund 1): verlorene Ereignisse im Betrieb sichtbar (Journal), nicht erst
      // beim Beenden. Nur lesen, Diagnose; höchstens eine Zeile je 500 ms.
      static uint64_t verloren_gemeldet = 0;
      const uint64_t verloren = g_kern->ereignisse_verloren();
      if (verloren != verloren_gemeldet) {
        std::fprintf(stderr, "Ereignisring voll: %llu Ereignisse seit Start verworfen (+%llu)\n",
                     (unsigned long long)verloren, (unsigned long long)(verloren - verloren_gemeldet));
        verloren_gemeldet = verloren;
      }
      static uint64_t graph_gemeldet = 0;  // höchstens eine Zeile je 500 ms, nur bei Änderung
      if (const uint64_t ge = g_graph_ereignisse.load(std::memory_order_relaxed); ge != graph_gemeldet) {
        std::fprintf(stderr, "Graph geändert: Wächter-Karenz %llu Mal verlängert (mono_ns %lld)\n",
                     (unsigned long long)(ge - graph_gemeldet), (long long)mono_ns());
        graph_gemeldet = ge;
      }
      static uint64_t allaus_gemeldet[cdj::ERZ_MIDI_PORTS] = {}, luecken_gemeldet[cdj::ERZ_MIDI_PORTS] = {};
      for (int p = 0; p < cdj::ERZ_MIDI_PORTS; ++p) {  // B17: höchstens eine Zeile je Port und 500 ms
        const uint64_t g = g_allaus_gesendet[p].load(std::memory_order_relaxed);
        if (g != allaus_gemeldet[p]) {
          std::fprintf(stderr, "MIDI All-Off an midi_aus_%d gesendet (%llu) (mono_ns %lld)\n", p + 1, (unsigned long long)g,
                       (long long)mono_ns());
          allaus_gemeldet[p] = g;
        }
        const uint64_t l = g_allaus_luecken[p].load(std::memory_order_relaxed);
        if (l != luecken_gemeldet[p]) {
          std::fprintf(stderr, "MIDI All-Off an midi_aus_%d: Puffer voll, Rest im nächsten Zyklus (%llu Zyklen) (mono_ns %lld)\n",
                       p + 1, (unsigned long long)l, (long long)mono_ns());
          luecken_gemeldet[p] = l;
        }
      }
      static uint64_t arr_allaus_gemeldet[cdj::ARR_WIRT_SLOTS] = {}, arr_verloren_gemeldet[cdj::ARR_WIRT_SLOTS] = {};
      static uint64_t rb_verloren_gemeldet = 0, rb_abgelehnt_gemeldet = 0;
      const uint64_t rb_v = g_arr_rb_verloren.load(std::memory_order_relaxed);
      const uint64_t rb_a = g_arr_rb_abgelehnt.load(std::memory_order_relaxed);
      // K2b-Rest (Re-Review F9): „gesendet“ steht nur, wenn ein neues All-Off hinausging; verlorenes MIDI eines Slots und die
      // Zähler der RB-Senke (intern, kein Slot) haben je eine eigene Zeile mit eigener Kennung
      if (rb_v != rb_verloren_gemeldet || rb_a != rb_abgelehnt_gemeldet)
        std::fprintf(stderr, "RB-Senke (intern): Ereignisse verloren %llu, Parameter abgelehnt %llu (mono_ns %lld)\n",
                     (unsigned long long)rb_v, (unsigned long long)rb_a, (long long)mono_ns());
      for (int s = 0; s < cdj::ARR_WIRT_SLOTS; ++s) {  // D1 K2b: All-Off der Wirt-Slots, höchstens eine Zeile je 500 ms
        const uint64_t g = g_arr_allaus_gesendet[s].load(std::memory_order_relaxed);
        const uint64_t v = g_arr_midi_verloren[s].load(std::memory_order_relaxed);
        if (g != arr_allaus_gemeldet[s]) {
          std::fprintf(stderr, "MIDI All-Off an arr_midi_%d gesendet (%llu, Puffer voll in %llu Zyklen) (mono_ns %lld)\n",
                       s + 1, (unsigned long long)g,
                       (unsigned long long)g_arr_allaus_luecken[s].load(std::memory_order_relaxed), (long long)mono_ns());
          arr_allaus_gemeldet[s] = g;
        }
        if (v != arr_verloren_gemeldet[s]) {
          std::fprintf(stderr, "arr_midi_%d: MIDI verloren %llu (mono_ns %lld)\n", s + 1, (unsigned long long)v,
                       (long long)mono_ns());
          arr_verloren_gemeldet[s] = v;
        }
        // Messpunkt A4: jede Messung als JSON-Zeile an <shm>/arr-a4.jsonl, nur wenn die Datei schon da ist (die Messung
        // legt sie an und räumt sie weg); sonst still verworfen
        cdj::ArrWirtMessung me;
        while (g_kern->arr_wirt_messung(s + 1, me)) {
          const int fd = open((std::string(kdir) + "/arr-a4.jsonl").c_str(), O_WRONLY | O_APPEND | O_CLOEXEC);
          if (fd < 0) continue;
          char z[192];
          const int nz = std::snprintf(z, sizeof z,
                                       "{\"slot\":%d,\"ziel\":%lld,\"einsatz\":%lld,\"versatz\":%lld,\"vorhalt\":%lld}\n",
                                       (int)me.slot, (long long)me.ziel, (long long)me.einsatz,
                                       me.einsatz < 0 ? 0LL : (long long)(me.einsatz - me.ziel), (long long)me.vorhalt);
          if (nz > 0 && write(fd, z, (size_t)nz) != nz) std::perror("arr-a4.jsonl");
          close(fd);
        }
      }
      rb_verloren_gemeldet = rb_v;
      rb_abgelehnt_gemeldet = rb_a;
      naechster_verbinder += 500'000'000LL;
      if (naechster_verbinder < jetzt) naechster_verbinder = jetzt + 500'000'000LL;
    }
    const int64_t bis = std::min(mono_ns() + systemd.takt_us() * 1000, naechster_verbinder) - mono_ns();
    if (bis > 0) usleep((useconds_t)(bis / 1000));
  }
  systemd_thread.join();
  if (g_ws) __atomic_store_n(&g_ws->ende, 1, __ATOMIC_RELEASE);  // geordnetes Ende: Wächter geht still
  long long cb_minflt = -1, cb_majflt = -1;  // Scheibe 31: vor dem Abmelden, solange der Faden lebt
  seitenfehler(g_cb_tid.load(), cb_minflt, cb_majflt);
  if (kl_bau.joinable()) kl_bau.join();  // Task 2.5b: ein laufender Bau (rund 270 ms) endet vor dem Abbau
  if (wk_prio.joinable()) wk_prio.join();
  if (gr_prio.joinable()) gr_prio.join();
  if (hall_prio.joinable()) hall_prio.join();
  g_kern->ext_schluss();   // no further note on while the callback still runs, and the offs of what sounds (drum parts ignore the all off)
  for (int d = 0; d < cdj::PULT_DEVICE_PORTS_N; ++d) g_allaus_plan[cdj::PULT_DEVICE_PORT[d] - 1].sofort(mono_ns());   // hardware holds what sounds: all off before we go
  usleep(50'000);
  jack_deactivate(g_client);
  g_kern->setze_hall_pool(nullptr);  // mehrkern Task 4: the callback is stopped; the pool goes with the end of main. Task 2.2: waits for every worker the track phase left behind and collects it first (Arrangement::setze_hall_pool)
  g_kern->keylock_faeden_stoppen();  // Keylock Task 2.5: Join (Wecker plus höchstens 20 ms Warten je Faden)
  {   // mehrkern Task 5: the pool's end state, like the Graph-Werk line below: an 0 with counters means it switched itself off (more than 4 late events in 64 blocks)
    std::fprintf(stderr, "Hall pool: on %d, %d workers, %llu late, %llu taken back%s\n", hall_pool->an() ? 1 : 0, hall_pool->faeden(), (unsigned long long)hall_pool->spaet(),
                 (unsigned long long)hall_pool->zurueck(), (!hall_pool->an() && hall_pool->faeden() > 0) ? " (the pool switched itself off)" : "");
  }
  {   // mehrkern slice 3.2 task 7: the end state of the track phases (the callback has stopped: the scheduler's counters are quiet)
    const cdj::ArrSpurLauf& sl = g_kern->arrangement().spur_lauf();
    const cdj::ArrSpurLauf::Zaehler& z = sl.z;
    std::fprintf(stderr, "Track phases: mode %d, %llu phases on the pool, %llu units on workers, %llu on the caller, %llu serial phases, %llu hung, %llu late, %llu taken back%s\n", g_kern->arrangement().spur_pool_modus(),
                 (unsigned long long)z.blocks_parallel, (unsigned long long)sl.einheiten_worker(), (unsigned long long)z.einheiten_caller,
                 (unsigned long long)(z.seriell_weg + z.seriell_wenig + z.seriell_fifo + z.seriell_plan + z.seriell_aus + z.seriell_spaet + z.seriell_abgekoppelt), (unsigned long long)hall_pool->haengt(cdj::HallPool::SPUR),
                 (unsigned long long)hall_pool->spaet(cdj::HallPool::SPUR), (unsigned long long)hall_pool->zurueck(cdj::HallPool::SPUR),
                 (!hall_pool->an(cdj::HallPool::SPUR) && hall_pool->faeden() > 0) ? " (the track phases switched themselves off)" : "");
  }
  graph_werk->stoppe();   // Baukasten S3b: nach jack_deactivate rechnet niemand mehr; danach die Schlusszeile
  {
    const cdj::GraphZaehler gz = graph_werk->zaehler();
    std::fprintf(stderr, "Graph-Werk: %llu Aufträge, %llu gestohlen, %llu Anlauf, %llu verspätet, %llu verworfen, %llu hängt, %llu Panik\n",
                 (unsigned long long)gz.auftraege, (unsigned long long)gz.gestohlen, (unsigned long long)gz.anlauf,
                 (unsigned long long)gz.verspaetet, (unsigned long long)gz.verworfen, (unsigned long long)gz.haengt,
                 (unsigned long long)gz.panik);
  }
  for (int i = 0, k = g_stolper_n.load(std::memory_order_acquire); i < k; ++i) {
    const Stolper& x = g_stolper[i];
    std::fprintf(stderr, "Stolper: zyklus %lld t_ns %lld wall_us %lld vor_ausgang_us %lld cpu_us %lld aufwach_us %lld minflt %ld majflt %ld nvcsw %ld nivcsw %ld\n",
                 (long long)x.zyklus, (long long)x.t_ns, (long long)(x.wall_ns / 1000), (long long)(x.vor_ns / 1000),
                 (long long)(x.cpu_ns / 1000), (long long)(x.aufwach_ns / 1000), x.minflt, x.majflt, x.nvcsw, x.nivcsw);
  }
  if (warp_werk) warp_werk->stoppe();   // 1.13 Slice 2: kein Faden liest mehr Audio; erst danach darf der Lade-Faden alles freigeben
  faden.join();
  lader_faden.join();
  arr_faden.join();
  jack_client_close(g_client);
  if (g_faehig_pfad[0]) unlink(g_faehig_pfad);   // S7 (Review-Kern n1)
  netz.ereignisse_senden();  // Scheibe 25: die letzten ZYKLUS-Ereignisse in die Verteilung
  const cdj::Verteilung& vt = netz.verteilung();
  std::fprintf(stderr,
               "{\"zyklen\":%llu,\"frame_luecken_gesamt\":%lld,\"ausgelassen_gesamt\":%lld,\"verbrannt\":%llu,"
               "\"ereignisse_verloren\":%llu,\"w\":%llu,\"cb_n\":%llu,\"cb_p50_us\":%d,\"cb_p99_us\":%d,"
               "\"cb_p999_us\":%d,\"cb_max_us\":%d,\"cb_minflt\":%lld,\"cb_majflt\":%lld,\"gesperrt_mib\":%lld,"
               "\"hand_ereignisse\":%llu,\"hand_ohne_wirkung\":%llu,\"hand_ueberlauf\":%llu,"
               "\"hand_neuverbindungen\":%llu}\n",
               (unsigned long long)g_messer->zyklen(), (long long)g_messer->luecken_gesamt(),
               (long long)g_messer->ausgelassen_gesamt(), (unsigned long long)g_messer->verbrannt(),
               (unsigned long long)g_kern->ereignisse_verloren(), (unsigned long long)cdj_lade(&ring->w),
               (unsigned long long)vt.anzahl(), vt.quantil(0.5), vt.quantil(0.99), vt.quantil(0.999), vt.max(),
               cb_minflt, cb_majflt, (long long)(lader.gesperrt() >> 20),
               (unsigned long long)g_kern->hand_ereignisse(), (unsigned long long)g_kern->hand_ohne_wirkung(),
               (unsigned long long)g_kern->hand_ueberlauf(), (unsigned long long)neuverbindungen);
  // Keylock Task 7 Step 1 (Gate G1): Kosten und Zähler je Quelle, nach dem Join der Keylock-Fäden (oben)
  std::fprintf(stderr, "%s\n", g_kern->keylock_schluss_json().c_str());
  if (warp_werk) std::fprintf(stderr, "%s\n", warp_werk->schluss_json().c_str());   // 1.13 Slice 2: Kosten je Block und Auftrag, CPU je Faden
  return 0;
}
