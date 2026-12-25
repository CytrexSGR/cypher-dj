// Mixer des Kerns als Zuweisungstabelle (INTERFACES.md §1.5, §1.6; ADR 008 Entscheidung 1 bis 3; A17; ARCHITECTURE
// §13 Frage 5, Antwort „5 ok“: jeder Kanal auf den Master oder einen von vier Gruppenbussen, vier Sends je Kanal).
// Scheibe 25.
//
//   Quelle k (deck/1..4, erz/1..8, pad/1..2): Eingang → Kanalzug (cypherdj_dsp, Scheibe 04: Trim, LR8 mit Kill,
//   Filter, Abgriff, Fader, Sends) → Ziel aus <k>/ziel: 0 = Master mit dem Crossfader-Gewicht der Seite <k>/xseite,
//   1..4 = Eingang von bus/<n>. Ein Zielwechsel blendet über 10 ms (480 Samples, S-Kurve 3u² − 2u³).
//   Bus b (bus/1..4): Eingang (Summe seiner Quellen) → voller Kanalzug → Master mit dem Crossfader-Gewicht seiner Seite.
//   Sends 1..4 nach dem Fader in die Summen fx/1..4. Wirksam sind Send 2 and the sends with a graph: fx/2 ist der Hall,
//   fx/2/rueckweg führt ihn in die Master-Summe (K2 Slice 2); an effect graph on fx/3 or fx/4 (S6, setze_send_graph) processes
//   that bus and its output joins the master sum scaled by fx/3/rueckweg, fx/4/rueckweg; fx/1 hat keine Wirkung.
//   PFL: Abgriff nach Filter, vor dem Fader (ADR 008 Punkt 3) jedes Kanals mit <k>/pfl = 1 in die PFL-Summe.
//   Master: Summe + Master-Eingang (Prüfklick Z1, „in die Summe vor dem Limiter“) → master/pegel.
//   Cue: (PFL + master/pfl · Master) · 0,5·(1 − cue/mix) + Master · 0,5·(1 + cue/mix); bei cue/split links (L+R)/2 davon, rechts (L+R)/2 des
//   Masters (Mixxx enginemixer.cpp Z. 394 f. und 830 bis 840, Dossier 04 §3.1); dann cue/pegel. Limiter mit Vorhalt
//   und derselbe Vorhalt im Cue kommen mit Scheibe 43.
//   Crossfader: Mixxx „additiv“ mit Exponent 1 (enginexfader.cpp, kTransformDefault): Seite A = 1 − max(0, x),
//   Seite B = 1 − max(0, −x), „durch“ = 1 (Dossier 04 §3.4).
//
// Werte kommen je Sample aus dem Stellwerk (Scheibe 11) über verlauf(); ohne Verlauf gilt der letzte Wert. Die Vorgaben
// nimmt der Mixer aus der Regler-Tabelle des Stellwerks (eine Quelle der Wahrheit für §1.5).
// Echtzeit: verlauf(), eingang_*(), master_eingang_*() und verarbeite() allokieren nicht, sperren nicht, werfen nicht.
// Konstruktor und setze_sofort() nur außerhalb des Callbacks (Start, Neustart-Zustand).
#pragma once

#include "cypherdj/comp.h"
#include "cypherdj/stream_comp.h"
#include "cypherdj/filled.h"
#include "cypherdj/pult_table.h"
#include <array>
#include <cmath>
#include <cstdint>
#include <memory>
#include <atomic>

#include <cypherdj/dsp/gate.h>
#include <cypherdj/dsp/channel_limiter.h>
#include <cypherdj/dsp/multiband.h>
#include <cypherdj/dsp/spectrum.h>
#include <cypherdj/dsp/channel_strip.h>
#include <cypherdj/dsp/master_limiter.h>
#include <cypherdj/dsp/utility.h>

#include "cypherdj/beatfx.h"
#include "cypherdj/chain.h"
#include "cypherdj/duck.h"
#include "cypherdj/reverb.h"
#include "cypherdj/glue.h"
#include "cypherdj/mixer_tool.h"
#include "cypherdj/voice.h"
#include "cypherdj/signalbox/controls.h"

struct CypherBk;

namespace cdj {
class HallPool;
}

