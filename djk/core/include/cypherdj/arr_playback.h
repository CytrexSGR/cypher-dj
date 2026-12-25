// D1 K1 (Spec D1 2.1, 3.2): die Wiedergabe eines Arrangements als unveränderlicher Schnappschuss. Der Seiten-Server
// schreibt <arr_ordner>/wiedergabe-<nr>.json; lade_wiedergabe() liest und prüft sie, lädt das Audio über den Cache
// (mmap + MAP_POPULATE + mlock, geteilt über Schnappschüsse, geschlüsselt nach sha256 mit Referenzzähler) und baut
// den Schnappschuss. Der eine Lader für Kern (Lade-Faden, arr_loader.h) und Render (K3). Nicht im Callback: der
// Callback liest nur die fertigen Felder über const-Zeiger.
#pragma once

#include <sys/mman.h>
#include <unistd.h>

#include <cstddef>
#include <cstdint>
#include <map>
#include <memory>
#include <new>
#include <string>
#include <utility>
#include <vector>

#include "cypherdj/arr_mz_limits.h"   // groove machines: the ARR_MZ_* limits
#include "cypherdj/kit.h"             // 1.9: the Kit struct (header-only destructor; kit.cpp stays out of the link of the standalone targets)
#include "cypherdj/store_account.h"
#include "cypherdj/signalbox/controls.h"   // BK_REGLER_N: the knob count of a Baukasten graph (header-only constants)
#include "cypherdj/midi_stufe.h"    // strand 7: ArrMidiParam (header-only struct; midi_stufe.cpp is not needed by the loader)
#include "cypherdj/pult_table.h"   // one source: PULT_KEY_TABLE_SIZE, PULT_PLACES, PULT_STREAMS (generated)
#include "cypherdj/warp_mapping.h"
#include "cypherdj/zell_map.h"      // session view S1b K2: ZellKarte and the limits of a cell (slots, envelopes, points)

struct CypherBk;   // cypher_bk_ffi.h (global, extern "C" functions): a Baukasten graph instance

