// Strudel machine (drum rack), plan 2026-12-16 W0-2: the parameter struct, the groups and EVERY limit of kit.json schema 3, in one place.
// The parser (kit.cpp), the voice DSP (kit_klangweg.h), the tail parser (net_erz.cpp), the tests and ADR 024 (amendment 2026-12) all cite
// this header, so the document and the code cannot drift apart. POD and constants only, no logic, no allocation: the voice start in the
// callback reads these structs.
//
// One name everywhere: the kit.json key, the tail code name in osc.json (`erz_parameter`, INTERFACES section 4.8), the member of
// KitKlangParam and the index enum (KP_ plus the key in capitals) are the same word (Strudel's hap key after alias resolution; loopBegin and
// loopEnd are loop_begin and loop_end). The wire code of row i is KIT_CODE_ERSTER + i. test_kit_param.cpp compares this table with the generated
// osc_addresses.h and with the member defaults of the struct; djk/contract/tests/test_erz_rack.py compares it with the key table of ADR 024.
//
// Per-pad value (this struct, from kit.json) and per-hit value (tail pair of /erz/ev) combine by the column `kombi`: a per-hit value
// overrides the pad value, except gain (multiplies) and nudge (adds). A pair is present only when the Strudel hap carried the key; an
// absent key means "the pad value applies" (and a pad without the key means "neutral", the bit in `gesetzt` is clear).
// Neutral = no bit set at all: such a voice takes the old fast path of the kit player, bit for bit.
#pragma once

#include <cstdint>