namespace cdj {

// Container core K9 / one source: the mixer order is the mix_index rule of djk/contract/pult.json: the places from index 0, then the busses
// (pult_table.h: mix_index_of_place, mix_index_of_bus, place_of_mix_index, bus_of_mix_index). Today places A..D = 0..3, bus/1..4 = 4..7.
static_assert(PULT_PLACES < 32, "recorder tap masks (setze_mitschnitt_abgriffe) are 32 bits wide");
constexpr int MIX_QUELLEN = PULT_PLACES;                     // the places (mixer indices 0 .. MIX_QUELLEN - 1)
constexpr int MIX_BUSSE = PULT_BUSSE;                        // the busses (mixer indices MIX_QUELLEN .. MIX_KANAELE - 1)
constexpr int MIX_KANAELE = PULT_MIX_BUS_FIRST + PULT_BUSSE;
// The hidden production strip (K3, D-K5) is no console channel: it sits behind the eight channels at index MIX_KANAELE and exists in the per-strip arrays only (MIX_ZUEGE).
constexpr int MIX_ZUEGE = MIX_KANAELE + 1;
static_assert(PULT_MIX_PLACE_FIRST == 0 && PULT_MIX_BUS_FIRST == MIX_QUELLEN && PULT_MIX_MASTER == MIX_KANAELE,
              "pult.json mix_index: the mixer arrays hold the places from index 0, then the busses; the hidden production strip takes MIX_KANAELE");
constexpr int MIX_BK_SEND_ZEILE = MIX_KANAELE;       // S14: knob matrix row of fx/3 (fx/4 = +1), after the 8 mixer channels
constexpr int MIX_BK_MASTER_ZEILE = MIX_KANAELE + 2;  // knob matrix row of the master insert graph (master/bk/1..64), after fx/3 and fx/4
// Effect chains (chain.h): a chain per place strip (chain strips 0..PULT_PLACES-1) and one for the DJ master (CHAIN_MASTER). Slot 1 of a chain keeps the
// knob row of the strip (or MIX_BK_MASTER_ZEILE), slots 2.. have their own rows behind it.
constexpr int MIX_CHAINS = CHAIN_STRIPS;
constexpr int MIX_BK_CHAIN_ZEILE = MIX_KANAELE + 3;
constexpr int MIX_BK_ZEILEN = MIX_BK_CHAIN_ZEILE + MIX_CHAINS * (CHAIN_SLOTS - 1);   // rows of the knob matrix bk_wert_ (core.h): channels, fx/3, fx/4, master, chain slots 2..
constexpr int chain_knob_row(int strip, int slot) noexcept {   // slot 0-based
  return slot == 0 ? (strip < PULT_PLACES ? strip : MIX_BK_MASTER_ZEILE) : MIX_BK_CHAIN_ZEILE + strip * (CHAIN_SLOTS - 1) + slot - 1;
}
constexpr int MIX_BLOCK = cypherdj::dsp::kMaxFrames;  // größter Block je verarbeite() (1024)
constexpr int HALL_RUHE_MAX = 1 << 20;             // Sättigung des Stillezählers im Hall (mixer.cpp)
constexpr float KLEBER_AUS_DB = 60.0f;                   // master/kleber = 0: Schwelle des Summen-Kompressors unerreichbar hoch
constexpr int MIX_ZIEL_BLENDE = 480;               // §1.5 <k>/ziel: 10-ms-Blende bei 48 kHz
// Container core K3 (F3): the stream distributors the sidechain duck acts on (the former erz/2 and erz/3 strips: bass and melody), 1-based.
inline constexpr const int (&DUCK_STROEME)[PULT_HOST_STREAMS_N] = PULT_HOST_STREAMS;   // the duck acts on the instrument host streams of pult.json (bass and melody)
constexpr int mix_send_of_stream_send(int s) noexcept { return member_of_path(PultEntity::send, PULT_STREAM_SEND_TARGET[s]) - 1; }   // mixer send index (0-based) of stream send s (pult.json streams.send_targets); compile time only
inline constexpr std::array<int, PULT_STREAM_SENDS> MIX_SEND_OF_STREAM_SEND = [] { std::array<int, PULT_STREAM_SENDS> a{}; for (int s = 0; s < PULT_STREAM_SENDS; ++s) a[s] = mix_send_of_stream_send(s); return a; }();   // the same index as a table: run-time code (audio thread) indexes it, no string work per block
constexpr int stream_send_of_mix_send(int send) noexcept { for (int s = 0; s < PULT_STREAM_SENDS; ++s) if (MIX_SEND_OF_STREAM_SEND[s] == send) return s; return -1; }

// Was ein Regler des Stellwerks im Mixer bewirkt (die Zuweisungstabelle).
enum class MixRolle : uint8_t {
  ohne,       // nicht im Mixer: deck/<n>/transport (nur Halter)
  spaeter,    // gehört einer späteren Scheibe: stem/* (31), fx/* (47)
  kanalzug,   // Trim, EQ, Kill, Filter, Fader, Sends: der Kanalzug des Kanals
  ziel, xseite, pfl,                                     // je Kanal
  xfader, master_pegel, cue_mix, cue_pegel, cue_split,   // global
  duck_tiefe, duck_release,                              // K2 Sidechain: erz/2 und erz/3 unter dem Kick
  fx_rueckweg,                                           // K2 Slice 2: fx/<n>/rueckweg (nur fx/2 ist der Hall)
  master_kleber,                                         // K2 Slice 3: Schwelle des Summen-Klebers
  master_pfl,                                            // MASTER CUE: Master auf die PFL-Seite des Cue
  color_art, color_param,                                // SOUND COLOR FX (2026-10-11): Art und PARAMETER, global wie am XZ
  color_art_kanal,                                       // <k>/color/art: own colour type of one strip, -1 = follow the global one
  komp,                                                  // Kompressor je Quellkanal (2026-10-11): <k>/komp/<feld>
  werkzeug,                                              // 1.15 A1b: mix-tool rows (gate, utility, multiband, limiter, spectrum source), slots only
  chain_on, chain_mix, chain_order                       // effect chains: <slot>/on, <slot>/mix (kanal = chain strip, feld = slot 0..), <strip>/order
};

struct MixZuweisung {
  MixRolle rolle = MixRolle::ohne;
  int8_t kanal = -1;                                     // Kanal-Index 0..17 oder -1 (global)
  cypherdj::dsp::Regler regler = cypherdj::dsp::Regler::anzahl;  // nur bei MixRolle::kanalzug
  int8_t fx = -1;                                        // nur bei MixRolle::fx_rueckweg: 0..3 für fx/1..4
  int8_t feld = -1;                                      // MixRolle::komp: 0 an, 1 schwelle … 6 mix, 7 sc; MixRolle::werkzeug: field inside the tool
  MixWerkzeug werkzeug = MixWerkzeug::gate;               // only for MixRolle::werkzeug: the tool, feld is the field inside the tool
};

// strom/<n>/komp/<field> (feld 0..7: an ... sc, the order of the rows) as a mixer assignment: MixRolle::komp on the stream's slot after the strips (stream_comp.cpp)
MixZuweisung strom_komp_zuweisung(const char* pfad, int feld) noexcept;

class Mixer {
 public:
  explicit Mixer(const cypherdj::stellwerk::ReglerTabelle& tab);
  // Effect chains (chain.h, INTERFACES section 1.5): CHAIN_SLOTS effect graphs in series on every place strip (behind compressor and gate, before the
  // beat FX insert and the fader) and on the DJ master (the sum, just before the master beat FX). strip = chain strip (chain_names.h), slot 0-based; an
  // index outside goes straight to the free list. Set only in the callback (Stellwerk). Graphs the chain is done with come back over bk_frei (the net
  // thread frees them). setze_kanal_graph / setze_master_graph set slot 0 (slot 1) of a place or of the master.
  static constexpr int MIX_GRAPH_KANAELE = MIX_QUELLEN, MIX_GRAPH_BLENDE = 480, MIX_BK_FREI = 8;
  void setze_chain_graph(int strip, int slot, CypherBk* g, int wait = 0) noexcept;   // wait: chain.h CHAIN_ROWS_WAIT for a load
  // The overload protection has switched the slot off: it is faded out and not computed until its "on" row is on again.
  void chain_shed(int strip, int slot) noexcept { chain_[strip].shed(slot); }
  void setze_kanal_graph(int k, CypherBk* g) noexcept;
  // S6: effect graph on a send return. s = bus index (2 = fx/3, 3 = fx/4); any other s goes straight to the free list.
  void setze_send_graph(int s, CypherBk* g) noexcept;
  void setze_master_graph(CypherBk* g) noexcept { setze_chain_graph(CHAIN_MASTER, 0, g); }
  int bk_frei(CypherBk** aus, int max) noexcept;
  // State of a chain slot for the report and the overload protection (callback thread).
  bool chain_occupied(int strip) const noexcept { return chain_[strip].occupied(); }
  CypherBk* chain_graph(int strip, int slot) const noexcept { return chain_[strip].graph(slot); }
  bool chain_asleep(int strip, int slot) const noexcept { return chain_[strip].asleep(slot); }
  bool chain_leaving(int strip, int slot) const noexcept { return chain_[strip].leaving(slot); }
  float chain_cost(int strip, int slot) const noexcept { return chain_[strip].cost(slot); }   // thread time, share of the period
  bool chain_on(int strip, int slot) const noexcept { return aktuell(chain_on_[strip][slot]) >= 0.5f; }
  float chain_mix(int strip, int slot) const noexcept { return aktuell(chain_mix_[strip][slot]); }
  int chain_order(int strip) const noexcept { return static_cast<int>(aktuell(chain_order_[strip]) + 0.5f); }
  // Time of all chain slots since the last call, in ns (the kern takes it once per cycle).
  int64_t chain_zeit_nehmen() noexcept { const int64_t t = chain_ns_; chain_ns_ = 0; return t; }
  // The chains of several strips at the same time on the pool workers (mixer_chain_pool.cpp); nullptr: one after the other in the callback, bit-equal.
  // Not owned; before the first block, or with the callback stopped.
  void setze_chain_pool(HallPool* p) noexcept { chain_pool_ = p; }
  uint64_t chain_pool_blocks() const noexcept { return chain_pool_blocks_; }   // blocks that handed chains to a worker
  uint64_t chain_pool_units() const noexcept;                                  // chains the workers computed (callback thread, between blocks)
  uint64_t chain_pool_hangs() const noexcept { return chain_pool_hangs_; }     // waits for a worker beyond the limit; each one pauses the way
  static constexpr int64_t CHAIN_POOL_PAUSE = 10 * 48000;
  // Test seam: the least cost of the chains (share of the period) for which the workers are asked.
  void setze_chain_pool_min(float share) noexcept { chain_pool_min_ = share; }
  // Test seam: the clock of the cost reading (default: thread CPU time).
  void setze_chain_clock(int64_t (*clock)() noexcept) noexcept { chain_clock_ = clock; }
  // S5r: Werte der Graph-Regler <kanal>/bk/1..32 (Zeile = Mixer-Kanal), vom Kern geführt; nullptr: keine Meldung (K10).
  // S14: the matrix has MIX_BK_ZEILEN rows: 0..17 the mixer channels, MIX_BK_SEND_ZEILE + s the send returns (fx/3, fx/4).
  void setze_bk_wert(const float (*w)[cypherdj::stellwerk::BK_REGLER_N]) noexcept { bk_wert_ = w; }
  uint32_t bk_verloren() const noexcept { return bk_verloren_; }
  ~Mixer();

  static int kanal_index(const char* name);   // "deck/2" -> 1, "bus/1" -> 14, sonst -1
  static const char* kanal_name(int k);        // 0..17, sonst ""

  const MixZuweisung& zuweisung(int regler) const { return zuw_[regler]; }

