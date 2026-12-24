// Closing pins: today's values of the stream, track and pool constants of the core headers. The constants name pult.json; these
// pins keep the numbers bit-equal while the headers change their spelling. A failing pin means a count changed: update the pin
// only together with the stored formats and goldens that depend on it.
#include "cypherdj/arr_mz_limits.h"
#include "cypherdj/arr_rack_send.h"
#include "cypherdj/arr_types.h"
#include "cypherdj/arr_playback.h"
#include "cypherdj/arrangement.h"
#include "cypherdj/generator.h"
#include "cypherdj/graph_factory.h"
#include "cypherdj/core_types.h"
#include "cypherdj/capture.h"
#include "cypherdj/net.h"
#include "cypherdj/state.h"

static_assert(cdj::ERZ_STROEME == 16, "closing pin: ERZ_STROEME is 16 today");
static_assert(cdj::ERZ_MIDI_PORTS == 6, "closing pin: ERZ_MIDI_PORTS is 6 today");   // 5 and 6 are the cables to external instruments (pult.json device_ports)
static_assert(cdj::ERZ_SENDS == 2, "closing pin: ERZ_SENDS is 2 today");
static_assert(cdj::ARR_RACK_SENDS == 2, "closing pin: ARR_RACK_SENDS is 2 today");
static_assert(cdj::ARR_FX_STROM_SLOTS == 8, "closing pin: ARR_FX_STROM_SLOTS is 8 today");
static_assert(cdj::ARR_FX_POOL == 16, "closing pin: ARR_FX_POOL is 16 today");
static_assert(cdj::ARR_SPUREN == 128, "closing pin: ARR_SPUREN is 128 today");
static_assert(cdj::ARR_PDC_SCHLUESSEL == 194, "closing pin: ARR_PDC_SCHLUESSEL is 194 today");
static_assert(cdj::PAD_SPUR_STROM == 128, "closing pin: PAD_SPUR_STROM is 128 today");
static_assert(cdj::PAD_STROM_MAX == 16, "closing pin: PAD_STROM_MAX is 16 today");
static_assert(cdj::GW_PLAETZE == 32, "closing pin: GW_PLAETZE is 32 today");
static_assert(cdj::ARR_MZELLEN == 16, "closing pin: ARR_MZELLEN is 16 today");
static_assert(CDJ_Z_DECKS == 4, "closing pin: CDJ_Z_DECKS is 4 today");
static_assert(cdj::MITSCHNITT_SUMME_KANAELE == 3, "closing pin: MITSCHNITT_SUMME_KANAELE is 3 today");

int main() { return 0; }