namespace cdj {

constexpr int ARR_SPUREN = PULT_ARR_TRACKS;          // track slots spur/1..128 (strand 1 slice 6; 32 before, Spec 2.3, E3); = SPUR_REGLER_SPUREN (static_assert)
constexpr int ARR_CLIPS_MAX = 4096;     // je Wiedergabe (Spec 3.2)
constexpr int ARR_NOTEN_MAX = 65536;    // je Wiedergabe (Spec 3.2)
constexpr int ARR_FX_PUNKTE_MAX = 65536;   // tracker task 16: bend and pegel events of all bk tracks together, per playback; = MAX_FX_PUNKTE in model.ts (pinned by tests/project_bk_device.test.mjs)
constexpr int ARR_BK_INSTR_LAT_MAX = 4096;  // longest latency of an instrument graph on a project track in samples; more is refused by the loader (format)
constexpr int ARR_HOST_LAT_MAX = 8192;  // plan 1.11 (D5): longest host-stage latency in samples (the dry ring of a host stage and, with the PDC ring, the bound of the loader): a latency of this value or more is refused (pdc_zu_lang)
constexpr int ARR_INS_HOST = 8;         // plan 1.11 (D1), strand 1 slice 5: 4 -> 8; effect hosts, one Carla process per plugin; host h = pool instance ins/host/<h> = playback slot h - 1; ports arr_ins_<h>_L/R out, arr_insret_<h>_L/R in
constexpr int ARR_WIRT_SLOTS = 2;       // arr_midi_<s>, s = 1..2 (Spec 2.4)
// Gruppen-Spuren grp/1..16 (1.10, F1; 16 since nested groups task 1: eigene Plätze neben den Spuren); = GRP_REGLER_GRUPPEN_ALLE (static_assert in
// arr_output.cpp)
constexpr int ARR_GRUPPEN = 16;
// 1.10 Slice 3: return strips ret/1..8 (4 until container core K6; own places next to the tracks and 16 groups); = RET_REGLER_RETURNS (static_assert in
// arr_returns.cpp)
constexpr int ARR_RETURNS = PULT_ARR_RETURNS;
constexpr int ARR_KETTE = 5;            // 1.10 slice 4a: stages per insert chain (4 until the dress rehearsal 2: EQ, comp, sat, util, lim need five)
constexpr int ARR_KETTE_PM = ARR_SPUREN + ARR_GRUPPEN;     // chain index of the PM (= ARR_PM, static_assert in arrangement.h)
constexpr int ARR_KETTE_RET0 = ARR_KETTE_PM + 1;           // chain index of return 1 (= ARR_RET0)
// strips with a chain, indexed like the strips: tracks 0..127, groups 128..143, PM 144, returns 145..152 (153 at 128 tracks)
constexpr int ARR_KETTEN = ARR_KETTE_RET0 + ARR_RETURNS;
static_assert(ARR_KETTEN <= 255, "ArrKettenLane::strip is uint8_t");
static_assert(ARR_SPUREN <= 255, "spur_ordnung (0-based) and ArrSchluessel::nr (1-based) are uint8_t");
constexpr int ARR_INS_KOMP = 160;       // 1.10 slice 4a: pooled compressors ins/komp/1..160 (strand 1 slice 1: 12 -> 22, slice 3: 22 -> 96, slice 3b: 96 -> 160, one for every strip at 128 tracks)
// 1.10 slice 4b: pooled EQs ins/eq/1..ARR_INS_EQ and saturators ins/saett/1..ARR_INS_SAETT. The sizes were decided by the cost measurement (T11, routing-1-10.md)
// and equal "instanzen" of docs/interfaces/insert_module.json (pinned by test_arr_inserts_vertrag and by the contract test in the stellwerk project).
constexpr int ARR_INS_EQ = 160;           // strand 1 slice 3b: 96 -> 160, one for every strip at 128 tracks; strand 1 slice 3: 16 -> 96; strand 1 slice 1: 8 -> 16; arr-fx slice 2: 2 -> 8 on the order of 2026-11-10 (was 2 on Andreas' decision of 2026-11-05, lane gate median 1650 us); cost: see the arr-fx report
constexpr int ARR_INS_SAETT = 32;         // strand 5 slice 3: 4 -> 32; arr-fx slice 2: 1 -> 4
constexpr int ARR_INS_LIM = 8;            // strand 1 slice 4: 2 -> 8; arr-fx slice 2: 1 -> 2 (the pool is shared over the whole project)
// strand 5 slice 3: the transient shapers ins/trans/1..ARR_INS_TRANS (dsp/transient.h) and the three-band imagers ins/bild/1..ARR_INS_BILD (dsp/imager.h), 0 samples of latency each,
// sit between mb and host (INS_G_TRANS0, INS_G_BILD0), so host stays last. Pool sizes: "instanzen" of the kinds trans and bild in docs/interfaces/insert_module.json (pinned by test_arr_inserts_trans_bild).
constexpr int ARR_INS_TRANS = 32;
constexpr int ARR_INS_BILD = 16;
// one global slot index, in this order: komp, eq, saett, lim, utility, bk, gate, mb, trans, bild, host (INS_G_*0 in arr_inserts.h). Since plan 1.11 the host stages ins/host/1..ARR_INS_HOST at the end (INS_G_HOST0 in arr_inserts.h)
// arr-fx slice 1: the utility stages ins/utility/1..ARR_INS_UTIL (Utility of package 1.15: width, bass mono, gain, balance) sit between lim and host (INS_G_UTIL0), so host stays last.
constexpr int ARR_INS_UTIL = 8;           // "instanzen" of the kind utility in docs/interfaces/insert_module.json (pinned by test_arr_inserts_util)
// arr-bk slice 3: the Baukasten effect stages ins/bk/1..ARR_INS_BK (a Baukasten effect graph with the knobs k1..k64) sit between utility and host (INS_G_BK0), so host stays last.
// Pool size: "instanzen" of the kind bk in docs/interfaces/insert_module.json (pinned by test_arr_inserts_bk); the row table (MAX_REGLER) was raised for the 9 rows per slot (33 since the 32-knob widening, 65 since the 64-knob widening).
constexpr int ARR_INS_BK = 16;   // 8 -> 16 (wave 21): the Pitch FX listening project had to leave a ninth Baukasten effect out
// strand 1 slice 4: the noise gates ins/gate/1..ARR_INS_GATE and the three-band multiband compressors ins/mb/1..ARR_INS_MB (the 1.15 mix tool modules, 0 samples of latency) sit between bk and host
// (INS_G_GATE0, INS_G_MB0), so host stays last. Pool sizes: "instanzen" of the kinds gate and mb in docs/interfaces/insert_module.json (pinned by test_arr_inserts_dyn).
constexpr int ARR_INS_GATE = 16;
constexpr int ARR_INS_MB = 8;
constexpr int ARR_INS_ALLE = ARR_INS_KOMP + ARR_INS_EQ + ARR_INS_SAETT + ARR_INS_LIM + ARR_INS_UTIL + ARR_INS_BK + ARR_INS_GATE + ARR_INS_MB + ARR_INS_TRANS + ARR_INS_BILD + ARR_INS_HOST;   // 456 since strand 5 slice 3 (380 before)
// strand 1 slice 3 (decision 3): 96 + 96 so that every strip (tracks, groups, PM, returns; 89 at 64 tracks) can hold its own compressor and EQ;
// slice 3b: 160 + 160 for 153 strips at 128 tracks.
static_assert(ARR_INS_KOMP >= ARR_KETTEN && ARR_INS_EQ >= ARR_KETTEN, "every strip can hold its own compressor and EQ");
static_assert(ARR_INS_KOMP <= 999 && ARR_INS_LIM <= 999 && ARR_INS_GATE <= 999 && ARR_INS_MB <= 999 && ARR_INS_SAETT <= 999 && ARR_INS_TRANS <= 999, "the gain reduction path ins/<art>/<n> is written with at most three digits (core_signalbox.cpp)");
static_assert(ARR_INS_KOMP <= 256 && ARR_INS_EQ <= 256 && ARR_INS_SAETT <= 256 && ARR_INS_TRANS <= 256 && ARR_INS_BILD <= 256, "ArrStufe::slot is uint8_t");
constexpr int BK_KNOEPFE = cypherdj::stellwerk::BK_REGLER_N;   // knobs k1..k64 of a Baukasten graph (track device parameters, insert stages, channel rows)
constexpr int ARR_PARAMETER = BK_KNOEPFE;   // device parameters per internal track: the four RB-338 ones and the Baukasten knobs k1..k64 (was 8 before the 32-knob widening, 32 before the 64-knob one)
constexpr int ARR_BK_MAX = 32;          // S20: Baukasten tracks per playback (8 until 2026-11-18, 16 until groove machines K5); = MAX_BK_SPUREN in model.ts (pinned by tests/project_bk_device.test.mjs)
// Every bk track has live override rows spur/<slot>/bk/<k> (since 2026-11-21 SPUR_BK_SLOTS == ARR_BK_MAX; Arrangement::bk_slot_ is -1 only for non-bk tracks).
static_assert(cypherdj::stellwerk::SPUR_BK_SLOTS == ARR_BK_MAX, "every bk track has live override rows: SPUR_BK_SLOTS must equal ARR_BK_MAX");
// arr-bk slice 3: the track number an insert stage uses in the key of the graph store (tracks and members are below 1000)
constexpr int ARR_BK_INSERT_NR = 1000;
constexpr int ARR_KIT_MAX = 8;          // 1.9: kit tracks per playback (spec E15); counted over tracks AND rack members
// 1.9 U6 (spec E10, E15): instrument racks. A rack track holds up to ARR_RACK_GLIEDER members; every member of every rack takes one member slot
// of the internal sinks (ARR_GLIED_PLAETZE in all). The sinks (RB-338, Baukasten, kit) index their per-slot arrays with ARR_SENKEN_PLAETZE: slots
// 0..127 are the tracks, 128..159 the members, so a sink plays a member exactly like a track. The device of a member sits in
// ArrSnapshot::glied_spur[slot - ARR_SPUREN] (an ArrSpur holding only the device fields) and is read through ArrSnapshot::platz().
constexpr int ARR_RACK_GLIEDER = 4;      // members per rack
constexpr int ARR_RACK_MAX = 8;          // rack tracks per playback
constexpr int ARR_GLIED_PLAETZE = 32;    // member slots in total (= ARR_RACK_MAX * ARR_RACK_GLIEDER)
constexpr int ARR_SENKEN_PLAETZE = ARR_SPUREN + ARR_GLIED_PLAETZE;
static_assert(ARR_GLIED_PLAETZE == ARR_RACK_MAX * ARR_RACK_GLIEDER, "member slots = racks x members");
constexpr double ARR_GLIED_GAIN_DB_MIN = -60.0;   // member gain, one range with the project (spec E9)
constexpr double ARR_GLIED_GAIN_DB_MAX = 12.0;
constexpr double ARR_GAIN_DB_MIN = -96.0;    // Clip-Gain, ein Bereich mit S2 (Spec 6.27)
constexpr double ARR_GAIN_DB_MAX = 24.0;
constexpr int ARR_AUTO_PUNKTE_MAX = 65536;       // automation points per playback, all lanes (Automation Slice 1; = MAX_AUTO_PUNKTE in model.ts)
constexpr double ARR_HK_DB_MIN = -200.0;            // 1.12 slice 5: the range of a gain envelope in dB (boost stays the clip gain); -200 is mute, like a fader lane
constexpr double ARR_HK_DB_MAX = 0.0;
constexpr int ARR_AUTO_LANE_PUNKTE_MAX = 8192;   // automation points per lane (= MAX_LANE_PUNKTE in model.ts)
// Lane targets (automation slice 2). The reader maps the project's `ziel` strings onto these from one table (arr_playback_intern.h).
constexpr uint8_t ARR_AUTO_FADER = 0;            // the track fader (dB)
constexpr uint8_t ARR_AUTO_PAN = 1;              // pan -1..1
constexpr uint8_t ARR_AUTO_MUTE = 2;             // mute 0 or 1, jump points only
constexpr uint8_t ARR_AUTO_SOLO = 3;             // solo 0 or 1, jump points only
constexpr uint8_t ARR_AUTO_GERAET = 4;           // a parameter of the internal device (RB-338), ArrAutoLane::param tells which, 0..1
constexpr uint8_t ARR_AUTO_SEND = 5;             // the send of the track into return param + 1 (param 0..ARR_RETURNS - 1), dB -200..6, absolute only, block rate (Arrangement::auto_send)
// Device parameter names by ArrAutoLane::param: own 0..3 numbering, not the rb_dsp ID order; task 4 maps it to the ID string via this table.
constexpr int ARR_GERAET_PARAMS = 4;             // device lane parameters; every table and array of them is sized by this
constexpr const char* ARR_GERAET_PARAM_NAME[ARR_GERAET_PARAMS] = {"lautstaerke", "cutoff", "resonanz", "env_mod"};
constexpr int ARR_GERAET_LANE_PARAMS = BK_KNOEPFE;   // 1.12 slice 7: device lane parameters of the largest device (the Baukasten knobs k1..k64, 8 before the widening); the RB-338 uses the first ARR_GERAET_PARAMS
constexpr int ARR_AUTO_LANES_JE_SPUR = 208;      // at most one absolute and one relative lane per (ziel, param): 104 targets x 2 slots (fader, pan, mute, solo, 4 RB-338 parameters, 64 Baukasten knobs, 8 sends, 24 Surge CC)
constexpr double ARR_BLENDE_TOLERANZ = 1e-9;  // ein_beats + aus_beats <= laenge_beats + Toleranz (wie S2, model.ts)

// FNV-1a 64 über den ID-Text (Clip-ID, Noten-ID "<clip_id>/<noten_id>"); der Lader prüft Eindeutigkeit je Spur.
inline uint64_t arr_id(const char* t, size_t n) {
  uint64_t h = 1469598103934665603ULL;
  for (size_t i = 0; i < n; ++i) {
    h ^= static_cast<uint8_t>(t[i]);
    h *= 1099511628211ULL;
  }
  return h;
}
inline uint64_t arr_id(const std::string& t) { return arr_id(t.data(), t.size()); }


// Automation (ADR 032): one point of a lane. beat = project beat, wert = unit of the target (fader dB -200..6, pan -1..1,
// mute/solo 0 or 1, device 0..1, send dB -200..6), form = segment INTO this point (0 linear, 1 s-curve, 2 jump). 16 bytes.
struct ArrAutoPunkt {
  double beat;
  float wert;
  uint8_t form;
};
struct ArrAutoLane {
  uint8_t ziel;                     // ARR_AUTO_FADER, _PAN, _MUTE, _SOLO, _GERAET or _SEND
  uint8_t param;                    // ARR_AUTO_GERAET: RB-338: index into ARR_GERAET_PARAM_NAME (0..3); bk: knob index 0..63 (k1..k64); ARR_AUTO_SEND: return number - 1 (0..7); else 0
  bool relativ;                     // 1.12 slice 5: a summand lane (modulation), added to the base value or the absolute lane of the same target, then clamped; fader (dB), pan, geraet.* only
  int n;                            // points, at least 1, beats not falling (two at one beat are a jump)
  const ArrAutoPunkt* p;            // into ArrSnapshot::auto_punkte
};
static_assert(sizeof(ArrAutoLane) == 16, "the flag sits in the padding: the lane table keeps its size (the snapshot pages are booked by it)");

// 1.12 slice 6: automation lanes on the parameters of an insert stage and on the macros of a rack, for ANY strip with a chain (track, group, PM, return: `strip` is the chain index of
// ARR_KETTEN). A stage lane drives parameter `param` (the index of the stage kind, as in ArrMakroZiel) of the stage at position `stufe` of the strip's chain; a macro lane (`makro` 0..3)
// drives that macro of the strip's rack. The values are in the real unit of the parameter (a macro lane: 0..1). Block rate, like the device lanes (Arrangement::auto_kette): the value of the
// lane at the project beat of the last running sample of the block replaces the row, a macro, or the macro row, for that block. The points live in ArrSnapshot::auto_punkte.
constexpr int ARR_KLANES_MAX = 64;               // chain lanes per playback, all strips
struct ArrKettenLane {
  uint8_t strip = 0;                // chain index 0..ARR_KETTEN - 1
  int8_t makro = -1;                // 0..ARR_MAKROS - 1: a rack macro lane; -1: a stage parameter lane
  uint8_t stufe = 0;                // stage position in the chain of the strip (stage lanes)
  uint8_t param = 0;                // parameter index of the stage kind (stage lanes)
  int n = 0;                        // points, at least 1
  const ArrAutoPunkt* p = nullptr;  // into ArrSnapshot::auto_punkte
};

// Strand 6 (plan 2026-11-27, D1..D11): project modulators, the playback key `mod` (cypherdj-arr/3 and /4). A modulator is a source that is not a drawn curve (slice 1: an LFO);
// each of its targets adds an OFFSET on top of the whole existing value stack (D3): result = clamp(base stack + sum of offsets, target range). Fader and pan per sample
// (Arrangement::mod_block), every other target once per block. Fixed size in the head of the snapshot, no pages. Slices append fields at the end, never reorder.
constexpr int ARR_MODS = 16;         // modulators per project (nr 1..16) = MAX_MODULATOREN in model.ts
constexpr int ARR_MOD_ZIELE = 8;     // targets per modulator = MAX_MOD_ZIELE
constexpr int ARR_MOD_FELDER = 32;   // distinct fader/pan targets (slot, field) in all modulators = MAX_MOD_FELDER
struct ArrModZiel {
  uint8_t art = 0;      // 0 fader/pan of an automation slot, 1 geraet (device parameter of a track), 2 send, 3 stage, 4 macro (slice 4)
  int16_t slot = 0;     // art 0: automation slot (track index 0..127, return r: ARR_SPUREN + r, as slot_lane); art 1: track index
  uint8_t feld = 0;     // art 0: 0 fader, 1 pan
  uint8_t param = 0;    // art 1: device parameter index (RB-338 0..3, bk knob 0..63), as ArrAutoLane::param
  float tiefe = 0.0f;   // depth in the unit of the target (D6): fader dB, pan units, device fraction of 0..1
  bool uni = false;     // unipolar: offset = tiefe * (out + 1) / 2, else tiefe * out
  int8_t puffer = -1;   // art 0: index 0..ARR_MOD_FELDER - 1 of the distinct (slot, feld) pair (ArrSnapshot::mod_feld), -1 otherwise
  // Slice 4 (task 4.1), block rate like their lanes. art 2 send: slot = track index, param = return - 1, tiefe in dB (-24..24), added to the send before db_lin (Arrangement::auto_send).
  // art 3 stage: slot = chain index (ARR_KETTEN), stufe = position in that chain, param = parameter index of the stage kind (as ArrKettenLane), tiefe a fraction of the row range (-1..1).
  // art 4 macro: slot = chain index, param = macro 0..ARR_MAKROS - 1 of the strip's rack, tiefe in macro units (-1..1). Both go to ArrInserts (mod_stufe, mod_makro).
  uint8_t stufe = 0;
};
static_assert(sizeof(ArrModZiel) == 16, "the stage index sits in the padding: the modulator table keeps its size");
struct ArrMod {
  uint8_t nr = 0;        // 1..ARR_MODS, the stable state slot (D11)
  uint8_t art = 0;       // 0 lfo, 1 folger (envelope follower, slice 3)
  uint8_t form = 0;      // 0 sinus, 1 dreieck, 2 saege, 3 rechteck, 4 zufall (D5)
  bool frei = false;     // free rate (hz) instead of beat sync (takt)
  double takt = 4.0;     // beats per period (synced)
  double hz = 0.0;       // periods per second (free)
  double phase = 0.0;    // 0..1, added to the beat phase; the start phase of the free rate
  float glatt_ms = 1.0f; // one-pole smoothing of the per-sample offsets (D7)
  uint32_t saat = 0;     // random seed (FNV-1a 32 of the modulator id, written by the translator)
  int n = 0;             // targets 0..ARR_MOD_ZIELE (0: only plugin.* targets, played by the page server from /zustand/mod; the modulator runs and reports, it applies nothing here)
  ArrModZiel z[ARR_MOD_ZIELE];
  // Slice 3 (D12), art 1 only: the source track and the peak follower. The follower's output 0..1 (clamp((dBFS(env) + 60 + empfindlich_db) / 60, 0, 1)) runs in the core as
  // 2 * out - 1 (-1..1, the range of an LFO), and every target of a follower is unipolar (the reader sets uni), so the offset is tiefe * out and the report keeps one formula.
  int16_t quelle = -1;          // track index 0..127 whose raw track signal (before trim, chain and fader) the follower hears
  float angriff_ms = 5.0f;      // attack 0.1..500 ms
  float abfall_ms = 150.0f;     // release 1..5000 ms
  float empfindlich_db = 0.0f;  // sensitivity -24..24 dB
};
struct ArrModFeld {      // one distinct fader/pan target of all modulators: the automation slot and the field (0 fader, 1 pan)
  int16_t slot = 0;
  uint8_t feld = 0;
};

class WarpWerk;
struct ArrAudio;   // unten, nach den Seiten-Helfern (eigene Seiten)

struct ArrClip {
  uint64_t id;
  double start_beat, laenge_beats;   // absolute Projekt-Beats
  const ArrAudio* audio;
  int64_t offset_frames;
  float gain;                        // linear, aus gain_db
  double ein_beats, aus_beats;
  const ArrWarp* warp = nullptr;     // Paket 1.13: gewarpter Clip (Marker in ArrSnapshot::warps); nullptr: Quellposition = offset_frames + pos
  // 1.12 slice 5 (D8): the gain envelope of this clip (loop copy), points in copy-local beats [0, laenge) -> dB -200..0 on top of `gain`; into
  // ArrSnapshot::hk_punkte (never into auto_punkte). hk_n 0: no envelope.
  const ArrAutoPunkt* hk = nullptr;
  int hk_n = 0;
};

struct ArrNote {
  uint64_t id;
  double beat, laenge;               // absolute Projekt-Beats
  uint8_t ton, vel;
};

// Tracker task 16: one pitch (bend, semitones) or level (pegel, factor) event of a bk track: the value in force from `beat` on (absolute project beat). gleit is a length in beats,
// 0 jumps, above 0 reaches `wert` linearly over that many beats starting from the value in force at `beat`. Lists are sorted by beat; equal beats keep their order (the later wins).
struct ArrFxPunkt {
  double beat;
  float wert;
  float gleit;
};

enum class ArrArt : uint8_t { leer = 0, audio = 1, intern = 2, wirt = 3, rack = 4, strom = 5 };   // 1.9: rack = an instrument rack (ArrSpur::glied); container core K7: strom = reads an Erzeuger stream buffer (ArrSpur::strom)

struct ArrParameter {
  char name[16];
  float wert;                        // 0..1 normiert (Spec 2.4)
};

// 1.9 U6 (E9, E10): one member of an instrument rack. The zones and the chain range are inclusive; a note goes to the member when its key,
// its velocity and the chain value of the rack (ArrSpur::kette) all lie inside. The DEVICE of the member (rb338, bk, kit with their parameter,
// graph, instance; or a Surge slot) is not stored here but in ArrSnapshot::glied_spur[platz - ARR_SPUREN], so that the sinks read it exactly
// like the device of a track.
struct ArrGlied {
  uint64_t id = 0;                   // arr_id of the member id (unique inside the rack)
  ArrArt art = ArrArt::leer;         // intern (device in glied_spur) or wirt (Surge, slot)
  int platz = 0;                     // member slot ARR_SPUREN..ARR_SPUREN + ARR_GLIED_PLAETZE - 1 (the slot index the sinks are addressed with)
  int slot = 0;                      // wirt: 1..ARR_WIRT_SLOTS
  uint8_t ton_lo = 0, ton_hi = 127;
  uint8_t vel_lo = 1, vel_hi = 127;
  uint8_t kette_lo = 0, kette_hi = 127;
  float gain = 1.0f;                 // linear, from gain_db -60..+12
};

// Kraken patch field: one pin of the matrix block of a bk track (satz 0 = A, 1 = B; zeile 0..15 source; spalte 0..15 destination; wert -1..1, never 0).
struct ArrStift {
  uint8_t satz, zeile, spalte;
  float wert;
};

// Loop deck K1: one cell of a loop deck track (playback /2 and up, key `zellen`). Index i of ArrSpur::zellen is cell i+1.
constexpr int ARR_ZELLEN = 8;
enum class ArrZellArt : uint8_t { leer = 0, loop = 1, einmal = 2 };
// Session view S1b K2: one envelope of a cell. art 0 = a strip field (feld: ARR_F_FILTER or arr_f_send(r)), 2 = gain (dB). The points sit in cell beats [0, beats)
// and are absolute values in the unit of the target; form as ArrAutoPunkt. Copied by value into the voice and the pending start (no pointer into the snapshot).
struct ZellHuelle {
  uint8_t art = 0;
  uint8_t feld = 0;
  int n = 0;
  ArrAutoPunkt p[ZELL_PUNKTE_MAX];
};
struct ArrZelle {
  ArrZellArt art = ArrZellArt::leer;
  const ArrAudio* audio = nullptr;   // from ArrAudioCache::hole, released with the snapshot like clip audio
  int64_t frames = 0;
  double beats = 0;                  // loop: > 0; einmal: 0
  float gain = 1.0f;                 // linear, from gain_db
  int8_t modus = 0;                  // 2 complex (loop, keylock), 0 repitch (einmal, or a loop with keylock off)
  ZellKarte karte{};                 // S1b K2: the source read map (n 0 = identity); karte.kreis = loop cell, karte.frames = frames
  double pitch = 1.0;                // S1b K2: transpose factor of a keylock loop cell (not applied by the re-pitch fallback when no keylock pass slot or werk slot is free: it plays at the source pitch)
  double huell_beats = 0;            // S1b K5: the cell length in beats the envelopes are drawn on (loop: = beats; einmal: beats stays 0, this carries it: frames per cell beat = frames / huell_beats; 0: unknown)
  int n_huellen = 0;
  ZellHuelle huellen[ZELL_HUELLEN_MAX] = {};
};

// Groove machines (contract C1): one MIDI cell of a machine track as a pass stream. The page server unrolls a pattern into passes; the core only plays them
// (K2). A stream is ONE block of locked pages: this head, then the event array, then the knob triples (pointers into the same block). Built by the loader
// thread, never allocated in the callback. `halter` is a plain field, accessed only through std::atomic_ref<int32_t> (like ArrAudio::halter): a launcher
// voice playing the stream holds it past the swap of the snapshot, so a rewritten pattern takes effect at the next pass start, never mid pass.
struct ArrMzEreignis {
  double beat;          // pass beats
  uint8_t ton, vel;     // note 0..127; velocity 1..127 for art 1, 0 for art 0 and 2
  uint8_t art;          // 0 note off, 1 note on, 2 late off (after the note-ons of the same sample)
  uint8_t n_regler;     // knob triples of this event (art 1 only, 0..ARR_MZ_REGLER_JE)
  int32_t regler_von;   // index into ArrMzStrom::regler
};
struct ArrMzRegler {
  uint8_t k;            // knob index 0..63 (bk only)
  uint8_t rel;          // 0 absolute (w 0..1), 1 summand (w -1..1)
  float w;
};
struct ArrMzKit {
  uint8_t p;            // device parameter index (rb338: 0..6, bk: knob 0..63)
  float w;              // 0..1
};
struct ArrMzListe {
  int32_t von = 0;      // index into ArrMzStrom::ereignisse
  int32_t n = -1;       // number of events; -1 = absent variant (f, l: "same as n")
};
constexpr int ARR_MZ_NORMAL = 0, ARR_MZ_FILL = 1, ARR_MZ_LST = 2;   // variant index into ArrMzPass::liste
struct ArrMzPass {
  ArrMzListe liste[3];   // n, f, l
};
struct ArrMzStrom {
  double pass_beats = 0;                 // core beats per pass
  int32_t n_kit = 0;
  ArrMzKit kit[ARR_MZ_KIT_MAX];
  ArrMzPass einlauf;                     // pass 1 after a launch
  bool by_beat = false;                  // key `by_beat`: every pass, the first too, plays schleife[m % n_schleife], m = floor(pass start beat / P)
  int32_t n_schleife = 0;                // 1..ARR_MZ_SCHLEIFE_MAX, launch pass n >= 1 plays schleife[(n - 1) % n_schleife]
  ArrMzPass schleife[ARR_MZ_SCHLEIFE_MAX];
  int32_t n_ereignisse = 0, n_regler = 0;
  const ArrMzEreignis* ereignisse = nullptr;
  const ArrMzRegler* regler = nullptr;
  size_t bytes = 0;                      // size of the block (head and arrays), for booking
  int32_t halter = 0;                    // launcher voices holding this stream; std::atomic_ref only
  // The events of variant v of a pass (an absent f or l is the normal list). *n = event count.
  const ArrMzEreignis* hole(const ArrMzPass& p, int v, int* n) const noexcept {
    const ArrMzListe& l = (v > 0 && v < 3 && p.liste[v].n >= 0) ? p.liste[v] : p.liste[ARR_MZ_NORMAL];
    *n = l.n < 0 ? 0 : l.n;
    return ereignisse + l.von;
  }
  static ArrMzStrom* neu(int n_ereignisse, int n_regler);   // one block of locked-page memory (arr_seiten_neu); head initialised, arrays zeroed; throws std::bad_alloc
  static void frei(ArrMzStrom* s) noexcept;                  // munmap (lifts the lock); nullptr is fine
};

// External instrument (playback `geraet` "ext" of an instrument or machine track): the notes leave on a device port of the core to hardware (arr_extern_sink.h). port 0: the device
// is not set up on this machine, the track is silent.
struct ArrExtern {
  bool an = false;                 // the track is an external instrument
  int8_t port = 0;                 // a device port of pult.json (midi_aus_<port>), 0 = none
  uint8_t kanal = 1;               // MIDI channel 1..16
  int8_t transpose = 0;            // semitones
  int32_t versatz = 0;             // samples, early < 0 < late, on top of the lead
  int16_t program = -1, bank = -1; // program change 0..127 and bank 0..16383, -1: none
  int16_t cc[8] = {-1, -1, -1, -1, -1, -1, -1, -1};   // controller number of knob k1..k8, -1: none
};

struct ArrSpur {
  int nr = 0;                        // 1..ARR_SPUREN (128); 0 = leer
  ArrArt art = ArrArt::leer;
  int8_t ausgang = 0;                // 1.10: 0 master, 1..ARR_GRUPPEN Gruppe (Wiedergabe /2)
  bool stumm_start = false;          // initial state: the track starts this playback muted (mute row 1, mute fade at 0 in the block of the swap; Wiedergabe /2 `stumm_start`)
  uint64_t kennung = 0;              // loop deck: arr_id(id) of the project track id (playback key `id`); 0 = no id
  char kennung_text[33] = {};
  int slot = 0;                      // wirt: 1..2
  int8_t strom = 0;                  // container core K7, art strom: the Erzeuger stream 1..16 this track reads (/4 `quelle.strom`); 0 = none
  char geraet[16] = {};              // intern: "rb338" or "bk"
  // S20, device bk: graph name (the file stem in the graph folder) and the instance. The instance belongs to the graph store of the
  // ArrAudioCache (reference counted by the snapshots, ArrSnapshot::bk_refs); the callback reads it only. bk_gen is unique per built
  // instance (never reused), so the sink tells "same instance" from "another instance at a reused address".
  char graph[33] = {};
  CypherBk* bk = nullptr;
  uint64_t bk_gen = 0;
  int bk_latenz = 0;   // latency of the instrument graph in samples (loader, cypher_bk_latenz); the delay compensation counts it at the head of the strip's chain (arr_pdc.h)
  uint64_t bk_rastet = 0;   // sampler A2: the latched knobs of the graph (cypher_bk_rastende, bit nr-1), set beside bk by the loader; 0 = no latched knob, the notes of the track take no per-note knob values
  int32_t versatz = 0;   // role offset of a note track in samples (playback key `versatz_ms`, /2; early < 0 < late); applied where the notes of the clips are scheduled, never to live keys
  ArrMidiParam midi{};   // strand 7: the MIDI stage of an instrument track (playback key `midi`, /2../4, art intern, rack or wirt); midi.an false = no stage (key absent)
  // 1.9, device kit: the kit name (folder name in the kit folder) and the shared Kit of the cache's kit store (reference counted by the
  // snapshots, ArrSnapshot::kit_refs); the callback reads it only. kit_gen is unique per loaded Kit (never reused).
  char kit[33] = {};
  const Kit* kit_ptr = nullptr;
  uint64_t kit_gen = 0;
  // Kraken patch field (playback key `stifte` of a bk track): stifte_da = the track has its own pins (they replace the graph's pins entirely, an empty list means all pins 0); the pins
  // are ArrSnapshot::stifte[stift_von .. stift_von + stift_n), sorted by (satz, zeile, spalte). Absent: the graph's own pins play.
  bool stifte_da = false;
  int32_t stift_von = 0, stift_n = 0;
  int n_param = 0;
  ArrParameter param[ARR_PARAMETER] = {};
  int n_clips = 0;
  const ArrClip* clips = nullptr;    // nach start_beat aufsteigend
  int n_noten = 0;
  const ArrNote* noten = nullptr;    // nach beat aufsteigend
  const uint64_t* noten_id = nullptr;    // IDs aufsteigend (Suche beim Tausch)
  const int32_t* noten_id_index = nullptr;
  // Tracker task 16: bend and pegel events of a bk track (playback /2 and /3), into ArrSnapshot::fx_punkte; 0 / nullptr: the track has none and costs nothing
  int n_bend = 0;
  const ArrFxPunkt* bend = nullptr;
  int n_pegel = 0;
  const ArrFxPunkt* pegel = nullptr;
  int n_auto = 0;                    // Automation Slice 1: lanes of this track (none: 0)
  const ArrAutoLane* auto_lanes = nullptr;
  // 1.9 U6: art rack (geraet "rack"): the members and the chain value. A change of the chain value is a swap of the playback; notes that start
  // after it are routed by the new value, sounding notes finish on the members that got their note on.
  int n_glieder = 0;
  ArrGlied glied[ARR_RACK_GLIEDER] = {};
  int kette = 0;                     // 0..127
  // Loop deck cells (at the end: each ArrZelle carries its slice map and envelopes, ~4.8 KB, so the hot fields above stay near the head of the struct).
  // S1b K5 reads the envelopes (`huellen`) at the cell position; for an `einmal` cell ArrZelle::beats is 0, so K5 must not divide by it.
  int n_zellen = 0;                  // filled cells
  ArrZelle zellen[ARR_ZELLEN] = {};  // index i = cell i+1
  // Groove machines (playback /4 keys `maschine`, `mzellen`): the DJ place 1..4 of a machine track (0 = not a machine track) and its MIDI cells; index i = cell i+1,
  // nullptr = empty slot. The streams belong to ArrSnapshot::mstroeme (freed through the cache, which defers a stream a launcher voice still holds).
  int8_t maschine = 0;
  ArrExtern ext;   // geraet "ext"
  int n_mzellen = 0;                // entries of the list `mzellen` (including empty slots)
  ArrMzStrom* mzellen[ARR_MZELLEN] = {};
};

// K1-Fix 8: Speicher in eigenen, anonym abgebildeten Seiten. Der Lade-Faden sperrt ihn nach dem Bau (mlock) und bucht ihn
// auf dem Konto; munmap beim Freigeben hebt die Sperre auf, ohne Nachbarn zu berühren (Sperren zählen unter Linux nicht
// mit: ein munlock auf einer geteilten Heap-Seite löste auch die Sperre aus mlockall). Nie im Callback.
// Inline, damit jede Übersetzungseinheit mit Schnappschüssen (auch Mutationsziele nur mit dem Modul) sie hat.
inline size_t arr_seiten(size_t bytes) noexcept {   // auf ganze Seiten gerundet
  static const size_t seite = static_cast<size_t>(sysconf(_SC_PAGESIZE));
  return (bytes + seite - 1) / seite * seite;
}
inline void* arr_seiten_neu(size_t bytes) {         // wirft std::bad_alloc
  void* p = mmap(nullptr, arr_seiten(bytes ? bytes : 1), PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
  if (p == MAP_FAILED) throw std::bad_alloc();
  return p;
}
inline void arr_seiten_frei(void* p, size_t bytes) noexcept {
  if (p) munmap(p, arr_seiten(bytes ? bytes : 1));
}

// Groove machines K1: the stream block (inline like the helpers above, so every translation unit with snapshots has it). Layout: head, events, knob triples.
inline ArrMzStrom* ArrMzStrom::neu(int n_ereignisse, int n_regler) {
  const size_t kopf = (sizeof(ArrMzStrom) + 7) / 8 * 8;
  const size_t bytes = kopf + static_cast<size_t>(n_ereignisse) * sizeof(ArrMzEreignis) + static_cast<size_t>(n_regler) * sizeof(ArrMzRegler);
  void* p = arr_seiten_neu(bytes);   // zeroed anonymous pages
  ArrMzStrom* s = new (p) ArrMzStrom();
  char* c = static_cast<char*>(p) + kopf;
  s->ereignisse = reinterpret_cast<const ArrMzEreignis*>(c);
  s->regler = reinterpret_cast<const ArrMzRegler*>(c + static_cast<size_t>(n_ereignisse) * sizeof(ArrMzEreignis));
  s->n_ereignisse = n_ereignisse;
  s->n_regler = n_regler;
  s->bytes = bytes;
  return s;
}
inline void ArrMzStrom::frei(ArrMzStrom* s) noexcept {
  if (s) arr_seiten_frei(s, s->bytes);
}

// Geladenes Audio: rohes f32, 48 kHz, Stereo verschränkt (Spec 2.8). Gehört dem Cache; der Callback liest daten und
// frames je Sample (über ArrClip::audio). K1-Fix-2 Punkt 3: darum liegt auch der Kopf in eigenen Seiten, vom Lade-Faden
// gesperrt (wenn der Cache sperrt) und auf dem Konto gebucht (arr_audio_kopf() Bytes je Audio), wie der Schnappschuss.
struct ArrAudio {
  char sha256[65];
  const float* daten;   // frames · 2 Werte
  int64_t frames;
  // nur der Cache (Lade-Faden):
  void* abbild;
  size_t bytes;
  int32_t ref;          // Zahl der Schnappschüsse, die es nutzen
  bool gesperrt;        // mlock gelungen
  // K4: launcher voices (and pending launches) playing this audio. Plain field, accessed only through std::atomic_ref<int32_t> (keeps ArrAudio an aggregate):
  // the callback increments when a launch is accepted or a voice is set up and decrements when it ends; the loader thread reads it in ArrAudioCache::gib.
  int32_t halter = 0;
  static void* operator new(size_t n) { return arr_seiten_neu(n); }
  static void operator delete(void* p, size_t n) noexcept { arr_seiten_frei(p, n); }
};
inline int64_t arr_audio_kopf() noexcept { return static_cast<int64_t>(arr_seiten(sizeof(ArrAudio))); }

template <class T>
struct ArrSeiten {
  using value_type = T;
  ArrSeiten() noexcept = default;
  template <class U>
  ArrSeiten(const ArrSeiten<U>&) noexcept {}
  T* allocate(size_t n) { return static_cast<T*>(arr_seiten_neu(n * sizeof(T))); }
  void deallocate(T* p, size_t n) noexcept { arr_seiten_frei(p, n * sizeof(T)); }
  template <class U>
  bool operator==(const ArrSeiten<U>&) const noexcept { return true; }
};

// 1.10 slice 4a/4b: one stage of an insert chain. slot is the 0-based index into the pool of its kind (ins/<art>/<slot + 1>); an is the project's on flag
// (a stage runs when this AND its row ins/<art>/<n>/an are on).
enum class ArrInsArt : uint8_t { leer = 0, komp = 1, eq = 2, saett = 3, lim = 4, host = 5, utility = 6, bk = 7, gate = 8, mb = 9, trans = 10, bild = 11 };   // host: plan 1.11, a foreign plugin in an effect host process (arr_host_stufe.h); strand 5 slice 3: trans, bild appended (the values are stored in snapshots: never renumber)
// 1.10 slice 5 U1: the structural sidechain key of a compressor stage (spec 5.5, plan E8). quelle 0 = none (the stage listens to the row sc, the 4a path); this unit knows the
// source kind ARR_SCHL_SPUR with the point ARR_SCHL_POST (the output of track `nr` after fader, pan and mute/solo fade). The pair (spur, pre) has exactly one writer, the row sc.
constexpr uint8_t ARR_SCHL_KEINE = 0;
constexpr uint8_t ARR_SCHL_SPUR = 1;
constexpr uint8_t ARR_SCHL_GRP = 2;    // slice 5 U2a: group `nr` 1..ARR_GRUPPEN; pre = the member sum before the group chain, post = after the group fader
constexpr uint8_t ARR_SCHL_RET = 3;    // slice 5 U2a: return `nr` 1..ARR_RETURNS; pre = the return input after the Hall blend, before its chain, post = after fader and fades
constexpr uint8_t ARR_SCHL_PM = 4;     // slice 5 U2a: only to be refused (sidechain_zyklus): every strip feeds the PM
constexpr uint8_t ARR_SCHL_DECK = 5;   // slice 5 U2b: the container `nr` 1..4 = A..D (file name deck/<nr>; live only: a render has no deck signal, plan E7); a DJ source has no pre and post, the point is stored as post
constexpr uint8_t ARR_SCHL_ERZ = 6;    // K4 (D-V3): the stream distributor `nr` 1..16 (file names strom/<nr>, and erz/1 as the old name of stream 1); the stream buffer after the host return and the duck
// Key table of the kernel hand-over (Arrangement::dj_schluessel): index 0..PULT_PLACES - 1 = the places (containers A..D today), then the
// stream buffers 1..PULT_STREAMS.
constexpr int ARR_SCHLUESSEL = PULT_KEY_TABLE_SIZE;
static_assert(PULT_KEY_TABLE_SIZE == PULT_PLACES + PULT_STREAMS, "pult.json: the key table is the places, then the streams");
constexpr uint8_t ARR_SCHL_PRE = 0;
constexpr uint8_t ARR_SCHL_POST = 1;
struct ArrSchluessel {
  uint8_t quelle = ARR_SCHL_KEINE;
  uint8_t nr = 0;                  // 1-based number of the source strip
  uint8_t punkt = ARR_SCHL_POST;
};
struct ArrStufe {
  ArrInsArt art = ArrInsArt::leer;
  uint8_t slot = 0;
  bool an = true;
  ArrSchluessel key;               // 1.10 slice 5 U1
  // 1.10 slice 5 U2b (plan E9): the alignment of the key with the input of this stage, in samples, set by arr_schluessel_versatz() (arr_key.h) after the delay compensation is known.
  // The key of a compressor arrives at the time of its capture point; the stage input arrives at the sum of the latencies in front of it (path sum from the delay compensation table).
  uint16_t schl_verz = 0;          // the structural key arrives EARLIER than the stage input: it is delayed by this much in a ring of the slot
  uint16_t schl_verz_zeile = 0;    // the same for a key from the row sc (the input of a track before any chain: arrival 0)
  uint16_t schl_spaet = 0;         // the structural key arrives LATER than the stage input by this much: used as it is, the lag is shown (proj_routing, page)
  // plan 1.11 (D4): the latency of the stage in samples, 0 for the native kinds (they report theirs through ins_latenz(ArrInsArt)). For a host stage it is structure from the playback file
  // (the round trip through the host process: 2 x quantum plus the latency the plugin reports); a changed value is a new playback load. Loaded, never changed in the callback.
  uint16_t latenz = 0;
  // strand 13 slice 5 (plan D11), placed in the padding after latenz so that sizeof(ArrStufe) does not grow: an eq stage with linear = true is a linear-phase EQ (FIR, eq_lin.h): a stage PROPERTY, not a row. Only a snapshot of the OFFLINE render has it set: the loader sets latenz to EQ_LIN_LATENZ (2048) for it, and
  // at most ARR_LIN_MOTOREN (16) such stages render at once (more: zu_viele_linear). A real-time snapshot has linear = false and latenz 0 (normal IIR EQ). Its dynamic bands and key are ignored; a bypassed linear stage keeps its latency (a bypass never shifts the path).
  bool linear : 1 = false;   // a bit field: with `statisch` it shares one byte, so sizeof(ArrStufe) stays 64
  // The real-time twin of `linear` (set by the loader instead of it when offline is false): the stage runs the IIR EQ with no extra latency, but as a STATIC EQ exactly like the linear render: ArrInserts forces its
  // dynamic bands off and ignores its key, so the live sound and the export have the same magnitude. Never set together with `linear`.
  bool statisch : 1 = false;
  // arr-bk slice 3: a stage of art bk carries a Baukasten EFFECT graph. The loader (never the callback) builds the instance, takes a reference for the snapshot (ArrSnapshot::bk_refs) and
  // sets graph, bk, bk_gen and latenz (cypher_bk_latenz of the instance, structure like a host stage). bk_gen is unique per built instance (never reused), so the stage tells "same
  // instance" from "another instance at a reused address". The callback reads these fields only; ArrInserts publishes the instance it runs (ArrBkLeser) so the loader never frees it early.
  char graph[33] = {};
  CypherBk* bk = nullptr;
  uint64_t bk_gen = 0;
};
struct ArrKette {
  uint8_t n = 0;
  ArrStufe st[ARR_KETTE];
};

// 1.10 slice 4c T15: the rack macros of a strip (spec D13). A strip with a chain may own one rack (a pooled slot, rack/<slot + 1>/m1..m4): four macro rows 0..1, and a mapping table of
// at most ARR_MAKRO_ZIELE entries. Per block the mixer turns each mapped macro value m into `von + m * (bis - von)` (real units of the parameter) and gives it to the parameter of the
// stage; the stage's own row is ignored while the mapping exists. `stufe` is the 0-based position in the chain of the same strip, `param` the parameter index of the kind (the order
// of docs/interfaces/insert_module.json; the stage switch an = 0 and the compressor key sc = 9 cannot be mapped).
constexpr int ARR_RACKS = 12;          // pooled racks rack/1..12 (= "instanzen" of the kind rack in the contract, pinned by test_arr_rack)
constexpr int ARR_MAKROS = 4;          // macros per rack, rack/<k>/m1..m4
constexpr int ARR_MAKRO_ZIELE = 16;    // mappings per strip
struct ArrMakroZiel {
  uint8_t makro = 0;                   // 0..3
  uint8_t stufe = 0;                   // position in the chain of the strip, 0..ARR_KETTE - 1
  uint8_t param = 0;                   // parameter index of the stage kind
  float von = 0.0f, bis = 0.0f;        // real units: the value at macro 0 and at macro 1
};
// 1.9 U8 T9 (spec E10 to E12): a macro target on a MEMBER of an instrument rack, only on a rack track strip. `glied` is the member index 0..ARR_RACK_GLIEDER - 1, `param` the index
// space of the translator: 0..3 = the four RB-338 parameters (the order of ARR_GERAET_PARAM_NAME), ARR_GLIED_PARAM_BK0 + 0..7 = the Baukasten knobs k1..k8, ARR_GLIED_PARAM_BK9 + 0..23 = k9..k32, ARR_GLIED_PARAM_BK33 + 0..31 = k33..k64 (both appended so no number moves), ARR_GLIED_PARAM_GAIN_DB =
// the gain of any member. von/bis are 0..1 for an RB-338 parameter and a knob, dB (-60..+12) for the gain. The insert macro path (ArrMakroZiel, makros_planen) does not know this table:
// a rack holds n insert targets and ng member targets, together at most ARR_MAKRO_ZIELE.
constexpr int ARR_GLIED_PARAM_BK0 = 8;
constexpr int ARR_GLIED_PARAM_GAIN_DB = 16;
constexpr int ARR_GLIED_PARAM_BK9 = 17;   // 32-knob widening: 17..40 = the Baukasten knobs k9..k32
constexpr int ARR_GLIED_PARAM_BK33 = 41;  // 64-knob widening: 41..72 = the Baukasten knobs k33..k64
constexpr int ARR_GLIED_PARAM_N = ARR_GLIED_PARAM_BK33 + (BK_KNOEPFE - 32);   // size of the parameter space of the translator: 0..72
static_assert(ARR_GLIED_PARAM_N == 73, "rack member target space: k1..k8 = 8..15, gain 16, k9..k32 = 17..40, k33..k64 = 41..72");
// The knob index 0..63 (k1..k64) a member parameter number stands for, or -1 when it is no Baukasten knob (an RB-338 parameter or the gain).
constexpr int arr_glied_bk_knopf(int param) {
  if (param >= ARR_GLIED_PARAM_BK0 && param < ARR_GLIED_PARAM_BK0 + 8) return param - ARR_GLIED_PARAM_BK0;
  if (param >= ARR_GLIED_PARAM_BK9 && param < ARR_GLIED_PARAM_BK33) return 8 + param - ARR_GLIED_PARAM_BK9;
  if (param >= ARR_GLIED_PARAM_BK33 && param < ARR_GLIED_PARAM_N) return 32 + param - ARR_GLIED_PARAM_BK33;
  return -1;
}
struct ArrGliedZiel {
  uint8_t makro = 0;                   // 0..3
  uint8_t glied = 0;                   // member index in the rack track
  uint8_t param = 0;                   // see above
  float von = 0.0f, bis = 0.0f;        // real units: the value at macro 0 and at macro 1
};
struct ArrRack {
  int8_t slot = -1;                    // 0-based pool slot, -1: the strip has no rack
  uint8_t n = 0;
  ArrMakroZiel z[ARR_MAKRO_ZIELE];
  uint8_t ng = 0;                      // member targets (rack track strips only); n + ng <= ARR_MAKRO_ZIELE
  ArrGliedZiel g[ARR_MAKRO_ZIELE];
};

// 1.10 slice 4b T13: the latency compensation of one playback (spec 2.4, D9, D10). Computed once per snapshot by arr_pdc_rechnen() (arr_pdc.h), never changed during a
// playback. d[key] is the delay in samples of the place `key` (the keys are PDC_* of arr_pdc.h); 0 = no ring. gesamt is the largest path latency (the sum the
// whole production adds to the transport), what the export skips and what the page shows.
constexpr int ARR_PDC_SCHLUESSEL = ARR_SPUREN + ARR_GRUPPEN + ARR_RETURNS + 2 + ARR_RETURNS + 2 * ARR_GRUPPEN;   // tracks, groups, track sends per return, PM tracks, PM groups, PM returns, then the nested-group places: group input (direct-track sum) and group sends
static_assert(ARR_PDC_SCHLUESSEL <= 255, "ArrPdcTabelle::ringe is uint8_t");   // 194 at 128 tracks
struct ArrPdcTabelle {
  uint16_t d[ARR_PDC_SCHLUESSEL] = {};
  uint16_t gesamt = 0;
  uint8_t ringe = 0;   // places with d > 0 (a project without latency stages has 0: no ring exists)
  // slice 5 U2b: the arrival times (samples after the raw input of a track) of the three sums above the tracks, from the model above; the key alignment reads them
  uint16_t t_trk = 0;  // output of every track chain after the alignment
  uint16_t t_g = 0;    // output of every used group after the alignment (= t_trk without a group)
  uint16_t in_r = 0;   // input of the returns (= t_g)
  uint16_t p_in = 0;   // input of the PM chain
  // nested groups: per used group the arrival of its input (ein, in front of its chain: the direct tracks and the child outputs) and of its output and sends (ank, what its target expects: ein of the parent, T_G for the master)
  uint16_t ein_g[ARR_GRUPPEN] = {};
  uint16_t ank_g[ARR_GRUPPEN] = {};
};

constexpr int ARR_HARMONIE_MAX = 512;   // strand 7 task 5.2: entries of the playback head key `harmonie`
constexpr int ARR_TEMPO_KARTE_MAX = 31;   // tempo map task 2: entries of the playback head key `tempo_karte` (2 segments each in the 64 of the clock)

// Owner list of the machine streams of one snapshot: frees what is left in it (error paths of the loader, tests; gib_wiedergabe hands the held
// ones to the cache first and empties the list). Move-only, so a snapshot moved into another (tests do that) neither leaks nor frees twice.
struct ArrMzStromListe : std::vector<ArrMzStrom*> {
  ArrMzStromListe() = default;
  ~ArrMzStromListe() { leeren(); }
  ArrMzStromListe(const ArrMzStromListe&) = delete;
  ArrMzStromListe& operator=(const ArrMzStromListe&) = delete;
  ArrMzStromListe(ArrMzStromListe&& o) noexcept : std::vector<ArrMzStrom*>(std::move(static_cast<std::vector<ArrMzStrom*>&>(o))) { o.clear(); }
  ArrMzStromListe& operator=(ArrMzStromListe&& o) noexcept {
    if (this != &o) { leeren(); std::vector<ArrMzStrom*>::operator=(std::move(static_cast<std::vector<ArrMzStrom*>&>(o))); o.clear(); }
    return *this;
  }
  void leeren() noexcept { for (ArrMzStrom* m : *this) ArrMzStrom::frei(m); clear(); }
};

// Machine offline render (playback /4 head key `maschine_start`, without `live`): the runs a render launches on every machine track.
// Run k plays slot[k] (1..ARR_MZELLEN) from beat[k] core beats after the transport start; periode > 0: the list starts over every
// periode beats. n = 0: key absent. Fixed arrays, read only by rendere().
constexpr int ARR_MSTART_MAX = 64;
struct ArrMStart {
  int n = 0;
  int8_t slot[ARR_MSTART_MAX] = {};
  double beat[ARR_MSTART_MAX] = {};
  double periode = 0.0;
};

struct ArrSnapshot {
  ArrSnapshot() {
    for (int i = 0; i < ARR_SPUREN; ++i) spur_ordnung[i] = static_cast<uint8_t>(i);
    for (int g = 0; g < ARR_GRUPPEN; ++g) {   // nested groups: the defaults are the flat project (every group into the master, one level, identity order)
      gruppe_ausgang[g] = 0;
      gruppen_ebene[g] = 0;
      gruppen_ordnung[g] = static_cast<uint8_t>(g);
    }
  }
  int64_t nr = 0;
  // Kraken patch field: serial of the snapshot, unique per snapshot built by the loader (lade_wiedergabe), never 0. A snapshot built anywhere else (tests, other builders) keeps 0. The bk sink applies the pins of
  // the snapshot when this differs from the one it applied last (also when the pin lists are equal: an undo of a live pin is a new snapshot).
  uint64_t folge = 0;
  uint8_t spur_ordnung[ARR_SPUREN];  // 1.10 slice 5 U1: the order the tracks run in (chain, then fader loop): a stable topological order over the track-post key edges, the identity without such edges (arr_key.h). A fixed array in the head, so inside the first locked region.
  // Nested groups (computed once by arr_gruppen_rechnen() below, in the loader and in the test builder; the callback only reads them). Fixed arrays in the head.
  int8_t gruppe_ausgang[ARR_GRUPPEN];   // output of group g+1: 0 = master, 1..ARR_GRUPPEN = the parent group
  // DJ view places (decision 5): the live container. `live` is the head flag (written only by a live project); gruppe_dj[g] = 1..4: the group g+1 (a top group, gruppe_ausgang = 0) leads into the DJ
  // output instead of the production master (ADR 037, ADR 038, K5: 1..4 = containers A..D); 0 = no DJ output. Read by Arrangement::dj_nr(). A snapshot without DJ outputs has all zeros: the old behaviour bit for bit.
  bool live = false;
  bool send_maske = false;   // K5 (D-K3): set by the loader for a live cypherdj-arr/4 file: Arrangement::mischen() forces the send of a strip to a return with another DJ output than its top group to 0 (no row write crosses modules)
  uint8_t gruppe_dj[ARR_GRUPPEN] = {};
  uint8_t ret_dj[ARR_RETURNS] = {};   // loop deck channel strip KZ3: the same for a return (returns[].ausgang {art: dj, nr}); 0 = the PM (as before), 1..4 = DJ output (container A..D, K5); live containers only
  uint8_t gruppen_ebene[ARR_GRUPPEN];   // height: a group with no child group 0, a parent 1 + its highest child; the mixer runs the levels lowest first
  uint8_t gruppen_ordnung[ARR_GRUPPEN]; // the groups sorted by level, then index (the identity for a flat project)
  uint8_t ebenen = 1;                   // number of levels (highest level + 1)
  // Strand 7 task 5.2: the production harmony lane, head key `harmonie: [[beat, maske], ...]` (/2..): n_harmonie entries, beats strictly ascending, masks 1..4095.
  // A MIDI stage with skala_lane takes the mask in force at the project beat of each event (before the first entry its own skala_maske). 0 entries = no lane.
  int n_harmonie = 0;
  double harmonie_beat[ARR_HARMONIE_MAX] = {};
  uint16_t harmonie_maske[ARR_HARMONIE_MAX] = {};
  // Tempo map task 2: head key `tempo_karte: {"basis_bpm": B, "punkte": [[beat, bpm, rampe_beats?], ...]}` (/2.., not the live container), project beats. The core arms the entries
  // as ramps at every start, wrap and swap (arr_tempo_map.h). n_tempo 0 = no map: nothing is ever armed.
  int n_tempo = 0;
  double tempo_basis = 0.0, tempo_beat[ARR_TEMPO_KARTE_MAX] = {}, tempo_bpm[ARR_TEMPO_KARTE_MAX] = {}, tempo_rampe[ARR_TEMPO_KARTE_MAX] = {};
  ArrKette kette[ARR_KETTEN];        // 1.10 slice 4a: insert chain per strip (index as ARR_KETTEN); a chain with n = 0 costs nothing
  ArrRack rack[ARR_KETTEN];           // 1.10 slice 4c: rack macros per strip (index as kette); a strip with slot -1 or n = 0 has no mapping pass
  ArrPdcTabelle pdc;                 // 1.10 slice 4b T13: delays that align every path at the sums; set by arr_pdc_rechnen() (loader, test harness)
  bool ret_pre[ARR_RETURNS] = {};    // 1.10 slice 4a: the sends into this return are taken before the fader and pan of their source (pre), else after
  ArrSpur spur[ARR_SPUREN];          // Index nr − 1
  // 1.9 U6: the devices of the rack members, index = member slot - ARR_SPUREN. art intern (geraet, graph, bk, kit, param as on a track) or wirt
  // (slot); leer = slot unused. Only the device fields are used.
  ArrSpur glied_spur[ARR_GLIED_PLAETZE];
  int rack_wirt = 0;                 // 1.9 U6: Surge members in all racks (the rack sink adds the host lead time when it is above 0)
  // The device of a sink slot: a track (0..127) or a rack member (128..159). One place, so the sinks stay unchanged apart from this lookup.
  const ArrSpur& platz(int p) const noexcept { return p < ARR_SPUREN ? spur[p] : glied_spur[p - ARR_SPUREN]; }
  bool ret_da[ARR_RETURNS] = {};     // 1.10 Slice 3: which returns the playback knows (index nr − 1); the sends themselves are controls, not data
  // Return fader and pan lane (cypherdj-arr/3, `returns[].auto`): the fader and the pan lane of return nr - 1, absolute, at most one each. The master takes no volume curve.
  // The points live in auto_punkte; each lane counts in n_auto_lanes. Played by Arrangement::auto_block in the slots ARR_SPUREN + r, fields 0 (fader) and 1 (pan).
  ArrAutoLane ret_fader[ARR_RETURNS] = {};
  bool ret_fader_da[ARR_RETURNS] = {};
  ArrAutoLane ret_pan[ARR_RETURNS] = {};
  bool ret_pan_da[ARR_RETURNS] = {};
  // Group fader lane (cypherdj-arr/3, `gruppen[].auto`): the same for group nr - 1, read after the return lanes. Played in the slots ARR_AUTO_GRP0 + g (arrangement.h).
  ArrAutoLane grp_fader[ARR_GRUPPEN] = {};
  bool grp_fader_da[ARR_GRUPPEN] = {};
  // Besitz, nur Lade-Faden: Speicher hinter den Zeigern oben (eigene Seiten, gesperrt, K1-Fix 8)
  std::vector<ArrClip, ArrSeiten<ArrClip>> clips;
  std::vector<ArrNote, ArrSeiten<ArrNote>> noten;
  std::vector<uint64_t, ArrSeiten<uint64_t>> noten_id;
  std::vector<int32_t, ArrSeiten<int32_t>> noten_id_index;
  std::vector<ArrStift, ArrSeiten<ArrStift>> stifte;          // kraken patch field: the pins of all bk tracks hintereinander (ArrSpur::stift_von / stift_n index into it; listed in je_bereich)
  std::vector<ArrFxPunkt, ArrSeiten<ArrFxPunkt>> fx_punkte;   // tracker task 16: the bend and pegel events of all bk tracks, reserved in the prescan (ArrSpur::bend / pegel point into it)
  // Paket 1.13: Warp-Marker aller Clips, hintereinander (je Clip ein ArrWarp, dessen Zeiger in warp_beat und warp_frame zeigen)
  std::vector<ArrWarp, ArrSeiten<ArrWarp>> warps;
  std::vector<double, ArrSeiten<double>> warp_beat, warp_frame;
  // Automation Slice 1: lanes and their points (pointers in ArrSpur::auto_lanes / ArrAutoLane::p point into these vectors)
  int n_auto_lanes = 0;
  // 1.12 slice 6: the insert and rack lanes (head of the snapshot, fixed size); their points are in auto_punkte too
  int n_klanes = 0;
  ArrKettenLane klane[ARR_KLANES_MAX];
  // Strand 6: the modulators (head of the snapshot, fixed size, booked and locked with the head: sizeof(ArrSnapshot) grows by about 3 KiB: 16 x 192 + 32 x 4 + 8 bytes). n_mod 0: no modulator, the
  // Arrangement skips every modulator pass. mod_feld[b] is the (slot, field) of fader/pan buffer b, n_mod_felder of them (ArrModZiel::puffer indexes it).
  int n_mod = 0;
  ArrMod mod[ARR_MODS];
  int n_mod_felder = 0;
  ArrModFeld mod_feld[ARR_MOD_FELDER];
  std::vector<ArrAutoLane, ArrSeiten<ArrAutoLane>> auto_lane_liste;
  std::vector<ArrAutoPunkt, ArrSeiten<ArrAutoPunkt>> auto_punkte;
  // 1.12 slice 5 (D8): the gain envelope points of all clips, hintereinander. Own vector, reserved in the prescan before any push_back: ArrClip::hk points into it,
  // and the lane pointers into auto_punkte must not depend on it. Listed in je_bereich, so booked and locked with the snapshot (gesperrt_bytes).
  std::vector<ArrAutoPunkt, ArrSeiten<ArrAutoPunkt>> hk_punkte;
  ArrMStart mstart;           // machine offline render: the launch runs of the head key `maschine_start` (n = 0: none)
  ArrMzStromListe mstroeme;   // groove machines: every stream of every machine track once (ArrSpur::mzellen points into them); booked and locked with the snapshot (je_bereich)
  std::vector<ArrAudio*> audios;     // jedes genutzte Audio genau einmal (Referenz im Cache); der Callback liest es nie
  std::vector<int32_t> bk_refs;      // S20: slots of the graph store this snapshot holds a reference on (released by gib_wiedergabe)
  std::vector<int32_t> kit_refs;     // 1.9: slots of the kit store this snapshot holds a reference on (released by gib_wiedergabe)
  int64_t gesperrt_bytes = 0;        // Kopf und Felder: auf dem Konto gebucht (und gesperrt, wenn der Cache sperrt)
  static void* operator new(size_t n) { return arr_seiten_neu(n); }
  static void operator delete(void* p, size_t n) noexcept { arr_seiten_frei(p, n); }
};

// Nested groups: levels and order from gruppe_ausgang. Returns false (and names the group in *meldung) when a group is its own ancestor (a group into itself or a cycle); the
// snapshot keeps the flat defaults then. Bounded loops only (G passes), no allocation. Level = height, so a child is always on a lower level than its parent and the order
// puts every child before its parent; groups of one level keep index order, and a project without nesting gets the identity order on one level.
inline bool arr_gruppen_rechnen(ArrSnapshot& s, std::string* meldung = nullptr) {
  const auto eltern = [&s](int g) { const int p = s.gruppe_ausgang[g]; return p < 0 || p > ARR_GRUPPEN ? 0 : p; };   // a value outside 0..ARR_GRUPPEN (hand-built snapshot) counts as master
  for (int g = 0; g < ARR_GRUPPEN; ++g) {
    int p = eltern(g);
    int h = 0;
    while (p > 0 && p - 1 != g && h <= ARR_GRUPPEN) {   // walk up; reaching g again, or no end after G steps, is a cycle
      p = eltern(p - 1);
      ++h;
    }
    if (p > 0) {
      if (meldung) *meldung = "gruppen[nr " + std::to_string(g + 1) + "].ausgang: group output cycle";
      return false;
    }
  }
  uint8_t eb[ARR_GRUPPEN] = {};
  for (int pass = 0; pass < ARR_GRUPPEN; ++pass)
    for (int g = 0; g < ARR_GRUPPEN; ++g) {
      const int p = eltern(g);
      if (p > 0 && eb[p - 1] < eb[g] + 1) eb[p - 1] = static_cast<uint8_t>(eb[g] + 1);
    }
  int hoechste = 0, n = 0;
  for (int g = 0; g < ARR_GRUPPEN; ++g) {
    s.gruppen_ebene[g] = eb[g];
    hoechste = eb[g] > hoechste ? eb[g] : hoechste;
  }
  for (int lv = 0; lv <= hoechste; ++lv)
    for (int g = 0; g < ARR_GRUPPEN; ++g)
      if (eb[g] == lv) s.gruppen_ordnung[n++] = static_cast<uint8_t>(g);
  s.ebenen = static_cast<uint8_t>(hoechste + 1);
  return true;
}

// True when group `a` (1..ARR_GRUPPEN) is an ancestor of group `b` (the group `b` outputs into, directly or through other groups). A group is not its own ancestor.
// Bounded walk up from b; false for numbers out of range.
inline bool arr_ist_vorfahr(const ArrSnapshot& s, int a, int b) {
  if (a < 1 || a > ARR_GRUPPEN || b < 1 || b > ARR_GRUPPEN || a == b) return false;
  int p = s.gruppe_ausgang[b - 1];
  for (int h = 0; p > 0 && h < ARR_GRUPPEN; ++h) {
    if (p == a) return true;
    p = s.gruppe_ausgang[p - 1];
  }
  return false;
}

// S20: the sink tells the store whether the callback still uses a graph instance (published with release order each block). The store
// frees an instance only when no snapshot holds it AND the sink does not use it; otherwise the free waits for the next loader pass
// (precedent WarpWerk::liest). noexcept, lock-free on the reading side.
class ArrBkLeser {
 public:
  virtual bool nutzt(const CypherBk* h) const noexcept = 0;

 protected:
  ~ArrBkLeser() = default;
};

// 1.9: the same for the kit store (ArrAudioCache::kit_gib): the kit sink says, with acquire/release order, whether the callback still plays
// sounds of a Kit. A Kit is freed only when no snapshot holds it AND the sink does not use it. noexcept, lock-free on the reading side.
class ArrKitLeser {
 public:
  virtual bool nutzt(const Kit* k) const noexcept = 0;

 protected:
  ~ArrKitLeser() = default;
};

// 1.9: how the cache loads a kit folder. A function pointer, not a call of cdj::lade_kit, because arr_playback.cpp is compiled standalone
// (without kit.cpp) by dozens of test targets; main.cpp, render.cpp and the kit tests set cdj::lade_kit, the others leave it unset.
using ArrKitLader = std::unique_ptr<Kit> (*)(const std::string& ordner, std::string* fehler);

// Audio-Cache des Lade-Fadens: sha256 -> ArrAudio. Zählt gegen das gemeinsame Konto (speicher_budget_mib, Deck-Lader
// eingeschlossen) und gegen den Teilbetrag arr_budget. Nur aus einem Faden benutzen.
class ArrAudioCache {
 public:
  ArrAudioCache(SpeicherKonto* konto, int64_t arr_budget_bytes, bool sperren = true)
      : konto_(konto), budget_(arr_budget_bytes), sperren_(sperren) {}
  ~ArrAudioCache();
  ArrAudioCache(const ArrAudioCache&) = delete;
  ArrAudioCache& operator=(const ArrAudioCache&) = delete;
  // Liefert das Audio mit ref + 1 (neu geladen oder aus dem Cache). nullptr mit grund "audio_fehlt", "format" oder
  // "zu_gross".
  ArrAudio* hole(const std::string& sha256, const std::string& datei, int64_t frames, std::string& grund,
                 std::string& meldung);
  // ref − 1; bei 0 munlock, munmap, Konto zurück. K4: not while a launcher voice holds the audio (halter > 0) or a werk slot reads it: then the entry
  // stays (still booked in gesperrt_) on a deferred list until audio_nachholen frees it.
  void gib(ArrAudio* a);
  int audio_nachholen(const WarpWerk* w);   // K4: retries the deferred list (w: the werk to ask, nullptr: the one of setze_werk); returns how many were freed
  void setze_werk(const WarpWerk* w) { werk_ = w; }   // K4: gib() asks it too (before the thread starts)
  // Groove machines K1: a stream with halter > 0 outlives its snapshot. mstrom_uebernehmen moves such a stream (its booking and lock) from the snapshot to the cache and
  // returns true; false: halter is 0, the snapshot keeps it. mstrom_nachholen (loader thread, every pass) frees the deferred ones whose halter is 0, returns how many.
  bool mstrom_uebernehmen(ArrSnapshot& s, ArrMzStrom* m);
  int mstrom_nachholen();
  int mstrom_aufgeschoben() const { return static_cast<int>(mstrom_aufgeschoben_.size()); }
  // K1-Fix 8: Schnappschuss nach dem Bau buchen und (wenn der Cache sperrt) sperren; false mit grund "zu_gross"
  bool sperre(ArrSnapshot& s, std::string& grund, std::string& meldung);
  // Re-check of arr_budget once a load has named all its audio (shared audio now has ref > 1 and counts again; hole() cannot know the order of a load)
  bool budget_pruefen(std::string& grund, std::string& meldung) const;
  void entsperre(ArrSnapshot& s);   // vor dem Löschen: entsperren und zurückbuchen
  int64_t gesperrt() const { return gesperrt_; }
  int64_t budget() const { return budget_; }
  // Project switch (t_7e48295c): a snapshot handed to the kern is "out" until it comes back. While a new playback loads, the audio that only the
  // out snapshots hold (reference count equals the count of the out snapshots naming it) leaves the arr_budget check: the new playback replaces them at the
  // swap. Audio the new playback names too is shared (its count is higher) and stays counted. Only the arr_budget check relaxes, the shared account
  // (speicher_budget) still counts everything that is mapped, and nothing is freed early (the return ring and the warp engine's deferral stay the only way back).
  // Loader thread only; both calls key on the pointer, gib_wiedergabe ends the entry before the snapshot is deleted.
  void ausgeliefert(const ArrSnapshot* s);
  void zurueckgegeben(const ArrSnapshot* s);
  int eintraege() const { return static_cast<int>(audio_.size()); }

  // S20 graph store (same thread, same lifetime as the audio cache). The key is (track nr, graph name, hash of the file text): consecutive
  // snapshots with the same key share one instance, so editing a note or a knob rebuilds nothing and cuts no tail.
  void setze_bk_ordner(std::string ordner) { bk_ordner_ = std::move(ordner); }
  void setze_bk_leser(const ArrBkLeser* l) { bk_leser_ = l; }
  // Reads <bk_ordner>/<graph>.json, takes a reference on the instance for track nr (building it on a miss; never in the callback) and
  // returns its slot (>= 0, for ArrSnapshot::bk_refs) or -1 with grund "format" and meldung (the sample root is <bk_ordner>/samples).
  // effekt = true (arr-bk slice 3, an insert stage): the graph must be an EFFECT graph (it has an `eingang` node) and may have a latency up to `lat_max` samples (reported in *lat); the key of
  // the store entry carries `nr` like a track's, so an insert stage passes ARR_BK_INSERT_NR + global slot (never a track number).
  int32_t bk_hole(int nr, const std::string& graph, CypherBk** h, uint64_t* gen, std::string& grund, std::string& meldung, bool effekt = false, int lat_max = 0, int* lat = nullptr,
                  const std::string* modulation = nullptr);   // modulation: JSON array text of the track's own matrix (replaces the graph file's list; nullptr = the file as it is)
  void bk_gib(int32_t slot);   // reference - 1; at 0 free the instance, or defer the free while the sink still uses it
  bool bk_nachholen();         // free deferred instances the sink has let go of; true = something was freed
  int bk_eintraege() const;    // live instances (with at least one reference)
  int bk_aufgeschoben() const { return static_cast<int>(bk_aufgeschoben_.size()); }

  // 1.9 kit store (same thread, same lifetime). The key is the kit name plus mtime and size of <ordner>/<name>/kit.json: consecutive snapshots
  // share one Kit, a touched kit.json loads a new one. The bytes of all sounds are booked on the shared account (refused: "zu_gross") and
  // mlocked when the cache locks, because mlockall(MCL_CURRENT) of the core does not cover memory loaded after the start (spec E16).
  void setze_kit_ordner(std::string ordner) { kit_ordner_ = std::move(ordner); }
  void setze_kit_leser(const ArrKitLeser* l) { kit_leser_ = l; }
  void setze_kit_lader(ArrKitLader l) { kit_lader_ = l; }
  // plan 1.11 T4: are the effect-host ports there (Kern::host_ports_da())? Without them the loader refuses a host stage (host_fehlt). Before the load thread starts; default false, so a
  // loader without a core behind it (the offline render) refuses a playback that needs a host.
  void setze_host_da(bool da) { host_da_ = da; }
  bool host_da() const { return host_da_; }
  // Takes a reference on the Kit <name> (loading it on a miss; never in the callback) and returns its slot (>= 0, for ArrSnapshot::kit_refs),
  // or -1 with grund "format" (no loader, no folder, not loadable; meldung names <ordner>/<name>) or "zu_gross" (account or mlock).
  int32_t kit_hole(const std::string& name, const Kit** k, uint64_t* gen, std::string& grund, std::string& meldung);
  void kit_gib(int32_t slot);   // reference - 1; at 0 free the Kit (unbook, unlock), or defer the free while the sink still uses it
  bool kit_nachholen();         // free deferred Kits the sink has let go of; true = something was freed
  int kit_eintraege() const;    // live Kits (with at least one reference)
  int kit_aufgeschoben() const { return static_cast<int>(kit_aufgeschoben_.size()); }

 private:
  struct BkEintrag {
    std::string schluessel;    // empty = free slot
    CypherBk* h = nullptr;
    uint64_t gen = 0;
    int32_t ref = 0;
    int lat = 0;               // latency of an effect instance (arr-bk slice 3), reported again to every snapshot that shares it
  };
  std::string bk_ordner_;
  const ArrBkLeser* bk_leser_ = nullptr;
  std::vector<BkEintrag> bk_;
  std::vector<CypherBk*> bk_aufgeschoben_;   // reference count 0, but the sink still uses it
  uint64_t bk_zaehler_ = 0;
  struct KitEintrag {
    std::string schluessel;    // empty = free slot
    std::unique_ptr<Kit> k;
    uint64_t gen = 0;
    int32_t ref = 0;
    int64_t bytes = 0;         // booked on the account (and locked when the cache locks)
  };
  void kit_freigeben(KitEintrag&& e);   // unlock, unbook, free
  std::string kit_ordner_;
  const ArrKitLeser* kit_leser_ = nullptr;
  ArrKitLader kit_lader_ = nullptr;
  bool host_da_ = false;
  std::vector<KitEintrag> kit_;
  std::vector<KitEintrag> kit_aufgeschoben_;   // reference count 0, but the sink still uses it (memory stays booked until freed)
  uint64_t kit_zaehler_ = 0;
  SpeicherKonto* konto_;
  int64_t budget_;
  bool sperren_;
  int64_t gesperrt_ = 0;
  std::map<std::string, std::unique_ptr<ArrAudio>> audio_;
  std::vector<std::pair<const ArrSnapshot*, std::vector<std::string>>> draussen_;   // snapshots handed to the kern, with the sha256 of their audio
  int64_t ausgehend_bytes() const;   // bytes of the audio that only the snapshots in draussen_ hold
  struct MzAufgeschoben {
    ArrMzStrom* m;
    int64_t gebucht;   // bytes booked on the account (and locked when the cache locks) by the snapshot that held it; 0 for a snapshot that was never booked
  };
  std::vector<MzAufgeschoben> mstrom_aufgeschoben_;   // groove machines K1: still held by a launcher voice
  std::vector<ArrAudio*> audio_aufgeschoben_;   // K4: reference count 0, but a launcher voice or a werk slot still reads it
  const WarpWerk* werk_ = nullptr;
  bool audio_gehalten(const ArrAudio* a, const WarpWerk* w) const;
  void audio_freigeben(ArrAudio* a);
};

// A track the loader could play only in a reduced form (the playback loads): spur = track number, grund = reason code, meldung = the engine's text
struct ArrLadeWarnung {
  int spur = 0;
  std::string grund;
  std::string meldung;
};
struct ArrLadeErgebnis {
  std::unique_ptr<ArrSnapshot> snap;   // nullptr bei Fehler
  std::string grund;                   // "", "datei_fehlt", "format", "audio_fehlt", "zu_gross", "spur_bereich"
  std::string meldung;                 // für stderr, mit Feld und Wert
  std::vector<ArrLadeWarnung> warnungen;   // per-track warnings of a loaded snapshot (e.g. modulation_abgelehnt); the lader writes them beside the playback file
};

// Pfad der Wiedergabe-Datei (Spec 2.9): <ordner>/wiedergabe-<nr>.json
std::string wiedergabe_pfad(const std::string& ordner, int64_t nr);

// Liest, prüft und lädt. Der eine Lader für Kern und Render (Spec 2.1). Allokiert, Systemaufrufe: nie im Callback.
// offline: true only for the offline render (render.cpp): a stage with `linear` then keeps the property and the FIR latency; false (real-time playback, the default): it becomes the normal IIR EQ stage.
ArrLadeErgebnis lade_wiedergabe(const std::string& ordner, int64_t nr, ArrAudioCache& cache, bool offline = false);

// Gibt einen Schnappschuss frei (Referenzen im Cache zurück). Nur im Faden, der den Cache besitzt.
void gib_wiedergabe(ArrSnapshot* s, ArrAudioCache& cache);

}  // namespace cdj
