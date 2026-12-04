// Plan 2 task 5 (§5.8 /e/note) at the kern: every 3-byte note on/off of a midi_ein port is reported as Ereignis NOTE (deck = quelle 1..8, teil = ton,
// status = vel, sample = cycle start + JACK offset, beat = clock beat at that sample), whether or not a track is armed.
// sample = cycle start + JACK offset, beat = clock beat at that sample), whether or not a track is armed.
//   1) on (0x90, 60, 100) and off (0x80, 60, 0) in one cycle at offset 17: two events, quelle 1, vel 100 then 0, the sample of the live note,
//      the beat of that sample
//   2) 0x90 with velocity 0 is an off; the second port is quelle 2
//   3) a CC gives no event
//   4) with the sustain pedal down an off is reported at the key release (the played key), the offs the pedal lets go later are not reported again
//   5) a note the learn table maps as a button is reported as well
//   6) a port that goes away while a key is held: an off event for that key (and none for a key already released)
#include <cmath>

#include "core35.h"

bool g_waechter = false;   // core35.h expects the allocation guard flag; this test does not count allocations

using namespace k35;

namespace {
std::vector<cdj::Ereignis> noten(const Lauf& x) { return x.alle(cdj::Ereignis::NOTE); }
}  // namespace

int main() {
  Arbeitsbestand ab("test_kern_note_ereignis");
  {  // 1) + 2) + 3)
    Lauf x(ab.pfad, nullptr);
    x.kern->midi_ein_extern(true);
    x.zyklen(2 * N);
    const int64_t Z = (x.kern->sample() / N + 3) * N;   // start of a later cycle
    x.midi_ein_bei(Z + 17, 0x90, 60, 100);
    x.midi_ein_bei(Z + 17, 0x80, 60, 0);
    x.zyklen(Z + 2 * N);
    auto v = noten(x);
    PRUEF(v.size() == 2);
    if (v.size() == 2) {
      PRUEF(v[0].deck == 1 && v[0].teil == 60 && v[0].status == 100 && v[0].sample == Z + 17);
      PRUEF(v[1].deck == 1 && v[1].teil == 60 && v[1].status == 0 && v[1].sample == Z + 17);
      PRUEF(std::fabs(v[0].beat - static_cast<double>(Z + 17) / SPB) < 1e-6 && v[1].beat == v[0].beat);
    }
    x.midi_ein_bei(Z + 3 * N + 5, 0x90, 61, 0, 1);   // on with velocity 0 on the second port
    x.midi_ein_bei(Z + 3 * N + 9, 0xB0, 1, 64);      // mod wheel: no note
    x.zyklen(Z + 5 * N);
    v = noten(x);
    PRUEF(v.size() == 3);
    if (v.size() == 3) PRUEF(v[2].deck == 2 && v[2].teil == 61 && v[2].status == 0 && v[2].sample == Z + 3 * N + 5);
  }
  {  // 4) pedal
    Lauf x(ab.pfad, nullptr);
    x.kern->midi_ein_extern(true);
    x.zyklen(2 * N);
    x.midi_ein_bei(4 * N + 10, 0xB0, 64, 127);
    x.midi_ein_bei(5 * N + 20, 0x90, 60, 100);
    x.midi_ein_bei(6 * N + 30, 0x80, 60, 0);   // released while the pedal holds the sound
    x.midi_ein_bei(8 * N + 40, 0xB0, 64, 0);   // pedal up: the sound ends, no second report
    x.zyklen(12 * N);
    const auto v = noten(x);
    PRUEF(v.size() == 2);
    if (v.size() == 2) PRUEF(v[0].status == 100 && v[1].status == 0 && v[1].sample == 6 * N + 30);
  }
  {  // 5) a mapped button is reported too (the server decides)
    Lauf x(ab.pfad, nullptr);
    PRUEF(x.lern_laden("config/controller/softcontroller.json"));
    x.kern->midi_ein_extern(true);
    x.midi_ein_bei(4 * N + 5, 0x9F, 0, 100);   // channel 16 note 0 = stop button
    x.zyklen(8 * N);
    const auto v = noten(x);
    PRUEF(v.size() == 1);
    if (v.size() == 1) PRUEF(v[0].teil == 0 && v[0].status == 100);
  }
  {  // 6) port loss
    Lauf x(ab.pfad, nullptr);
    x.kern->midi_ein_extern(true);
    x.kern->ein_verbunden(1u << 8);   // midi_ein 1 is there
    x.zyklen(2 * N);
    x.midi_ein_bei(4 * N + 10, 0x90, 60, 100);   // held
    x.midi_ein_bei(4 * N + 20, 0x90, 62, 100);
    x.midi_ein_bei(5 * N + 10, 0x80, 62, 0);     // released: no second off at the loss
    x.zyklen(8 * N);
    PRUEF(noten(x).size() == 3);
    x.kern->ein_verbunden(0);   // the port went away
    x.zyklen(10 * N);
    const auto v = noten(x);
    PRUEF(v.size() == 4);
    if (v.size() == 4) PRUEF(v[3].deck == 1 && v[3].teil == 60 && v[3].status == 0);
  }
  PRUEF_ENDE();
}
