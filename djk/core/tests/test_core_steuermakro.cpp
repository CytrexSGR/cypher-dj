// Control macros task 5 (§7.2 steuermakro/<n>): one learn entry carries up to 8 core rows, each with its own range (von/bis). A CC on it is
// buffered per cycle (a turning knob coalesces to its last value and sample) and fanned out at the end of the cycle into one hand griff per
// target; the stellwerk then treats every target as a grip of the human hand (first value primes, scaled takeover, signalbox/src/hand.cpp).
//   a) CC 64 primes, CC 127 moves deck/1/filter to 0.8 and deck/1/send/1 to -6 dB, CC 0 to 0 and -60 dB
//   b) ten CCs on the macro in one cycle give one fan-out with the last value: two griffs, not twenty
//   c) an inverted target (von 1, bis 0): CC 0 goes to 1, CC 127 to 0
//   d) 17 different macros in one cycle: 16 fan out, makro_verworfen() == 1
//   e) a plain deck/2/fader entry in the same file keeps working
#include <cmath>
#include <string>

#include "core35.h"

bool g_waechter = false;   // core35.h expects the allocation guard flag; this test does not count allocations

using namespace k35;

namespace {

// A learn table (geraet "lernen") from JSON text into slot 1 (midi_ein_1).
bool tabelle(Lauf& x, const std::string& eintraege) {
  const std::string t = std::string("{\"version\":1,\"geraet\":\"lernen\",\"quelle_port\":\"midi_ein_1\",\"eintraege\":[") + eintraege + "]}";
  hand::Fehler f{};
  *x.lern = hand::Mapping{};
  const bool ok = hand::lade(t.c_str(), x.kern->stellwerk().tabelle(), x.lern.get(), &f);
  if (!ok) std::fprintf(stderr, "learn mapping: %s\n", f.text);
  PRUEF(ok);
  if (ok) x.kern->setze_lern_mapping(x.lern.get());
  return ok;
}

std::string ziel(const char* pfad, double von, double bis) {
  char b[128];
  std::snprintf(b, sizeof b, "{\"ziel\":\"%s\",\"von\":%g,\"bis\":%g}", pfad, von, bis);
  return b;
}

std::string makro(int nr, int n, const std::string& ziele) {
  return "{\"nachricht\":{\"typ\":\"cc\",\"kanal\":1,\"nr\":" + std::to_string(nr) + "},\"ziel\":\"steuermakro/" + std::to_string(n) +
         "\",\"art\":\"absolut\",\"ziele\":[" + ziele + "]}";
}

std::string cc(int nr, const char* pfad) {
  return "{\"nachricht\":{\"typ\":\"cc\",\"kanal\":1,\"nr\":" + std::to_string(nr) + "},\"ziel\":\"" + pfad + "\",\"art\":\"absolut\"}";
}

float wert(Lauf& x, const char* pfad) {
  const int r = x.kern->stellwerk().tabelle().suche(pfad);
  PRUEF(r >= 0);
  return r >= 0 ? x.kern->stellwerk().wert(r) : -1000.0f;
}

const std::string FILTER_HALL = makro(21, 1, ziel("deck/1/filter", 0, 0.8) + "," + ziel("deck/1/send/1", -60, -6));

}  // namespace

