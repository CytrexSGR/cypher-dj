// Roll with shadow under the keylock (rollslip task 1, spec 3.1: "in the keylock the same, through the event plans of the deck; the deck
// does not lose the ring"). The core runs in real time with its keylock threads (like test_kern_keylock_faeden), the master tempo is 4 %
// off the base so that the ring sounds (on the base the direct path would). A roll of one beat is on for four beats and released:
//   - the head returns onto the shadow within one source frame plus the rounding of the reference (q = master beat - start beat, the shadow ran
//     1:1 with the master): measured 1.12 frames at the three points, bound 1.2 (the reference start beat comes from the integer sample of the receipt)
//   - the ring is audible before, during and after the roll
//   - underruns and given-up counters of the deck do not grow from beat 8 (the start has settled) to after the roll, the roll included
// Two more real-time runs on the same footing (the paths the first one does not cover):
//   - a roll inside a loop of 4 beats: setze_kopf and loop_an are two deck events on the same sample; the release returns into the loop
//   - a jump during a roll: the roll returns to the shadow first, then the jump moves the head (two head moves, so two frames of tolerance)
#include <time.h>

#include <algorithm>
#include <cmath>
#include <new>

#include "core35.h"

bool g_waechter = false;

using namespace k35;

static const char* MID = "f0000000000000b1";
constexpr double FRAME = 1.0 / 22500.0;  // one source frame in beats at base 128

static int64_t jetzt_ns() {
  timespec t;
  clock_gettime(CLOCK_MONOTONIC, &t);
  return static_cast<int64_t>(t.tv_sec) * 1000000000LL + t.tv_nsec;
}

struct KLauf : Lauf {
  int64_t t0 = 0, zaehler = 0;
  explicit KLauf(const std::string& ab) : Lauf(ab) {}
  void bis(int64_t s) {  // one cycle per 256 samples of wall clock, so that the threads of the keylock keep up
    while (kern->sample() < s) {
      if (zaehler == 0) t0 = jetzt_ns();
      const int64_t ziel = t0 + std::llround(static_cast<double>(zaehler) * N * 1e9 / 48000.0);
      timespec t{static_cast<time_t>(ziel / 1000000000LL), static_cast<long>(ziel % 1000000000LL)};
      while (clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, &t, nullptr) != 0) {}
      zyklen(kern->sample() + N);
      ++zaehler;
    }
  }
  void bis_beat(double b) { bis(std::llround(kern->karte().sample_at(b))); }
  cdj::Befehl teil_deck(int art, double ab, int politik = 1) {
    cdj::Befehl b = neu(art, "andreas");
    b.deck = 1;
    b.ab_beat = ab;
    b.politik = politik;
    return b;
  }
  int64_t rampe(double ab, double ziel, double dauer) {
    cdj::Befehl b = neu(cdj::Befehl::TEMPO_RAMPE, "pruefstand");
    b.ab_beat = ab;
    b.ziel_bpm = ziel;
    b.dauer_beats = dauer;
    return sende(b);
  }
  int64_t roll(double ab, double laenge) {
    cdj::Befehl b = teil_deck(cdj::Befehl::DECK_ROLL, ab);
    b.wert_beats = laenge;
    return sende(b);
  }
  int64_t loop(double ab, double laenge) {
    cdj::Befehl b = teil_deck(cdj::Befehl::DECK_LOOP, ab);
    b.wert_beats = laenge;
    return sende(b);
  }
  int64_t sprung(double ab, double delta) {
    cdj::Befehl b = teil_deck(cdj::Befehl::DECK_SPRUNG, ab);
    b.wert_beats = delta;
    return sende(b);
  }
  // keylock on, master tempo 4 % off the base (the ring sounds), deck 1 loaded with an open fader
  void vorbereiten() {
    PRUEF(kern->keylock_ankuendigen());
    PRUEF(kern->keylock_bauen(0));
    rampe(0.25, 133.12, 0.5);  // +4 % over the base 128
    zyklen(10 * N);
    laden(1, MID);
    bis(kern->sample() + 40 * N);
    teil("deck/1/fader", 0.0f, 1.5, 0.0);
  }
  double start_beat(int64_t st) const { return kern->karte().beat_at(static_cast<double>(quittung(st, 2)->sample)); }
  const cdj::Ereignis* zust(int64_t ab) const {
    for (const auto& e : ev)
      if (e.art == cdj::Ereignis::DECK && e.deck == 1 && e.sample >= ab) return &e;
    return nullptr;
  }
  const cdj::Ereignis* zust_beat(double b) const { return zust(std::llround(kern->karte().sample_at(b))); }
};

