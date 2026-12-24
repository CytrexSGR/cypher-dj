// Groove machine limits (contract C1, INTERFACES "Machine tracks in the playback"; mirrored as MZ_* in djk/ui/project/model_types.ts).
// A header of constants only: arr_playback.h (stream type) and arr_types.h (launcher) both include it.
#pragma once

#include "cypherdj/pult_table.h"

namespace cdj {

// Groove machines (contract C1, INTERFACES "Machine tracks in the playback"; mirrored as MZ_* in djk/ui/project/model_types.ts)
constexpr int ARR_MZELLEN = PULT_MACHINE_CELLS;  // MIDI cells (patterns) per machine track
constexpr int ARR_MZ_SCHLEIFE_MAX = 64;          // passes in the repeating part of a stream
constexpr int ARR_MZ_LISTE_MAX = 2048;           // events per list (one variant of one pass)
constexpr int ARR_MZ_STROM_MAX = 16384;          // events per stream, all lists summed
constexpr int ARR_MZ_REGLER_JE = 16;             // knob triples per note-on event
constexpr int ARR_MZ_KIT_MAX = 64;               // kit pairs [parameter, value] per stream
constexpr int ARR_MZ_WIEDERGABE_MAX = 262144;    // events per playback
constexpr int ARR_MLAUNCH_SPUREN = 64;           // machine tracks per playback

}  // namespace cdj
