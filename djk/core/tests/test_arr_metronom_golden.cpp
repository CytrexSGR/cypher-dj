// Time signature phase 2, T2: golden table of the metronome (accent, count-in) and of the start/stop quantisation. 1000 seeded segments (tempo 90..200, switch on/off,
// level, target master/cue, lock, loop bracket, start beat, quant 0..2, count-in 0..16 beats) record, per segment, a hash of the master and cue output of the
// whole run, the number of non-silent samples and the entry sample. The table tests/data/arr_metronom_golden.txt was written on the code BEFORE the meter
// existed in the arrangement; the test compares line by line, so that 4/4 stays bit-identical.
// Usage: test_arr_metronom_golden [--schreibe <file>] writes the table, without arguments it compares against tests/data/arr_metronom_golden.txt.
#include <cstdio>
#include <cstring>
#include <random>
#include <string>
#include <vector>

#include "arr_build.h"
#include "check.h"

bool g_waechter = false;

namespace {
struct Zufall {
  std::mt19937_64 g{20261201};
  double u() { return static_cast<double>(g() >> 11) * (1.0 / 9007199254740992.0); }
  int64_t i(int64_t a, int64_t b) { return a + static_cast<int64_t>(g() % static_cast<uint64_t>(b - a + 1)); }
};
void fnv(uint64_t& h, float x) {
  uint32_t u;
  std::memcpy(&u, &x, 4);
  for (int i = 0; i < 4; ++i) { h ^= (u >> (8 * i)) & 0xffu; h *= 1099511628211ull; }
}
}  // namespace

int main(int argc, char** argv) {
  using namespace arrtest;
  const bool schreibe = argc >= 3 && !std::strcmp(argv[1], "--schreibe");
  Treiber t;
  t.laden(Bau().spur(1, cdj::ArrArt::audio).fertig());
  Zufall z;
  std::vector<std::string> zeilen;
  const int n = 256;
  for (int j = 0; j < 1000; ++j) {
    const double bpm = 90.0 + 110.0 * z.u();
    t.k = cdj::Karte(bpm, 0);
    t.arr.stopp(0, t.s, t.k);
    t.arr.loop(false, 0.0, 0.0, t.s, t.k);
    const bool lock = z.u() < 0.1;
    const bool an = z.u() < 0.6;
    const float db = static_cast<float>(z.i(0, 2) * -6);
    const int ziel = static_cast<int>(z.i(0, 1));
    const bool loop = z.u() < 0.3;
    const double sb = z.u() < 0.5 ? static_cast<double>(z.i(0, 13)) : 13.0 * z.u();
    const int quant = static_cast<int>(z.i(0, 2));
    const int vz = z.u() < 0.5 ? 0 : (z.u() < 0.6 ? static_cast<int>(4 * z.i(1, 4)) : static_cast<int>(z.i(1, 15)));
    const int64_t vorhalt = z.i(0, 3000);
    const int64_t laenge = z.i(8000, 32000);
    const int stopp_quant = z.u() < 0.5 ? static_cast<int>(z.i(0, 2)) : -1;   // a stop (quant 0..2) in the middle of the run, or none
    bool gestoppt = false;
    t.arr.sperre_metronom(lock);
    t.arr.metronom(an, db, ziel);
    if (loop) t.arr.loop(true, 0.0, static_cast<double>(z.i(2, 12)), t.s, t.k);
    const bool ok = t.arr.start(sb, quant, false, t.s, vorhalt, n, t.k, vz);
    uint64_t h = 1469598103934665603ull;
    int64_t laut = 0;
    const int64_t bis = t.s + laenge;
    float b[6][cdj::ARR_BLOCK];
    while (t.s < bis) {
      if (stopp_quant >= 0 && !gestoppt && t.s >= bis - laenge / 2) {
        t.arr.stopp(stopp_quant, t.s, t.k);
        gestoppt = true;
      }
      for (auto& x : b) std::fill(x, x + n, 0.0f);
      t.arr.block(t.k, t.s, n, b[0], b[1], b[2], b[3], b[4], b[5]);
      for (int i = 0; i < n; ++i) {
        fnv(h, b[2][i]);
        fnv(h, b[4][i]);
        laut += (b[2][i] != 0.0f) + (b[4][i] != 0.0f);
      }
      t.s += n;
    }
    char zeile[160];
    std::snprintf(zeile, sizeof zeile, "%d %d %016llx %lld %lld", j, ok ? 1 : 0, static_cast<unsigned long long>(h), static_cast<long long>(laut),
                  static_cast<long long>(t.arr.einsatz_sample()));
    zeilen.push_back(zeile);
  }
  const std::string pfad = schreibe ? argv[2] : std::string(CYPHERDJ_DJK) + "/core/tests/data/arr_metronom_golden.txt";
  if (schreibe) {
    std::FILE* f = std::fopen(pfad.c_str(), "w");
    PRUEF(f != nullptr);
    if (!f) return 1;
    for (const std::string& zl : zeilen) std::fprintf(f, "%s\n", zl.c_str());
    std::fclose(f);
    std::printf("Tabelle geschrieben: %zu Zeilen nach %s\n", zeilen.size(), pfad.c_str());
    return 0;
  }
  std::FILE* f = std::fopen(pfad.c_str(), "r");
  PRUEF(f != nullptr);
  if (!f) return 1;
  char puffer[256];
  size_t j = 0, fehl = 0;
  while (std::fgets(puffer, sizeof puffer, f)) {
    std::string soll(puffer);
    while (!soll.empty() && (soll.back() == '\n' || soll.back() == '\r')) soll.pop_back();
    if (j >= zeilen.size() || zeilen[j] != soll) {
      if (fehl++ < 5) std::fprintf(stderr, "Zeile %zu: ist '%s', soll '%s'\n", j, j < zeilen.size() ? zeilen[j].c_str() : "-", soll.c_str());
    }
    ++j;
  }
  std::fclose(f);
  PRUEF(j == 1000 && zeilen.size() == 1000);
  PRUEF(fehl == 0);
  // the table can see something: many segments click, many are silent (counter-check)
  size_t klingt = 0;
  for (const std::string& zl : zeilen) {
    long long laut = 0;
    if (std::sscanf(zl.c_str(), "%*d %*d %*s %lld", &laut) == 1 && laut > 0) ++klingt;
  }
  PRUEF(klingt > 150 && klingt < 950);
  std::printf("arr_metronom_golden: %zu Zeilen, %zu Abweichungen\n", j, fehl);
  PRUEF_ENDE();
}
