// One-source net, pin 1 (spec 2026-12-20-one-source, "Proof", part "The net comes first"): a frozen restart-state image of version 7, read
// field by field, and restored by the current core.
//
// Why it exists: test_state.cpp covers version 7 only as a self round trip (create, write, reopen) and the old versions 1..6 as literal
// images. The phases after this one change the console count behind CDJ_Z_DECKS and CDJ_Z_REGLER and the code that stores and restores the
// control rows. A change of the state layout, a takeover chain that stops reading version 7, a restore that puts a row on the wrong strip, a
// deck restored by the wrong player index, or a writer that stores another row set all pass a round trip (both sides move together). Here the
// bytes are frozen in tests/data/zustand_v7_image.txt, written once by the unchanged core's own writer (Kern::abbild through ZustandDatei),
// and every later core has to read them.
//
// The image is not a copy of the live studio's file (it holds the owner's material ids and holders, and its content could not be written
// down field by field). The scene is built from named rows and four generated materials, see scene_rows() and build_image().
//
// Checks (compare mode, in this order):
//   1 fixture integrity: the size, sizeof(cdj_z_datei), and the FNV-1a 64 over the rebuilt bytes
//   2 literal offsets on the raw bytes (not through the header): head, both subjects, first and last row, every deck's material id, the subscriber
//   3 through the current header: the file is opened with ZustandDatei and every field of the newer subject equals the expected tables
//   4 restore: a new core takes the newer subject over (wiederherstellen, decks_nachladen), every row is where it was, strips and decks too
//   5 writer: abbild of the restored core gives the same rows and the same material per deck
//   6 control: one flipped byte of the first row's value makes check 3 fail and name that row
//
// Recording: `test_zustand_v7_image --record <fixture path> <base commit>` builds the scene on the unchanged core, writes the fixture and prints
// the expectation block between the RECORDED markers below. Recorded 2026-12-20 on base commit 6155f8eb8 (tip of train B, product code
// unchanged by this strand). The pins and the fixture are frozen: never regenerate them to make a test green; a failing read is a finding about
// the product.
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <ctime>
#include <fstream>
#include <iterator>
#include <memory>
#include <string>
#include <utility>
#include <vector>

#include "cypherdj/signalbox/controls.h"
#include "cypherdj/state_file.h"
#include "core35.h"

bool g_waechter = false;

using namespace k35;