  // Ohne Rampe und ohne Blende (Neustart-Zustand): nicht im Callback.
  void setze_sofort(int regler, float wert);
  // Scheibe 25: Güte des DJ-Filters in allen 18 Kanalzügen (kern.toml filter_guete, A27 Weg a); NaN verworfen, sonst
  // auf 0,5 bis 8 geklemmt (DjFilter::setze_guete). Nicht im Callback.
  void setze_filter_guete(double q);
  // Sleep state of silent strips (all 18, kanal()): a strip whose input block is exact zeros and whose every state holder is idle
  // skips its DSP and its route, bit-equal to running it (see Mixer::schlaf_schritt). setze_schlaf(false) is the reference switch
  // (default on; a plain flag the callback thread reads, set between blocks, not during one). schlaeft(k): strip k slept in its last
  // block. schlaf_bloecke(): strip-blocks skipped so far. schlaeft_[] is written and read by the callback thread only (like komp_aktiv);
  // schlaeft() is for that thread and for tests that drive verarbeite() themselves.
  void setze_schlaf(bool an) { schlaf_an_ = an; }
  bool schlaeft(int k) const { return k >= 0 && k < MIX_KANAELE && schlaeft_[k]; }
  uint64_t schlaf_bloecke() const { return schlaf_bloecke_.load(std::memory_order_relaxed); }
  // Absenkung des Kompressors von Quellkanal k (0..13) in dB, 0 wenn aus. Aus jedem Faden lesbar.
  // Läuft der Kompressor von Quellkanal k (komp/an 1 im letzten Block)? Nur im Callback-Faden lesen.
  bool komp_aktiv(int k) const { return k >= 0 && k < MIX_QUELLEN && komp_lief_[k]; }
  float komp_gr_db(int k) const { return (k >= 0 && k < MIX_QUELLEN) ? komp_gr_[k].load(std::memory_order_relaxed) : 0.0f; }
  // T9 (device faces): input and output peak of the channel compressor of source k since the last reading, dBFS (-200 for silence), read AND RESET. The callback thread writes (komp_block)
  // and reads; the atomics keep a reading from another thread well defined, a lost reset would only repeat a peak once.
  float komp_ein_db(int k) { return (k >= 0 && k < MIX_QUELLEN) ? spitze_db(komp_ein_[k]) : -200.0f; }
  float komp_aus_db(int k) { return (k >= 0 && k < MIX_QUELLEN) ? spitze_db(komp_aus_[k]) : -200.0f; }
  // 1.15 A3: is the gate / utility object of channel k in use (called in the last block)? Callback thread only. False means the
  // channel runs the old path and the object is reset.
  bool gate_aktiv(int k) const { return k >= 0 && k < MIX_QUELLEN && gate_lief_[k]; }
  bool util_aktiv(int k) const { return k >= 0 && k < MIX_KANAELE && util_lief_[k]; }
  // 1.15 A4: multiband compressor of bus k (14..17). mb_objekt: the object exists (created in the constructor, buses only); mb_objekte: how
  // many exist; mb_aktiv: it ran in the last block; mb_blende: position of the 480-sample switching crossfade, 0 = dry, 480 = fully in.
  bool mb_objekt(int k) const { return k >= MIX_QUELLEN && k < MIX_KANAELE && mb_[k - MIX_QUELLEN]; }
  int mb_objekte() const {
    int n = 0;
    for (const auto& m : mb_) n += m != nullptr;
    for (const auto& m : mb2_) n += m != nullptr;
    return n;
  }
  bool mb_aktiv(int k) const { return k >= MIX_QUELLEN && k < MIX_KANAELE && mb_lief_[k - MIX_QUELLEN]; }
  // Crossover change by crossfade: a second object per bus (made in the constructor) takes the new crossovers and the dynamics of the active
  // one, both run on the same tap, and the output moves over 480 samples (S-curve). mb_grenze_*: the crossovers of the active object;
  // mb_blenden: crossfades started since the object was made; mb_grenzblende: one is running.
  double mb_grenze_tief_hz(int k) const { return mb_objekt(k) ? mb_akt(k - MIX_QUELLEN)->grenze_tief_hz() : 0.0; }
  double mb_grenze_hoch_hz(int k) const { return mb_objekt(k) ? mb_akt(k - MIX_QUELLEN)->grenze_hoch_hz() : 0.0; }
  unsigned mb_blenden(int k) const { return (k >= MIX_QUELLEN && k < MIX_KANAELE) ? mb_blenden_[k - MIX_QUELLEN] : 0u; }
  bool mb_grenzblende(int k) const { return k >= MIX_QUELLEN && k < MIX_KANAELE && mb_gb_an_[k - MIX_QUELLEN]; }
  // Automatic make-up of the multiband bands (dsp::MbBandEinstellung::aufholen_auto). On by default and not a controller row: a compressed band
  // keeps its level. Tests switch it off to read the reduction from the output level (the make-up would cancel it); call before the blocks run.
  void mb_ausgleich_automatisch(bool an) { mb_auto_ = an; }
  int mb_blende(int k) const { return (k >= MIX_QUELLEN && k < MIX_KANAELE) ? mb_pos_[k - MIX_QUELLEN] : 0; }
  // Test: does the slot of this controller still hold a per-sample course (set by verlauf(), cleared at the end of verarbeite())?
  bool verlauf_offen(int regler) const {
    const Wert* w = const_cast<Mixer*>(this)->wert_von(regler);
    return w && w->vl;
  }
  // Verlauf je Sample für den nächsten verarbeite()-Aufruf (Stellwerk-Aenderung, gültig bis dahin).
  void verlauf(int regler, const float* werte);

  // Eingänge für den nächsten verarbeite()-Aufruf; verarbeite() leert sie danach wieder. Aufrufer addieren (+=).
  // K2: Kick-Ereignis → Duck auf erz/2, erz/3; versatz = Samples ab dem Anfang des nächsten verarbeite()
  void duck_ausloesen(int64_t versatz) { duck_.ausloesen(versatz); }
  // Container core K3 (F3): the duck acts on the source buffers of stage 1, not on a mixer strip. l/r are the 16 stream buffers (index = stream - 1), `stroeme` the
  // 1-based streams to duck (DUCK_STROEME), n the frame count of this sub-block. Once per sub-block, after duck_ausloesen and BEFORE the streams are handed on.
  void duck_quellen(float* const* l, float* const* r, const int* stroeme, int ns, int n) noexcept;
  // Live stream compressor (stream_comp.h): runs the compressors of the streams that are switched on in place over the 16 stream buffers (n samples each), once per sub-block after the duck.
  // Nothing is touched while every strom/<n>/komp/an is 0 and the fades are over. strom_komp_gr_db(s): gain reduction of stream s + 1 in dB (0 when off), any thread.
  void strom_stufen(float* const* l, float* const* r, int n) noexcept;
  float strom_komp_gr_db(int s) const noexcept { return strom_komp_ ? strom_komp_->gr_db(s) : 0.0f; }
  bool strom_komp_lief(int s) const noexcept { return strom_komp_ && strom_komp_->lief(s); }
  // Stage levels of stream s + 1 (input and output peak since the last reading, dBFS, -200 for silence), read AND RESET; callback thread, like komp_ein_db.
  float strom_komp_ein_db(int s) noexcept { return strom_komp_ ? strom_komp_->ein_db(s) : -200.0f; }
  float strom_komp_aus_db(int s) noexcept { return strom_komp_ ? strom_komp_->aus_db(s) : -200.0f; }
  // Container core K3 (F3): the previewer service. The preview pair goes into the PFL sum only (never master, bus, send or beat FX), raw: no strip.
  void vorhoer_eingang(const float* l, const float* r, int n) noexcept;
  // Container core K3 (F3, D-K5): the production service. The sum of the arrangement goes into a hidden strip that is always neutral (fader 0 dB, every other
  // knob at its default, no row of the control table reaches it) and from there into the master like any strip. n <= MIX_BLOCK.
  void produktion_eingang(const float* l, const float* r, int n) noexcept;
  static constexpr int PRODUKTION_ZUG = MIX_KANAELE;   // mixer index of the hidden production strip (behind the eight console channels, K9)
  float* eingang_l(int k) { return ein_l_[k]; }
  float* eingang_r(int k) { return ein_r_[k]; }
  float* master_eingang_l() { return master_ein_l_; }
  float* master_eingang_r() { return master_ein_r_; }
  // D1 K1 (Spec 2.6): Eingänge des Metronoms. summe_eingang_*: in die Master-Summe nach der Master-FX, VOR Kleber,
  // master/pegel und Limiter (der Prüfklick master_eingang_* liegt dahinter). pfl_eingang_*: in die PFL-Summe vor ihrer
  // Verzögerung um den Limiter-Vorhalt, so hört der Cue den Klick zeitgleich mit dem Master. verarbeite() leert beide.
  float* summe_eingang_l() { return summe_ein_l_; }
  float* summe_eingang_r() { return summe_ein_r_; }
  float* pfl_eingang_l() { return pfl_ein_l_; }
  float* pfl_eingang_r() { return pfl_ein_r_; }
  // Voice channel (voice.h): set before the first block (not in the callback). With eingang 0 (the default) the master
  // is bit-identical to a kern without it. stimme_eingang_*: the voice of the next verarbeite(), the kern copies the
  // input pair ein_<eingang> into it; verarbeite() clears it.
  void stimme_einstellen(const StimmEinstellung& e) { stimme_.einstellen(e); }
  const StimmDucker& stimme() const { return stimme_; }
  float* stimme_eingang_l() { return stimme_ein_l_; }
  float* stimme_eingang_r() { return stimme_ein_r_; }

  // Ein Block, 1 <= n <= MIX_BLOCK. Schreibt Master und Cue (überschreibt die Ziele).
  void verarbeite(int n, float* master_l, float* master_r, float* cue_l, float* cue_r);

  // Recorder taps (Mitschnitt, kanal-export; R-P1/R-P2): the recorders ask for container strips, each strip at up to two points: behind its fader and its inserts, in front of the
  // crossfader and the route (hinter, what /pegel reads), and behind inserts, EQ, kill and filter but in front of the fader (vor). Bit k of a mask = strip k (0..MIX_QUELLEN-1). Each requested
  // tap is copied once per block into its own buffer, however many recordings read it (a sleeping strip copies exact zeros). Real-time safe: two int stores; the buffers are members,
  // nothing is allocated. Set before verarbeite(); 0 = off.
  void setze_mitschnitt_abgriffe(uint32_t hinter, uint32_t vor) noexcept {
    const uint32_t alle = (1u << MIX_QUELLEN) - 1u;
    mt_hinter_ = hinter & alle;
    mt_vor_ = vor & alle;
  }
  const float* mitschnitt_hinter_l(int k) const { return mt_hinter_l_[k]; }
  const float* mitschnitt_hinter_r(int k) const { return mt_hinter_r_[k]; }
  const float* mitschnitt_vor_l(int k) const { return mt_vor_l_[k]; }
  const float* mitschnitt_vor_r(int k) const { return mt_vor_r_[k]; }

