// Scheibe 11, Task 4: Regler-Tabelle gegen INTERFACES §1.5 und Standard-Kurven gegen §7.2.
#include <cstdio>
#include <cstring>
#include <iterator>
#include <string>
#include <vector>

#include "check.h"
#include "cypherdj/signalbox/controls.h"
#include "cypherdj/signalbox/signalbox.h"
#include "cypherdj/signalbox/types.h"
#include "cypherdj/signalbox/insert_zahlen.h"
#include "cypherdj/signalbox/tool_controls.h"
#include "cypherdj/pult_table.h"

using namespace cypherdj::stellwerk;
namespace iz = cypherdj::insert_zahlen;

namespace {
// nested groups task 1: groups 9..16 are appended at the end of the table: 8 x 4 controls (fader, pan, mute, solo) + 4 returns x 8 sends
constexpr int GRUPPEN_NEU_ZEILEN = GRP_REGLER_GRUPPEN_NEU * 4 + RET_REGLER_RETURNS_ALT * GRP_REGLER_GRUPPEN_NEU;
constexpr int RETURNS_ACHT_ZEILEN = (RET_REGLER_RETURNS - RET_REGLER_RETURNS_ALT) * (SPUR_REGLER_SPUREN_ALT + GRP_REGLER_GRUPPEN_ALLE + 11);   // container core K6: ret/5..8, 59 rows each, the very last rows (behind strom/16/bk/64)
constexpr int GRUPPEN_CUE_ZEILEN = GRP_REGLER_GRUPPEN_ALLE;   // live modules task 6: grp/1..16/cue at the very end
constexpr int SPUR_BK_ZEILEN = SPUR_BK_SLOTS_VORN * SPUR_BK_KNOEPFE;   // production plan task 8: spur/<slot>/bk/<k> at the very end (behind master/bk/*), 16 x 64 (slots 17..32 are appended at the very end of the table, SPUR_BK_HINTEN)
// groove machines K5: spur/17..32/bk/1..64, 16 x 64, the very last block (behind maschine/4/fill)
constexpr int CLOCK_ZEILEN = 1;   // Link and clock task 6: the row `clock`, the very last row of the table (behind spur/32/bk/64)
constexpr int FARBE_KANAL_ZEILEN = cdj::PULT_PLACES + cdj::PULT_BUSSE;   // colour type per channel: <k>/color/art for every place strip and the four buses, behind clock
constexpr int FARBE_SPUR_ZEILEN = 128;   // colour type per arrangement track: spur/1..128/color/art, the very last rows
constexpr int FARBE_ZEILEN = FARBE_KANAL_ZEILEN + FARBE_SPUR_ZEILEN;
constexpr int PLUGI_ZEILEN = REGLER_PLUGI_HOSTS * REGLER_PLUG_KNOEPFE;   // ADR 052: plugi/<s>/k<m>, 2 instrument hosts x 16 knobs, the very last block (behind spur/128/color/art)
constexpr int SPUR_BK_HINTEN = (SPUR_BK_SLOTS - SPUR_BK_SLOTS_VORN) * SPUR_BK_KNOEPFE;
constexpr int SPUR_FILTER_ZEILEN = SPUR_FILTER_N;   // loop deck K7a: spur/1..32/filter, the very last rows (behind spur/16/bk/64)
constexpr int SPUR_EQ_ZEILEN = 3 * SPUR_EQ_N;   // loop deck channel strip KZ1: spur/<n>/eq/{tief,mitte,hoch}, n = 1..32, the very last rows (behind spur/32/filter)
constexpr int STROM_BK_ZEILEN = STROM_BK_STROEME * BK_REGLER_N;   // container core K2: strom/<n>/bk/<k>, n = 1..16, the very last rows (behind spur/32/eq/hoch)
constexpr int SPUR_ZEILEN_K7 = 5 * SPUR_REGLER_SPUREN_ALT;   // container core K7: spur/<n>/{pfl,trim,kill/tief,kill/mitte,kill/hoch}, n = 1..32, the very last rows (behind ret/8/*)
constexpr int SPUR_FX_ZEILEN = 3 * SPUR_REGLER_SPUREN_ALT;   // loop lane strip K1: spur/<n>/fx/{1,2,3}, n = 1..32, the very last rows (behind the K7 rows)
// strand 1 slice 6.1: tracks 33..128, 24 rows each, the very last block (behind the fx rows of the first 32 tracks)
constexpr int SPUR_ZEILEN_NEU = (SPUR_REGLER_SPUREN - SPUR_REGLER_SPUREN_ALT) * 24;
// strand 2 slice 2: plug/<h>/k<m>, 8 effect hosts x 16 knobs, the very last block (behind spur/128/fx/3)
constexpr int PLUG_ZEILEN = REGLER_PLUG_HOSTS * REGLER_PLUG_KNOEPFE;
// live stream compressor: strom/<n>/komp/{an,schwelle,ratio,attack,release,makeup,mix,sc}, 16 streams x 8 fields, the very last block (behind plug/8/k16)
constexpr int STROM_KOMP_ZEILEN = STROM_BK_STROEME * STROM_KOMP_FELDER;
// groove machines K4: maschine/<platz>/fill, 4 places, the very last block (behind strom/16/komp/sc)
constexpr int MASCHINE_ZEILEN = MASCHINE_PLAETZE;
// effect chains: per place strip and the master on and mix per slot, the graph knobs of the further slots and the order row; the very last block (behind plugi/2/k16)
constexpr int CHAIN_STRIPS = cdj::PULT_PLACES + 1;
constexpr int CHAIN_STRIP_ZEILEN = 2 * cdj::PULT_CHAIN_SLOTS + (cdj::PULT_CHAIN_SLOTS - 1) * BK_REGLER_N + 1;
constexpr int CHAIN_ZEILEN = CHAIN_STRIPS * CHAIN_STRIP_ZEILEN;
constexpr int SPUR_ZEILEN_HINTEN = SPUR_ZEILEN_K7 + SPUR_FX_ZEILEN + SPUR_ZEILEN_NEU + PLUG_ZEILEN + STROM_KOMP_ZEILEN + MASCHINE_ZEILEN + SPUR_BK_HINTEN + (CLOCK_ZEILEN + FARBE_ZEILEN + PLUGI_ZEILEN) + CHAIN_ZEILEN;   // everything behind ret/8/* (with the plug rows, the stream compressor rows and the machine rows)
// The insert block (ins/komp/1/an up to the last ins/bild row) is laid out from docs/interfaces/insert_module.json:
// iz::<KIND>_START is the offset of a kind inside the block, iz::ZEILEN_GESAMT its size (insert_zahlen.h, generated).
// The tests below only pin where the block starts (VOR_INS) and the layout inside one instance.
// The absolute pins below were recorded with four containers. Every further place strip adds its rows at fixed spots:
// 24 strip rows in front of the arrangement tracks, 8 bk/1..8 behind them, 16 mix tool rows, 56 bk/9..64 behind the inserts, 1 color/art behind clock.
constexpr int PLAETZE_BEIM_PIN = 4, MASCHINEN_BEIM_PIN = 4;   // what the console had when the pins were recorded: frozen
constexpr int RET_MIT_GRAPH = 2;                 // fx/3 and fx/4 carry graph knobs like a place strip
constexpr int MEHR = cdj::PULT_PLACES - PLAETZE_BEIM_PIN;
constexpr int VORN = 24 * MEHR;                  // shift of the rows behind the strip rows
constexpr int VORN_BK = VORN + 8 * MEHR;         // shift behind the bk/1..8 rows
constexpr int VORN_WERKZEUG = VORN_BK + 16 * MEHR;   // shift behind the mix tool block
constexpr int BK_BREIT = (cdj::PULT_PLACES + RET_MIT_GRAPH) * 56;      // bk/9..64 of every place strip, fx/3 and fx/4
constexpr int BK_BIS_32 = (cdj::PULT_PLACES + RET_MIT_GRAPH) * 24;     // bk/9..32 of the same channels
constexpr int BK_BREIT_MEHR = 56 * MEHR;
constexpr int VOR_INS = 810 + VORN_WERKZEUG;   // rows in front of ins/komp/1/an: the tool block (a pin: it moves only when a row is added in front of the inserts)
constexpr int NACH_INS = VOR_INS + iz::ZEILEN_GESAMT;   // index of the first row behind the insert block (deck/1/bk/9 since the container core)
constexpr int MASTER_BK_ZEILEN = BK_REGLER_N;   // master insert graph: master/bk/1..64 at the very end (behind grp/<n>/cue)
const ReglerTabelle& tab() {
  static ReglerTabelle t;
  return t;
}
const ReglerDef& d(const char* pfad) {
  static const ReglerDef leer{};   // fehlt der Pfad, prüfen die Fälle gegen einen leeren Eintrag und werden rot
  const int r = tab().suche(pfad);
  PRUEFE(r >= 0);
  return r >= 0 ? tab().def(r) : leer;
}
}  // namespace

