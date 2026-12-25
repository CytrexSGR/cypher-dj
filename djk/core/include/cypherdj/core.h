// Der Echtzeit-Teil des Kerns ohne JACK: ein Zyklus nimmt Befehle aus dem Befehlsring und sortiert sie ein, führt
// fällige Befehle am Ziel-Sample aus, führt die Uhr, klickt, schreibt den Audio-Ring (INTERFACES.md §6.1) und
// meldet /uhr, /takt und Quittungen als Ereignisse. Keine Allokation, keine Sperre, kein I/O in zyklus(): Befehle
// kommen und Ereignisse gehen über zwei lock-freie SPSC-Ringe (Scheibe 01, Befehle und Ringe erweitert in Scheibe 08).
// Scheibe 25: Planteile, Abbruch, KI-Stopp und der Prüf-Handeingang laufen über die Stellwerk-Bibliothek
// (djk/core/signalbox, Scheibe 11) sample-genau; der Mixer (mixer.h) rechnet die Kanalzüge (djk/core/dsp, Scheibe 04),
// Master und Cue; der Prüfklick (ROADMAP Z1) geht in jeden Kanal aus §1.5.
// Scheibe 31: vier Decks im Direktweg (deck.h, deck_factory.h, core_deck.cpp), Material über den Lader (loader.h) im eigenen
// Faden; Deck-Befehle am Sample ihres Ziel-Beats, /zustand/deck, /e/geladen, /e/frist.
// Scheibe 35 (Teil A): Kern-Hand. JACK-MIDI von hand_in kommt roh mit Versatz herein und wird im Zyklus über die
// Hand-Bibliothek (djk/core/hand, Scheibe 19) übersetzt: Griffe am Sample ins Stellwerk, Play und Cue als Deck-Aktion
// am Sample, Tasten als /e/taste, die Stopp-Taste wie /k/ki/stopp (core_hand.cpp).
#pragma once

#include <algorithm>
#include <atomic>
#include <cstring>
#include <cstdint>
#include <memory>
#include <string>
#include <utility>
#include <vector>

#include "cypherdj/deck_factory.h"
#include "cypherdj/dsp/analysis_bands.h"
#include "cypherdj/arr_host_measurement.h"
#include "cypherdj/arr_tempo_map.h"
#include "cypherdj/arrangement.h"
#include "cypherdj/auto_pickup.h"
#include "cypherdj/recording.h"
#include "cypherdj/chain_guard.h"
#include "cypherdj/clock_bar.h"
#include "cypherdj/arr_ab_load.h"
#include "cypherdj/arr_bk_sink.h"
#include "cypherdj/arr_intern_sink.h"
#include "cypherdj/arr_kit_sink.h"
#include "cypherdj/arr_rb_sink.h"
#include "cypherdj/arr_rack_sink.h"
#include "cypherdj/arr_stream_sink.h"
#include "cypherdj/arr_extern_sink.h"
#include "cypherdj/arr_instrument_host_sink.h"
#include "cypherdj/generator.h"
#include "cypherdj/filled.h"
#include "cypherdj/hulls.h"
#include "cypherdj/capture.h"
#include "cypherdj/hand_in.h"
#include "cypherdj/core_types.h"
#include "cypherdj/core_clock.h"
#include "cypherdj/click.h"
#include "cypherdj/mixer.h"
#include "cypherdj/quellpuffer.h"
#include "cypherdj/ring.h"
#include "cypherdj/box.h"
#include "cypherdj/schuss.h"
#include "cypherdj/roll_table.h"
#include "cypherdj/scope_tap.h"
#include "cypherdj/spsc_ring.h"
#include "cypherdj/signalbox/i3.h"
#include "cypherdj/signalbox/signalbox.h"
#include "cypherdj/spielhilfe.h"
#include "cypherdj/parts.h"
#include "cypherdj/input.h"
#include "cypherdj/midi_in.h"
#include "cypherdj/tempo_plan.h"
#include "cypherdj/clock.h"

struct cdj_z_echtzeit;  // Scheibe 18: Neustart-Zustand, cypherdj/state.h

namespace cdj {

constexpr int MAX_BLOCK = 8192;

// Schreibt "spur/<i+1>" nach aus (mindestens 9 Byte), ohne snprintf (Echtzeit-Faden).
// Vorbedingung: 0 <= i < 999 (höchstens drei Ziffern); im Kern ist assert unüblich, daher nicht geprüft.
void spur_pegel_name(int i, char* aus);
constexpr int KERN_BK_STROM0 = MIX_BK_ZEILEN;                 // container core K2: first row of the stream knobs strom/<n>/bk/<k> in bk_wert_ (behind the mixer rows)
constexpr int KERN_BK_ZEILEN = MIX_BK_ZEILEN + ERZ_STROEME;   // rows of bk_wert_: the mixer rows plus one per stream
constexpr int KLICK_MASTER = MIX_KANAELE;  // Scheibe 25: Prüfklick-Ziele 0..17 = Mixer-Kanäle, 18 = master


struct KernPruefZugang;   // tests only (test_arr_auto_eingriff_kern): plays the restart state of teile_nachreichen

// Container core K8: a change of a container's input blends linearly over this many samples.
inline constexpr int CONTAINER_BLENDE = 480;

class Kern {
  friend struct KernPruefZugang;
 public:
  Kern(double start_bpm, cdj_ring_kopf* ring, Befehlsring* befehle, Ereignisring* ereignisse);
  ~Kern();
  // Ein Audioblock von n Samples; mono_ns = Blockanfang (CLOCK_MONOTONIC).
  void zyklus(int n, int64_t mono_ns);
  int64_t sample() const { return sample_; }
  int64_t rueck_unendlich() const { return rueck_unendlich_; }  // Audit F01: verworfene Rückweg-Samples
  int32_t generation() const { return generation_; }
  int wartend() const { return plan_.wartend() + schatten_.wartend(); }  // §5.4 befehle_wartend
  bool neue_zeitachse() const { return neue_zeitachse_; }  // /k/set/neu im letzten Zyklus
  const Karte& karte() const { return plan_.karte(); }
  int tempo_karte_zustand() const { return tempo_karte_.zustand; }   // tempo map task 3: 0 no map, 1 aktiv, 2 uebersteuert, 3 aus (tests)
  int tempoplan_projekt_wartend() const { return plan_.wartend_quelle("projekt"); }   // tempo map task 3: armed entries that have not started (tests)
  int64_t tempoplan_projekt_abgelehnt() const { return plan_.projekt_abgelehnt(); }   // tempo map task 2: map entries the plan refused (tests)
  int tempoplan_eintraege() const { return plan_.eintraege(); }   // Paket K3: offene Rampen (Spec 6.33, Tests)
  uint64_t ereignisse_verloren() const { return verloren_; }

