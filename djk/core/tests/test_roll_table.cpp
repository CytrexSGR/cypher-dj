// Note repeat (roll_table.h) without the core: the events of a roll against a constant tempo, cycle by cycle.
//   R1 hits sit on the grid sample-exactly, each held half the spacing; the first grid beat may lie ahead or just behind
//   R2 triplets and 1/64 keep their spacing over many cycles (no drift)
//   R3 swing moves every second sixteenth and no other rate
//   R4 a repeated command takes the velocity and renews the lease without moving the grid; a new spacing re-aligns
//   R5 end() closes a sounding note; without a repeated command the roll ends by itself after the lease (nothing hangs)
//   R6 cypher's rolls end while the AI stop is set, the player's go on
//   R7 a jump of the beat axis re-aligns instead of firing a burst
//   R8 a full table refuses
#include <cmath>
#include <cstdio>
#include <vector>

#include "cypherdj/roll_table.h"
#include "check.h"

namespace {

constexpr int N = 256;
constexpr double BPM = 150.0;                          // 19200 samples a beat
constexpr double SPB = cdj::RATE * 60.0 / BPM;         // samples per beat

struct Ev { int64_t sample; int spur0; int ton; int vel; bool on; };

struct Run {
  cdj::RollTable t;
  std::vector<Ev> ev;
  int64_t n0 = 0;
  double start_beat = 0.0;   // beat at sample 0 (moved to fake a jump)
  bool stopped = false;
  double beat_at(int64_t s) const { return start_beat + static_cast<double>(s) / SPB; }
  auto emitter() {
    return [this](int spur0, int offset, uint8_t ton, uint8_t vel, bool on) { ev.push_back({n0 + offset, spur0, ton, vel, on}); };
  }
  void to(double beat) {
    while (beat_at(n0) < beat) {
      t.cycle(beat_at(n0), beat_at(n0 + N), n0, N, stopped, [this](double b) { return (b - start_beat) * SPB; }, emitter());
      n0 += N;
    }
  }
  std::vector<int64_t> ons() const {
    std::vector<int64_t> r;
    for (const Ev& e : ev)
      if (e.on) r.push_back(e.sample);
    return r;
  }
  int held() const {
    int h = 0;
    for (const Ev& e : ev) h += e.on ? 1 : -1;
    return h;
  }
};

bool near(int64_t a, double b) { return std::llabs(a - std::llround(b)) <= 1; }

}  // namespace

