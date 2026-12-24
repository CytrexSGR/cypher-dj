// One-source net, pin 4 (spec 2026-12-20-one-source, "Proof", part "The net comes first"): the envelope-ring slot table, positive for the slots
// 3, 4, 5, 6 and 13, and the whole table pinned by name.
//
// Why it exists: the slot arithmetic in core_signalbox.cpp ("the 16 slots keep their place by today's name") is read by the page side by
// position. test_core_hulls.cpp has positives for the slots 0, 2, 8..12, 14 and 16 but asserts the slots 3, 4, 5, 6 and 13 only as silent, so a
// shift, a swap of containers C and D, a player tap read through the wrong index or a stream index that is off by one in those slots could pass.
// Slot 7 (the production strip) is positive in test_core_rueck_erz4.cpp; here it must only be silent in every drive.
//
// Twelve drives, each on a fresh core and a fresh ring. Within a drive the largest peak (spitze) of every slot in the window is measured:
// loud = above 0.01, silent = exactly 0.0f, anything in between is a failure ("ambiguous"). Per drive:
//   (a) every primary slot (the occupancy and routing comment at core_signalbox.cpp, "the 16 slots keep their place") is loud, independent of
//       the recording below,
//   (b) the measured mask of loud slots equals RECORDED_MASKS[drive] (bit c = slot c, bit 16 = the extension channel),
//   (c) no slot is ambiguous, (d) slot 7 is silent, (e) the stream drives carry the amplitude that was fed (+- 0.01).
//
// Recording: `test_kern_envelope_slots --record` prints one line per drive with the mask, the loud slot names and every peak, and exits
// without comparing. Recorded 2026-12-20 on base commit 6155f8eb8 (tip of train B, product code unchanged by this strand). The masks are
// frozen: never regenerate them to make a test green; a failing mask is a finding about the product.
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <algorithm>
#include <functional>
#include <string>
#include <vector>

#include "cypherdj/cypher_bk_ffi.h"
#include "cypherdj/hulls.h"
#include "core35.h"

bool g_waechter = false;

using namespace k35;

