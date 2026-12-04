// Groove machines: a machine the page server translated for the live container (a fresh RB-338 machine with one written pattern, contract file
// maschine_start_live.json, the same file the page server's test compares its translator output with) must start: loaded into the arrangement,
// `launch_start` for (track id, cell 1) is accepted and not refused `zelle_leer`.
#include <cstdint>
#include <fstream>
#include <string>

#include <nlohmann/json.hpp>

#include "arr_build.h"
#include "arr_file.h"
#include "cypherdj/arr_playback.h"
#include "check.h"

using json = nlohmann::json;

int main() {
  const std::string djk = CYPHERDJ_DJK;
  std::ifstream f(djk + "/contract/maschine_start_live.json");
  const std::string text((std::istreambuf_iterator<char>(f)), std::istreambuf_iterator<char>());
  PRUEF(!text.empty());
  const json j = json::parse(text);
  arrdatei::Ordner o("test_arr_mstart_live");
  o.roh(j.at("nr").get<int64_t>(), text);
  cdj::SpeicherKonto konto(200LL << 20);
  cdj::ArrAudioCache cache(&konto, 100LL << 20, false);
  // the machine as `neu` left it first (16 empty cells: one null entry), then the pattern write that replaces it
  json leer = j;
  leer["nr"] = j.at("nr").get<int64_t>() - 1;
  leer["spuren"][0]["mzellen"] = json::array({nullptr});
  o.roh(leer.at("nr").get<int64_t>(), leer.dump());
  cdj::ArrLadeErgebnis e0 = cdj::lade_wiedergabe(o.pfad, leer.at("nr").get<int64_t>(), cache);
  PRUEF(e0.snap && e0.grund.empty());
  if (!e0.snap) PRUEF_ENDE();
  arrtest::Treiber t;
  t.laden(e0.snap.release());
  cdj::ArrLadeErgebnis e = cdj::lade_wiedergabe(o.pfad, j.at("nr").get<int64_t>(), cache);
  PRUEF(e.snap && e.grund.empty());
  if (!e.snap) PRUEF_ENDE();
  const cdj::ArrSpur& sp = e.snap->spur[0];
  PRUEF(sp.n_mzellen >= 1 && sp.mzellen[0] != nullptr);
  t.laden(e.snap.release());
  const std::string id = j.at("spuren")[0].at("id").get<std::string>();
  const cdj::LaunchGrund g = t.arr.launch_start(cdj::arr_id(id), 1, 4.0, 0.0, 1, false);
  PRUEF(g == cdj::LaunchGrund::ok);
  PRUEF_ENDE();
}