  // Scheibe 18, Neustart-Zustand (INTERFACES §6.3, core_state.cpp). abbild() schreibt Generation, wirksame Karte,
  // Grundkarte und die offenen Befehle (Rampen, Prüfklick) in ein Echtzeit-Fach; den Anker schreibt der Aufrufer.
  // wiederherstellen() übernimmt ein Fach in einen frisch angelegten Kern, Generation + 1. Beide echtzeitfest.
  // Scheibe 25: dazu Regler mit Wert und Halter, Planteile mit Stand, KI-Stopp, KI-Spur und Prüfklicks je Kanal.
  void abbild(cdj_z_echtzeit& f) const noexcept;
  // The rows wiederherstellen() sets from the state, with their values (not the callback: it allocates). The state holds every row that is not at its start value.
  std::vector<std::pair<std::string, float>> uebernommene_regler(const cdj_z_echtzeit& f) const;
  bool wiederherstellen(const cdj_z_echtzeit& f) noexcept;
  // Erster Zyklus einer fortgesetzten Generation, vor zyklus(): Kern-Sample auf den Anker setzen und /e/neustart als
  // erstes Ereignis dieser Generation melden (§4.1).
  void fortsetzen(int64_t sample) noexcept;
  // Prüfsignal auf dem Cue (check_cue.h); nur mit --pruefmodus und --pruef-cue. Sperrt das Metronom nur, solange er läuft.
  void setze_pruef_cue(bool an) { pruef_cue_ = an; arr_->sperre_metronom(pruefmodus_ && pruef_cue_); }
  bool metronom_gesperrt() const noexcept { return arr_->metronom_gesperrt(); }
  // Scheibe 25, B7: nur ein Kern im Prüfmodus übernimmt Prüfklicks aus dem Neustart-Zustand; Vorgabe aus, main.cpp setzt ihn vorher.
  void setze_pruefmodus(bool an) {
    pruefmodus_ = an;
    arr_->sperre_metronom(pruefmodus_ && pruef_cue_);   // D1 K1 (Spec 2.6): nur der laufende Prüfklick sperrt das Metronom; Prüfmodus allein nicht (Befund Abnahme 2026-12-02)
  }
  // Scheibe 25: Güte des DJ-Filters aller 18 Kanalzüge (kern.toml filter_guete, A27 Weg a). Nicht im Callback.
  void setze_filter_guete(double q) {
    mixer_->setze_filter_guete(q);
    arr_->setze_filter_guete(q);   // K7b: the arrangement track filters take the same Q
  }
  // Scheibe 25: Decke des Master-Limiters (kern.toml limiter_dbtp, §2.1). Nicht im Callback.
  void setze_limiter_dbtp(double decke) { mixer_->setze_limiter_dbtp(decke); }
  // 1.15 A5b: the channel limiters on bus/1..4 (kern.toml kanal_limiter_vorhalt_ms / kanal_limiter_echtspitze, D8). 0 builds nothing (L = 0). Not in the callback,
  // before the audio starts (it sets the latency account).
  void setze_kanal_limiter(double vorhalt_ms, bool echtspitze) { mixer_->setze_kanal_limiter(vorhalt_ms, echtspitze); }
  // Effect chains: overload protection (core_chain.cpp, INTERFACES section 5.5j); main.cpp turns it on, the render and the tests leave it off.
  void setze_chain_schutz(bool an) noexcept { chain_schutz_ = an; }
  // Test seam: the clock of the callback load and the thread clock of the slot costs.
  void setze_chain_uhren(int64_t (*last)() noexcept, int64_t (*slot)() noexcept) noexcept { chain_uhr_ = last; mixer_->setze_chain_clock(slot); }
  // D1 K2b (Spec 2.4, 6.24): die RB-338, die der Kern für alle internen Spuren anlegt (setze_arr_senke_intern ersetzt
  // sie); der Render (K3) treibt denselben Kern und bekommt sie damit ohne Zutun
  const ArrRbSenke& arr_rb() const { return *arr_rb_; }
  // S20: the Baukasten sink of the internal tracks (project tracks with device bk) and its reader for the graph store of the loader
  const ArrBkSenke& arr_bk() const { return *arr_bk_; }
  const ArrBkLeser* arr_bk_leser() const { return arr_bk_.get(); }
  const ArrKitSenke& arr_kit() const { return *arr_kit_; }   // 1.9
  const ArrKitLeser* arr_kit_leser() const { return arr_kit_.get(); }
  const ArrRackSenke& arr_rack() const { return *arr_rack_; }   // 1.9 U6
  // D1 K2b: Wirt-Slots s = 1..2 (setze_arr_senke_wirt ersetzt sie). arr_rueck: Rückweg arr_rueck_<s>_L/R für den NÄCHSTEN
  // zyklus() (wie rueck(), n Samples ab Index 0); arr_midi_aus: MIDI an arr_midi_<s> dieses Zyklus, gültig bis zum
  // nächsten zyklus().
  void arr_rueck(int slot, const float* l, const float* r) noexcept {
    if (slot >= 1 && slot <= ARR_WIRT_SLOTS) arr_wirt_[slot - 1]->rueck(l, r);
  }
  const MidiAus& arr_midi_aus(int slot) const { return arr_wirt_[std::clamp(slot, 1, ARR_WIRT_SLOTS) - 1]->midi(); }
  // D1 K2b: Messpunkt A4 je Wirt-Slot (arr_instrument_host_sink.h); nur ein Leser, der Hauptfaden (main.cpp)
  bool arr_wirt_messung(int slot, ArrWirtMessung& m) noexcept {
    return slot >= 1 && slot <= ARR_WIRT_SLOTS && arr_wirt_[slot - 1]->messung_holen(m);
  }
  // D1 K1: Senken der Arrangement-Noten (K2: RB-FFI für interne Spuren, je Wirt-Slot eine). Nicht im Callback.
  void setze_arr_senke_intern(ArrSenke* s) { arr_->setze_senke_intern(s); }
  void setze_arr_nur_schluessel(int streifen, bool ziel_aus, bool sends_aus) { arr_->setze_nur_schluessel(streifen, ziel_aus, sends_aus); }   // 1.10 T9: render only
  void setze_arr_trocken_aus() { arr_->setze_trocken_aus(); } void setze_arr_lin_synchron() { arr_->setze_lin_synchron(); }   // 1.10 T10 and strand 13 slice 5: render only (the linear-phase EQ designs on the render thread, deterministic)
  void setze_arr_insert_ruhe(bool ja) { arr_->setze_bk_ruhe(ja); }   // stage sleep of the Baukasten inserts: main.cpp turns it on for the live core (CYPHERDJ_INSERT_RUHE)
  void setze_arr_spur_ruhe(bool ja) { arr_bk_->setze_ruhe(ja); }      // task 3.2: idle instrument tracks sleep during playback; main.cpp turns it on for the live core (CYPHERDJ_SPUR_RUHE)
  void setze_arr_dj_als_master() { arr_->setze_dj_als_master(); }   // DJ view places (decision 8): render only, a DJ-channel output sums into the master offline
  // 1.10 slice 3 (P8 a): the Halls of the return strips take the base values of their controls now. Main thread, before the first cycle (the render
  // calls it after setting the project controls), so export and playback start with the same Hall settings.
  void hall_sofort() { arr_->hall_sofort(); }
  // 1.13 Slice 2: das Warp-Werk für COMPLEX und TONES (warp_factory.h); vor dem ersten Zyklus, Besitz beim Aufrufer (er stoppt es vor dem Abbau des Lade-Fadens).
  // Das Arrangement setzt die Stimmen neu an, wenn die Karte eine neue Generation hat. nullptr: ohne Werk (die Clips spielen als RE-PITCH).
  void setze_arr_warp_werk(WarpWerk* w) {
    arr_->setze_warp_werk(w);
    arr_->setze_karten_generation(plan_.generation_zeiger());
  }
  // mehrkern task 4: the HallPool for the return Halls of the arrangement; before the first cycle, owner stays with the caller (it stops the
  // callback before it deletes the pool). nullptr: the Halls compute serially in the callback.
  void setze_hall_pool(HallPool* p) { hall_pool_ = p; arr_->setze_hall_pool(p); mixer_->setze_chain_pool(p); }
  void setze_chain_pool(bool on) { mixer_->setze_chain_pool(on ? hall_pool_ : nullptr); }   // effect chains on the workers (mixer_chain_pool.cpp); after setze_hall_pool   // task 5: the kern also reports the pool's state (HALL_ZUSTAND)
  // mehrkern slice 3.2 task 7 (kern.toml spur_pool): 0 aus, 1 an, 2 auto. Any thread (an atomic in the arrangement). "auto" (2) is the automatic mode of the scheduler (arr_track_phase.h): after a switch-off
  // of the track account both modes an and auto (a synonym) retry after a doubling back-off, never for good; the report follows the pool's account, so `an` goes 1, 0, 1, 0, 1, ... Without a pool (setze_hall_pool(nullptr)) the kern reports modus 0 whatever is set.
  void setze_spur_pool(int modus) { arr_->setze_spur_pool(modus < 0 ? 0 : (modus > 2 ? 2 : modus)); }
  // TESTS ONLY: the scheduler seams of the arrangement (arr_track_phase.h SpurHaken): lets a ctest force every pool worker to compute a unit, so the fork is reached without a race.
  void setze_spur_haken(SpurHaken* h) { arr_->setze_spur_haken(h); }
  void setze_spur_test(const SpurTest& t) { arr_->setze_spur_test(t); }   // TESTS ONLY: turns the time gates off (late start, hard limit, join wait) so a loaded ctest machine cannot switch the account off
  // TESTS ONLY: an offset added to the four running counters in the report, to prove the 31-bit wrap of the message itself. Before the first cycle.
  void setze_spur_test_aufschlag(uint64_t a) { spur_test_aufschlag_ = a; }
  // The int32 packing of a running counter in SPUR_ZUSTAND: its low 31 bits (a wrap after 2^31 instead of a saturation that would freeze it for a consumer that takes differences).
  static int32_t spur_zaehler31(uint64_t x) { return static_cast<int32_t>(x & 0x7fffffffull); }
  void setze_arr_senke_wirt(int slot, ArrSenke* s) { arr_->setze_senke_wirt(slot, s); }
  // Baukasten S3b: das Graph-Werk (graph_factory.h) für die Baukasten-Ströme des Erzeugers; vor dem ersten Zyklus, Besitz beim
  // Aufrufer (er stoppt es nach jack_deactivate). nullptr: Graphen rechnen im Callback (S3a).
  void setze_graph_werk(GraphWerk* w) { erz_->setze_graph_werk(w); }
  void setze_arr_auto_schritt(int n) { arr_->setze_auto_schritt(n); }   // Automation Slice 1: test seam, 1 = lane without the step hold (before the callback runs)
  // 1.12 S3 task 1 (D2): source of the lane value for the pickup hook in the hand loop; before the callback runs, owner stays with the caller.
  void setze_auto_pickup(const AutoPickup* p) { sw_->setze_pickup(p); }   // the Stellwerk asks it inside hand_anwenden
  // 1.12 S3 (D4): the core side of the page path "/k/arr/auto an 0|1" (spur is the 0-based track). uebersteuern = true: the Stellwerk value of the regulator is first
  // set to the value the lane played last (D2), then the override starts, so the value stays there until the next /k/teil. false: the lane plays again (blend).
  // Callback thread, at the start of a cycle. Returns what Arrangement::auto_uebersteuern returns.
  bool auto_uebersteuern(int spur, int feld, bool uebersteuern);
  // 1.12 S3 (D11): the arm of the track (OSC number 1..128): -1 not armed, else the mode (0 touch, 1 latch, 2 write). Callback thread (tests).
  int auto_arm(int spur_osc) const { return spur_osc >= 1 && spur_osc <= ARR_SPUREN ? auto_arm_[spur_osc - 1] - 1 : -1; }
  const Aufnahme& aufnahme() const { return aufnahme_; }   // tests (1.8 S3)
  const Arrangement& arrangement() const { return *arr_; }   // Tests, Diagnose (nur aus dem Callback-Faden lesen)
  // 1.10 Slice 2 (E2): Produktions-Master des zuletzt gelaufenen Zyklus, Index 0..n−1 (n = Größe des Zyklus). Nach dem PM-Fader, vor erz/4,
  // ohne Metronom, Kleber, master/pegel und Set-Limiter: der Export-Abgriff. Nur aus dem Callback-Faden (und Tests, Render) lesen.
  const float* pm_abgriff_l() const { return pm_abgriff_l_; }
  const float* pm_abgriff_r() const { return pm_abgriff_r_; }
  // 1.10 Slice 2 (E2, P12): Set-Limiter beobachten. limiter_db_min: größte Absenkung seit dem Start (<= 0, für den Render); die Lampe hält 0,5 s.
  float limiter_db_min() const { return limiter_db_min_; }
  // Paket K3 (cypherdj-render, Spec 2.5): nur die Regler-Werte eines Neustart-Fachs übernehmen, ohne Karte, Befehle,
  // Decks, Halter und KI-Stopp; Regler mit Transport-Rolle bleiben. Rückgabe: übernommene Regler, −1 bei ungültigem
  // Fach. Nicht im Callback, vor dem ersten Zyklus.
  int regler_uebernehmen(const cdj_z_echtzeit& f) noexcept;
  // Paket K3 (Spec 6.20, Render ohne Neustart-Zustand): einen Regler sofort setzen wie regler_uebernehmen, aber nur
  // innerhalb min..max der Regler-Tabelle (ganzzahlige Regler nur ganz). false: unbekannt, Transport, außerhalb, NaN.
  // Nicht im Callback, vor dem ersten Zyklus.
  bool regler_setzen(const char* pfad, float wert) noexcept;
  // Paket K3 (Spec 2.6: im Render immer aus). Nach setze_pruefmodus aufrufen, das setzt die Sperre neu.
  void sperre_metronom(bool ja) { arr_->sperre_metronom(ja); }

  // Scheibe 25: für Tests und Werkzeuge (nicht im Callback benutzen)
  const cypherdj::stellwerk::Stellwerk& stellwerk() const { return *sw_; }
  const Mixer& mixer() const { return *mixer_; }
  bool ki_gestoppt() const { return sw_->ki_gestoppt(); }
  // Gebremster Start (Absturzschleife, F20): nichts aus dem Fach übernehmen außer Andreas' Stop Cypher, der darf nie
  // still verloren gehen; nachgereicht im ersten Zyklus wie beim vollen Wiederherstellen.
  void nur_ki_stopp_wiederherstellen(const cdj_z_echtzeit& f);
  int ki_stufe() const { return ki_stufe_; }