namespace cdj {

constexpr int KIT_CODE_ERSTER = 80;      // wire code of the first parameter (pan); parameter i has code 80 + i, 80..106
constexpr int KIT_CODE_VARIANTE = 107;   // wire flag, not a kit.json key: the pattern named the variant (`n`) itself, the group pick is off
// 108..111 stay reserved in osc.json; 16..79 (regler) and 128..255 (cc) stay the instrument ranges.

// Index of a per-pad parameter: the row in KIT_PARAM_FELDER, the bit in KitKlangParam::gesetzt and (plus KIT_CODE_ERSTER) the wire code.
enum KitParamIdx : int {
  KP_PAN = 0, KP_CUTOFF, KP_RESONANCE, KP_HCUTOFF, KP_HRESONANCE, KP_BANDF, KP_BANDQ, KP_LPENV,
  KP_LPATTACK, KP_LPDECAY, KP_LPSUSTAIN, KP_LPRELEASE, KP_FTYPE, KP_SHAPE, KP_DISTORT, KP_CRUSH, KP_COARSE,
  KP_DECAY, KP_SUSTAIN, KP_ROOM, KP_DELAY, KP_GAIN, KP_ACCELERATE, KP_LOOP, KP_LOOP_BEGIN, KP_LOOP_END, KP_NUDGE,
  KP_ANZAHL   // 27
};

enum KitParamArt : uint8_t {
  KP_ZAHL = 0,      // a JSON number in [min, max]
  KP_SCHALTER = 1,  // a JSON bool (true = 1.0); the tail carries 0 or 1
  KP_WAHL = 2       // ftype only: the strings "12db", "ladder", "24db" in kit.json (index 0, 1, 2 on the wire); a number 0..2 is refused in kit.json
};

enum KitParamKombi : uint8_t {
  KP_UEBERSCHREIBT = 0,   // a per-hit value replaces the pad value
  KP_MULTIPLIZIERT = 1,   // gain: pad gain x per-hit gain (and x velocity, which stays a field of its own)
  KP_ADDIERT = 2          // nudge: pad nudge + per-hit nudge (seconds)
};

// One row: the limits the kit.json parser refuses outside of and the tail parser clamps to. `vorgabe` is the superdough default that the DSP
// uses when a value is needed but absent (for example lpsustain when only lpenv is set); the group rules of the envelope (`decay` without
// `sustain` gives sustain 0.001 and so on) are pinned in test_kit_klangweg.cpp (W2-A), not here. A schema 3 key outside [min, max] is refused
// at load with its key name; a tail value outside is clamped (NaN is a format error), +-Inf clamps like any out-of-range value.
struct KitParamFeld {
  const char* schluessel;   // kit.json key = osc.json code name
  int code;                 // wire code in the tail of /erz/ev (0: no wire code, generator-side key)
  KitParamArt art;
  KitParamKombi kombi;
  double min, max, vorgabe;
};

inline constexpr KitParamFeld KIT_PARAM_FELDER[KP_ANZAHL] = {
    //  key           code art          kombi             min     max      default  (unit, source of the limit)
    {"pan",          80,  KP_ZAHL,    KP_UEBERSCHREIBT, 0.0,    1.0,     0.5},      // 0.5 centre; superdough StereoPanner, 2 * pan - 1
    {"cutoff",       81,  KP_ZAHL,    KP_UEBERSCHREIBT, 20.0,   20000.0, 20000.0},  // Hz, stage A low pass; setting it switches stage A on
    {"resonance",    82,  KP_ZAHL,    KP_UEBERSCHREIBT, 0.0,    50.0,    1.0},      // dB (Web Audio LP/HP Q semantics, Strudel scale 0..50)
    {"hcutoff",      83,  KP_ZAHL,    KP_UEBERSCHREIBT, 20.0,   20000.0, 20.0},     // Hz, stage B high pass; setting it switches stage B on
    {"hresonance",   84,  KP_ZAHL,    KP_UEBERSCHREIBT, 0.0,    50.0,    1.0},      // dB
    {"bandf",        85,  KP_ZAHL,    KP_UEBERSCHREIBT, 20.0,   20000.0, 1000.0},   // Hz, band pass centre (stage A when there is no cutoff)
    {"bandq",        86,  KP_ZAHL,    KP_UEBERSCHREIBT, 0.1,    100.0,   1.0},      // linear Q
    {"lpenv",        87,  KP_ZAHL,    KP_UEBERSCHREIBT, -16.0,  16.0,    1.0},      // octaves of filter envelope depth, negative inverts
    {"lpattack",     88,  KP_ZAHL,    KP_UEBERSCHREIBT, 0.0,    10.0,    0.005},    // s; the DSP raises attack and decay to at least 0.001 s
    {"lpdecay",      89,  KP_ZAHL,    KP_UEBERSCHREIBT, 0.0,    10.0,    0.14},     // s
    {"lpsustain",    90,  KP_ZAHL,    KP_UEBERSCHREIBT, 0.0,    1.0,     0.0},
    {"lprelease",    91,  KP_ZAHL,    KP_UEBERSCHREIBT, 0.0,    10.0,    0.1},      // s; the DSP raises it to at least 0.01 s
    {"ftype",        92,  KP_WAHL,    KP_UEBERSCHREIBT, 0.0,    2.0,     0.0},      // 0 = 12 dB, 1 = ladder (approximated by the 24 dB cascade), 2 = 24 dB
    {"shape",        93,  KP_ZAHL,    KP_UEBERSCHREIBT, 0.0,    1.0,     0.0},      // superdough shape curve incl. shapevol
    {"distort",      94,  KP_ZAHL,    KP_UEBERSCHREIBT, 0.0,    10.0,    0.0},      // superdough distort curve, k = expm1(distort), incl. distortvol
    {"crush",        95,  KP_ZAHL,    KP_UEBERSCHREIBT, 1.0,    16.0,    16.0},     // bits
    {"coarse",       96,  KP_ZAHL,    KP_UEBERSCHREIBT, 1.0,    64.0,    1.0},      // sample and hold factor
    {"decay",        97,  KP_ZAHL,    KP_UEBERSCHREIBT, 0.001,  10.0,    0.001},    // s
    {"sustain",      98,  KP_ZAHL,    KP_UEBERSCHREIBT, 0.0,    1.0,     1.0},      // level; with decay set and sustain absent the DSP uses 0.001
    {"room",         99,  KP_ZAHL,    KP_UEBERSCHREIBT, 0.0,    1.0,     0.0},      // send to fx/3 (W2-G: share of the stream's track strip)
    {"delay",        100, KP_ZAHL,    KP_UEBERSCHREIBT, 0.0,    1.0,     0.0},      // send to fx/4 (W2-G: share of the stream's track strip)
    {"gain",         101, KP_ZAHL,    KP_MULTIPLIZIERT, 0.0,    4.0,     1.0},      // linear, +12 dB at most per factor (pad gain x per-hit gain can reach 16, +24 dB); postgain is folded in by the generator
    {"accelerate",   102, KP_ZAHL,    KP_UEBERSCHREIBT, -0.9,   7.0,     0.0},      // rate * (1 + accelerate * min(t, W) / W), W = pad window duration: the factor stays in [0.1, 8]
    {"loop",         103, KP_SCHALTER, KP_UEBERSCHREIBT, 0.0,   1.0,     0.0},      // loops [loop_begin, loop_end) while the note is held; needs `halten` (refused at load without it)
    {"loop_begin",   104, KP_ZAHL,    KP_UEBERSCHREIBT, 0.0,    1.0,     0.0},      // fraction of the WHOLE sound buffer (as superdough), clamped into the pad window at load
    {"loop_end",     105, KP_ZAHL,    KP_UEBERSCHREIBT, 0.0,    1.0,     1.0},      // loop_begin < loop_end is checked after the clamp
    {"nudge",        106, KP_ZAHL,    KP_ADDIERT,       -0.5,   0.5,     0.0},      // s, onset offset; an onset that would land before the current block plays at its start
};

// Generator-side keys (kit level at the top of kit.json and, as an override, on a sound). The core parses and range-checks them, the
// generator applies them (W3-B): offsets of the onset in ms and of the velocity as an amount of the velocity, deterministic per hit.
inline constexpr KitParamFeld KIT_HUMANIZE_FELDER[2] = {
    {"humanize_ms",  0, KP_ZAHL, KP_UEBERSCHREIBT, 0.0, 30.0, 0.0},
    {"humanize_vel", 0, KP_ZAHL, KP_UEBERSCHREIBT, 0.0, 0.5,  0.0},
};

// The per-pad defaults of one sound, read from kit.json (schema 3) in the net thread. A bit of `gesetzt` (1u << KitParamIdx) says the key is
// present; a clear bit means neutral for that parameter. The values of clear bits stay at the table default and are not read.
struct KitKlangParam {
  uint32_t gesetzt = 0;
  float pan = 0.5f;
  float cutoff = 20000.0f, resonance = 1.0f, hcutoff = 20.0f, hresonance = 1.0f, bandf = 1000.0f, bandq = 1.0f;
  float lpenv = 1.0f, lpattack = 0.005f, lpdecay = 0.14f, lpsustain = 0.0f, lprelease = 0.1f;
  uint8_t ftype = 0;                       // 0 = 12 dB, 1 = ladder, 2 = 24 dB
  float shape = 0.0f, distort = 0.0f, crush = 16.0f, coarse = 1.0f;
  float decay = 0.001f, sustain = 1.0f, room = 0.0f, delay = 0.0f, gain = 1.0f, accelerate = 0.0f;
  bool loop = false;
  float loop_begin = 0.0f, loop_end = 1.0f;   // fractions of the whole sound buffer
  float nudge = 0.0f;
};

// Groups of a kit (schema 3 `gruppen`, plan W3-A): a group is several notes the player picks from when the pattern names the head.
enum KitGruppenArt : uint8_t {
  KG_RR = 0,         // round robin: the members in order, one step per onset
  KG_ZUFALL = 1,     // random, deterministic per (stream, group, onset sample)
  KG_SCHICHTEN = 2   // velocity layers: `schwellen` split the members into layers, round robin inside a layer
};

constexpr int KIT_GRUPPEN_MAX = 128;       // groups per kit (a group has two members at least, a kit has 256 notes)
constexpr int KIT_GRUPPE_NOTEN_MAX = 32;   // members per group
constexpr int KIT_SCHICHTEN_MAX = 8;       // layers per group, so at most 7 thresholds

struct KitGruppe {
  KitGruppenArt art = KG_RR;
  uint8_t n_noten = 0;                     // 2..KIT_GRUPPE_NOTEN_MAX; noten[0] is the head, the note the pattern names
  uint8_t n_schwellen = 0;                 // KG_SCHICHTEN only: layers - 1, ascending in (0, 1); n_noten must divide evenly into n_schwellen + 1 layers
  int16_t noten[KIT_GRUPPE_NOTEN_MAX] = {};   // notes 0..255 of the kit (128 and up: the additional kit)
  float schwellen[KIT_SCHICHTEN_MAX - 1] = {};
};

}  // namespace cdj
