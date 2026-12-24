// Size constants of the Arrangement and the strip field layout (out of arrangement.h, pure move: the lines are unchanged, the static_asserts keep the
// constants and the buffers of the neighbour modules in step). Part of arrangement.h: include arrangement.h, not this file.
#pragma once

#include <cstdint>

#include "cypherdj/arr_arbeit.h"
#include "cypherdj/arr_auto_slot.h"
#include "cypherdj/arr_host_stufe.h"
#include "cypherdj/arr_inserts.h"
#include "cypherdj/arr_pdc.h"
#include "cypherdj/arr_returns.h"
#include "cypherdj/arr_types.h"
#include "cypherdj/arr_playback.h"

namespace cdj {

constexpr int ARR_BLOCK = 1024;         // größter Teilblock (= MIX_BLOCK; Kern::audio teilt danach)
static_assert(PDC_BLOCK_MAX == ARR_BLOCK, "ArrPdc::verzoegere() takes the longest block of the mixer");
static_assert(ARR_HOST_BLOCK == ARR_BLOCK, "ArrHostStufe::block() takes the longest block of the mixer");
constexpr int ARR_STIMMEN = 8 * ARR_SPUREN;    // gleichzeitig klingende Audio-Clips (fester Pool), je Spur wie bei 8 Spuren (E3)
constexpr int ARR_NAHT = 96;            // Kurzblende an Naht, Stopp und Tausch (2 ms, wie ERZ_AUS)
constexpr int ARR_EIN = 32;             // Kurz-Einblende beim Einstieg mitten in einen Clip (wie ERZ_EIN)
constexpr int ARR_STUMM_BLENDE = 480;   // Mute und Solo: 10 ms
constexpr int ARR_OFFEN = 32 * ARR_SPUREN;     // offene Noten (Off ausstehend), Liste fester Größe, je Spur wie bei 8 Spuren (E3)
constexpr int ARR_KLICK_LAENGE = 96;    // Metronom-Klick, Form wie der Prüfklick (click.h)
constexpr int ARR_ZIEL_BLENDE = 480;    // 1.10: Ziel-Wechsel einer Spur (master ↔ Gruppe) blendet über 10 ms
constexpr int ARR_PM = ARR_SPUREN + ARR_GRUPPEN;   // strip index of the production master: 0..127 tracks, 128..143 groups, 144 PM (returns 145..152)
constexpr int ARR_RET0 = ARR_PM + 1;              // 1.10 Slice 3 (P2): the return strips follow the PM, no existing index moves
constexpr int ARR_STREIFEN = ARR_PM + 1 + ARR_RETURNS;
// Fields per strip: 0 fader (dB), 1 pan, 2 mute, 3 solo. Tracks and groups: 4..7 send to return 1..4 (dB), 13..16 send to return 5..8. Returns: 4 hall on, 5..10 hall pre, decay, size, low, highcut, tail.
constexpr int ARR_FELDER = 24;   // loop deck channel strip KZ1: 11 -> 13 (the track EQ fields 10..12); container core K6: 13 -> 17 (the sends to returns 5..8, fields 13..16); K7: 17 -> 21 (track trim, fields 17..20: ARR_F_TRIM and the three kill fields; the track pfl rides on ARR_F_CUE); loop lane strip K1: 21 -> 24 (fields 21..23: spur/<n>/fx/1..3)
constexpr int ARR_F_SEND0 = 4;
constexpr int ARR_F_SEND4 = 13;   // K6: the sends to returns 5..8 sit behind the track EQ fields so that no existing field moves
constexpr int ARR_F_SEND_BLOCK = 4;   // the sends to returns 1..4 sit at fields 4..7, those to returns 5..8 at 13..16: a fixed field layout, guarded by the two asserts on arr_f_send below
constexpr int arr_f_send(int r) { return r < ARR_F_SEND_BLOCK ? ARR_F_SEND0 + r : ARR_F_SEND4 + (r - ARR_F_SEND_BLOCK); }   // field of the send to return r (0-based)
// Live modules task 6: field 8 of a GROUP strip is its headphone cue switch (grp/<n>/cue). Groups use 0..3 and the sends 4..7, so 8 is free there (the return fields 8..10 belong to the return strips).
constexpr int ARR_F_CUE = 8;
static_assert(ARR_F_CUE >= ARR_F_SEND0 + ARR_F_SEND_BLOCK && ARR_F_CUE < ARR_FELDER, "the group cue field must not collide with the sends");
constexpr int ARR_F_FILTER = 9;   // loop deck K7a: spur/<n>/filter of a track (-1..+1); groups, returns and the PM never use it
static_assert(ARR_F_FILTER > ARR_F_CUE && ARR_F_FILTER < ARR_FELDER, "the track filter field must not collide with the sends or the group cue field");
// Loop deck channel strip KZ1: spur/<n>/eq/{tief,mitte,hoch} of a track (dB, -200 = kill), fields 10, 11, 12. Return strips use 8..10 for their hall values and tracks never read those, so the index 10 overlaps by design.
constexpr int ARR_F_EQ0 = 10;
static_assert(ARR_F_EQ0 > ARR_F_FILTER && ARR_F_EQ0 + 2 < ARR_FELDER, "the track EQ fields must follow the filter field and fit into the strip");
constexpr int ARR_F_TRIM = 17;    // container core K7: spur/<n>/trim of a track (dB, before the strip)
constexpr int ARR_F_KILL0 = 18;   // container core K7: spur/<n>/kill/{tief,mitte,hoch} of a track (fields 18..20, 0/1)
constexpr int ARR_F_FX0 = 21;     // loop lane strip K1: spur/<n>/fx/{1,2,3} of a track (fields 21..23, 0/1: beat FX unit 1, unit 2, the FX 3 bus)
static_assert(ARR_F_FX0 == ARR_F_KILL0 + 3 && ARR_F_FX0 + 2 < ARR_FELDER, "the track fx fields follow the kill fields and fit into the strip");
static_assert(ARR_F_TRIM > arr_f_send(ARR_RETURNS - 1) && ARR_F_KILL0 == ARR_F_TRIM + 1 && ARR_F_KILL0 + 2 < ARR_FELDER, "the track trim and kill fields follow the sends and fit into the strip");
static_assert(ARR_F_SEND4 > ARR_F_EQ0 + 2 && arr_f_send(ARR_RETURNS - 1) < ARR_FELDER, "the sends to returns 5..8 follow the EQ fields and fit into the strip");
static_assert(ARR_KETTE_PM == ARR_PM && ARR_KETTE_RET0 == ARR_RET0 && ARR_KETTEN == ARR_STREIFEN, "the chain index is the strip index");
static_assert(ARR_BLOCK == INS_BLOCK, "the insert scratch buffers must match the block size");
static_assert(ARR_BLOCK == ARR_RET_BLOCK, "the return buffers must match the block size");
static_assert(ARR_BLOCK == INS_BLOCK && sizeof(ArrArbeit::rb_l) == sizeof(float) * ARR_BLOCK, "the per-lane scratch buffers must match the block size");
static_assert(sizeof(ArrArbeit::rack_l) == sizeof(float) * ARR_BLOCK && sizeof(ArrArbeit::kit_l) == sizeof(float) * ARR_BLOCK, "the rack and Kit lane scratch must match the block size");


}  // namespace cdj
