// Baukasten S20: a Baukasten graph as the sink of an internal instrument track of the arrangement (modelled on arr_rb_sink.h).
// The graph instance (CypherBk) is built by the loader thread and arrives inside the snapshot (ArrSpur::bk, bk_gen); this sink owns
// none of them. Per track slot it keeps an event queue, the instance it plays (h_last, gen_last) and some state; notes arrive with their
// target sample (lead 0) and go to the instance with an offset inside the block; the output is added to the track input.
//   Knobs: k1..k64 of the track (absent = the graph's `vorgabe` of the knob, 0.5 for a graph without one) are set on the instance in every block, also while the transport stands. When the sink takes
//   over an instance and at a transport start they are set at once (cypher_bk_regler_sofort), so live and the offline render begin on the
//   same values whatever the pre-roll; later changes are smoothed over 20 ms by the instance.
//   Transport start: in the block that holds the start sample the instance is reset (cypher_bk_zuruecksetzen), all notes off at the start
//   sample, then the notes of the run (RB-338 rule A3: the output from the start on does not depend on what played before). A short fade
//   (6.28) ends a sounding tail without a step when the start lies in the next block.
//   Change of instance (another graph, a changed graph file, the track leaves bk or the sink): the old instance is rendered for one more
//   block with a linear fade to 0, then released. The block publishes the instance in use (nutzt): the loader frees an instance only when no
//   snapshot holds it and the sink does not use it. A tail inside the graph (delay, reverb) is cut by this fade. An instance at rest (below) has no tail: no fade block.
//   Rest: with the transport standing and 1 s of silence (every output sample below INS_BK_RUHE_SCHWELLE, -140 dBFS; a NaN is not silent) the instance is reset and not computed any more until a
//   note or a start.
//   Sleep (real-time headroom plan 2026-12-06, task 3.2): an idle instrument track also sleeps while the transport plays, as an insert stage does (arr_inserts_bk.cpp). Only when the switch is on
//   (setze_ruhe, CYPHERDJ_SPUR_RUHE in main.cpp: the live core; the offline render and the tests keep it off), no freeze, tap or export run is on (the flag of ArrInserts, one source for both
//   sleeps) and the graph is eligible (cypher_bk_ruhe > 0, read at the take-over, hold bk_ruhe_halte). After every computed block the block is loud when an output sample or the inner peak
//   (cypher_bk_innere_spitze) is at or above INS_BK_RUHE_SCHWELLE or the block carried an event; after `halte` quiet samples the track sleeps: pins, knobs and tempo are still applied every
//   block, cypher_bk_block is not called and nothing is added to the bus. Any note, all-off, bend, pegel, mod or per-note knob event and a transport start wake it: cypher_bk_schlaf_vorbei with
//   the slept samples before the block that wakes it (no reset: LFO and drift phases move on), then that whole block is computed. A suspended or switched-off sleep wakes the track the same way.
//   A graph that is not eligible computes every block while the transport plays; the rest above still applies to it, and to a sleeping track once the transport stands.
//   The takt (beat at the block start, beats per sample) comes from the kern before the arrangement block.
//   Pin matrix (graph with a `matrix` block, kraken patch field): the pins of the snapshot (ArrSpur::stifte_da, ArrSnapshot::stifte) are applied at a take-over and whenever the serial of the snapshot (ArrSnapshot::folge)
//   differs from the one this slot applied last (the start value of stift_folge is UINT64_MAX, a sentinel that no snapshot has, so the first block always applies), before the knob loop and so before the FFI block; at once
//   (sofort) where the knobs jump (take-over, transport start), else smoothed. A track without `stifte` plays the graph's own pins, a track with `stifte` only the listed ones. A live pin (stift(), from ARR_STIFT) waits
//   in a dense array of the slot (512 values, a 512-bit mask, the last write of a position wins; no event queue, nothing can overflow) with the generation stamp it was sent under; the next block applies it after the pins
//   of the snapshot, except a pin whose stamp is older than Arrangement::snapshot_generation() (a swap came between: the newer snapshot decides). A transport start keeps all pins.
// Real-time: apart from the constructor and destructor no allocation, no lock, no I/O.
#pragma once

#include <atomic>
#include <cstdint>

#include "cypherdj/arr_playback.h"
#include "cypherdj/arrangement.h"
#include "cypherdj/cypher_bk_ffi.h"

