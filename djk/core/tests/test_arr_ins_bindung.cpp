// Z-plan W2-G1: the generated insert binding (src/arr_ins_bindung.inc, written by djk/contract/generate_insert.py) against the real controller table.
// ins_zeile() (arr_bindung.cpp) maps an insert row to its global pool slot and its parameter index inside the stage. The expectation here does not use the
// binding table: the slot follows from the path ins/<art>/<n>/ (ins_global of the kind, n - 1), the parameter from the row's position among the rows of the
// same stage in table order (the table holds a stage's rows in the order of erzeuge_insert.ausfalten()).
// Cases: 1 zeilen (every ins/* row binds to the expected slot and parameter, every other row, rack/* included, binds to nothing),
// 2 einmal (every (slot, parameter) pair is bound by exactly one row, and the bound rows are the insert block without the rack rows).
#include <cstdio>
#include <cstring>
#include <map>
#include <memory>
#include <string>
#include <vector>

#include "cypherdj/arr_inserts.h"
#include "cypherdj/arr_playback.h"
#include "cypherdj/signalbox/insert_zahlen.h"
#include "cypherdj/signalbox/controls.h"
#include "check.h"

namespace cdj {
bool ins_zeile(const cypherdj::stellwerk::ReglerDef& d, int* slot, int* param);   // arr_bindung.cpp
}

namespace sw = cypherdj::stellwerk;
namespace iz = cypherdj::insert_zahlen;
using cdj::ArrInsArt;

// the kinds with insert rows, written out by hand (not from the binding table)
struct Art {
  const char* kopf;
  ArrInsArt art;
};
static constexpr Art ARTEN[] = {
    {"ins/komp/", ArrInsArt::komp}, {"ins/eq/", ArrInsArt::eq},     {"ins/saett/", ArrInsArt::saett}, {"ins/lim/", ArrInsArt::lim},
    {"ins/host/", ArrInsArt::host}, {"ins/utility/", ArrInsArt::utility}, {"ins/bk/", ArrInsArt::bk}, {"ins/gate/", ArrInsArt::gate},
    {"ins/mb/", ArrInsArt::mb},     {"ins/trans/", ArrInsArt::trans}, {"ins/bild/", ArrInsArt::bild},
};

// the stage of an insert path: kind, n (1-based) and the stage prefix "ins/<art>/<n>/", or false for a row that is no insert row
static bool stufe(const char* pfad, ArrInsArt* art, int* n, std::string* kopf) {
  for (const Art& a : ARTEN) {
    const size_t k = std::strlen(a.kopf);
    if (std::strncmp(pfad, a.kopf, k) != 0) continue;
    const char* p = pfad + k;
    int z = 0;
    while (*p >= '0' && *p <= '9') z = z * 10 + (*p++ - '0');
    if (*p != '/') return false;
    *art = a.art;
    *n = z;
    *kopf = std::string(pfad, static_cast<size_t>(p + 1 - pfad));
    return true;
  }
  return false;
}

int main() {
  auto tab = std::make_unique<sw::ReglerTabelle>();
  std::vector<int> gebunden(static_cast<size_t>(cdj::ARR_INS_ALLE) * cdj::INS_PARAM_MAX, 0);
  std::map<std::string, int> position;   // rows seen so far per stage prefix
  int ins_zeilen = 0, rack_zeilen = 0, falsch = 0;
  for (int r = 0; r < tab->anzahl(); ++r) {
    const sw::ReglerDef& d = tab->def(r);
    if (std::strncmp(d.pfad, "rack/", 5) == 0) ++rack_zeilen;
    int slot = -7, param = -7;
    const bool ja = cdj::ins_zeile(d, &slot, &param);
    ArrInsArt art{};
    int n = 0;
    std::string kopf;
    if (!stufe(d.pfad, &art, &n, &kopf)) {
      if (ja && falsch++ < 5) std::fprintf(stderr, "row %s is no insert row but binds to slot %d param %d\n", d.pfad, slot, param);
      PRUEF(!ja);   // 1 zeilen: the other rows bind to nothing
      continue;
    }
    ++ins_zeilen;
    const int soll_slot = cdj::ins_global(art, n - 1);
    const int soll_param = position[kopf]++;
    if ((!ja || slot != soll_slot || param != soll_param) && falsch++ < 20)
      std::fprintf(stderr, "row %s: bound %d slot %d param %d, expected slot %d param %d\n", d.pfad, ja ? 1 : 0, slot, param, soll_slot, soll_param);
    PRUEF(ja && slot == soll_slot && param == soll_param);   // 1 zeilen
    if (ja && slot >= 0 && slot < cdj::ARR_INS_ALLE && param >= 0 && param < cdj::INS_PARAM_MAX)
      ++gebunden[static_cast<size_t>(slot) * cdj::INS_PARAM_MAX + static_cast<size_t>(param)];
  }
  int doppelt = 0, einmal = 0;
  for (int g : gebunden) {
    if (g > 1) ++doppelt;
    if (g == 1) ++einmal;
  }
  std::printf("insert rows %d, bound once %d, bound twice or more %d, rack rows %d\n", ins_zeilen, einmal, doppelt, rack_zeilen);
  PRUEF(doppelt == 0);   // 2 einmal
  PRUEF(einmal == ins_zeilen);
  PRUEF(ins_zeilen == iz::ZEILEN_GESAMT - iz::RACK_ZEILEN);   // the insert block of the contract without the rack rows
  PRUEF(rack_zeilen == iz::RACK_ZEILEN);
  PRUEF(ins_zeilen > 0);
  PRUEF_ENDE();
}