  // Scheibe 31: Decks im Direktweg mit Lader (core_deck.cpp). verbinde_lader und setze_deck_konfig vor dem Start.
  void verbinde_lader(LaderRinge* r) noexcept { lader_ = r; }
  // Ohr (§6.2): Hüllkurven-Ring am Mess-Abgriff (vor dem Fader). nullptr (Vorgabe): kein Schreiber, kein Fehler.
  void verbinde_huellen(cdj_huellen_kopf* h) noexcept { huellen_ = h; }
  // Live tap (INTERFACES 6.6, scope_tap.h): the ring the selected points are written to; before the start. nullptr (default): /k/scope/tap is refused.
  void connect_scope(cdj_scope_head* h) noexcept { scope_.attach(h); }
  void setze_deck_konfig(float ziel_lufs, float hoerbar_db) noexcept { ziel_lufs_ = ziel_lufs; hoerbar_db_ = hoerbar_db; }
  // Ohr T14 (§17 I3a, kern.toml hoerschein_pflicht, Vorgabe an): schaltet den Prüfer im Stellwerk. Nicht im Callback.
  void hoerschein_pflicht(bool an) noexcept { pruefer_i3_->schalte(an); }
  const Deck& deck(int n) const { return decks_->deck[n - 1]; }  // n = 1 bis 4
  bool ein_deck_laeuft() const noexcept;
  void tausch_frei(int d);  // Welle 3: wartende basis_tausch-Fassung zurück an den Lader
  bool deck_offen(int n) const noexcept;         // §1.6 offen(deck/n): Trim + Fader > hoerbar_db
  bool deck_laeuft_offen(int n) const noexcept;  // §4.4 Sperre für Laden und Entladen: läuft und offen (2026-09-27)
  bool deck_hoerbar(int n) const noexcept;  // §1.6 hörbar(deck/n): effektiver Pegel > hoerbar_db und läuft
  // Scheibe 31, Neustart (core_deck_state.cpp): nach wiederherstellen() das Material der Decks aus dem Zustand
  // einblenden und die Decks auf ihren Anker setzen; einmal vor jack_activate. Rückgabe: wieder eingeblendete Decks.
  int decks_nachladen(Lader& lader);
  // Keylock (Plan 2026-10-06-keylock-echtzeit.md, Task 2, Vertrag 17): an legt je Deck einen Dehner an (Fabrik
  // dehner_neu; mit stub/stretcher_stub.cpp nullptr, dann bleibt es Varispeed) und schaltet den Keylock der Decks ein. NUR
  // vor dem ersten zyklus() und nur einmal (Prüfung m5): die Dehner entstehen hier, an die Decks hängt sie der erste
  // zyklus() selbst; danach false, nichts geändert. Vorgabe aus: Betrieb und alle übrigen Tests fahren Varispeed (Klicks ±1 deterministisch), bis Task 3 den
  // Knopf bringt. Die Fäden des Dehners: keylock_vorbereiten() (Vorbereiter, alle Decks) und keylock_fuellen(n)
  // (Arbeits-Thread von Deck n); Task 2 ruft sie in den Tests synchron nach jedem zyklus().
  bool setze_keylock_vorgabe(bool an);
  // Umbauplan Bungee S2 (kern.toml `keylock_maschine`): R3 (Vorgabe) oder Bungee, bei Bungee fein = Korn 256 statt 512. Vor
  // setze_keylock_vorgabe / keylock_bauen; danach ohne Wirkung. Bungee fährt synchron im Callback (keylock_antrieb), ohne Fäden:
  // keylock_faeden_laufen() ist dann false. Ohne Bungee-Bau (CYPHERDJ_BUNGEE aus) liefert die Fabrik keinen Dehner, Keylock aus.
  void setze_keylock_maschine(DehnerMaschine m, bool fein = false) noexcept;
  bool keylock_vorgabe() const noexcept;
  void keylock_vorbereiten();
  void keylock_fuellen(int deck);
  // n = 1 bis 4 (Decks); nullptr ohne Keylock. Diagnose und Tests
  DehnerBasis* keylock_dehner(int deck) const noexcept;
  // Keylock Task 2.5 (Fassung 4.1 Punkt 2; Vertrag 3, 12, 14, 18): die Fäden im Kern, angelegt von keylock_bauen (unten):
  // ein Vorbereiter für alle Decks, je Deck mit Dehner ein Arbeits-Thread, ein Wächter. Laufen sie, sind
  // keylock_vorbereiten/keylock_fuellen ohne Wirkung. Der Arbeits-Thread füllt in JEDEM Takt, auch bei stehendem Deck und bei Keylock aus (Pflicht aus der
  // Nachprüfung N3: sonst quittiert er die Leer-Epoche nie und Laden/Entladen warten unbegrenzt). Der Wächter meldet
  // (stderr, Zähler) einen Arbeits-Thread, der eine vergebene Epoche nicht binnen KEYLOCK_WAECHTER_FRIST_MS quittiert, und
  // einen Vorbereiter, der so lange keinen Durchgang macht. Priorität: SCHED_OTHER, bis keylock_prioritaet(jack_prio)
  // (Vertrag 12) Vorbereiter und Arbeits-Threads auf SCHED_FIFO jack_prio − 5 setzt; jack_prio <= 0 (ohne JACK, Tests):
  // bleibt. Scheitert es (kein Recht), je Faden eine stderr-Zeile, Zähler keylock_prio_fehler(), Weiterlauf mit
  // SCHED_OTHER; Rückgabe: Zahl der gescheiterten Fäden. keylock_faeden_stoppen(): Join, auch aus ~Kern.
  // Task 2.5b: Betriebsweg. keylock_ankuendigen() vor dem ersten Zyklus (main.cpp: vor jack_activate, kostet nichts);
  // keylock_bauen(jack_prio) danach aus einem Nicht-Echtzeit-Faden (main.cpp: nach READY): baut die Dehner, startet die
  // Fäden, setzt die Priorität und stellt erst dann die Vorgabe (der nächste Zyklus hängt an, Decks im Lauf setzen neu
  // an). false: Keylock aus, ohne Dehner an den Decks (Faden nicht anlegbar oder Stub), mit stderr-Zeile.
  // keylock_ab(): Kern-Sample, ab dem die Dehner an den Decks hängen (−1: noch nicht; nur aus dem Callback-Faden lesen).
  bool keylock_ankuendigen();
  // Keylock Task 3: der Weg von main.cpp mit kern.toml `keylock`: false -> nichts angekündigt (Kern ohne Dehner, Rückgabe
  // false), true -> keylock_ankuendigen().
  bool keylock_nach_konfig(bool an) { return an && keylock_ankuendigen(); }
  // sperren (Task 2.5c, main.cpp: true): danach nur den neu angelegten Dehner-Speicher und die Stapel der Keylock-Fäden
  // per mlock sperren, nicht mlockall; gesperrte Bytes und ein Fehler (errno, 0 ohne) für Meldung und Tests.
  bool keylock_bauen(int jack_prio, bool sperren = false);
  uint64_t keylock_gesperrt() const noexcept;
  int keylock_sperr_fehler() const noexcept;
  int64_t keylock_ab() const noexcept;
  int keylock_prioritaet(int jack_prio);
  void keylock_faeden_stoppen();
  bool keylock_faeden_laufen() const noexcept;
  uint64_t keylock_prio_fehler() const noexcept;
  uint64_t keylock_waechter_meldungen() const noexcept;
  // Politik und Priorität eines Fadens (0 Vorbereiter, 1 bis 4 Arbeits-Thread Deck n, 5 Wächter); false: nicht angelegt
  bool keylock_faden_sched(int platz, int& politik, int& prio) const noexcept;
  void keylock_test_halte(int deck, bool an) noexcept;  // nur Tests: der Arbeits-Thread von Deck n setzt aus (Wächter-Probe)
  // Keylock Task 7 Step 1 (Gate G1): Zähler und Kosten aller Quellen als eine JSON-Zeile {"keylock":...} für die Schlusszeile
  // von main.cpp. Liest Zustand der Fäden ohne Atom (kosten_render): nur nach keylock_faeden_stoppen und ohne Callback.
  std::string keylock_schluss_json() const;
  // Keylock Task 3 (Fassung 4): Stand des globalen Reglers `keylock`, wie der Callback ihn zuletzt übernommen hat (Diagnose,
  // Tests; nur aus dem Callback-Faden lesen).
  bool keylock_knopf() const noexcept;

