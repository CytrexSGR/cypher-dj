// Regler überall, Strang F: Surge-Lanen `geraet.cc<c>` auf Wirt-Spuren des Arrangements.
//   1 Eine Lane geraet.cc103 auf einer Wirt-Spur ohne Noten erscheint als CC 103 (Kanal 1) im MIDI-Strom der Senke.
//   2 Pro Note: der CC mit dem Wert am Beat der Note liegt mindestens ein Quantum (N) vor dem Note-Ein (Kern-Fund Strang H:
//     CC im selben JACK-Quantum wie die Note hört Surge teils erst ein Quantum später). Der letzte CC 103 vor dem Note-Ein trägt
//     den Wert der Note, nicht den des Blocks.
//   3 Der Lader verweigert geraet.cc103 auf einer internen Spur und als relative Lane (Surge-Lanen sind absolut).
#include <algorithm>
#include <cmath>
#include <vector>

#include "arr_run.h"
#include "measure.h"

bool g_waechter = false;

using k35::N;
using k35::SPB;

namespace {
struct Ev {
  int64_t sample;
  uint8_t b[3];
};
std::vector<Ev> sammle(arr35::Lauf& x, int64_t ende) {
  std::vector<Ev> v;
  std::vector<float> rl(N, 0.0f), rr(N, 0.0f);
  while (x.kern->sample() < ende) {
    const int64_t n0 = x.kern->sample();
    x.kern->arr_rueck(1, rl.data(), rr.data());
    x.lauf(n0 + N);
    const cdj::MidiAus& m = x.kern->arr_midi_aus(1);
    for (int i = 0; i < m.n; ++i) v.push_back({n0 + m.ev[i].t, {m.ev[i].b[0], m.ev[i].b[1], m.ev[i].b[2]}});
  }
  std::stable_sort(v.begin(), v.end(), [](const Ev& a, const Ev& b) { return a.sample < b.sample; });
  return v;
}
std::string note(int i, double beat, int ton) {
  return "{\"id\":\"c/n" + std::to_string(i) + "\",\"beat\":" + std::to_string(beat) + ",\"laenge\":0.25,\"ton\":" + std::to_string(ton) + ",\"vel\":90}";
}
}  // namespace

int main() {
  k35::Arbeitsbestand ab("test_kern_arr_wirt_cc");
  const std::string rampe = arrdatei::Ordner::auto_lane({{0.0, 0.0, 0}, {4.0, 1.0, 0}}, "geraet.cc103");
  {  // 1: Block-Rate, keine Noten
    arr35::Lauf x(ab.pfad, "test_kern_arr_wirt_cc_1");
    x.laden(1, "{\"nr\":3,\"art\":\"wirt\",\"slot\":1,\"noten\":[],\"auto\":[" + rampe + "]}", "andreas", true);
    x.loop(true, 0.0, 4.0);
    x.start(0.0, 0);
    const auto v = sammle(x, 4 * SPB);
    int n = 0, hoch = 0;
    for (const Ev& e : v)
      if (e.b[0] == 0xB0 && e.b[1] == 103) { ++n; hoch = std::max<int>(hoch, e.b[2]); }
    PRUEF(n > 10);
    PRUEF(hoch > 100);
  }
  {  // 2: pro Note ein Quantum Vorlauf
    arr35::Lauf x(ab.pfad, "test_kern_arr_wirt_cc_2");
    x.laden(1, "{\"nr\":3,\"art\":\"wirt\",\"slot\":1,\"noten\":[" + note(0, 1.0, 60) + "," + note(1, 2.0, 62) + "," + note(2, 3.0, 64) +
                   "],\"auto\":[" + rampe + "]}", "andreas", true);
    x.loop(true, 0.0, 4.0);
    x.start(0.0, 0);
    const auto v = sammle(x, 4 * SPB + 20 * N);
    const int soll[] = {32, 64, 95};   // 0.25, 0.5, 0.75 * 127
    int gefunden = 0;
    for (const Ev& on : v) {
      if (on.b[0] != 0x90) continue;
      const int k = on.b[1] == 60 ? 0 : on.b[1] == 62 ? 1 : on.b[1] == 64 ? 2 : -1;
      if (k < 0 || gefunden > 2) continue;
      const Ev* cc = nullptr;
      for (const Ev& e : v)
        if (e.b[0] == 0xB0 && e.b[1] == 103 && e.sample <= on.sample) cc = &e;
      PRUEF(cc != nullptr);
      if (!cc) continue;
      PRUEF(std::abs(cc->b[2] - soll[k]) <= 1);
      PRUEF(cc->sample <= on.sample - N);
      std::printf("cc %d: Wert %d, %lld Samples vor der Note\n", k, cc->b[2], static_cast<long long>(on.sample - cc->sample));
      ++gefunden;
    }
    PRUEF(gefunden == 3);
  }
  {  // 3: Lader
    arrdatei::Ordner o("test_kern_arr_wirt_cc_3");
    o.wiedergabe2_auto(7, "{\"nr\":2,\"art\":\"intern\",\"geraet\":\"rb338\",\"parameter\":{},\"noten\":[],\"auto\":[" + rampe + "]}");
    cdj::SpeicherKonto konto(100LL << 20);
    cdj::ArrAudioCache cache(&konto, 50LL << 20, false);
    PRUEF(cdj::lade_wiedergabe(o.pfad, 7, cache).grund == "format");
    const std::string rel = arrdatei::Ordner::auto_lane_rel({{0.0, 0.0, 0}, {4.0, 1.0, 0}}, "geraet.cc103");
    o.wiedergabe2_auto(8, "{\"nr\":3,\"art\":\"wirt\",\"slot\":1,\"noten\":[],\"auto\":[" + rel + "]}");
    PRUEF(cdj::lade_wiedergabe(o.pfad, 8, cache).grund == "format");
  }
  PRUEF_ENDE();
}