  const cypherdj::dsp::Kanalzug& kanalzug(int k) const { return *kz_[k]; }
  float wert(int regler) const;   // letzter Wert eines Mixer-Reglers (nicht Kanalzug): für Tests
  int ziel_ist(int k) const { return ziel_ist_[k]; }
  // Scheibe 25: Master-Limiter aus 14 am Ende des Masters (nach master/pegel), Decke limiter_dbtp (kern.toml §2.1).
  // Der Master ist um limiter_vorhalt() Samples verzögert; um genauso viel verzögert der Mixer die PFL-Summe, damit der
  // Cue den Master so hört wie der Saal (ADR 008 Punkt 3). Der Prüfklick master (Z1) geht am Limiter vorbei (F19).
  void setze_limiter_dbtp(double decke);   // nicht im Callback (legt den Limiter neu an)
  int limiter_vorhalt() const { return limiter_->vorhalt_samples(); }
  // 1.15 A5a (D8): the latency account. L = look-ahead of the four bus limiters in samples (0 = no limiter built, the old paths and
  // bit-identical output). With L > 0 every master-bound path is delayed by exactly L once: each bus by a stereo delay after its strip, the
  // sum of the direct sources, the hall return and the send-graph returns by one delay before the master FX (the buses are added behind it),
  // the metronome by its own delay, and the PFL by vh + L. ONLY WHILE THE CALLBACK IS STOPPED / BEFORE THE FIRST BLOCK (it is not real-time safe: a
  // change clears all delay lines and the PFL ring, which is an audible gap of up to vh + L). Clamped to 0..kMaxLatenz. The same value again is a no-op
  // (nothing is cleared, the audio goes on bit for bit).
  // Documented residuals: a bus's own sends are taken before its delay (they still arrive aligned with its dry part, the hall return is in
  // the delayed sum) and the test click master_eingang_* (behind the limiter by design) is now L samples earlier than any other path.
  static constexpr int KANAL_LATENZ_MAX = cypherdj::dsp::KanalLimiter::kMaxLatenz;
  void setze_kanal_latenz(int samples);
  int kanal_latenz() const { return kanal_latenz_; }
  static constexpr int pfl_ring_groesse() { return PFL_RING; }   // test: the ring is sized for the worst case kMaxVorhalt + 1 + kMaxLatenz
  float limiter_absenkung_db() { return limiter_->groesste_absenkung_db(); }  // seit dem letzten Aufruf, <= 0
  // Scheibe 35 (Vorgriff aus 43, §5.6 /pegel): Abtast-Spitze in linear seit dem letzten Aufruf, je Deck nach dem Fader
  // (Kanal 0..3), master (PEGEL_MASTER, nach Limiter und Prüfklick, wie im Ring) und cue (PEGEL_CUE); setzt auf 0 zurück.
  static constexpr int PEGEL_MASTER = MIX_KANAELE, PEGEL_CUE = MIX_KANAELE + 1;
  float spitze_lesen(int k) { const float v = spitze_[k]; spitze_[k] = 0.0f; return v; }
  // AUFTRAG 2026-09-28: zwei Beat-FX-Einheiten (einheit 0 = FX1, 1 = FX2). Je Einheit eine Instanz je zuweisbarem
  // Kanal (deck/1, deck/2, erz/1..3, pad/1, pad/2) und eine für die Master-Summe (kanal = FX_MASTER, vor master/pegel). Zuweisung ist unabhängig je Kanal und
  // Einheit, mehrere Kanäle dürfen an derselben Einheit hängen; an einem Kanal mit beiden Zuweisungen läuft FX1 vor
  // FX2 (seriell, wie an der S8). Nur param1 wirkt im DSP (an BeatFx::setze weitergereicht); param2/param3 werden
  // gespeichert und gemeldet, aber nicht verarbeitet (S8-Vertragskompatibilität).
  static constexpr int FX_EINHEITEN = 2;
  static constexpr int FX_ZIELE = MIX_QUELLEN;   // K9: the beat FX act on the containers A..D, the target index is the container index
  static constexpr int FX_MASTER = -2, FX_KEIN = -1;
  static int fx_ziel_index(int kanal) noexcept;   // mixer channel index -> container index 0..3, else -1
  // FX3 (unit index 2, page unit 3): an insert on the GROUP of assigned source channels, carrying the effect graph of fx/3. It is not a
  // BeatFx. fx_zuweisung_setze(FX3_EINHEIT, k, an) takes every source channel k (0..MIX_QUELLEN-1; master and buses are ignored). What an
  // assigned channel k adds to the master sum (after its fader AND its crossfader weight, only while its target <k>/ziel is the master)
  // goes into the input of the fx/3 bus INSTEAD of the master sum; the graph of fx/3 processes that bus (together with the post-fader sends
  // 3 of all channels) and its return joins the master sum scaled by fx/3/rueckweg, exactly as without FX3. Idle graph (passes dry) = not
  // assigned, within float rounding; no graph on fx/3 = the master path (never silent). Assigning or releasing a channel blends over
  // MIX_ZIEL_BLENDE samples (S-curve, like a <k>/ziel change), continuing from the weight reached when a blend is interrupted. A channel
  // that leaves FX3 stops feeding the bus; the graph keeps running on the bus, so its tail rings out.
  static constexpr int FX3_EINHEIT = 2;
  void fx3_zuweisung_setze(int kanal, bool an) noexcept;
  bool fx3_zugewiesen(int kanal) const noexcept { return kanal >= 0 && kanal < MIX_QUELLEN && fx3_zuw_[kanal]; }
  void fx_einheit_setze(int einheit, int art, double beats, float wet, float param1, double param2, double param3,
                        bool an) noexcept;
  void fx_zuweisung_setze(int einheit, int kanal, bool an) noexcept;
  bool fx_zugewiesen(int einheit, int kanal) const noexcept;      // für Tests
  const BeatFx& beatfx(int einheit, int kanal) const noexcept;    // für Tests
  void fx_takt(double beat0, double bps) noexcept { fx_beat0_ = beat0; fx_bps_ = bps; }
  // Loop lane strip K2: the colour art, parameter and samples per beat the mixer hands to its Kanalzug objects (kanal()), so that the core can hand the arrangement tracks the very same values
  int color_art_ganz() const noexcept;
  float color_param_wert() const noexcept { return color_param_.w; }
  double color_samples_pro_beat() const noexcept { return fx_bps_ > 0.0 ? 1.0 / fx_bps_ : 0.0; }
  // Loop lane strip K4: the diverted FX 3 share of the arrangement tracks of container k (0..MIX_QUELLEN-1). The core writes the share, already weighted by the container module weight, into
  // arr_fx3_eingang_l/r(k) and marks it; the strip then applies ITS fader (the very gain of the main path, per sample) and the crossfader weight and adds the result into the fx/3 bus input while a graph sits
  // on fx/3, else into the master sum (never silent). A strip that is not on the master (group bus target) gets the share into that bus input. The mark is cleared by kanal(k).
  float* arr_fx3_eingang_l(int k) noexcept { return arr3_l_[k]; }
  float* arr_fx3_eingang_r(int k) noexcept { return arr3_r_[k]; }
  void arr_fx3_markiere(int k) noexcept { if (k >= 0 && k < MIX_QUELLEN) arr3_da_[k] = true; }
  bool fx3_graph_da() const noexcept { return send_bk_[0] != nullptr || send_blende_[0] > 0; }   // a graph sits on fx/3 (or its blend is still open): the slot test of route()
  // Strudel machine W2-G (ADR 024, Sends): the stream send share of container strip k (0..MIX_QUELLEN-1) for send s (0 = fx/3 room, 1 = fx/4 delay). The core writes the share, already weighted by the
  // track strips and the container module weight, into rack_send_eingang_l/r(k, s) and marks it; the strip then applies its trim and fader (one product, per sample) and its crossfader weight (1 on a
  // group bus target) and adds the result into the send bus input while a graph sits on that bus (or its blend is open), else DROPS it: a bus without a graph is silent, there is no fallback to the master sum.
  // A marked strip does not fall asleep. The mark is cleared by kanal(k).
  float* rack_send_eingang_l(int k, int s) noexcept { return rack_l_[k][s]; }
  float* rack_send_eingang_r(int k, int s) noexcept { return rack_r_[k][s]; }
  void rack_send_markiere(int k, int s) noexcept { if (k >= 0 && k < MIX_QUELLEN && s >= 0 && s < 2) rack_da_[k][s] = true; }
  bool send_graph_da(int s) const noexcept { return send_bk_[s] != nullptr || send_blende_[s] > 0; }   // a graph sits on fx/3 + s (or its blend is still open)
  int hall_ruhe() const { return hall_ruhe_; }
  // Audit F01: Blöcke, in denen Summe oder PFL nicht endlich war (Zustände geleert, Block still)
  int64_t nan_treffer() const { return nan_treffer_; }           // Test: Stillezähler des Halls (nur wach gezählt, gesättigt)
  const float* fx_l(int s) const { return fx_l_[s]; }   // Send-Summe fx/1..4 des letzten Blocks (0..3)
  const float* fx_r(int s) const { return fx_r_[s]; }   // right channel of the same send sums (S6 test)
  // Ohr (§6.2): Master-Summe des letzten Blocks vor master/pegel und Limiter (gleiche Stufe wie ein Kanal bei Fader 0).
  const float* master_summe_l() const { return sum_l_; }
  // K2 Slice 3: die Summe, die in master/pegel und Limiter geht: nach dem Kleber (Test). Der Ohr-Abgriff bleibt davor.
  const float* summe_nach_kleber_l() const { return nk_pl_; }
  const float* summe_nach_kleber_r() const { return nk_pr_; }
  const float* master_summe_r() const { return sum_r_; }
  // Ohr T17 (§4.10 /k/fx/routing): wo der Beat-FX in den Kanalzügen sitzt, für beide Einheiten und alle Kanäle.
  // POST_FADER (Vorgabe): nach dem Fader, PFL und Mess-Abgriff hören ihn nicht. INSERT: vor dem Fader (Kanalzug geteilt,
  // FX1 vor FX2 auf dem Abgriff), PFL und Hüllkurven-Ring hören ihn. Master-FX bleibt, wie er ist. Der Wechsel ist eine
  // Blende: alle Kanal-Einheiten gleiten Wet und Eingang auf 0 (BeatFx::pause), am Nullpunkt wird der Weg getauscht (die
  // Leitungen sind dann geleert) und sie gleiten zurück (BeatFx::weiter). fx_routing_setze am Blockanfang, nicht allokierend.
  static constexpr int ROUTING_POST_FADER = 0, ROUTING_INSERT = 1;
  void fx_routing_setze(int routing) noexcept;
  int fx_routing() const noexcept { return routing_; }              // der Weg, der gerade klingt
  // 1.15 A5b: the channel limiter on bus/1..4. vorhalt_ms 0 (the default, kern.toml kanal_limiter_vorhalt_ms) builds nothing: L = 0, the
  // bit-identical old paths, the lim/* rows do nothing. 0.1 .. 20 builds the four KanalLimiter objects here (never in the callback) and sets the
  // latency account to their latency_samples() (+ 12 with echtspitze): the buses then run through the limiter (lim/an 1) or an equal-latency
  // delay (lim/an 0), crossfading between the two over 480 samples (D7). ONLY WHILE THE CALLBACK IS STOPPED / BEFORE THE FIRST BLOCK, like
  // setze_kanal_latenz (a changed latency clears the lines and the PFL ring).
  void setze_kanal_limiter(double vorhalt_ms, bool echtspitze);
  bool kanal_limiter_gebaut() const { return lim_[0] != nullptr; }
  // Gain reduction of the limiter of bus 0..3 (= bus/1..4) over the last block, positive dB. 0 when no limiter is built, lim/an is 0, or the bus
  // is out of range (no indexing). Callable from another thread (a relaxed atomic).
  float kanal_limiter_reduktion_db(int bus) const;
  // 1.15 A5c: is the limiter of channel k (a bus, 14..17) in use, i.e. built and it ran in the last block (lim/an on, or its crossfade out still open)?
  // Callback thread only, like gate_aktiv / mb_aktiv. Range rule: k outside the buses gives false before the bus index is computed (no indexing).
  bool kanal_limiter_aktiv(int k) const { return k >= MIX_QUELLEN && k < MIX_KANAELE && lim_[k - MIX_QUELLEN] != nullptr && lim_lief_[k - MIX_QUELLEN]; }

