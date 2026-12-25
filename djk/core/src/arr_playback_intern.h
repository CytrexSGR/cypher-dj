// Internal to the arr_wiedergabe*.cpp parts (loader, JSON readers, audio cache): the shared error type, the lane target table and the reader entry points.
// Split out of arr_playback.cpp as a pure move; not a public interface (that is cypherdj/arr_playback.h).
#pragma once

#include "cypherdj/arr_playback.h"
#include "cypherdj/arrangement.h"   // S1b K2: ARR_F_FILTER and arr_f_send (header-only constants) for the cell envelope fields
#include "cypherdj/warp_factory.h"
#include "cypherdj/arr_pdc.h"
#include "cypherdj/pult_table.h"
#include "cypherdj/arr_key.h"
#include "cypherdj/arr_inserts.h"
#include "cypherdj/generator.h"
#include "cypherdj/surge_cc.h"

#include "cypherdj/cypher_bk_ffi.h"

#include <fcntl.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <unistd.h>

#include <algorithm>
#include <atomic>
#include <cerrno>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <cstdio>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <initializer_list>
#include <iterator>
#include <new>
#include <set>
#include <stdexcept>

#include <nlohmann/json.hpp>

namespace cdj {
namespace wiedergabe_intern {

using json = nlohmann::json;

// Fehler mit Grund-Code (Spec 3.1) und Meldung
struct Abbruch : std::runtime_error {
  std::string grund;
  Abbruch(std::string g, const std::string& m) : std::runtime_error(m), grund(std::move(g)) {}
};

[[noreturn]] inline void format(const std::string& m) { throw Abbruch("format", m); }

// The one table of lane targets (automation slice 2): project string -> core target, device parameter index, range and form rule. The ranges
// repeat ZIEL_BEREICH in model.ts. nur_sprung: only jump points (form 2) with the value 0 or 1 (mute, solo).
// 1.12 slice 5 (D7, D9): rel_min/rel_max is the range of a RELATIVE lane of that target (a summand: dB for the fader, pan units, device units); for mute and solo
// nur_sprung also means "no relative lane".
struct AutoZiel {
  const char* name;
  uint8_t ziel, param;
  double min, max;
  bool nur_sprung;
  double rel_min, rel_max;
  uint8_t geraet;   // ARR_AUTO_GERAET only: 1 = the RB-338 (param 0..3, ARR_GERAET_PARAM_NAME), 2 = the Baukasten device (param 0..63 = k1..k64), 3 = a Wirt (Surge) track (param 0..23 = row of surge_cc.json, name geraet.cc<CC>)
};
constexpr AutoZiel AUTO_ZIELE[] = {
    {"fader", ARR_AUTO_FADER, 0, -200.0, 6.0, false, -60.0, 6.0, 0},
    {"pan", ARR_AUTO_PAN, 0, -1.0, 1.0, false, -2.0, 2.0, 0},
    {"mute", ARR_AUTO_MUTE, 0, 0.0, 1.0, true, 0.0, 0.0, 0},
    {"solo", ARR_AUTO_SOLO, 0, 0.0, 1.0, true, 0.0, 0.0, 0},
    {"geraet.lautstaerke", ARR_AUTO_GERAET, 0, 0.0, 1.0, false, -1.0, 1.0, 1},   // param = index into the device parameter names
    {"geraet.cutoff", ARR_AUTO_GERAET, 1, 0.0, 1.0, false, -1.0, 1.0, 1},
    {"geraet.resonanz", ARR_AUTO_GERAET, 2, 0.0, 1.0, false, -1.0, 1.0, 1},
    {"geraet.env_mod", ARR_AUTO_GERAET, 3, 0.0, 1.0, false, -1.0, 1.0, 1},
    // 1.12 slice 7: the Baukasten knobs of a bk track (param = knob index 0..63); the bk sink takes them through auto_parameter and smooths over 20 ms
    {"geraet.k1", ARR_AUTO_GERAET, 0, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k2", ARR_AUTO_GERAET, 1, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k3", ARR_AUTO_GERAET, 2, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k4", ARR_AUTO_GERAET, 3, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k5", ARR_AUTO_GERAET, 4, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k6", ARR_AUTO_GERAET, 5, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k7", ARR_AUTO_GERAET, 6, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k8", ARR_AUTO_GERAET, 7, 0.0, 1.0, false, -1.0, 1.0, 2},
    // 32-knob widening: k9..k32 appended (the order of the entries above does not change)
    {"geraet.k9", ARR_AUTO_GERAET, 8, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k10", ARR_AUTO_GERAET, 9, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k11", ARR_AUTO_GERAET, 10, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k12", ARR_AUTO_GERAET, 11, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k13", ARR_AUTO_GERAET, 12, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k14", ARR_AUTO_GERAET, 13, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k15", ARR_AUTO_GERAET, 14, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k16", ARR_AUTO_GERAET, 15, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k17", ARR_AUTO_GERAET, 16, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k18", ARR_AUTO_GERAET, 17, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k19", ARR_AUTO_GERAET, 18, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k20", ARR_AUTO_GERAET, 19, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k21", ARR_AUTO_GERAET, 20, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k22", ARR_AUTO_GERAET, 21, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k23", ARR_AUTO_GERAET, 22, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k24", ARR_AUTO_GERAET, 23, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k25", ARR_AUTO_GERAET, 24, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k26", ARR_AUTO_GERAET, 25, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k27", ARR_AUTO_GERAET, 26, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k28", ARR_AUTO_GERAET, 27, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k29", ARR_AUTO_GERAET, 28, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k30", ARR_AUTO_GERAET, 29, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k31", ARR_AUTO_GERAET, 30, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k32", ARR_AUTO_GERAET, 31, 0.0, 1.0, false, -1.0, 1.0, 2},
    // 64-knob widening: k33..k64 appended (the order of the entries above does not change)
    {"geraet.k33", ARR_AUTO_GERAET, 32, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k34", ARR_AUTO_GERAET, 33, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k35", ARR_AUTO_GERAET, 34, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k36", ARR_AUTO_GERAET, 35, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k37", ARR_AUTO_GERAET, 36, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k38", ARR_AUTO_GERAET, 37, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k39", ARR_AUTO_GERAET, 38, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k40", ARR_AUTO_GERAET, 39, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k41", ARR_AUTO_GERAET, 40, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k42", ARR_AUTO_GERAET, 41, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k43", ARR_AUTO_GERAET, 42, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k44", ARR_AUTO_GERAET, 43, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k45", ARR_AUTO_GERAET, 44, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k46", ARR_AUTO_GERAET, 45, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k47", ARR_AUTO_GERAET, 46, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k48", ARR_AUTO_GERAET, 47, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k49", ARR_AUTO_GERAET, 48, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k50", ARR_AUTO_GERAET, 49, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k51", ARR_AUTO_GERAET, 50, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k52", ARR_AUTO_GERAET, 51, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k53", ARR_AUTO_GERAET, 52, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k54", ARR_AUTO_GERAET, 53, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k55", ARR_AUTO_GERAET, 54, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k56", ARR_AUTO_GERAET, 55, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k57", ARR_AUTO_GERAET, 56, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k58", ARR_AUTO_GERAET, 57, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k59", ARR_AUTO_GERAET, 58, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k60", ARR_AUTO_GERAET, 59, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k61", ARR_AUTO_GERAET, 60, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k62", ARR_AUTO_GERAET, 61, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k63", ARR_AUTO_GERAET, 62, 0.0, 1.0, false, -1.0, 1.0, 2},
    {"geraet.k64", ARR_AUTO_GERAET, 63, 0.0, 1.0, false, -1.0, 1.0, 2},
    // send automation: the send of the track into return 1..8 (param = return - 1), dB like send_setzen (-200..6); absolute only (the reader refuses a relative lane), appended last
    {"send.1", ARR_AUTO_SEND, 0, -200.0, 6.0, false, 0.0, 0.0, 0},
    {"send.2", ARR_AUTO_SEND, 1, -200.0, 6.0, false, 0.0, 0.0, 0},
    {"send.3", ARR_AUTO_SEND, 2, -200.0, 6.0, false, 0.0, 0.0, 0},
    {"send.4", ARR_AUTO_SEND, 3, -200.0, 6.0, false, 0.0, 0.0, 0},
    {"send.5", ARR_AUTO_SEND, 4, -200.0, 6.0, false, 0.0, 0.0, 0},
    {"send.6", ARR_AUTO_SEND, 5, -200.0, 6.0, false, 0.0, 0.0, 0},
    {"send.7", ARR_AUTO_SEND, 6, -200.0, 6.0, false, 0.0, 0.0, 0},
    {"send.8", ARR_AUTO_SEND, 7, -200.0, 6.0, false, 0.0, 0.0, 0},
    // Surge CC lanes (strand F): geraet.cc<c>, param = row of surge_cc.json (surge_cc.h), absolute only, on a Wirt track only; CC c goes to the host as a 7-bit controller
    {"geraet.cc74", ARR_AUTO_GERAET, 0, 0.0, 1.0, false, 0.0, 0.0, 3},
    {"geraet.cc71", ARR_AUTO_GERAET, 1, 0.0, 1.0, false, 0.0, 0.0, 3},
    {"geraet.cc102", ARR_AUTO_GERAET, 2, 0.0, 1.0, false, 0.0, 0.0, 3},
    {"geraet.cc103", ARR_AUTO_GERAET, 3, 0.0, 1.0, false, 0.0, 0.0, 3},
    {"geraet.cc104", ARR_AUTO_GERAET, 4, 0.0, 1.0, false, 0.0, 0.0, 3},
    {"geraet.cc105", ARR_AUTO_GERAET, 5, 0.0, 1.0, false, 0.0, 0.0, 3},
    {"geraet.cc106", ARR_AUTO_GERAET, 6, 0.0, 1.0, false, 0.0, 0.0, 3},
    {"geraet.cc107", ARR_AUTO_GERAET, 7, 0.0, 1.0, false, 0.0, 0.0, 3},
    {"geraet.cc108", ARR_AUTO_GERAET, 8, 0.0, 1.0, false, 0.0, 0.0, 3},
    {"geraet.cc109", ARR_AUTO_GERAET, 9, 0.0, 1.0, false, 0.0, 0.0, 3},
    {"geraet.cc110", ARR_AUTO_GERAET, 10, 0.0, 1.0, false, 0.0, 0.0, 3},
    {"geraet.cc111", ARR_AUTO_GERAET, 11, 0.0, 1.0, false, 0.0, 0.0, 3},
    {"geraet.cc112", ARR_AUTO_GERAET, 12, 0.0, 1.0, false, 0.0, 0.0, 3},
    {"geraet.cc113", ARR_AUTO_GERAET, 13, 0.0, 1.0, false, 0.0, 0.0, 3},
    {"geraet.cc114", ARR_AUTO_GERAET, 14, 0.0, 1.0, false, 0.0, 0.0, 3},
    {"geraet.cc115", ARR_AUTO_GERAET, 15, 0.0, 1.0, false, 0.0, 0.0, 3},
    {"geraet.cc116", ARR_AUTO_GERAET, 16, 0.0, 1.0, false, 0.0, 0.0, 3},
    {"geraet.cc117", ARR_AUTO_GERAET, 17, 0.0, 1.0, false, 0.0, 0.0, 3},
    {"geraet.cc118", ARR_AUTO_GERAET, 18, 0.0, 1.0, false, 0.0, 0.0, 3},
    {"geraet.cc119", ARR_AUTO_GERAET, 19, 0.0, 1.0, false, 0.0, 0.0, 3},
    {"geraet.cc20", ARR_AUTO_GERAET, 20, 0.0, 1.0, false, 0.0, 0.0, 3},
    {"geraet.cc21", ARR_AUTO_GERAET, 21, 0.0, 1.0, false, 0.0, 0.0, 3},
    {"geraet.cc22", ARR_AUTO_GERAET, 22, 0.0, 1.0, false, 0.0, 0.0, 3},
    {"geraet.cc23", ARR_AUTO_GERAET, 23, 0.0, 1.0, false, 0.0, 0.0, 3},
};
static_assert(2 * sizeof(AUTO_ZIELE) / sizeof(AUTO_ZIELE[0]) == ARR_AUTO_LANES_JE_SPUR, "one absolute and one relative lane per target and track: 2 x 104");

constexpr bool gleich(const char* a, const char* b) {
  while (*a && *a == *b) ++a, ++b;
  return *a == *b;
}
constexpr bool geraet_namen_gebunden() {   // every RB-338 geraet.* entry carries the name ARR_GERAET_PARAM_NAME[param] after the prefix; every bk entry is "k" + (param + 1)
  for (const AutoZiel& z : AUTO_ZIELE) {
    if (z.ziel == ARR_AUTO_GERAET && z.geraet == 1 && !(z.param < ARR_GERAET_PARAMS && gleich(z.name + 7, ARR_GERAET_PARAM_NAME[z.param]))) return false;
    if (z.ziel == ARR_AUTO_GERAET && z.geraet == 2) {   // "k" + decimal (param + 1): one digit up to k9, two digits from k10
      if (!(z.param < ARR_GERAET_LANE_PARAMS && z.name[7] == 'k')) return false;
      const int n = z.param + 1;
      if (n < 10 ? !(z.name[8] == '0' + n && z.name[9] == 0) : !(z.name[8] == '0' + n / 10 && z.name[9] == '0' + n % 10 && z.name[10] == 0)) return false;
    }
    if (z.ziel == ARR_AUTO_GERAET && z.geraet == 3) {   // "cc" + decimal CC number of row param (surge_cc.h), no leading zero
      if (!(z.param < SURGE_CC_N && z.name[7] == 'c' && z.name[8] == 'c')) return false;
      const int c = SURGE_CC[z.param];
      if (c < 100 ? !(z.name[9] == '0' + c / 10 && z.name[10] == '0' + c % 10 && z.name[11] == 0) : !(z.name[9] == '0' + c / 100 && z.name[10] == '0' + c / 10 % 10 && z.name[11] == '0' + c % 10 && z.name[12] == 0)) return false;
    }
    if (z.ziel == ARR_AUTO_GERAET && z.geraet == 0) return false;
  }
  return true;
}
static_assert(geraet_namen_gebunden(), "AUTO_ZIELE geraet.* entries must match ARR_GERAET_PARAM_NAME");

// ---- JSON readers (arr_playback_read.cpp) ----
const json& feld(const json& o, const char* name, const std::string& wo);
double zahl(const json& o, const char* name, const std::string& wo);
int64_t ganz(const json& o, const char* name, const std::string& wo);
std::string text(const json& o, const char* name, const std::string& wo);
// Groove machines K1 (contract C1): one entry of `mzellen` (a stream) into one block of locked-page memory. bk: the track is a Baukasten track (knob triples and kit
// parameters up to 63 allowed), else an RB-338 (kit parameters 0..6, no knob triples). Every violation is `zellen_ungueltig` and names track, cell, pass, list and index
// in the text; nothing is truncated. *ereignisse_gesamt adds the events of the stream (the caller refuses a playback over ARR_MZ_WIEDERGABE_MAX).
ArrMzStrom* lese_mstrom(const json& sj, const std::string& wz, bool bk, int64_t* ereignisse_gesamt);
void zelle_erweitern(const json& zj, const std::string& wz, ArrZelle& z, double beats, bool loop, int64_t frames, int64_t modus);
std::string normal(const std::string& p);
int64_t erstes_unendliches(const float* x, int64_t n);
constexpr int64_t ARR_ZELLE_FRAMES_MAX = 2880000;   // loop deck cell: 60 s at 48 kHz
void lese_kette(const json& o, const std::string& wo, ArrKette& k, bool* slot_belegt, ArrAudioCache& cache, ArrSnapshot& snap);
// 1.9 U8 T9 (spec E12): an entry with `glied` (a member index) instead of `stufe` is a macro target on a member of an instrument rack. It exists only on a rack track strip
// (`roh` != nullptr): there lese_rack only remembers the position of such an entry in `roh`, because the members of the track are parsed after it (lese_glied_ziele fills
// ArrRack::g from the remembered positions once they are). On every other strip (group, return, PM, a plain track) such an entry is refused. A rack track needs no chain
// for its rack (rack_ohne_kette does not apply): its targets are the members.
struct GliedRoh {
  int n = 0;
  size_t pos[ARR_MAKRO_ZIELE];
};
void lese_rack(const json& o, const std::string& wo, const ArrKette& k, ArrRack& r, bool* rack_belegt, GliedRoh* roh = nullptr, bool rack_spur = false);
void lese_glied_ziele(const json& o, const std::string& wo, const ArrSnapshot& snap, const ArrSpur& sp, const GliedRoh& roh, ArrRack& r);
void lese_auto_punkte(const json& l, const std::string& wl, const AutoZiel& az, const std::string& zname, bool relativ, ArrSnapshot& snap, ArrAutoLane& lane);
void lese_fader_auto(const json& r, const std::string& wr, bool gruppe, int i, ArrSnapshot& snap);

void lese_kette_auto(const json& o, const std::string& wo, int strip, ArrSnapshot& snap);
// Parameter count of an insert stage kind (shared by the track-automation and the modulator readers).
inline int ins_param_zahl(ArrInsArt a) {
  return a == ArrInsArt::komp ? INS_KOMP_PARAM : a == ArrInsArt::eq ? INS_EQ_PARAM : a == ArrInsArt::lim ? INS_LIM_PARAM : a == ArrInsArt::host ? INS_HOST_PARAM : a == ArrInsArt::utility ? INS_UTIL_PARAM : a == ArrInsArt::bk ? INS_BK_PARAM : a == ArrInsArt::gate ? INS_GATE_PARAM : a == ArrInsArt::mb ? INS_MB_PARAM : a == ArrInsArt::trans ? INS_TRANS_PARAM : a == ArrInsArt::bild ? INS_BILD_PARAM : INS_SAETT_PARAM;
}
void lese_harmonie(const json& j, bool v2, ArrSnapshot* snap);   // arr_playback_vorab.cpp: the `harmonie` lane (only /2..)
void lese_tempo_karte(const json& j, bool v2, bool live, ArrSnapshot* snap);   // arr_playback_vorab.cpp: the `tempo_karte` head key (/2.., not live)
// The list sizes of the file, counted before the snapshot vectors are reserved (arr_playback_vorab.cpp).
struct ArrZaehlung {
  size_t n_clips = 0, n_noten = 0, n_warps = 0, n_punkte = 0, n_lanes = 0, n_auto_p = 0, n_hk_p = 0, n_fx = 0;
};
ArrZaehlung zaehle_wiedergabe(const json& j, const json& spuren);   // throws zu_gross for every budget but the warp marker budget
void lese_mod(const json& j, ArrSnapshot& snap);
bool bk_name_ok(const std::string& n);
bool bk_knopf_ok(const std::string& k);
bool hex64(const std::string& s);
void lese_midi(const json& m, const std::string& wm, ArrMidiParam& p);
void lese_extern(const json& x, const std::string& wx, ArrExtern& e);   // the object `ext` of a track with geraet "ext"

}  // namespace wiedergabe_intern
}  // namespace cdj