FALL(zahl_der_regler_und_kanaele) {
  // 4 Decks x 21 (mit transport), 8 Erzeuger x 16, 2 Pads x 16, 4 Busse x 15 (ohne ziel), 18 globale (seit Keylock 3
  // mit `keylock`, seit 2026-10-10 mit `master/pfl`, seit 2026-10-11 mit `color/art` und `color/param`), dazu 14 Quellkanäle
  // x 8 `komp/*` (2026-10-11, mit komp/sc): 436; D1 K1/E3: dazu 32 Spuren x 4 Spur-Regler (spur/<n>/*, global): 564;
  // 1.10 Slice 1: dazu 8 Gruppen x 4 Gruppen-Regler (grp/<n>/*) und pm/fader: 597; S5r: dazu 12 Graph-Kanäle x 8
  // Graph-Regler (<kanal>/bk/<1..8>): 693; 1.10 Slice 3: dazu 128 + 32 Sends, 16 Return-Regler und 28 Hall-Regler: 897
  // S14: plus 2 send returns x 8 graph knobs (fx/3, fx/4): 913
  // 1.15 A1b: plus the mix tools, 345 rows (gate 9 x 13, utility 7 x 17, multiband 24 x 4, limiter 3 x 4, spektrum/kanal): 1258
  // 1.10 slice 4a T1: plus the 120 insert rows ins/komp/<1..12>/<10 parameters>: 1378
  // 1.10 slice 4b T12: plus the eq rows (59 per instance, 1 instance) and the saett rows (4 per instance, 1 instance): 1378 + 63 = 1441.
  // The pool sizes are the measured ones (T11): a change of either is a decision with a new measurement, and this pin goes red first.
  // 2026-11-06: the eq pool has 2 instances (Andreas' decision of 2026-11-05, lane measured quiet): 59 more rows.
  PRUEFE_GLEICH(tab().anzahl(), 357 + 4 * 8 + VORN_BK + 204 + 2 * 8 + WERKZEUG_REGLER + iz::ZEILEN_GESAMT + BK_BREIT + GRUPPEN_NEU_ZEILEN + GRUPPEN_CUE_ZEILEN + MASTER_BK_ZEILEN + SPUR_BK_ZEILEN + SPUR_FILTER_ZEILEN + SPUR_EQ_ZEILEN + STROM_BK_ZEILEN + RETURNS_ACHT_ZEILEN + SPUR_ZEILEN_HINTEN);   // + the 48 rack rows (slice 4c), + the 3 ins/lim rows per limiter, + the 4 ins/host rows (plan 1.11), + the 5 ins/utility rows per instance (arr-fx)
  // 1.10 slice 4c T15: plus the 48 rack macro rows rack/<1..12>/m1..m4: 1500 + 48 = 1548.
  // Master limiter: plus the 3 rows ins/lim/1/{an,decke,abklingen}: 1548 + 3 = 1551.
  // Plan 1.11 T4: plus the 4 rows ins/host/1..4/an: 1551 + 4 = 1555.
  // arr-fx slice 1: plus the utility kind, 8 instances x 5 rows (an, breite, mono_unter, gain, balance), appended last: 1555 + 40 = 1595.
  // arr-fx slice 2: the pools grow to 8 EQs (+6 x 59), 4 saturators (+3 x 4) and 2 limiters (+3): 1595 + 354 + 12 + 3 = 1964; rack, lim, host and utility rows move up.
  // arr-bk slice 3: plus the bk kind, 8 instances x 9 rows (an, k1..k8), appended last: 1964 + 72 = 2036 (2608 since strand 1 slice 1, 8068 since slice 3) of the ceiling 4096.
  PRUEFE_GLEICH(tab().anzahl(), 609 + 201 + VORN_WERKZEUG + iz::ZEILEN_GESAMT + BK_BREIT + GRUPPEN_NEU_ZEILEN + GRUPPEN_CUE_ZEILEN + MASTER_BK_ZEILEN + SPUR_BK_ZEILEN + SPUR_FILTER_ZEILEN + SPUR_EQ_ZEILEN + STROM_BK_ZEILEN + RETURNS_ACHT_ZEILEN + SPUR_ZEILEN_HINTEN);
  PRUEFE_GLEICH(tab().anzahl(), NACH_INS + BK_BREIT + GRUPPEN_NEU_ZEILEN + GRUPPEN_CUE_ZEILEN + MASTER_BK_ZEILEN + SPUR_BK_ZEILEN + SPUR_FILTER_ZEILEN + SPUR_EQ_ZEILEN + STROM_BK_ZEILEN + RETURNS_ACHT_ZEILEN + SPUR_ZEILEN_HINTEN);   // nested groups task 1: + 64 rows of groups 9..16 at the end; 64-knob widening: 2564 + 8 x 32 (ins/bk/<n>/k33..k64) + 14 x 32 (<kanal>/bk/33..64 of 12 channels, fx/3, fx/4) of the ceiling 4096
  // the contract (INTERFACES 1.5) says indices 1258 to 1377: the table counts the 4 deck/<n>/transport rows, the dump of stellwerk_regler_liste does not (1374 lines)
  PRUEFE_GLEICH(tab().suche("ins/komp/1/an"), VOR_INS);
  PRUEFE_GLEICH(tab().suche("ins/komp/100/an"), VOR_INS + 99 * iz::KOMP_ZEILEN_JE);
  PRUEFE_GLEICH(tab().suche("ins/komp/160/sc"), VOR_INS + (iz::KOMP_INSTANZEN - 1) * iz::KOMP_ZEILEN_JE + 9);
  PRUEFE_GLEICH(tab().suche("ins/komp/1/glue"), VOR_INS + 10);   // strand 13 slice 1: glue and auto follow sc of the same instance
  PRUEFE_GLEICH(tab().suche("ins/komp/1/auto"), VOR_INS + 11);
  PRUEFE_GLEICH(tab().suche("ins/komp/2/an"), VOR_INS + iz::KOMP_ZEILEN_JE);
  PRUEFE_GLEICH(tab().suche("ins/komp/160/auto"), VOR_INS + iz::KOMP_ZEILEN - 1);   // 160 x 12 rows, 810..2729
  PRUEFE(tab().suche("ins/komp/161/an") < 0);
  // strand 1 slice 3b: the eq block starts at 2410 (+1380: 138 more compressors than in slice 1) and holds 160 x 59 rows (2410..11849; 1770..7433 in slice 3; 160 x 85 rows, 2410..16009, since strand 5 slice 2). slice 4b: the eq block follows the komp block (indices 1378 to 1849, eight instances of 59 since arr-fx slice 2), then the saett block (1850 to 1865, four of 4)
  PRUEFE_GLEICH(tab().suche("ins/eq/1/an"), VOR_INS + iz::EQ_START);
  PRUEFE_GLEICH(tab().suche("ins/eq/1/b8/platz"), VOR_INS + iz::EQ_START + 58);
  PRUEFE_GLEICH(tab().suche("ins/eq/1/d1/dyn"), VOR_INS + iz::EQ_START + 59);   // strand 5 slice 2: the dynamic rows follow b8/platz of the same instance
  PRUEFE_GLEICH(tab().suche("ins/eq/1/dyn_release"), VOR_INS + iz::EQ_START + iz::EQ_ZEILEN_JE - 2);
  PRUEFE_GLEICH(tab().suche("ins/eq/1/sc"), VOR_INS + iz::EQ_START + iz::EQ_ZEILEN_JE - 1);   // strand 5 slice 4: the key row closes the instance
  PRUEFE_GLEICH(tab().suche("ins/eq/2/an"), VOR_INS + iz::EQ_START + iz::EQ_ZEILEN_JE);
  PRUEFE_GLEICH(tab().suche("ins/eq/160/b8/platz"), VOR_INS + iz::EQ_START + (iz::EQ_INSTANZEN - 1) * iz::EQ_ZEILEN_JE + 58);
  PRUEFE_GLEICH(tab().suche("ins/eq/160/dyn_release"), VOR_INS + iz::EQ_START + iz::EQ_ZEILEN - 2);
  PRUEFE_GLEICH(tab().suche("ins/eq/160/sc"), VOR_INS + iz::EQ_START + iz::EQ_ZEILEN - 1);
  PRUEFE(tab().suche("ins/eq/161/an") < 0);   // pool 160 (strand 1 slice 3b; 96 in slice 3)
  PRUEFE_GLEICH(tab().suche("ins/saett/1/an"), VOR_INS + iz::SAETT_START);
  PRUEFE_GLEICH(tab().suche("ins/saett/4/mix"), VOR_INS + iz::SAETT_START + 3 * iz::SAETT_ZEILEN_JE + 3);
  PRUEFE_GLEICH(tab().suche("ins/saett/1/kurve"), VOR_INS + iz::SAETT_START + 4);   // strand 5 slice 1: kurve and decke follow mix
  PRUEFE_GLEICH(tab().suche("ins/saett/4/decke"), VOR_INS + iz::SAETT_START + 3 * iz::SAETT_ZEILEN_JE + 5);
  PRUEFE_GLEICH(tab().suche("ins/saett/1/knie"), VOR_INS + iz::SAETT_START + 6);   // strand 13 slice 2: knie follows decke
  PRUEFE_GLEICH(tab().suche("ins/saett/2/an"), VOR_INS + iz::SAETT_START + iz::SAETT_ZEILEN_JE);
  PRUEFE_GLEICH(tab().suche("ins/saett/32/decke"), VOR_INS + iz::SAETT_START + iz::SAETT_ZEILEN - 2);   // pool 32 since strand 5 slice 3 (4 until then)
  PRUEFE_GLEICH(tab().suche("ins/saett/32/knie"), VOR_INS + iz::SAETT_START + iz::SAETT_ZEILEN - 1);
  PRUEFE(tab().suche("ins/saett/33/an") < 0);
  // slice 4c: the rack block follows the saett block (1866 to 1913)
  PRUEFE_GLEICH(tab().suche("rack/1/m1"), VOR_INS + iz::RACK_START);
  PRUEFE_GLEICH(tab().suche("rack/12/m4"), VOR_INS + iz::RACK_START + 47);
  // master limiter: the lim block is appended after the rack block (1914 to 1919, two instances of 3)
  PRUEFE_GLEICH(tab().suche("ins/lim/1/an"), VOR_INS + iz::LIM_START);
  PRUEFE_GLEICH(tab().suche("ins/lim/1/decke"), VOR_INS + iz::LIM_START + 1);
  PRUEFE_GLEICH(tab().suche("ins/lim/1/abklingen"), VOR_INS + iz::LIM_START + 2);
  PRUEFE_GLEICH(tab().suche("ins/lim/2/abklingen"), VOR_INS + iz::LIM_START + 5);
  PRUEFE_GLEICH(tab().suche("ins/lim/8/abklingen"), VOR_INS + iz::LIM_START + 7 * iz::LIM_ZEILEN_JE + 2);   // pool 8 (strand 1 slice 4; 2 until then)
  PRUEFE(tab().suche("ins/lim/9/an") < 0);
  // plan 1.11 T4: the host block is appended after the lim block (1920 to 1923)
  PRUEFE_GLEICH(tab().suche("ins/host/1/an"), VOR_INS + iz::HOST_START);
  PRUEFE_GLEICH(tab().suche("ins/host/4/an"), VOR_INS + iz::HOST_START + 3);
  PRUEFE_GLEICH(tab().suche("ins/host/5/an"), VOR_INS + iz::HOST_START + 4);   // pool 8 since strand 1 slice 5 (4 until then)
  PRUEFE_GLEICH(tab().suche("ins/host/8/an"), VOR_INS + iz::HOST_START + 7);
  PRUEFE(tab().suche("ins/host/9/an") < 0);
  // arr-fx slice 1: the utility block is the last kind of the contract (1924 to 1963, eight instances of 5)
  PRUEFE_GLEICH(tab().suche("ins/utility/1/an"), VOR_INS + iz::UTILITY_START);
  PRUEFE_GLEICH(tab().suche("ins/utility/8/balance"), VOR_INS + iz::UTILITY_START + iz::UTILITY_ZEILEN - 1);
  PRUEFE(tab().suche("ins/utility/9/an") < 0);   // pool 8
  // arr-bk slice 3: the bk block follows the utility block (eight instances, stage by stage: an, k1..k8 = 9 rows until the 32-knob widening, 1964 to 2035);
  // 32-knob widening: an, k1..k32 = 33 rows per instance, 1964 to 2227; 64-knob widening: an, k1..k64 = 65 rows per instance, 1964 to 2483.
  // Stage 1 keeps its rows k1..k8 at 1965..1972; the stages 2..8 start later (stage-major order, stage s starts at 1964 + 65 (s - 1)).
  PRUEFE_GLEICH(tab().suche("ins/bk/1/an"), VOR_INS + iz::BK_START);
  PRUEFE_GLEICH(tab().suche("ins/bk/1/k1"), VOR_INS + iz::BK_START + 1);
  PRUEFE_GLEICH(tab().suche("ins/bk/1/k8"), VOR_INS + iz::BK_START + 8);
  PRUEFE_GLEICH(tab().suche("ins/bk/1/k9"), VOR_INS + iz::BK_START + 9);
  PRUEFE_GLEICH(tab().suche("ins/bk/1/k32"), VOR_INS + iz::BK_START + 32);
  PRUEFE_GLEICH(tab().suche("ins/bk/1/k33"), VOR_INS + iz::BK_START + 33);
  PRUEFE_GLEICH(tab().suche("ins/bk/1/k64"), VOR_INS + iz::BK_START + 64);
  PRUEFE_GLEICH(tab().suche("ins/bk/2/an"), VOR_INS + iz::BK_START + iz::BK_ZEILEN_JE);
  for (int st = 1; st <= 8; st++) {   // generated block, stage-major: an, k1..k64 per stage
    char q[40];
    std::snprintf(q, sizeof q, "ins/bk/%d/an", st);
    PRUEFE_GLEICH(tab().suche(q), VOR_INS + iz::BK_START + iz::BK_ZEILEN_JE * (st - 1));
    std::snprintf(q, sizeof q, "ins/bk/%d/k64", st);
    PRUEFE_GLEICH(tab().suche(q), VOR_INS + iz::BK_START + iz::BK_ZEILEN_JE * (st - 1) + 64);
  }
  PRUEFE_GLEICH(tab().suche("ins/bk/8/k8"), VOR_INS + iz::BK_START + 7 * iz::BK_ZEILEN_JE + 8);
  PRUEFE_GLEICH(tab().suche("ins/bk/8/k32"), VOR_INS + iz::BK_START + 7 * iz::BK_ZEILEN_JE + 32);
  PRUEFE_GLEICH(tab().suche("ins/bk/8/k64"), VOR_INS + iz::BK_START + 7 * iz::BK_ZEILEN_JE + 64);
  PRUEFE(tab().suche("ins/bk/16/an") >= 0);
  PRUEFE(tab().suche("ins/bk/17/an") < 0);   // pool 16 (wave 21)
  // strand 1 slice 4: the gate block (16 x 8) and the multiband block (8 x 24: an, grenze_tief, grenze_hoch, then b1..b3 x 7) follow the bk block
  const int gate0 = VOR_INS + iz::GATE_START;
  PRUEFE_GLEICH(tab().suche("ins/gate/1/an"), gate0);
  PRUEFE_GLEICH(tab().suche("ins/gate/1/release"), gate0 + 7);
  PRUEFE_GLEICH(tab().suche("ins/gate/16/release"), gate0 + iz::GATE_ZEILEN - 1);
  PRUEFE(tab().suche("ins/gate/17/an") < 0);   // pool 16
  const int mb0 = VOR_INS + iz::MB_START;
  PRUEFE_GLEICH(tab().suche("ins/mb/1/an"), mb0);
  PRUEFE_GLEICH(tab().suche("ins/mb/1/b1/schwelle"), mb0 + 3);
  PRUEFE_GLEICH(tab().suche("ins/mb/1/b3/umgehen"), mb0 + 23);
  PRUEFE_GLEICH(tab().suche("ins/mb/1/u1/schwelle"), mb0 + 24);   // strand 13 slice 4: the upward rows and the key row close the instance
  PRUEFE_GLEICH(tab().suche("ins/mb/1/u3/bereich"), mb0 + 32);
  PRUEFE_GLEICH(tab().suche("ins/mb/1/sc"), mb0 + 33);
  PRUEFE_GLEICH(tab().suche("ins/mb/2/an"), mb0 + iz::MB_ZEILEN_JE);
  PRUEFE_GLEICH(tab().suche("ins/mb/8/b3/schwelle"), mb0 + 7 * iz::MB_ZEILEN_JE + 3 + 14);
  PRUEFE_GLEICH(tab().suche("ins/mb/8/b3/umgehen"), mb0 + 7 * iz::MB_ZEILEN_JE + 23);
  PRUEFE_GLEICH(tab().suche("ins/mb/8/sc"), mb0 + iz::MB_ZEILEN - 1);
  PRUEFE(tab().suche("ins/mb/9/an") < 0);   // pool 8
  PRUEFE_GLEICH(gate0 + iz::GATE_ZEILEN, mb0);   // the gate block ends where the mb block starts
  PRUEFE_GLEICH(static_cast<int>(std::strlen("ins/mb/8/b3/schwelle")), 20);
  // strand 5 slice 3: the trans block (32 x 6: an, angriff, halten, tempo, out, mix) and the bild block (16 x 7: an, grenze_tief, grenze_hoch,
  // breite_tief, breite_mitte, breite_hoch, mono_unter) follow the mb block
  const int trans0 = VOR_INS + iz::TRANS_START;
  PRUEFE_GLEICH(tab().suche("ins/trans/1/an"), trans0);
  PRUEFE_GLEICH(tab().suche("ins/trans/1/mix"), trans0 + 5);
  PRUEFE_GLEICH(tab().suche("ins/trans/32/mix"), trans0 + iz::TRANS_ZEILEN - 1);
  PRUEFE(tab().suche("ins/trans/33/an") < 0);   // pool 32
  const int bild0 = VOR_INS + iz::BILD_START;
  PRUEFE_GLEICH(tab().suche("ins/bild/1/an"), bild0);
  PRUEFE_GLEICH(tab().suche("ins/bild/1/mono_unter"), bild0 + 6);
  PRUEFE_GLEICH(tab().suche("ins/bild/16/mono_unter"), bild0 + iz::BILD_ZEILEN - 1);
  PRUEFE(tab().suche("ins/bild/17/an") < 0);   // pool 16
  PRUEFE_GLEICH(bild0 + iz::BILD_ZEILEN, NACH_INS);   // the insert block ends with the last bild row
  PRUEFE(d("ins/trans/1/tempo").min == 1.0f && d("ins/trans/1/tempo").max == 100.0f && d("ins/trans/1/tempo").vorgabe == 15.0f);
  PRUEFE(d("ins/bild/1/breite_tief").max == 1.0f && d("ins/bild/1/breite_mitte").max == 2.0f && d("ins/bild/1/grenze_hoch").vorgabe == 4000.0f);
  PRUEFE(tab().suche("ins/bk/1/k65") < 0 && tab().suche("ins/bk/1/k0") < 0 && tab().suche("ins/bk/1/k01") < 0 && tab().suche("ins/bk/1/k033") < 0 && tab().suche("ins/bk/1/k640") < 0);
  PRUEFE(tab().suche("ins/utility/1/decke") < 0);
  PRUEFE(tab().suche("ins/host/0/an") < 0);
  PRUEFE(tab().suche("ins/host/1/decke") < 0);   // one row per instance
  PRUEFE(tab().anzahl() < cypherdj::stellwerk::MAX_REGLER);
  PRUEFE_GLEICH(tab().kanaele(), 10 + MEHR);
  PRUEFE_GLEICH(tab().kanal_suche("deck/1"), 0);
  PRUEFE_GLEICH(tab().kanal_suche("bus/4"), 7 + MEHR);
  PRUEFE_GLEICH(tab().kanal_suche("cue"), 9 + MEHR);
  PRUEFE_GLEICH(tab().kanal_suche("deck/5"), -1);
}

FALL(spur_regler_global_mit_vorgaben) {
  // D1 K1 (Spec 2.3, E3: 32 Slots): spur/1..32 je fader, pan, mute, solo an Kanal −1, keine neuen Kanäle, alle dürfen
  PRUEFE_GLEICH(tab().kanaele(), 10 + MEHR);
  for (int n = 1; n <= SPUR_REGLER_SPUREN; n++) {
    char p[32];
    std::snprintf(p, sizeof p, "spur/%d/fader", n);
    PRUEFE(d(p).kanal == -1 && d(p).rolle == Rolle::spur_fader && d(p).vorgabe == 0.0f && d(p).min == -200.0f &&
           d(p).db && !d(p).nur_hand && d(p).schalt_samples == 480);
    std::snprintf(p, sizeof p, "spur/%d/pan", n);
    PRUEFE(d(p).kanal == -1 && d(p).rolle == Rolle::spur_pan && d(p).min == -1.0f && d(p).max == 1.0f && !d(p).nur_hand);
    std::snprintf(p, sizeof p, "spur/%d/mute", n);
    PRUEFE(d(p).rolle == Rolle::spur_mute && d(p).ganzzahlig && d(p).keine_rampe && d(p).schalt_samples == 0);
    std::snprintf(p, sizeof p, "spur/%d/solo", n);
    PRUEFE(d(p).rolle == Rolle::spur_solo && d(p).ganzzahlig && d(p).keine_rampe && d(p).schalt_samples == 0);
  }
  PRUEFE(tab().suche("spur/32/fader") >= 0);   // letzter Slot (T03)
  PRUEFE(tab().suche("spur/129/fader") < 0);    // Negativ-Kontrolle: n+1 (T01)
  PRUEFE(tab().suche("spur/9/fader") >= 0);    // seit E3 gültig
  PRUEFE(tab().suche("spur/0/pan") < 0);
}

FALL(spur_fader_bis_plus_6_db) {
  // D1 Spec 6.16 (§4 Wertebereiche): spur/<n>/fader −200..+6 dB, Vorgabe 0. Hand-Kurve fader_db bis +6: ganz oben +6,
  // 0 dB bei Stellung 10^(−6/20) ≈ 0,501. Kanal-Fader bleiben −200..0 (Negativ-Kontrolle).
  for (int n = 1; n <= SPUR_REGLER_SPUREN; n++) {
    char p[32];
    std::snprintf(p, sizeof p, "spur/%d/fader", n);
    PRUEFE(d(p).min == -200.0f && d(p).max == 6.0f && d(p).vorgabe == 0.0f);
    PRUEFE(d(p).kurve.typ == KurvenTyp::fader_db && d(p).kurve.max == 6.0f);
    PRUEFE_NAH(ReglerTabelle::aus_x(d(p).kurve, 1.0f), 6.0f, 1e-5);
    PRUEFE_NAH(ReglerTabelle::zu_x(d(p).kurve, 0.0f), 0.501187f, 1e-5);
  }
  PRUEFE(d("deck/1/fader").max == 0.0f && d("deck/1/fader").kurve.max == 0.0f);
  PRUEFE_NAH(ReglerTabelle::aus_x(d("deck/1/fader").kurve, 1.0f), 0.0f, 1e-6);
}

