// Controller grip on a groove machine track (S4), through the whole kern: the stellwerk hand path writes the row spur/<slot>/bk/<k>, the arrangement reports it to the
// Baukasten sink in every block (bk_ueber_*), the track sounds it. The grip on the knob of a machine track must be heard at once and continuously, like the one of a
// project track. This pins the kern side of the controller-lag investigation (the cause was the page numbering the slots differently, see
// djk/ui/tests/project_bk_slot_geparkt.test.mjs): the kern reacts promptly, so a late sound means the row did not reach the track.
//   1 control: a project track on the graph "t" (saw x gate x k1) with one long note; the hand turns k1 up in steps of one window: the master level follows window by window
//   2 a machine track on the same graph, playing a held note of a cell: the level follows as in 1
//   3 the same machine track at slot 19 (behind 18 other bk tracks, in the part of the table appended at the end): as in 2
//   4 the real chain: an endless encoder (absolute CC, one step per CC) through the learn table onto the machine knob: as in 2
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <string>
#include <vector>

#include "arr_run.h"
#include "bk_help.h"

bool g_waechter = false;

using k35::N;
using k35::SPB;
using B = cdj::Befehl;

namespace {

void bk_ordner(arr35::Lauf& x, const char* graph = nullptr) {
  const std::string bk = x.ordner.pfad + "/bk";
  std::filesystem::create_directories(bk);
  std::ofstream(bk + "/t.json") << bkt::G_T;
  if (graph) std::ofstream(bk + "/" + graph + ".json") << bkt::beispiel(graph);
  x.cache.setze_bk_ordner(bk);
  x.cache.setze_bk_leser(x.kern->arr_bk_leser());
}

void lade(arr35::Lauf& x, const std::string& spuren, const char* format) {
  x.ordner.wiedergabe2(1, spuren, "", format);
  cdj::ArrLadeErgebnis le = cdj::lade_wiedergabe(x.ordner.pfad, 1, x.cache);
  PRUEF(le.snap != nullptr);
  if (!le.snap) {
    std::printf("load failed: %s %s\n", le.grund.c_str(), le.meldung.c_str());
    return;
  }
  B lb = x.neu(B::ARR_LADEN, "andreas");
  lb.zeiger = le.snap.release();
  lb.arr_nr = 1;
  x.sende(lb);
}

// RMS of the master over [von, bis)
double rms(const arr35::Lauf& x, int64_t von, int64_t bis) {
  double s = 0.0;
  for (int64_t i = von; i < bis && i < static_cast<int64_t>(x.l.size()); ++i) s += static_cast<double>(x.l[static_cast<size_t>(i)]) * x.l[static_cast<size_t>(i)];
  return std::sqrt(s / static_cast<double>(std::max<int64_t>(1, bis - von)));
}

// brightness of the master over [von, bis): the RMS of the first difference over the RMS (a rising cutoff raises it)
double hell(const arr35::Lauf& x, int64_t von, int64_t bis) {
  double d = 0.0, e = 0.0;
  for (int64_t i = std::max<int64_t>(von, 1); i < bis && i < static_cast<int64_t>(x.l.size()); ++i) {
    const double a = x.l[static_cast<size_t>(i)], b = x.l[static_cast<size_t>(i - 1)];
    d += (a - b) * (a - b);
    e += a * a;
  }
  return e > 1e-12 ? std::sqrt(d / e) : 0.0;
}

// The fader of the sounding track: a centred track is 0 dB in the pan law, so without it the top of the turn drives the master limiter and the level no
// longer follows the knob; 3.01 dB down the master stays under the ceiling.
constexpr float TRACK_DB = -3.0103f;

constexpr int64_t FENSTER = 2 * N;   // 512 samples
constexpr int SCHRITTE = 40;         // grips, one per FENSTER

// turns k1 of the row up from 0.2 to 1.0 in SCHRITTE equal steps, one grip per window starting at `ab`; returns the RMS of each window (shifted by the limiter lead vh)
std::vector<double> drehe(arr35::Lauf& x, const char* pfad, int64_t ab) {
  x.test_hand(pfad, 0.2f, ab - 2 * N);   // the first absolute value only tells the position
  for (int i = 0; i < SCHRITTE; ++i) x.test_hand(pfad, 0.2f + 0.8f * static_cast<float>(i + 1) / SCHRITTE, ab + i * FENSTER);
  x.lauf(ab + (SCHRITTE + 8) * FENSTER);
  std::vector<double> r;
  for (int i = 0; i < SCHRITTE + 4; ++i) r.push_back(rms(x, ab + i * FENSTER + x.vh, ab + (i + 1) * FENSTER + x.vh));
  return r;
}

void zeige(const char* name, const std::vector<double>& r) {
  std::printf("%s:", name);
  for (size_t i = 0; i < r.size(); ++i) std::printf(" %.2e", r[i]);
  std::printf("\n");
}

// the window in which the level, smoothed over 4 windows (the RMS of a single window is noisy), has covered half of its way from the start to the final level
int halb(const std::vector<double>& r) {
  auto glatt = [&](size_t i) {
    double s = 0.0;
    for (size_t k = i; k < i + 4 && k < r.size(); ++k) s += r[k];
    return s / 4.0;
  };
  const double a = glatt(0), z = glatt(SCHRITTE - 4);
  for (size_t i = 0; i < r.size(); ++i)
    if (glatt(i) >= a + 0.5 * (z - a)) return static_cast<int>(i);
  return -1;
}

}  // namespace

