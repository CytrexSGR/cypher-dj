// Time signature phase 2, T3: the hand deck start with quant takt counts the clock bar in n beats when no other deck plays (INTERFACES §4.2 /k/taktart).
// With a reference deck the bar phase is the material bar phase (mod 4 of the track beats) and stays as it is. Mutation: HAND_TAKT_VIER turns case 1 red.
#include <cmath>

#include "core35.h"

bool g_waechter = false;

using namespace k35;

namespace {

constexpr const char* SYNC_MAPPING = "core/tests/hand/mappings/sync_takt.json";
const char* MIDS[4] = {"d0c0000000000035", "d1c0000000000035", "d2c0000000000035", "d3c0000000000035"};  // erste_eins 0..3

void druck(Lauf& x, int64_t s, int kanal, int nr) {
  x.midi_bei(s, static_cast<uint8_t>(0x90 | (kanal - 1)), static_cast<uint8_t>(nr), 127);
}

double bar_phase(const Lauf& x, int deck, int64_t s) {
  const cdj::Deck& d = x.kern->deck(deck);
  const double p = std::fmod(d.quell_beat_bei(s) - d.material()->erste_eins_quell_beat, 4.0);
  return p < 0 ? p + 4.0 : p;
}

double versatz(const Lauf& x) {   // bar offset of deck 2 against deck 1 in [-2, 2) beats (0: the downbeats meet)
  const int64_t s = x.kern->sample();
  double v = std::fmod(bar_phase(x, 2, s) - bar_phase(x, 1, s), 4.0);
  if (v < -2.0) v += 4.0;
  if (v >= 2.0) v -= 4.0;
  return v;
}

double start_beat(const Lauf& x, int deck) { return static_cast<double>(x.kern->deck(deck).anker_s()) / SPB; }

void bereit(Lauf& x, int takt_beats) {
  x.laden(1, MIDS[0]);
  x.laden(2, MIDS[2]);
  x.zyklen(10 * N);
  PRUEF(x.kern->deck(1).geladen() && x.kern->deck(2).geladen());
  x.teil("deck/1/fader", -10.0f, 1.0, 0.0);
  x.teil("deck/2/fader", -10.0f, 1.0, 0.0);
  if (takt_beats != 4) {
    cdj::Befehl b = x.neu(cdj::Befehl::TAKTART, "andreas");
    b.nr = takt_beats;
    x.sende(b);
  }
  x.zyklen(3 * SPB);
}

}  // namespace

int main() {
  const std::string ab_pfad = "test_kern_hand_taktart";
  Arbeitsbestand ab(ab_pfad.c_str());
  for (int e = 0; e < 4; ++e) traeger(ab.pfad, MIDS[e], ("--erste-eins " + std::to_string(e)).c_str());

  {  // 1) no other deck, 3/4: deck 2 PLAY with quant takt at clock beat 7.2 starts on beat 9 (4/4: 8)
    Lauf x(ab.pfad, SYNC_MAPPING);
    bereit(x, 3);
    druck(x, static_cast<int64_t>(7.2 * SPB), 2, 46);
    x.zyklen(14 * SPB);
    PRUEF(x.kern->deck(2).laeuft());
    PRUEF_NAH(start_beat(x, 2), 9.0, 0.001);
  }
  {  // 2) negative control: the same in 4/4 starts on beat 8
    Lauf x(ab.pfad, SYNC_MAPPING);
    bereit(x, 4);
    druck(x, static_cast<int64_t>(7.2 * SPB), 2, 46);
    x.zyklen(14 * SPB);
    PRUEF(x.kern->deck(2).laeuft());
    PRUEF_NAH(start_beat(x, 2), 8.0, 0.001);
  }
  {  // 3) with a reference deck in 3/4: the bar phase follows the deck (mod 4 of the material), the start is never before the press
    Lauf x(ab.pfad, SYNC_MAPPING);
    bereit(x, 3);
    druck(x, 10 * SPB + 6750, 1, 44);
    druck(x, 16 * SPB + 100, 2, 46);
    x.zyklen(26 * SPB);
    PRUEF(x.kern->deck(1).laeuft() && x.kern->deck(2).laeuft());
    PRUEF_NAH(versatz(x), 0.0, 0.01);
    PRUEF(start_beat(x, 2) >= 16.0);
  }
  PRUEF_ENDE();
}
