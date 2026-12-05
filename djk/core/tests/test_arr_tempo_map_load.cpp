// Tempo map task 2: the playback head key `tempo_karte: {"basis_bpm": B, "punkte": [[beat, bpm, rampe_beats?], ...]}` into ArrSnapshot::tempo_*.
//   1 a /2 file with the key loads: n_tempo, tempo_basis, tempo_beat / tempo_bpm / tempo_rampe (an absent rampe_beats is 1, a step); a /3 file too; a file without the key has n_tempo 0
//   2 31 entries load, 32 are refused
//   3 refusals, each `format` naming the entry or the member: /1 file, the live container, not an object, no basis_bpm, basis outside 60..200, punkte missing or not a list or empty,
//     an entry that is not a list of 2 or 3 numbers, beat negative or not a number, beats equal or falling, bpm 59 and 201, rampe_beats 0.5, a ramp that reaches into the next entry
//   4 tempo_bei (the map tempo at a project beat, header arr_tempo_map.h): the closed form of Karte::rampe, equal to the Karte built from the same entries
#include <cstdint>
#include <cstdio>
#include <string>

#include "arr_file.h"
#include "cypherdj/arr_tempo_map.h"
#include "cypherdj/arr_playback.h"
#include "cypherdj/clock.h"
#include "check.h"

namespace {
const char* LEER_SPUR = "{\"nr\":1,\"art\":\"audio\",\"clips\":[]}";
}