int main() {
  Arbeitsbestand ab("test_kern_steuermakro");
  {  // a) + e)
    Lauf x(ab.pfad, nullptr);
    PRUEF(tabelle(x, FILTER_HALL + "," + cc(7, "deck/2/fader")));
    x.kern->midi_ein_extern(true);
    x.zyklen(2 * N);
    const int64_t Z = (x.kern->sample() / N + 3) * N;
    x.midi_ein_bei(Z + 5, 0xB0, 21, 64);         // primes both rows
    x.midi_ein_bei(Z + 4 * N + 9, 0xB0, 21, 127);
    x.zyklen(Z + 4 * N + SPB);                    // the ramps (20 ms filter, 10 ms send) are long over
    const float f1 = wert(x, "deck/1/filter"), s1 = wert(x, "deck/1/send/1");
    PRUEF(std::fabs(f1 - 0.8f) < 1e-5f);
    PRUEF(std::fabs(s1 - -6.0f) < 1e-4f);
    const int64_t Y = (x.kern->sample() / N + 2) * N;
    x.midi_ein_bei(Y + 3, 0xB0, 21, 0);
    x.zyklen(Y + SPB);
    const float f0 = wert(x, "deck/1/filter"), s0 = wert(x, "deck/1/send/1");
    PRUEF(std::fabs(f0) < 1e-5f);
    PRUEF(std::fabs(s0 - -60.0f) < 1e-4f);
    PRUEF(x.kern->makro_verworfen() == 0);
    // e) the plain fader entry next to the macro: prime, then full up
    const int64_t W = (x.kern->sample() / N + 2) * N;
    x.midi_ein_bei(W + 1, 0xB0, 7, 64);
    x.midi_ein_bei(W + 2 * N + 1, 0xB0, 7, 127);
    x.zyklen(W + 2 * N + SPB);
    const float fd = wert(x, "deck/2/fader");
    PRUEF(std::fabs(fd) < 1e-4f);
    std::printf("a: CC 127 -> filter %.6f send %.4f; CC 0 -> filter %.6f send %.4f; e: deck/2/fader %.4f\n", f1, s1, f0, s0, fd);
  }
  {  // b) ten CCs in one cycle: one fan-out with the last value
    Lauf x(ab.pfad, nullptr);
    PRUEF(tabelle(x, FILTER_HALL));
    x.kern->midi_ein_extern(true);
    x.zyklen(2 * N);
    const int64_t Z = (x.kern->sample() / N + 3) * N;
    x.midi_ein_bei(Z + 5, 0xB0, 21, 64);   // primes
    x.zyklen(Z + 2 * N);
    const uint64_t g0 = x.kern->makro_griffe();
    PRUEF(g0 == 2);
    const int64_t Y = Z + 3 * N;
    for (int i = 0; i < 10; ++i) x.midi_ein_bei(Y + 2 + 10 * i, 0xB0, 21, static_cast<uint8_t>(30 + 10 * i));   // last value 120
    x.zyklen(Y + N);
    const uint64_t g1 = x.kern->makro_griffe() - g0;
    PRUEF(g1 == 2);
    x.zyklen(Y + SPB);
    // scaled takeover from the primed position 64 to 120: u = (120/127 - 64/127) / (1 - 64/127)
    const double p = 120.0 / 127.0, b = 64.0 / 127.0, u = (p - b) / (1.0 - b);
    const float f = wert(x, "deck/1/filter");
    PRUEF(std::fabs(f - static_cast<float>(0.8 * u)) < 1e-4f);
    PRUEF(x.kern->makro_verworfen() == 0);
    std::printf("b: ten CCs -> %llu griffs, filter %.6f (expected %.6f)\n", (unsigned long long)g1, f, 0.8 * u);
  }
  {  // c) inverted target
    Lauf x(ab.pfad, nullptr);
    PRUEF(tabelle(x, makro(22, 3, ziel("deck/2/filter", 1, 0))));
    x.kern->midi_ein_extern(true);
    x.zyklen(2 * N);
    const int64_t Z = (x.kern->sample() / N + 3) * N;
    x.midi_ein_bei(Z + 5, 0xB0, 22, 64);   // primes
    x.midi_ein_bei(Z + 2 * N + 5, 0xB0, 22, 0);
    x.zyklen(Z + 2 * N + SPB);
    const float bei0 = wert(x, "deck/2/filter");
    PRUEF(std::fabs(bei0 - 1.0f) < 1e-5f);
    const int64_t Y = (x.kern->sample() / N + 2) * N;
    x.midi_ein_bei(Y + 5, 0xB0, 22, 127);
    x.zyklen(Y + SPB);
    const float bei127 = wert(x, "deck/2/filter");
    PRUEF(std::fabs(bei127) < 1e-5f);
    std::printf("c: inverted, CC 0 -> %.6f, CC 127 -> %.6f\n", bei0, bei127);
  }
  {  // d) 17 macros in one cycle: 16 run, one dropped and counted
    Lauf x(ab.pfad, nullptr);
    std::string t;
    for (int i = 0; i < 17; ++i) t += (i ? "," : "") + makro(30 + i, 1 + i, ziel("deck/1/komp/mix", 0, 1));
    PRUEF(tabelle(x, t));
    x.kern->midi_ein_extern(true);
    x.zyklen(2 * N);
    const int64_t Z = (x.kern->sample() / N + 3) * N;
    for (int i = 0; i < 17; ++i) x.midi_ein_bei(Z + 10 + i, 0xB0, static_cast<uint8_t>(30 + i), 64);
    x.midi_ein_bei(Z + 40, 0xB0, 30, 70);   // the first macro again: coalesced into its slot, not dropped
    x.zyklen(Z + 2 * N);
    PRUEF(x.kern->makro_griffe() == 16);
    PRUEF(x.kern->makro_verworfen() == 1);
    std::printf("d: %llu griffs, makro_verworfen %llu\n", (unsigned long long)x.kern->makro_griffe(),
                (unsigned long long)x.kern->makro_verworfen());
  }
  PRUEF_ENDE();
}