namespace cdj {

constexpr int ARR_BK_WARTE = 256;          // events per track until the next block (= BK_MAX_EREIGNISSE of the FFI)
constexpr int BK_STIFTE_SATZ = 256;           // pins per set of the matrix (16 x 16); the slot keeps 2 sets
constexpr int64_t ARR_BK_RUHE = 48000;     // 1 s of silence (below INS_BK_RUHE_SCHWELLE) with the transport standing, then the instance rests

class ArrBkSenke final : public ArrSenke, public ArrBkLeser {
 public:
  explicit ArrBkSenke(const Arrangement& arr) : arr_(arr) {}
  ArrBkSenke(const ArrBkSenke&) = delete;
  ArrBkSenke& operator=(const ArrBkSenke&) = delete;

  int64_t vorhalt() const noexcept override { return 0; }
  void note(int spur, int64_t ziel, uint8_t ton, uint8_t vel, bool an) noexcept override;
  void alle_aus(int spur, int64_t ziel) noexcept override;
  // Callback thread, before block() of the track (the same order as note()); the value waits in the slot and goes to the instance in the next block. Out of range or NaN: ignored.
  void stift(int spur, int satz, int zeile, int spalte, float wert, uint64_t gen) noexcept override;
  void transport_start(int spur, int64_t ziel) noexcept override;
  void transport_abbruch(int spur) noexcept override;   // audit U33: a stop while the start waits cancels it (start and fade state)
  void block(int spur, int64_t s0, int m, float* l, float* r) noexcept override;   // = block_bahn on the own lane-0 struct
  // Track phase on the pool lanes: touches only the track's own slot sp_[spur], the relaxed counters verloren_ and blenden_, and the scratch of `a`; another bk track may run on another lane meanwhile.
  void block_bahn(int spur, int64_t s0, int m, float* l, float* r, ArrArbeit& a) noexcept override;
  // A lane unit whenever the snapshot gives the track an instance, also in the block that takes it over or swaps it (fade of the old one, card t_7458afe1): all of that is the
  // slot's own state and the lane's scratch. Caller thread only, while no lane unit runs (plan builder, after the join).
  bool parallel_faehig(int spur) const noexcept override;
  // No work at all in the next block: no instance in use and none to take over, or an instance at rest (reset after 1 s of silence) with no event, no start and no swap pending.
  // A woken, fading or newly taken-over track counts as load.
  bool leer(int spur) const noexcept override;
  bool spur_weg(int spur, int64_t s, bool andere_spur) noexcept override;   // true: this track still has an instance to fade out
  // 1.9 U8 T9 (E12): the value of knob `param` (0..63 = k1..k64) of the slot for the next block(): a value reported in a block wins over the knob of the snapshot in that block (also at a
  // take-over and a transport start); no report in a block: the snapshot's knob is used again. Caller thread, before block() (the macro hook of the rack); never from a lane unit.
  void auto_parameter(int spur, int param, float wert) noexcept override;
  // 1.12 slice 7: a knob with a RELATIVE lane (a clip envelope) and no absolute one: `delta` is added to the knob of the snapshot (clamped 0..1) for the next block, under the same rules
  // as auto_parameter (a value reported in a block wins; no report: the snapshot knob alone).
  void auto_parameter_summand(int spur, int param, float delta) noexcept override;
  // strand 6 task 1.4: the modulator offset of knob `param` (0..63) for the next block(): added after the whole stack (reported value or snapshot knob, plus a relative summand), also to
  // the per-note values of a latched knob (note_regler), clamped 0..1. Taken and cleared by that block like the summand.
  void mod_summand(int spur, int param, float delta) noexcept override;
  // groove machines K4: the BASE value of knob `param` (0..63) of the slot (kit, live command): it replaces the snapshot's knob in every block, until the next geraet_wert for the knob or until a new
  // snapshot changes that knob (the value the snapshot named then differs from the one at the call). A value reported in a block (live override row, lane, rack macro) still wins over it.
  void geraet_wert(int spur, int param, float wert, int64_t ziel) noexcept override;
  // sampler A2: the value of a latched knob (param 0..63) for the note-on at sample `ziel`, handed by the core right before that note. Kept in a queue of its own, separate from the notes: the
  // notes go to the instance first, the knob values after them, so a block with more events than the FFI takes loses knob values and never a note (a lost value counts in verloren()).
  // `relativ`: wert is a summand on the knob of the snapshot (clamped 0..1), as in the block loop; otherwise the final value. The instance sets it at the offset of the note, before the note.
  void note_regler(int spur, int64_t ziel, int param, float wert, bool relativ) noexcept override;
  // Tracker task 16: a pitch (bend, semitones) or level (pegel, factor) event at sample `ziel`, `gleit_samples` 0 = jump, else linear to the value over that many samples. Own queue per track like
  // the knob values: the instance gets it after all notes of the block (a surplus costs these events, never notes) and puts it, at one sample, after all-off and note-off and before note-on
  // (cypher_bk_bend_bei / cypher_bk_pegel_bei). A transport start and all-off set the instance neutral (bend 0, pegel 1).
  void fx(int spur, int64_t ziel, bool pegel, float wert, int64_t gleit_samples) noexcept override;
  void fev_stellen(int spur, int64_t ziel, int art, float wert, int64_t gleit_samples) noexcept;   // the queue behind fx, bend_rad and mod_rad: art 0 bend, 1 pegel, 2 mod wheel
  void bend_rad(int spur, int64_t ziel, int wert14) noexcept override;   // keyboard pitch wheel: a glided bend of the track's instance (same queue as fx)
  void mod_rad(int spur, int64_t ziel, int wert7) noexcept override;   // keyboard mod wheel: a glided 0..1 value on the `mod` output of the graph's `note` block (same queue)

