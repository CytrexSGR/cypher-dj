// Tempo map task 1: what the core does with a tempo step at a project bar line, and the reference numbers of the clock.
//   (a) bar line, beat-exact: a 32 beat playback, loop off, started on a bar (quant 2). A step (a one beat ramp to 140 BPM, source "projekt") on the core beat of
//       project beat 16: receipt 2 sits on that beat, receipt 3 one beat later, the arrangement maps the receipt 3 sample to project beat 17, the tempo there is 140.
//   (b) wrap: a step to 140 BPM at 16 and back to 128 at 24 inside a loop 0..32, three passes, loaded as the playback head key `tempo_karte` (task 2). Task 1 measured the
//       version with a command ramp RED: a ramp lives on core beats and plays once, wrap() moves only the origin. Task 2 arms the map again on every pass, so the sample
//       distances of the project beats 16 to 17 and 17 to 18 are equal in every pass.
//   (c) reference numbers: a Karte alone (base 120 BPM, a step, a ramp down, a ramp up) and sample_at at ten probe beats. The numbers are checked in as
//       tests/daten/tempo_karte_referenz.json (CDJ_REFERENZ_SCHREIBEN=1 writes it); the page test of the tempo conversion reads the same file.
// Task 2 adds, all with the map in the playback snapshot (the Kern of the harness starts at 128 BPM, so the maps start at basis_bpm 128; the server sets the master to the
// basis of the map before a start, task 9):
//   (d) the acceptance map (step to 140 at beat 64, ramp from 96 over 32 beats to 100, ramp from 160 over 16 beats to 150) played linear: the sample at which ten project beats
//       are reached equals the sample of the Karte alone (the clock of case (c)) within one block (256 samples)
//   (e) a loop whose end tempo differs from its start tempo: every pass after the first begins with a one-beat ramp back to the loop start tempo (wave 29 K1), then follows the map as pass 1
//   (f) 31 entries in a loop over all of them: no entry is refused across passes (no karte_voll), the passes run alike between the entries
//   (g) OPEN row arr_voices.cpp:186-221: an unwarped clip wholly behind the last ramp ends where its seconds give: its window is 4 beats at the tempo of the map there
//   (h) an export run (/k/arr/export_lauf) under a map is accepted and its frames equal the map integral of its range
// Wave 29 K1 changes (e) and adds (i): the loop seam. A pass that arrives at the wrap with another tempo than the map has at the loop start ramps back to it over one beat
//   that begins at the wrap (ADR 004 rule 5, no jump), then plays the map as the first pass did (spec D8).
//   (i) a loop over bars 15..19 (beats 56..72) with a step from 128 to 140 at bar 17 (the harness Kern starts at 128 BPM): three passes, the beat lengths of pass 2 and 3 equal pass 1
//       except the first beat after the wrap, which is the one-beat ramp from 140 to 128
//   (j) the cases without a seam ramp (tempo_naht_ziel): same tempo at both ends, an entry in the first beat of the loop, one in progress at the loop start, one over the end
// The receipts carry beat_at(llround(sample_at(beat))): the sample is an integer, so a receipt beat can differ from the asked beat by half a sample (about 2e-5 beat at
// 128 BPM). The checks below are exact on the sample and use half a sample as the tolerance of the beat.
#include <cmath>
#include <cstdio>
#include <array>
#include <cstdlib>
#include <fstream>
#include <memory>
#include <sstream>

#include "arr_run.h"
#include "cypherdj/arr_export_run.h"
#include "cypherdj/clock.h"

bool g_waechter = false;

using k35::N;

