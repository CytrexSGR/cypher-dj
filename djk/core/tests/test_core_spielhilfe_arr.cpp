// Live performance controls on a MIDI-armed project track (Arrangement::live_note): the sustain pedal (CC64) holds the released key of an internal RB-338 track
// until the pedal goes up, and the pitch wheel (0xE0) reaches the host sink of an armed host track, in the same real core and rig as test_kern_live.
//   S1 pedal down, key on and release: the key stays audible and in the live table; the pedal up releases it (bus silent within 100 ms, table 0)
//   S2 a key struck again while held back keeps one table entry and sounds on; one pedal up ends it
//   S3 a lost midi_ein port forgets the pedal: the next key's release goes through
//   W1 an armed host track (slot 1): the wheel goes out as a raw 0xE0 on channel 1, once per cycle with the last value; a track that is not armed gets nothing; an RB-338 track (no pitch) takes the wheel without harm
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <initializer_list>
#include <string>
#include "arr_run.h"
#include "cypherdj/arr_maske.h"

bool g_waechter = false;
using k35::N;
static cdj::ArrMaske<cdj::ARR_SPUREN> spur_maske(std::initializer_list<int> nr) {   // the MIDI arm mask of these tracks (bit = nr - 1)
  cdj::ArrMaske<cdj::ARR_SPUREN> m;
  for (int n : nr) m.setze(n - 1);
  return m;
}

namespace {

const char* RB = "{\"nr\":2,\"art\":\"intern\",\"geraet\":\"rb338\",\"parameter\":{\"cutoff\":0.6,\"resonanz\":0.3},\"noten\":[]}";

float spitze(const std::vector<float>& v, int64_t a, int64_t b) {
  float m = 0.0f;
  for (int64_t i = std::max<int64_t>(a, 0); i < b && i < static_cast<int64_t>(v.size()); ++i) m = std::max(m, std::fabs(v[i]));
  return m;
}

struct Rig {
  arr35::Lauf x;
  cdj::RecMidi* m = cdj::RecMidi::neu();
  bool adoptiert = false;
  Rig(const std::string& ab, const char* name, const char* spuren = RB) : x(ab, name) {
    x.laden(5, spuren);
    x.lauf(12 * N);
    arm();
  }
  void arm() {
    cdj::Befehl b = x.neu(cdj::Befehl::REC_SPUR, "andreas");
    b.nr = 2; b.an = 1; b.deck = 30; b.zeiger = m;
    const int64_t id = x.sende(b);
    x.lauf(x.kern->sample() + 3 * N);
    PRUEF(x.quittung(id, 3) != nullptr && x.kern->aufnahme().midi_maske() == spur_maske({2}));
    adoptiert = true;
  }
  int64_t disarm() {
    cdj::Befehl b = x.neu(cdj::Befehl::REC_SPUR, "andreas");
    b.nr = 2; b.an = 0; b.deck = 30; b.zeiger = nullptr;
    return x.sende(b);
  }
  // the first cycle start at least two cycles ahead
  int64_t voraus() const { return (x.kern->sample() / N + 2) * N; }
  void ein(int64_t s, uint8_t st, uint8_t ton, uint8_t vel) { x.midi_ein_bei(s, st, ton, vel); }
  int live() const { return x.kern->arrangement().live_offene_noten(); }
  void ende() {   // hand the recorder back and free it (the take of a run, if any, is closed as the thread would)
    if (adoptiert) {
      if (m->phase.load() == 2) m->phase.store(3, std::memory_order_release);
      if (x.kern->aufnahme().midi_spur() == m) {
        disarm();
        x.lauf(x.kern->sample() + 3 * N);
      }
    }
    cdj::RecMidi::frei(m);
  }
};

// key held and audible: returns the first sample of the cycle after the trigger window starts
void halten(Rig& r, uint8_t ton, int64_t& ziel) {
  const int64_t basis = r.voraus();
  ziel = basis + 100;
  r.ein(ziel, 0x90, ton, 100);
  r.x.lauf(basis + 4 * N);
  PRUEF(r.live() == 1);
  PRUEF(spitze(r.x.pm_l, ziel, basis + 4 * N) > 0.001f);   // above -60 dBFS
}

// after the trigger: the live table is 0 and the track bus is silent from 100 ms on (a window of 50 ms)
void still(Rig& r, int64_t t, const char* was) {
  r.x.lauf(t + 4800 + 2400 + N);
  const float sp = spitze(r.x.pm_l, t + 4800, t + 4800 + 2400);
  std::printf("%s: live table %d, bus peak in [t + 100 ms, t + 150 ms) %.3g\n", was, r.live(), sp);
  PRUEF(r.live() == 0);
  PRUEF(sp < 1e-4f);
}


// the MIDI messages of host slot 1 (arr_midi_aus) of the cycles up to `bis`
struct Nachricht { int64_t t; uint8_t b[3]; };
std::vector<Nachricht> sammle(Rig& r, int64_t bis) {
  std::vector<Nachricht> v;
  while (r.x.kern->sample() < bis) {
    const int64_t z0 = r.x.kern->sample();
    r.x.lauf(z0 + N);
    const cdj::MidiAus& m = r.x.kern->arr_midi_aus(1);
    for (int i = 0; i < m.n; ++i) v.push_back({z0 + m.ev[i].t, {m.ev[i].b[0], m.ev[i].b[1], m.ev[i].b[2]}});
  }
  return v;
}

int zahl_e0(const std::vector<Nachricht>& v) {
  int n = 0;
  for (const auto& m : v) n += (m.b[0] & 0xf0) == 0xE0;
  return n;
}

}  // namespace

