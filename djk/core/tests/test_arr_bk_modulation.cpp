// A bk track's own modulation list (playback key `modulation` of a bk track): the loader splices it into the graph file's JSON (format raised to baukasten/3, the
// `modulation` array replaced) before the engine builds the graph.
//   a a track without the key plays exactly the graph file (the same samples as an instance built from the file text)
//   b a track with a slot renders differently from the track without; an empty list is the file without slots (the graph file has none)
//   c the loader's own shape checks come back as `format`; the key on a rb338 track is refused
//   d a list the engine refuses (unknown block) does not refuse the playback: the track plays as the graph file, a warning modulation_abgelehnt is recorded (and written beside the playback file)
#include <cmath>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <string>
#include <vector>

#include "arr_file.h"
#include "bk_help.h"
#include "cypherdj/arr_playback.h"
#include <cypherdj/dsp/denormal.h>
#include "check.h"

namespace {

// note -> saw -> ladder (cutoff 100 Hz from a constant) -> output: a slot on f.cutoff changes the sound
const char* G =
    R"({"format":"baukasten/2","name":"m","stimmen":1,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"c","art":"konst","wert":100},{"id":"r","art":"konst","wert":0.2},{"id":"f","art":"ladder"},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"s.aus","nach":"f.x"},{"von":"c.aus","nach":"f.cutoff"},{"von":"r.aus","nach":"f.reso"},{"von":"f.aus","nach":"o.x"}]})";

std::vector<float> block(CypherBk* h) {
  std::vector<float> l(4096), r(4096);
  cypherdj::dsp::DenormalSchutz schutz;
  cypher_bk_note_an(h, 0, 45, 1.0f);
  cypher_bk_block(h, l.data(), r.data(), l.size());
  return l;
}

}  // namespace

int main() {
  arrdatei::Ordner o("test_arr_bk_modulation");
  const std::string bk = o.pfad + "/bk";
  std::filesystem::create_directories(bk);
  std::ofstream(bk + "/m.json") << G;
  cdj::SpeicherKonto konto{1024LL << 20};
  cdj::ArrAudioCache cache{&konto, 256LL << 20, false};
  cache.setze_bk_ordner(bk);
  auto lade = [&](int64_t nr, const std::string& spur) {
    o.wiedergabe(nr, spur);
    return cdj::lade_wiedergabe(o.pfad, nr, cache);
  };
  const std::string kopf = "{\"nr\":1,\"art\":\"intern\",\"geraet\":\"bk\",\"graph\":\"m\",";
  cdj::ArrLadeErgebnis ohne = lade(1, kopf + "\"noten\":[]}");
  cdj::ArrLadeErgebnis mit = lade(2, kopf + "\"modulation\":[{\"quelle\":\"note.velocity\",\"ziel\":\"f.cutoff\",\"tiefe\":1,\"glatt\":0}],\"noten\":[]}");
  cdj::ArrLadeErgebnis leer = lade(3, kopf + "\"modulation\":[],\"noten\":[]}");
  PRUEF(ohne.snap != nullptr && mit.snap != nullptr && leer.snap != nullptr);
  if (ohne.snap && mit.snap && leer.snap) {
    CypherBk* ref = bkt::neu(G);   // the graph file as it is, built directly
    PRUEF(ref != nullptr);
    const std::vector<float> y_ref = block(ref), y_ohne = block(ohne.snap->spur[0].bk), y_mit = block(mit.snap->spur[0].bk), y_leer = block(leer.snap->spur[0].bk);
    PRUEF(y_ref == y_ohne);                 // no key: byte-identical to the file
    PRUEF(y_leer == y_ohne);                // an empty list: the file has no slots either
    float d = 0.0f;
    for (size_t i = 0; i < y_ohne.size(); ++i) d = std::max(d, std::fabs(y_ohne[i] - y_mit[i]));
    std::printf("b: largest sample difference with a slot %.4f\n", d);
    PRUEF(d > 1e-3f);
    cypher_bk_frei(ref);
  }
  const char* schlecht[] = {
      "\"modulation\":5",                                                                    // not a list
      "\"modulation\":[5]",                                                                  // a slot is no object
  };
  int nr = 10;
  for (const char* s : schlecht) {
    cdj::ArrLadeErgebnis e = lade(nr++, kopf + s + ",\"noten\":[]}");
    if (e.snap || e.grund != "format") std::printf("c: %s was not refused with format (grund '%s')\n", s, e.grund.c_str());
    PRUEF(!e.snap && e.grund == "format");
  }
  {   // d: the engine refuses the list (no block zz): the playback loads, the track renders like the track without the key, the warning names the track and the engine's text
    cdj::ArrLadeErgebnis w = lade(40, kopf + "\"modulation\":[{\"quelle\":\"note.velocity\",\"ziel\":\"zz.cutoff\",\"tiefe\":1}],\"noten\":[]}");
    PRUEF(w.snap != nullptr);
    PRUEF(w.warnungen.size() == 1 && w.warnungen[0].spur == 1 && w.warnungen[0].grund == "modulation_abgelehnt" && !w.warnungen[0].meldung.empty());
    if (w.snap && ohne.snap) PRUEF(w.snap->spur[0].bk == ohne.snap->spur[0].bk && w.snap->spur[0].bk_gen == ohne.snap->spur[0].bk_gen);   // the very instance the track without the key plays (same graph text, shared in the store)
    std::ifstream wf(o.pfad + "/wiedergabe-40.warnungen.json");
    const std::string wtext((std::istreambuf_iterator<char>(wf)), std::istreambuf_iterator<char>());
    PRUEF(wtext.find("modulation_abgelehnt") != std::string::npos && wtext.find("\"spur\":1") != std::string::npos);
    PRUEF(ohne.warnungen.empty() && mit.warnungen.empty());
    if (w.snap) cdj::gib_wiedergabe(w.snap.release(), cache);
  }
  cdj::ArrLadeErgebnis rb = lade(nr++, "{\"nr\":1,\"art\":\"intern\",\"geraet\":\"rb338\",\"modulation\":[],\"noten\":[]}");
  PRUEF(!rb.snap && rb.grund == "format");
  for (auto* e : {&ohne, &mit, &leer})
    if (e->snap) cdj::gib_wiedergabe(e->snap.release(), cache);
  PRUEF_ENDE();
}