int main() {
  {  // R1
    Run r;
    const int track = 3;
    PRUEF(r.t.set(track, 42, 100, 0.25, 0.5, 0.5, false));
    r.to(2.0);
    const auto on = r.ons();
    PRUEF(on.size() == 6);
    for (size_t k = 0; k < on.size(); ++k) PRUEF(near(on[k], (0.5 + 0.25 * k) * SPB));
    for (const Ev& e : r.ev) PRUEF(e.spur0 == track && e.ton == 42);
    // on, off, on, off: each off half a spacing after its on
    for (size_t k = 0; k + 1 < r.ev.size(); k += 2) PRUEF(r.ev[k].on && !r.ev[k + 1].on && near(r.ev[k + 1].sample - r.ev[k].sample, 0.125 * SPB));
    // the first grid beat just behind the cycle: that hit sounds at once
    Run s;
    s.n0 = std::llround(1.01 * SPB);
    PRUEF(s.t.set(0, 60, 90, 0.25, 1.0, 0.5, false));
    s.to(1.6);
    PRUEF(s.ons().size() == 3 && s.ons()[0] == std::llround(1.01 * SPB) && near(s.ons()[1], 1.25 * SPB));
  }
  {  // R1b: a first hit up to a bar ahead stays where it was asked
    Run r;
    r.t.set(1, 60, 100, 0.25, 2.0, 0.5, false);
    r.to(1.9);
    PRUEF(r.ev.empty());
    r.to(2.1);
    PRUEF(r.ons().size() == 1 && near(r.ons()[0], 2.0 * SPB));
  }
  {  // R2
    for (const double len : {1.0 / 3.0, 1.0 / 6.0, 1.0 / 12.0, 1.0 / 16.0}) {
      Run r;
      r.t.set(1, 60, 100, len, 0.0, 0.5, false);
      r.to(1.9);
      const auto on = r.ons();
      PRUEF(on.size() == static_cast<size_t>(std::ceil(1.9 / len - 1e-9)) || on.size() == static_cast<size_t>(std::ceil(1.9 / len - 1e-9)) + 1);
      for (size_t k = 0; k < on.size(); ++k) PRUEF(near(on[k], len * k * SPB));
      PRUEF(r.held() == 1 || r.held() == 0);
    }
  }
  {  // R3
    Run r;
    r.t.set(1, 60, 100, 0.25, 0.0, 0.6, false);
    r.to(0.99);
    const auto on = r.ons();
    PRUEF(on.size() == 4);
    PRUEF(near(on[0], 0.0) && near(on[1], (0.25 + 0.05) * SPB) && near(on[2], 0.5 * SPB) && near(on[3], (0.75 + 0.05) * SPB));
    Run e;
    e.t.set(1, 60, 100, 0.5, 0.0, 0.7, false);
    e.to(0.99);
    PRUEF(e.ons().size() == 2 && near(e.ons()[1], 0.5 * SPB));
  }
  {  // R4
    Run r;
    r.t.set(1, 60, 40, 0.25, 0.0, 0.5, false);
    r.to(0.3);
    r.t.set(1, 60, 110, 0.25, 7.0, 0.5, false);   // the same spacing: ab_beat is ignored, the grid stays
    r.to(0.6);
    PRUEF(r.t.active() == 1 && r.ons().size() == 3 && near(r.ons()[2], 0.5 * SPB));
    PRUEF(r.ev[0].vel == 40 && r.ev.back().vel == 110);
    r.t.set(1, 60, 110, 0.5, 1.0, 0.5, false);    // a new spacing: the next hit on the new grid
    r.to(1.1);
    PRUEF(r.ons().size() == 4 && near(r.ons()[3], 1.0 * SPB));
  }
  {  // R5
    Run r;
    r.t.set(2, 36, 100, 1.0, 0.0, 0.5, false);
    r.to(0.1);
    PRUEF(r.held() == 1);
    r.t.end(2, 36, r.emitter());
    PRUEF(r.held() == 0 && r.t.active() == 0);
    const size_t n = r.ev.size();
    r.to(3.0);
    PRUEF(r.ev.size() == n);
    Run s;
    s.t.set(2, 36, 100, 0.25, 0.0, 0.5, false);
    s.to(12.0);                                    // 4.8 s, the lease is 2 s = 5 beats
    PRUEF(s.t.active() == 0 && s.held() == 0);
    PRUEF(s.ons().size() >= 19 && s.ons().size() <= 21);
  }
  {  // R6
    Run r;
    r.t.set(1, 60, 100, 0.25, 0.0, 0.5, true);
    r.t.set(1, 62, 100, 0.25, 0.0, 0.5, false);
    r.to(0.3);
    r.stopped = true;
    r.to(1.0);
    PRUEF(r.t.active() == 1);
    int cypher_after = 0;
    for (const Ev& e : r.ev) cypher_after += (e.on && e.ton == 60 && e.sample > std::llround(0.31 * SPB)) ? 1 : 0;
    PRUEF(cypher_after == 0);
  }
  {  // R7
    Run r;
    r.t.set(1, 60, 100, 0.25, 8.0, 0.5, false);
    r.start_beat = 8.0;
    r.to(8.3);
    r.start_beat = 0.0 - static_cast<double>(r.n0) / SPB;   // the axis restarts at beat 0
    const size_t before = r.ons().size();
    r.to(0.6);
    PRUEF(r.ons().size() == before + 3);             // beats 0, 0.25, 0.5: no burst, no silence
    Run j;
    j.t.set(1, 60, 100, 0.25, 0.0, 0.5, false);
    j.to(0.3);
    const size_t vor = j.ons().size();
    j.start_beat += 100.0;                            // a jump ahead
    j.to(100.9);
    PRUEF(j.ons().size() <= vor + 3);
  }
  {  // R9: a new spacing just after a hit, asked with a clock that lags: no second hit on top of it, whatever the pair of rates and the moment
    const double rates[] = {1.0, 0.5, 1.0 / 3.0, 0.25, 1.0 / 6.0, 0.125, 1.0 / 12.0, 1.0 / 16.0};
    int flams = 0, silences = 0;
    for (const double a : rates) {
      for (const double b : rates) {
        if (a == b) continue;
        for (const double after : {0.01, 0.03, 0.06, 0.11}) {
          Run r;
          r.t.set(1, 60, 100, a, 0.0, 0.5, false);
          r.to(1.0 + after);
          const double sent = r.beat_at(r.n0) - 0.04;                       // the page server is a little behind
          r.t.set(1, 60, 100, b, std::floor(sent / b + 1e-6) * b, 0.5, false);
          const int64_t changed = r.n0;
          r.to(2.8);
          const auto on = r.ons();
          for (size_t k = 1; k < on.size(); ++k)
            if (on[k] > changed && on[k] - on[k - 1] < std::llround(0.5 * b * SPB) - 1) ++flams;
          for (const int64_t s : on)
            if (s > changed) PRUEF(std::fabs(r.beat_at(s) / b - std::round(r.beat_at(s) / b)) < 1e-3);   // on the new grid
          if (on.back() < std::llround((2.8 - 2.0 * b) * SPB)) ++silences;
        }
      }
    }
    PRUEF(flams == 0);
    PRUEF(silences == 0);
  }
  {  // R10: a tap (ended before its first hit) sounds once on its grid beat; ended after a hit it is over at once
    Run r;
    r.to(0.1);
    r.t.set(1, 60, 100, 0.25, 0.25, 0.5, false);
    r.t.end(1, 60, r.emitter());
    r.to(2.0);
    PRUEF(r.ons().size() == 1 && near(r.ons()[0], 0.25 * SPB));
    PRUEF(r.held() == 0 && r.t.active() == 0);
    PRUEF(r.ev.size() == 2 && near(r.ev[1].sample, 0.375 * SPB));
    Run s;                                                 // pressed again before it sounded: a roll like any other
    s.to(0.1);
    s.t.set(1, 60, 100, 0.25, 0.25, 0.5, false);
    s.t.end(1, 60, s.emitter());
    s.t.set(1, 60, 90, 0.25, 0.25, 0.5, false);
    s.to(1.1);
    PRUEF(s.ons().size() == 4);
  }
  {  // R8
    cdj::RollTable t;
    for (int i = 0; i < cdj::ROLLS_MAX; ++i) PRUEF(t.set(i, 60, 100, 0.25, 0.0, 0.5, false));
    PRUEF(!t.set(cdj::ROLLS_MAX, 60, 100, 0.25, 0.0, 0.5, false));
    PRUEF(t.set(0, 60, 50, 0.25, 0.0, 0.5, false));   // repeating one that runs still works
  }
  PRUEF_ENDE();
}