FALL(kapazitaet_hat_luft_fuer_k2) {
  // K2 Task 0.2: Luft für neue Pfade, und ein voller Speicher darf nicht überlaufen
  PRUEFE(cypherdj::stellwerk::MAX_REGLER >= 384);
  // Package 1.10 slice 4 T0: the capacity of package 1.15 A1a (2048) was the start state of the insert rows; arr-bk (2026-11-11) raised it to 4096 for the bk pool (the table was at 2036); container core K2 raised it to 8192 for the 1024 strom/<n>/bk/<k> rows;
  // strand 1 slice 3 raised it to 16384 for an EQ and a compressor per strip (96 + 96 pool slots); slice 3b raised it to 24576 for 128 tracks
  // (18 278 rows with pools 160 + 160, gate, mb, 8 hosts and the rows of tracks 33..128; row indices stay int16_t)
  // effect chains: 26624 -> 28672 for the slot rows of the live strips and the master
  PRUEFE(cypherdj::stellwerk::MAX_REGLER == 28672);
  // D1 K1 (Spec 2.3) verlangte 512 − 468 >= 44. E1 (2026-10-20): Reserve gegen 1024. 32 Spuren statt 8 brauchen
  // 24 · 4 = 96 Regler mehr (468 → 564, Paket E3), dazu dieselbe Luft von 44. Bei MAX_REGLER 512 sind es nur 44: rot.
  // 1.10 Slice 3: the 96 of E3 are spent and 204 send/return/hall controls took more of the 1024; the reserve is 127 now (S14: 111 with the 16 send-return knobs), so the
  // check keeps only the margin of 44 (the E3 surcharge of 96 is history). Slice 4 (+96) needs the ceiling raised first (plan P13).
  PRUEFE(cypherdj::stellwerk::MAX_REGLER - tab().anzahl() >= 44);
  // 1.10 slice 4a T1: the reservation RESERVIERT_SLICE4 (96 rows, package 1.15 A1a) is replaced by the real rows: the 120 `komp` rows
  // are in the table, the margin of 44 stays on top of them (the eq, saett and rack rows of 4b and 4c are not counted here).
  PRUEFE(cypherdj::stellwerk::MAX_REGLER - tab().anzahl() >= 44);
  std::printf("Regler %d von %d, Reserve %d\n", tab().anzahl(), cypherdj::stellwerk::MAX_REGLER,
              cypherdj::stellwerk::MAX_REGLER - tab().anzahl());
  std::printf("sizeof ReglerTabelle %zu, Stellwerk %zu\n", sizeof(ReglerTabelle), sizeof(Stellwerk));
}

FALL(jeder_pfad_wird_gefunden_und_unbekannte_nicht) {
  for (int r = 0; r < tab().anzahl(); r++) PRUEFE_GLEICH(tab().suche(tab().def(r).pfad), r);
  for (const char* p : {"deck/5/fader", "deck/1/fade", "bus/1/ziel", "deck/5/stem/bass", "fx/3/rueckkopplung", "", "xfader/"})
    PRUEFE_GLEICH(tab().suche(p), -1);
}

FALL(bereiche_vorgaben_schaltrampen) {
  PRUEFE_NAH(d("deck/2/fader").vorgabe, -200, 0);
  PRUEFE_GLEICH(d("deck/2/fader").schalt_samples, 480);    // 10 ms
  PRUEFE(d("deck/2/fader").db);
  PRUEFE_NAH(d("deck/1/trim").min, -24, 0);
  PRUEFE_NAH(d("deck/1/trim").max, 24, 0);
  PRUEFE_NAH(d("deck/1/eq/tief").max, 6, 0);
  PRUEFE_GLEICH(d("deck/1/kill/tief").schalt_samples, 240);   // 5 ms
  PRUEFE(d("deck/1/kill/tief").keine_rampe && d("deck/1/kill/tief").ganzzahlig);
  PRUEFE_GLEICH(d("pad/2/filter").schalt_samples, 960);       // 20 ms
  PRUEFE_NAH(d("cue/pegel").vorgabe, -12, 0);
  PRUEFE_NAH(d("cue/mix").vorgabe, -1, 0);
  PRUEFE_NAH(d("fx/1/notenwert").vorgabe, 0.75, 0);
  PRUEFE_NAH(d("fx/2/rueckkopplung").max, 0.95, 1e-6);
  PRUEFE_NAH(d("pad/1/xseite").vorgabe, 1, 0);
  PRUEFE_GLEICH(d("deck/4/stem/bass").deck, 4);
  PRUEFE_GLEICH(d("pad/2/fader").deck, 0);
}

FALL(wer_darf_nur_hand) {
  // Strand 11 (§1.5): only the headphone level stays hand only (hearing risk); deck/<n>/transport is checked in deck_halter_eintraege
  PRUEFE(d("cue/pegel").nur_hand);
  for (const char* p : {"bus/1/fader", "bus/4/fader", "deck/1/ziel", "pad/2/ziel", "deck/1/xseite", "bus/1/xseite", "deck/1/pfl", "bus/1/pfl", "xfader",
                        "master/pegel", "master/kleber", "cue/mix", "cue/split", "master/pfl", "grp/1/cue", "grp/16/cue"})
    PRUEFE(!d(p).nur_hand);
  int n_hand = 0;   // the whole table: cue/pegel and the four deck/<n>/transport rows, nothing else
  for (int r = 0; r < tab().anzahl(); r++) n_hand += tab().def(r).nur_hand;
  PRUEFE_GLEICH(n_hand, 5);
  for (const char* p : {"deck/1/fader", "bus/1/trim", "pad/1/send/3", "fx/1/notenwert", "fx/4/rueckweg", "pad/2/eq/hoch", "duck/tiefe", "duck/release", "color/art", "color/param", "deck/2/komp/schwelle", "pad/2/komp/an"})
    PRUEFE(!d(p).nur_hand);
}

// Keylock Task 3 (Plan 2026-10-06-keylock-echtzeit.md, Fassung 4): EIN globaler Schalter `keylock` für alle Quellen
// (Decks, Loop-Boxen, Loop auf dem Deck), Vorgabe 1, kein Deck-Argument, kein `deck/<n>/keylock`; jede Quelle darf.
FALL(keylock_globaler_schalter) {
  const ReglerDef& k = d("keylock");
  PRUEFE_GLEICH(k.kanal, -1);
  PRUEFE_GLEICH(k.deck, 0);
  PRUEFE(k.rolle == Rolle::keylock);
  PRUEFE_NAH(k.min, 0, 0);
  PRUEFE_NAH(k.max, 1, 0);
  PRUEFE_NAH(k.vorgabe, 1, 0);
  PRUEFE_GLEICH(k.schalt_samples, 0);
  PRUEFE(!k.nur_hand);
  PRUEFE(!k.db && k.keine_rampe && k.ganzzahlig && !k.transport);
  PRUEFE(k.kurve.typ == KurvenTyp::schalter);
  for (const char* p : {"deck/1/keylock", "deck/4/keylock", "pad/1/keylock"}) PRUEFE_GLEICH(tab().suche(p), -1);
}

FALL(deck_halter_eintraege) {
  for (const char* p : {"deck/1/transport", "deck/4/transport"}) {
    PRUEFE(d(p).transport);
    PRUEFE(d(p).nur_hand);
  }
  PRUEFE_GLEICH(d("deck/3/transport").deck, 3);
  PRUEFE_GLEICH(tab().suche("pad/1/transport"), -1);
  PRUEFE_GLEICH(tab().suche("bus/1/transport"), -1);
  int n = 0;
  for (int r = 0; r < tab().anzahl(); r++) n += tab().def(r).transport;
  PRUEFE_GLEICH(n, 4);
}

FALL(regler_von_kanal_und_rolle) {
  PRUEFE_GLEICH(tab().regler_von(tab().kanal_suche("pad/1"), Rolle::fader), tab().suche("pad/1/fader"));
  PRUEFE_GLEICH(tab().regler_von(tab().kanal_suche("bus/2"), Rolle::ziel), -1);
  PRUEFE_GLEICH(tab().regler_von(tab().kanal_suche("deck/2"), Rolle::stem_bass), -1);
}

FALL(kurve_fader_db) {
  const Kurve& k = d("deck/1/fader").kurve;
  PRUEFE_NAH(ReglerTabelle::zu_x(k, 0.0f), 1.0, 1e-6);
  PRUEFE_NAH(ReglerTabelle::zu_x(k, -200.0f), 0.0, 0);
  PRUEFE_NAH(ReglerTabelle::zu_x(k, -6.0206f), 0.5, 1e-5);
  PRUEFE_NAH(ReglerTabelle::aus_x(k, 0.5f), -6.0206, 1e-3);
  PRUEFE_NAH(ReglerTabelle::aus_x(k, 0.0009f), -200, 0);   // §7.2: unter -60 dB stumm
  PRUEFE_NAH(ReglerTabelle::aus_x(k, 0.001f), -60, 1e-3);
}

FALL(kurve_eq_mit_kill_unter_min) {
  const Kurve& k = d("deck/1/eq/tief").kurve;
  PRUEFE_NAH(ReglerTabelle::zu_x(k, 0.0f), 26.0 / 32.0, 1e-6);
  PRUEFE_NAH(ReglerTabelle::zu_x(k, -30.0f), 0.0, 0);
  PRUEFE_NAH(ReglerTabelle::aus_x(k, 0.0f), -200, 0);
  PRUEFE_NAH(ReglerTabelle::aus_x(k, 1.0f), 6, 1e-6);
}

FALL(kurve_schalter_und_stufen) {
  PRUEFE_NAH(ReglerTabelle::aus_x(d("deck/1/kill/tief").kurve, 0.49f), 0, 0);
  PRUEFE_NAH(ReglerTabelle::aus_x(d("deck/1/kill/tief").kurve, 0.5f), 1, 0);
  PRUEFE_NAH(ReglerTabelle::aus_x(d("deck/1/ziel").kurve, 0.6f), 2, 0);
  PRUEFE_NAH(ReglerTabelle::zu_x(d("deck/1/xseite").kurve, 2.0f), 1.0, 0);
}

FALL(spur_nr_liest_mehrstellige_nummern) {
  using cypherdj::stellwerk::spur_nr;
  PRUEFE_GLEICH(spur_nr("spur/1/fader"), 1);
  PRUEFE_GLEICH(spur_nr("spur/8/solo"), 8);
  PRUEFE_GLEICH(spur_nr("spur/10/fader"), 10);   // der Fehlerfall von Arrangement::regler_binden (heute Index 0)
  PRUEFE_GLEICH(spur_nr("spur/32/mute"), 32);
  PRUEFE_GLEICH(spur_nr("spur/0/fader"), 0);     // 0 ist keine Spur
  PRUEFE_GLEICH(spur_nr("spur/01/fader"), 0);    // keine führende Null
  PRUEFE_GLEICH(spur_nr("spur/10"), 0);          // ohne Feld
  PRUEFE_GLEICH(spur_nr("spur//fader"), 0);
  PRUEFE_GLEICH(spur_nr("spur/1000/fader"), 0);  // höchstens drei Ziffern
  PRUEFE_GLEICH(spur_nr("pad/2/fader"), 0);      // Negativ-Kontrolle: anderer Kanal
  PRUEFE_GLEICH(spur_nr(""), 0);
  PRUEFE_GLEICH(spur_nr("spur/1x/fader"), 0);    // Ziffernfolge muss mit '/' enden
  PRUEFE_GLEICH(spur_nr("spur/10/"), 0);         // Feld darf nicht leer sein
}

FALL(gruppen_regler_und_pm_global_mit_vorgaben) {
  // 1.10 Slice 1: grp/1..8 je fader, pan, mute, solo an Kanal −1, alle dürfen, Werte und Rampen wie spur/*; pm/fader −200..+6, Vorgabe 0
  PRUEFE_GLEICH(tab().kanaele(), 10 + MEHR);   // keine neuen Kanäle
  for (int n = 1; n <= GRP_REGLER_GRUPPEN; n++) {
    char p[32];
    std::snprintf(p, sizeof p, "grp/%d/fader", n);
    PRUEFE(d(p).kanal == -1 && d(p).rolle == Rolle::grp_fader && d(p).vorgabe == 0.0f && d(p).min == -200.0f && d(p).max == 6.0f &&
           d(p).db && !d(p).nur_hand && d(p).schalt_samples == 480 && d(p).kurve.typ == KurvenTyp::fader_db && d(p).kurve.max == 6.0f);
    std::snprintf(p, sizeof p, "grp/%d/pan", n);
    PRUEFE(d(p).kanal == -1 && d(p).rolle == Rolle::grp_pan && d(p).min == -1.0f && d(p).max == 1.0f && !d(p).nur_hand);
    std::snprintf(p, sizeof p, "grp/%d/mute", n);
    PRUEFE(d(p).rolle == Rolle::grp_mute && d(p).ganzzahlig && d(p).keine_rampe && d(p).schalt_samples == 0);
    std::snprintf(p, sizeof p, "grp/%d/solo", n);
    PRUEFE(d(p).rolle == Rolle::grp_solo && d(p).ganzzahlig && d(p).keine_rampe && d(p).schalt_samples == 0);
  }
  const ReglerDef& pm = d("pm/fader");
  PRUEFE(pm.kanal == -1 && pm.rolle == Rolle::pm_fader && pm.min == -200.0f && pm.max == 6.0f && pm.vorgabe == 0.0f && pm.db && !pm.nur_hand &&
         pm.schalt_samples == 480);
  // Negativ-Kontrollen: n+1, 0, fremde Felder, PM hat nur den Fader
  for (const char* p : {"grp/17/fader", "grp/0/pan", "grp/1/trim", "grp/1/send/0", "pm/pan", "pm/mute", "pm/fader/x"}) PRUEFE_GLEICH(tab().suche(p), -1);
}

FALL(neue_regler_stehen_hinter_spur_32_ohne_index_verschiebung) {
  // spur/32/solo war der letzte Eintrag (index 323 since container core K9); die neuen Regler hängen dahinter, kein bestehender Index wandert
  PRUEFE_GLEICH(tab().suche("spur/32/solo"), 323 + VORN);
  PRUEFE_GLEICH(tab().suche("grp/1/fader"), 324 + VORN);
  PRUEFE_GLEICH(tab().suche("grp/8/solo"), 355 + VORN);
  PRUEFE_GLEICH(tab().suche("pm/fader"), 356 + VORN);
  PRUEFE_GLEICH(tab().suche("deck/1/fader"), 0);
}

FALL(grp_nr_liest_nummern) {
  using cypherdj::stellwerk::grp_nr;
  PRUEFE_GLEICH(grp_nr("grp/1/fader"), 1);
  PRUEFE_GLEICH(grp_nr("grp/8/solo"), 8);
  PRUEFE_GLEICH(grp_nr("grp/12/pan"), 12);       // der Parser prüft die Form, den Bereich prüft der Binder
  PRUEFE_GLEICH(grp_nr("grp/0/fader"), 0);
  PRUEFE_GLEICH(grp_nr("grp/01/fader"), 0);
  PRUEFE_GLEICH(grp_nr("grp/1"), 0);
  PRUEFE_GLEICH(grp_nr("grp//fader"), 0);
  PRUEFE_GLEICH(grp_nr("spur/1/fader"), 0);      // Negativ-Kontrolle: anderer Namensraum
  PRUEFE_GLEICH(grp_nr("pm/fader"), 0);
  PRUEFE_GLEICH(cypherdj::stellwerk::spur_nr("grp/1/fader"), 0);   // und umgekehrt
}