  // 1.15 A6: gain-reduction meters for /zustand/mix (D10). Positive dB (>= 0), 0 when the tool is off or not running. Callback thread only
  // (they read the DSP objects the same thread just ran, like komp_aktiv). Range contract: an index outside the tool's own range gives 0
  // and reads nothing.
  float gate_reduktion_db(int k) const {   // source channels 0..13 with a gate object (erz/8 has none); the gate must have run in the last block
    if (k < 0 || k >= MIX_QUELLEN || !gate_lief_[k] || !gate_[k]) return 0.0f;
    const float g = gate_[k]->gain_db();   // <= 0, kStummDb (-200) when closed completely
    return g < 0.0f ? -g : 0.0f;   // NaN fails the comparison: 0
  }
  float mb_reduktion_db(int bus, int band) const {   // bus 0..3 (= channel 14..17), band 0..2 = low / mid / high
    if (bus < 0 || bus >= MIX_BUSSE || band < 0 || band > 2 || !mb_lief_[bus] || !mb_akt(bus)) return 0.0f;
    const int bb = band;
    const float g = mb_akt(bus)->aktuelle_absenkung_db(static_cast<cypherdj::dsp::Band>(bb));   // <= 0, a bypassed band shows 0
    return g < 0.0f ? -g : 0.0f;   // NaN fails the comparison: 0
  }

 private:
  struct Wert {
    float w = 0.0f;
    const float* vl = nullptr;
  };
  static constexpr bool ist_bus(int k) noexcept { return bus_of_mix_index(k) != 0; }   // a bus strip, not the hidden production strip behind the busses
  Wert* wert_von(int regler);
  void kanal(int k, int n);
  enum class Front { asleep, plain, tap };   // kanal_front: the strip sleeps; nothing sits in front of the fader; the tap holds the signal in front of the chain
  Front kanal_front(int k, int n, int fzi, bool extra);
  void fx_kette(int fzi, float* l, float* r, int n) noexcept;   // FX1 vor FX2 seriell auf [n] Samples, in place
  void fx_routing_fortschritt() noexcept;                       // Blockanfang: Wechsel vollenden, wenn alle bei 0 sind
  void route(int k, int n, const float* l, const float* r);

