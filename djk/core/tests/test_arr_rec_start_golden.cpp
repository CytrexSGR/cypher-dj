// Time signature phase 2, T2: golden table of the REC start inside a running transport (Kern, command REC_START, D8 of the 1.8 count-in plan: the take begins on the
// next project bar). 200 seeded cases (tempo, start beat of the transport, command position relative to the Einsatz) record the sample and the project beat of
// receipt 2. The table tests/data/arr_rec_start_golden.txt was written on the code BEFORE the meter existed in the core; the test compares line by line, so that
// 4/4 stays bit-identical.
// Usage: test_arr_rec_start_golden [--schreibe <file>] writes the table, without arguments it compares against tests/data/arr_rec_start_golden.txt.
#include <cstdio>
#include <cstring>
#include <random>
#include <string>
#include <vector>

#include "arr_run.h"
#include "cypherdj/recording_thread.h"
#include "check.h"

bool g_waechter = false;
using k35::N;

namespace {
struct Zufall {
  std::mt19937_64 g{20261202};
  double u() { return static_cast<double>(g() >> 11) * (1.0 / 9007199254740992.0); }
  int64_t i(int64_t a, int64_t b) { return a + static_cast<int64_t>(g() % static_cast<uint64_t>(b - a + 1)); }
};
float sig(int64_t s) { return 0.0001f * static_cast<float>(s % 9973 + 1); }
}  // namespace

int main(int argc, char** argv) {
  const bool schreibe = argc >= 3 && !std::strcmp(argv[1], "--schreibe");
  Zufall z;
  std::vector<std::string> zeilen;
  const int instanzen = 5, je = 40;
  for (int inst = 0; inst < instanzen; ++inst) {
    k35::Arbeitsbestand ab("test_arr_rec_start_golden");
    arr35::Lauf x(ab.pfad, "test_arr_rec_start_golden");
    const std::string ordner = ab.pfad + "/rec";
    PRUEF(std::system(("mkdir -p " + ordner).c_str()) == 0);
    cdj::AufnahmeFaden faden(ordner);
    x.erz_quelle[0] = sig;
    const double bpm = 100.0 + 90.0 * z.u();
    {
      cdj::Befehl b = x.neu(cdj::Befehl::SET_NEU);
      b.bpm = bpm;
      x.sende(b);
    }
    const std::string a = x.ordner.impuls('a', 48000);
    x.lauf(10 * N);
    x.laden(5, "{\"nr\":1,\"art\":\"audio\",\"clips\":[" + x.ordner.clip("c1", 0.0, 0.5, a, 48000) + "]}");
    x.lauf(12 * N);
    cdj::RecSpur* p = cdj::RecSpur::neu(3, 11);
    faden.anmelden(p);
    const int64_t rs = x.rec_spur(3, 1, 11, p);
    x.lauf(16 * N);
    PRUEF(x.quittung(rs, 3) != nullptr);
    const int64_t spb = static_cast<int64_t>(60.0 / bpm * 48000.0);
    auto lauf_bis = [&](int64_t t) { while (x.kern->sample() < t) { x.lauf(x.kern->sample() + N); faden.durchgang(); } };
    for (int j = 0; j < je; ++j) {
      const double sb = z.u() < 0.5 ? static_cast<double>(z.i(0, 11)) : 11.0 * z.u();
      const int64_t sid = x.start(sb, 0);
      x.lauf(x.kern->sample() + 4 * N);
      const auto* e2 = x.quittung(sid, 2);
      PRUEF(e2 != nullptr);
      const int64_t E = e2 ? e2->sample : x.kern->sample();
      const int64_t off = static_cast<int64_t>(z.u() * 6.0 * static_cast<double>(spb));
      lauf_bis((E + off) / N * N + N);
      const int64_t rid = x.rec_start(1000 + inst * je + j, 0);
      for (int i = 0; i < 3000 && !x.quittung(rid, 2) && !x.quittung(rid, 6); ++i) { x.lauf(x.kern->sample() + N); faden.durchgang(); }
      const auto* r2 = x.quittung(rid, 2);
      char zeile[160];
      if (r2) std::snprintf(zeile, sizeof zeile, "%d %d 2 %lld %.17g", inst, j, static_cast<long long>(r2->sample - E), r2->beat);
      else std::snprintf(zeile, sizeof zeile, "%d %d 0 0 0", inst, j);
      zeilen.push_back(zeile);
      x.rec_stopp();
      for (int i = 0; i < 12; ++i) { x.lauf(x.kern->sample() + N); faden.durchgang(); }
      x.stopp(0);
      for (int i = 0; i < 12; ++i) { x.lauf(x.kern->sample() + N); faden.durchgang(); }
    }
  }
  const std::string pfad = schreibe ? argv[2] : std::string(CYPHERDJ_DJK) + "/core/tests/data/arr_rec_start_golden.txt";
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
  PRUEF(j == 200 && zeilen.size() == 200);
  PRUEF(fehl == 0);
  size_t mit_start = 0;
  for (const std::string& zl : zeilen) mit_start += zl.find(" 2 ") != std::string::npos;   // the table can see something: the cases do start a take
  PRUEF(mit_start > 180);
  std::printf("arr_rec_start_golden: %zu Zeilen, %zu Abweichungen\n", j, fehl);
  PRUEF_ENDE();
}
