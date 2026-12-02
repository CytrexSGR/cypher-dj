// Time signature phase 2 (T1): golden table of the bar events and the bar fields of the audio ring. 100 seeded runs (start tempo 60..200, 0..3 tempo ramps,
// 6..20 s, cycle sizes 128..960) record every /takt event (bar, phrase, sample, beat, bpm) and, every few cycles, the three ring fields
// takt_frames, takt_anfang_w and sample_minus_w; per run one line with the number of bars, the last bar and an FNV-1a hash over everything.
// The table tests/data/takt_golden.txt was written on the code BEFORE the core knew a time signature; without a /k/taktart the 4/4 numbers must
// stay bit-identical. Usage: test_takt_golden [--schreibe <file>] writes the table, without arguments it compares against tests/data/takt_golden.txt.
// Mutation CYPHERDJ_MUTATION_TAKT_IMMER_VIER is covered by test_kern_taktart (it ignores /k/taktart).
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <memory>
#include <random>
#include <string>
#include <vector>

#include "cypherdj/core.h"
#include "check.h"

namespace {

struct Zufall {
  std::mt19937_64 g{20261201};   // the raw generator only: the standard fixes its sequence, the distributions it does not
  double u() { return static_cast<double>(g() >> 11) * (1.0 / 9007199254740992.0); }
  int64_t i(int64_t a, int64_t b) { return a + static_cast<int64_t>(g() % static_cast<uint64_t>(b - a + 1)); }
};

struct Hash {
  uint64_t h = 1469598103934665603ull;
  void bytes(const void* p, size_t n) {
    const unsigned char* c = static_cast<const unsigned char*>(p);
    for (size_t k = 0; k < n; ++k) { h ^= c[k]; h *= 1099511628211ull; }
  }
  template <class T> void add(T v) { bytes(&v, sizeof v); }
};

}  // namespace

int main(int argc, char** argv) {
  const bool schreibe = argc >= 3 && !std::strcmp(argv[1], "--schreibe");
  Zufall z;
  std::vector<std::string> zeilen;
  for (int j = 0; j < 100; ++j) {
    cdj_ring_kopf* ring = static_cast<cdj_ring_kopf*>(std::aligned_alloc(64, CDJ_RING_BYTES));
    std::memset(ring, 0, CDJ_RING_BYTES);
    std::memcpy(ring->magic, "CDJB", 4);
    ring->version = CDJ_RING_VERSION; ring->rate = CDJ_RING_RATE; ring->kanaele = CDJ_RING_KANAELE;
    ring->cap = CDJ_RING_CAP;
    auto bef = std::make_unique<cdj::Befehlsring>();
    auto ere = std::make_unique<cdj::Ereignisring>();
    auto kern = std::make_unique<cdj::Kern>(128.0, ring, bef.get(), ere.get());
    auto befehl = [&](int32_t art, int64_t id, double a, double b, double c) {
      cdj::Befehl x{};
      x.art = art; x.id = id; std::strcpy(x.quelle, "pruefstand");
      x.bpm = a; x.ab_beat = a; x.ziel_bpm = b; x.dauer_beats = c;
      bef->schiebe(x);
    };
    befehl(cdj::Befehl::SET_NEU, 1, 60.0 + 140.0 * z.u(), 0, 0);
    const int rampen = static_cast<int>(z.i(0, 3));
    for (int r = 0; r < rampen; ++r) befehl(cdj::Befehl::TEMPO_RAMPE, 2 + r, static_cast<double>(z.i(8, 80)), 60.0 + 140.0 * z.u(), static_cast<double>(z.i(1, 40)));
    const int64_t ziel = z.i(6 * 48000, 20 * 48000);
    const int blocks[4] = {128, 256, 480, 960};
    const int blk = blocks[z.i(0, 3)];
    const int feld_alle = static_cast<int>(z.i(1, 30));
    Hash h;
    int bars = 0;
    long long letzter_s = -1, letzter_beat_bits = 0;
    int zyklus = 0;
    while (kern->sample() < ziel) {
      kern->zyklus(blk, 0);
      cdj::Ereignis e;
      while (ere->hole(e)) {
        if (e.art != cdj::Ereignis::TAKT) continue;
        ++bars;
        letzter_s = e.sample;
        h.add(e.takt); h.add(e.phrase); h.add(e.sample); h.add(e.beat); h.add(e.bpm);
        std::memcpy(&letzter_beat_bits, &e.beat, sizeof e.beat);
      }
      if (++zyklus % feld_alle == 0) {
        h.add(cdj_lade(&ring->takt_frames)); h.add(cdj_lade(&ring->takt_anfang_w)); h.add(cdj_lade(&ring->sample_minus_w));
      }
    }
    h.add(cdj_lade(&ring->takt_frames)); h.add(cdj_lade(&ring->takt_anfang_w));
    char zeile[160];
    std::snprintf(zeile, sizeof zeile, "%d %d %lld %llu %016llx", j, bars, letzter_s, static_cast<unsigned long long>(cdj_lade(&ring->takt_frames)),
                  static_cast<unsigned long long>(h.h));
    zeilen.push_back(zeile);
    kern.reset();
    std::free(ring);
  }
  const std::string pfad = schreibe ? argv[2] : std::string(CYPHERDJ_DJK) + "/core/tests/data/takt_golden.txt";
  if (schreibe) {
    std::FILE* f = std::fopen(pfad.c_str(), "w");
    PRUEF(f != nullptr);
    if (!f) return 1;
    for (const std::string& zl : zeilen) std::fprintf(f, "%s\n", zl.c_str());
    std::fclose(f);
    std::printf("table written: %zu lines to %s\n", zeilen.size(), pfad.c_str());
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
      if (fehl++ < 5) std::fprintf(stderr, "line %zu: is '%s', want '%s'\n", j, j < zeilen.size() ? zeilen[j].c_str() : "-", soll.c_str());
    }
    ++j;
  }
  std::fclose(f);
  PRUEF(j == 100 && zeilen.size() == 100);
  PRUEF(fehl == 0);
  // the table can see something: the runs are not all alike
  size_t verschieden = 0;
  for (size_t i = 1; i < zeilen.size(); ++i) verschieden += zeilen[i].substr(zeilen[i].rfind(' ')) != zeilen[i - 1].substr(zeilen[i - 1].rfind(' '));
  PRUEF(verschieden > 95);
  std::printf("takt_golden: %zu lines, %zu deviations\n", j, fehl);
  PRUEF_ENDE();
}
