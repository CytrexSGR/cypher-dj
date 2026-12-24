// W2-K1: the types of the Arrangement module that stand in front of the class (out of arrangement.h, pure move): the sink interface ArrSenke, freeze and
// tap jobs, the state record, the override event and the launcher types. Include arrangement.h; this header needs nothing of it.
#pragma once

#include <cstdint>
#include <vector>

#include "cypherdj/arr_arbeit.h"
#include "cypherdj/arr_mz_limits.h"   // groove machines: the ARR_MZ_* / ARR_MLAUNCH_* limits (contract C1)
#include "cypherdj/pult_table.h"      // one source: PULT_ALIAS_STROEME_N (generated)

namespace cdj {

// Wohin Noten gehen (Spec 2.4). K2 hängt die RB-FFI (intern) und die Wirt-Slots an, Tests eine Prüfsenke. Alle
// Methoden laufen im Callback: keine Allokation, keine Sperre, kein I/O.
class ArrSenke {
 public:
  virtual ~ArrSenke() = default;
  // Noten mit Ziel-Sample T kommen im Block an, der T − vorhalt() enthält (Wirt: Rundweg 2n; intern: 0).
  virtual int64_t vorhalt() const noexcept = 0;
  // Strudel machine W2-G: the send share of the sink's track for send s (0 = room, 1 = delay) of the current block, kanal 0 = left, 1 = right; nullptr: the track has no share in this block (the default)
  virtual const float* send(int spur, int s, int kanal) const noexcept { (void)spur; (void)s; (void)kanal; return nullptr; }
  virtual void note(int spur, int64_t ziel, uint8_t ton, uint8_t vel, bool an) noexcept = 0;
  virtual void alle_aus(int spur, int64_t ziel) noexcept = 0;            // Stopp: All-Notes-Off der Spur
  // kraken patch field: pin [satz][zeile][spalte] of the matrix of the track's graph to wert (-1..1), `gen` = Arrangement::snapshot_generation() when the pin was sent. Callback thread, before block(). Default: ignored.
  virtual void stift(int spur, int satz, int zeile, int spalte, float wert, uint64_t gen) noexcept {
    (void)spur; (void)satz; (void)zeile; (void)spalte; (void)wert; (void)gen;
  }
  virtual void transport_start(int spur, int64_t ziel) noexcept = 0;     // K2: Zustand zurücksetzen (RB-FFI, Spec 2.4)
  // audit U33: the start announced by transport_start() is cancelled before it took effect (stop while the start was waiting): forget the pending
  // start and the fade prepared for it. Default: nothing to forget.
  virtual void transport_abbruch(int spur) noexcept { (void)spur; }
  // Audio der Spur für [s0, s0 + m) in den Spur-Eingang addieren (RB rendert, Wirt-Rückweg kopiert)
  virtual void block(int spur, int64_t s0, int m, float* l, float* r) noexcept = 0;
  // Mehrkern slice 3.1: may block_bahn() of this track run on another lane at the same time as block_bahn() of another track? Only
  // sinks whose block touches nothing but the track's own state and the lane struct say true. Default false (serial, in order).
  virtual bool parallel_faehig(int spur) const noexcept {
    (void)spur;
    return false;
  }
  // Mehrkern slice 3.2: would block_bahn() of this track do no work at all (no sink state behind the slot)? A unit that does work counts as live load for the track
  // phase whatever the mixer does with its signal afterwards: mute and solo act in mischen, the sink computes the track either way. Default false.
  virtual bool leer(int spur) const noexcept {
    (void)spur;
    return false;
  }
  // The same as block(), with every piece of shared scratch taken from the lane struct `a`. Default: block(), ignoring `a`.
  virtual void block_bahn(int spur, int64_t s0, int m, float* l, float* r, ArrArbeit& a) noexcept {
    (void)a;
    block(spur, s0, m, l, r);
  }
  // Mehrkern slice 3 task 6b: work of a sink that touches the state of more than one track and so must not run inside a lane unit (the rack sink's abgaenge() of a new
  // snapshot). The Arrangement calls it on the caller at the start of phase Q, before any unit or serial track runs. true: it did work, the plan is rebuilt.
  virtual bool vor_phase(int64_t s0) noexcept {
    (void)s0;
    return false;
  }
  // Fix F2 (Spec 6.28): die Spur spielt ab s nicht mehr auf dieser Senke (Tausch: andere Art, anderer Slot, leer).
  // andere_spur: eine weitere Spur der neuen Wiedergabe spielt dieselbe Senke. Vorgabe: All-Notes-Off der Spur, wenn
  // keine weitere sie spielt. true: die Senke braucht für diese Spur noch einen block() (Ausblende), das Modul ruft ihn
  // im nächsten Block einmal.
  virtual bool spur_weg(int spur, int64_t s, bool andere_spur) noexcept {
    if (!andere_spur) alle_aus(spur, s);
    return false;
  }
  // Automation slice 2 (E9): spur is the 0-based track index (as in block(i, ...)); the value of the `geraet` lane `param` (0..3 = ARR_GERAET_PARAM_NAME, normalised 0..1) of the track at the
  // project beat of the last RUNNING sample of the block, once per block and lane, before block() of the same block. No call in a block
  // without a running transport and for a track without that lane. Default: ignored (the host sink has no device parameters).
  virtual void auto_parameter(int spur, int param, float wert) noexcept {
    (void)spur;
    (void)param;
    (void)wert;
  }
  // 1.12 slice 5 (D9): a device parameter with a RELATIVE lane and no absolute one. `delta` is the relative lane at the same project beat as auto_parameter would use, in device units
  // (-1..1); the sink adds it to its own base value of the parameter (it knows the base, the core does not) and clamps to 0..1. An absolute lane with a relative one arrives stacked and
  // clamped through auto_parameter. Same call rules as auto_parameter (once per block and lane, before block(), none without a running sample). Default: ignored.
  virtual void auto_parameter_summand(int spur, int param, float delta) noexcept {
    (void)spur;
    (void)param;
    (void)delta;
  }
  // Strand 6 task 1.4 (D3): the summed offset of the project modulators on device parameter `param` (the index space of auto_parameter: 0..3 RB-338, 0..63 Baukasten knobs) of track
  // `spur`, in device units (-1..1). The sink adds it AFTER its whole stack (the reported value or its base value, plus a relative summand), clamps to 0..1, and keeps it for its next
  // block() only. Called by the Arrangement on the caller thread once per block and (track, parameter), before bk_ueber_melden, auto_geraet and block(), whether the transport runs or
  // not; no call: no offset in that block. Default: ignored.
  virtual void mod_summand(int spur, int param, float delta) noexcept {
    (void)spur;
    (void)param;
    (void)delta;
  }
  // sampler A2 (E8.3): the value of a LATCHED device knob (ArrSpur::bk_rastet) at the project beat of the note-on that is sent with it, evaluated by the core from the device lane
  // at that beat. `param` is 0..63 (k1..k64), `ziel` the target sample of the note-on (same sample, same offset rule), `relativ` true: `wert` is a summand (-1..1) the sink adds
  // to its base value of the knob (a relative lane without an absolute one); false: `wert` is the final value (0..1, absolute lane, clamped sum with a relative one). Called by the
  // Arrangement on the caller thread right BEFORE note() of the same note-on; never for a live note, never for a track without a latched knob. Default: ignored (a sink that
  // does not latch knobs keeps the block value of auto_parameter).
  virtual void note_regler(int spur, int64_t ziel, int param, float wert, bool relativ) noexcept {
    (void)spur;
    (void)ziel;
    (void)param;
    (void)wert;
    (void)relativ;
  }
  // Surge lanes (`geraet.cc<c>`, strand F): how many samples BEFORE the earliest sample a note-on can be sent the per-note value must be handed over (the Arrangement looks one window ahead
  // for it). 0 (default): no look-ahead, note_regler comes right before note() as before. The Wirt sink returns its cycle size: a CC in the same JACK quantum as the note-on is heard by Surge
  // partly one quantum late, one quantum earlier it is exact.
  virtual int64_t regler_vorlauf() const noexcept { return 0; }
  // Tracker task 16: a pitch (pegel false: bend in semitones) or level (pegel true: factor) event of the track at sample `ziel`, handed by the Arrangement like note() (same sample rule, same
  // lead). `gleit_samples` 0 jumps to `wert`, above 0 the value is reached linearly after that many samples from the value in force at `ziel`. Only for a bk track with events; never from a
  // lane unit. Default: ignored (only the Baukasten sink has a pitch and a level).
  virtual void fx(int spur, int64_t ziel, bool pegel, float wert, int64_t gleit_samples) noexcept {
    (void)spur;
    (void)ziel;
    (void)pegel;
    (void)wert;
    (void)gleit_samples;
  }
  // Pitch wheel of the keyboard on a MIDI-armed track (Arrangement::live_bend): `wert14` is the 14-bit wheel value (8192 = centre), `ziel` a sample in the first sub-block of the cycle.
  // One event per cycle at most (the Kern coalesces). The Baukasten sink turns it into a glided bend of +-BEND_BEREICH_ST semitones (cypher_bk_bend_bei), the host sink forwards the raw
  // 0xE0 on channel 1; a sink without a pitch (kit, RB-338) ignores it. Default: ignored.
  virtual void bend_rad(int spur, int64_t ziel, int wert14) noexcept {
    (void)spur;
    (void)ziel;
    (void)wert14;
  }
  // Mod wheel of the keyboard (CC1) on a MIDI-armed track (Arrangement::live_mod): `wert7` 0..127, `ziel` as for bend_rad, at most one per cycle. The Baukasten sink turns it into a glided
  // 0..1 value on the `mod` output of the graph's `note` block (cypher_bk_mod_bei), the host sink forwards the raw CC1 on its channel; kit, RB-338 and the rest ignore it (default).
  virtual void mod_rad(int spur, int64_t ziel, int wert7) noexcept {
    (void)spur; (void)ziel; (void)wert7;
  }
  // Groove machines K4 (plan task K4, addendum L): the BASE value of device parameter `param` of the machine track `spur` (0-based track index): rb338 an index into
  // [lautstaerke, wellenform, cutoff, resonanz, env_mod, decay, accent, tune] (0..7, the RB_PARAMETER order), bk the knob 0..63 (k1..k64); `wert` 0..1, `ziel` the sample it is meant for (block
  // granularity is enough). Sent by the MIDI launcher for the kit at a launch, again after a snapshot swap, and for the live command /k/arr/geraet_wert. The value holds until the next
  // geraet_wert for the parameter or until a new snapshot changes the device value. A live override row (spur/<slot>/bk/<k>), a device lane and a hand turn still win over it. Called on the
  // callback thread before block() of the same block, whether the transport runs or not. Default: ignored.
  virtual void geraet_wert(int spur, int param, float wert, int64_t ziel) noexcept {
    (void)spur;
    (void)param;
    (void)wert;
    (void)ziel;
  }
  // 1.9 U8 T9 (E12): a rack macro drives a parameter of member `glied` (0-based index) of the rack track `spur`. `param` is the index space of ArrGliedZiel (0..3 RB-338, 8..15 knobs,
  // 16 gain in dB), `wert` the real value (0..1, or dB). Called by the Arrangement on the caller thread once per block and target, before phase Q and before any block() of the
  // block, whether the transport runs or not; never from a lane unit. A sink that is no rack sink ignores it. Default: ignored.
  virtual void glied_parameter(int spur, int glied, int param, float wert) noexcept {
    (void)spur;
    (void)glied;
    (void)param;
    (void)wert;
  }
};

enum class ArrStatus : int32_t { steht = 0, wartet = 1, spielt = 2, freeze = 3 };

// Paket K3 (Spec D1 2.5, 3.1 /k/arr/freeze): ein Freeze ist ein Echtzeit-Durchlauf ab von_beat nach der Start-Regel mit
// ausgesetzter Loop-Klammer; das Spur-Signal vor dem Fader geht ab dem Einsatz-Sample (bis − von + ARR_FREEZE_NACHLAUF)
// Beats lang in daten. Der Arrangement-Lade-Faden legt den Auftrag samt Puffer an (Spec 6.29; nie der Callback, nie der
// Netz-Faden), der Kern gibt ihn genau einmal als Ereignis ARR_FREEZE zurück (Fix 2/P1: auch bei vollem Ereignisring,
// die Rückgabe wartet im Kern); der Netz-Faden reicht ihn an den Lade-Faden, der schreibt die Datei und gibt frei.
constexpr double ARR_FREEZE_NACHLAUF = 2.0;      // Beats nach bis_beat (Spec 3.1)
constexpr double ARR_FREEZE_MAX_BEATS = 256.0;   // bis − von höchstens: Puffer für 60 BPM rund 99 MB
struct ArrFreeze {
  int spur = 0;                    // 1..128 (ARR_SPUREN)
  int32_t kennung = 0;             // Datei <arr_ordner>/freeze-<spur>-<kennung>.f32
  double von_beat = 0.0, bis_beat = 0.0;
  std::vector<float> daten;        // 2 · kap Werte, L und R verschränkt
  int64_t kap = 0;                 // Frames
  int64_t start_s = -1;            // Kern-Sample des Einsatzes (p = von_beat)
  int64_t frames = 0;              // Länge ab start_s: (bis − von + Nachlauf) Beats
  int64_t ende_s = -1;             // Kern-Sample, an dem der Durchlauf endete (fertig oder abgebrochen)
  int32_t status = 0;              // 0 fertig, 1 abgebrochen
  // Fix 2/P1: nur der Kern-Faden, solange die Rückgabe auf Platz im Ereignisring wartet (Kern::freeze_melden); der Auftrag
  // ist dann sein eigener Listenknoten, darum wartet jede Rückgabe ohne Obergrenze und ohne Allokation
  ArrFreeze* rueck_naechster = nullptr;
  int32_t rueck_status = 0;        // Status des wartenden Ereignisses ARR_FREEZE (0, 1 oder ARR_FREEZE_ABGELEHNT)
};

// 1.10 slice 7 (T5, /k/arr/abgriff): the sibling of ArrFreeze for ONE point of ONE strip. art 0 track, 1 group, 2 return, 3 production master (PM);
// nr counts from 1 inside the kind (the PM: 1); punkt 0 pre (the strip input in front of its chain), 1 post (what the strip sends on to its target).
// daten (2 * kap values, L and R interleaved) is zero-filled or prefilled by the loader thread, never by the callback. The window is [start_s, start_s + frames):
// start_s is the first sample of the run shifted by the path latency of the tapped point (abgriff_ankunft), frames = the range length exactly, no tail. The hand-over
// is the one of ArrFreeze: the kern returns the job exactly once as event ARR_ABGRIFF (status published with the event ring's release/acquire), the load thread writes
// the file and frees the buffer.
struct ArrAbgriff {
  int art = 0, nr = 1, punkt = 1;
  int32_t kennung = 0;             // file <arr_ordner>/abgriff-<art>-<nr>-<kennung>.f32
  double von_beat = 0.0, bis_beat = 0.0;
  std::vector<float> daten;
  int64_t kap = 0;                 // frames
  int64_t start_s = -1;            // core sample of the first captured frame (onset + arrival)
  int64_t frames = 0;              // length from start_s
  int64_t ende_s = -1;             // core sample at which the run ended (done or aborted)
  int32_t status = 0;              // 0 done, 1 aborted
  ArrAbgriff* rueck_naechster = nullptr;   // kern thread only, while the return waits for room in the event ring (as ArrFreeze)
  int32_t rueck_status = 0;
};
constexpr int32_t ARR_ABGRIFF_ABGELEHNT = 3;   // event ARR_ABGRIFF of a refused job (the receipt 6 came already): free only

struct ArrMidiZaehler {   // strand 7 task 3.3, /zustand/arr/midi (§5.13): one MIDI stage; ein, aus, verloren since the snapshot was loaded, wrapping
  int32_t gehalten = 0, ein = 0, aus = 0, verloren = 0;
};

struct ArrZustand {                     // /zustand/arr (INTERFACES §5.13)
  int64_t nr;                          // −1 ohne Schnappschuss
  ArrStatus status;
  bool loop_an;
  double projekt_beat;
  int64_t ursprung_sample;              // Kern-Sample des Transport-Starts (p = start_beat im ersten Durchlauf), −1 ohne
  double start_beat;
  bool metronom_an;
};

// 1.12 slice 3 (D6): a state change of the lane override of one track field, for the net thread (task 3). zustand 1: the lane is overridden, 0: it plays again
// (re-enabled, or the lane is gone). spur is the 0-based track index, feld the mixer field 0..3 (fader, pan, mute, solo), sample the core sample of the change.
struct ArrAutoEreignis {
  int16_t spur;
  int8_t feld;
  int8_t zustand;
  int64_t sample;
};

// 1.12 S3 (§4.11 /k/arr/auto, §5.13 /e/auto): OSC counts the tracks 1..128 (0 = all), the Arrangement 0..127. The ONE place of that conversion; the field
// names live in the
// generated list v::werte::auto_ziel (index = field 0..3, see AUTO_FELDER), nowhere else in C++.
inline constexpr int auto_spur_index(int osc_spur) { return osc_spur - 1; }
inline constexpr int auto_spur_osc(int index) { return index + 1; }

// Loop deck K2: the launcher plays cells (loops, one-shots) on its own voices, independent of the transport and of the clip pool.
constexpr int ARR_LAUNCH_SPUREN = 8;      // 2 decks x 4 tracks
// Loop lane strip K3/K4: the beat FX units of the launcher tracks. One BeatFx is about 5.6 MB resident (echo line 2.9 MB, Cypher Hall 2.6 MB, flanger), so the arrangement holds a POOL of ARR_FX_POOL instances per unit,
// not one per track: a track gets a slot while it is a launcher track (it has cells) or a strom track (a Strudel stream: the studio has 8 of them); the pool is the 8 launcher tracks plus the 8 streams,
// 2 units x 16 = 32 instances (the echo and flanger lines are calloc'd, so a slot that never rings costs mostly its Cypher Hall). A track without a slot plays dry on spur/<n>/fx/1 and /2.
constexpr int ARR_FX_EINHEITEN = 2;       // beat FX unit 1 and 2 (the Mixer's FX_EINHEITEN)
constexpr int ARR_FX_STROM_SLOTS = PULT_ALIAS_STROEME_N;      // the studio's Strudel streams (1, 2, 3, 5, 6, 7, 9, 10)
constexpr int ARR_FX_POOL = ARR_LAUNCH_SPUREN + ARR_FX_STROM_SLOTS;
constexpr int ARR_FX3_BLENDE = 480;       // the assign / release blend of the FX 3 share, S-curve: the Mixer's MIX_ZIEL_BLENDE (static_assert in core_container.cpp)
constexpr int ARR_LAUNCH_STIMMEN = 24;    // per track: playing + incoming + fading tails
constexpr int ARR_LAUNCH_PAESSE = 48;     // K3: keylock passes (one werk voice each) shared by all launcher voices
constexpr int ARR_LAUNCH_PAESSE_JE = 4;   // K3: passes one keylock voice holds at a time (playing, its successor after a tempo change, the next ones)
enum class LaunchGrund : uint8_t { ok = 0, zelle_leer, spur_bereich, ausserhalb_bereich, nicht_geladen, zu_spaet };
struct LaunchMeldung { int64_t id; int status; int64_t sample; double beat; LaunchGrund grund; };   // status 3 (takes effect), 5 (late), 7 (replaced)
struct LaunchStand {
  uint64_t kennung;
  char text[33];
  int zelle;            // 0 silent
  bool verwaist;        // K5
  double ab_beat, versatz_beats;
  int wartend;          // -1 none, 0 stop, 1..8 start
  double wartend_ab;
  uint64_t meldungen_verloren;   // K5: receipts dropped because the 128-entry buffer was full (same value in every entry; for K6 and diagnosis)
};

// Strand 6 (arr_mod.cpp, D5, D6): the shared modulator formulas, pinned by djk/contract/mod_ref.json. splitmix32 in u32 arithmetic; the synced output of an LFO at a project beat,
// t = frac(beat / takt + phase): form 0 sin(2 pi t), 1 1 - 4 |t - 0.5|, 2 2t - 1, 3 t < 0.5 ? 1 : -1, 4 splitmix32(saat + n) / 2^32 * 2 - 1 with n = floor(beat / takt + phase); the
// offset of a target: bipolar tiefe * out, unipolar tiefe * (out + 1) / 2.
uint32_t arr_mod_splitmix32(uint32_t x) noexcept;
float arr_mod_form(int form, double beat, double takt, double phase, uint32_t saat) noexcept;
float arr_mod_versatz(float out, float tiefe, bool uni) noexcept;

}  // namespace cdj
