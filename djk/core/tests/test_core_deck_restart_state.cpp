// What a deck carries across a kern restart (INTERFACES.md section 6.3: "anchor master beat <-> source beat, loop, roll, shadow"), no JACK.
// A kern runs, its state record is taken (abbild), a second kern takes it over (wiederherstellen, fortsetzen, decks_nachladen) and runs on.
//   a) anchor after tempo ramps (128 -> 136 -> 140): source beat minus master beat stays what it was (deck started at beat 16 from source 0: -16).
//      The tempo map drops its past segments, so the anchor beat must be the deck's own and not beat_at() of the anchor sample on today's map.
//   b) slip on, loop 4 at 40: after the restart the loop still runs, the slip switch is on, and loop off at 52 returns to the shadow (beat - 16)
//   c) a deck paused by the hand keeps its loop across the restart
//   d) a roll does not survive (section 4.4), the loop that ran under it does
#include "cypherdj/state.h"
#include "core35.h"

bool g_waechter = false;

using namespace k35;

namespace {

const char* MID = "f0000000000000b7";

struct RLauf : Lauf {
  explicit RLauf(const std::string& ab) : Lauf(ab) {}
  void bis_beat(double b) {
    while (kern->karte().beat_at(static_cast<double>(kern->sample())) < b) ein_zyklus();
  }
  cdj::Befehl teil_deck(int art, double ab, double wert) {
    cdj::Befehl b = neu(art, "andreas");
    b.deck = 1;
    b.ab_beat = ab;
    b.politik = 1;
    b.wert_beats = wert;
    return b;
  }
  void rampe(double ab, double ziel) {
    cdj::Befehl b = neu(cdj::Befehl::TEMPO_RAMPE, "andreas");
    b.ab_beat = ab;
    b.ziel_bpm = ziel;
    b.dauer_beats = 1.0;
    sende(b);
  }
  void slip_an() {
    cdj::Befehl b = neu(cdj::Befehl::DECK_SLIP, "andreas");
    b.deck = 1;
    b.an = 1;
    sende(b);
  }
  void laden_und_starten() {
    zyklen(10 * N);
    laden(1, MID);
    zyklen(kern->sample() + 40 * N);
    start(1, 16.0, 0.0);
  }
  // source beat minus master beat at the last state report of deck 1
  double versatz() const {
    for (auto it = ev.rbegin(); it != ev.rend(); ++it)
      if (it->art == cdj::Ereignis::DECK && it->deck == 1) return it->quell_beat - it->beat;
    return 1e9;
  }
};

// the restart: state record of a, taken over by b, which goes on a short pause later
std::unique_ptr<RLauf> neustart(const RLauf& a, const std::string& ab) {
  auto f = std::make_unique<cdj_z_echtzeit>();
  std::memset(f.get(), 0, sizeof *f);
  a.kern->abbild(*f);
  f->anker_sample = a.kern->sample() - N;
  f->quantum = N;
  auto b = std::make_unique<RLauf>(ab);
  PRUEF(b->kern->wiederherstellen(*f));
  b->kern->fortsetzen(a.kern->sample() + 8 * N);
  PRUEF(b->kern->decks_nachladen(b->lader) == 1);
  return b;
}

}  // namespace

int main() {
  Arbeitsbestand ab("test_kern_deck_restart_state");
  traeger(ab.pfad, MID);

  // a) anchor after two tempo ramps
  {
    RLauf a(ab.pfad);
    a.laden_und_starten();
    a.rampe(24.0, 136.0);
    a.rampe(32.0, 140.0);
    a.bis_beat(48.0);
    const double vorher = a.versatz();
    PRUEF_NAH(vorher, -16.0, 1e-3);
    auto b = neustart(a, ab.pfad);
    b->bis_beat(52.0);
    std::printf("a: source minus master beat before %.6f, after the restart %.6f\n", vorher, b->versatz());
    PRUEF_NAH(b->versatz(), vorher, 1e-3);
  }

  // b) slip, loop and shadow
  {
    RLauf a(ab.pfad);
    a.laden_und_starten();
    a.slip_an();
    a.sende(a.teil_deck(cdj::Befehl::DECK_LOOP, 40.0, 4.0));
    a.bis_beat(46.0);
    PRUEF(a.kern->deck(1).loop_aktiv());
    const int64_t laenge = a.kern->deck(1).loop_laenge();
    auto b = neustart(a, ab.pfad);
    b->bis_beat(50.0);
    std::printf("b: loop after the restart %d, length %lld (before %lld)\n", b->kern->deck(1).loop_aktiv() ? 1 : 0, (long long)b->kern->deck(1).loop_laenge(), (long long)laenge);
    PRUEF(b->kern->deck(1).loop_aktiv() && b->kern->deck(1).loop_laenge() == laenge);
    b->sende(b->teil_deck(cdj::Befehl::DECK_LOOP, 52.0, 0.0));  // loop off: with slip the head goes back onto the shadow
    b->bis_beat(56.0);
    std::printf("b: source minus master beat after loop off %.6f (shadow: -16)\n", b->versatz());
    PRUEF(!b->kern->deck(1).loop_aktiv());
    PRUEF_NAH(b->versatz(), -16.0, 1e-3);
  }

  // c) a paused deck keeps its loop
  {
    RLauf a(ab.pfad);
    a.laden_und_starten();
    a.sende(a.teil_deck(cdj::Befehl::DECK_LOOP, 40.0, 4.0));
    a.bis_beat(42.0);
    a.test_hand("deck/1/play", 127.0f, a.kern->sample());
    a.bis_beat(44.0);
    PRUEF(!a.kern->deck(1).laeuft() && a.kern->deck(1).loop_aktiv());
    auto b = neustart(a, ab.pfad);
    b->bis_beat(46.0);
    PRUEF(!b->kern->deck(1).laeuft() && b->kern->deck(1).loop_aktiv());
  }

  // d) the loop under a roll
  {
    RLauf a(ab.pfad);
    a.laden_und_starten();
    a.sende(a.teil_deck(cdj::Befehl::DECK_LOOP, 40.0, 4.0));
    a.sende(a.teil_deck(cdj::Befehl::DECK_ROLL, 42.0, 1.0));
    a.bis_beat(43.5);
    PRUEF(a.kern->deck(1).loop_laenge() == SPB);
    auto b = neustart(a, ab.pfad);
    b->bis_beat(46.0);
    PRUEF(b->kern->deck(1).loop_aktiv() && b->kern->deck(1).loop_laenge() == 4 * SPB);
  }
  PRUEF_ENDE();
}