// The keylock worker threads run at SCHED_OTHER here (no real-time rights in a test) and the run is paced by the wall clock, so another process on
// the machine can starve a worker for one block: the deck then counts one underrun that has nothing to do with the roll (seen on the runner and
// locally, about 1 run in 10, at random places, also before the roll). A fault of the roll itself is deterministic. So a section whose counters
// moved is run again (at most three times in all); only the third run has to be clean, which still catches every deterministic fault.
static bool wiederholen(uint64_t u0, uint64_t u1, uint64_t a0, uint64_t a1, int versuch) {
  if (u1 == u0 && a1 == a0) return false;
  if (versuch >= 2) return false;  // the last run is judged by the checks
  std::printf("  roll_keylock: attempt %d: counters moved (underruns %llu -> %llu, given up %llu -> %llu), scheduling noise? running the section again\n",
              versuch + 1, (unsigned long long)u0, (unsigned long long)u1, (unsigned long long)a0, (unsigned long long)a1);
  return true;
}

int main() {
  Arbeitsbestand ab("test_kern_deck_roll_keylock");
  traeger(ab.pfad, MID);

  // 1) a roll of one beat at 12, released at 16, no loop
  for (int versuch = 0;; ++versuch) {
    KLauf k(ab.pfad);
    k.vorbereiten();
    const int64_t st = k.start(1, 2.0, 0.0);
    const int64_t on = k.roll(12.0, 1.0), off = k.roll(16.0, 0.0);
    const cdj::Deck& dk = k.kern->deck(1);
    k.bis_beat(8.0);
    const bool ring_vor = dk.keylock_ring_hoerbar();
    const uint64_t u0 = dk.keylock_unterlauf(), a0 = dk.keylock_aufgegeben();  // baseline once the start has settled, before the roll
    k.bis_beat(14.5);
    const bool ring_roll = dk.keylock_ring_hoerbar();
    const bool im_roll = dk.loop_aktiv();
    const uint64_t u_roll = dk.keylock_unterlauf();
    k.bis_beat(17.5);
    const uint64_t u_nach = dk.keylock_unterlauf();
    k.bis_beat(23.0);
    const bool ring_nach = dk.keylock_ring_hoerbar();
    const uint64_t u1 = dk.keylock_unterlauf(), a1 = dk.keylock_aufgegeben();
    if (wiederholen(u0, u1, a0, a1, versuch)) continue;
    std::printf("  roll_keylock: ring %d / %d / %d, loop in the roll %d, underruns %llu -> %llu (roll %llu, after %llu), given up %llu -> %llu\n",
                (int)ring_vor, (int)ring_roll, (int)ring_nach, (int)im_roll, (unsigned long long)u0, (unsigned long long)u1,
                (unsigned long long)u_roll, (unsigned long long)u_nach, (unsigned long long)a0, (unsigned long long)a1);
    PRUEF(k.quittung(st, 2) && k.quittung(on, 2) && k.quittung(off, 2));
    PRUEF(!k.quittung(on, 6) && !k.quittung(off, 6));
    PRUEF(ring_vor && ring_roll && ring_nach);
    PRUEF(im_roll);
    PRUEF(u1 == u0 && a1 == a0);  // plan: unchanged across the run; the baseline sits after the start, which is not part of the roll
    // the head is back on the shadow within one frame plus the reference rounding (the source beat ran 1:1 with the master beat); the largest
    // deviation of the three points is printed (measured 1.12 on 2026-12-08, the same offset at all three: it sits in the reference)
    if (k.quittung(st, 2) && k.quittung(off, 2)) {
      const double b_start = k.start_beat(st);
      double streu = 0.0;
      for (double b : {17.0, 19.0, 21.5}) {
        const cdj::Ereignis* e = k.zust_beat(b);
        PRUEF(e && e->status == 2);
        if (e) {
          streu = std::max(streu, std::fabs(e->quell_beat - (e->beat - b_start)) / FRAME);
          PRUEF_NAH(e->quell_beat, e->beat - b_start, 1.2 * FRAME);
        }
      }
      std::printf("  roll_keylock: largest deviation of the three return points %.3f frames\n", streu);
      const cdj::Ereignis* r = k.zust_beat(14.0);
      PRUEF(r && r->status == 4 && r->quell_beat >= 10.0 - 1e-6 && r->quell_beat <= 11.0 + 1e-6);
    }
    break;
  }

  // 2) a roll inside a loop of 4 beats (loop at 8 from the head: source 6..10; roll of 1 beat at 14, released at 18): back in the loop
  for (int versuch = 0;; ++versuch) {
    KLauf k(ab.pfad);
    k.vorbereiten();
    const int64_t st = k.start(1, 2.0, 0.0);
    k.loop(8.0, 4.0);
    const int64_t on = k.roll(14.0, 1.0), off = k.roll(18.0, 0.0);
    const cdj::Deck& dk = k.kern->deck(1);
    k.bis_beat(7.0);
    const uint64_t u0 = dk.keylock_unterlauf(), a0 = dk.keylock_aufgegeben();
    k.bis_beat(16.5);
    const bool im_roll = dk.loop_aktiv();
    const cdj::Ereignis* r = k.zust_beat(16.0);
    k.bis_beat(24.0);
    const bool ring_nach = dk.keylock_ring_hoerbar();
    const uint64_t u1 = dk.keylock_unterlauf(), a1 = dk.keylock_aufgegeben();
    if (wiederholen(u0, u1, a0, a1, versuch)) continue;
    std::printf("  roll_keylock loop: underruns %llu -> %llu, given up %llu -> %llu\n", (unsigned long long)u0, (unsigned long long)u1,
                (unsigned long long)a0, (unsigned long long)a1);
    PRUEF(k.quittung(st, 2) && k.quittung(on, 2) && k.quittung(off, 2) && !k.quittung(off, 6));
    PRUEF(im_roll && ring_nach);
    PRUEF(r && r->status == 4);
    PRUEF(u1 == u0 && a1 == a0);
    if (k.quittung(st, 2)) {
      const double b_start = k.start_beat(st);
      double streu = 0.0;
      for (double b : {19.0, 21.5, 23.2}) {
        const cdj::Ereignis* e = k.zust_beat(b);
        PRUEF(e && e->status == 3);
        if (e) {
          const double soll = 6.0 + std::fmod(e->beat - b_start - 6.0, 4.0);  // the shadow, wrapped into the loop [6, 10)
          streu = std::max(streu, std::fabs(e->quell_beat - soll) / FRAME);
          PRUEF_NAH(e->quell_beat, soll, 2.0 * FRAME);  // setze_kopf and the loop's re-entry are two roundings
        }
      }
      std::printf("  roll_keylock loop: largest deviation of the three return points %.3f frames\n", streu);
    }
    break;
  }

  // 3) a jump of +8 beats during a roll (roll at 12, jump at 14): the roll returns to the shadow first, then the head moves by 8
  for (int versuch = 0;; ++versuch) {
    KLauf k(ab.pfad);
    k.vorbereiten();
    const int64_t st = k.start(1, 2.0, 0.0);
    const int64_t on = k.roll(12.0, 1.0), sp = k.sprung(14.0, 8.0);
    const cdj::Deck& dk = k.kern->deck(1);
    k.bis_beat(8.0);
    const uint64_t u0 = dk.keylock_unterlauf(), a0 = dk.keylock_aufgegeben();
    k.bis_beat(23.0);
    const bool ring_nach = dk.keylock_ring_hoerbar();
    const uint64_t u1 = dk.keylock_unterlauf(), a1 = dk.keylock_aufgegeben();
    if (wiederholen(u0, u1, a0, a1, versuch)) continue;
    std::printf("  roll_keylock jump: underruns %llu -> %llu, given up %llu -> %llu\n", (unsigned long long)u0, (unsigned long long)u1,
                (unsigned long long)a0, (unsigned long long)a1);
    PRUEF(k.quittung(st, 2) && k.quittung(on, 2) && k.quittung(sp, 2) && !k.quittung(sp, 6));
    PRUEF(ring_nach && u1 == u0 && a1 == a0);
    if (k.quittung(st, 2)) {
      const double b_start = k.start_beat(st);
      double streu = 0.0;
      for (double b : {17.0, 19.5, 22.0}) {
        const cdj::Ereignis* e = k.zust_beat(b);
        PRUEF(e && e->status == 2);
        if (e) {
          streu = std::max(streu, std::fabs(e->quell_beat - (e->beat - b_start + 8.0)) / FRAME);
          PRUEF_NAH(e->quell_beat, e->beat - b_start + 8.0, 2.0 * FRAME);  // the roll's return and the jump are two head moves
        }
      }
      std::printf("  roll_keylock jump: largest deviation of the three points %.3f frames\n", streu);
    }
    break;
  }
  PRUEF_ENDE();
}