int main() {
  k35::Arbeitsbestand ab("test_kern_maschine_griff");
  const int64_t BEGINN = 16 * SPB;
  std::vector<double> r1, r2;
  {  // 1: a project track
    arr35::Lauf x(ab.pfad, "test_kern_maschine_griff_1");
    bk_ordner(x);
    const std::string bk = "{\"nr\":1,\"art\":\"intern\",\"geraet\":\"bk\",\"graph\":\"t\",\"parameter\":{\"k1\":0.5},\"noten\":[{\"id\":\"c1/n1\",\"beat\":0.0,\"laenge\":60.0,\"ton\":45,\"vel\":100}]}";
    lade(x, bk, "cypherdj-arr/2");
    PRUEF(x.kern->regler_setzen("spur/1/fader", TRACK_DB));
    x.lauf(4 * N);
    x.start(0.0, 0);
    x.lauf(BEGINN - 4 * N);
    const int64_t ab_ = x.kern->sample() / N * N + 8 * N;
    r1 = drehe(x, "spur/1/bk/1", ab_);
  }
  auto maschine = [&](int fuell, const char* name) {   // a machine track behind `fuell` other bk tracks: its slot is fuell + 1
    arr35::Lauf x(ab.pfad, name);
    bk_ordner(x);
    const std::string strom = "{\"pass_beats\":32,\"einlauf\":{\"n\":[[0,45,100,1],[31.9,45,0,0]]},\"schleife\":[{\"n\":[[0,45,100,1],[31.9,45,0,0]]}]}";
    std::string mz = "[";
    for (int c = 1; c <= 16; ++c) mz += std::string(c > 1 ? "," : "") + (c == 1 ? strom : std::string("null"));
    mz += "]";
    std::string spuren;
    for (int i = 1; i <= fuell; ++i)
      spuren += "{\"nr\":" + std::to_string(i) + ",\"art\":\"intern\",\"geraet\":\"bk\",\"graph\":\"t\",\"parameter\":{\"k1\":0.5},\"noten\":[]},";
    spuren += "{\"nr\":" + std::to_string(fuell + 1) + ",\"art\":\"intern\",\"id\":\"m1\",\"geraet\":\"bk\",\"graph\":\"t\",\"parameter\":{\"k1\":0.5},\"noten\":[],\"maschine\":1,\"mzellen\":" + mz + "}";
    lade(x, spuren, "cypherdj-arr/4");
    PRUEF(x.kern->regler_setzen(("spur/" + std::to_string(fuell + 1) + "/fader").c_str(), TRACK_DB));
    x.lauf(4 * N);
    B b = x.neu(B::ARR_ZELLE_START, "andreas");
    std::snprintf(b.pfad, sizeof b.pfad, "%s", "m1");
    b.nr = 1;
    b.ab_beat = 4.0;
    x.sende(b);
    x.lauf(BEGINN);
    const int64_t ab_ = x.kern->sample() / N * N + 8 * N;
    return drehe(x, ("spur/" + std::to_string(fuell + 1) + "/bk/1").c_str(), ab_);
  };
  r2 = maschine(0, "test_kern_maschine_griff_2");
  std::vector<double> r4 = maschine(18, "test_kern_maschine_griff_4");   // slot 19, in the part of the table appended at the end
  std::vector<double> r5;
  {  // 5: the real chain: an endless encoder (CC 13, absolute values, one step per CC) through the learn table onto the machine knob
    arr35::Lauf x(ab.pfad, "test_kern_maschine_griff_5");
    bk_ordner(x);
    const std::string mapping = ab.pfad + "/lern5.json";
    std::ofstream(mapping) << "{\"version\":1,\"geraet\":\"lernen\",\"quelle_port\":\"midi_ein_1\",\"eintraege\":[{\"nachricht\":{\"typ\":\"cc\",\"kanal\":16,\"nr\":13},\"ziel\":\"spur/1/bk/1\",\"art\":\"absolut\",\"endlos\":true}]}";
    PRUEF(x.lern_laden(mapping.c_str()));
    const std::string strom = "{\"pass_beats\":32,\"einlauf\":{\"n\":[[0,45,100,1],[31.9,45,0,0]]},\"schleife\":[{\"n\":[[0,45,100,1],[31.9,45,0,0]]}]}";
    std::string mz = "[";
    for (int c = 1; c <= 16; ++c) mz += std::string(c > 1 ? "," : "") + (c == 1 ? strom : std::string("null"));
    mz += "]";
    const std::string spur = "{\"nr\":1,\"art\":\"intern\",\"id\":\"m1\",\"geraet\":\"bk\",\"graph\":\"t\",\"parameter\":{\"k1\":0.5},\"noten\":[],\"maschine\":1,\"mzellen\":" + mz + "}";
    lade(x, spur, "cypherdj-arr/4");
    PRUEF(x.kern->regler_setzen("spur/1/fader", TRACK_DB));
    x.lauf(4 * N);
    B b = x.neu(B::ARR_ZELLE_START, "andreas");
    std::snprintf(b.pfad, sizeof b.pfad, "%s", "m1");
    b.nr = 1;
    b.ab_beat = 4.0;
    x.sende(b);
    x.lauf(BEGINN);
    const int64_t ab_ = x.kern->sample() / N * N + 8 * N;
    x.midi_ein_bei(ab_ - 2 * N, 0xBF, 13, 40);   // the first value only tells the position
    for (int i = 0; i < SCHRITTE; ++i) x.midi_ein_bei(ab_ + i * FENSTER, 0xBF, 13, static_cast<uint8_t>(41 + i * 2));   // two steps per window: 0.5 -> ~1.0
    x.lauf(ab_ + (SCHRITTE + 8) * FENSTER);
    for (int i = 0; i < SCHRITTE + 4; ++i) r5.push_back(rms(x, ab_ + i * FENSTER + x.vh, ab_ + (i + 1) * FENSTER + x.vh));
  }
  zeige("project track", r1);
  zeige("machine track", r2);
  zeige("machine slot 19", r4);
  zeige("endless chain", r5);
  const int h1 = halb(r1);
  std::printf("half level reached in window: project %d, machine %d, slot 19 %d, endless %d (of %d)\n", h1, halb(r2), halb(r4), halb(r5), SCHRITTE);
  PRUEF(h1 >= 0);
  for (const std::vector<double>* r : {&r1, &r2, &r4, &r5}) {
    PRUEF((*r).front() > 1e-4);                    // it sounds before the grip (positive control)
    PRUEF((*r)[SCHRITTE - 1] > 1.5 * (*r).front());   // the grip is heard
    const int h = halb(*r);
    PRUEF(h >= 0 && h <= h1 + 3);                  // as promptly as the project track, window by window
    PRUEF(h <= 3 * SCHRITTE / 4);                  // and not only after the grip is over
  }
  PRUEF_ENDE();
  return 0;
}