  // ArrBkLeser: does the callback still use this instance (play it or fade it)? Called from the loader thread.
  bool nutzt(const CypherBk* h) const noexcept override;   // true also when the second reader (the insert stages, arr-bk slice 3) uses it
  // arr-bk slice 3: the graph store has one reader, so the sink answers for the insert stages as well. Before the loader thread starts.
  void setze_zweiten_leser(const ArrBkLeser* l) noexcept { zweiter_ = l; }
  // beat of the first sample of the next block and beats per sample, set by the kern before the arrangement block
  void takt(double beat0, double bps) noexcept {
    beat0_ = beat0;
    bps_ = bps;
  }
  uint64_t verloren() const { return verloren_.load(std::memory_order_relaxed); }   // events over ARR_BK_WARTE or refused by the FFI
  uint64_t blenden() const { return blenden_.load(std::memory_order_relaxed); }     // fade blocks of an old instance rendered at a change (an instance at rest has none)
  int ruhend() const;                                // tracks whose instance rests (reset after 1 s of silence)
  int spielend() const;                              // tracks that hold an instance
  // Sleep during playback (task 3.2): on/off, before the callback starts (main.cpp); off by default, so the render and every test compute every block unless a test turns it on.
  void setze_ruhe(bool ja) noexcept { ruhe_ = ja; }
  int schlafend() const;                             // tracks whose instance sleeps now (callback thread, after the track phase)
  uint64_t geschlafen_bloecke() const { return geschlafen_bloecke_.load(std::memory_order_relaxed); }   // track blocks skipped by the sleep since start
  uint64_t aufrufe(int spur) const { return spur >= 0 && spur < ARR_SENKEN_PLAETZE ? sp_[spur].gerufen : 0; }   // test hook: cypher_bk_block calls of the slot's instance in use (not the fade of an old one)
  bool schlaeft(int spur) const { return spur >= 0 && spur < ARR_SENKEN_PLAETZE && sp_[spur].schlaf; }          // test hook: the slot sleeps now

