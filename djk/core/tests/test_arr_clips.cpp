// D1 K1 Slice 5: Audio-Clip-Stimmen des Moduls Arrangement (Spec D1 2.2, A2, A5). Einsatz sample-genau (±0), Offset,
// Gain, Ein-/Ausblende des Clips, Einstieg mitten im Clip mit 32-Sample-Einblende, Kurzblende an der Naht (endet auf
// dem Naht-Sample), Kurzblende beim Stopp (beginnt auf dem Stopp-Sample), Tausch (unverändert ohne Blende, geändert
// mit Ausklang), Pool-Grenze. Centre pan: factor 1 (balance law, 0 dB).
// Mutationen: ARR_CLIP_BLOCKANFANG (Fall 1), ARR_EINSTIEG_OHNE_RAMPE (Fall 4), ARR_NAHT_HART (Fall 6),
// ARR_TAUSCH_OHNE_BINDUNG (Fall 8) machen den Test rot.
#include "arr_build.h"
#include "check.h"

using namespace arrtest;
using cdj::ArrArt;

static constexpr int64_t V = 537;
static const double MITTE = 1.0;   // the track strip at centre pan: 0 dB (balance law)

int main() {
  {  // 1: zwei Impuls-Clips auf Beat 0 und 1, Start sofort bei 0: Einsätze 793 und 23 293, sonst Stille
    Treiber t;
    auto a = Audio::impuls(1000);
    t.laden(Bau().spur(1, ArrArt::audio).clip(1, "c1", 0.0, 0.5, &a->a).clip(1, "c2", 1.0, 0.5, &a->a).fertig());
    t.arr.start(0.0, 0, false, 0, V, 256, t.k);
    t.lauf(50000);
    const auto h = t.treffer(0, 50000);
    PRUEF(h.size() == 2 && h[0] == 793 && h[1] == 793 + SPB);
    PRUEF_NAH(t.l[793], MITTE, 1e-6);
    PRUEF_NAH(t.r[793 + SPB], MITTE, 1e-6);
  }
  {  // 2: offset_frames 1000 einer Rampe: am Einsatz Quellframe 1000, danach 1001
    Treiber t;
    auto a = Audio::rampe(5000);
    t.laden(Bau().spur(1, ArrArt::audio).clip(1, "c1", 0.0, 0.1, &a->a, 1000).fertig());
    t.arr.start(0.0, 0, false, 0, V, 256, t.k);
    t.lauf(4096);
    PRUEF_NAH(t.l[793], 1000.0 * MITTE, 1e-2);
    PRUEF_NAH(t.l[794], 1001.0 * MITTE, 1e-2);
    PRUEF_NAH(t.l[792], 0.0, 0.0);
  }
  {  // 3: Clip-Gain −6 dB
    Treiber t;
    auto a = Audio::impuls(1000);
    t.laden(Bau().spur(1, ArrArt::audio).clip(1, "c1", 0.0, 0.5, &a->a, 0, 0.5011872f).fertig());
    t.arr.start(0.0, 0, false, 0, V, 256, t.k);
    t.lauf(2048);
    PRUEF_NAH(t.l[793], 0.5011872 * MITTE, 1e-6);
  }
  {  // 4: Start auf Beat 1 mitten im Clip 0..4 einer Rampe: Quellframe 22 500 bei 793, 32 Samples Einblende
    Treiber t;
    auto a = Audio::rampe(200000);
    t.laden(Bau().spur(1, ArrArt::audio).clip(1, "c1", 0.0, 4.0, &a->a).fertig());
    t.arr.start(1.0, 0, false, 0, V, 256, t.k);
    t.lauf(2048);
    PRUEF_NAH(t.l[793], 0.0, 0.0);
    PRUEF_NAH(t.l[793 + 16], (22500.0 + 16) * 0.5 * MITTE, 1e-1);
    PRUEF_NAH(t.l[793 + 32], (22500.0 + 32) * MITTE, 1e-1);
  }
  {  // 5: Clip 0..2 mit Ein- und Ausblende je 0,5 Beat (11 250 Samples), Gleichwert 0,5
    Treiber t;
    auto a = Audio::gleich(200000);
    t.laden(Bau().spur(1, ArrArt::audio).clip(1, "c1", 0.0, 2.0, &a->a, 0, 1.0f, 0.5, 0.5).fertig());
    t.arr.start(0.0, 0, false, 0, V, 256, t.k);
    t.lauf(50000);
    PRUEF_NAH(t.l[793], 0.0, 0.0);
    PRUEF_NAH(t.l[793 + 5625], 0.25 * MITTE, 1e-6);
    PRUEF_NAH(t.l[793 + 11250], 0.5 * MITTE, 1e-6);
    PRUEF_NAH(t.l[45793 - 5625], 0.25 * MITTE, 1e-6);
    PRUEF_NAH(t.l[45792], 0.5 / 11250.0 * MITTE, 1e-7);
    PRUEF_NAH(t.l[45793], 0.0, 0.0);
  }
  {  // 6: Naht bei 180 000 (Loop 0..4 ab Takt): letzte 96 Samples blenden aus, der neue Durchlauf setzt voll ein
    Treiber t;
    auto a = Audio::gleich(400000);
    t.laden(Bau().spur(1, ArrArt::audio).clip(1, "c1", 0.0, 4.0, &a->a).fertig());
    t.arr.loop(true, 0.0, 4.0, t.s, t.k);
    t.arr.start(0.0, 2, false, 0, V, 256, t.k);
    t.lauf(181000);
    PRUEF_NAH(t.l[179904], 0.5 * MITTE, 1e-6);
    PRUEF_NAH(t.l[179952], 0.5 * 48.0 / 96.0 * MITTE, 1e-6);
    PRUEF_NAH(t.l[179999], 0.5 / 96.0 * MITTE, 1e-6);
    PRUEF_NAH(t.l[180000], 0.5 * MITTE, 1e-6);
    PRUEF(t.arr.stimmen() == 1);
  }
  {  // 7: Stopp auf den nächsten Beat (112 500): Kurzblende beginnt dort, nach 96 Samples still
    Treiber t;
    auto a = Audio::gleich(400000);
    t.laden(Bau().spur(1, ArrArt::audio).clip(1, "c1", 0.0, 8.0, &a->a).fertig());
    t.arr.start(0.0, 2, false, 0, V, 256, t.k);
    t.lauf(99840);
    t.arr.stopp(1, t.s, t.k);
    t.lauf(120000);
    PRUEF_NAH(t.l[112499], 0.5 * MITTE, 1e-6);
    PRUEF_NAH(t.l[112548], 0.5 * 48.0 / 96.0 * MITTE, 1e-6);
    PRUEF_NAH(t.l[112595], 0.5 / 96.0 * MITTE, 1e-6);
    PRUEF_NAH(t.l[112596], 0.0, 0.0);
    PRUEF(t.arr.stimmen() == 0);
  }
  {  // 8: Tausch bei 99 840: unverändert spielt ohne Blende weiter; verschoben klingt 96 Samples aus
    for (int geaendert = 0; geaendert < 2; ++geaendert) {
      Treiber t;
      auto a = Audio::gleich(400000);
      t.laden(Bau().spur(1, ArrArt::audio).clip(1, "c1", 0.0, 8.0, &a->a).fertig());
      t.arr.start(0.0, 2, false, 0, V, 256, t.k);
      t.lauf(99840);
      t.laden(Bau(2).spur(1, ArrArt::audio).clip(1, "c1", geaendert ? 0.5 : 0.0, 8.0, &a->a).fertig());
      t.lauf(102000);
      if (!geaendert) {
        for (int64_t i = 99840; i < 99936; ++i) PRUEF_NAH(t.l[i], 0.5 * MITTE, 1e-6);
        PRUEF(t.arr.stimmen() == 1);
      } else {
        PRUEF_NAH(t.l[99840], 0.5 * MITTE, 1e-6);
        PRUEF_NAH(t.l[99887], 0.5 * 49.0 / 96.0 * MITTE, 1e-6);
        PRUEF_NAH(t.l[99936], 0.0, 0.0);              // neue Lage beginnt erst bei Beat 0,5 = 101 250
        PRUEF_NAH(t.l[101250], 0.5 * MITTE, 1e-6);
      }
    }
  }
  {  // 9: Pool-Grenze (E3: ARR_SPUREN audio tracks with 8 simultaneous clips each = ARR_STIMMEN, 1024 at 128 tracks, nothing is lost).
     // Gegenprobe: mehr Clips als der Pool -> ARR_STIMMEN Stimmen, genau so viele gezählt verloren wie überzählig (1 und 3: ein
     // Zähler, der bei jedem Verlust auf 1 setzt statt zu zählen, fiele bei 3 auf).
    for (const int mehr : {0, 1, 3}) {
      Treiber t;
      auto a = Audio::gleich(100000);
      Bau b;
      for (int n = 1; n <= cdj::ARR_SPUREN; ++n) {
        b.spur(n, ArrArt::audio);
        for (int i = 0; i < 8; ++i) b.clip(n, ("c" + std::to_string(n) + "_" + std::to_string(i)).c_str(), 0.0, 1.0, &a->a);
      }
      for (int k = 0; k < mehr; ++k) b.clip(1, ("c_zuviel" + std::to_string(k)).c_str(), 0.0, 1.0, &a->a);
      t.laden(b.fertig());
      t.arr.start(0.0, 0, false, 0, V, 256, t.k);
      t.lauf(1024);
      PRUEF(cdj::ARR_STIMMEN == 8 * cdj::ARR_SPUREN);
      PRUEF(t.arr.stimmen() == cdj::ARR_STIMMEN);
      PRUEF(t.arr.stimmen_verloren() == static_cast<uint64_t>(mehr));
    }
  }
  {  // 10: Negativ-Kontrolle: Clip hinter der Loop-Klammer klingt nie
    Treiber t;
    auto a = Audio::impuls(1000);
    t.laden(Bau().spur(1, ArrArt::audio).clip(1, "c1", 4.0, 0.5, &a->a).fertig());
    t.arr.loop(true, 0.0, 4.0, t.s, t.k);
    t.arr.start(0.0, 2, false, 0, V, 256, t.k);
    t.lauf(400000);
    PRUEF(t.treffer(0, 400000).empty());
  }
  // an unwarped clip under a live tempo change still ends on its end beat, not on the end sample of the old tempo
  for (double bpm : {160.0, 100.0}) {
    Treiber t;
    auto a = Audio::gleich(400000);
    t.arr.setze_karten_generation(&t.gen);
    t.laden(Bau().spur(1, ArrArt::audio).clip(1, "c1", 0.0, 4.0, &a->a).fertig());
    t.arr.start(0.0, 0, false, 0, V, 256, t.k);
    const double ursprung = t.k.beat_at(793.0);
    t.lauf(SPB);
    PRUEF(t.k.rampe(1.5, bpm, 0.25));
    ++t.gen;
    const int64_t E = std::llround(t.k.sample_at(ursprung + 4.0));
    t.lauf(E + 4096);
    std::printf("unwarped clip at %.0f BPM: end beat at sample %lld, level before %.3f, after %.3f\n", bpm, static_cast<long long>(E), t.l[static_cast<size_t>(E - 100)],
                t.l[static_cast<size_t>(E + 100)]);
    PRUEF_NAH(t.l[static_cast<size_t>(E - 100)], 0.5 * MITTE, 1e-3);
    PRUEF_NAH(t.l[static_cast<size_t>(E + 100)], 0.0, 1e-6);
  }
  PRUEF_ENDE();
}