int main() {
  arrdatei::Ordner o("test_arr_tempo_karte_laden");
  cdj::SpeicherKonto konto{1024LL << 20};
  cdj::ArrAudioCache cache{&konto, 256LL << 20, false};
  int64_t nr = 1;
  auto lade = [&](const std::string& kopf_extra, const char* format = "cypherdj-arr/2") {
    o.roh(nr, std::string("{\"format\":\"") + format + "\",\"nr\":" + std::to_string(nr) + "," + kopf_extra + "\"spuren\":[" + LEER_SPUR + "]}");
    return cdj::lade_wiedergabe(o.pfad, nr++, cache);
  };
  auto karte = [](const std::string& inhalt) { return "\"tempo_karte\":" + inhalt + ","; };
  auto verweigert = [&](const char* was, const std::string& kopf, const char* wort, const char* format = "cypherdj-arr/2") {
    cdj::ArrLadeErgebnis e = lade(kopf, format);
    const bool ok = e.snap == nullptr && e.grund == "format" && e.meldung.find(wort) != std::string::npos;
    if (!ok) std::printf("%s: grund '%s', meldung '%s' (expected format naming '%s')\n", was, e.grund.c_str(), e.meldung.c_str(), wort);
    PRUEF(ok);
  };

  {  // 1: loads
    cdj::ArrLadeErgebnis e = lade(karte("{\"basis_bpm\":120,\"punkte\":[[64,140],[96,100,32],[160,150,16]]}"));
    PRUEF(e.snap != nullptr);
    if (!e.snap) std::printf("1: %s %s\n", e.grund.c_str(), e.meldung.c_str());
    if (e.snap) {
      PRUEF(e.snap->n_tempo == 3 && e.snap->tempo_basis == 120.0);
      PRUEF(e.snap->tempo_beat[0] == 64.0 && e.snap->tempo_bpm[0] == 140.0 && e.snap->tempo_rampe[0] == 1.0);
      PRUEF(e.snap->tempo_beat[1] == 96.0 && e.snap->tempo_bpm[1] == 100.0 && e.snap->tempo_rampe[1] == 32.0);
      PRUEF(e.snap->tempo_beat[2] == 160.0 && e.snap->tempo_bpm[2] == 150.0 && e.snap->tempo_rampe[2] == 16.0);
    }
    cdj::ArrLadeErgebnis e3 = lade(karte("{\"basis_bpm\":90.5,\"punkte\":[[0,128.25]]}"), "cypherdj-arr/3");
    PRUEF(e3.snap != nullptr && e3.snap->n_tempo == 1 && e3.snap->tempo_basis == 90.5 && e3.snap->tempo_bpm[0] == 128.25);
    cdj::ArrLadeErgebnis ohne = lade("");
    PRUEF(ohne.snap != nullptr && ohne.snap->n_tempo == 0);
  }
  {  // 2: the budget
    std::string p31 = "[", p32 = "[";
    for (int i = 0; i < 32; ++i) {
      const std::string eintrag = std::string(i ? "," : "") + "[" + std::to_string(4 * (i + 1)) + "," + std::to_string(100 + i) + ",2]";
      if (i < 31) p31 += eintrag;
      p32 += eintrag;
    }
    cdj::ArrLadeErgebnis a = lade(karte("{\"basis_bpm\":120,\"punkte\":" + p31 + "]}"));
    PRUEF(a.snap != nullptr && a.snap->n_tempo == 31);
    verweigert("2 32 entries", karte("{\"basis_bpm\":120,\"punkte\":" + p32 + "]}"), "tempo_karte");
  }
  {  // 3: refusals
    const std::string b = "\"basis_bpm\":120,";
    verweigert("3 /1", karte("{" + b + "\"punkte\":[[8,130]]}"), "tempo_karte", "cypherdj-arr/1");
    verweigert("3 live", "\"live\":true," + karte("{" + b + "\"punkte\":[[8,130]]}"), "tempo_karte", "cypherdj-arr/4");
    verweigert("3 not an object", karte("[[8,130]]"), "tempo_karte");
    verweigert("3 no basis", karte("{\"punkte\":[[8,130]]}"), "basis_bpm");
    verweigert("3 basis 59", karte("{\"basis_bpm\":59,\"punkte\":[[8,130]]}"), "basis_bpm");
    verweigert("3 basis 201", karte("{\"basis_bpm\":201,\"punkte\":[[8,130]]}"), "basis_bpm");
    verweigert("3 no punkte", karte("{" + b + "\"x\":1}"), "tempo_karte.punkte");
    verweigert("3 punkte not a list", karte("{" + b + "\"punkte\":5}"), "tempo_karte.punkte");
    verweigert("3 punkte empty", karte("{" + b + "\"punkte\":[]}"), "tempo_karte.punkte");
    verweigert("3 entry not a list", karte("{" + b + "\"punkte\":[[8,130],5]}"), "tempo_karte.punkte[1]");
    verweigert("3 entry too short", karte("{" + b + "\"punkte\":[[8]]}"), "tempo_karte.punkte[0]");
    verweigert("3 entry too long", karte("{" + b + "\"punkte\":[[8,130,1,2]]}"), "tempo_karte.punkte[0]");
    verweigert("3 beat string", karte("{" + b + "\"punkte\":[[\"8\",130]]}"), "tempo_karte.punkte[0].beat");
    verweigert("3 beat negative", karte("{" + b + "\"punkte\":[[-1,130]]}"), "tempo_karte.punkte[0].beat");
    verweigert("3 beats equal", karte("{" + b + "\"punkte\":[[8,130],[8,140]]}"), "tempo_karte.punkte[1].beat");
    verweigert("3 beats falling", karte("{" + b + "\"punkte\":[[8,130],[16,140],[12,150]]}"), "tempo_karte.punkte[2].beat");
    verweigert("3 bpm 59", karte("{" + b + "\"punkte\":[[8,130],[16,140],[24,150],[32,59]]}"), "tempo_karte.punkte[3].bpm");
    verweigert("3 bpm 201", karte("{" + b + "\"punkte\":[[8,201]]}"), "tempo_karte.punkte[0].bpm");
    verweigert("3 bpm string", karte("{" + b + "\"punkte\":[[8,\"x\"]]}"), "tempo_karte.punkte[0].bpm");
    verweigert("3 rampe 0.5", karte("{" + b + "\"punkte\":[[8,130,0.5]]}"), "tempo_karte.punkte[0].rampe_beats");
    verweigert("3 rampe string", karte("{" + b + "\"punkte\":[[8,130,\"x\"]]}"), "tempo_karte.punkte[0].rampe_beats");
    verweigert("3 ramp into the next", karte("{" + b + "\"punkte\":[[8,130,9],[16,140]]}"), "tempo_karte.punkte[0].rampe_beats");
    cdj::ArrLadeErgebnis genau = lade(karte("{" + b + "\"punkte\":[[8,130,8],[16,140]]}"));   // a ramp that ends exactly on the next entry is fine
    PRUEF(genau.snap != nullptr);
  }
  {  // 4: tempo_bei against the Karte built from the same entries
    cdj::ArrLadeErgebnis e = lade(karte("{\"basis_bpm\":120,\"punkte\":[[64,140],[96,100,32],[160,150,16]]}"));
    PRUEF(e.snap != nullptr);
    if (e.snap) {
      cdj::Karte k(120.0, 0);
      PRUEF(k.rampe(64.0, 140.0, 1.0) && k.rampe(96.0, 100.0, 32.0) && k.rampe(160.0, 150.0, 16.0));
      const double proben[] = {0, 32, 63.9, 64, 64.25, 64.5, 64.99, 65, 80, 96, 96.5, 100, 112, 127.99, 128, 150, 160, 164, 168, 175.5, 176, 200};
      for (double p : proben) {
        const double soll = k.bpm_at(k.sample_at(p));
        const double ist = cdj::tempo_bei(*e.snap, p);
        if (std::fabs(ist - soll) > 1e-3) std::printf("4: beat %.3f: tempo_bei %.9f, Karte %.9f\n", p, ist, soll);
        PRUEF_NAH(ist, soll, 1e-3);
      }
      PRUEF(cdj::tempo_bei(*e.snap, 0.0) == 120.0 && cdj::tempo_bei(*e.snap, 65.0) == 140.0 && cdj::tempo_bei(*e.snap, 500.0) == 150.0);
    }
  }
  PRUEF_ENDE();
}
