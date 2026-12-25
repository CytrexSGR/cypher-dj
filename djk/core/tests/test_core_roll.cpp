// /k/arr/roll (note repeat) in the real core: an RB-338 track, the transport standing, nothing armed. The grid and the lease are pinned sample-exactly in
// test_roll_table; here the command reaches the sink and the track sounds.
//   K1 silent before the grid beat of the first hit, audible from it; receipts 1 and 3; the live table holds the sounding hit and empties between hits
//   K2 vel 0 ends the roll: silent, nothing held
//   K3 without a repeated command the roll ends by itself (nothing hangs)
//   K4 cypher: refused after the AI stop, a running roll ends with it; a bad track is spur_bereich
#include <cmath>
#include <cstdio>
#include <string>

#include "arr_run.h"
#include "measure.h"

bool g_waechter = false;
using k35::N;

namespace {

const char* RB1 = "{\"nr\":1,\"art\":\"intern\",\"geraet\":\"rb338\",\"parameter\":{\"cutoff\":0.6,\"resonanz\":0.3},\"noten\":[]}";

float spitze(const std::vector<float>& v, int64_t a, int64_t b) { return messen::spitze_f_geklammert_a(v, a, b); }

}  // namespace

int main() {
  k35::Arbeitsbestand ab("test_kern_roll");
  arr35::Lauf x(ab.pfad, "test_kern_roll");
  x.laden(5, RB1);
  x.lauf(12 * N);
  const auto live = [&] { return x.kern->arrangement().live_offene_noten(); };
  const auto beat = [&](int64_t s) { return x.kern->karte().beat_at(static_cast<double>(s)); };
  const auto at = [&](double b) { return static_cast<int64_t>(std::llround(x.kern->karte().sample_at(b))); };
  const auto roll = [&](int spur, int ton, int vel, double len, double ab_beat, const char* quelle) {
    cdj::Befehl b = x.neu(cdj::Befehl::ARR_ROLL, quelle);
    b.nr = spur; b.politik = ton; b.fassung = vel; b.wert_beats = len; b.ab_beat = ab_beat; b.wert = 0.5f;
    return x.sende(b);
  };
  {  // K1
    const double first = std::ceil(beat(x.kern->sample())) + 1.0;
    const int64_t t0 = x.kern->sample(), s0 = at(first);
    const int64_t id = roll(1, 36, 110, 0.25, first, "andreas");
    x.lauf(s0 + 8 * N);
    const float before = spitze(x.pm_l, t0, s0 - N), after = spitze(x.pm_l, s0, s0 + 8 * N);
    std::printf("K1: ack %d %d, peak before the first grid beat %.3g, after %.4f\n", x.quittung(id, 1) != nullptr, x.quittung(id, 3) != nullptr, before, after);
    PRUEF(x.quittung(id, 1) != nullptr && x.quittung(id, 3) != nullptr);
    PRUEF(before < 1e-4f && after > 0.001f);
    int held = 0, empty = 0;
    for (int i = 0; i < 200; ++i) {   // about one beat: the hit is held half the spacing
      x.lauf(x.kern->sample() + N);
      (live() == 1 ? held : empty) += 1;
    }
    std::printf("K1: cycles with a held hit %d, without %d\n", held, empty);
    PRUEF(held > 60 && empty > 60);
  }
  {  // K2
    const int64_t id = roll(1, 36, 0, 0.0, 0.0, "andreas");
    const int64_t t = x.kern->sample();
    x.lauf(t + 24000);
    PRUEF(x.quittung(id, 3) != nullptr && live() == 0);
    PRUEF(spitze(x.pm_l, t + 9600, t + 24000) < 1e-3f);
  }
  {  // K3
    const double first = std::ceil(beat(x.kern->sample()));
    roll(1, 36, 110, 0.25, first, "andreas");
    x.lauf(x.kern->sample() + 3 * 48000);
    const int64_t t = x.kern->sample();
    x.lauf(t + 48000);
    std::printf("K3 after 3 s without a repeat: live %d, peak %.3g\n", live(), spitze(x.pm_l, t, t + 48000));
    PRUEF(live() == 0 && spitze(x.pm_l, t + 9600, t + 48000) < 1e-3f);
  }
  {  // K4
    const int64_t bad = roll(0, 36, 110, 0.25, 0.0, "andreas");
    const double first = std::ceil(beat(x.kern->sample()));
    roll(1, 36, 110, 0.25, first, "cypher");
    x.lauf(x.kern->sample() + 24000);
    x.sende(x.neu(cdj::Befehl::KI_STOPP, "andreas"));
    x.lauf(x.kern->sample() + 4 * N);
    const int64_t refused = roll(1, 36, 110, 0.25, first, "cypher");
    const int64_t t = x.kern->sample();
    x.lauf(t + 48000);
    PRUEF(x.quittung(bad, 6) && x.quittung(bad, 6)->grund == "spur_bereich");
    PRUEF(x.quittung(refused, 6) && x.quittung(refused, 6)->grund == "ki_gestoppt");
    PRUEF(live() == 0 && spitze(x.pm_l, t + 9600, t + 48000) < 1e-3f);
  }
  PRUEF_ENDE();
}