FALL(send_und_return_regler_global_mit_vorgaben) {
  // 1.10 Slice 3 (Spec 5.3): spur/<n>/send/<r> 32x4, grp/<n>/send/<r> 8x4, ret/<r>/{fader,pan,mute,solo} 4x4, ret/<r>/hall/* 4x7 = 204
  PRUEFE_GLEICH(tab().kanaele(), 10 + MEHR);   // keine neuen Kanäle
  int gezaehlt = 0;
  for (int r = 1; r <= RET_REGLER_RETURNS_ALT; r++) {
    char p[40];
    for (int n = 1; n <= SPUR_REGLER_SPUREN_ALT; n++) {
      std::snprintf(p, sizeof p, "spur/%d/send/%d", n, r);
      PRUEFE(d(p).kanal == -1 && d(p).rolle == Rolle::snd_spur && d(p).vorgabe == -200.0f && d(p).min == -200.0f && d(p).max == 6.0f &&
             d(p).db && !d(p).nur_hand && d(p).schalt_samples == 480 && d(p).kurve.typ == KurvenTyp::fader_db && d(p).kurve.max == 6.0f);
      gezaehlt++;
    }
    for (int n = 1; n <= GRP_REGLER_GRUPPEN; n++) {
      std::snprintf(p, sizeof p, "grp/%d/send/%d", n, r);
      PRUEFE(d(p).kanal == -1 && d(p).rolle == Rolle::snd_grp && d(p).vorgabe == -200.0f && d(p).min == -200.0f && d(p).max == 6.0f &&
             d(p).db && !d(p).nur_hand && d(p).schalt_samples == 480 && d(p).kurve.typ == KurvenTyp::fader_db);
      gezaehlt++;
    }
    std::snprintf(p, sizeof p, "ret/%d/fader", r);
    PRUEFE(d(p).kanal == -1 && d(p).rolle == Rolle::ret_fader && d(p).vorgabe == 0.0f && d(p).min == -200.0f && d(p).max == 6.0f && d(p).db &&
           !d(p).nur_hand && d(p).schalt_samples == 480 && d(p).kurve.typ == KurvenTyp::fader_db);
    std::snprintf(p, sizeof p, "ret/%d/pan", r);
    PRUEFE(d(p).rolle == Rolle::ret_pan && d(p).min == -1.0f && d(p).max == 1.0f && d(p).vorgabe == 0.0f && !d(p).nur_hand && d(p).schalt_samples == 480);
    std::snprintf(p, sizeof p, "ret/%d/mute", r);
    PRUEFE(d(p).rolle == Rolle::ret_mute && d(p).ganzzahlig && d(p).keine_rampe && d(p).schalt_samples == 0 && d(p).vorgabe == 0.0f);
    std::snprintf(p, sizeof p, "ret/%d/solo", r);
    PRUEFE(d(p).rolle == Rolle::ret_solo && d(p).ganzzahlig && d(p).keine_rampe && d(p).schalt_samples == 0 && d(p).vorgabe == 0.0f);
    gezaehlt += 4;
    struct H { const char* feld; Rolle rolle; float vorgabe; bool schalter; };
    const H hall[] = {{"an", Rolle::ret_hall_an, 1.0f, true},          {"pre", Rolle::ret_hall_pre, 0.04f, false},
                      {"decay", Rolle::ret_hall_decay, 0.5252f, false}, {"groesse", Rolle::ret_hall_groesse, 0.282f, false},
                      {"tief", Rolle::ret_hall_tief, 0.5658f, false},   {"highcut", Rolle::ret_hall_highcut, 0.8039f, false},
                      {"fahne", Rolle::ret_hall_fahne, 0.66667f, false}};
    for (const H& h : hall) {
      std::snprintf(p, sizeof p, "ret/%d/hall/%s", r, h.feld);
      PRUEFE(d(p).kanal == -1 && d(p).rolle == h.rolle && d(p).min == 0.0f && d(p).max == 1.0f && !d(p).nur_hand && !d(p).db && !d(p).transport);
      PRUEFE_NAH(d(p).vorgabe, h.vorgabe, 1e-6);
      if (h.schalter) PRUEFE(d(p).ganzzahlig && d(p).keine_rampe && d(p).schalt_samples == 0 && d(p).kurve.typ == KurvenTyp::schalter);
      else PRUEFE(!d(p).ganzzahlig && !d(p).keine_rampe && d(p).schalt_samples == 480 && d(p).kurve.typ == KurvenTyp::linear);
      gezaehlt++;
    }
  }
  PRUEFE_GLEICH(gezaehlt, 204);
  // Negativ-Kontrollen: n+1, 0, fremde Felder, Returns senden nicht an Returns
  for (const char* p : {"spur/129/send/1", "spur/1/send/9", "spur/1/send/0", "grp/17/send/1", "grp/1/send/9", "ret/9/fader", "ret/0/fader", "ret/1/hall/mix",
                        "ret/1/send/1", "ret/1/trim", "ret/1/hall", "ret/1/hall/an/x", "spur/1/send/01", "spur/1/send/10"})
    PRUEFE_GLEICH(tab().suche(p), -1);
}

FALL(send_und_return_regler_stehen_hinter_dem_bk_block_ohne_index_verschiebung) {
  // kein bestehender Index wandert: pm/fader 356, bk block 357..388, the 204 new rows from 389 (container core K9: 4 channels)
  PRUEFE_GLEICH(tab().suche("pm/fader"), 356 + VORN);
  PRUEFE_GLEICH(tab().suche("deck/1/fader"), 0);
  PRUEFE_GLEICH(tab().suche("pad/2/bk/8"), 388 + VORN);
  PRUEFE_GLEICH(tab().suche("spur/1/send/1"), 389 + VORN_BK);
  int kleinster = tab().anzahl();
  for (int r = 0; r < tab().anzahl(); r++) {
    const Rolle x = tab().def(r).rolle;
    if (x >= Rolle::snd_spur) kleinster = r < kleinster ? r : kleinster;
  }
  PRUEFE_GLEICH(kleinster, 389 + VORN_BK);
  // S14: the 16 send-return knobs fx/3|4/bk/<n> are the tail (593..608) and have the role bk_regler (before snd_spur), so the
  // 204 controls of slice 3 are still exactly the roles from snd_spur on
  int ab_snd = 0;
  for (int r = 0; r < tab().anzahl(); r++)
    if (tab().def(r).rolle >= Rolle::snd_spur && tab().def(r).rolle <= Rolle::ret_hall_fahne) ab_snd++;
  PRUEFE_GLEICH(ab_snd, 204 + RET_REGLER_RETURNS_ALT * GRP_REGLER_GRUPPEN_NEU + RETURNS_ACHT_ZEILEN + (SPUR_REGLER_SPUREN - SPUR_REGLER_SPUREN_ALT) * RET_REGLER_RETURNS);   // nested groups task 1: + the sends of groups 9..16 (32), appended at the table end
  PRUEFE_GLEICH(tab().suche("fx/4/bk/8") - (593 + VORN_BK) + 1, 16);   // A1b: the tail of the old table is fx/4/bk/8 (608), the mix-tool block follows
}

FALL(ret_nr_und_send_nr_lesen_nummern) {
  using cypherdj::stellwerk::ret_nr;
  using cypherdj::stellwerk::send_nr;
  PRUEFE_GLEICH(ret_nr("ret/1/fader"), 1);
  PRUEFE_GLEICH(ret_nr("ret/4/hall/decay"), 4);
  PRUEFE_GLEICH(ret_nr("ret/12/pan"), 12);         // the parser checks the form, the binder checks the range
  PRUEFE_GLEICH(ret_nr("ret/0/fader"), 0);
  PRUEFE_GLEICH(ret_nr("ret/01/fader"), 0);
  PRUEFE_GLEICH(ret_nr("ret/1"), 0);
  PRUEFE_GLEICH(ret_nr("grp/1/fader"), 0);         // negative control: other namespace
  PRUEFE_GLEICH(ret_nr("spur/1/send/1"), 0);
  PRUEFE_GLEICH(send_nr("spur/3/send/2"), 2);
  PRUEFE_GLEICH(send_nr("grp/8/send/4"), 4);
  PRUEFE_GLEICH(send_nr("spur/3/send/0"), 0);
  PRUEFE_GLEICH(send_nr("spur/3/send/"), 0);
  PRUEFE_GLEICH(send_nr("spur/3/send/10"), 10);
  PRUEFE_GLEICH(send_nr("spur/3/send/02"), 0);
  PRUEFE_GLEICH(send_nr("spur/3/fader"), 0);       // negative control: other field
  PRUEFE_GLEICH(send_nr("ret/1/fader"), 0);
  PRUEFE_GLEICH(send_nr("spur/3/send/2/x"), 0);
}

// 1.15 A1b: the 201 mix-tool rows (container core K9: 4 containers). The expectation below is written out here, NOT read from tool_controls.h (a test that
// derives its expectation from the table under test cannot see a wrong table). Source: docs/architecture/INTERFACES.md section 1.5.
namespace {
const char* const B4[] = {"bus/1", "bus/2", "bus/3", "bus/4"};
enum Art { NUR_QUELLEN, QUELLEN_UND_BUSSE, NUR_BUSSE, GLOBAL };
struct Z {
  const char* suffix;
  float min, max, vorgabe;
  bool ganz;   // switch or steps: no ramp, integer; otherwise a 10 ms ramp, linear curve
  bool schalter;
  Art art;
};
const Z ZEILEN[] = {
    {"gate/an", 0, 1, 0, true, true, NUR_QUELLEN},
    {"gate/schwelle", -90, 0, -40, false, false, NUR_QUELLEN},
    {"gate/hysterese", 0, 24, 4, false, false, NUR_QUELLEN},
    {"gate/ratio", 1, 100, 100, false, false, NUR_QUELLEN},
    {"gate/bereich", -120, 0, -80, false, false, NUR_QUELLEN},
    {"gate/attack", 0.1f, 500, 1, false, false, NUR_QUELLEN},
    {"gate/hold", 0, 2000, 20, false, false, NUR_QUELLEN},
    {"gate/release", 1, 5000, 100, false, false, NUR_QUELLEN},
    {"gate/sc", 0, (float)cdj::PULT_PLACES, 0, true, false, NUR_QUELLEN},
    {"util/balance", -1, 1, 0, false, false, QUELLEN_UND_BUSSE},
    {"util/breite", 0, 200, 100, false, false, QUELLEN_UND_BUSSE},
    {"util/bassmono", 0, 500, 0, false, false, QUELLEN_UND_BUSSE},
    {"util/phase_l", 0, 1, 0, true, true, QUELLEN_UND_BUSSE},
    {"util/phase_r", 0, 1, 0, true, true, QUELLEN_UND_BUSSE},
    {"util/tausch", 0, 1, 0, true, true, QUELLEN_UND_BUSSE},
    {"util/dc", 0, 1, 0, true, true, QUELLEN_UND_BUSSE},
    {"mb/an", 0, 1, 0, true, true, NUR_BUSSE},
    {"mb/grenze_tief", 20, 20000, 200, false, false, NUR_BUSSE},
    {"mb/grenze_hoch", 20, 20000, 2000, false, false, NUR_BUSSE},
    {"mb/tief/schwelle", -60, 0, 0, false, false, NUR_BUSSE},
    {"mb/tief/ratio", 1, 20, 1, false, false, NUR_BUSSE},
    {"mb/tief/attack", 0.1f, 500, 10, false, false, NUR_BUSSE},
    {"mb/tief/release", 1, 5000, 100, false, false, NUR_BUSSE},
    {"mb/tief/knie", 0, 24, 0, false, false, NUR_BUSSE},
    {"mb/tief/makeup", -24, 24, 0, false, false, NUR_BUSSE},
    {"mb/tief/umgehen", 0, 1, 0, true, true, NUR_BUSSE},
    {"mb/mitte/schwelle", -60, 0, 0, false, false, NUR_BUSSE},
    {"mb/mitte/ratio", 1, 20, 1, false, false, NUR_BUSSE},
    {"mb/mitte/attack", 0.1f, 500, 10, false, false, NUR_BUSSE},
    {"mb/mitte/release", 1, 5000, 100, false, false, NUR_BUSSE},
    {"mb/mitte/knie", 0, 24, 0, false, false, NUR_BUSSE},
    {"mb/mitte/makeup", -24, 24, 0, false, false, NUR_BUSSE},
    {"mb/mitte/umgehen", 0, 1, 0, true, true, NUR_BUSSE},
    {"mb/hoch/schwelle", -60, 0, 0, false, false, NUR_BUSSE},
    {"mb/hoch/ratio", 1, 20, 1, false, false, NUR_BUSSE},
    {"mb/hoch/attack", 0.1f, 500, 10, false, false, NUR_BUSSE},
    {"mb/hoch/release", 1, 5000, 100, false, false, NUR_BUSSE},
    {"mb/hoch/knie", 0, 24, 0, false, false, NUR_BUSSE},
    {"mb/hoch/makeup", -24, 24, 0, false, false, NUR_BUSSE},
    {"mb/hoch/umgehen", 0, 1, 0, true, true, NUR_BUSSE},
    {"lim/an", 0, 1, 0, true, true, NUR_BUSSE},
    {"lim/decke", -60, 0, -0.3f, false, false, NUR_BUSSE},
    {"lim/abklingen", 1, 2000, 80, false, false, NUR_BUSSE},
    {"spektrum/kanal", 0, (float)(cdj::PULT_PLACES + cdj::PULT_BUSSE + 1), 0, true, false, GLOBAL},
};

// calls f(path, row) for every one of the 201 expected paths
template <class F>
void je_erwarteter_pfad(F f) {
  char p[48];
  for (const Z& z : ZEILEN) {
    if (z.art == GLOBAL) {
      f(z.suffix, z);
      continue;
    }
    if (z.art != NUR_BUSSE)
      for (const char* k : cdj::PULT_CONTAINER_PFAD) { std::snprintf(p, sizeof p, "%s/%s", k, z.suffix); f(p, z); }
    if (z.art != NUR_QUELLEN)
      for (const char* k : B4) { std::snprintf(p, sizeof p, "%s/%s", k, z.suffix); f(p, z); }
  }
}
}  // namespace

FALL(werkzeug_zeilen_201_und_ihre_zaehlung) {
  int gate = 0, util = 0, mb = 0, lim = 0, spektrum = 0, gesamt = 0;
  je_erwarteter_pfad([&](const char* p, const Z& z) {
    PRUEFE(tab().suche(p) >= 0);   // each one is found
    gesamt++;
    if (!std::strncmp(z.suffix, "gate/", 5)) gate++;
    else if (!std::strncmp(z.suffix, "util/", 5)) util++;
    else if (!std::strncmp(z.suffix, "mb/", 3)) mb++;
    else if (!std::strncmp(z.suffix, "lim/", 4)) lim++;
    else spektrum++;
  });
  PRUEFE_GLEICH(gate, 9 * cdj::PULT_PLACES);
  PRUEFE_GLEICH(util, 7 * (cdj::PULT_PLACES + cdj::PULT_BUSSE));
  PRUEFE_GLEICH(mb, 96);
  PRUEFE_GLEICH(lim, 12);
  PRUEFE_GLEICH(spektrum, 1);
  PRUEFE_GLEICH(gesamt, 201 + 16 * MEHR);
  PRUEFE_GLEICH(WERKZEUG_REGLER, 201 + 16 * MEHR);
  PRUEFE_GLEICH(tab().anzahl(), NACH_INS + BK_BREIT + GRUPPEN_NEU_ZEILEN + GRUPPEN_CUE_ZEILEN + MASTER_BK_ZEILEN + SPUR_BK_ZEILEN + SPUR_FILTER_ZEILEN + SPUR_EQ_ZEILEN + STROM_BK_ZEILEN + RETURNS_ACHT_ZEILEN + SPUR_ZEILEN_HINTEN);   // arr-bk: + 8 x 9 bk rows;   // 1.10 slice 4a/4b/4c + limiter + arr-fx: the 706 insert rows (120 komp, 8 x 59 eq, 4 x 4 saett, 48 rack, 2 x 3 lim, 4 host, 8 x 5 utility) follow the tool block
  // and the table holds no other row of this kind: the count by role is 201 as well
  int rollen = 0;
  for (int r = 0; r < tab().anzahl(); r++)
    rollen += tab().def(r).rolle == Rolle::werkzeug || tab().def(r).rolle == Rolle::spektrum_kanal;
  PRUEFE_GLEICH(rollen, 201 + 16 * MEHR);
}

FALL(werkzeug_zeilen_hinter_dem_bk_block_zusammenhaengend) {
  const int ende_alt = tab().suche("fx/4/bk/8");
  PRUEFE_GLEICH(ende_alt, 608 + VORN_BK);
  PRUEFE(tab().suche("deck/1/gate/an") > ende_alt);
  int kleinster = tab().anzahl(), groesster = -1, n = 0;
  for (int r = 0; r < tab().anzahl(); r++) {
    const Rolle x = tab().def(r).rolle;
    if (x != Rolle::werkzeug && x != Rolle::spektrum_kanal) continue;
    kleinster = r < kleinster ? r : kleinster;
    groesster = r > groesster ? r : groesster;
    n++;
  }
  PRUEFE_GLEICH(kleinster, ende_alt + 1);   // no row of the block has an index below 609
  PRUEFE_GLEICH(kleinster, 609 + VORN_BK);
  PRUEFE_GLEICH(groesster - kleinster + 1, n);   // contiguous
  PRUEFE_GLEICH(groesster, 809 + VORN_WERKZEUG);
  // every old pin survives
  PRUEFE_GLEICH(tab().suche("pm/fader"), 356 + VORN);
  PRUEFE_GLEICH(tab().suche("pad/2/bk/8"), 388 + VORN);
  PRUEFE_GLEICH(tab().suche("spur/1/send/1"), 389 + VORN_BK);
  PRUEFE_GLEICH(tab().suche("deck/1/fader"), 0);
  // the new roles are appended after the last old one: no role number moves
  PRUEFE(Rolle::werkzeug > Rolle::ret_hall_fahne && Rolle::spektrum_kanal > Rolle::werkzeug);
}