  // Scheibe 35: Kern-Hand (core_hand.cpp). hand_midi() im Callback vor zyklus() je Ereignis des Eingangs hand_in, höchstens
  // MAX_MIDI je Zyklus (mehr zählt hand_ueberlauf()); übersetzt wird erst in zyklus(), nach dem Einsortieren der
  // Befehle, mit dem Blockanfang als Sample (Plan 35 E1). setze_mapping() nur vor jack_activate (Start); später kommt ein
  // Mapping über /k/mapping. hand_neu_verbunden() aus einem anderen Faden: der Controller ist neu verbunden (§7.3 Punkt 2,
  // im nächsten Zyklus Stellwerk::stellung_vergessen()).
  static constexpr int MAX_MIDI = 256;
  void hand_midi(const uint8_t* daten, size_t groesse, uint32_t versatz) noexcept;
  // Studio S5: MIDI der Erzeuger-Ströme dieses Zyklus je Port (1..ERZ_MIDI_PORTS), gültig bis zum nächsten zyklus().
  const MidiAus& midi_aus(int port) const { return midi_aus_[std::clamp(port, 1, ERZ_MIDI_PORTS) - 1]; }
  // The orderly end of the core (any thread): from the next cycle on the hardware instruments get the note off of everything that sounds and no further note on.
  void ext_schluss() noexcept {
    for (auto& s : arr_ext_) s->schluss();
  }
  int fx_latenz(int n) const { return is_send(n) ? fx_latenz_[n - 1] : 0; }   // rollslip task 11: the latency declared for send bus n (n = 1..PULT_SENDS)
  const ClockAus& clock_aus() const { return clock_aus_; }   // Link and clock task 6: the one-byte MIDI clock events of the last cycle (port `clock`)
  // External instruments (core_device.cpp, spec 2026-12-23 I5): the clock, Start and Stop bytes of a device port (pult.json streams.device_ports) in the last cycle,
  // nullptr for any other port. Its notes are in midi_aus(port).
  const ClockAus* device_aus(int port) const noexcept;
  void device_neu_verbunden(int port) noexcept;   // any thread: the cable of the port was (re)connected
  // Studio S5: Rückweg eines Wirts auf erz/<erz> (1..PULT_STREAM_RETURNS) für den NÄCHSTEN zyklus(); nullptr = keiner. Der Aufrufer
  // (main.cpp) setzt ihn vor jedem zyklus() mit den JACK-Puffern dieses Zyklus; n Samples ab Index 0 werden gelesen.
  void rueck(int erz, const float* l, const float* r) noexcept {
    if (erz >= 1 && erz <= PULT_STREAM_RETURNS) { rueck_l_[erz - 1] = l; rueck_r_[erz - 1] = r; }
  }
  // Plan 1.11 T3/T4: effect-host ports h = 1..ARR_INS_HOST. ins_rueck: return arr_insret_<h>_L/R for the NEXT zyklus() (like rueck(), n samples from index 0);
  // ins_aus: the writable send buffers arr_ins_<h>_L/R of this cycle (main.cpp has zeroed them). One source of truth: main.cpp registers all 16 ports or none, so every
  // pointer is non-null exactly when host_ports_da() is true (a test that drives zyklus() without main.cpp sets the pointers itself). The ins_* pointers are for the callback
  // thread only (plain members, no atomics); other threads read host_ports_da(). Both setters are pointer stores from the callback, nothing allocates.
  void ins_rueck(int h, const float* l, const float* r) noexcept {
    if (h >= 1 && h <= ARR_INS_HOST) { ins_rueck_[h - 1][0] = l; ins_rueck_[h - 1][1] = r; }
  }
  void ins_aus(int h, float* l, float* r) noexcept {
    if (h >= 1 && h <= ARR_INS_HOST) { ins_aus_[h - 1][0] = l; ins_aus_[h - 1][1] = r; }
  }
  // Strand 2 task 3.3: the writable key ports arr_inskey_<h>_L/R of this cycle (main.cpp has zeroed them), nullptr = not registered (their own all-or-none set: a core without them
  // runs its host stages without key). Callback thread only, a pointer store.
  void ins_schluessel(int h, float* l, float* r) noexcept {
    if (h >= 1 && h <= ARR_INS_HOST) { ins_key_[h - 1][0] = l; ins_key_[h - 1][1] = r; }
  }
  // All 8 x 4 host ports registered? Set once by main before the audio starts; false (JACK refused any of them, none is kept): the host kind is unavailable and
  // the loader refuses a playback with a host stage as host_fehlt (plan 1.11 T4). Readable from any thread.
  void setze_host_ports_da(bool da) noexcept { host_ports_da_.store(da, std::memory_order_release); }
  bool host_ports_da() const noexcept { return host_ports_da_.load(std::memory_order_acquire); }
  // Strand 2 task 3.3 fix B1: all 16 key ports arr_inskey_<h>_L/R registered? Set once by main before the audio starts (their own all-or-none set, false whenever the host ports
  // are missing); reported in /zustand/ins_host as schluessel_da, so the page server can tell a key that JACK refused from one that is just not wired. Readable from any thread.
  void setze_schluessel_ports_da(bool da) noexcept { schluessel_ports_da_.store(da, std::memory_order_release); }
  bool schluessel_ports_da() const noexcept { return schluessel_ports_da_.load(std::memory_order_acquire); }
  // plan 1.11 T5 (D7): the edge check's verdict on host h (main thread, every 500 ms); one of the two sources of the stage's health. A core without the host ports never sets it.
  void setze_host_kante(int h, bool ok) noexcept {
    if (host_ports_da()) arr_->host_stufe().setze_kante(h, ok);
  }
  // I08: Audio-Eingänge ein_1..4_L/R für den NÄCHSTEN zyklus(); nullptr = Port fehlt. Wie rueck(): main.cpp setzt vor jedem zyklus() die
  // JACK-Puffer dieses Zyklus.
  void ein(int paar, const float* l, const float* r) noexcept { ein_bank_.zeiger(paar, l, r); }
  // Container core K3 (F2): the source buffers of the sub-block that ran last (tests read them after zyklus(); valid until the next sub-block clears them).
  const Quellpuffer& quellpuffer() const noexcept { return quell_; }
  // Container core K8: the input art of container c (0..3 = A..D): CONTAINER_ART_*; the blend weights (0..CONTAINER_BLENDE) of its sources. Audio thread / tests only.
  static constexpr int CONTAINER_ART_LEER = 0, CONTAINER_ART_PLAYER = 1, CONTAINER_ART_MODUL = 2, CONTAINER_ART_INPUT = 3;
  int container_art(int c) const noexcept { return container_art_[c]; }
  int container_gewicht_player(int c) const noexcept { return container_gp_[c]; }
  int container_gewicht_modul(int c) const noexcept { return container_gm_[c]; }
  int container_gewicht_input(int c) const noexcept { return container_gi_[c]; }
  // Voice channel (voice.h, kern.toml stimme_*): before the first cycle, not in the callback.
  void stimme_einstellen(const StimmEinstellung& e) { mixer_->stimme_einstellen(e); }
  // I08: roher MIDI-Eingang midi_ein_1..8 (port 0-based, 0..MIDI_EIN_PORTS-1), je Ereignis mit JACK-Versatz; aufzurufen im Callback vor dem zyklus(). Das Ereignis wird erst in
  // zyklus() gestempelt, NACH dem Einsortieren der Befehle: so trägt es die Zeitachse, auf der dieser Zyklus läuft (nach /k/set/neu die
  // neue), wie die Hand-MIDI (Review-Nachzug MINOR 4). Höchstens MAX_MIDI je Zyklus, mehr zählt midi_ein_ring().verloren().
  // Die Ereignisse aller Ports teilen sich die MAX_MIDI und werden stabil nach versatz einsortiert (ein Port liefert schon geordnet), so
  // bleiben die Stempel in Ring und Aufnahme innerhalb eines Zyklus monoton. Echtzeit: einfaches Einfügen, keine Allokation, keine Sperre.
  void midi_ein(const uint8_t* daten, size_t groesse, uint32_t versatz, int port = 0) noexcept {
    if (groesse == 0 || port < 0 || port >= MIDI_EIN_PORTS) return;
    if (n_midi_ein_ >= MAX_MIDI) { midi_ein_.ueberlauf(); return; }
    int i = n_midi_ein_++;
    while (i > 0 && midi_ein_roh_[i - 1].versatz > versatz) {  // stable: equal offsets keep the arrival order
      midi_ein_roh_[i] = midi_ein_roh_[i - 1];
      --i;
    }
    MidiRoh& m = midi_ein_roh_[i];
    std::memcpy(m.d, daten, std::min<size_t>(groesse, 3));
    m.groesse = static_cast<uint8_t>(std::min<size_t>(groesse, 255));  // über 3 Byte zählt schiebe() als zu_lang, die Länge genügt
    m.versatz = versatz;
    m.port = static_cast<uint8_t>(port);
  }
  // Der Ring hat einen einzigen Leser. Standard: der Kern räumt ihn in jedem Zyklus selbst (Zähler und letztes Sample bleiben, die Ereignisse
  // nicht), sonst füllte er sich im Betrieb nach 4096 Ereignissen und zählte jedes weitere als verloren (Review-Nachzug MAJOR 1). Wer ihn selbst
  // liest (Aufnahme, 1.8 Slice 5; Tests), setzt dies VOR dem ersten Zyklus auf true und ist dann der einzige Leser.
  void midi_ein_extern(bool leser) noexcept { midi_ein_extern_.store(leser, std::memory_order_relaxed); }
  // I08: der Verbinder-Faden meldet, welche Eingänge verbunden sind (Bit k-1: ein_k, beide Kanäle; Bit 8..15: midi_ein_1..8)
  void ein_verbunden(uint32_t maske) noexcept { ein_verbunden_.store(maske, std::memory_order_relaxed); }
  MidiEin& midi_ein_ring() noexcept { return midi_ein_; }
  void setze_mapping(const hand::Mapping* m) noexcept;
  const hand::Mapping* mapping() const noexcept { return mapping_; }
  // S19 (MIDI learn): mapping slots 1..8, one learn table per raw input (slot k translates only midi_ein_k, port k-1 here; hand_in keeps
  // slot 0 alone). Set before jack_activate (start) or swapped by Befehl MAPPING with nr 1..8; nullptr = no table, that input stays raw.
  void setze_lern_mapping(const hand::Mapping* m, int port = 0) noexcept;
  const hand::Mapping* lern_mapping(int port = 0) const noexcept {
    return port >= 0 && port < MIDI_EIN_PORTS ? lern_mapping_[port] : nullptr;
  }
  uint64_t lern_ereignisse() const noexcept { return lern_ereignisse_; }      // midi_ein events translated with effect (all ports)
  uint64_t lern_ohne_wirkung() const noexcept { return lern_ohne_wirkung_; }  // midi_ein events with a table but no effect (all ports)
  uint64_t seite_verworfen() const noexcept { return seite_verworfen_; }      // page target events dropped because a cycle had more than 16
  uint64_t makro_verworfen() const noexcept { return makro_verworfen_; }      // control macro moves dropped (more than 16 per cycle, hand queue full)
  uint64_t makro_griffe() const noexcept { return makro_griffe_; }            // griffs the control macros put into the hand queue
  void hand_neu_verbunden() noexcept {
    neu_verbunden_.store(true, std::memory_order_release);
    led_neu_.store(true, std::memory_order_release);
  }
  // Slice 35 B3: LED output (hand_led). Call once per cycle after zyklus(): writes the MIDI messages (3 bytes each) of the LEDs whose
  // state changed since the last call into aus[0..max), at most min(max, LED_MAX_JE_ZYKLUS); returns their count. A (re)connection of
  // hand_led (led_neu_verbunden()) or a mapping swap resends every LED once. Real-time safe: no allocation, no lock.
  static constexpr int LED_MAX_JE_ZYKLUS = 16;
  int hand_led_hole(uint8_t (*aus)[3], int max) noexcept;
  void led_neu_verbunden() noexcept { led_neu_.store(true, std::memory_order_release); }  // hand_led got a new connection (any thread)

  uint64_t hand_ohne_wirkung() const noexcept { return hand_ohne_wirkung_; }  // Ereignisse ohne Wirkung im MVP
  uint64_t hand_ueberlauf() const noexcept { return hand_ueberlauf_; }        // über MAX_MIDI je Zyklus verworfen
  uint64_t hand_ereignisse() const noexcept { return hand_ereignisse_; }      // übersetzte Ereignisse mit Wirkung
  // Deck-Taste der Hand (play, cue) am Sample s, auch aus /test/hand deck/<n>/play|cue (Plan 35 E5): wert 1 Druck, 0
  // Loslassen. Rückgabe false: ohne Wirkung (Deck leer, Tempo ungleich Basis, Loslassen ohne Vorschau).
  bool hand_deck_taste(int deck, bool play, int32_t wert, int64_t s) noexcept;
  // Taste der Hand am Sample s (Controller und /test/hand taste/<name>): /e/taste, die Stopp-Taste wirkt wie /k/ki/stopp.
  bool hand_taste(hand::Taste t, int32_t wert, int64_t s) noexcept;
  // D1 K1 (§7.2 arr/start_stopp): läuft das Arrangement oder wartet es, Stopp sofort mit Kurzblende; sonst Start an der
  // letzten Startposition nach der Start-Regel, Quant 2 (Takt), wenn ein Deck, ein Erzeuger-Strom
  // läuft, sonst 0 (sofort). Meldet /e/hand. false: ohne Wirkung (nichts geladen).
  bool arr_hand_start_stopp(int64_t s) noexcept;
  int64_t cue_punkt(int deck) const noexcept { return cue_frame(deck - 1); }  // Frame; für Tests