int main() {
  k35::Arbeitsbestand ab("test_kern_spielhilfe_arr");
  {  // S1
    Rig r(ab.pfad, "test_kern_spielhilfe_arr_s1");
    const int64_t basis = r.voraus();
    r.ein(basis + 10, 0xB0, 64, 127);
    r.ein(basis + N + 20, 0x90, 40, 100);
    r.ein(basis + 3 * N + 30, 0x80, 40, 0);   // released with the pedal down
    r.x.lauf(basis + 10 * N);
    PRUEF(r.live() == 1);                      // the table still holds it
    const float klingt = spitze(r.x.pm_l, basis + 8 * N, basis + 10 * N);
    std::printf("S1: bus peak while the pedal holds %.4f, live table %d\n", klingt, r.live());
    PRUEF(klingt > 0.001f);
    const int64_t P = r.voraus() + 40;
    r.ein(P, 0xB0, 64, 0);
    still(r, P, "S1 pedal up");
    r.ende();
  }
  {  // S2
    Rig r(ab.pfad, "test_kern_spielhilfe_arr_s2");
    const int64_t basis = r.voraus();
    r.ein(basis + 10, 0xB0, 64, 127);
    r.ein(basis + N + 20, 0x90, 40, 100);
    r.ein(basis + 3 * N + 30, 0x80, 40, 0);
    r.ein(basis + 5 * N + 30, 0x90, 40, 90);   // again while held back
    r.x.lauf(basis + 9 * N);
    PRUEF(r.live() == 1);
    r.ein(r.voraus() + 5, 0xB0, 64, 0);        // the key is down: the pedal up does not release it
    r.x.lauf(r.x.kern->sample() + 8 * N);
    PRUEF(r.live() == 1 && spitze(r.x.pm_l, r.x.kern->sample() - 4 * N, r.x.kern->sample()) > 0.001f);
    const int64_t t = r.voraus() + 7;
    r.ein(t, 0x80, 40, 0);
    still(r, t, "S2 release after the pedal");
    r.ende();
  }
  {  // S3
    Rig r(ab.pfad, "test_kern_spielhilfe_arr_s3");
    r.x.kern->ein_verbunden(1u << 8);
    r.x.lauf(r.x.kern->sample() + 2 * N);
    const int64_t basis = r.voraus();
    r.ein(basis + 10, 0xB0, 64, 127);
    r.ein(basis + N + 20, 0x90, 40, 100);
    r.ein(basis + 3 * N + 30, 0x80, 40, 0);
    r.x.lauf(basis + 8 * N);
    PRUEF(r.live() == 1);
    r.x.kern->ein_verbunden(0);   // the port went away: everything closes, the pedal is forgotten
    r.x.lauf(r.x.kern->sample() + 3 * N);
    PRUEF(r.live() == 0);
    r.x.kern->ein_verbunden(1u << 8);
    r.x.lauf(r.x.kern->sample() + 2 * N);
    const int64_t z = r.voraus() + 10;
    r.ein(z, 0x90, 42, 100);
    r.ein(z + 3 * N, 0x80, 42, 0);
    still(r, z + 3 * N, "S3 key after the lost port");
    r.ende();
  }
  {  // W1: host track
    const char* WIRT = "{\"nr\":2,\"art\":\"wirt\",\"slot\":1,\"noten\":[]}";
    Rig r(ab.pfad, "test_kern_spielhilfe_arr_w1", WIRT);
    auto v = sammle(r, r.voraus() + 3 * N);
    PRUEF(zahl_e0(v) == 0);   // a wheel that never moved: nothing
    const int64_t basis = r.voraus();
    r.ein(basis + 10, 0xE0, 0x7f, 0x7f);
    v = sammle(r, basis + 4 * N);
    PRUEF(zahl_e0(v) == 1);
    for (const auto& m : v)
      if ((m.b[0] & 0xf0) == 0xE0) PRUEF(m.b[0] == 0xE0 && m.b[1] == 0x7f && m.b[2] == 0x7f);
    const int64_t b2 = r.voraus();
    r.ein(b2 + 10, 0xE0, 0x00, 0x30);    // three in one cycle: the last counts
    r.ein(b2 + 50, 0xE0, 0x10, 0x50);
    r.ein(b2 + 90, 0xE0, 0x00, 0x40);
    v = sammle(r, b2 + 4 * N);
    PRUEF(zahl_e0(v) == 1);
    for (const auto& m : v)
      if ((m.b[0] & 0xf0) == 0xE0) PRUEF(m.b[1] == 0x00 && m.b[2] == 0x40);
    std::printf("W1: host track wheel messages %d\n", zahl_e0(v));
    // a key and a wheel together, pedal untouched: the key still goes through (the wheel is not a key)
    const int64_t b3 = r.voraus();
    r.ein(b3 + 10, 0x90, 60, 100);
    r.ein(b3 + 20, 0xE0, 0x00, 0x20);
    v = sammle(r, b3 + 4 * N);
    int ons = 0;
    for (const auto& m : v) ons += (m.b[0] & 0xf0) == 0x90;
    PRUEF(ons == 1 && zahl_e0(v) == 1);
    r.ein(r.voraus() + 10, 0x80, 60, 0);
    r.x.lauf(r.x.kern->sample() + 4 * N);
    r.ende();
  }
  {  // W1b: an RB-338 track takes the wheel and plays on
    Rig r(ab.pfad, "test_kern_spielhilfe_arr_w1b");
    const int64_t basis = r.voraus();
    r.ein(basis + 10, 0x90, 40, 100);
    r.ein(basis + 2 * N + 10, 0xE0, 0x7f, 0x7f);
    r.x.lauf(basis + 8 * N);
    PRUEF(r.live() == 1 && spitze(r.x.pm_l, basis + 6 * N, basis + 8 * N) > 0.001f);
    const int64_t t = r.voraus() + 20;
    r.ein(t, 0x80, 40, 0);
    still(r, t, "W1b release after a wheel");
    r.ende();
  }
  PRUEF_ENDE();
}