  const cypherdj::stellwerk::ReglerTabelle& tab_;
  int n_regler_ = 0;
  MixZuweisung zuw_[cypherdj::stellwerk::MAX_REGLER];
  std::unique_ptr<cypherdj::dsp::Kanalzug> kz_[MIX_ZUEGE];
  Wert ziel_[MIX_ZUEGE], xseite_[MIX_ZUEGE], pfl_[MIX_ZUEGE];
  Wert xfader_, master_pegel_, cue_mix_, cue_pegel_, cue_split_, duck_tiefe_, duck_release_, master_kleber_, master_pfl_;
  Wert color_art_, color_param_;   // SOUND COLOR FX: je Block in jeden Kanalzug; color_art_ is the default of the strips
  Wert color_art_k_[MIX_ZUEGE];    // own colour type per strip (<k>/color/art), -1 = use color_art_; set to -1 by the constructor (table default)
  Duck duck_;
  Wert fx_rueck_[PULT_SENDS];                                     // fx/1..4/rueckweg (dB); effective: index 1 (hall), 2 and 3 (send graphs, S6)
  std::unique_ptr<Hall> hall_;                           // Cypher Hall: im Konstruktor angelegt, nie im Callback
  // Kompressor je Quellkanal (Plan archiv/vor-aufraeumen-2026-12-07:docs/superpowers/plans/2026-10-11-effekt-sektion.md): zwischen verarbeite_vor und verarbeite_nach
  static constexpr int KOMP_FELDER = 8;                  // an, schwelle, ratio, attack, release, makeup, mix, sc
  std::unique_ptr<Komp> komp_[MIX_QUELLEN];              // im Konstruktor angelegt, nie im Callback
  static_assert(StromKomp::FELDER == KOMP_FELDER, "the stream compressor takes the fields of the strip compressor");
  Wert komp_w_[MIX_QUELLEN + StromKomp::STROEME][KOMP_FELDER];   // the strips, then the 16 streams (strom/<n>/komp/<field>, kanal MIX_QUELLEN + n - 1)
  // 1.15 A1b: slots of the mix-tool controllers (value and per-sample course like the compressor's); A3 reads the gate and utility
  // fields, the multiband and limiter fields follow with their tasks. [channel][wz_versatz(tool) + field], and the one global spectrum source.
  Wert wz_w_[MIX_ZUEGE][WZ_FELDER_JE_KANAL];
  Wert wz_spektrum_kanal_;
  // 1.15 A3: gate (13 live source channels) and utility (those plus the 4 buses); an object exists only where the table has rows
  // for it, created in the constructor, never in the callback. *_lief_: the object ran in the last block and has not
  // been reset since (the bypass is "not called", with leeren() on the way back, D6).
  std::unique_ptr<cypherdj::dsp::Gate> gate_[MIX_QUELLEN];
  std::unique_ptr<cypherdj::dsp::Utility> util_[MIX_ZUEGE];
  bool gate_lief_[MIX_QUELLEN] = {}, util_lief_[MIX_ZUEGE] = {};
  float wz_wert(int k, int pos, int n) const;   // slot [k][pos] as the compressor reads it: w, or vl[n - 1] with a course
  bool util_gefordert(int k, int n, cypherdj::dsp::UtilityParameter& p) const;   // parameters from the slots; true if not all neutral
  void gate_block(int k, int n, bool an);
  // Switching the strip compressor and the gate fades between dry and processed, as long as the switch ramp of a kill (5 ms). Position 0 = dry,
  // STUFE_BLENDE_SAMPLES = fully in; a stage that is on in the first block (restart, stored state) is fully in at once (gelaufen_).
  static constexpr int STUFE_BLENDE_SAMPLES = 240;
  int komp_pos_[MIX_QUELLEN] = {}, gate_pos_[MIX_QUELLEN] = {};
  bool gelaufen_ = false;
  void stufe_blende(int n, bool an, int& pos, float* l, float* r) noexcept;
  // 1.15 A4: multiband compressor on the four buses; objects created in the constructor, never in the callback. mb_lief_: it ran in the last
  // block and has not been reset since; mb_pos_: position of the switching crossfade (0 = dry, MB_BLENDE = fully in). mb_gt_/mb_gh_: the
  // crossovers last handed to the object (coefficients are recomputed only on a change).
  static constexpr int MB_BLENDE_SAMPLES = 480;
  std::unique_ptr<cypherdj::dsp::MultibandKompressor> mb_[MIX_BUSSE], mb2_[MIX_BUSSE];   // mb2_: the second object for the crossover crossfade
  bool mb_wahl_[MIX_BUSSE] = {};         // which of the two is the active one: false mb_, true mb2_
  bool mb_gb_an_[MIX_BUSSE] = {};        // a crossover crossfade is running
  int mb_gpos_[MIX_BUSSE] = {};          // its position, 0..MB_BLENDE_SAMPLES
  int mb_gwarm_[MIX_BUSSE] = {};         // samples left of the warm-up: the new object runs on the live input with empty filters, unheard
  bool mb_gdyn_[MIX_BUSSE] = {};         // the dynamics of the active object were handed over (once, when the warm-up is over)
  static constexpr int MB_WARM_SAMPLES = 960;   // 20 ms: an empty Linkwitz-Riley 8 at 100 Hz has settled to about 1 percent
  static constexpr int MB_WARM_REST = 240;      // 5 ms: the least warm-up left after a small new target during the warm-up (turning a knob)
  static constexpr int MB_WARM_VERLAENGERUNG = 240;   // 5 ms above 100 Hz (25 ms = 1200 samples at 20 Hz, scaled like the warm-up): how far a warm-up may be extended beyond its base length by small targets
  static constexpr int MB_WARM_MAX = 4800;      // 100 ms: cap of the base warm-up for deep crossovers
  static constexpr float MB_WARM_SPRUNG = 0.10f; // a new target within this relative step of the lower crossover goes into the warming-up object in place
  static constexpr float MB_WARM_HZ = 100.0f;   // below this the warm-up grows as 1 / f
  static int mb_warm(float gt, float gh, int basis);
  int mb_gwarm_ges_[MIX_BUSSE] = {};             // samples the current warm-up has run since the last leeren()
  int mb_gbasis_[MIX_BUSSE] = {};                // the base length of this warm-up
  float mb_gat_[MIX_BUSSE] = {}, mb_gah_[MIX_BUSSE] = {};   // the anchor: the crossovers at the last leeren() of the second object
  unsigned mb_blenden_[MIX_BUSSE] = {};
  cypherdj::dsp::MultibandKompressor* mb_akt(int b) const { return mb_wahl_[b] ? mb2_[b].get() : mb_[b].get(); }
  cypherdj::dsp::MultibandKompressor* mb_ruhend(int b) const { return mb_wahl_[b] ? mb_[b].get() : mb2_[b].get(); }
  float mb_b_l_[MIX_BLOCK], mb_b_r_[MIX_BLOCK];   // output of the second object during a crossover crossfade
  bool mb_lief_[MIX_BUSSE] = {};
  int mb_pos_[MIX_BUSSE] = {};
  bool mb_auto_ = true;   // see mb_ausgleich_automatisch
  std::array<float, MIX_BUSSE> mb_gt_ = filled<float, MIX_BUSSE>(-1.0f), mb_gh_ = filled<float, MIX_BUSSE>(-1.0f);
  float mb_tr_l_[MIX_BLOCK], mb_tr_r_[MIX_BLOCK];   // the dry copy during a crossfade
  void mb_block(int k, int n, bool an, float* l, float* r);
  void util_block(int k, int n, const cypherdj::dsp::UtilityParameter& p, bool neutral);
  // 1.15 A5b: channel limiter on the buses (index k - MIX_QUELLEN, only behind k >= MIX_QUELLEN), created by setze_kanal_limiter, never in the
  // callback. The bus runs through bus_verz_ (delay L) always; with lim/an the limiter output crosses over from that delayed dry signal
  // (both have latency L, so the crossfade is time-aligned). lim_warm_: samples left of the warm-up (the limiter runs on the live input
  // unheard until its own delay is full), lim_pos_: crossfade position 0..LIM_BLENDE_SAMPLES (0 = dry, full = limiter), lim_lief_: it ran and
  // has not been reset since (the bypass is "not called", with leeren() on the way back, D6).
  static constexpr int LIM_BLENDE_SAMPLES = 480;
  std::unique_ptr<cypherdj::dsp::KanalLimiter> lim_[MIX_BUSSE];
  bool lim_lief_[MIX_BUSSE] = {};
  int lim_pos_[MIX_BUSSE] = {}, lim_warm_[MIX_BUSSE] = {};
  std::array<float, MIX_BUSSE> lim_decke_ = filled<float, MIX_BUSSE>(NAN), lim_abkl_ = filled<float, MIX_BUSSE>(NAN);   // last values handed to the object
  std::atomic<float> lim_red_[MIX_BUSSE] = {};
  float lim_ein_l_[MIX_BLOCK] = {}, lim_ein_r_[MIX_BLOCK] = {};   // the undelayed bus signal (limiter input)
  float lim_aus_l_[MIX_BLOCK] = {}, lim_aus_r_[MIX_BLOCK] = {};   // limiter output during a crossfade
  void lim_block(int k, int n, bool an, const float* ein_l, const float* ein_r, float* l, float* r);
  void lim_zuruecksetzen(int b) noexcept;
  bool komp_lief_[MIX_QUELLEN] = {};
  static_assert(StromKomp::MAX_BLOCK == MIX_BLOCK, "the stream compressor scratch is one mixer block");
  std::unique_ptr<StromKomp> strom_komp_ = std::make_unique<StromKomp>();   // built with the mixer, never in the callback
  // Sleep state (see schlaf_schritt in mixer.cpp). stumm_[k]: the strip's tap and final output were exact zeros in its last awake block.
  bool schlaf_schritt(int k, int n, bool komp_an, bool gate_an, bool util_an, bool mb_laeuft, bool bk_an, int fzi);
  bool schlaf_an_ = true;
  bool schlaeft_[MIX_ZUEGE] = {};   // callback thread only (written in kanal(), read by schlaeft())
  bool stumm_[MIX_ZUEGE] = {};
  std::atomic<uint64_t> schlaf_bloecke_{0};
  std::atomic<float> komp_gr_[MIX_QUELLEN] = {};        // Absenkung in dB nach dem letzten Block (Anzeige)
  std::atomic<float> komp_ein_[MIX_QUELLEN] = {};       // T9: linear peak at the input of the channel compressor since the last reading
  std::atomic<float> komp_aus_[MIX_QUELLEN] = {};       // T9: the same at its output
  static float spitze_db(std::atomic<float>& a) {
    const float v = a.exchange(0.0f, std::memory_order_relaxed);
    return v > 1e-10f ? 20.0f * std::log10(v) : -200.0f;
  }
  void komp_block(int k, int n, bool an);
  float hall_l_[MIX_BLOCK] = {}, hall_r_[MIX_BLOCK] = {};
  int hall_ruhe_ = 0;                                    // Samples seit dem letzten Block mit Send-Signal
  bool hall_wach_ = false;                               // Hall rechnet erst, wenn ein Send ihn gespeist hat
  float duck_gain_[MIX_BLOCK] = {};
  std::unique_ptr<Kleber> kleber_;                       // K2 Slice 3: Summen-Kleber, im Konstruktor angelegt
  float nk_l_[MIX_BLOCK] = {}, nk_r_[MIX_BLOCK] = {};   // Summe nach Kleber (voll nass): ab hier master/pegel
  const float* nk_pl_ = sum_l_;                         // zeigt auf nk_l_, solange der Kleber rechnet, sonst auf sum_l_ (ohne Kopie)
  const float* nk_pr_ = sum_r_;
  bool kleber_lief_ = false;
  int64_t nan_treffer_ = 0;                              // Audit F01                             // hat seit dem letzten Leeren gerechnet
  int ziel_ist_[MIX_ZUEGE] = {};
  int blende_von_[MIX_ZUEGE] = {};
  int blende_rest_[MIX_ZUEGE] = {};
  float arr3_l_[MIX_QUELLEN][MIX_BLOCK] = {}, arr3_r_[MIX_QUELLEN][MIX_BLOCK] = {};   // loop lane strip K4: the diverted FX 3 share per container strip (input of the fader stage)
  float arr3_aus_l_[MIX_BLOCK] = {}, arr3_aus_r_[MIX_BLOCK] = {};                    // ... and after the fader (one strip at a time)
  bool arr3_da_[MIX_QUELLEN] = {};
  void arr3_route(int k, int n) noexcept;
  float rack_l_[MIX_QUELLEN][2][MIX_BLOCK] = {}, rack_r_[MIX_QUELLEN][2][MIX_BLOCK] = {};   // W2-G: the stream send shares per container strip and send (input of the trim/fader stage)
  float rack_aus_l_[2][MIX_BLOCK] = {}, rack_aus_r_[2][MIX_BLOCK] = {};                      // ... and after it (one strip at a time)
  bool rack_da_[MIX_QUELLEN][2] = {};
  void rack_route(int k, int n) noexcept;
  float mt_hinter_l_[MIX_QUELLEN][MIX_BLOCK] = {}, mt_hinter_r_[MIX_QUELLEN][MIX_BLOCK] = {};   // recorder taps behind the fader (setze_mitschnitt_abgriffe)
  float mt_vor_l_[MIX_QUELLEN][MIX_BLOCK] = {}, mt_vor_r_[MIX_QUELLEN][MIX_BLOCK] = {};         // recorder taps in front of the fader
  uint32_t mt_hinter_ = 0, mt_vor_ = 0;
  float ein_l_[MIX_ZUEGE][MIX_BLOCK] = {};
  float ein_r_[MIX_ZUEGE][MIX_BLOCK] = {};
  float master_ein_l_[MIX_BLOCK] = {}, master_ein_r_[MIX_BLOCK] = {};
  float summe_ein_l_[MIX_BLOCK] = {}, summe_ein_r_[MIX_BLOCK] = {};   // D1 K1: Metronom master
  float pfl_ein_l_[MIX_BLOCK] = {}, pfl_ein_r_[MIX_BLOCK] = {};       // D1 K1: Metronom cue
  float stimme_ein_l_[MIX_BLOCK] = {}, stimme_ein_r_[MIX_BLOCK] = {}; // voice channel (voice.h)
  float stimme_mg_[MIX_BLOCK] = {};                                   // master/pegel per sample for the voice
  StimmDucker stimme_;
  float fx_l_[cypherdj::dsp::kAnzahlSends][MIX_BLOCK] = {}, fx_r_[cypherdj::dsp::kAnzahlSends][MIX_BLOCK] = {};
  float sum_l_[MIX_BLOCK] = {}, sum_r_[MIX_BLOCK] = {};
  float pfl_l_[MIX_BLOCK] = {}, pfl_r_[MIX_BLOCK] = {};
  std::unique_ptr<cypherdj::dsp::MasterLimiter> limiter_;
  // PFL delayed by the limiter look-ahead vh plus the latency account L (ring; vh + L <= kMaxVorhalt + kMaxLatenz)
  static constexpr int PFL_RING = cypherdj::dsp::MasterLimiter::kMaxVorhalt + 1 + KANAL_LATENZ_MAX;
  float pfl_verz_[2][PFL_RING] = {};
  int pfl_verz_pos_ = 0;
  float aus_l_[MIX_BLOCK] = {}, aus_r_[MIX_BLOCK] = {};
  // 1.15 A5a: the latency account. A stereo delay line of up to KANAL_LATENZ_MAX samples (in place, one block at a time).
  struct Leitung {
    float l[KANAL_LATENZ_MAX + 1] = {}, r[KANAL_LATENZ_MAX + 1] = {};
    int pos = 0;
    void leeren() noexcept;
    void block(float* xl, float* xr, int n, int latenz) noexcept;   // 1 <= latenz <= KANAL_LATENZ_MAX
  };
  int kanal_latenz_ = 0;
  Leitung bus_verz_[MIX_BUSSE];            // after the strip of bus/1..4 (index k - MIX_QUELLEN, only for k >= MIX_QUELLEN)
  Leitung summe_verz_, metro_verz_;        // the non-bus part of the master sum; the metronome
  float bus_sum_l_[MIX_BLOCK] = {}, bus_sum_r_[MIX_BLOCK] = {};   // buses route here (not into sum_) while kanal_latenz_ > 0
  bool latenz_nan_ = false;                // a block in front of a delay line was not finite (cleared there): the F01 guard of verarbeite() acts on it
  static bool vor_leitung_endlich(float* l, float* r, int n) noexcept;
  float spitze_[MIX_KANAELE + 2] = {};
  BeatFx fx_kanal_[FX_EINHEITEN][FX_ZIELE];       // Leitungen im BeatFx-Konstruktor, nie im Callback angelegt
  // FX3 state per source channel: wanted assignment, the weight of the share that goes into the fx/3 bus (0..1) and its blend. The blend
  // runs fx3_von_ -> fx3_zuw_ over fx3_rest_ samples (S-curve); fx3_gew_ is the weight at the end of the last block.
  bool fx3_zuw_[MIX_QUELLEN] = {};
  float fx3_gew_[MIX_QUELLEN] = {}, fx3_von_[MIX_QUELLEN] = {};
  int fx3_rest_[MIX_QUELLEN] = {};
  BeatFx fx_master_[FX_EINHEITEN];                // die Summe vor master/pegel
  bool fx_zuw_[FX_EINHEITEN][FX_ZIELE] = {};
  bool fx_master_zuw_[FX_EINHEITEN] = {};
  int32_t fx_art_[FX_EINHEITEN] = {};
  std::array<double, FX_EINHEITEN> fx_beats_ = filled<double, FX_EINHEITEN>(1.0);
  float fx_wet_[FX_EINHEITEN] = {};
  std::array<float, FX_EINHEITEN> fx_param1_ = filled<float, FX_EINHEITEN>(0.5f);
  std::array<double, FX_EINHEITEN> fx_param2_ = filled<double, FX_EINHEITEN>(0.5), fx_param3_ = filled<double, FX_EINHEITEN>(0.5);   // reserved, unused
  bool fx_an_[FX_EINHEITEN] = {};
  double fx_beat0_ = 0.0, fx_bps_ = 128.0 / 60.0 / 48000.0;
  EffectChain chain_[MIX_CHAINS];
  Wert chain_on_[MIX_CHAINS][CHAIN_SLOTS], chain_mix_[MIX_CHAINS][CHAIN_SLOTS], chain_order_[MIX_CHAINS];
  static constexpr int CHAIN_LANES = 4;            // the callback and up to three workers
  ChainScratch chain_scratch_[CHAIN_LANES]{};
  int64_t (*chain_clock_)() noexcept = nullptr;
  int64_t chain_ns_ = 0;
  static float aktuell(const Wert& w) noexcept { return w.vl ? w.vl[0] : w.w; }
  ChainBlock chain_block(int strip, int n) noexcept;
  // Chains on the pool (mixer_chain_pool.cpp). A unit is the chain of one source strip in this block.
  enum : uint32_t { CHAIN_FREE = 0, CHAIN_DONE = 1, CHAIN_TAKEN = 2 };   // CHAIN_TAKEN + lane while a lane computes it
  struct alignas(64) ChainLane { int64_t ns = 0; uint64_t units = 0; };
  HallPool* chain_pool_ = nullptr;
  float chain_pool_min_ = 0.03f;
  uint64_t chain_pool_blocks_ = 0;
  uint64_t chain_pool_hangs_ = 0;
  int64_t chain_pool_pause_ = 0;                   // samples the chains stay in the callback after a worker hung
  int64_t chain_wait_ns_ = 0;                      // wall time this block waited for workers
  int64_t chain_limit_ns_ = 0;                     // a worker that is not done half a block after it was needed has hung
  int chain_n_ = 0;                                // units of this block, 0: none was started ahead
  int chain_list_[MIX_QUELLEN] = {};               // the strips, the dearest first
  bool chain_ahead_[MIX_QUELLEN] = {};             // the front of the strip has run and its chain is a unit
  bool chain_sent_[CHAIN_LANES] = {};              // a job was handed to worker lane - 1 and is not joined yet
  std::atomic<uint32_t> chain_state_[MIX_QUELLEN] = {};
  ChainBlock chain_unit_[MIX_QUELLEN];
  ChainLane chain_lane_[CHAIN_LANES];
  void chains_start(int n) noexcept;
  void chain_finish(int k) noexcept;
  void chains_join() noexcept;
  void chain_wait(int lane) noexcept;
  bool chain_take(int k, int lane) noexcept;
  static void chain_job(void* mixer, int lane);
  static bool chain_release(void* mixer, CypherBk* g) noexcept;   // EffectChain::Owner: into the free list, false when it is full
  static void chain_drop(void* mixer, CypherBk* g) noexcept;
  CypherBk* bk_frei_[MIX_BK_FREI] = {};
  const float (*bk_wert_)[cypherdj::stellwerk::BK_REGLER_N] = nullptr;
  void bk_regler_melden(CypherBk* g, int k) noexcept;
  int n_bk_frei_ = 0;
  uint32_t bk_verloren_ = 0;                     // Ablage voll: Graph verloren (Leck), darf nicht vorkommen
  float bk_alt_l_[MIX_BLOCK], bk_alt_r_[MIX_BLOCK];
  void bk_zur_freigabe(CypherBk* g) noexcept;
  void chain_run(int strip, float* l, float* r, int n) noexcept;
  // One graph slot of a send return: current graph, the graph being blended out, blend samples left.
  struct GraphPlatz {
    CypherBk*& g;
    CypherBk*& alt;
    int& blende;
  };
  void graph_platz_setze(GraphPlatz p, CypherBk* neu) noexcept;   // switch + free logic of a send slot
  // Block logic of a send slot: runs p.g on in -> out, blends from p.alt (or fallback) while p.blende > 0, frees the old graph
  // after the blend, clamps out to +-8 (NaN -> 0). in and out must not overlap (FFI). Sends pass the bus, their own out buffer and a zero
  // fallback (a send return has no dry path). regler_zeile >= 0 reports the knob row of bk_wert_ (S14: MIX_BK_SEND_ZEILE + s =
  // fx/3, fx/4 /bk/1..64), -1 none.
  struct GraphOptionen {
    bool takt = true;      // forward the clock to the graphs
    bool klemme = true;    // output clamp
  };
  void graph_platz_block(GraphPlatz p, const float* in_l, const float* in_r, float* out_l, float* out_r,
                         const float* fb_l, const float* fb_r, int regler_zeile, int n, GraphOptionen opt) noexcept;
  // S6 send slots: index s - 2 (bus 2 = fx/3, bus 3 = fx/4). Separate from the deck arrays on purpose (test_mixer_bk (f)).
  static constexpr int MIX_SENDS_GRAPH = 2;
  CypherBk* send_bk_[MIX_SENDS_GRAPH] = {};
  CypherBk* send_bk_alt_[MIX_SENDS_GRAPH] = {};
  int send_blende_[MIX_SENDS_GRAPH] = {};
  float send_aus_l_[MIX_SENDS_GRAPH][MIX_BLOCK] = {}, send_aus_r_[MIX_SENDS_GRAPH][MIX_BLOCK] = {};
  float send_null_[MIX_BLOCK] = {};   // zero fallback: the dry path of a send return is silence
  void send_rueckweg(int s, int n) noexcept;
  bool send_belegt(int s) const noexcept;   // a channel is assigned to this send return (fx/3: FX3 assignment or blend) or opens its send s+3 (post-fader)
  // Idle gate of a send return (2026-12-16, FX3 after-sound): a graph that holds its own sound (a Remix roll repeating a captured sixteenth, a
  // freeze, a loop at feedback 1) sounded for ever once its input was gone, because the return runs without a wake gate (D5: an echo tail must
  // survive a silent send). Now a return whose bus input has been silent (every sample below MIX_RUECK_SCHWELLE) AND whose knob row did not move
  // for MIX_RUECK_RUHE samples fades out over MIX_RUECK_FADE samples, the graph is reset (buffers empty, knobs stay) and the return sleeps (no
  // graph runs, nothing is added to the sum). A sample on the bus, a moved knob, a new graph or a blend wakes it at once; the graph starts from empty.
  // A decaying tail (hall, echo) is over long before MIX_RUECK_RUHE; one that is still ringing then gets the fade.
  // Live rule (A, 2026-12-16): nothing that is running is taken away. The gate only closes while NO channel is assigned to the return any more
  // (send_belegt); with one assigned (a held roll, the deck stopped) the return runs as before and never goes to sleep.
  static constexpr long MIX_RUECK_RUHE = 4L * 48000;    // 4 s of silent input and still knobs
  static constexpr long MIX_RUECK_FADE = 48000;         // 1 s fade to nothing
  static constexpr long MIX_RUECK_AUF = 240;            // 5 ms to come back when woken while the fade is running
  static constexpr float MIX_RUECK_SCHWELLE = 1e-6f;    // -120 dBFS
  CypherBk* rueck_graph_[MIX_SENDS_GRAPH] = {};         // the graph the idle count belongs to (a new graph starts over)
  long rueck_still_[MIX_SENDS_GRAPH] = {};              // samples of silent input and still knobs, saturated
  float rueck_g_[MIX_SENDS_GRAPH] = {1.0f, 1.0f};       // gate gain 0..1
  bool rueck_zu_[MIX_SENDS_GRAPH] = {};                 // asleep: graph reset, nothing runs
  float rueck_knopf_[MIX_SENDS_GRAPH][cypherdj::stellwerk::BK_REGLER_N] = {};   // knob row of the block before
  int routing_ = ROUTING_POST_FADER, routing_ziel_ = ROUTING_POST_FADER;   // Ohr T17
  bool routing_wechsel_ = false;                                            // Blende läuft (Einheiten pausiert)