FALL(werkzeug_zeilen_bereich_vorgabe_rampe_ganz) {
  je_erwarteter_pfad([&](const char* p, const Z& z) {
    const int r = tab().suche(p);
    PRUEFE(r >= 0);
    if (r < 0) return;
    const ReglerDef& x = tab().def(r);
    PRUEFE_NAH(x.min, z.min, 0);
    PRUEFE_NAH(x.max, z.max, 0);
    PRUEFE_NAH(x.vorgabe, z.vorgabe, 1e-6);
    PRUEFE(!x.nur_hand && !x.db && !x.transport);
    PRUEFE_GLEICH(x.ganzzahlig, z.ganz);
    PRUEFE_GLEICH(x.keine_rampe, z.ganz);
    PRUEFE_GLEICH(x.schalt_samples, z.ganz ? 0 : 480);   // 10 ms for continuous rows, none for switches and steps (like komp/*)
    PRUEFE(x.rolle == (z.art == GLOBAL ? Rolle::spektrum_kanal : Rolle::werkzeug));
    PRUEFE(x.kurve.typ == (z.schalter ? KurvenTyp::schalter : z.ganz ? KurvenTyp::stufen : KurvenTyp::linear));
    PRUEFE(x.kurve.min == z.min && x.kurve.max == z.max);
    if (z.art == GLOBAL) {
      PRUEFE_GLEICH(x.kanal, -1);
    } else {
      PRUEFE(x.kanal >= 0);
      PRUEFE(x.kanal >= 0 && !std::strncmp(p, tab().kanal_name(x.kanal), std::strlen(tab().kanal_name(x.kanal))));
    }
  });
}

FALL(werkzeug_negativkontrollen) {
  // Decks 3 and 4 are no channels: no tool row. Buses get no gate, containers no multiband or limiter.
  for (const char* p : {"deck/3/gate/an", "deck/4/util/dc", "bus/1/gate/an", "deck/1/mb/an", "deck/1/lim/an", "bus/5/util/dc", "spektrum/kanal/1",
                        "bus/1/mb/tief/solo", "bus/1/util/gain_db", "deck/3/gate/schwelle", "master/gate/an", "bus/0/mb/an", "bus/1/mb/mitte",
                        "bus/1/lim/vorhalt_ms", "bus/1/lim/echtspitze", "deck/1/gate/sc/1", "spektrum", "deck/5/gate/an"})
    PRUEFE_GLEICH(tab().suche(p), -1);
  // harmless control: a path that must exist is found
  PRUEFE(tab().suche("bus/4/mb/hoch/umgehen") >= 0);
  PRUEFE(tab().suche("pad/2/gate/an") >= 0);   // pad/2 is a container
  PRUEFE(tab().suche("spektrum/kanal") >= 0);
}


FALL(bk_regler_nur_fuer_kanaele_mit_graph) {
  // S5r K2: <kanal>/bk/<1..64> gibt es genau für Kanäle, auf denen der Kern einen Baukasten-Graphen annimmt: deck/1..4
  // Container core K9: the four containers deck/1, deck/2, pad/1, pad/2 and the master insert graph. Not bus/*, cue.
  std::vector<const char*> mit(std::begin(cdj::PULT_CONTAINER_PFAD), std::end(cdj::PULT_CONTAINER_PFAD));
  mit.push_back("master");   // master: the master insert graph (master/bk/1..64)
  for (int k = 0; k < tab().kanaele(); k++) {
    bool soll = false;
    for (const char* m : mit) soll = soll || !std::strcmp(m, tab().kanal_name(k));
    for (int nr = 1; nr <= 64; nr++) {
      char p[40];
      std::snprintf(p, sizeof p, "%s/bk/%d", tab().kanal_name(k), nr);
      PRUEFE_GLEICH(tab().suche(p) >= 0, soll);
    }
  }
  PRUEFE_GLEICH(tab().suche("deck/3/bk/1"), -1);   // decks 3 and 4 are no channels any more: their graphs live on pad/1 and pad/2
  PRUEFE_GLEICH(tab().suche("deck/4/bk/1"), -1);
  PRUEFE_GLEICH(tab().suche("bus/1/bk/1"), -1);
  PRUEFE_GLEICH(tab().suche("deck/1/bk/65"), -1);   // the knobs are 1..64
  PRUEFE_GLEICH(tab().suche("deck/1/bk/0"), -1);
  PRUEFE_GLEICH(tab().suche("deck/1/bk/01"), -1);
  // Definition: Rolle bk_regler, 0..1, Vorgabe 0,5, Schaltrampe 0 (K15: die FFI glättet), darf jeder, Kurve linear 0..1
  for (const char* p : {"deck/1/bk/1", "deck/2/bk/4", "pad/1/bk/8", "pad/2/bk/8"}) {
    const ReglerDef& x = d(p);
    PRUEFE(x.rolle == Rolle::bk_regler && x.min == 0.0f && x.max == 1.0f && x.vorgabe == 0.5f);
    PRUEFE(x.schalt_samples == 0 && !x.nur_hand && !x.db && !x.keine_rampe && !x.ganzzahlig && !x.transport);
    PRUEFE(x.kurve.typ == KurvenTyp::linear && x.kurve.min == 0.0f && x.kurve.max == 1.0f);
  }
  PRUEFE_GLEICH(d("pad/1/bk/4").kanal, tab().kanal_suche("pad/1"));
  PRUEFE_GLEICH(d("deck/2/bk/1").kanal, tab().kanal_suche("deck/2"));
  // D3: alle hinter pm/fader, kein bestehender Index wandert
  for (int r = 0; r < tab().anzahl(); r++)
    if (tab().def(r).rolle == Rolle::bk_regler) PRUEFE(r > tab().suche("pm/fader"));
  PRUEFE_GLEICH(tab().suche("pm/fader"), 356 + VORN);
  PRUEFE_GLEICH(tab().suche("deck/1/fader"), 0);
}

FALL(fx_send_bk_regler_global_hinter_dem_ret_block) {
  // S14: eight graph knobs per send return fx/3, fx/4, global (channel -1) like fx/<n>/rueckweg, appended behind the ret block
  const ReglerDef& ref = d("deck/1/bk/1");
  int index = 593 + VORN_BK;
  for (const char* fx : {"fx/3", "fx/4"}) {
    for (int nr = 1; nr <= 8; nr++) {
      char p[40];
      std::snprintf(p, sizeof p, "%s/bk/%d", fx, nr);
      PRUEFE_GLEICH(tab().suche(p), index);
      index++;
      const ReglerDef& x = d(p);
      PRUEFE_GLEICH(x.kanal, -1);
      PRUEFE(x.rolle == Rolle::bk_regler && x.min == 0.0f && x.max == 1.0f && x.vorgabe == 0.5f);
      PRUEFE(x.schalt_samples == 0 && !x.nur_hand && !x.db && !x.keine_rampe && !x.ganzzahlig && !x.transport);
      PRUEFE(x.kurve.typ == ref.kurve.typ && x.kurve.min == ref.kurve.min && x.kurve.max == ref.kurve.max);
      PRUEFE(x.kurve.typ == KurvenTyp::linear);
    }
  }
  PRUEFE_GLEICH(index, 609 + VORN_BK);
  // negative controls: other send buses and the channel namespace stay free, the n form is checked
  for (const char* p : {"fx/1/bk/1", "fx/2/bk/1", "fx/5/bk/1", "fx/3/bk/0", "fx/3/bk/65", "fx/3/bk/01", "fx/3/bk/100", "fx/3/bk", "fx/4/bk/65", "fx/0/bk/1"})
    PRUEFE_GLEICH(tab().suche(p), -1);
}

// Container core K9: replaces the hash of the first 1258 rows (the rows of the old strips are gone). The container rows keep what the
// strip rows had: for every suffix of the deck/1 strip the rows deck/1/<suffix> and pad/1/<suffix> agree in range, default and nur_hand.
FALL(container_zeilen_wie_vorher) {
  int verglichen = 0;
  for (int r = 0; r < tab().anzahl(); r++) {
    const ReglerDef& z = tab().def(r);
    PRUEFE(std::strncmp(z.pfad, "erz/", 4) != 0);   // no row of the old source strips
    if (std::strncmp(z.pfad, "deck/1/", 7) != 0) continue;
    const char* suffix = z.pfad + 7;
    if (!std::strncmp(suffix, "stem/", 5) || !std::strcmp(suffix, "transport")) continue;   // deck rows only
    char q[64];
    std::snprintf(q, sizeof q, "pad/1/%s", suffix);
    const int rr = tab().suche(q);
    PRUEFE(rr >= 0);
    if (rr < 0) { std::printf("missing: %s\n", q); continue; }
    const ReglerDef& y = tab().def(rr);
    PRUEFE(y.min == z.min && y.max == z.max && y.vorgabe == z.vorgabe && y.nur_hand == z.nur_hand);
    verglichen++;
  }
  PRUEFE(verglichen > 40);
  // decks 3 and 4 keep their stem and transport rows without a channel
  PRUEFE_GLEICH(d("deck/3/stem/bass").kanal, -1);
  PRUEFE_GLEICH(d("deck/3/stem/bass").deck, 3);
  PRUEFE_GLEICH(d("deck/4/transport").deck, 4);
  PRUEFE_GLEICH(tab().suche("deck/3/fader"), -1);
  PRUEFE_GLEICH(tab().suche("deck/4/pfl"), -1);
  // strand 1 slice 3b: + 9876 rows of the 160 + 160 pools (5460 for 96 + 96 in slice 3); 16 bk slots x 64 knobs (was 8: 4576)
  PRUEFE_GLEICH(tab().anzahl(), NACH_INS + 3052 + BK_BREIT_MEHR + SPUR_FX_ZEILEN + SPUR_ZEILEN_NEU + PLUG_ZEILEN + STROM_KOMP_ZEILEN + MASCHINE_ZEILEN + SPUR_BK_HINTEN + (CLOCK_ZEILEN + FARBE_ZEILEN + PLUGI_ZEILEN) + CHAIN_ZEILEN);
  PRUEFE_GLEICH(std::strcmp(tab().def(609 + VORN_BK + WERKZEUG_REGLER - 1).pfad, "spektrum/kanal"), 0);
  PRUEFE_GLEICH(std::strcmp(tab().def(VOR_INS).pfad, "ins/komp/1/an"), 0);   // the insert block starts right behind the tool block
  PRUEFE_GLEICH(std::strcmp(tab().def(VOR_INS + iz::KOMP_ZEILEN - 1).pfad, "ins/komp/160/auto"), 0);
}

// 32-knob widening: the knobs 9..32 of the 12 graph channels and of fx/3, fx/4 are appended behind the insert block (144 rows at 2036..2179);
// 64-knob widening: the knobs 33..64 follow behind them (448 rows, 2820..3267, same channel order). The rows 1..8 keep their indices (897..912 for
// the send returns), the rows 9..32 moved by 256 (2228 -> 2484) because the insert block before them grew to 65 rows per stage; the restart state is keyed by path, so nothing reads them by index; two-digit numbers are their own rows and never alias bk/1..bk/8.
FALL(bk_regler_9_bis_64_haengen_am_tabellenende) {
  const int n = tab().anzahl();
  PRUEFE_GLEICH(n, NACH_INS + BK_BREIT + GRUPPEN_NEU_ZEILEN + GRUPPEN_CUE_ZEILEN + MASTER_BK_ZEILEN + SPUR_BK_ZEILEN + SPUR_FILTER_ZEILEN + SPUR_EQ_ZEILEN + STROM_BK_ZEILEN + RETURNS_ACHT_ZEILEN + SPUR_ZEILEN_HINTEN);
  PRUEFE(n < cypherdj::stellwerk::MAX_REGLER);
  PRUEFE_GLEICH(cypherdj::stellwerk::BK_REGLER_N, 64);
  // strand 1 slice 3b: the ceiling is 24576 (16384 since task 3.1) and the pools 160 + 160 take 9876 more rows than in slice 1: reserve 8944 (5168 in slice
  // 3); live override for all 16 bk slots: 1024 spur/<slot>/bk/<k> rows (512 with 8 slots: 4576; 3924 of 4096 before the table moved to 8192), 428 with 32
  // knobs; production plan task 8: 256 rows, 684 before ("Regler 3412 von 4096, Reserve 684"); "Regler 3412 von 4096, Reserve 684" (master insert graph: 64
  // master/bk rows; 748 and 3348 before) (live modules task 6: 16 grp/<n>/cue rows; 764 before, 3268 and 828 before nested groups task 1)
  PRUEFE_GLEICH(cypherdj::stellwerk::MAX_REGLER - n, 28672 - NACH_INS - 3052 - BK_BREIT_MEHR - SPUR_FX_ZEILEN - SPUR_ZEILEN_NEU - PLUG_ZEILEN - STROM_KOMP_ZEILEN - MASCHINE_ZEILEN - SPUR_BK_HINTEN - (CLOCK_ZEILEN + FARBE_ZEILEN + PLUGI_ZEILEN) - CHAIN_ZEILEN);   // live stream compressor: reserve 810 (938 before)
  // rows 9..32: 4 channels x 24 knobs, then fx/3 and fx/4 x 24, at 2036..2179
  PRUEFE_GLEICH(tab().suche("deck/1/bk/9"), NACH_INS);
  PRUEFE_GLEICH(tab().suche("deck/1/bk/32"), NACH_INS + 23);
  PRUEFE_GLEICH(tab().suche("deck/2/bk/9"), NACH_INS + 24);
  PRUEFE_GLEICH(tab().suche("pad/2/bk/32"), NACH_INS + 4 * 24 - 1);
  PRUEFE_GLEICH(tab().suche("fx/3/bk/9"), NACH_INS + cdj::PULT_PLACES * 24);
  PRUEFE_GLEICH(tab().suche("fx/4/bk/32"), NACH_INS + BK_BIS_32 - 1);
  // rows 33..64: the same order, behind them: 4 channels x 32 knobs, then fx/3 and fx/4 x 32
  PRUEFE_GLEICH(tab().suche("deck/1/bk/33"), NACH_INS + BK_BIS_32);
  PRUEFE_GLEICH(tab().suche("deck/1/bk/64"), NACH_INS + BK_BIS_32 + 31);
  PRUEFE_GLEICH(tab().suche("deck/2/bk/33"), NACH_INS + BK_BIS_32 + 32);
  PRUEFE_GLEICH(tab().suche("pad/2/bk/64"), NACH_INS + BK_BIS_32 + 4 * 32 - 1);
  PRUEFE_GLEICH(tab().suche("fx/3/bk/33"), NACH_INS + BK_BREIT - 2 * 32);
  PRUEFE_GLEICH(tab().suche("fx/4/bk/64"), NACH_INS + BK_BREIT - 1);
  // master insert graph: master/bk/1..64 are the very last rows (behind grp/16/cue), global, everybody may (not nur_hand)
  PRUEFE_GLEICH(tab().suche("master/bk/1"), tab().anzahl() - STROM_BK_ZEILEN - RETURNS_ACHT_ZEILEN - SPUR_ZEILEN_HINTEN - 64 - SPUR_BK_ZEILEN - SPUR_FILTER_ZEILEN - SPUR_EQ_ZEILEN);   // production plan task 8: the 1024 spur/<slot>/bk/<k> rows follow them
  PRUEFE_GLEICH(tab().suche("master/bk/64"), tab().anzahl() - STROM_BK_ZEILEN - RETURNS_ACHT_ZEILEN - SPUR_ZEILEN_HINTEN - 1 - SPUR_BK_ZEILEN - SPUR_FILTER_ZEILEN - SPUR_EQ_ZEILEN);
  PRUEFE_GLEICH(tab().suche("spur/1/bk/1"), tab().anzahl() - STROM_BK_ZEILEN - RETURNS_ACHT_ZEILEN - SPUR_ZEILEN_HINTEN - SPUR_BK_ZEILEN - SPUR_FILTER_ZEILEN - SPUR_EQ_ZEILEN);   // slot-major, followed by the 32 filter rows (K7a)
  PRUEFE_GLEICH(tab().suche("spur/16/bk/64"), tab().anzahl() - STROM_BK_ZEILEN - RETURNS_ACHT_ZEILEN - SPUR_ZEILEN_HINTEN - 1 - SPUR_FILTER_ZEILEN - SPUR_EQ_ZEILEN);
  PRUEFE_GLEICH(tab().suche("spur/2/bk/1"), tab().anzahl() - STROM_BK_ZEILEN - RETURNS_ACHT_ZEILEN - SPUR_ZEILEN_HINTEN - SPUR_BK_ZEILEN - SPUR_FILTER_ZEILEN - SPUR_EQ_ZEILEN + 64);
  PRUEFE(tab().suche("spur/9/bk/1") >= 0 && tab().suche("spur/17/bk/1") >= 0 && tab().suche("spur/33/bk/1") < 0 && tab().suche("spur/1/bk/65") < 0 && tab().suche("spur/32/bk/65") < 0 && tab().suche("spur/1/bk/0") < 0 && tab().suche("spur/0/bk/1") < 0);
  {
    const ReglerDef& x = d("spur/3/bk/17");
    PRUEFE(x.rolle == Rolle::spur_bk && x.min == 0.0f && x.max == 1.0f && x.vorgabe == 0.5f && x.kanal == -1 && !x.nur_hand && !x.transport);
  }
  PRUEFE(tab().suche("master/bk/0") < 0 && tab().suche("master/bk/65") < 0);
  for (const char* p : {"master/bk/1", "master/bk/10", "master/bk/64"}) {
    const ReglerDef& x = d(p);
    PRUEFE(x.rolle == Rolle::bk_regler && x.min == 0.0f && x.max == 1.0f && x.vorgabe == 0.5f && x.kanal == -1);
    PRUEFE(x.schalt_samples == 0 && !x.nur_hand && !x.db && !x.keine_rampe && !x.ganzzahlig && !x.transport);
  }
  // the old rows did not move
  PRUEFE_GLEICH(tab().suche("deck/1/bk/1"), 357 + VORN);
  PRUEFE_GLEICH(tab().suche("pad/2/bk/8"), 388 + VORN);
  PRUEFE_GLEICH(tab().suche("fx/3/bk/1"), 593 + VORN_BK);
  PRUEFE_GLEICH(tab().suche("fx/4/bk/8"), 608 + VORN_BK);
  // the insert rows come first, the new rows behind them
  PRUEFE(tab().suche("ins/bk/8/k64") >= 0 && tab().suche("ins/bk/8/k64") < tab().suche("deck/1/bk/9"));
  // definition of a two-digit row: role bk_regler, 0..1, default 0.5, ramp 0, linear, channel set like bk/1
  for (const char* p : {"deck/1/bk/9", "deck/2/bk/17", "pad/1/bk/10", "pad/1/bk/32", "pad/2/bk/19", "fx/3/bk/10", "fx/4/bk/32",
                        "deck/1/bk/33", "deck/2/bk/40", "pad/1/bk/50", "pad/1/bk/64", "pad/2/bk/59", "fx/3/bk/33", "fx/4/bk/64"}) {
    const ReglerDef& x = d(p);
    PRUEFE(x.rolle == Rolle::bk_regler && x.min == 0.0f && x.max == 1.0f && x.vorgabe == 0.5f);
    PRUEFE(x.schalt_samples == 0 && !x.nur_hand && !x.db && !x.keine_rampe && !x.ganzzahlig && !x.transport);
    PRUEFE(x.kurve.typ == KurvenTyp::linear && x.kurve.min == 0.0f && x.kurve.max == 1.0f);
  }
  PRUEFE_GLEICH(d("pad/1/bk/10").kanal, tab().kanal_suche("pad/1"));
  PRUEFE_GLEICH(d("pad/1/bk/50").kanal, tab().kanal_suche("pad/1"));
  PRUEFE_GLEICH(d("fx/3/bk/10").kanal, -1);
  PRUEFE_GLEICH(d("fx/4/bk/64").kanal, -1);
  // 64 rows of the role for every place strip, fx/3, fx/4 and master
  int bk = 0;
  for (int r = 0; r < n; r++) bk += tab().def(r).rolle == Rolle::bk_regler;
  PRUEFE_GLEICH(bk, (cdj::PULT_PLACES + RET_MIT_GRAPH + 1 + CHAIN_STRIPS * (cdj::PULT_CHAIN_SLOTS - 1)) * 64);   // plus slots 2.. of every effect chain
  // the channel set is unchanged: deck/3, deck/4, bus/1 have no two-digit row either; the number forms are checked (no 0, no leading zero, no 65, no three digits)
  for (const char* p : {"deck/3/bk/9", "deck/4/bk/9", "bus/1/bk/9", "deck/3/bk/33", "deck/4/bk/64", "deck/1/bk/65", "deck/1/bk/0", "deck/1/bk/033", "deck/1/bk/09", "deck/1/bk/640",
                        "deck/1/bk/100", "fx/1/bk/9", "fx/5/bk/9", "fx/3/bk/65", "fx/4/bk/033", "ins/bk/1/k65", "ins/bk/1/k033", "ins/bk/1/k640"})
    PRUEFE_GLEICH(tab().suche(p), -1);
}