namespace {

constexpr int SLOTS = 17;      // 16 ring channels and the extension channel
constexpr int DRIVES = 12;
constexpr float LOUD = 0.01f;

struct SlotName {
  int slot;
  const char* name;
};
// The table by name (core_signalbox.cpp, the slot comment and the loop below it).
const SlotName SLOT_NAMES[SLOTS] = {
    {0, "container A strip tap (deck/1)"},
    {1, "container B strip tap (deck/2)"},
    {2, "player 3 raw buffer"},
    {3, "player 4 raw buffer"},
    {4, "stream 1"},
    {5, "stream 2"},
    {6, "stream 3"},
    {7, "production strip"},
    {8, "stream 5"},
    {9, "stream 6"},
    {10, "stream 7"},
    {11, "stream 9"},
    {12, "container C strip tap (pad/1)"},
    {13, "container D strip tap (pad/2)"},
    {14, "master"},
    {15, "cue"},
    {16, "extension: stream 10"},
};

// Recorded masks, one per drive (bit c = slot c loud, bit 16 = extension), pasted from `--record` (drives in the order of DRIVE_TABLE).
const uint32_t RECORDED_MASKS[DRIVES] = {
    0x00000001, 0x00000002, 0x00001004, 0x00002008, 0x00000010, 0x00000020,
    0x00000040, 0x00000700, 0x00000800, 0x00010000, 0x00004001, 0x00008001,
};

// Baukasten graph (as test_core_hulls.cpp): one saw voice gated by a note.
const char* G = R"({"format":"baukasten/2","name":"t","stimmen":1,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"v","art":"mul"},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"s.aus","nach":"v.a"},{"von":"n.gate","nach":"v.b"},{"von":"v.aus","nach":"o.x"}]})";

const char* MATERIAL = "c1c0000000000e01";

constexpr uint32_t bit(int slot) { return 1u << slot; }

struct Drive {
  const char* name;
  uint32_t primary;                 // primary slots by the comment, as a mask
  // expected stream amplitudes: slot -> value (checked +- 0.01), unused entries have slot -1
  int amp_slot[3];
  float amp_value[3];
};

const Drive DRIVE_TABLE[DRIVES] = {
    {"player 1 (deck 1)", bit(0), {-1, -1, -1}, {0, 0, 0}},
    {"player 2 (deck 2)", bit(1), {-1, -1, -1}, {0, 0, 0}},
    {"player 3 (deck 3)", bit(2) | bit(12), {-1, -1, -1}, {0, 0, 0}},
    {"player 4 (deck 4)", bit(3) | bit(13), {-1, -1, -1}, {0, 0, 0}},
    {"stream 1", bit(4), {4, -1, -1}, {0.5f, 0, 0}},
    {"stream 2", bit(5), {5, -1, -1}, {0.1f, 0, 0}},
    {"stream 3", bit(6), {6, -1, -1}, {0.25f, 0, 0}},
    {"streams 5, 6, 7", bit(8) | bit(9) | bit(10), {8, 9, 10}, {0.5f, 0.1f, 0.25f}},
    {"stream 9 (Baukasten)", bit(11), {-1, -1, -1}, {0, 0, 0}},
    {"stream 10 (Baukasten, extension)", bit(16), {-1, -1, -1}, {0, 0, 0}},
    {"master (deck 1, fader open)", bit(0) | bit(14), {-1, -1, -1}, {0, 0, 0}},
    {"cue (deck 1, pfl)", bit(0) | bit(15), {-1, -1, -1}, {0, 0, 0}},
};

cdj_huellen_kopf* new_ring() {
  auto* h = (cdj_huellen_kopf*)std::aligned_alloc(64, CDJ_HUELLEN_BYTES);
  cdj_huellen_init(h);
  return h;
}

struct Measure {
  float peak[SLOTS];
};

Measure measure(cdj_huellen_kopf* h, uint64_t r0, uint64_t r1) {
  Measure m{};
  for (uint64_t r = r0; r < r1; ++r) {
    for (unsigned c = 0; c < CDJ_HUELLEN_KANAELE; ++c) m.peak[c] = std::max(m.peak[c], cdj_huellen_ort(h, r, c)->spitze);
    m.peak[16] = std::max(m.peak[16], cdj_huellen_zusatz_ort(h, r, 0)->spitze);
  }
  return m;
}

// Starts a Baukasten graph on a stream number with one long note (as test_core_hulls.cpp, cases 11 and 12).
void feed_graph(Lauf& t, int stream) {
  char f[256] = {};
  CypherBk* g = cypher_bk_neu(G, 48000.0, f, sizeof f);
  PRUEF(g != nullptr);
  auto s = t.neu(cdj::Befehl::ERZ_STROM, "erzeuger");
  s.nr = stream;
  s.form = -1;
  s.politik = 1;
  s.zeiger = g;
  t.sende(s);
  auto* fe = new cdj::ErzFenster{};
  fe->strom = stream;
  fe->sendung = 1;
  fe->ab_beat = 0.0;
  fe->bis_beat = 8.0;
  cdj::ErzEv e{1.0, 57, 1, 1.0f};
  e.dauer = 4.0;
  fe->ev[fe->n++] = e;
  auto c = t.neu(cdj::Befehl::ERZ_FENSTER, "erzeuger");
  c.zeiger = fe;
  t.sende(c);
}

// One drive on a fresh core and a fresh ring. The window runs from the first cycle after the setup to a point more than one second after the
// sound of the drive begins (the decks start at beat 2.0, about 0.94 s after the first cycle).
Measure run_drive(int drive, const std::string& dir) {
  Lauf x(dir, "config/controller/softcontroller.json");
  cdj_huellen_kopf* h = new_ring();
  x.kern->verbinde_huellen(h);
  int deck = 0;  // the deck to load and start, 0 = none
  switch (drive) {
    case 0: deck = 1; break;
    case 1: deck = 2; break;
    case 2: deck = 3; break;
    case 3: deck = 4; break;
    case 10: case 11: deck = 1; break;
    default: break;
  }
  switch (drive) {
    case 4: x.erz_quelle[0] = [](int64_t) { return 0.5f; }; break;
    case 5: x.erz_quelle[1] = [](int64_t) { return 0.1f; }; break;
    case 6: x.erz_quelle[2] = [](int64_t) { return 0.25f; }; break;
    case 7:
      x.erz_quelle[4] = [](int64_t) { return 0.5f; };
      x.erz_quelle[5] = [](int64_t) { return 0.1f; };
      x.erz_quelle[6] = [](int64_t) { return 0.25f; };
      break;
    case 8: feed_graph(x, 9); break;
    case 9: feed_graph(x, 10); break;
    default: break;
  }
  if (deck) x.laden(deck, MATERIAL);
  x.zyklen(10 * N);
  if (drive == 10) PRUEF(x.kern->regler_setzen("deck/1/fader", 0.0));
  if (drive == 11) PRUEF(x.kern->regler_setzen("deck/1/pfl", 1.0));
  const uint64_t r0 = cdj_lade(&h->w);
  if (deck) x.start(deck, 2.0);
  const int64_t until = (drive == 8 || drive == 9) ? x.kern->sample() + 400 * N : x.kern->sample() + 100000;
  x.zyklen(until);
  const uint64_t r1 = cdj_lade(&h->w);
  PRUEF(r1 - r0 < CDJ_HUELLEN_CAP);
  const Measure m = measure(h, r0, r1);
  x.kern->verbinde_huellen(nullptr);
  std::free(h);
  return m;
}

uint32_t loud_mask(const Measure& m) {
  uint32_t k = 0;
  for (int c = 0; c < SLOTS; ++c)
    if (m.peak[c] > LOUD) k |= bit(c);
  return k;
}

std::string loud_names(uint32_t k) {
  std::string s;
  for (int c = 0; c < SLOTS; ++c)
    if (k & bit(c)) s += (s.empty() ? "" : ", ") + std::string(SLOT_NAMES[c].name);
  return s;
}

}  // namespace