  // ---- 1.15 A7b: spectrum path (D11, D12). One analyser with a selectable source. Audio thread: the selector row spektrum/kanal is read at
  // the start of every block, the selected tap is written with schreibe() (channel 1..18 right after kanal(k), 19 the master sum); a change
  // of the selector stores the source and the cut and bumps the generation. Network thread (SpektrumSender in net.h): analysiere() and the
  // other analysis-side methods of spektrum(), after reading the generation. Across threads only the three atomics below and the two atomic
  // getters of the analyser (schreib_position(), verlorene_samples()) may be read; spektrum() itself belongs to the network thread.
 public:
  // const on purpose: the Kern hands out a const Mixer, and the network thread (the analysis side) needs the analyser itself. The thread rules
  // in dsp/spectrum.h apply: the audio thread only writes through the tap inside the Mixer, everything else is the network thread's.
  cypherdj::dsp::SpektrumAnalysator& spektrum() const { return *spek_; }
  // Seqlock (D12). spek_generation() is ODD while the audio thread writes source and cut, EVEN otherwise; a change of the selector steps it by 2.
  // A reader takes an even value, loads source and cut, and takes the generation again: only an unchanged even value proves the pair is whole.
  uint32_t spek_generation() const { return spek_gen_.load(std::memory_order_acquire); }
  int spek_quelle() const { return spek_quelle_.load(std::memory_order_acquire); }          // 0 off, 1..8 strip + 1, 9 master; read between two generation reads
  std::size_t spek_schnitt() const { return spek_schnitt_.load(std::memory_order_acquire); } // write position at that change; read between two generation reads
  // Test seam (null in operation), called by the audio thread inside a change while the generation is odd: stage 0 after the odd bump,
  // stage 1 between the stores of source and cut, stage 2 after both stores, before the even bump. Set it only while no block runs.
  using SpekFensterHaken = void (*)(void* ctx, int stufe);
  void setze_spek_fenster_haken(SpekFensterHaken h, void* ctx) { spek_fenster_haken_ = h; spek_fenster_ctx_ = ctx; }
  static constexpr int SPEK_MASTER = MIX_KANAELE + 1;   // selector value 9 = master sum (1..8 = the strips)

