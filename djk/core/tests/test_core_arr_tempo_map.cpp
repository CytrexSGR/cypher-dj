// Tempo map task 1: what the core does with a tempo step at a project bar line, and the reference numbers of the clock.
//   (a) bar line, beat-exact: a 32 beat playback, loop off, started on a bar (quant 2). A step (a one beat ramp to 140 BPM, source "projekt") on the core beat of
//       project beat 16: receipt 2 sits on that beat, receipt 3 one beat later, the arrangement maps the receipt 3 sample to project beat 17, the tempo there is 140.
//   (b) wrap: NOT in this file. The same step inside a loop 0..32 measured RED (the ramp lives on core beats and plays once; wrap() moves only the origin). The
//       measurement is in the report of the tempo map plan, task 1; the test comes back with task 2, which makes it green.
//   (c) reference numbers: a Karte alone (base 120 BPM, a step, a ramp down, a ramp up) and sample_at at ten probe beats. The numbers are checked in as
//       tests/daten/tempo_karte_referenz.json (CDJ_REFERENZ_SCHREIBEN=1 writes it); the page test of the tempo conversion reads the same file.
// The receipts carry beat_at(llround(sample_at(beat))): the sample is an integer, so a receipt beat can differ from the asked beat by half a sample (about 2e-5 beat at
// 128 BPM). The checks below are exact on the sample and use half a sample as the tolerance of the beat.
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <sstream>

#include "arr_run.h"

bool g_waechter = false;

using k35::N;

namespace {
struct Aufbau {
  k35::Arbeitsbestand ab;
  std::unique_ptr<arr35::Lauf> x;
  explicit Aufbau(const char* name) : ab(name) {
    x.reset(new arr35::Lauf(ab.pfad, name));
    const std::string audio = x->ordner.audio('a', 1000000, 0.1f);
    x->laden(1, "{\"nr\":1,\"art\":\"audio\",\"clips\":[" + x->ordner.clip("c1", 0.0, 32.0, audio, 1000000) + "]}", "andreas");
    x->zyklen(x->kern->sample() + 4 * N);
  }
  const cdj::Arrangement& arr() const { return x->kern->arrangement(); }
  const cdj::Karte& karte() const { return x->kern->karte(); }
  void bis(int64_t s) { x->zyklen(s); }
  // the start receipt 2 (the transport plays), then the core beat of the origin
  bool starte(int quant, double* urs_beat) {
    const int64_t id = x->start(0.0, quant);
    for (int i = 0; i < 4000 && !x->quittung(id, 2); ++i) x->zyklen(x->kern->sample() + N);
    if (!x->quittung(id, 2)) return false;
    const cdj::ArrZustand z = arr().zustand(karte(), x->kern->sample());
    *urs_beat = karte().beat_at(static_cast<double>(z.ursprung_sample));
    return true;
  }
  int64_t rampe(double ab_beat, double ziel, double dauer, const char* quelle = "projekt") {
    cdj::Befehl r = x->neu(cdj::Befehl::TEMPO_RAMPE, quelle);
    r.ab_beat = ab_beat;
    r.ziel_bpm = ziel;
    r.dauer_beats = dauer;
    return x->sende(r);
  }
};

std::string referenz_json(std::vector<std::pair<double, double>>* proben) {
  cdj::Karte k(120.0, 0);
  const bool ok = k.rampe(64.0, 140.0, 1.0) && k.rampe(96.0, 100.0, 32.0) && k.rampe(160.0, 150.0, 16.0);
  PRUEF(ok);
  std::ostringstream o;
  o << "{\"basis_bpm\":120,\"punkte\":[{\"beat\":64,\"bpm\":140},{\"beat\":96,\"bpm\":100,\"rampe_beats\":32},{\"beat\":160,\"bpm\":150,\"rampe_beats\":16}],\"proben\":[";
  const double beats[] = {0, 32, 64, 64.5, 65, 80, 112, 128, 168, 200};
  char b[96];
  for (size_t i = 0; i < sizeof beats / sizeof beats[0]; ++i) {
    const double s = k.sample_at(beats[i]);
    if (proben) proben->push_back({beats[i], s});
    std::snprintf(b, sizeof b, "%s[%.17g,%.17g]", i ? "," : "", beats[i], s);
    o << b;
  }
  o << "]}\n";
  return o.str();
}
}  // namespace

int main() {
  {  // (a) a step at a bar line, no loop
    Aufbau a("test_kern_arr_tempo_karte_a");
    double urs = 0.0;
    PRUEF(a.starte(2, &urs));
    const int64_t id = a.rampe(urs + 16.0, 140.0, 1.0);
    for (int i = 0; i < 4000 && !a.x->quittung(id, 3); ++i) a.bis(a.x->kern->sample() + N);
    const auto* q2 = a.x->quittung(id, 2);
    const auto* q3 = a.x->quittung(id, 3);
    PRUEF(q2 && q3);
    if (q2 && q3) {
      const double halb = 0.5 * 140.0 / 60.0 / 48000.0 * 1.0001;   // half a sample in beats, at the faster tempo
      std::printf("a: origin core beat %.9f; receipt 2 beat %.9f (asked %.9f, off %.3e); receipt 3 beat %.9f (asked %.9f, off %.3e)\n", urs, q2->beat,
                  urs + 16.0, q2->beat - (urs + 16.0), q3->beat, urs + 17.0, q3->beat - (urs + 17.0));
      PRUEF(q2->sample == std::llround(a.karte().sample_at(urs + 16.0)));
      PRUEF(q3->sample == std::llround(a.karte().sample_at(urs + 17.0)));
      PRUEF(std::fabs(q2->beat - (urs + 16.0)) < halb);
      PRUEF(std::fabs(q3->beat - (urs + 17.0)) < halb);
      const double p17 = a.arr().projekt_beat_bei(a.karte(), q3->sample);
      const double bpm17 = a.karte().bpm_at(static_cast<double>(q3->sample));
      std::printf("a: project beat at receipt 3 %.9f, tempo there %.9f\n", p17, bpm17);
      PRUEF(std::fabs(p17 - 17.0) < halb);
      PRUEF(std::fabs(bpm17 - 140.0) < 0.01);   // one sample off the ramp end is worth about 5e-4 BPM
      PRUEF(a.karte().bpm_at(static_cast<double>(q3->sample + 4 * N)) == 140.0);   // exact once behind the end
    }
  }
  {  // (c) the reference numbers of the clock
    std::vector<std::pair<double, double>> proben;
    const std::string soll = referenz_json(&proben);
    const std::string datei = k35::djk() + "/core/tests/daten/tempo_karte_referenz.json";
    if (std::getenv("CDJ_REFERENZ_SCHREIBEN")) {
      std::ofstream(datei, std::ios::binary) << soll;
      std::printf("c: wrote %s\n", datei.c_str());
    } else {
      std::ifstream f(datei, std::ios::binary);
      std::stringstream ss;
      ss << f.rdbuf();
      PRUEF(f.good() || !ss.str().empty());
      PRUEF(ss.str() == soll);
    }
    PRUEF(proben.size() == 10);
    // sanity of the numbers themselves: the step at beat 64 costs the 64 beats at 120 BPM exactly, the first probe is sample 0
    PRUEF(proben[0].second == 0.0);
    PRUEF(std::fabs(proben[2].second - 64.0 * 60.0 / 120.0 * 48000.0) < 1e-6);
    std::printf("c: sample_at(200) = %.3f\n", proben[9].second);
  }
  PRUEF_ENDE();
}