 private:
  void melde(const Ereignis& e);
  void quittung(int64_t id, const char* quelle, int32_t status, int64_t s, double b, const char* grund = "");
  void einsortieren(const Befehl& c);
  struct KlickZiel {  // Scheibe 25: Prüfklick je Kanal (Z1); Index 0..17 Mixer-Kanal, KLICK_MASTER = master
    bool quittung_offen = false;
    int64_t id = 0;
    char quelle[48] = {};
    int64_t seit_sample = 0;
    double seit_beat = 0.0;
  };
  // Scheibe 25 (core_signalbox.cpp)
  void einsortieren25(const Befehl& c);
  void bk_zurueck(CypherBk* g, int64_t s);  // Baukasten S3c: ein Graph geht als ERZ_BK_ALT zur Freigabe in den Netz-Faden (null: nichts)
  void set_neu_teile_ab();
  void klick_befehl(const Befehl& c, double beat0);
  void audio(int64_t n0, int n);
  void huellen_block(int64_t s0, int m, const float* cue_l, const float* cue_r);  // Ohr (§6.2)
  // Live tap (core_scope.cpp): /k/scope/tap, and the slots of places and streams at the end of a sub-block (the arrangement writes its own)
  void scope_command(const Befehl& c, double beat0);
  void scope_write(int m);
  ScopeTap scope_;
  void pegel_melden(int64_t n0, int n);
  void ereignisse_uebernehmen();
  void teile_nachreichen();
  void arr_griffe_pruefen(int64_t s0, int m);   // 1.12 S3 (D1): after the Stellwerk cycle of a sub-block, grips on spur/n/{fader,pan,mute,solo} override the lanes
  // The pickup source for the Stellwerk (D2): the Arrangement, but not for the touches teile_nachreichen replays after a restart (they are no grips)
  class ArrPickup final : public AutoPickup {
   public:
    Arrangement* arr = nullptr;
    const bool* sperre = nullptr;
    bool lane_wert(int regler, float& wert) const override { return arr && !(sperre && *sperre) && arr->auto_lane_wert(regler, wert); }
  };
  ArrPickup arr_pickup_;
  bool nachreichen_sperre_ = false;   // teile_nachreichen replayed holder touches in this cycle: not a grip, not a pickup (cleared after the first sub-block)
  // Scheibe 31 (core_deck.cpp)
  void decks_anlegen();
  void einsortieren31(const Befehl& c);
  void decks_uebernehmen();
  void decks_zustand(int64_t n0, int n);
  // D1 K1 (core_arr.cpp): Modul Arrangement
  void einsortieren_arr(const Befehl& c, double beat0);
  void arr_zustand(int64_t n0, int n);
  // plan 1.11 T5 (core_arr.cpp): effect-host commands, the measurement per sub-block and the state event
  void ins_host_befehl(const Befehl& c);
  void ins_mess_befehl(const Befehl& c);
  void ins_mess_block(int off, int m);
  void ins_host_zustand(int64_t n0, int n);
  void ins_mess_melden(int h, int rundweg, ArrHostMessung::Grund g);
  ArrHostMessung host_mess_;
  int32_t host_gemeldet_[2 * ARR_INS_HOST] = {-1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1};   // gesund[ARR_INS_HOST], then rundweg[ARR_INS_HOST]; strand 1 slice 5: 8 hosts
  static_assert(ARR_INS_HOST == 8, "host_gemeldet_ initialiser lists 2 x ARR_INS_HOST values");
  // 1.12 S3 (§5.13 /e/auto): callback thread, at the end of the cycle. Drains the Arrangement ring into the event ring; when events were lost (the ring dropped one, or
  // the event ring was full) the queue is discarded and the full state is re-reported (every field with a lane, every field last reported as 1).
  void auto_melden(int64_t n0);
  // S1b K6: /e/regler for the track fields a launcher cell envelope drives (filter, sends): the envelope value at 50 Hz while it drives, the knob once when it lets go. The events of the
  // Stellwerk for such a field carry the envelope value too (ereignisse_uebernehmen), so the mirror never shows the knob while the envelope plays.
  void huellen_melden(int64_t s0, int m);
  struct HuelleMeldung {
    bool an = false;               // the last report was the envelope value
    int64_t sample = INT64_MIN / 2;   // sample of the last envelope report
  };
  HuelleMeldung huelle_gemeldet_[ARR_SPUREN][ARR_FELDER];
  int huelle_offen_ = 0;           // fields whose last report was an envelope value
  bool auto_gemeldet_[ARR_SPUREN][Arrangement::AUTO_FELDER] = {};    // what the reader was last told (only pushed events count)
  uint32_t auto_verloren_gesehen_ = 0;
  int auto_abgleich_ = -1;            // >= 0: the re-report is under way, next field index (spur * 4 + field)
  // 1.12 S3 (D11, D12): the arm per track (-1 off, else the mode) and the recorded points (/e/auto_punkt). Callback thread only, no allocation.
  // auto_punkte_melden runs in arr_griffe_pruefen (after the grips of the sub-block are known): a grip on an armed track while the transport plays becomes a
  // pending point (project beat at the grip sample, hand value at the end of the sub-block). It is sent at once when the 50 Hz window of that regulator is
  // free, else held until the window ends (trailing value, newer points replace it). A stopped transport sends what is held and takes nothing new.
  struct AutoPunkt {
    int64_t gemeldet = INT64_MIN / 2;   // end of the sub-block that sent the last point of this regulator
    double beat = 0.0;
    float wert = 0.0f;
    bool aus = false;                   // a point is pending
  };
  int8_t auto_arm_[ARR_SPUREN] = {};   // 0 off, else the mode + 1
  AutoPunkt auto_punkt_[ARR_SPUREN][Arrangement::AUTO_FELDER];
  int auto_armiert_ = 0;              // number of armed tracks (the fast path of auto_punkte_melden)
  void auto_punkte_melden(int64_t s0, int m);
  void warp_zustand(int64_t n0, int n);   // 1.13 Slice 2: /zustand/warp (§5.13b), bei Änderung und mit 2 Hz, solange ein Warp-Werk hängt
  void mod_zustand(int64_t n0, int n);    // strand 6 task 1.5: /zustand/mod (§5.13), one event per modulator of the snapshot at 25 Hz (every 1920 samples)
  int32_t warp_gemeldet_[4] = {-1, -1, -1, -1};
  void tempo_karte_befehl(const Befehl& c, double beat0);   // tempo map task 3: /k/arr/tempo_karte (core.cpp)
  void tempo_karte_melden(int64_t n0, int n);   // tempo map task 3: /zustand/arr/tempo_karte on change and at 2 Hz (core.cpp)
  int tempo_karte_gemeldet_ = -1;
  ClockTakt clock_;   // Link and clock task 6 (core_clock.cpp): the MIDI clock writer, its events of this cycle and the row `clock`
  ClockAus clock_aus_;
  int16_t clock_regler_ = -1;
  void clock_zyklus(const Karte& k, int64_t n0, int n) noexcept;
  // External instruments (core_device.cpp): one clock per device port, and at most one ALIGN probe at a time. Callback thread only, no allocation.
  struct DevicePort {
    DeviceClock clock;
    ClockAus aus;
    int64_t lead = 0;
    bool cypher = false;   // Cypher asked for the run: Stop Cypher stops it
    int gemeldet_an = -1, gemeldet_lauf = -1;
    int64_t gemeldet_lead = -1;
  };
  struct DeviceProbe {
    enum State : int { idle, before, armed, listening };   // before: listening to the noise floor; armed: waiting for the clock's Start
    State state = idle;
    int64_t id = 0;
    int d = 0;   // index of the device port
    int paar = 1, art = 0, kanal = 1, ton = 60;
    char quelle[48] = {};
    int64_t ab = 0;   // end of `before`, then the sample the event left at
    float ruhe = 0.0f, schwelle = 0.0f;
  };
  DevicePort dev_[PULT_DEVICE_PORTS_N];
  DeviceProbe probe_;
  int64_t probe_note_aus_ = -1;   // the sample from which the note off of a note probe is due, -1 none
  int probe_note_port_ = 0, probe_note_kanal_ = 0, probe_note_ton_ = 0;
  std::atomic<uint32_t> dev_neu_{0};   // bit d: the cable of device port d was (re)connected
  void device_befehl(const Befehl& c, double beat0);
  void device_zyklus(const Karte& k, int64_t n0, int n) noexcept;
  void ext_zyklus(const Karte& k, int64_t n0, int n) noexcept;   // the notes of the external instrument tracks leave on their device ports (after audio())
  std::unique_ptr<ArrExternSenke> arr_ext_[PULT_DEVICE_PORTS_N];
  void device_hoeren(int64_t s0, int m) noexcept;   // the probe: the input of this sub-block
  void probe_fertig(int samples) noexcept;
  void midi_zustand(int64_t n0, int n);   // strand 7 task 3.3: /zustand/arr/midi (§5.13) per track with an active MIDI stage at 2 Hz
  bool midi_gemeldet_[ARR_SPUREN] = {};   // the track was reported with a stage: when the stage goes away one report with zeros follows
  // loop deck K6: receipts of the launcher need the source of the command, which the launcher does not keep; a small table id -> quelle, filled at the acceptance, freed by the receipt 3, 5 or 7
  struct ZelleQuelle { int64_t id = 0; char quelle[48] = {}; };
  static constexpr int ZELLE_QUELLEN = 256;   // sources of launch ids until their receipt is sent: pending launches (128 deck + 64 machine tracks) plus replaced ones whose receipt 7 waits; a full table drains the receipts, then refuses
  ZelleQuelle zelle_quelle_[ZELLE_QUELLEN];
  void zelle_befehl(const Befehl& c, double beat0);   // ARR_ZELLE_START, ARR_ZELLE_STOPP (core_arr.cpp)
  void geraet_wert_befehl(const Befehl& c, double beat0);   // ARR_GERAET_WERT (core_arr.cpp)
  void zelle_quittungen(const Karte& k);    // after arr_->block(): the launcher's receipts 3, 5, 7 into /q
  void zelle_zustand(int64_t n0, int n);    // /zustand/zelle per deck track, on change and at 2 Hz
  struct ZelleGemeldet { uint64_t kennung = 0; char text[33] = {}; int zelle = 0, verwaist = 0, wartend = -1; double ab = 0.0, versatz = 0.0, wartend_ab = 0.0; };
  // groove machines K3: at most one entry per track of the snapshot (deck and machine tracks share the ARR_SPUREN slots) plus the tracks of both launcher pools that left the snapshot but still sound or wait
  static constexpr int ZELLE_STAND_MAX = ARR_SPUREN + ARR_LAUNCH_SPUREN + ARR_MLAUNCH_SPUREN;
  ZelleGemeldet zelle_gemeldet_[ZELLE_STAND_MAX];
  ZelleGemeldet zelle_neu_[ZELLE_STAND_MAX];   // scratch of zelle_zustand (no stack use in the callback)
  int zelle_gemeldet_n_ = 0;
  LaunchStand zelle_stand_[ZELLE_STAND_MAX];   // scratch of zelle_zustand
  uint64_t zelle_verloren_ = 0;             // launcher receipts dropped, as last read
  void hall_zustand(int64_t n0, int n);   // mehrkern Task 5: /zustand/hall_pool (§5.13), on change and at 2 Hz
  void spur_zustand(int64_t n0, int n);   // mehrkern slice 3.2 task 7: /zustand/spur_pool (§5.13), on change and at 2 Hz
  int32_t spur_gemeldet_[5] = {-1, -1, -1, -1, -1};   // an, modus, haengt, spaet, abgekoppelt: the values whose change is sent at once (zurueck is normal traffic: beat only)
  uint64_t spur_test_aufschlag_ = 0;              // TESTS ONLY: added to the four running counters before they are packed to 31 bits
  HallPool* hall_pool_ = nullptr;         // not owned; set before the first cycle, cleared after the callback stopped
  int32_t hall_gemeldet_[4] = {-1, -1, -1, -1};
  uint32_t graph_late_reported_[PULT_STREAMS] = {};   // Erzeuger::bk_silent per stream, as last sent (/e/graph_late)
  void limiter_beobachten(int64_t s0, int m);   // 1.10 Slice 2: liest die Absenkung des Set-Limiters nach jedem Mischer-Block
  static constexpr float LIMITER_LAMPE_DB = -0.1f;
  static constexpr int64_t LIMITER_HALTE = 24000;
  float limiter_db_min_ = 0.0f, limiter_halte_db_ = 0.0f;
  int64_t limiter_halte_bis_ = -1;
  bool limiter_lampe_ = false, limiter_wechsel_ = false;
  // 1.8: Aufnahme (core_arr_rec.cpp). Abgriff und Quittungen je Teilblock in audio(); Befehle am Blockanfang in einsortieren_rec().
  void einsortieren_rec(const Befehl& c, double beat0);
  void rec_alt_melden(RecSpur* p);
  void rec_midi_alt_melden(RecMidi* p);   // 1.8 T7a: REC_ALT with fassung = 1
  void rec_meldungen(const Karte& k);
  void rec_zustand_melden(int64_t n0, int n);
  ArrLage rec_arr_lage() const;   // Lage des Arrangements für das Modul Aufnahme (Einsatz, Ende, geplanter Stopp)
  Aufnahme aufnahme_;
  int64_t rec_id_ = 0;
  char rec_quelle_[48] = {};
  int64_t rec_zustand_bei_ = 0;
  void arr_quittungen(const Karte& k);
  // Review MINOR 8.2/10.2: ein wartender Start, der ohne Einsatz endet, bekommt 7 mit Grund; jede id endet genau einmal
  void arr_start_abbrechen(int64_t s, double b, const char* grund);
  void arr_alt_melden(const ArrSnapshot* s);
  // Review MINOR 8.2: ist der Ereignisring voll, wartet die Rückgabe auf arr_alt_offen_ und geht in jedem Zyklus erneut; solange der Platz belegt ist, warten
  // /k/arr/*-Befehle in arr_warte_ (in ihrer Reihenfolge), damit kein Tausch einen zweiten Schnappschuss ohne Platz ablöst. Echtzeit: feste Felder, keine Allokation.
  void arr_nachreichen();
  bool arr_befehl_wartet(const Befehl& c);   // true: c ist eingereiht (später ausgeführt)
  // studio jam (core_arr_ab.cpp): the one pending /k/arr/laden_ab; arr_ab_teil cuts the sub-block at its sample and swaps before the next one starts
  void arr_ab_setzen(const Befehl& c, double beat0); int arr_ab_teil(int64_t s0, int m); void arr_ab_verwerfen(int64_t s, double beat);
  void arr_ab_faellig(int64_t s); void arr_tauschen(const ArrSnapshot* neu, int64_t s); ArrAbLaden arr_ab_;
  // Paket K3 (core_arr.cpp): /k/arr/freeze. Quittung 1 bei Annahme, 2 am Einsatz, 3 am Ende des Nachlaufs, 7 bei Abbruch, 6 bei Ablehnung; jeder Auftrag geht genau einmal
  // als ARR_FREEZE zurück. Passt er nicht in den Ring, wartet er hier in einer Kette über ArrFreeze::rueck_naechster (Fix 2/P1: ohne Obergrenze, keine Rückgabe geht verloren,
  // auch nicht die des laufenden; vorher vier Plätze, der Rest zählte als verloren und sein Puffer blieb belegt, Fall 9).
  // Ein Freeze reiht sich wie die übrigen /k/arr/*-Befehle hinter ein wartendes Laden (arr_warte_), die Reihenfolge bleibt.
  void einsortieren_freeze(const Befehl& c, double beat0);
  void arr_freeze_quittungen(const Karte& k);
  void freeze_melden(ArrFreeze* f, int32_t status);
  void freeze_nachreichen();
  int64_t arr_freeze_id_ = 0;
  char arr_freeze_quelle_[48] = {};
  ArrFreeze* freeze_kopf_ = nullptr;     // älteste wartende Rückgabe (Reihenfolge bleibt)
  ArrFreeze* freeze_schwanz_ = nullptr;
  int freeze_wartend_ = 0;
  // 1.10 slice 7 (core_arr.cpp): /k/arr/abgriff, the sibling of the freeze: the same receipts (1, 2 at the onset, 3 at the end, 7 on abort, 6 on refusal), every job goes back exactly once as ARR_ABGRIFF, waiting in a chain over ArrAbgriff::rueck_naechster when the event ring is full. Waits behind a pending load like the freeze.
  void einsortieren_abgriff(const Befehl& c, double beat0);
  void arr_abgriff_quittungen(const Karte& k);
  void abgriff_melden(ArrAbgriff* f, int32_t status);
  void abgriff_nachreichen();
  int64_t arr_abgriff_id_ = 0;
  char arr_abgriff_quelle_[48] = {};
  ArrAbgriff* abgriff_kopf_ = nullptr;
  ArrAbgriff* abgriff_schwanz_ = nullptr;
  int abgriff_wartend_ = 0;
  // plan 1.11 T12 (core_arr.cpp): /k/arr/export_lauf, the third sibling of the freeze: the same receipts (1, 2 at the onset, 3 at the end, 7 on abort, 6 on refusal). The job goes back to its writer thread through its own atomic phase (ArrExportLauf), so no event and no chain are needed; a refusal tells the writer through ArrExportLauf::verwerfen.
  void einsortieren_export(const Befehl& c, double beat0);
  void arr_export_quittungen(const Karte& k);
  int64_t arr_export_id_ = 0;
  char arr_export_quelle_[48] = {};
  bool dj_laeuft() const noexcept;   // a deck, loop deck cell, groove machine or generator stream runs (spec 2.2: then quant 2)
  std::unique_ptr<Arrangement> arr_;
  // Note repeat (core_roll.cpp): the held rolls of the pads; their hits of a cycle are played as live notes before the arrangement renders it.
  void roll_befehl(const Befehl& c, double beat0);   // ARR_ROLL
  void roll_zyklus(const Karte& karte, double beat0, int64_t n0, int n);
  RollTable rolls_;
  // Baukasten S5r: die Werte der Graph-Regler <kanal>/bk/1..64, Zeile = Mixer-Kanal. bk_ort_[regler] = zeile * 64 + nr - 1
  // oder -1; einmal im Ctor gebaut, im Callback nur Indexzugriff. Mixer und Erzeuger lesen bk_wert_ über einen Zeiger.
  // S14: rows 0..17 are the mixer channels, row MIX_BK_SEND_ZEILE (18) is fx/3 and 19 is fx/4 (graph knobs of the send returns), 20 the master.
  // Container core K2: the rows KERN_BK_STROM0 + n - 1 (n = 1..16) hold strom/<n>/bk/<k>; the Erzeuger reads them as its row n - 1.
  float bk_wert_[KERN_BK_ZEILEN][cypherdj::stellwerk::BK_REGLER_N] = {};   // 64 knobs per row (BK_REGLER_N, signalbox/controls.h)
  int16_t bk_ort_[cypherdj::stellwerk::MAX_REGLER];
  int zyklus_n_ = 256;              // Größe des laufenden Zyklus (Start-Regel: Vorhalt 2n und + 1 Zyklus)
  int64_t zyklus_ns_ = 0;           // mehrkern 3.2: Blockanfang des Zyklus (CLOCK_MONOTONIC, der Stempel von zyklus()); 0 = unbekannt. Basis der Zeit-Tore der Spur-Phase
  int64_t arr_start_id_ = 0, arr_stopp_id_ = 0;
  const ArrSnapshot* arr_alt_offen_ = nullptr;   // abgelöster Schnappschuss, den der volle Ring nicht nahm
  static constexpr int ARR_WARTE = 16;           // wie die Lade-Ringe (arr_loader.h)
  Befehl arr_warte_[ARR_WARTE];
  int arr_warte_n_ = 0;
  char arr_start_quelle_[48] = {}, arr_stopp_quelle_[48] = {};
  void komp_zustand(int64_t n0, int n);   // Effekt-Sektion: /zustand/komp (§5.5c) je aktivem Kompressor, 10 Hz  // Keylock 7b.3: /zustand/box (§5.5b), Takt wie decks_zustand
  void mix_zustand(int64_t n0, int n);    // 1.15 A6: /zustand/mix (§5.5d) je Kanal mit laufendem Werkzeug (Gate, Multiband, Limiter), 10 Hz; core_mix.cpp
  // effect chains (core_chain.cpp)
  void chain_init() noexcept;                    // ctor: the <slot>/on rows the protection writes
  void chain_zustand(int64_t n0, int n);         // /zustand/chain (§5.5i), 2 Hz per chain that holds a graph, once more when it emptied
  void chain_wache(int64_t t0, int n, double beat0) noexcept;   // end of the cycle: switch one slot off under overload
  ChainGuard chain_guard_;
  bool chain_schutz_ = false;
  int64_t (*chain_uhr_)() noexcept = nullptr;
  uint32_t chain_gemeldet_ = 0;                  // chain strips reported as occupied
  int32_t chain_on_zeile_[CHAIN_STRIPS][CHAIN_SLOTS] = {};
  void decks_block(int64_t s0, int m);
  void decks_verlauf(int regler, const float* verlauf);
  void keylock_verlauf(int regler, const float* verlauf, int64_t s0, int m);  // Keylock Task 3: Regler keylock am Sample
  void decks_verlauf_ende(int m);
  void decks_frist(int64_t n0, int n);
  void decks_abbruch(const char* quelle, const char* plan);
  void decks_set_neu();
  void deck_ausfuehren(DeckAktion& a, int64_t s);
  // rollslip task 0 (core_deck_roll.cpp, deck_roll.h): roll and slip on a deck, 0-based d; bodies come with tasks 1 and 2
  void roll_ausfuehren(DeckAktion& a, int64_t s);       // art 9 and hand art 10
  bool roll_beenden(int d, int64_t s);                  // true when a roll ended (head is on the shadow)
  void slip_setzen(int d, bool an, int64_t s);          // DECK_SLIP and hand art 11
  void slip_schatten_merken(int d, int64_t s);          // before loop on, loop_laenge, jump, hot cue
  bool slip_zurueck(int d, int64_t s);                  // loop off / slip off with a shadow: head to the shadow, true when it moved
  void roll_slip_loeschen(int d, bool auch_slip);       // start, stop, swap (false); load, unload (true)
  void schuesse_block(int64_t s0, int m) noexcept;      // task 16 (schuss.cpp): pad shots into the player sources
  void schuss_einsortieren(const Befehl& c);            // task 16: SCHUSS; schuss_set_neu: /k/set/neu drops and cuts them
  void schuss_set_neu();
  // rollslip task 19 (core_box.cpp): the crate browser. Tausch: Befehl::KISTE; wahl: encoder steps, returns the position in kiste.json;
  // laden: a load on deck 1..4
  void kiste_tausch(const Befehl& c);
  int kiste_wahl(int rasten) noexcept;
  bool kiste_laden(int deck);
  void entladen_ausfuehren(int d, int64_t id, const char* quelle);  // Keylock Task 2b: sofort oder wartend (Vertrag 4)
  void keylock_uebernehmen() noexcept;  // Keylock Task 2d: gestellte Vorgabe im Callback an die Decks hängen
  void keylock_wecken() noexcept;       // Keylock Task 2.5: am Ende jedes Zyklus Vorbereiter und Arbeits-Threads wecken
  void keylock_antrieb() noexcept;      // Bungee S2: am Ende jedes Zyklus Post und Dehner aller Quellen selbst fahren (ohne Fäden)
  bool keylock_faeden_starten();        // Task 2.5b: nur noch aus keylock_bauen (erst Fäden, dann Vorgabe)
  struct KlBereichRoh {
    uintptr_t a, e;
  };
  void keylock_sperren(const std::vector<KlBereichRoh>& vorher);  // Task 2.5c
  float effektiv_db(int d) const noexcept;
  // Scheibe 31, Neustart (core_deck_state.cpp): Decks und wartende Deck-Befehle ins Echtzeit-Fach und zurück
  int decks_abbild(cdj_z_echtzeit& f, int n) const noexcept;
  void decks_wiederherstellen(const cdj_z_echtzeit& f) noexcept;
  // Scheibe 35 (core_hand.cpp)
  void hand_zyklus(int64_t n0, int n);
  bool hand_deck(int deck, hand::DeckAktion aktion, hand::Quant quant, int32_t wert, int64_t s);
  bool sync_takt_aus(int d, double q_start, int64_t s_ab, double* aus) const noexcept;  // SYNC: bar-phase shift to the playing deck (core_hand.cpp)
  void hand_ausfuehren(DeckAktion& a, int64_t s);
  void deck_wartende_verwerfen(int deck, bool nur_cypher, bool auch_tasten) noexcept;   // waiting starts and stops a newer decision overrides
  DeckAktion* hand_aktion_neu(int d, int art, int64_t s, int64_t f);
  bool hand_roll(const HandAktion& a, int quelle);  // rollslip task 3 (core_deck_roll.cpp): controller roll key, press = on, release = off
  bool hand_slip(const HandAktion& a);              // controller slip key: a press toggles
  int64_t cue_frame(int d) const noexcept;
  // Ohr T14: DeckModell für PrueferI3 (core_signalbox.cpp), bindet i3.h an die vier Decks von Scheibe 31. Eigene
  // ReglerTabelle (§1.5 fest verdrahtet, dieselbe wie jeder Lauf baut), damit sie vor sw_ existieren kann.
  class DeckModellImpl : public cypherdj::stellwerk::DeckModell {
   public:
    DeckModellImpl(const std::unique_ptr<DeckWerk>& decks, const std::array<int, PULT_PLACES>& art) : decks_(decks), art_(art.data()) {}
    bool inhalt(int kanal, cypherdj::stellwerk::Inhalt& aus) const override;
    int player(int kanal) const override;   // K8: the player whose track sounds on this container strip (art player), else 0
    double quell_beat_bei(int kanal, int64_t sample) const override;