int main(int argc, char** argv) {
  const bool record = argc > 1 && std::strcmp(argv[1], "--record") == 0;
  // the table by name: position equals the slot number, names are unique and not empty
  for (int c = 0; c < SLOTS; ++c) {
    PRUEF(SLOT_NAMES[c].slot == c);
    PRUEF(SLOT_NAMES[c].name[0] != 0);
    for (int d = c + 1; d < SLOTS; ++d) PRUEF(std::strcmp(SLOT_NAMES[c].name, SLOT_NAMES[d].name) != 0);
  }
  Arbeitsbestand ab("test_kern_envelope_slots");
  traeger(ab.pfad, MATERIAL, "--freq 1000 --ohne-klick --traeger 0.25");

  for (int d = 0; d < DRIVES; ++d) {
    const Drive& dr = DRIVE_TABLE[d];
    const Measure m = run_drive(d, ab.pfad);
    const uint32_t mask = loud_mask(m);
    if (record) {
      std::printf("drive %d %s: mask 0x%08x loud {%s}\n  peaks:", d + 1, dr.name, mask, loud_names(mask).c_str());
      for (int c = 0; c < SLOTS; ++c) std::printf(" %d=%.6f", c, m.peak[c]);
      std::printf("\n");
      if ((mask & dr.primary) != dr.primary)
        std::printf("  NOTE: a primary slot is not loud (primary mask 0x%08x)\n", dr.primary);
      if (mask != dr.primary) std::printf("  NOTE: measured mask differs from the primary set (primary 0x%08x)\n", dr.primary);
      continue;
    }
    // (a) every primary slot is loud, independent of the recording
    for (int c = 0; c < SLOTS; ++c) {
      if (!(dr.primary & bit(c))) continue;
      if (!(m.peak[c] > LOUD))
        std::fprintf(stderr, "drive %d (%s): slot %d (%s) is not loud: peak %.6f\n", d + 1, dr.name, c, SLOT_NAMES[c].name, m.peak[c]);
      PRUEF(m.peak[c] > LOUD);
    }
    // (b) the measured mask equals the recorded one, and names the slots that differ
    if (mask != RECORDED_MASKS[d]) {
      std::fprintf(stderr, "drive %d (%s): measured mask 0x%08x {%s}, recorded 0x%08x {%s}\n", d + 1, dr.name, mask, loud_names(mask).c_str(),
                   RECORDED_MASKS[d], loud_names(RECORDED_MASKS[d]).c_str());
      for (int c = 0; c < SLOTS; ++c)
        if (((mask ^ RECORDED_MASKS[d]) & bit(c)) != 0)
          std::fprintf(stderr, "  slot %d (%s) differs: peak %.6f\n", c, SLOT_NAMES[c].name, m.peak[c]);
    }
    PRUEF(mask == RECORDED_MASKS[d]);
    // (c) no slot is ambiguous: silent exactly or loud
    for (int c = 0; c < SLOTS; ++c) {
      const bool clear = m.peak[c] == 0.0f || m.peak[c] > LOUD;
      if (!clear) std::fprintf(stderr, "drive %d (%s): slot %d (%s) is ambiguous: peak %.6f\n", d + 1, dr.name, c, SLOT_NAMES[c].name, m.peak[c]);
      PRUEF(clear);
    }
    // (d) slot 7 is silent in every drive (its positive is test_core_rueck_erz4.cpp)
    PRUEF(m.peak[7] == 0.0f);
    // (e) stream amplitudes
    for (int i = 0; i < 3; ++i) {
      if (dr.amp_slot[i] < 0) continue;
      PRUEF_NAH(m.peak[dr.amp_slot[i]], dr.amp_value[i], 0.01);
    }
  }
  if (record) return 0;
  PRUEF_ENDE();
}