PRUEF_MAIN

// nested groups task 1: groups 9..16 (64 rows) sit behind the last old row (3267), nothing moves, and the rows carry the values of groups 1..8
// Container core K2: strom/<n>/bk/<k> (n 1..16, k 1..64), the knobs of a stream, appended behind the last row (n outer, k inner); no channel.
FALL(strom_bk_zeilen) {
  PRUEFE_GLEICH(STROM_BK_STROEME, 16);
  PRUEFE(tab().anzahl() <= cypherdj::stellwerk::MAX_REGLER);
  const int n = tab().anzahl() - RETURNS_ACHT_ZEILEN - SPUR_ZEILEN_HINTEN;   // the ret/5..8 rows follow (container core K6)
  PRUEFE_GLEICH(tab().suche("strom/1/bk/1"), n - STROM_BK_ZEILEN);
  PRUEFE_GLEICH(tab().suche("strom/1/bk/2"), n - STROM_BK_ZEILEN + 1);
  PRUEFE_GLEICH(tab().suche("strom/2/bk/1"), n - STROM_BK_ZEILEN + 64);
  PRUEFE_GLEICH(tab().suche("strom/16/bk/64"), n - 1);
  PRUEFE(tab().suche("spur/32/eq/hoch") == n - STROM_BK_ZEILEN - 1);
  for (const char* p : {"strom/1/bk/1", "strom/5/bk/3", "strom/16/bk/64"}) {
    const ReglerDef& x = d(p);
    PRUEFE(x.rolle == Rolle::strom_bk && x.kanal == -1 && x.min == 0.0f && x.max == 1.0f && x.vorgabe == 0.5f);
    PRUEFE(!x.nur_hand && !x.db && !x.keine_rampe && !x.ganzzahlig && !x.transport);
  }
  PRUEFE(tab().suche("strom/0/bk/1") < 0 && tab().suche("strom/17/bk/1") < 0 && tab().suche("strom/1/bk/0") < 0 && tab().suche("strom/1/bk/65") < 0);
}

// Loop deck K7a: spur/1..32/filter, the DJ filter of an arrangement track, appended behind the last spur/<slot>/bk/<k> row.
FALL(spur_filter_zeilen_haengen_hinter_spur_bk) {
  PRUEFE_GLEICH(SPUR_FILTER_N, 32);
  const int n = tab().anzahl() - STROM_BK_ZEILEN - RETURNS_ACHT_ZEILEN - SPUR_ZEILEN_HINTEN;   // the strom/<n>/bk/<k> rows follow (container core K2)
  PRUEFE_GLEICH(tab().suche("spur/1/filter"), n - SPUR_FILTER_ZEILEN - SPUR_EQ_ZEILEN);
  PRUEFE_GLEICH(tab().suche("spur/32/filter"), n - 1 - SPUR_EQ_ZEILEN);
  PRUEFE_GLEICH(tab().suche("spur/2/filter"), n - SPUR_FILTER_ZEILEN - SPUR_EQ_ZEILEN + 1);
  PRUEFE(tab().suche("spur/1/filter") > tab().suche("spur/16/bk/64"));   // after the last old row: no index moved
  PRUEFE(tab().suche("spur/0/filter") < 0 && tab().suche("spur/129/filter") < 0);
  for (const char* p : {"spur/1/filter", "spur/17/filter", "spur/32/filter"}) {
    const ReglerDef& x = d(p);
    PRUEFE(x.rolle == Rolle::spur_filter && x.min == -1.0f && x.max == 1.0f && x.vorgabe == 0.0f && x.kanal == -1);
    PRUEFE(!x.nur_hand && !x.db && !x.keine_rampe && !x.ganzzahlig && !x.transport);
  }
}

// Loop deck channel strip KZ1: spur/<n>/eq/{tief,mitte,hoch}, the 3-band isolator of an arrangement track, the very last rows (n outer, band inner).
// The flags are those of the mixer eq rows (db: the -200 kill ramps through -60 dB like every dB row), the ramp is 5 ms, everybody may write.
FALL(spur_eq_zeilen_haengen_hinter_spur_filter) {
  PRUEFE_GLEICH(SPUR_EQ_N, 32);
  const int n = tab().anzahl() - STROM_BK_ZEILEN - RETURNS_ACHT_ZEILEN - SPUR_ZEILEN_HINTEN;   // the strom/<n>/bk/<k> rows follow (container core K2)
  PRUEFE_GLEICH(n, NACH_INS + 1632 + BK_BREIT_MEHR);   // strand 1 slice 3: + 5460 pool rows;   // 3156 with 8 bk slots (512 rows fewer)
  // the ceiling is 24576 rows since strand 1 slice 3b (16384 since task 3.1), the pools 160 + 160 take 9876 of them (5460 for 96 + 96)
  PRUEFE_GLEICH(cypherdj::stellwerk::MAX_REGLER - tab().anzahl(), 28672 - NACH_INS - 3052 - BK_BREIT_MEHR - SPUR_FX_ZEILEN - SPUR_ZEILEN_NEU - PLUG_ZEILEN - STROM_KOMP_ZEILEN - MASCHINE_ZEILEN - SPUR_BK_HINTEN - (CLOCK_ZEILEN + FARBE_ZEILEN + PLUGI_ZEILEN) - CHAIN_ZEILEN);   // live stream compressor: reserve 810 (938 before)
  PRUEFE_GLEICH(tab().suche("spur/1/eq/tief"), tab().suche("spur/32/filter") + 1);   // the first sits right after the last filter row
  PRUEFE_GLEICH(tab().suche("spur/1/eq/tief"), n - SPUR_EQ_ZEILEN);
  PRUEFE_GLEICH(tab().suche("spur/1/eq/mitte"), n - SPUR_EQ_ZEILEN + 1);
  PRUEFE_GLEICH(tab().suche("spur/1/eq/hoch"), n - SPUR_EQ_ZEILEN + 2);
  PRUEFE_GLEICH(tab().suche("spur/2/eq/tief"), n - SPUR_EQ_ZEILEN + 3);
  PRUEFE_GLEICH(tab().suche("spur/32/eq/hoch"), n - 1);
  PRUEFE(tab().suche("spur/0/eq/tief") < 0 && tab().suche("spur/129/eq/tief") < 0 && tab().suche("spur/1/eq/hoch2") < 0);
  const struct { const char* p; Rolle r; } faelle[] = {
      {"spur/1/eq/tief", Rolle::spur_eq_tief},   {"spur/1/eq/mitte", Rolle::spur_eq_mitte},   {"spur/1/eq/hoch", Rolle::spur_eq_hoch},
      {"spur/32/eq/tief", Rolle::spur_eq_tief},  {"spur/32/eq/mitte", Rolle::spur_eq_mitte},  {"spur/32/eq/hoch", Rolle::spur_eq_hoch}};
  for (const auto& f : faelle) {
    const ReglerDef& x = d(f.p);
    PRUEFE(x.rolle == f.r && x.min == -200.0f && x.max == 6.0f && x.vorgabe == 0.0f && x.kanal == -1);
    PRUEFE(x.schalt_samples == 240);   // 5 ms at 48 kHz
    PRUEFE(!x.nur_hand && x.db && !x.keine_rampe && !x.ganzzahlig && !x.transport);
    PRUEFE(x.kurve.typ == KurvenTyp::linear && x.kurve.min == -26.0f && x.kurve.max == 6.0f && x.kurve.kill_unter_min);   // K_EQ, the curve of the mixer eq rows
  }
}

FALL(gruppen_9_bis_16_haengen_am_tabellenende) {
  PRUEFE_GLEICH(GRUPPEN_NEU_ZEILEN, 64);
  PRUEFE_GLEICH(GRP_REGLER_GRUPPEN_ALLE, 16);
  PRUEFE_GLEICH(tab().suche("grp/9/fader"), NACH_INS + BK_BREIT);
  PRUEFE_GLEICH(tab().suche("grp/16/solo"), NACH_INS + BK_BREIT + 31);
  PRUEFE_GLEICH(tab().suche("grp/9/send/1"), NACH_INS + BK_BREIT + 32);
  PRUEFE_GLEICH(tab().suche("grp/16/send/1"), NACH_INS + BK_BREIT + 39);
  PRUEFE_GLEICH(tab().suche("grp/16/send/4"), NACH_INS + BK_BREIT + 63);
  PRUEFE(tab().suche("grp/8/send/4") < NACH_INS + BK_BREIT && tab().suche("grp/1/fader") == 324 + VORN);   // the old group rows keep their place
  PRUEFE_GLEICH(std::strcmp(tab().def(NACH_INS + BK_BREIT - 1).pfad, "fx/4/bk/64"), 0);   // the last old row
  for (int n = 9; n <= 16; n++) {
    char p[32];
    std::snprintf(p, sizeof p, "grp/%d/fader", n);
    PRUEFE(d(p).kanal == -1 && d(p).rolle == Rolle::grp_fader && d(p).vorgabe == 0.0f && d(p).min == -200.0f && d(p).max == 6.0f && d(p).db &&
           d(p).schalt_samples == 480 && d(p).kurve.typ == KurvenTyp::fader_db);
    std::snprintf(p, sizeof p, "grp/%d/pan", n);
    PRUEFE(d(p).rolle == Rolle::grp_pan && d(p).min == -1.0f && d(p).max == 1.0f);
    std::snprintf(p, sizeof p, "grp/%d/mute", n);
    PRUEFE(d(p).rolle == Rolle::grp_mute && d(p).ganzzahlig && d(p).keine_rampe && d(p).schalt_samples == 0);
    std::snprintf(p, sizeof p, "grp/%d/solo", n);
    PRUEFE(d(p).rolle == Rolle::grp_solo && d(p).ganzzahlig && d(p).keine_rampe && d(p).schalt_samples == 0);
    for (int r = 1; r <= RET_REGLER_RETURNS_ALT; r++) {
      std::snprintf(p, sizeof p, "grp/%d/send/%d", n, r);
      PRUEFE(d(p).rolle == Rolle::snd_grp && d(p).vorgabe == -200.0f && d(p).min == -200.0f && d(p).max == 6.0f && d(p).db && d(p).schalt_samples == 480);
    }
    std::snprintf(p, sizeof p, "grp/%d/fader", n);
    PRUEFE_GLEICH(grp_nr(p), n);
  }
  for (const char* p : {"grp/17/fader", "grp/17/send/1", "grp/16/send/9", "grp/16/trim", "grp/016/fader"}) PRUEFE_GLEICH(tab().suche(p), -1);
}