   private:
    bool deck_nr_von_kanal(int kanal, int& deck_nr) const;
    cypherdj::stellwerk::ReglerTabelle tab_;
    const std::unique_ptr<DeckWerk>& decks_;
    const int* art_;   // the input selection per place of the kern (container_art_)
  };
  Tempoplan plan_;
  TempoKarteStand tempo_karte_;   // tempo map task 2: what the per-cycle arming of the playback head key `tempo_karte` remembers (arr_tempo_map.h)
  KernUhr uhr_{plan_};
  cypherdj::stellwerk::HoerscheinRegister hoerschein_reg_;  // Ohr T14
  std::unique_ptr<cypherdj::stellwerk::Stellwerk> sw_;
  std::unique_ptr<Mixer> mixer_;
  Klick klick_;
  cdj_ring_kopf* ring_;
  Befehlsring* befehle_;
  Ereignisring* ereignisse_;
  int64_t sample_ = 0;
  uint64_t w_ = 0;
  int32_t generation_ = 0;
  bool neue_zeitachse_ = false;
  uint64_t verloren_ = 0;
  // MVP 2 Scheibe 3 (E4, Review Scheibe 2 Fund 1): /e/mitschnitt ist die einzige Fertigmeldung und trägt den Puffer.
  // Passt es nicht in den Ring, wartet es hier und wird am Anfang jedes Zyklus zuerst versucht. Mehr als ein
  // Mitschnitt je Platz (R-P1: bis MITSCHNITT_SLOTS zugleich), je Platz höchstens ein Ereignis (fertig oder abgebrochen) plus abgelehnte Befehle: 4 je Platz reichen mit Reserve.
  static constexpr int MITSCHNITT_WARTE = 4 * MITSCHNITT_SLOTS;
  Ereignis mitschnitt_wartet_[MITSCHNITT_WARTE]{};
  int mitschnitt_wartend_ = 0;
  void mitschnitt_nachreichen();
  int64_t takt_letzt_ = -1, takt_vorletzt_ = -1;  // Sample des zuletzt begonnenen Takts (-1: noch keiner in dieser Zeitachse), des Takts davor
  double takt_letzt_beat_ = 0.0; int32_t takt_beats_ = 4; bool takt_wechsel_ = false;  // phase 2: beats per bar (2..12, callback thread only, kept by /k/set/neu); wechsel: changed since the last bar start
  bool klick_quittung_offen_ = false;
  int64_t klick_id_ = 0;
  char klick_quelle_[48] = {0};
  int64_t klick_seit_sample_ = 0;  // Scheibe 18: Sample und Beat der letzten Klick-Quittung (für /q/stand)
  double klick_seit_beat_ = 0.0;
  bool pruef_cue_ = false;         // Scheibe 18
  bool pruefmodus_ = false;        // Scheibe 25, B7
  // Ohr (§6.2): Hüllkurven-Ring, ein Analysator je Kanal (auf dem Heap, vertrag_baender()), im Konstruktor angelegt.
  cdj_huellen_kopf* huellen_ = nullptr;
  static constexpr int HUELLEN_KANAELE = CDJ_HUELLEN_KANAELE;  // 16 Ring-Kanäle (§6.2), nicht MIX_KANAELE (18)
  static constexpr int HUELLEN_ALLE = HUELLEN_KANAELE + static_cast<int>(CDJ_HUELLEN_ZUSATZ);   // + the extension channel(s) behind them (stream 10, slot 16)
  std::unique_ptr<cypherdj::dsp::AnalyseBaender> huellen_an_[HUELLEN_ALLE];
  int64_t huellen_naechstes_s0_ = -1;  // erwartetes nächstes s0; weicht ein Block ab (M1), werden alle (16 + Zusatz) neu ausgerichtet
  static constexpr int HUELLEN_MAX_FENSTER = MIX_BLOCK / 48 + 1;  // MINOR 4: fest statt VLA
  cypherdj::dsp::HuellenWerte huellen_werte_[HUELLEN_ALLE][HUELLEN_MAX_FENSTER];  // Puffer, nicht im Callback allokiert
  // Scheibe 25
  Klick kanal_klick_[MIX_KANAELE];
  // Plan 2026-09-27 (Strudel Stufe 1): Erzeuger-Schlange und Kit-Stimmen, Eingänge der Mixer-Kanäle
  std::unique_ptr<Erzeuger> erz_;
  MidiAus midi_aus_[ERZ_MIDI_PORTS];
  std::unique_ptr<ArrRbSenke> arr_rb_;                      // D1 K2b: RB-338 des Arrangements, im Konstruktor angelegt
  std::unique_ptr<ArrBkSenke> arr_bk_;                      // S20: Baukasten graphs of the internal tracks
  std::unique_ptr<ArrKitSenke> arr_kit_;                    // 1.9: Kits of the internal tracks
  std::unique_ptr<ArrInternSenke> arr_intern_;              // S20: the one internal sink of the arrangement, forwards by device
  std::unique_ptr<ArrStromSenke> arr_strom_;                // container core K7: the sink of the strom tracks (reads quell_)
  std::unique_ptr<ArrRackSenke> arr_rack_;                  // 1.9 U6: the sink of the instrument-rack tracks, after the dispatcher and the Wirt sinks
  std::unique_ptr<ArrWirtSenke> arr_wirt_[ARR_WIRT_SLOTS];  // D1 K2b: Wirt-Slots 1..2, im Konstruktor angelegt
  int64_t zyklus_n0_ = 0;
  int64_t rueck_unendlich_ = 0;  // Audit F01: nicht endliche Samples am Wirt-Rückweg (verworfen)
  const float* rueck_l_[PULT_STREAM_RETURNS] = {};
  const float* rueck_r_[PULT_STREAM_RETURNS] = {};
  const float* ins_rueck_[ARR_INS_HOST][2] = {};   // plan 1.11 T3
  float* ins_aus_[ARR_INS_HOST][2] = {};
  float* ins_key_[ARR_INS_HOST][2] = {};   // strand 2 task 3.3
  std::atomic<bool> host_ports_da_{false};
  std::atomic<bool> schluessel_ports_da_{false};   // strand 2 task 3.3 fix B1
  EingangsBank ein_bank_;
  MidiEin midi_ein_;
  std::atomic<uint32_t> ein_verbunden_{0};
  uint32_t ein_verb_gesehen_ = 0;   // 1.8 T7b: the mask of the last cycle (callback only): a fall of any of bits 8..15 (midi_ein_1..8) closes the held live keys
  // Container core K3 (F2): the source buffers of stage 1 (streams, players, inputs), one block of 48 x MIX_BLOCK floats allocated in the constructor; the Erzeuger knows only the
  // stream index, its knob rows are KERN_BK_STROM0 + stream - 1 (K2). The streams feed the arrangement, the recorder and the pegel; the container inputs come from the players and modules (core_container.cpp).
  std::unique_ptr<float[]> quell_mem_;
  Quellpuffer quell_;
  // K8: input selection per place (container A..D today). The weights count samples 0..CONTAINER_BLENDE and step one per sample toward their target (art), so a change blends linearly over 480 samples and a change inside a blend continues from the weight reached.
  std::array<int, PULT_PLACES> container_art_ = filled<int, PULT_PLACES>(CONTAINER_ART_PLAYER);
  std::array<int, PULT_PLACES> container_gp_ = filled<int, PULT_PLACES>(CONTAINER_BLENDE);
  int container_gm_[PULT_PLACES] = {};
  // Audio inputs (spec 2026-12-23 I1): the weight of the input branch, the pair it hears now, the pair /k/container/input asked for (1..EIN_PAARE, 0 = none) and the
  // recording offset. A pair change waits until the weight of the old pair reached zero.
  int container_gi_[PULT_PLACES] = {};
  int container_paar_[PULT_PLACES] = {};
  int container_paar_soll_[PULT_PLACES] = {};
  int container_versatz_[PULT_PLACES] = {};
  // Spec I7, two devices on one cable: the input of the faster one waits. One line per input pair, written every sub-block; a place reads it `verz` samples late. A
  // change of the delay blends out and in like a change of the pair.
  static constexpr int EIN_VERZ_MAX = 4800;                          // 100 ms
  static constexpr int EIN_VERZ_RING = EIN_VERZ_MAX + MIX_BLOCK;
  std::unique_ptr<float[]> ein_verz_;                                // EIN_PAARE x 2 x EIN_VERZ_RING
  int ein_verz_pos_ = 0;                                             // write position of this sub-block
  int container_verz_[PULT_PLACES] = {};
  int container_verz_soll_[PULT_PLACES] = {};
  float ein_alt_l_[MIX_BLOCK] = {}, ein_alt_r_[MIX_BLOCK] = {};     // scratch of input_fuellen
  void ein_verz_schreiben(int m) noexcept;
  void ein_verz_lesen(int paar, int seite, int ab, int m, float* aus) const noexcept;   // m samples of the line of pair `paar` (0-based), from ring position `ab`
  // Spec I7 on a track record: an armed pair that waits on its place reaches the recorder just as late (el/er are redirected to ein_spur_).
  void ein_verzoegert(const float** el, const float** er, int m) noexcept;
  float ein_spur_[EIN_PAARE][2][MIX_BLOCK] = {};
  void input_fuellen(int c, int m, float* l, float* r) noexcept;   // the input branch of container c, added into its strip input (core_container.cpp)
  void container_fuellen(int m) noexcept;   // stage 3 helper (core_container.cpp): the container inputs of this sub-block into the mixer inputs, after Arrangement::block and before the test clicks
  void container_schluessel(int m) noexcept;   // P3 T1: the DJ keys 0..3 just before Arrangement::dj_schluessel: player buffer (art player), nullptr (modul, leer), in a blend a weighted copy in schl_cont_*
  // K8 review F-B: container c (0-based) went back to art player. A track in its player then meets the strip like a fresh load on an open channel: the fader is closed
  // (as the load does), so the hearing license (I3a) cannot be bypassed by a detour over art modul. Same rule as the load, neither stricter nor looser.
  // The hand (andreas) is the exception that §4.4 deck_hoerbar makes for a deck that runs and is open: a switch by the hand never silences what is audible.
  void container_player_schliessen(int c, double beat0, bool hand) noexcept;
  void trim_auto_setzen(int d, const Material* m) noexcept;   // a load or a restore: derive the auto part of deck d (0-based) from the material and report it
  void trim_auto_melden(int d) noexcept;              // /e/regler <strip>/trim_auto: the auto gain the container hears (0 while it hears a module or nothing); not a knob, writes to it are refused
public:
  float trim_auto_db(int d) const noexcept;           // the auto part of the deck's loudness trim in dB (0 without material); a gain on the player branch, the strip trim is the hand's and adds to it
private:
  bool player_gehoert(int d) const noexcept;   // player d (0-based) is what its container hears (art player)
  // K4: the key sources handed to the arrangement each sub-block: 4..19 the streams 1..16, bound once in the constructor; 0..3 the containers A..D, set per sub-block (container_schluessel)
  const float* schl_l_[ARR_SCHLUESSEL] = {};
  const float* schl_r_[ARR_SCHLUESSEL] = {};
  float strom_spitze_[QP_STROEME] = {};   // K4: peak of every stream buffer since the last /pegel report (only streams that are set are measured)
  bool ein_da_[EIN_PAARE][2] = {};      // stage 1: the left/right port of input pair k + 1 existed in this sub-block (ein_l/ein_r[k] is a copy of it), else the consumers get nullptr
  float vorhoer_l_[MIX_BLOCK] = {};     // stage 1 scratch: the previewer return (rueck_erz_8) of this sub-block
  float vorhoer_r_[MIX_BLOCK] = {};
  float prod_l_[MIX_BLOCK] = {};        // scratch for the production sum: Arrangement::block ADDS into it, so it is zeroed before each call
  float prod_r_[MIX_BLOCK] = {};
  // Stage 1 of the callback (core_sources.cpp): clear the buffers, decks, streams, host returns, previewer, inputs, duck, then the interim copy into the mixer inputs.
  void quellen_block(int64_t s0, int m, int off, ErzAusloeser& ausl) noexcept;
  MitschnittAufnahme mitschnitt_aufnahme_;   // /k/loop/rec (container core K1: what is left of the loop boxes)
  // MVP 2 Scheibe 2: /e/mitschnitt (§5.11) aus dem Mitschnitt selbst (status 0 fertig, 1 abgelehnt oder abgebrochen)
  void mitschnitt_melden(const Mitschnitt* mt, int32_t status);
  KlickZiel kanal_klick_q_[MIX_KANAELE];
  TeilSchatten schatten_;
  HandSchlange hand_;
  int ki_stufe_ = 0;
  int fx_latenz_[PULT_SENDS] = {};   // rollslip task 11 (/k/latenz fx/<n>): latency declared for send bus n, stored without effect
  int16_t vorschlag_pfl_ = -1;   // rollslip task 7 (/k/vorschlag_kanal): row of the PFL switch the hear-Cypher key toggles, -1 none
  // Slice 35 B3: LED state. led_gesendet_[i] = last state sent for LED i of the mapping (-1: nothing sent yet)
  std::atomic<bool> led_neu_{true};
  int8_t led_gesendet_[hand::MAX_LEDS];
  struct LedExtern { char name[hand::TEXT]; int8_t zustand; };
  LedExtern led_ext_[hand::MAX_LEDS];
  int n_led_ext_ = 0;
  int led_zustand(const char* name) const noexcept;
  char ki_spur_[128] = {0};        // KI-Spur nach der letzten Quittung fertig, Kanal-Liste in Normalform (ki_spur_text)
  int64_t ki_spur_id_ = 0;
  bool ki_stopp_wieder_ = false;   // Neustart: KI-Stopp nachreichen
  int16_t mensch_wieder_[64] = {};  // Neustart: Regler mit Halter mensch
  int n_mensch_wieder_ = 0;
  int nachreichen_in_ = 0;         // Neustart: im zweiten Zyklus der Generation Teile ins Stellwerk nachreichen
  float pm_abgriff_l_[MAX_BLOCK] = {};   // 1.10 Slice 2: Kopie des PM-Ausgangs je Zyklus (Export-Abgriff)
  float pm_abgriff_r_[MAX_BLOCK] = {};
  // DJ view places (decision 7, ADR 038; K5: index i = container A..D): the DJ pairs of the arrangement exit, zeroed and handed to Arrangement::dj_ausgang() per sub-block, then weighted into the container input by container_fuellen (K8)
  float dj_aus_l_[Arrangement::DJ_KANAELE][MAX_BLOCK] = {};
  float dj_aus_r_[Arrangement::DJ_KANAELE][MAX_BLOCK] = {};
  float schl_cont_l_[PULT_CONTAINER][MIX_BLOCK] = {}, schl_cont_r_[PULT_CONTAINER][MIX_BLOCK] = {};   // P3 T1: the weighted player copy, the DJ key of a container during a blend (container_schluessel)
  float dj_fx3_l_[Arrangement::DJ_KANAELE][MAX_BLOCK] = {};   // loop lane strip K4: the share of the tracks of the channel that goes into the fx/3 bus input (Arrangement::dj_fx3_ausgang), weighted and handed to the mixer by container_fuellen
  float dj_fx3_r_[Arrangement::DJ_KANAELE][MAX_BLOCK] = {};
  // Strudel machine W2-G: the stream send share (room, delay) of the tracks of the channel (Arrangement::dj_rack_ausgang), weighted and handed to the mixer by container_fuellen.
  // On the heap (about 512 KB, allocated once in the constructor, not in the callback): inside the Kern object it overflowed the stack of tests that build a Kern as a local.
  struct RackPuffer {
    float l[Arrangement::DJ_KANAELE][2][MAX_BLOCK];
    float r[Arrangement::DJ_KANAELE][2][MAX_BLOCK];
  };
  std::unique_ptr<RackPuffer> dj_rack_;
  int dj_kanal_[Arrangement::DJ_KANAELE];   // mixer index of the DJ channel nr = c + 1: container A..D = deck/1, deck/2, pad/1, pad/2 (K5, interim); every entry is set in the constructor (core.cpp), -1 = none
  // K5: true when a DJ pair was handed to this sub-block for the DJ output whose container input is the mixer channel of deck `d` (deck/1, deck/2 are containers A, B; deck/3, deck/4 have none)
  bool deck_gereicht(int d) const noexcept {
    for (int c = 0; c < Arrangement::DJ_KANAELE; ++c)
      if (dj_kanal_[c] == d && dj_gereicht_[c]) return true;
    return false;
  }
  // Spec 2026-12-23: the strip of place n (1-based) hears an audio input, or its blend still runs out. Such a strip reports its level like a loaded one.
  bool input_auf_platz(int n) const noexcept { return n >= 1 && n <= PULT_PLACES && (container_art_[n - 1] == CONTAINER_ART_INPUT || container_gi_[n - 1] > 0); }
  bool dj_gereicht_[Arrangement::DJ_KANAELE] = {};      // the pair of channel c was zeroed and handed to Arrangement::dj_ausgang() in this sub-block (the add after the loop boxes uses the same answer)
  float links_[MAX_BLOCK];
  float rechts_[MAX_BLOCK];
  float cue_l_[MAX_BLOCK];
  float cue_r_[MAX_BLOCK];
  // Scheibe 31
  std::unique_ptr<DeckWerk> decks_;
  LaderRinge* lader_ = nullptr;
  // Ohr T14: DeckModellImpl braucht die Referenz auf decks_ (oben), darum erst hier angelegt, aber vor sw_ im
  // Konstruktor gefüllt (Zuweisung im Rumpf, nicht in der Init-Liste: decks_ existiert als leerer unique_ptr schon).
  std::unique_ptr<DeckModellImpl> deck_modell_;
  SchussWerk schuss_;   // task 16: the pad shots (schuss.cpp)
  const KisteListe* kiste_ = nullptr;           // task 19: the crate list (owned by the net thread's allocation, handed over in Befehl::KISTE)
  const KisteListe* kiste_alt_offen_ = nullptr;  // task 19: a replaced list the full event ring did not take yet
  int kiste_index_ = 0;                         // task 19: the selected entry
  int64_t kiste_id_ = 0;                        // task 19: ids of the loads the key starts (negative, never an id of a sender)
  std::unique_ptr<cypherdj::stellwerk::PrueferI3> pruefer_i3_;
  float ziel_lufs_ = -16.0f;
  float hoerbar_db_ = -26.0f;
  // Scheibe 35: MIDI eines Zyklus roh (Bytes und Versatz), übersetzt in hand_zyklus()
  struct MidiRoh {
    uint8_t d[3];
    uint8_t groesse;
    uint32_t versatz;
    uint8_t port;   // midi_ein_roh_ only: 0-based midi_ein index
  };
  MidiRoh midi_[MAX_MIDI];
  int n_midi_ = 0;
  MidiRoh midi_ein_roh_[MAX_MIDI];  // I08: Ereignisse dieses Zyklus aller Ports, nach versatz geordnet, gestempelt in midi_ein_stempeln()
  int n_midi_ein_ = 0;
  uint64_t note_gehalten_[MIDI_EIN_PORTS][2] = {};   // plan 2 task 5: keys reported on by /e/note and not yet off, per midi_ein port (note_melden, port loss)
  Pedal pedal_;   // sustain pedal (CC64) of the live keys: one state for every midi_ein place, used only inside midi_ein_stempeln (spielhilfe.h)
  std::atomic<bool> midi_ein_extern_{false};
  void midi_ein_stempeln(int n) noexcept;
  // S19: effect of one translated action, shared by hand_zyklus (slot 0) and midi_ein_stempeln (slots 1..8)
  // quelle: 0 hand_in (slot 0), 1..8 midi_ein_1..8 (the mapping the action's entry index belongs to)
  void hand_aktion(const HandAktion& a, uint64_t* mit, uint64_t* ohne, int quelle);
  // Learn page targets task 1 (§5.8 /e/seitenziel): a deck action the core does not run (everything but play and cue), and (task 4) every
  // page target modul/<...> (a knob coalesced to its last value per cycle), is buffered here during
  // the cycle and reported once at the end of hand_zyklus / midi_ein_stempeln. Fixed member array, no allocation; a fuller buffer drops and counts.
  struct SeiteMeldung {
    int64_t sample;
    int32_t wert;
    int16_t eintrag;
    uint8_t quelle;
    uint8_t stetig;
  };
  static constexpr int SEITE_JE_ZYKLUS = 16;
  SeiteMeldung seite_[SEITE_JE_ZYKLUS] = {};
  int n_seite_ = 0;
  uint64_t seite_verworfen_ = 0;
  bool seite_merken(int quelle, int16_t eintrag, int32_t wert, int64_t sample, bool stetig) noexcept;
  void seite_melden() noexcept;
  const hand::Mapping* seite_mapping(int quelle) const noexcept;   // task 4: the mapping of a page target's source, null when none
  // Control macros (§7.2 steuermakro/<n>): a knob move is buffered per cycle (one slot per source and entry, the last value and sample win)
  // and fanned out once at the end of hand_zyklus / midi_ein_stempeln into one hand griff per target. Fixed member array, no allocation.
  struct MakroMeldung {
    int64_t sample;
    float x;
    int16_t eintrag;
    uint8_t quelle;
  };
  static constexpr int MAKRO_JE_ZYKLUS = 16;
  MakroMeldung makro_[MAKRO_JE_ZYKLUS] = {};
  int n_makro_ = 0;
  uint64_t makro_verworfen_ = 0;
  uint64_t makro_griffe_ = 0;
  bool makro_merken(int quelle, int16_t eintrag, float x, int64_t sample) noexcept;
  void makro_ausfuehren() noexcept;
  HandEin hand_ein_;
  const hand::Mapping* mapping_ = nullptr;
  const hand::Mapping* lern_mapping_[MIDI_EIN_PORTS] = {};
  // Keys of a learn table (art taste: they act on press and release) that are down on a midi_ein port, one bit per (port, note or CC, channel, number).
  // A port that goes away releases each of them like a real release: a held throw, dub key or hold switch does not stay on.
  uint64_t lern_gehalten_[MIDI_EIN_PORTS][2][16][2] = {};
  void lern_taste_merken(int port, const uint8_t* d) noexcept;
  void lern_port_weg(int port, int n) noexcept;
  void lern_ein(int port, const uint8_t* d, size_t groesse, uint32_t versatz, int n) noexcept;   // one message of a port through its learn table
  uint64_t lern_ereignisse_ = 0;
  uint64_t lern_ohne_wirkung_ = 0;
  // S19 capture: armed by Befehl LERNEN; the first CC on any midi_ein port is consumed and reported as GELERNT. The deadline is a
  // countdown in samples (not a sample stamp): /k/set/neu resets sample_ but must not restart or stop it.
  static constexpr int64_t LERN_FRIST = 20 * 48000;
  bool lern_an_ = false, lern_tasten_ = false;   // lern_tasten_: armed for a pad or button (an 2), not for a knob
  int64_t lern_id_ = 0, lern_rest_ = 0;
  void lern_melden(int quelle, const uint8_t* d, uint32_t versatz) noexcept;
  void note_melden(int port, uint8_t ton, uint8_t vel, uint32_t versatz) noexcept;
  // Live capture K2 (§4.7 /k/live/pads, §5.8 /e/pad): the pad map per (port, channel) and the note book of the held pad hits, per (port, channel, ton): the track and the note its On went to,
  // so the Off finds it after a map change. Callback thread only; the book is 8 * 16 * 128 * 2 bytes.
  struct PadKarte {
    uint8_t n = 0;
    uint8_t ton[PAD_KARTE_MAX] = {}, spur[PAD_KARTE_MAX] = {}, ton_ziel[PAD_KARTE_MAX] = {};
  };
  struct PadBuch {
    uint8_t spur = 0;   // 0 = no pad hit held; else the track 1..128, or PAD_SPUR_STROM + stream (a kit pad; ton_ziel is then the pad note 0..255)
    uint8_t ton_ziel = 0;
  };
  PadKarte pad_karte_[MIDI_EIN_PORTS][16];
  PadBuch pad_buch_[MIDI_EIN_PORTS][16][128];
  bool pad_treffer(int port, int kanal, uint8_t ton, uint8_t vel, int64_t z, uint32_t versatz, bool gelernt) noexcept;   // a pad hit (true) is played, reported and consumed here
  void pad_melden(int port, int kanal, uint8_t ton, uint8_t vel, int spur, uint8_t ton_ziel, uint32_t versatz) noexcept;
  void pad_port_weg(int port) noexcept;   // the port went away: an off and /e/pad vel 0 for every held pad hit of it
  void note_port_weg(int port) noexcept;   // the port went away: an off for every key still reported on   // plan 2 task 5: /e/note for one played key
  uint64_t hand_ohne_wirkung_ = 0;
  uint64_t hand_ueberlauf_ = 0;
  uint64_t hand_ereignisse_ = 0;
  std::atomic<bool> neu_verbunden_{false};
};

}  // namespace cdj