namespace {

// Literal layout of version 7 (derived from state.h and the size assert there, written out here on purpose).
constexpr size_t FILE_SIZE = 5267296;
constexpr size_t SUBJECT_0 = 64;
constexpr size_t SUBJECT_1 = 2633136;
constexpr size_t ABOS_0 = 5266208;
constexpr size_t OFF_STAND = 8, OFF_N_REGLER = 60, OFF_N_DECKS = 68, OFF_TRIM_STAND = 72;
constexpr size_t OFF_ROWS = 71888, ROW_SIZE = 96;
constexpr size_t OFF_DECKS = 2632400, DECK_SIZE = 168;

struct ExpHead {
  uint64_t stand;
  int64_t anker_sample;
  uint32_t quantum;
  int32_t generation, n_segmente, n_grund, n_befehle, ki_gestoppt, n_regler, n_hoerscheine, n_decks, trim_stand;
};
struct ExpOlder {
  uint64_t stand;
  int32_t n_regler, generation;
};
struct ExpSeg {
  int64_t s0;
  double b0, bpm0, k, dauer_s;
};
struct ExpCmd {  // start_beat, ende_beat, ziel_bpm only for art 3
  int64_t id;
  int32_t art, stand;
  int64_t ist_sample;
  double ist_beat, start_beat, ende_beat, ziel_bpm;
};
struct ExpRow {
  const char* pfad;
  const char* halter;
  float wert;
};
struct ExpDeck {
  const char* material_id;
  int32_t fassung, mit_stems;
  double basis_bpm;
  int32_t status;
  double anker_master_beat, anker_quell_beat;
};

// RECORDED BEGIN
const ExpHead kExpectedHead = {2, 720128ll, 256, 0, 3, 1, 1, 0, 110, 0, 4, 1};
const ExpOlder kExpectedOlder = {1, 110, 0};
const ExpSeg kExpectedSegments[] = {{0ll, 0x0p+0, 0x1p+7, 0x0p+0, 0x1.ep+4}, {1440000ll, 0x1p+6, 0x1p+7, 0x1.1555555555555p-2, 0x1.d89d89d89d89ep+3}, {2148923ll, 0x1.7fffff1365f2cp+6, 0x1.08p+7, 0x0p+0, INFINITY}};
const ExpSeg kExpectedBase[] = {{0ll, 0x0p+0, 0x1p+7, 0x0p+0, INFINITY}};
const ExpCmd kExpectedCommands[] = {
    {107ll, 3, 1, 1440000ll, 0x1p+6, 0x1p+6, 0x1.8p+6, 0x1.08p+7},
};
const ExpRow kExpectedRows[] = {
    {"deck/1/fader", "frei", -0x1.8p+0f},
    {"deck/1/trim", "frei", 0x1p+0f},
    {"deck/1/eq/tief", "frei", -0x1p+0f},
    {"deck/1/send/1", "frei", -0x1.6p+3f},
    {"deck/1/send/2", "frei", -0x1.8p+3f},
    {"deck/1/send/3", "frei", -0x1.ap+3f},
    {"deck/1/send/4", "frei", -0x1.cp+3f},
    {"deck/1/ziel", "frei", 0x1p+0f},
    {"deck/1/xseite", "frei", 0x0p+0f},
    {"deck/1/komp/an", "frei", 0x1p+0f},
    {"deck/1/komp/sc", "frei", 0x1p+1f},
    {"deck/2/fader", "frei", -0x1.4p+1f},
    {"deck/2/trim", "frei", -0x1p+1f},
    {"deck/2/eq/tief", "frei", -0x1p+1f},
    {"deck/2/send/1", "frei", -0x1.5p+4f},
    {"deck/2/send/2", "frei", -0x1.6p+4f},
    {"deck/2/send/3", "frei", -0x1.7p+4f},
    {"deck/2/send/4", "frei", -0x1.8p+4f},
    {"deck/2/ziel", "frei", 0x1p+1f},
    {"deck/2/xseite", "frei", 0x1p+1f},
    {"deck/2/pfl", "frei", 0x1p+0f},
    {"deck/2/komp/an", "frei", 0x1p+0f},
    {"deck/2/komp/sc", "frei", 0x1.8p+1f},
    {"pad/1/fader", "frei", -0x1.cp+1f},
    {"pad/1/trim", "frei", 0x1.8p+1f},
    {"pad/1/eq/tief", "frei", -0x1.8p+1f},
    {"pad/1/send/1", "frei", -0x1.fp+4f},
    {"pad/1/send/2", "frei", -0x1p+5f},
    {"pad/1/send/3", "frei", -0x1.08p+5f},
    {"pad/1/send/4", "frei", -0x1.1p+5f},
    {"pad/1/ziel", "frei", 0x1.8p+1f},
    {"pad/1/xseite", "frei", 0x0p+0f},
    {"pad/1/pfl", "frei", 0x1p+0f},
    {"pad/1/komp/an", "frei", 0x1p+0f},
    {"pad/1/komp/sc", "frei", 0x1p+2f},
    {"pad/2/fader", "frei", -0x1.2p+2f},
    {"pad/2/trim", "frei", -0x1p+2f},
    {"pad/2/eq/tief", "frei", -0x1p+2f},
    {"pad/2/send/1", "frei", -0x1.48p+5f},
    {"pad/2/send/2", "frei", -0x1.5p+5f},
    {"pad/2/send/3", "frei", -0x1.58p+5f},
    {"pad/2/send/4", "frei", -0x1.6p+5f},
    {"pad/2/ziel", "frei", 0x1p+2f},
    {"pad/2/xseite", "frei", 0x1p+1f},
    {"pad/2/komp/an", "frei", 0x1p+0f},
    {"pad/2/komp/sc", "frei", 0x1p+0f},
    {"bus/1/fader", "frei", -0x1p-1f},
    {"bus/1/trim", "frei", 0x1p-1f},
    {"bus/1/eq/hoch", "frei", -0x1.4p+2f},
    {"bus/1/send/2", "frei", -0x1.5p+4f},
    {"bus/1/xseite", "frei", 0x0p+0f},
    {"bus/2/fader", "frei", -0x1p+0f},
    {"bus/2/trim", "frei", 0x1p+0f},
    {"bus/2/eq/hoch", "frei", -0x1.8p+2f},
    {"bus/2/send/2", "frei", -0x1.6p+4f},
    {"bus/2/xseite", "frei", 0x1p+1f},
    {"bus/3/fader", "frei", -0x1.8p+0f},
    {"bus/3/trim", "frei", 0x1.8p+0f},
    {"bus/3/eq/hoch", "frei", -0x1.cp+2f},
    {"bus/3/send/2", "frei", -0x1.7p+4f},
    {"bus/3/xseite", "frei", 0x0p+0f},
    {"bus/3/pfl", "frei", 0x1p+0f},
    {"bus/4/fader", "frei", -0x1p+1f},
    {"bus/4/trim", "frei", 0x1p+1f},
    {"bus/4/eq/hoch", "frei", -0x1p+3f},
    {"bus/4/send/2", "frei", -0x1.8p+4f},
    {"bus/4/xseite", "frei", 0x1p+1f},
    {"deck/1/stem/drums", "frei", -0x1p+1f},
    {"deck/2/stem/bass", "frei", -0x1.8p+1f},
    {"deck/3/stem/vocals", "frei", -0x1p+2f},
    {"deck/4/stem/other", "frei", -0x1.4p+2f},
    {"xfader", "frei", 0x1.333334p-2f},
    {"master/pegel", "frei", -0x1.8p+0f},
    {"master/kleber", "frei", 0x1p-2f},
    {"cue/mix", "frei", 0x1p-2f},
    {"cue/pegel", "frei", -0x1.2p+3f},
    {"fx/1/notenwert", "frei", 0x1p-1f},
    {"fx/2/rueckkopplung", "frei", 0x1.666666p-1f},
    {"fx/1/rueckweg", "frei", -0x1.8p+1f},
    {"fx/2/rueckweg", "frei", -0x1p+2f},
    {"fx/3/rueckweg", "frei", -0x1.4p+2f},
    {"fx/4/rueckweg", "frei", -0x1.8p+2f},
    {"duck/tiefe", "frei", -0x1.8p+2f},
    {"keylock", "frei", 0x0p+0f},
    {"color/art", "frei", 0x1p+1f},
    {"color/param", "frei", 0x1.99999ap-1f},
    {"spur/1/fader", "frei", -0x1.8p+1f},
    {"spur/2/pan", "frei", -0x1p-1f},
    {"grp/1/fader", "frei", -0x1.4p+1f},
    {"pm/fader", "frei", -0x1p+0f},
    {"deck/1/bk/1", "frei", 0x1p-2f},
    {"pad/2/bk/8", "frei", 0x1.8p-1f},
    {"ret/1/fader", "frei", -0x1p+1f},
    {"deck/1/gate/an", "frei", 0x1p+0f},
    {"deck/2/gate/an", "frei", 0x1p+0f},
    {"pad/1/gate/an", "frei", 0x1p+0f},
    {"pad/2/gate/an", "frei", 0x1p+0f},
    {"deck/1/util/balance", "frei", 0x1p-3f},
    {"deck/2/util/balance", "frei", 0x1p-2f},
    {"pad/1/util/balance", "frei", 0x1.8p-2f},
    {"pad/2/util/balance", "frei", 0x1p-1f},
    {"bus/1/mb/an", "frei", 0x1p+0f},
    {"bus/2/mb/an", "frei", 0x1p+0f},
    {"bus/3/mb/an", "frei", 0x1p+0f},
    {"bus/4/mb/an", "frei", 0x1p+0f},
    {"bus/1/lim/decke", "frei", -0x1p+0f},
    {"bus/2/lim/decke", "frei", -0x1p+1f},
    {"bus/3/lim/decke", "frei", -0x1.8p+1f},
    {"bus/4/lim/decke", "frei", -0x1p+2f},
    {"spektrum/kanal", "frei", 0x1.8p+1f},
};
const ExpDeck kExpectedDecks[4] = {
    {"e7e7000000000001", 1, 0, 0x1p+7, 2, 0x1p+2, 0x0p+0},
    {"e7e7000000000002", 1, 0, 0x1p+7, 1, NAN, 0x0p+0},
    {"e7e7000000000003", 1, 0, 0x1p+7, 2, 0x1p+2, 0x0p+0},
    {"e7e7000000000004", 1, 0, 0x1p+7, 1, NAN, 0x0p+0},
};
// RECORDED END

const char* const kIds[4] = {"e7e7000000000001", "e7e7000000000002", "e7e7000000000003", "e7e7000000000004"};
const char* const kFreq[4] = {"1000", "1100", "1200", "1300"};
const char* const kPlaces[4] = {"deck/1", "deck/2", "pad/1", "pad/2"};
const char* const kStrips[8] = {"deck/1", "deck/2", "pad/1", "pad/2", "bus/1", "bus/2", "bus/3", "bus/4"};

std::string fixture_path() { return std::string(CYPHERDJ_DJK) + "/core/tests/data/zustand_v7_image.txt"; }

uint64_t fnv64(const std::vector<unsigned char>& b) {
  uint64_t h = 0xcbf29ce484222325ull;
  for (unsigned char c : b) {
    h ^= c;
    h *= 0x100000001b3ull;
  }
  return h;
}

template <class T>
T rd(const std::vector<unsigned char>& b, size_t off) {
  T v;
  std::memcpy(&v, b.data() + off, sizeof v);
  return v;
}

std::string cstr(const char* p, size_t n) { return std::string(p, strnlen(p, n)); }

bool same_f(float a, float b) {
  uint32_t x, y;
  std::memcpy(&x, &a, 4);
  std::memcpy(&y, &b, 4);
  return x == y;
}
bool same_d(double a, double b) {
  if (std::isnan(a) || std::isnan(b)) return std::isnan(a) && std::isnan(b);
  uint64_t x, y;
  std::memcpy(&x, &a, 8);
  std::memcpy(&y, &b, 8);
  return x == y;
}

// ---- scene ------------------------------------------------------------------------------------------------------------------------------

// A deck load closes the fader of its place, opens no PFL and resets the stem rows (core_deck.cpp, "streifen_frei"), so these rows are set after the loads.
bool set_after_load(const std::string& p) {
  const bool place = p.compare(0, 5, "deck/") == 0 || p.compare(0, 4, "pad/") == 0;
  const auto ends = [&](const char* tail) { return p.size() >= std::strlen(tail) && p.compare(p.size() - std::strlen(tail), std::strlen(tail), tail) == 0; };
  return place && (ends("/fader") || ends("/pfl") || p.find("/stem/") != std::string::npos);
}

std::vector<std::pair<std::string, float>> scene_rows() {
  std::vector<std::pair<std::string, float>> r;
  auto put = [&](const std::string& p, float v) { r.emplace_back(p, v); };
  const float fader[4] = {-1.5f, -2.5f, -3.5f, -4.5f}, trim[4] = {1.0f, -2.0f, 3.0f, -4.0f}, tief[4] = {-1.0f, -2.0f, -3.0f, -4.0f};
  const float ziel[4] = {1, 2, 3, 4}, xseite[4] = {0, 2, 0, 2}, sc[4] = {2, 3, 4, 1}, balance[4] = {0.125f, 0.25f, 0.375f, 0.5f};
  for (int i = 0; i < 4; ++i) {
    const std::string p = kPlaces[i];
    put(p + "/fader", fader[i]);
    put(p + "/trim", trim[i]);
    put(p + "/eq/tief", tief[i]);
    for (int s = 1; s <= 4; ++s) put(p + "/send/" + std::to_string(s), -static_cast<float>(10 * (i + 1) + s));
    put(p + "/ziel", ziel[i]);
    put(p + "/xseite", xseite[i]);
  }
  put("deck/2/pfl", 1);
  put("pad/1/pfl", 1);
  for (int i = 0; i < 4; ++i) {
    const std::string p = kPlaces[i];
    put(p + "/komp/an", 1);
    put(p + "/komp/sc", sc[i]);
    put(p + "/gate/an", 1);
    put(p + "/util/balance", balance[i]);
  }
  const float bfader[4] = {-0.5f, -1.0f, -1.5f, -2.0f}, btrim[4] = {0.5f, 1.0f, 1.5f, 2.0f}, hoch[4] = {-5, -6, -7, -8},
              bsend[4] = {-21, -22, -23, -24}, decke[4] = {-1, -2, -3, -4};
  for (int i = 0; i < 4; ++i) {
    const std::string b = "bus/" + std::to_string(i + 1);
    put(b + "/fader", bfader[i]);
    put(b + "/trim", btrim[i]);
    put(b + "/eq/hoch", hoch[i]);
    put(b + "/send/2", bsend[i]);
    put(b + "/xseite", xseite[i]);
  }
  put("bus/3/pfl", 1);
  for (int i = 0; i < 4; ++i) {
    const std::string b = "bus/" + std::to_string(i + 1);
    put(b + "/mb/an", 1);
    put(b + "/lim/decke", decke[i]);
  }
  put("master/pegel", -1.5f);
  put("master/kleber", 0.25f);
  put("cue/mix", 0.25f);
  put("cue/pegel", -9);
  put("xfader", 0.3f);
  put("fx/1/notenwert", 0.5f);
  put("fx/2/rueckkopplung", 0.7f);
  for (int i = 1; i <= 4; ++i) put("fx/" + std::to_string(i) + "/rueckweg", -static_cast<float>(i + 2));
  put("duck/tiefe", -6);
  put("keylock", 0);
  put("color/art", 2);
  put("color/param", 0.8f);
  put("spektrum/kanal", 3);
  put("deck/1/stem/drums", -2);
  put("deck/2/stem/bass", -3);
  put("deck/3/stem/vocals", -4);
  put("deck/4/stem/other", -5);
  put("spur/1/fader", -3);
  put("spur/2/pan", -0.5f);
  put("grp/1/fader", -2.5f);
  put("ret/1/fader", -2);
  put("pm/fader", -1);
  put("deck/1/bk/1", 0.25f);
  put("pad/2/bk/8", 0.75f);
  return r;
}

void make_materials(const std::string& dir) {
  for (int i = 0; i < 4; ++i) traeger(dir, kIds[i], (std::string("--freq ") + kFreq[i] + " --ohne-klick --traeger 0.25").c_str());
}

// Builds the image with the unchanged core's own writer: abbild through a ZustandDatei and two FachSchreiber.
std::vector<unsigned char> build_image(const std::string& dir) {
  make_materials(dir);
  Lauf x(dir, "config/controller/softcontroller.json");
  auto set_rows = [&](bool late) {
    for (const auto& row : scene_rows()) {
      if (set_after_load(row.first) != late) continue;
      if (!x.kern->regler_setzen(row.first.c_str(), row.second)) {
        std::fprintf(stderr, "scene row refused: %s = %g\n", row.first.c_str(), (double)row.second);
        PRUEF(false);
      }
    }
  };
  set_rows(false);   // before the first cycle
  for (int d = 1; d <= 4; ++d) x.laden(d, kIds[d - 1]);
  x.start(1, 4.0);
  x.start(3, 4.0);
  x.zyklen(8 * N);   // the loads are done after a few cycles
  set_rows(true);
  cdj::Befehl ramp = x.neu(cdj::Befehl::TEMPO_RAMPE, "pruefstand");
  ramp.an = 1;
  ramp.ab_beat = 64.0;
  ramp.ziel_bpm = 132.0;
  ramp.dauer_beats = 32.0;
  x.sende(ramp);

  const std::string path = dir + "/zustand";
  {
    cdj::ZustandDatei z;
    PRUEF(z.oeffne(path));
    cdj::FachSchreiber<cdj_z_echtzeit> w;
    w.verbinde(z.daten()->echtzeit, 0);
    auto write_subject = [&]() {
      cdj_z_echtzeit* f = w.beginne();
      f->anker_sample = x.kern->sample();
      f->quantum = 256;
      x.kern->abbild(*f);
      w.beende();
    };
    x.zyklen(30 * SPB);
    write_subject();  // stand 1, subject 1
    x.zyklen(32 * SPB);
    write_subject();  // stand 2, subject 0
    cdj::FachSchreiber<cdj_z_abos> wa;
    wa.verbinde(z.daten()->abos, 1);  // the next stand is 2: subscriber subject 0
    cdj_z_abos* a = wa.beginne();
    a->n = 1;
    std::snprintf(a->a[0].name, sizeof a->a[0].name, "leitstand");
    a->a[0].port = 47110;
    wa.beende();
  }
  std::ifstream in(path, std::ios::binary);
  std::vector<unsigned char> bytes((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
  return bytes;
}

// ---- fixture ----------------------------------------------------------------------------------------------------------------------------

void write_fixture(const std::string& file, const std::vector<unsigned char>& b, const char* base) {
  std::FILE* f = std::fopen(file.c_str(), "w");
  PRUEF(f != nullptr);
  if (!f) return;
  char date[16];
  const std::time_t now = std::time(nullptr);
  std::strftime(date, sizeof date, "%Y-%m-%d", std::localtime(&now));
  std::fprintf(f, "# Frozen restart-state image, version 7 (cdj_z_datei, %zu bytes), written by Kern::abbild of the unchanged core.\n", b.size());
  std::fprintf(f, "# Base %s (the fork point of the train), recorded %s with: test_zustand_v7_image --record <this file>\n", base, date);
  std::fprintf(f, "# Never regenerate it to make a test green; a failing read is a finding (spec 2026-12-20-one-source, \"The net comes first\").\n");
  std::fprintf(f, "size %zu\n", b.size());
  std::fprintf(f, "fnv64 %016llx\n", (unsigned long long)fnv64(b));
  size_t i = 0, lines = 0;
  while (i < b.size()) {
    if (b[i] == 0) { ++i; continue; }
    size_t end = i;  // last non-zero byte of the run
    for (size_t j = i + 1; j < b.size() && j - end - 1 < 8; ++j)
      if (b[j] != 0) end = j;
    for (size_t p = i; p <= end; p += 32) {
      const size_t q = std::min(p + 32, end + 1);
      std::fprintf(f, "%zu ", p);
      for (size_t k = p; k < q; ++k) std::fprintf(f, "%02x", b[k]);
      std::fprintf(f, "\n");
      ++lines;
    }
    i = end + 1;
  }
  std::fclose(f);
  std::fprintf(stderr, "fixture: %zu data lines\n", lines);
}

// Rebuilds the bytes from the fixture. Returns false (and says why) when the file is missing or malformed.
bool read_fixture(const std::string& file, std::vector<unsigned char>& bytes, uint64_t& want_fnv, size_t& want_size) {
  std::ifstream in(file);
  if (!in) {
    std::fprintf(stderr, "fixture missing: %s\n", file.c_str());
    return false;
  }
  std::string line;
  want_size = 0;
  want_fnv = 0;
  bool have_size = false;
  while (std::getline(in, line)) {
    if (line.empty() || line[0] == '#') continue;
    if (line.compare(0, 5, "size ") == 0) {
      want_size = std::stoull(line.substr(5));
      bytes.assign(want_size, 0);
      have_size = true;
    } else if (line.compare(0, 6, "fnv64 ") == 0) {
      want_fnv = std::stoull(line.substr(6), nullptr, 16);
    } else {
      if (!have_size) return false;
      const size_t sp = line.find(' ');
      if (sp == std::string::npos) return false;
      const size_t off = std::stoull(line.substr(0, sp));
      const std::string hex = line.substr(sp + 1);
      if (hex.size() % 2 != 0 || off + hex.size() / 2 > bytes.size()) return false;
      for (size_t k = 0; k < hex.size() / 2; ++k) bytes[off + k] = static_cast<unsigned char>(std::stoul(hex.substr(2 * k, 2), nullptr, 16));
    }
  }
  return have_size;
}

// ---- compare ----------------------------------------------------------------------------------------------------------------------------

struct Verdict {
  bool ok = true;
  std::string what;
  void fail(const std::string& s) {
    if (ok) {
      ok = false;
      what = s;
    }
  }
};

void compare_segments(const cdj_z_segment* z, int32_t n, const ExpSeg* e, size_t ne, const char* name, Verdict& v) {
  if (static_cast<size_t>(n) != ne) { v.fail(std::string(name) + ": count " + std::to_string(n) + " != " + std::to_string(ne)); return; }
  for (size_t i = 0; i < ne; ++i) {
    if (z[i].s0 != e[i].s0 || !same_d(z[i].b0, e[i].b0) || !same_d(z[i].bpm0, e[i].bpm0) || !same_d(z[i].k, e[i].k) ||
        !same_d(z[i].dauer_s, e[i].dauer_s))
      v.fail(std::string(name) + " segment " + std::to_string(i) + " differs");
  }
}

bool is_row(const cdj_z_regler& z, const ExpRow& e) {
  return cstr(z.pfad, sizeof z.pfad) == e.pfad && cstr(z.halter, sizeof z.halter) == e.halter && same_f(z.wert, e.wert);
}

Verdict compare_subject(const cdj_z_echtzeit& f) {
  Verdict v;
  const ExpHead& h = kExpectedHead;
  if (f.stand != h.stand) v.fail("head: stand");
  if (f.anker_sample != h.anker_sample) v.fail("head: anker_sample");
  if (f.quantum != h.quantum) v.fail("head: quantum");
  if (f.generation != h.generation) v.fail("head: generation");
  if (f.n_segmente != h.n_segmente) v.fail("head: n_segmente");
  if (f.n_grund != h.n_grund) v.fail("head: n_grund");
  if (f.n_befehle != h.n_befehle) v.fail("head: n_befehle");
  if (f.ki_gestoppt != h.ki_gestoppt) v.fail("head: ki_gestoppt");
  if (f.n_regler != h.n_regler) v.fail("head: n_regler");
  if (f.n_hoerscheine != h.n_hoerscheine) v.fail("head: n_hoerscheine");
  if (f.n_decks != h.n_decks) v.fail("head: n_decks");
  if (f.trim_stand != h.trim_stand) v.fail("head: trim_stand");
  if (!v.ok) return v;
  compare_segments(f.segmente, f.n_segmente, kExpectedSegments, std::size(kExpectedSegments), "map", v);
  compare_segments(f.grund, f.n_grund, kExpectedBase, std::size(kExpectedBase), "base map", v);
  if (static_cast<size_t>(f.n_befehle) != std::size(kExpectedCommands)) v.fail("commands: count");
  else
    for (size_t i = 0; i < std::size(kExpectedCommands); ++i) {
      const cdj_z_befehl& b = f.befehle[i];
      const ExpCmd& e = kExpectedCommands[i];
      const std::string n = "command " + std::to_string(i);
      if (b.id != e.id || b.art != e.art || b.stand != e.stand || b.ist_sample != e.ist_sample || !same_d(b.ist_beat, e.ist_beat))
        v.fail(n + " differs");
      else if (e.art == CDJ_Z_ART_RAMPE &&
               (!same_d(b.d.rampe.start_beat, e.start_beat) || !same_d(b.d.rampe.ende_beat, e.ende_beat) || !same_d(b.d.rampe.ziel_bpm, e.ziel_bpm)))
        v.fail(n + " (ramp payload) differs");
    }
  if (static_cast<size_t>(f.n_regler) != std::size(kExpectedRows)) v.fail("rows: count");
  else
    for (size_t i = 0; i < std::size(kExpectedRows); ++i)
      if (!is_row(f.regler[i], kExpectedRows[i])) v.fail(std::string("row ") + kExpectedRows[i].pfad + " differs");
  for (int d = 0; d < 4; ++d) {
    const cdj_z_deck& z = f.decks[d];
    const ExpDeck& e = kExpectedDecks[d];
    if (cstr(z.material_id, sizeof z.material_id) != e.material_id || z.fassung != e.fassung || z.mit_stems != e.mit_stems ||
        !same_d(z.basis_bpm, e.basis_bpm) || z.status != e.status || !same_d(z.anker_master_beat, e.anker_master_beat) ||
        !same_d(z.anker_quell_beat, e.anker_quell_beat))
      v.fail("deck " + std::to_string(d + 1) + " differs");
  }
  return v;
}

// ---- record -----------------------------------------------------------------------------------------------------------------------------

std::string dbl(double v) {
  if (std::isnan(v)) return "NAN";
  if (std::isinf(v)) return v > 0 ? "INFINITY" : "-INFINITY";
  char b[64];
  std::snprintf(b, sizeof b, "%a", v);
  return b;
}
std::string flt(float v) { return dbl(v) + "f"; }

void print_segments(const char* name, const cdj_z_segment* z, int32_t n) {
  std::printf("const ExpSeg %s[] = {", name);
  for (int i = 0; i < n; ++i)
    std::printf("%s{%lldll, %s, %s, %s, %s}", i ? ", " : "", (long long)z[i].s0, dbl(z[i].b0).c_str(), dbl(z[i].bpm0).c_str(), dbl(z[i].k).c_str(),
                dbl(z[i].dauer_s).c_str());
  std::printf("};\n");
}

void print_expectations(const std::vector<unsigned char>& bytes) {
  auto img = std::make_unique<cdj_z_datei>();
  std::memcpy(img.get(), bytes.data(), sizeof(cdj_z_datei));
  auto newer = std::make_unique<cdj_z_echtzeit>();
  const int idx = cdj::z_neuestes(img->echtzeit, *newer);
  PRUEF(idx == 0);
  const cdj_z_echtzeit& o = img->echtzeit[1];
  const cdj_z_echtzeit& f = *newer;
  std::printf("// RECORDED BEGIN\n");
  std::printf("const ExpHead kExpectedHead = {%llu, %lldll, %u, %d, %d, %d, %d, %d, %d, %d, %d, %d};\n", (unsigned long long)f.stand,
              (long long)f.anker_sample, f.quantum, f.generation, f.n_segmente, f.n_grund, f.n_befehle, f.ki_gestoppt, f.n_regler,
              f.n_hoerscheine, f.n_decks, f.trim_stand);
  std::printf("const ExpOlder kExpectedOlder = {%llu, %d, %d};\n", (unsigned long long)o.stand, o.n_regler, o.generation);
  print_segments("kExpectedSegments", f.segmente, f.n_segmente);
  print_segments("kExpectedBase", f.grund, f.n_grund);
  std::printf("const ExpCmd kExpectedCommands[] = {\n");
  for (int i = 0; i < f.n_befehle; ++i) {
    const cdj_z_befehl& b = f.befehle[i];
    const bool ramp = b.art == CDJ_Z_ART_RAMPE;
    std::printf("    {%lldll, %d, %d, %lldll, %s, %s, %s, %s},\n", (long long)b.id, (int)b.art, (int)b.stand, (long long)b.ist_sample,
                dbl(b.ist_beat).c_str(), ramp ? dbl(b.d.rampe.start_beat).c_str() : "0.0", ramp ? dbl(b.d.rampe.ende_beat).c_str() : "0.0",
                ramp ? dbl(b.d.rampe.ziel_bpm).c_str() : "0.0");
  }
  std::printf("};\n");
  std::printf("const ExpRow kExpectedRows[] = {\n");
  for (int i = 0; i < f.n_regler; ++i)
    std::printf("    {\"%s\", \"%s\", %s},\n", cstr(f.regler[i].pfad, 48).c_str(), cstr(f.regler[i].halter, 40).c_str(), flt(f.regler[i].wert).c_str());
  std::printf("};\n");
  std::printf("const ExpDeck kExpectedDecks[4] = {\n");
  for (int d = 0; d < 4; ++d) {
    const cdj_z_deck& z = f.decks[d];
    std::printf("    {\"%s\", %d, %d, %s, %d, %s, %s},\n", cstr(z.material_id, 24).c_str(), z.fassung, z.mit_stems, dbl(z.basis_bpm).c_str(), z.status,
                dbl(z.anker_master_beat).c_str(), dbl(z.anker_quell_beat).c_str());
  }
  std::printf("};\n");
  std::printf("// RECORDED END\n");
}

int record(const std::string& file, const char* base) {
  Arbeitsbestand ab("test_zustand_v7_image");
  const std::vector<unsigned char> bytes = build_image(ab.pfad);
  PRUEF(bytes.size() == FILE_SIZE && bytes.size() == sizeof(cdj_z_datei));
  if (bytes.size() != FILE_SIZE) PRUEF_ENDE();
  write_fixture(file, bytes, base);
  print_expectations(bytes);
  // every scene row must have ended up in the image unless it equals its default (reported, not asserted)
  auto img = std::make_unique<cdj_z_datei>();
  std::memcpy(img.get(), bytes.data(), sizeof(cdj_z_datei));
  for (const auto& row : scene_rows()) {
    bool found = false;
    for (int i = 0; i < img->echtzeit[0].n_regler; ++i) found = found || cstr(img->echtzeit[0].regler[i].pfad, 48) == row.first;
    if (!found) std::fprintf(stderr, "scene row not stored (equals its default or is never stored): %s\n", row.first.c_str());
  }
  PRUEF_ENDE();
}

// ---- compare mode -----------------------------------------------------------------------------------------------------------------------

int compare() {
  std::vector<unsigned char> bytes;
  uint64_t want_fnv = 0;
  size_t want_size = 0;
  if (!read_fixture(fixture_path(), bytes, want_fnv, want_size)) {
    std::fprintf(stderr, "cannot read the frozen image fixture\n");
    PRUEF(false);
    PRUEF_ENDE();
  }

  // 1 fixture integrity
  PRUEF(want_size == 5267296);
  PRUEF(sizeof(cdj_z_datei) > FILE_SIZE);   // version 8 (effect chains) has a longer control table; version 7 is read through the takeover
  PRUEF(bytes.size() == FILE_SIZE);
  PRUEF(fnv64(bytes) == want_fnv);
  if (pruef_fehler) {
    std::fprintf(stderr, "fixture integrity check failed (fnv64 %016llx, fixture says %016llx)\n", (unsigned long long)fnv64(bytes),
                 (unsigned long long)want_fnv);
    PRUEF_ENDE();
  }

  // 2 literal offsets on the raw bytes
  PRUEF(std::memcmp(bytes.data(), "CDJZ", 4) == 0);
  PRUEF(rd<uint32_t>(bytes, 4) == 7u);
  PRUEF(rd<uint32_t>(bytes, 8) == FILE_SIZE);
  PRUEF(rd<uint64_t>(bytes, SUBJECT_0 + OFF_STAND) == kExpectedHead.stand);
  PRUEF(rd<int32_t>(bytes, SUBJECT_0 + OFF_N_REGLER) == kExpectedHead.n_regler);
  PRUEF(rd<int32_t>(bytes, SUBJECT_0 + OFF_N_DECKS) == 4);
  PRUEF(rd<int32_t>(bytes, SUBJECT_0 + OFF_TRIM_STAND) == 1);
  PRUEF(rd<uint64_t>(bytes, SUBJECT_1 + OFF_STAND) == kExpectedOlder.stand);
  PRUEF(rd<int32_t>(bytes, SUBJECT_1 + OFF_N_REGLER) == kExpectedOlder.n_regler);
  PRUEF(rd<int32_t>(bytes, SUBJECT_1 + OFF_N_DECKS) == 4);
  PRUEF(rd<int32_t>(bytes, SUBJECT_1 + OFF_TRIM_STAND) == 1);
  {
    const size_t last = std::size(kExpectedRows) - 1;
    for (const size_t i : {size_t{0}, last}) {
      const size_t at = SUBJECT_0 + OFF_ROWS + i * ROW_SIZE;
      PRUEF(std::string(reinterpret_cast<const char*>(bytes.data() + at), strnlen(reinterpret_cast<const char*>(bytes.data() + at), 48)) ==
            kExpectedRows[i].pfad);
      PRUEF(std::string(reinterpret_cast<const char*>(bytes.data() + at + 48), strnlen(reinterpret_cast<const char*>(bytes.data() + at + 48), 40)) ==
            kExpectedRows[i].halter);
      PRUEF(same_f(rd<float>(bytes, at + 88), kExpectedRows[i].wert));
    }
    for (int d = 0; d < 4; ++d) {
      const size_t at = SUBJECT_0 + OFF_DECKS + d * DECK_SIZE;
      PRUEF(std::string(reinterpret_cast<const char*>(bytes.data() + at), strnlen(reinterpret_cast<const char*>(bytes.data() + at), 24)) ==
            kExpectedDecks[d].material_id);
    }
    // the older subject carries the same row set at the same place (its first row's path)
    const size_t at1 = SUBJECT_1 + OFF_ROWS;
    PRUEF(std::string(reinterpret_cast<const char*>(bytes.data() + at1), strnlen(reinterpret_cast<const char*>(bytes.data() + at1), 48)) ==
          kExpectedRows[0].pfad);
    PRUEF(rd<int32_t>(bytes, ABOS_0 + 16) == 1);
    PRUEF(std::strncmp(reinterpret_cast<const char*>(bytes.data() + ABOS_0 + 32), "leitstand", 48) == 0);
    PRUEF(rd<int32_t>(bytes, ABOS_0 + 80) == 47110);
  }
  if (pruef_fehler) {
    std::fprintf(stderr, "raw offset checks failed\n");
    PRUEF_ENDE();
  }

  // 3 through the current header
  Arbeitsbestand ab("test_zustand_v7_image");
  const std::string path = ab.pfad + "/zustand";
  {
    std::FILE* f = std::fopen(path.c_str(), "wb");
    PRUEF(f != nullptr);
    if (f) {
      PRUEF(std::fwrite(bytes.data(), 1, bytes.size(), f) == bytes.size());
      std::fclose(f);
    }
  }
  auto newer = std::make_unique<cdj_z_echtzeit>();
  {
    cdj::ZustandDatei z;
    PRUEF(z.oeffne(path));
    PRUEF(!z.neu());
    PRUEF(z.meldung() == "version 7 taken over (control table 26624 -> 28672)");
    PRUEF(cdj::z_neuestes(z.daten()->echtzeit, *newer) == 0);
    const Verdict v = compare_subject(*newer);
    if (!v.ok) std::fprintf(stderr, "image differs from the frozen expectation: %s\n", v.what.c_str());
    PRUEF(v.ok);
    cdj_z_abos g{};
    PRUEF(cdj::z_neuestes(z.daten()->abos, g) == 0 && g.n == 1 && g.a[0].port == 47110);
  }

  // 4 restore: the current core takes the frozen subject over, every row is where it was
  {
    make_materials(ab.pfad);
    Lauf y(ab.pfad, "config/controller/softcontroller.json");
    PRUEF(y.kern->wiederherstellen(*newer));
    PRUEF(y.kern->decks_nachladen(y.lader) == 4);
    y.kern->fortsetzen(newer->anker_sample);
    y.zyklen(y.kern->sample() + 10 * N);
    const auto& tab = y.kern->stellwerk().tabelle();
    for (const ExpRow& e : kExpectedRows) {
      const int r = tab.suche(e.pfad);
      PRUEF(r >= 0);
      if (r < 0) continue;
      if (!same_f(y.kern->stellwerk().wert(r), e.wert)) {
        std::fprintf(stderr, "restored row %s: %g, stored %g\n", e.pfad, (double)y.kern->stellwerk().wert(r), (double)e.wert);
        PRUEF(false);
      }
    }
    // the strip rows go through the mixer: a shifted strip index shows here
    using cypherdj::dsp::Regler;
    const struct { const char* leaf; Regler r; } fields[] = {
        {"/fader", Regler::fader}, {"/trim", Regler::trim}, {"/eq/tief", Regler::eq_tief}, {"/eq/hoch", Regler::eq_hoch},
        {"/send/1", Regler::send_1}, {"/send/2", Regler::send_2}, {"/send/3", Regler::send_3}, {"/send/4", Regler::send_4}};
    int strip_rows = 0;
    for (const char* strip : kStrips) {
      const int k = cdj::Mixer::kanal_index(strip);
      PRUEF(k >= 0);
      if (k < 0) continue;
      for (const auto& fl : fields) {
        const std::string p = std::string(strip) + fl.leaf;
        for (const ExpRow& e : kExpectedRows) {
          if (p != e.pfad) continue;
          ++strip_rows;
          const float got = y.kern->mixer().kanalzug(k).wert(fl.r);
          if (!same_f(got, e.wert)) {
            std::fprintf(stderr, "restored strip %s: mixer %g, stored %g\n", e.pfad, (double)got, (double)e.wert);
            PRUEF(false);
          }
        }
      }
    }
    PRUEF(strip_rows > 30);   // the check sees many strip rows, not none
    for (int d = 1; d <= 4; ++d) {
      const cdj::Material* m = y.kern->deck(d).material();
      PRUEF(m != nullptr);
      if (!m) continue;
      PRUEF(cstr(m->material_id, sizeof m->material_id) == kExpectedDecks[d - 1].material_id);
      PRUEF(y.kern->deck(d).laeuft() == (kExpectedDecks[d - 1].status == 2));
    }

    // 5 writer: the restored core stores the same rows and the same material
    auto g = std::make_unique<cdj_z_echtzeit>();
    y.kern->abbild(*g);
    PRUEF(static_cast<size_t>(g->n_regler) == std::size(kExpectedRows));
    for (const ExpRow& e : kExpectedRows) {
      bool found = false;
      for (int i = 0; i < g->n_regler; ++i) found = found || is_row(g->regler[i], e);
      if (!found) std::fprintf(stderr, "restored core does not store row %s as stored in the image\n", e.pfad);
      PRUEF(found);
    }
    for (int d = 0; d < 4; ++d) PRUEF(cstr(g->decks[d].material_id, 24) == kExpectedDecks[d].material_id);
  }

  // 6 control: one flipped byte of the first row's value is seen by check 3 and names that row
  {
    std::vector<unsigned char> flipped = bytes;
    flipped[SUBJECT_0 + OFF_ROWS + 88] ^= 0x01;
    const std::string other = ab.pfad + "/zustand-flipped";
    std::FILE* out = std::fopen(other.c_str(), "wb");
    PRUEF(out != nullptr);
    if (out) {
      PRUEF(std::fwrite(flipped.data(), 1, flipped.size(), out) == flipped.size());
      std::fclose(out);
    }
    cdj::ZustandDatei copy;   // through the takeover, as the image is read above
    PRUEF(copy.oeffne(other));
    auto f = std::make_unique<cdj_z_echtzeit>();
    PRUEF(cdj::z_neuestes(copy.daten()->echtzeit, *f) == 0);
    const Verdict v = compare_subject(*f);
    PRUEF(!v.ok);
    PRUEF(v.what == std::string("row ") + kExpectedRows[0].pfad + " differs");
  }
  PRUEF_ENDE();
}

}  // namespace

int main(int argc, char** argv) {
  if (argc >= 3 && std::strcmp(argv[1], "--record") == 0) return record(argv[2], argc >= 4 ? argv[3] : "unknown");
  return compare();
}