FALL(returns_acht) {   // container core K6: eight returns, ret/5..8 and their sends appended at the very end, no index moves
  PRUEFE_GLEICH(RET_REGLER_RETURNS, 8);
  PRUEFE_GLEICH(SND_REGLER, 8);
  PRUEFE_GLEICH(RETURNS_ACHT_ZEILEN, 4 * 59);
  const int erste_neu = tab().suche("spur/1/send/5");
  PRUEFE_GLEICH(erste_neu, tab().anzahl() - RETURNS_ACHT_ZEILEN - SPUR_ZEILEN_HINTEN);   // behind strom/16/bk/64
  PRUEFE(tab().suche("ret/8/fader") > erste_neu && tab().suche("spur/32/send/8") > erste_neu);
  PRUEFE(tab().suche("ret/4/fader") < 810 && tab().suche("spur/32/send/4") < 810);   // the old four stay before the insert block
  PRUEFE_GLEICH(tab().suche("ret/9/fader"), -1);
  PRUEFE_GLEICH(tab().suche("spur/1/send/9"), -1);
  char p[40];
  for (int r = 5; r <= 8; r++) {
    std::snprintf(p, sizeof p, "ret/%d/fader", r);
    PRUEFE(d(p).rolle == Rolle::ret_fader && d(p).vorgabe == 0.0f && d(p).min == -200.0f && d(p).max == 6.0f && d(p).db && d(p).schalt_samples == 480);
    PRUEFE_GLEICH(ret_nr(p), r);
    std::snprintf(p, sizeof p, "ret/%d/hall/an", r);
    PRUEFE(d(p).rolle == Rolle::ret_hall_an && d(p).vorgabe == 1.0f && d(p).keine_rampe);
    std::snprintf(p, sizeof p, "ret/%d/hall/fahne", r);
    PRUEFE(d(p).rolle == Rolle::ret_hall_fahne);
    std::snprintf(p, sizeof p, "spur/32/send/%d", r);
    PRUEFE(d(p).rolle == Rolle::snd_spur && d(p).vorgabe == -200.0f && d(p).db && d(p).schalt_samples == 480);
    PRUEFE_GLEICH(send_nr(p), r);
    std::snprintf(p, sizeof p, "grp/16/send/%d", r);
    PRUEFE(d(p).rolle == Rolle::snd_grp && d(p).vorgabe == -200.0f);
  }
}

// Container core K7: spur/<n>/pfl, spur/<n>/trim and spur/<n>/kill/{tief,mitte,hoch} of the 32 arrangement tracks, 160 rows, appended behind ret/8/* (n outer, 5 rows each).
// Everybody may write them (nur_hand false), like the other spur/* rows. No index moves: the first 810 rows stay where they were.
FALL(spur_zeilen_kz2) {
  PRUEFE_GLEICH(SPUR_ZEILEN_K7, 160);
  const int n = tab().anzahl() - SPUR_ZEILEN_HINTEN;
  PRUEFE_GLEICH(tab().suche("spur/1/pfl"), n);
  PRUEFE_GLEICH(tab().suche("spur/1/trim"), n + 1);
  PRUEFE_GLEICH(tab().suche("spur/1/kill/tief"), n + 2);
  PRUEFE_GLEICH(tab().suche("spur/1/kill/mitte"), n + 3);
  PRUEFE_GLEICH(tab().suche("spur/1/kill/hoch"), n + 4);
  PRUEFE_GLEICH(tab().suche("spur/2/pfl"), n + 5);
  PRUEFE_GLEICH(tab().suche("spur/32/kill/hoch"), n + 159);
  PRUEFE(tab().suche("ret/8/hall/fahne") < n && tab().suche("spur/32/send/8") < n);   // the six return rows of K6 stay in front
  PRUEFE_GLEICH(tab().suche("ins/komp/1/an"), VOR_INS);   // the first rows did not move
  PRUEFE(tab().suche("spur/0/pfl") < 0 && tab().suche("spur/129/pfl") < 0 && tab().suche("spur/1/kill") < 0 && tab().suche("spur/1/kill/rest") < 0 && tab().suche("spur/1/trim/x") < 0);
  const struct { const char* p; Rolle r; float min, max, vorgabe; int ms; bool ganz, keine_rampe; } faelle[] = {
      {"spur/1/pfl", Rolle::spur_pfl, 0, 1, 0, 0, true, true},         {"spur/32/pfl", Rolle::spur_pfl, 0, 1, 0, 0, true, true},
      {"spur/1/trim", Rolle::spur_trim, -24, 24, 0, 480, false, false}, {"spur/17/trim", Rolle::spur_trim, -24, 24, 0, 480, false, false},
      {"spur/1/kill/tief", Rolle::spur_kill_tief, 0, 1, 0, 240, true, true},   {"spur/9/kill/mitte", Rolle::spur_kill_mitte, 0, 1, 0, 240, true, true},
      {"spur/32/kill/hoch", Rolle::spur_kill_hoch, 0, 1, 0, 240, true, true}};
  for (const auto& f : faelle) {
    const ReglerDef& x = d(f.p);
    PRUEFE(x.rolle == f.r && x.min == f.min && x.max == f.max && x.vorgabe == f.vorgabe && x.kanal == -1);
    PRUEFE(x.schalt_samples == f.ms && x.ganzzahlig == f.ganz && x.keine_rampe == f.keine_rampe);
    PRUEFE(!x.nur_hand && !x.db && !x.transport);
  }
}

// Loop lane strip K1: spur/<n>/fx/{1,2,3} of the 32 arrangement tracks, 96 rows, the very last rows (behind the K7 rows; n outer, 3 rows each). Switches 0/1 without a ramp.
FALL(spur_zeilen_fx) {
  PRUEFE_GLEICH(SPUR_FX_ZEILEN, 96);
  const int n = tab().anzahl() - CHAIN_ZEILEN - (CLOCK_ZEILEN + FARBE_ZEILEN + PLUGI_ZEILEN) - SPUR_BK_HINTEN - MASCHINE_ZEILEN - STROM_KOMP_ZEILEN - PLUG_ZEILEN - SPUR_ZEILEN_NEU - SPUR_FX_ZEILEN;
  PRUEFE_GLEICH(tab().suche("spur/1/fx/1"), n);
  PRUEFE_GLEICH(tab().suche("spur/1/fx/2"), n + 1);
  PRUEFE_GLEICH(tab().suche("spur/1/fx/3"), n + 2);
  PRUEFE_GLEICH(tab().suche("spur/2/fx/1"), n + 3);
  PRUEFE_GLEICH(tab().suche("spur/32/fx/3"), n + 95);
  PRUEFE(tab().suche("spur/32/kill/hoch") == n - 1);   // the K7 rows end right in front
  PRUEFE(tab().suche("spur/0/fx/1") < 0 && tab().suche("spur/129/fx/1") < 0 && tab().suche("spur/1/fx/0") < 0 && tab().suche("spur/1/fx/4") < 0 && tab().suche("spur/1/fx") < 0);
  const struct { const char* p; Rolle r; } faelle[] = {{"spur/1/fx/1", Rolle::spur_fx_1}, {"spur/7/fx/2", Rolle::spur_fx_2}, {"spur/32/fx/3", Rolle::spur_fx_3}};
  for (const auto& f : faelle) {
    const ReglerDef& x = d(f.p);
    PRUEFE(x.rolle == f.r && x.min == 0 && x.max == 1 && x.vorgabe == 0 && x.kanal == -1);
    PRUEFE(x.schalt_samples == 0 && x.ganzzahlig && x.keine_rampe);
    PRUEFE(!x.nur_hand && !x.db && !x.transport);
  }
}

// Strand 1 slice 6.1: the rows of tracks 33..128 are the very last block (24 rows per track, appended), flags like track 1.
FALL(spur_zeilen_33_bis_128) {
  PRUEFE_GLEICH(SPUR_REGLER_SPUREN, 128);
  PRUEFE_GLEICH(SPUR_ZEILEN_NEU, 96 * 24);
  const int ende = tab().anzahl() - CHAIN_ZEILEN - (CLOCK_ZEILEN + FARBE_ZEILEN + PLUGI_ZEILEN) - SPUR_BK_HINTEN - MASCHINE_ZEILEN - STROM_KOMP_ZEILEN - PLUG_ZEILEN;   // strand 2 slice 2: the plug rows follow, then the stream compressor rows
  PRUEFE_GLEICH(tab().suche("spur/33/fader"), ende - SPUR_ZEILEN_NEU);   // first row of the block
  PRUEFE_GLEICH(tab().suche("spur/128/fx/3"), ende - 1);                  // last row of the track block
  PRUEFE(tab().suche("spur/129/fader") < 0 && tab().suche("spur/129/fx/1") < 0 && tab().suche("spur/129/send/1") < 0);
  const char* const felder[] = {"fader", "pan", "mute", "solo", "send/1", "send/4", "send/5", "send/8", "filter", "eq/tief", "eq/mitte", "eq/hoch",
                                "pfl", "trim", "kill/tief", "kill/mitte", "kill/hoch", "fx/1", "fx/2", "fx/3"};
  for (const char* feld : felder) {
    char p1[40], p33[40], p128[40];
    std::snprintf(p1, sizeof p1, "spur/1/%s", feld);
    std::snprintf(p33, sizeof p33, "spur/33/%s", feld);
    std::snprintf(p128, sizeof p128, "spur/128/%s", feld);
    const ReglerDef& a = d(p1);
    for (const ReglerDef* x : {&d(p33), &d(p128)}) {
      PRUEFE(x->rolle == a.rolle && x->kanal == a.kanal && x->min == a.min && x->max == a.max && x->vorgabe == a.vorgabe);
      PRUEFE(x->schalt_samples == a.schalt_samples && x->nur_hand == a.nur_hand && x->db == a.db && x->keine_rampe == a.keine_rampe &&
             x->ganzzahlig == a.ganzzahlig && x->kurve.typ == a.kurve.typ);
    }
  }
}

// Strand 2 slice 2: plug/<h>/k<m>, h = 1..8, m = 1..16, the very last block (h outer), knob rows of the effect hosts without a consumer in
// the core. Values as ins/bk/<n>/k<m> (linear 0..1, no ramp, everybody may), default 0.
FALL(plug_zeilen_am_tabellenende) {
  PRUEFE_GLEICH(PLUG_ZEILEN, 128);
  PRUEFE_GLEICH(tab().anzahl(), NACH_INS + 3052 + BK_BREIT_MEHR + SPUR_FX_ZEILEN + SPUR_ZEILEN_NEU + PLUG_ZEILEN + STROM_KOMP_ZEILEN + MASCHINE_ZEILEN + SPUR_BK_HINTEN + (CLOCK_ZEILEN + FARBE_ZEILEN + PLUGI_ZEILEN) + CHAIN_ZEILEN);
  const int ende = tab().anzahl() - CHAIN_ZEILEN - (CLOCK_ZEILEN + FARBE_ZEILEN + PLUGI_ZEILEN) - SPUR_BK_HINTEN - MASCHINE_ZEILEN - STROM_KOMP_ZEILEN;   // the live stream compressor rows follow the plug rows
  PRUEFE_GLEICH(tab().suche("plug/1/k1"), ende - PLUG_ZEILEN);
  PRUEFE_GLEICH(tab().suche("spur/128/fx/3"), ende - PLUG_ZEILEN - 1);   // plug/1/k1 sits right behind the previous last row
  PRUEFE_GLEICH(tab().suche("plug/1/k16"), ende - PLUG_ZEILEN + 15);
  PRUEFE_GLEICH(tab().suche("plug/2/k1"), ende - PLUG_ZEILEN + 16);
  PRUEFE_GLEICH(tab().suche("plug/8/k16"), ende - 1);   // the last plug row
  for (const char* p : {"plug/0/k1", "plug/9/k1", "plug/1/k0", "plug/1/k17", "plug/1/k01", "plug/1", "plug/1/1", "plug/01/k1"})
    PRUEFE_GLEICH(tab().suche(p), -1);
  const ReglerDef& bk = d("ins/bk/1/k1");
  for (int h = 1; h <= REGLER_PLUG_HOSTS; h++)
    for (int m = 1; m <= REGLER_PLUG_KNOEPFE; m++) {
      char p[32];
      std::snprintf(p, sizeof p, "plug/%d/k%d", h, m);
      const ReglerDef& x = d(p);
      PRUEFE(x.rolle == Rolle::plug_regler && x.kanal == -1 && x.deck == 0 && x.min == 0.0f && x.max == 1.0f && x.vorgabe == 0.0f);
      PRUEFE(x.schalt_samples == bk.schalt_samples && x.nur_hand == bk.nur_hand && x.db == bk.db && x.keine_rampe == bk.keine_rampe);
      PRUEFE(x.ganzzahlig == bk.ganzzahlig && !x.transport && x.kurve.typ == KurvenTyp::linear && x.kurve.min == 0.0f && x.kurve.max == 1.0f);
    }
}

// ADR 052: plugi/<s>/k<m>, the knob rows of the plugin instrument hosts, s = 1..2, m = 1..16, the very last block (behind spur/128/color/art, s outer): rows like plug/<h>/k<m>,
// no index in front of them moves.
FALL(plugi_zeilen_am_tabellenende) {
  PRUEFE_GLEICH(PLUGI_ZEILEN, 32);
  const int ende = tab().anzahl() - CHAIN_ZEILEN;   // the chain rows follow
  PRUEFE_GLEICH(tab().suche("plugi/1/k1"), ende - PLUGI_ZEILEN);
  PRUEFE_GLEICH(tab().suche("spur/128/color/art"), ende - PLUGI_ZEILEN - 1);   // right behind the previous last row
  PRUEFE_GLEICH(tab().suche("plugi/1/k16"), ende - PLUGI_ZEILEN + 15);
  PRUEFE_GLEICH(tab().suche("plugi/2/k1"), ende - PLUGI_ZEILEN + 16);
  PRUEFE_GLEICH(tab().suche("plugi/2/k16"), ende - 1);
  for (const char* p : {"plugi/0/k1", "plugi/3/k1", "plugi/1/k0", "plugi/1/k17", "plugi/1/k01", "plugi/1", "plugi/1/1", "plugi/01/k1", "plugi/i1/k1"})
    PRUEFE_GLEICH(tab().suche(p), -1);
  const ReglerDef& vorbild = d("plug/1/k1");
  for (int s = 1; s <= REGLER_PLUGI_HOSTS; s++)
    for (int m = 1; m <= REGLER_PLUG_KNOEPFE; m++) {
      char p[32];
      std::snprintf(p, sizeof p, "plugi/%d/k%d", s, m);
      const ReglerDef& x = d(p);
      PRUEFE(x.rolle == Rolle::plug_regler && x.kanal == -1 && x.deck == 0 && x.min == 0.0f && x.max == 1.0f && x.vorgabe == 0.0f);
      PRUEFE(x.schalt_samples == vorbild.schalt_samples && x.nur_hand == vorbild.nur_hand && x.db == vorbild.db && x.keine_rampe == vorbild.keine_rampe);
      PRUEFE(x.ganzzahlig == vorbild.ganzzahlig && !x.transport && x.kurve.typ == KurvenTyp::linear && x.kurve.min == 0.0f && x.kurve.max == 1.0f);
    }
}

// Groove machines K5: spur/17..32/bk/1..64 are the very last block (behind maschine/4/fill), slot-major; slots 1..16 keep their place, so no existing row moves: the indices of
// spur/1/filter and of the rows that follow slots 1..16 are the ones of the table before K5 (the count in front of them did not change).
// measured on the table of the K4 commit 1d55ce439 (23 770 rows): the absolute indices that the 1024 new rows must not move
constexpr int SPUR_1_FILTER_INDEX_VOR_K5 = 20082, SPUR_1_BK_1_INDEX_VOR_K5 = 19058, MASCHINE_1_FILL_INDEX_VOR_K5 = 24286, REGLER_N_VOR_K5 = 24290;   // +520 since wave 21 (bk pool 16: 8 x 65 more rows in the insert block, in front of these rows)
FALL(spur_bk_slots_17_bis_32_am_tabellenende) {
  PRUEFE_GLEICH(SPUR_BK_SLOTS, 32);
  PRUEFE_GLEICH(SPUR_BK_HINTEN, 1024);
  const int ende = tab().anzahl() - CHAIN_ZEILEN - (CLOCK_ZEILEN + FARBE_ZEILEN + PLUGI_ZEILEN);   // Link and clock task 6: the row clock follows the last bk row
  PRUEFE_GLEICH(tab().suche("spur/17/bk/1"), ende - SPUR_BK_HINTEN);
  PRUEFE_GLEICH(tab().suche("spur/17/bk/64"), ende - SPUR_BK_HINTEN + 63);
  PRUEFE_GLEICH(tab().suche("spur/18/bk/1"), ende - SPUR_BK_HINTEN + 64);
  PRUEFE_GLEICH(tab().suche("spur/32/bk/64"), ende - 1);
  PRUEFE_GLEICH(tab().suche(("maschine/" + std::to_string(MASCHINE_PLAETZE) + "/fill").c_str()), ende - SPUR_BK_HINTEN - 1);
  // nothing in front moved: spur/1/filter still follows spur/16/bk/64 directly and keeps its distance from the end of the old table
  PRUEFE_GLEICH(tab().suche("spur/1/filter"), tab().suche("spur/16/bk/64") + 1);
  PRUEFE_GLEICH(tab().suche("spur/1/filter"), tab().suche("spur/1/bk/1") + 16 * 64);
  PRUEFE_GLEICH(tab().suche("spur/1/filter"), SPUR_1_FILTER_INDEX_VOR_K5 + VORN_WERKZEUG + BK_BREIT_MEHR);   // the new rows moved nothing
  PRUEFE_GLEICH(tab().suche("spur/1/bk/1"), SPUR_1_BK_1_INDEX_VOR_K5 + VORN_WERKZEUG + BK_BREIT_MEHR);
  PRUEFE_GLEICH(tab().suche("maschine/1/fill"), MASCHINE_1_FILL_INDEX_VOR_K5 + VORN_WERKZEUG + BK_BREIT_MEHR);
  PRUEFE_GLEICH(tab().anzahl(), REGLER_N_VOR_K5 + VORN_WERKZEUG + BK_BREIT_MEHR + (cdj::PULT_MACHINE_PLACES - MASCHINEN_BEIM_PIN) + SPUR_BK_HINTEN + (CLOCK_ZEILEN + FARBE_ZEILEN + PLUGI_ZEILEN) + CHAIN_ZEILEN);
  for (int slot = 17; slot <= 32; slot++) {
    char p[32];
    std::snprintf(p, sizeof p, "spur/%d/bk/7", slot);
    const ReglerDef& x = d(p);
    PRUEFE(x.rolle == Rolle::spur_bk && x.min == 0.0f && x.max == 1.0f && x.vorgabe == 0.5f && x.kanal == -1 && !x.nur_hand && !x.transport);
  }
}