 private:
  std::unique_ptr<cypherdj::dsp::SpektrumAnalysator> spek_ = std::make_unique<cypherdj::dsp::SpektrumAnalysator>(
      cypherdj::dsp::kAbtastrate, SpektrumVorgabe());   // constructed with the mixer, never in the callback
  static cypherdj::dsp::SpektrumEinstellung SpektrumVorgabe();   // 3 bands per octave, centres 1000 Hz x 2^(i/3), i = -16 .. 12 (29 bands)
  std::atomic<uint32_t> spek_gen_{0};
  std::atomic<int> spek_quelle_{0};
  std::atomic<std::size_t> spek_schnitt_{0};
  SpekFensterHaken spek_fenster_haken_ = nullptr;
  void* spek_fenster_ctx_ = nullptr;
  int spek_ist_ = 0;                     // audio thread: the selector value of the last block
  void spek_blockanfang(int n) noexcept;                       // detects a change of spektrum/kanal (call first in verarbeite)
  void spek_abgriff(int k, int n) noexcept;                    // channel tap: right after kanal(k, n)
  void spek_master(int n) noexcept;                            // master tap: master_summe_l()/r() level (after master FX and metronome, before the Kleber), see mixer_spectrum.cpp
};

// Crossfader-Gewicht einer Seite (xseite 0 = A, 1 = durch, 2 = B) bei Stellung x in −1..+1 (Mixxx additiv, Exponent 1).
inline float seitengewicht(int xseite, float x) {
  if (xseite == 0) return x > 0.0f ? 1.0f - x : 1.0f;
  if (xseite == 2) return x < 0.0f ? 1.0f + x : 1.0f;
  return 1.0f;
}

}  // namespace cdj