 private:
  struct Ev {
    int64_t ziel;
    uint8_t art;   // 0 note on, 1 note off, 2 all off
    uint8_t ton, vel;
  };
  struct Rev {   // a per-note knob value (note_regler)
    int64_t ziel;
    float wert;
    uint8_t param;   // 0..63
    bool relativ;
  };
  struct Fev {   // a bend, pegel or mod event (fx, mod_rad)
    int64_t ziel;
    float wert;
    uint32_t gleit;   // samples
    uint8_t art;      // 0 bend (semitones), 1 pegel (factor), 2 mod wheel (0..1)
  };
  struct Spur {
    Ev ev[ARR_BK_WARTE];
    int n = 0;
    Fev fev[ARR_BK_WARTE];   // bend and pegel events until the next block, applied after all notes of the block
    int n_fev = 0;
    Rev rev[ARR_BK_WARTE];   // per-note knob values until the next block, applied after all notes of the block
    int n_rev = 0;
    int64_t start = -1;                 // start sample of a pending transport start, -1: none
    CypherBk* h_last = nullptr;         // the instance this slot plays (owned by the cache of the loader)
    uint64_t gen_last = 0;
    bool weg = false;                   // the track left the sink: the next block fades the instance out
    bool stumm = false;                 // short fade done, silent until the block of the start
    bool ruht = false;                  // reset after 1 s of silence, not computed until a note or a start
    int64_t still = 0;                  // samples of exact silence in a row
    bool neu = false;                   // an instance was just taken over: the knobs jump to their values
    uint64_t grenze = 0;                // cypher_bk_ruhe of the instance in use, read at the take-over: 0 = not eligible for the sleep
    int64_t halte = 0;                  // samples of quiet blocks before the track sleeps (bk_ruhe_halte)
    int64_t stille = 0;                 // quiet samples in a row of the awake track (capped at halte)
    int64_t geschlafen = 0;             // samples slept since it fell asleep: told to the instance before the block that wakes it
    bool schlaf = false;                // asleep: cypher_bk_block is not called, the track adds nothing
    float mod_halt = 0.0f;              // where the mod wheel stands (the last value sent to the instance): sent again after the reset of the rest rule
    uint64_t gerufen = 0;               // test hook: cypher_bk_block calls of the instance in use
    float stift_wert[2 * BK_STIFTE_SATZ];       // pending live pins by index satz * 256 + zeile * 16 + spalte (stift())
    uint64_t stift_gen[2 * BK_STIFTE_SATZ];     // the generation each pending pin was sent under
    uint64_t stift_offen[2 * BK_STIFTE_SATZ / 64] = {};   // bit i: stift_wert[i] is pending
    uint64_t stift_folge = UINT64_MAX;  // folge of the snapshot whose pins this slot applied last; UINT64_MAX = none yet (a hand-built snapshot has folge 0)
    float basis_wert[BK_KNOEPFE] = {};           // groove machines K4: base values (geraet_wert), held until replaced or until the snapshot's own value of the knob changes
    float basis_ref[BK_KNOEPFE] = {};            // the value the snapshot named for the knob when the base value was set (NaN: it named none)
    bool basis_da[BK_KNOEPFE] = {};
    const CypherBk* basis_h = nullptr;           // the instance (and generation) the base values were sent for: another instance on this index drops them all
    uint64_t basis_gen = 0;
    float knopf_wert[BK_KNOEPFE] = {};           // knobs reported for the next block (auto_parameter)
    bool knopf_da[BK_KNOEPFE] = {};
    float knopf_delta[BK_KNOEPFE] = {};          // summands reported for the next block (auto_parameter_summand)
    bool delta_da[BK_KNOEPFE] = {};
    float mod_delta[BK_KNOEPFE] = {};            // modulator offsets reported for the next block (mod_summand, strand 6)
    bool mod_da[BK_KNOEPFE] = {};
    float knopf_vorgabe[BK_KNOEPFE];             // the start position of every knob in the graph the slot plays (`vorgabe`, 0.5 where the graph has none); read at the take-over (cypher_bk_regler_vorgabe)
    std::atomic<const CypherBk*> aktiv{nullptr};    // published with release order: the instance this slot plays
    std::atomic<const CypherBk*> blende{nullptr};   // the instance this slot fades out in the current block
  };
  void schiebe(Spur& p, const Ev& e) noexcept;
  static float basis_(Spur& p, const ArrSpur& q, int k) noexcept;   // groove machines K4: base value or snapshot knob
  static void lade_vorgaben(Spur& p, const CypherBk* h) noexcept;   // knopf_vorgabe from the graph of the instance (take-over only)
  static void ruhe_neu(Spur& p) noexcept;                           // sleep state of a slot whose instance changed: the bound of the new one, awake
  static void wecken(Spur& p) noexcept;                             // the sleeping slot wakes: cypher_bk_schlaf_vorbei with the slept samples

  const Arrangement& arr_;
  const ArrBkLeser* zweiter_ = nullptr;
  Spur sp_[ARR_SENKEN_PLAETZE];
  double beat0_ = 0.0, bps_ = 0.0;
  std::atomic<uint64_t> verloren_{0};
  std::atomic<uint64_t> blenden_{0};
  std::atomic<uint64_t> geschlafen_bloecke_{0};
  bool ruhe_ = false;   // the sleep during playback is switched on (live core only)
  ArrArbeit arbeit0_;   // lane 0 struct of block()
};

}  // namespace cdj