// Colour type per channel: <k>/color/art, the very last rows (behind clock, no index moves), one per strip (every place strip, then the four buses), channel of the strip, -1 = follow the global
// color/art (default), 0..5 own type, a whole-step switch without a ramp, everybody may write.
FALL(color_art_je_kanal_zeilen_am_tabellenende) {
  std::vector<const char*> strips(std::begin(cdj::PULT_CONTAINER_PFAD), std::end(cdj::PULT_CONTAINER_PFAD));
  strips.insert(strips.end(), std::begin(cdj::PULT_BUS_PFAD), std::end(cdj::PULT_BUS_PFAD));
  PRUEFE_GLEICH(tab().suche("clock"), tab().anzahl() - CHAIN_ZEILEN - PLUGI_ZEILEN - 1 - FARBE_ZEILEN);
  for (int i = 0; i < (int)strips.size(); i++) {
    char p[32];
    std::snprintf(p, sizeof p, "%s/color/art", strips[i]);
    PRUEFE_GLEICH(tab().suche(p), tab().anzahl() - CHAIN_ZEILEN - PLUGI_ZEILEN - FARBE_ZEILEN + i);
    const ReglerDef& x = d(p);
    PRUEFE(x.rolle == Rolle::color_art_kanal && x.kanal >= 0 && std::strcmp(tab().kanal_name(x.kanal), strips[i]) == 0 && !x.nur_hand && !x.db && x.keine_rampe && x.ganzzahlig && !x.transport);
    PRUEFE_NAH(x.min, -1, 0);
    PRUEFE_NAH(x.max, 5, 0);
    PRUEFE_NAH(x.vorgabe, -1, 0);
    PRUEFE_GLEICH(x.schalt_samples, 0);
    PRUEFE(x.kurve.typ == KurvenTyp::stufen);
  }
  for (int n = 1; n <= 128; n++) {   // the same per arrangement track, behind the strip rows
    char p[32];
    std::snprintf(p, sizeof p, "spur/%d/color/art", n);
    PRUEFE_GLEICH(tab().suche(p), tab().anzahl() - CHAIN_ZEILEN - PLUGI_ZEILEN - FARBE_SPUR_ZEILEN + n - 1);
    const ReglerDef& x = d(p);
    PRUEFE(x.rolle == Rolle::color_art_spur && x.kanal == -1 && !x.nur_hand && !x.db && x.keine_rampe && x.ganzzahlig && !x.transport);
    PRUEFE_NAH(x.min, -1, 0);
    PRUEFE_NAH(x.max, 5, 0);
    PRUEFE_NAH(x.vorgabe, -1, 0);
    PRUEFE(x.kurve.typ == KurvenTyp::stufen);
  }
  PRUEFE_GLEICH(tab().suche("spur/129/color/art"), -1);
  PRUEFE_GLEICH(tab().suche("spur/0/color/art"), -1);
  PRUEFE_GLEICH(tab().suche("color/art"), tab().suche("master/pfl") + 1);   // the global row stays where it was
  for (const char* p : {"master/color/art", "cue/color/art", "deck/1/color", "deck/1/color/param", "deck/3/color/art"}) PRUEFE_GLEICH(tab().suche(p), -1);
}

// Link and clock task 6: the switch `clock` is the very last row of the table (no index moves), global, default off, everybody may write, no ramp, like keylock but off.
FALL(clock_schalter_am_tabellenende) {
  const ReglerDef& k = d("clock");
  PRUEFE_GLEICH(tab().suche("clock"), tab().anzahl() - CHAIN_ZEILEN - PLUGI_ZEILEN - 1 - FARBE_ZEILEN);
  PRUEFE_GLEICH(tab().suche("spur/32/bk/64"), tab().anzahl() - CHAIN_ZEILEN - PLUGI_ZEILEN - 2 - FARBE_ZEILEN);
  PRUEFE(k.rolle == Rolle::clock && k.kanal == -1 && k.deck == 0);
  PRUEFE_NAH(k.min, 0, 0);
  PRUEFE_NAH(k.max, 1, 0);
  PRUEFE_NAH(k.vorgabe, 0, 0);
  PRUEFE_GLEICH(k.schalt_samples, 0);
  PRUEFE(!k.nur_hand && !k.db && k.keine_rampe && k.ganzzahlig && !k.transport);
  PRUEFE(k.kurve.typ == KurvenTyp::schalter);
  for (const char* p : {"deck/1/clock", "clock/1", "master/clock"}) PRUEFE_GLEICH(tab().suche(p), -1);
}

// Groove machines K4: maschine/<platz>/fill, platz = 1..the machine places of the table, the very last block (behind strom/16/komp/sc): global switch rows, default off, everybody may write, no ramp.
FALL(maschine_fill_zeilen_am_tabellenende) {
  PRUEFE_GLEICH(MASCHINE_PLAETZE, cdj::PULT_MACHINE_PLACES);
  const int ende = tab().anzahl() - CHAIN_ZEILEN - (CLOCK_ZEILEN + FARBE_ZEILEN + PLUGI_ZEILEN) - SPUR_BK_HINTEN;   // the bk rows of slots 17..32 follow
  PRUEFE_GLEICH(tab().suche("maschine/1/fill"), ende - MASCHINE_ZEILEN);
  const std::string letzter = "maschine/" + std::to_string(MASCHINE_PLAETZE) + "/fill", danach = "maschine/" + std::to_string(MASCHINE_PLAETZE + 1) + "/fill";
  PRUEFE_GLEICH(tab().suche(letzter.c_str()), ende - 1);
  PRUEFE_GLEICH(tab().suche("strom/16/komp/sc"), ende - MASCHINE_ZEILEN - 1);
  for (const char* p : {"maschine/0/fill", danach.c_str(), "maschine/1/fuell", "maschine/1"}) PRUEFE_GLEICH(tab().suche(p), -1);
  for (int platz = 1; platz <= MASCHINE_PLAETZE; platz++) {
    char p[32];
    std::snprintf(p, sizeof p, "maschine/%d/fill", platz);
    const ReglerDef& x = d(p);
    PRUEFE(x.rolle == Rolle::maschine_fill && x.kanal == -1 && x.min == 0.0f && x.max == 1.0f && x.vorgabe == 0.0f && x.keine_rampe && !x.nur_hand);
  }
}

// Live stream compressor: strom/<n>/komp/<field>, n = 1..16, the very last block (n outer, field inner), global rows with the fields, ranges and defaults of <container>/komp/*,
// except sc (0..16: 0 own signal, else the stream whose raw buffer is the key).
FALL(strom_komp_zeilen_am_tabellenende) {
  PRUEFE_GLEICH(STROM_KOMP_ZEILEN, 128);
  PRUEFE_GLEICH(STROM_KOMP_FELDER, 8);
  const int ende = tab().anzahl() - CHAIN_ZEILEN - (CLOCK_ZEILEN + FARBE_ZEILEN + PLUGI_ZEILEN) - SPUR_BK_HINTEN - MASCHINE_ZEILEN;   // the machine fill rows follow
  PRUEFE_GLEICH(tab().suche("strom/1/komp/an"), ende - STROM_KOMP_ZEILEN);
  PRUEFE_GLEICH(tab().suche("strom/1/komp/sc"), ende - STROM_KOMP_ZEILEN + 7);
  PRUEFE_GLEICH(tab().suche("strom/2/komp/an"), ende - STROM_KOMP_ZEILEN + 8);
  PRUEFE_GLEICH(tab().suche("strom/16/komp/sc"), ende - 1);
  PRUEFE_GLEICH(tab().suche("plug/8/k16"), ende - STROM_KOMP_ZEILEN - 1);
  for (const char* p : {"strom/0/komp/an", "strom/17/komp/an", "strom/1/komp/knie", "strom/1/komp", "strom/01/komp/an", "strom/1/komp/an/x"})
    PRUEFE_GLEICH(tab().suche(p), -1);
  const char* const felder[] = {"an", "schwelle", "ratio", "attack", "release", "makeup", "mix", "sc"};
  for (int s = 1; s <= STROM_BK_STROEME; s++)
    for (int f = 0; f < STROM_KOMP_FELDER; f++) {
      char sp[40], cp[40];
      std::snprintf(sp, sizeof sp, "strom/%d/komp/%s", s, felder[f]);
      std::snprintf(cp, sizeof cp, "deck/1/komp/%s", felder[f]);
      const ReglerDef& x = d(sp);
      const ReglerDef& c = d(cp);
      PRUEFE(x.kanal == -1 && x.deck == 0 && !x.transport);
      PRUEFE(static_cast<int>(x.rolle) == static_cast<int>(Rolle::strom_komp_an) + f);
      PRUEFE(x.min == c.min && x.vorgabe == c.vorgabe && x.schalt_samples == c.schalt_samples && x.nur_hand == c.nur_hand && x.db == c.db);
      PRUEFE(x.keine_rampe == c.keine_rampe && x.ganzzahlig == c.ganzzahlig && x.kurve.typ == c.kurve.typ);
      PRUEFE(f == 7 ? x.max == 16.0f : x.max == c.max);
    }
}

// P2 (places): the tool channels and the machine rows are derived from the generated table, not typed beside it.
static_assert(&WERKZEUG_QUELLEN[0] == &cdj::PULT_CONTAINER_PFAD[0] && WERKZEUG_N_QUELLEN == cdj::PULT_PLACES, "the tool channels are the place strips of pult.json themselves");
static_assert(MASCHINE_PLAETZE == cdj::PULT_MACHINE_PLACES, "the machine rows follow the machine places of pult.json");
constexpr int KANAELE_NACH_STRIPS = 2;   // master and cue
static_assert(cdj::PULT_PLACES + cdj::PULT_BUSSE + KANAELE_NACH_STRIPS <= MAX_KANAELE, "the channel capacity holds the strips, master and cue");

FALL(tool_rows_and_machine_rows_follow_the_places) {
  // every place strip carries the tool rows of the channels `quellen`, in the order of the table
  int letzte = -1;
  for (const char* strip : cdj::PULT_CONTAINER_PFAD) {
    char gate[40], sc[40];
    std::snprintf(gate, sizeof gate, "%s/gate/an", strip);
    std::snprintf(sc, sizeof sc, "%s/komp/sc", strip);
    const int r = tab().suche(gate);
    PRUEFE(r > letzte);
    letzte = r;
    PRUEFE_GLEICH(d(sc).max, static_cast<float>(cdj::PULT_PLACES));
    PRUEFE(tab().kanal_suche(strip) >= 0);
  }
  PRUEFE_GLEICH(d("spektrum/kanal").max, static_cast<float>(cdj::PULT_MIX_INDEX_N));
  // one fill row per machine place, none beyond, and none for a fixed place
  for (int platz = 1; platz <= MASCHINE_PLAETZE; platz++) {
    char p[40];
    std::snprintf(p, sizeof p, "maschine/%d/fill", platz);
    PRUEFE(tab().suche(p) >= 0);
  }
  char dahinter[40];
  std::snprintf(dahinter, sizeof dahinter, "maschine/%d/fill", MASCHINE_PLAETZE + 1);
  PRUEFE_GLEICH(tab().suche(dahinter), -1);
  for (int n = 0; n < cdj::PULT_FIXED_PLACES_N; n++) {
    char p[40];
    std::snprintf(p, sizeof p, "maschine/%d/fill", cdj::PULT_FIXED_PLACES[n]);
    PRUEFE_GLEICH(tab().suche(p), -1);
  }
  // the table holds the channels of the strips, master and cue and no more
  PRUEFE_GLEICH(tab().kanaele(), cdj::PULT_PLACES + cdj::PULT_BUSSE + KANAELE_NACH_STRIPS);
}

// Effect chains: appended behind plugi/2/k16, strip by strip (places in order, then master): slot 1 on and mix; slot n: bk/1..64, on, mix; then order. Global rows, everybody may write.
FALL(chain_rows_at_the_end_of_the_table) {
  PRUEFE_GLEICH(CHAIN_ZEILEN, 2010);   // ten strips x (4 x 2 switches and mixes + 3 x 64 knobs + 1 order)
  const int first = tab().anzahl() - CHAIN_ZEILEN;
  PRUEFE_GLEICH(tab().suche("plugi/2/k16"), first - 1);
  int at = first;
  for (int s = 0; s < CHAIN_STRIPS; ++s) {
    const char* strip = s < cdj::PULT_PLACES ? cdj::PULT_CONTAINER_PFAD[s] : "master";
    for (int n = 1; n <= cdj::PULT_CHAIN_SLOTS; ++n) {
      char slot[24], p[40];
      if (n == 1) std::snprintf(slot, sizeof slot, "%s", strip);
      else std::snprintf(slot, sizeof slot, "%s.%d", strip, n);
      if (n > 1)
        for (int k = 1; k <= BK_REGLER_N; ++k) {
          std::snprintf(p, sizeof p, "%s/bk/%d", slot, k);
          PRUEFE_GLEICH(tab().suche(p), at++);
          const ReglerDef& x = d(p);
          PRUEFE(x.rolle == Rolle::bk_regler && x.kanal == -1 && x.vorgabe == 0.5f && x.min == 0.0f && x.max == 1.0f && !x.nur_hand && x.schalt_samples == 0);
        }
      std::snprintf(p, sizeof p, "%s/on", slot);
      PRUEFE_GLEICH(tab().suche(p), at++);
      const ReglerDef& on = d(p);
      PRUEFE(on.rolle == Rolle::chain_on && on.kanal == -1 && on.vorgabe == 1.0f && on.min == 0.0f && on.max == 1.0f && on.ganzzahlig && on.keine_rampe && !on.nur_hand && on.schalt_samples == 0);
      std::snprintf(p, sizeof p, "%s/mix", slot);
      PRUEFE_GLEICH(tab().suche(p), at++);
      const ReglerDef& mix = d(p);
      PRUEFE(mix.rolle == Rolle::chain_mix && mix.kanal == -1 && mix.vorgabe == 1.0f && mix.min == 0.0f && mix.max == 1.0f && !mix.ganzzahlig && !mix.keine_rampe && !mix.nur_hand && mix.schalt_samples > 0);
    }
    char p[40];
    std::snprintf(p, sizeof p, "%s/order", strip);
    PRUEFE_GLEICH(tab().suche(p), at++);
    const ReglerDef& o = d(p);
    PRUEFE(o.rolle == Rolle::chain_order && o.kanal == -1 && o.vorgabe == 0.0f && o.min == 0.0f && o.max == 23.0f && o.ganzzahlig && o.keine_rampe && !o.nur_hand && o.schalt_samples == 0);
  }
  PRUEFE_GLEICH(at, tab().anzahl());
  for (const char* p : {"deck/1.1/on", "deck/1.5/on", "deck/1.2/order", "bus/1/on", "fx/3/on", "master.1/mix", "deck/1.2/fader"}) PRUEFE_GLEICH(tab().suche(p), -1);
}