namespace {
struct Aufbau {
  k35::Arbeitsbestand ab;
  std::unique_ptr<arr35::Lauf> x;
  // karte: the JSON text of the head key `tempo_karte` ("" = a playback without a map); kurzer_clip: one unwarped clip of 4 beats at project beat 16 instead of the
  // default one over project beats 0..32
  explicit Aufbau(const char* name, const std::string& karte = "", bool kurzer_clip = false) : ab(name) {
    x.reset(new arr35::Lauf(ab.pfad, name));
    const std::string audio = x->ordner.audio('a', 1000000, 0.1f);
    const std::string sp = "{\"nr\":1,\"art\":\"audio\",\"clips\":[" +
                           (kurzer_clip ? x->ordner.clip("c2", 16.0, 4.0, audio, 1000000) : x->ordner.clip("c1", 0.0, 32.0, audio, 1000000)) + "]}";
    if (karte.empty()) {
      x->laden(1, sp, "andreas");
    } else {
      x->ordner.roh(1, "{\"format\":\"cypherdj-arr/2\",\"nr\":1,\"tempo_karte\":" + karte + ",\"spuren\":[" + sp + "]}");
      cdj::ArrLadeErgebnis e = cdj::lade_wiedergabe(x->ordner.pfad, 1, x->cache);
      PRUEF(e.snap != nullptr);
      if (!e.snap) std::printf("load: %s %s\n", e.grund.c_str(), e.meldung.c_str());
      cdj::Befehl b = x->neu(cdj::Befehl::ARR_LADEN, "andreas");
      b.zeiger = e.snap.release();
      b.arr_nr = 1;
      x->sende(b);
    }
    x->zyklen(x->kern->sample() + 4 * N);
  }
  // the Kern samples at which the project beats ps are reached, per beat in the order of the passes: runs until every beat has `wieviele` crossings or max_zyklen cycles
  std::vector<std::vector<int64_t>> messe(const std::vector<double>& ps, size_t wieviele, int max_zyklen) {
    std::vector<std::vector<int64_t>> k(ps.size());
    auto fertig = [&] {
      for (const auto& v : k)
        if (v.size() < wieviele) return false;
      return true;
    };
    for (int i = 0; i < max_zyklen && !fertig(); ++i) {
      const int64_t s = x->kern->sample();
      for (size_t j = 0; j < ps.size(); ++j)
        if (k[j].size() < wieviele)
          if (const int64_t t = kreuzung(s, ps[j]); t >= 0) k[j].push_back(t);
      bis(s + N);
    }
    return k;
  }
  const cdj::Arrangement& arr() const { return x->kern->arrangement(); }
  const cdj::Karte& karte() const { return x->kern->karte(); }
  void bis(int64_t s) { x->zyklen(s); }
  // the start receipt 2 (the transport plays), then the core beat of the origin
  bool starte(int quant, double* urs_beat, double beat = 0.0) {
    const int64_t id = x->start(beat, quant);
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
  // the Kern sample at which project beat p is reached inside the block that starts at s (-1: not inside)
  int64_t kreuzung(int64_t s, double p) const {
    const cdj::Karte& k = karte();
    if (!(arr().projekt_beat_bei(k, s) < p && p <= arr().projekt_beat_bei(k, s + N - 1))) return -1;
    int64_t lo = s, hi = s + N - 1;
    while (lo < hi) {
      const int64_t m = (lo + hi) / 2;
      if (arr().projekt_beat_bei(k, m) >= p) hi = m; else lo = m + 1;
    }
    return lo;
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
  {  // (b) a step up at 16 and back at 24 inside a loop 0..32: the sample distances of the beats 16..17 and 17..18 in three passes
    Aufbau a("test_kern_arr_tempo_karte_b", "{\"basis_bpm\":128,\"punkte\":[[16,140,1],[24,128,1]]}");
    a.x->loop(true, 0.0, 32.0);
    a.x->zyklen(a.x->kern->sample() + 2 * N);
    double urs = 0.0;
    PRUEF(a.starte(2, &urs));
    const std::vector<std::vector<int64_t>> k = a.messe({16.0, 17.0, 18.0}, 3, 20000);
    PRUEF(k[0].size() >= 3 && k[1].size() >= 3 && k[2].size() >= 3);
    if (k[0].size() >= 3 && k[1].size() >= 3 && k[2].size() >= 3) {
      int64_t d1[3], d2[3];
      for (int p = 0; p < 3; ++p) {
        d1[p] = k[1][p] - k[0][p];
        d2[p] = k[2][p] - k[1][p];
        std::printf("b: pass %d: beat 16 at sample %lld, 17 at %lld, 18 at %lld; distance 16..17 %lld, 17..18 %lld\n", p + 1, (long long)k[0][p], (long long)k[1][p],
                    (long long)k[2][p], (long long)d1[p], (long long)d2[p]);
      }
      for (int p = 1; p < 3; ++p) {
        PRUEF(std::llabs(d1[p] - d1[0]) <= 1);
        PRUEF(std::llabs(d2[p] - d2[0]) <= 1);
      }
      PRUEF(std::llabs(d2[0] - std::llround(60.0 / 140.0 * 48000.0)) <= 1);   // one beat at 140 BPM behind the step
    }
    PRUEF(a.x->kern->tempoplan_projekt_abgelehnt() == 0);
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
  {  // (d) the acceptance map played linear against the Karte alone
    Aufbau a("test_kern_arr_tempo_karte_d", "{\"basis_bpm\":128,\"punkte\":[[64,140],[96,100,32],[160,150,16]]}");
    double urs = 0.0;
    PRUEF(a.starte(2, &urs));
    const int64_t start_s = a.arr().zustand(a.karte(), a.x->kern->sample()).ursprung_sample;
    cdj::Karte ref(128.0, 0);
    PRUEF(ref.rampe(64.0, 140.0, 1.0) && ref.rampe(96.0, 100.0, 32.0) && ref.rampe(160.0, 150.0, 16.0));
    const std::vector<double> ps = {2.0, 32.0, 64.0, 64.5, 65.0, 80.0, 112.0, 128.0, 168.0, 200.0};
    const std::vector<std::vector<int64_t>> k = a.messe(ps, 1, 30000);
    int64_t schlimmst = 0;
    for (size_t j = 0; j < ps.size(); ++j) {
      PRUEF(!k[j].empty());
      if (k[j].empty()) continue;
      const int64_t soll = start_s + std::llround(ref.sample_at(ps[j]));
      schlimmst = std::max<int64_t>(schlimmst, std::llabs(k[j][0] - soll));
      std::printf("d: beat %.1f reached at sample %lld, the Karte alone says %lld (off %lld)\n", ps[j], (long long)k[j][0], (long long)soll, (long long)(k[j][0] - soll));
      PRUEF(std::llabs(k[j][0] - soll) <= N);
    }
    std::printf("d: worst deviation %lld samples (limit %d)\n", (long long)schlimmst, N);
    PRUEF(a.x->kern->tempoplan_projekt_abgelehnt() == 0);
  }
  {  // (e) loop end tempo (140) differs from the loop start tempo (128): every later pass ramps back to 128 over its first beat (wave 29 K1), then follows the map
    Aufbau a("test_kern_arr_tempo_karte_e", "{\"basis_bpm\":128,\"punkte\":[[8,140,1]]}");
    a.x->loop(true, 0.0, 32.0);
    a.x->zyklen(a.x->kern->sample() + 2 * N);
    double urs = 0.0;
    PRUEF(a.starte(2, &urs));
    std::vector<std::vector<int64_t>> k(4);
    for (int i = 0; i < 20000 && k[3].size() < 4; ++i) {
      const int64_t s = a.x->kern->sample();
      const double ps[4] = {1.0, 8.0, 9.0, 10.0};
      for (int j = 0; j < 4; ++j)
        if (const int64_t t = a.kreuzung(s, ps[j]); t >= 0) k[j].push_back(t);
      a.bis(s + N);
    }
    for (size_t j = 0; j < k.size(); ++j) {
      std::printf("e: beat index %zu:", j);
      for (int64_t t : k[j]) std::printf(" %lld", (long long)t);
      std::printf("\n");
    }
    // A crossing at the exact buffer edge can be missed for one beat, so pair each beat 9 with the first beat 10 behind it.
    std::vector<int64_t> d910;
    for (int64_t t9 : k[2])
      for (int64_t t10 : k[3])
        if (t10 > t9) { if (t10 - t9 < 60000) d910.push_back(t10 - t9); break; }
    PRUEF(k[0].size() >= 3 && k[1].size() >= 3 && d910.size() >= 3);
    if (k[0].size() >= 3 && k[1].size() >= 3 && d910.size() >= 3) {
      const int64_t vor128 = std::llround(7.0 * 60.0 / 128.0 * 48000.0), vor140 = std::llround(7.0 * 60.0 / 140.0 * 48000.0);
      for (int p = 0; p < 3; ++p)
        std::printf("e: pass %d: beats 1..8 take %lld samples, 9..10 take %lld\n", p + 1, (long long)(k[1][p] - k[0][p]), (long long)d910[p]);
      for (size_t p = 0; p < d910.size(); ++p) std::printf("e: beats 9..10 behind the entry: %lld samples\n", (long long)d910[p]);
      PRUEF(std::llabs((k[1][0] - k[0][0]) - vor128) <= 2);   // pass 1 starts at the base tempo
      (void)vor140;
      PRUEF(std::llabs((k[1][1] - k[0][1]) - vor128) <= 2);   // pass 2: the seam ramp is over before beat 1, so beats 1..8 play at the base tempo again
      PRUEF(std::llabs((k[1][2] - k[0][2]) - vor128) <= 2);
      for (int p = 1; p < 3; ++p) PRUEF(std::llabs(d910[p] - d910[0]) <= 1);   // behind the entry every pass is alike
    }
    PRUEF(a.x->kern->tempoplan_projekt_abgelehnt() == 0);
  }
  {  // (i) the loop seam over bars 15..19 with a step at bar 17 (K1)
    Aufbau a("test_kern_arr_tempo_karte_i", "{\"basis_bpm\":128,\"punkte\":[[64,140,1]]}");
    a.x->loop(true, 56.0, 72.0);
    a.x->zyklen(a.x->kern->sample() + 2 * N);
    double urs = 0.0;
    PRUEF(a.starte(2, &urs, 52.0));
    // beat 56 itself cannot be caught (the project beat jumps onto it at the wrap), so the first beat of a pass is measured as the span 71 -> 57 of the next pass minus
    // the last beat of the previous pass
    const std::vector<double> ps = {57.0, 63.0, 64.0, 65.0, 71.0};
    const std::vector<std::vector<int64_t>> k = a.messe(ps, 4, 80000);
    bool alle = true;
    for (const auto& v : k) alle = alle && v.size() >= 4;
    PRUEF(alle);
    if (alle) {
      const int64_t b128 = std::llround(60.0 / 128.0 * 48000.0), b140 = std::llround(60.0 / 140.0 * 48000.0), rampe_ab = std::llround(60.0 / 134.0 * 48000.0);
      for (int p = 0; p < 3; ++p) {
        const int64_t d1 = k[1][p] - k[0][p], d2 = k[2][p] - k[1][p], d3 = k[3][p] - k[2][p], d4 = k[4][p] - k[3][p];
        const int64_t erste = k[0][p + 1] - k[4][p] - b140;   // the first beat after the wrap, pass p + 2
        std::printf("i: pass %d: 57..63 %lld, 63..64 %lld, 64..65 %lld, 65..71 %lld; first beat of pass %d %lld (128 BPM: %lld, 140 BPM: %lld, ramp 140 to 128: %lld)\n", p + 1,
                    (long long)d1, (long long)d2, (long long)d3, (long long)d4, p + 2, (long long)erste, (long long)b128, (long long)b140, (long long)rampe_ab);
        PRUEF(std::llabs(d1 - 6 * b128) <= 6);
        PRUEF(std::llabs(d2 - b128) <= 2);
        PRUEF(std::llabs(d3 - rampe_ab) <= 2);   // the step itself, a one-beat ramp from 128 to 140
        PRUEF(std::llabs(d4 - 6 * b140) <= 6);
        PRUEF(std::llabs(erste - rampe_ab) <= 3);   // the seam: a one-beat ramp from 140 to 128, not a beat at 140
      }
    }
    PRUEF(a.x->kern->tempoplan_projekt_abgelehnt() == 0);
  }
  {  // (j) when the seam has no ramp
    cdj::ArrSnapshot sn;
    auto lege = [&](double basis, std::vector<std::array<double, 3>> e) {
      sn.tempo_basis = basis;
      sn.n_tempo = static_cast<int>(e.size());
      for (size_t i = 0; i < e.size(); ++i) {
        sn.tempo_beat[i] = e[i][0];
        sn.tempo_bpm[i] = e[i][1];
        sn.tempo_rampe[i] = e[i][2];
      }
    };
    lege(128.0, {{64, 140, 1}});
    PRUEF(cdj::tempo_naht_ziel(sn, 56.0, 72.0) == 128.0);                                // the case of (i)
    PRUEF(cdj::tempo_naht_ziel(sn, 56.0, 60.0) == 0.0);                                  // the same tempo at both ends
    lege(128.0, {{56.5, 140, 1}, {64, 128, 1}});
    PRUEF(cdj::tempo_naht_ziel(sn, 56.0, 72.0) == 0.0);                                  // an entry inside the first beat
    lege(128.0, {{50, 140, 10}, {64, 128, 1}});
    PRUEF(cdj::tempo_naht_ziel(sn, 56.0, 72.0) == 0.0);                                  // an entry in progress at the loop start
    lege(128.0, {{56, 140, 1}});
    PRUEF(cdj::tempo_naht_ziel(sn, 56.0, 72.0) == 0.0);                                  // an entry on the first beat itself
    lege(128.0, {{70, 140, 4}});
    PRUEF(cdj::tempo_naht_ziel(sn, 56.0, 72.0) == 0.0);                                  // an entry over the loop end
    lege(128.0, {{57, 140, 1}});
    PRUEF(cdj::tempo_naht_ziel(sn, 56.0, 72.0) == 128.0);                                // an entry right behind the first beat leaves room
    lege(0.0, {});
    PRUEF(cdj::tempo_naht_ziel(sn, 56.0, 72.0) == 0.0);                                  // no map
  }
  {  // (f) 31 entries over a loop 0..64: nothing is refused over three passes, the passes are alike between the entries
    std::string punkte;
    for (int i = 0; i < 31; ++i) punkte += std::string(i ? "," : "") + "[" + std::to_string(2 * (i + 1)) + "," + (i % 2 ? "100" : "140") + ",1]";
    Aufbau a("test_kern_arr_tempo_karte_f", "{\"basis_bpm\":128,\"punkte\":[" + punkte + "]}");
    a.x->loop(true, 0.0, 64.0);
    a.x->zyklen(a.x->kern->sample() + 2 * N);
    double urs = 0.0;
    PRUEF(a.starte(2, &urs));
    const std::vector<std::vector<int64_t>> k = a.messe({4.0, 30.0, 61.0}, 3, 40000);
    PRUEF(k[0].size() >= 3 && k[1].size() >= 3 && k[2].size() >= 3);
    if (k[0].size() >= 3 && k[1].size() >= 3 && k[2].size() >= 3) {
      for (int p = 0; p < 3; ++p)
        std::printf("f: pass %d: beats 4..30 take %lld samples, 30..61 take %lld\n", p + 1, (long long)(k[1][p] - k[0][p]), (long long)(k[2][p] - k[1][p]));
      for (int p = 1; p < 3; ++p) {
        PRUEF(std::llabs((k[1][p] - k[0][p]) - (k[1][0] - k[0][0])) <= 2);
        PRUEF(std::llabs((k[2][p] - k[1][p]) - (k[2][0] - k[1][0])) <= 2);
      }
    }
    PRUEF(a.x->kern->tempoplan_projekt_abgelehnt() == 0);
    PRUEF(a.karte().anzahl() <= cdj::MAX_SEGMENTE);
  }
  {  // (g) an unwarped clip of 4 beats behind the last ramp: its end (computed once at the voice start) is 4 beats at the tempo of the map there
    Aufbau a("test_kern_arr_tempo_karte_g", "{\"basis_bpm\":128,\"punkte\":[[8,140,1]]}", true);
    double urs = 0.0;
    PRUEF(a.starte(2, &urs));
    const int64_t start_s = a.arr().zustand(a.karte(), a.x->kern->sample()).ursprung_sample;
    cdj::Karte ref(128.0, 0);
    PRUEF(ref.rampe(8.0, 140.0, 1.0));
    const int64_t ein = start_s + std::llround(ref.sample_at(16.0)), aus = start_s + std::llround(ref.sample_at(20.0));
    a.x->lauf(aus + 4 * N);
    const int64_t erst = arr35::Lauf::erster(a.x->pm_l, start_s, aus + 4 * N);
    int64_t zuletzt = -1;
    for (int64_t i = aus + 4 * N - 1; i >= erst && erst >= 0; --i)
      if (a.x->pm_l[static_cast<size_t>(i)] != 0.0f) {
        zuletzt = i;
        break;
      }
    std::printf("g: clip sounds from sample %lld to %lld (%lld samples); the map says it starts at %lld and ends at %lld (%lld samples)\n", (long long)erst, (long long)zuletzt,
                (long long)(zuletzt - erst + 1), (long long)ein, (long long)aus, (long long)(aus - ein));
    PRUEF(erst >= 0 && zuletzt > erst);
    PRUEF(std::llabs((zuletzt - erst + 1) - (aus - ein)) <= 4);   // 4 beats at 140 BPM, not 4 beats at 128 BPM (which would be 90000 samples)
    PRUEF(std::llabs(erst - ein) <= N);
  }
  {  // (h) an export run under a map: accepted, and its window is the map integral of its range
    Aufbau a("test_kern_arr_tempo_karte_h", "{\"basis_bpm\":128,\"punkte\":[[16,140,1],[40,100,8]]}");
    auto job = std::make_unique<cdj::ArrExportLauf>();
    job->von_beat = 4.0;
    job->bis_beat = 60.0;
    cdj::Befehl b = a.x->neu(cdj::Befehl::ARR_EXPORT_LAUF, "andreas");
    b.zeiger = job.get();
    const int64_t id = a.x->sende(b);
    for (int i = 0; i < 40 && !a.x->quittung(id, 1) && !a.x->quittung(id, 6); ++i) a.bis(a.x->kern->sample() + N);
    PRUEF(a.x->quittung(id, 1) && !a.x->quittung(id, 6));
    PRUEF(a.arr().export_laeuft());
    const int64_t start_s = a.arr().zustand(a.karte(), a.x->kern->sample()).ursprung_sample;
    cdj::Karte ref(128.0, 0);   // project beat 4 is the origin: the entries lie 12 and 36 beats behind it
    PRUEF(ref.rampe(12.0, 140.0, 1.0) && ref.rampe(36.0, 100.0, 8.0));
    const int64_t soll = std::llround(ref.sample_at(56.0));
    std::printf("h: window %lld frames, the map integral of the range says %lld; stop at %lld, start %lld, latency %lld\n", (long long)job->frames, (long long)soll,
                (long long)a.arr().stopp_sample(), (long long)start_s, (long long)(job->start_s - start_s));
    PRUEF(std::llabs(job->frames - soll) <= 2);
    PRUEF(a.arr().stopp_sample() == job->start_s + job->frames);   // the transport ends where the window ends
    PRUEF(job->frames != std::llround(56.0 * 60.0 / 128.0 * 48000.0));   // not the constant tempo window
    a.x->stopp(0);
    a.x->zyklen(a.x->kern->sample() + 8 * N);
    PRUEF(!a.arr().export_laeuft());
  }
  PRUEF_ENDE();
}
