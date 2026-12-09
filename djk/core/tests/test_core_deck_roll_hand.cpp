// Controller roll and slip keys run in the core (rollslip task 3, spec 3.3), no JACK. MIDI bytes go through Kern::hand_midi() like in
// test_core_deck_hand.cpp; mapping tests/hand/mappings/roll_slip.json: deck/1/roll/0.25 (quant beat), deck/1/roll/2 (immediate),
// deck/1/slip, deck/2/roll/1, deck/2/slip. Fixture: carrier material at 128 BPM, deck 1 started at beat 16 from source 0, so the source
// beat is the master beat minus 16 while the deck runs undisturbed.
//   a) press of roll/0.25 at master beat 40.3 (quant beat): the roll starts at beat 41 (status 4, head inside the quarter beat), the
//      release at 42.6 ends it at that sample: back on the shadow, source beat = 25 + (beat - 41) within one frame, status 2
//   b) roll/2 without quant: the roll starts at the sample of the press (head at 28.3), release at 45.9 returns to 28.3 + 1.6
//   c) a release before the quantised start cancels it: no roll ever, no stale state
//   d) slip key: a press switches slip on (loop 4 at beat 40, loop off at 48 returns to source 32), a second press switches it off
//      (a later loop off keeps the loop's own run as without slip)
//   e) deck holder: a press sets deck/1/transport to mensch at its sample, a Cypher deck command right after is refused (deck_beruehrt)
//   f) no /e/seitenziel for either key, press and release are counted (hand_ereignisse)
//   g) negatives: empty deck 2 (roll and slip): no effect, counted, no holder; stopped deck 1: a roll press has no effect and a later
//      start has no roll; a release without a roll is without effect
#include "core35.h"

bool g_waechter = false;

using namespace k35;

static const char* MID = "f0000000000000a1";
constexpr double FRAME = 1.0 / 22500.0;  // one source frame in beats at 128 BPM
constexpr const char* MAPPING = "core/tests/hand/mappings/roll_slip.json";
constexpr int ROLL_VIERTEL = 50, ROLL_ZWEI = 51, SLIP = 52;

struct RLauf : Lauf {
  explicit RLauf(const std::string& ab) : Lauf(ab, MAPPING) {}
  void bis(int64_t s) { zyklen(s); }
  void druck(int64_t s, int kanal, int nr) { midi_bei(s, static_cast<uint8_t>(0x90 | (kanal - 1)), static_cast<uint8_t>(nr), 127); }
  void los(int64_t s, int kanal, int nr) { midi_bei(s, static_cast<uint8_t>(0x80 | (kanal - 1)), static_cast<uint8_t>(nr), 0); }
  cdj::Befehl teil(int art, int deck, double ab, const char* quelle = "andreas") {
    cdj::Befehl b = neu(art, quelle);
    b.deck = deck;
    b.ab_beat = ab;
    b.politik = 1;
    return b;
  }
  int64_t loop(int deck, double ab, double laenge) {
    cdj::Befehl b = teil(cdj::Befehl::DECK_LOOP, deck, ab);
    b.wert_beats = laenge;
    return sende(b);
  }
  int64_t cypher_roll(int deck, double ab, double laenge) {
    cdj::Befehl b = teil(cdj::Befehl::DECK_ROLL, deck, ab, "cypher");
    b.wert_beats = laenge;
    return sende(b);
  }
  void laden_und_warten(int deck) {
    zyklen(10 * N);
    laden(deck, MID);
    bis(kern->sample() + 40 * N);
  }
  // first /zustand/deck of the deck at or after the sample
  const cdj::Ereignis* zust(int deck, int64_t ab) const {
    for (const auto& e : ev)
      if (e.art == cdj::Ereignis::DECK && e.deck == deck && e.sample >= ab) return &e;
    return nullptr;
  }
  static int64_t s_von(double beat) { return std::llround(beat * SPB); }
};

int main() {
  Arbeitsbestand ab("test_kern_deck_roll_hand");
  traeger(ab.pfad, MID);

  // a) quantised roll key: on at the next beat, off at the release
  {
    RLauf x(ab.pfad);
    x.laden_und_warten(1);
    x.start(1, 16.0, 0.0);
    x.druck(RLauf::s_von(40.3), 1, ROLL_VIERTEL);
    x.los(RLauf::s_von(42.6), 1, ROLL_VIERTEL);
    x.bis(RLauf::s_von(46.0));
    const cdj::Ereignis* vor = x.zust(1, RLauf::s_von(40.8));  // before the quantised start: nothing rolls
    PRUEF(vor && vor->status == 2);
    if (vor) PRUEF_NAH(vor->quell_beat, 24.0 + (vor->beat - 40.0), 1.5 * FRAME);
    const cdj::Ereignis* in = x.zust(1, RLauf::s_von(41.9));  // rolling: status 4, head inside the quarter beat from source 25
    PRUEF(in && in->status == 4);
    if (in) {
      PRUEF(in->quell_beat >= 25.0 - 2 * FRAME && in->quell_beat <= 25.25 + 2 * FRAME);
      PRUEF(std::fabs(in->quell_beat - (24.0 + (in->beat - 40.0))) > 0.5);  // far from where undisturbed play would be
    }
    const cdj::Ereignis* nach = x.zust(1, RLauf::s_von(42.6) + 2 * N);  // after the release: the shadow, 25 + (beat - 41)
    PRUEF(nach && nach->status == 2);
    if (nach) PRUEF_NAH(nach->quell_beat, 25.0 + (nach->beat - 41.0), 1.5 * FRAME);
    const cdj::Ereignis* spaeter = x.zust(1, RLauf::s_von(45.0));
    PRUEF(spaeter && spaeter->status == 2);
    if (spaeter) PRUEF_NAH(spaeter->quell_beat, 29.0, 0.06);
    // e) deck holder at the sample of the press
    const auto h = x.alle(cdj::Ereignis::HALTER, "deck/1/transport");
    PRUEF(!h.empty() && h.front().sample == RLauf::s_von(40.3) && std::string(h.front().text) == "mensch");
    // f) press and release count, nothing goes to the page server
    PRUEF(x.kern->hand_ereignisse() == 2 && x.kern->hand_ohne_wirkung() == 0);
    PRUEF(x.alle(cdj::Ereignis::SEITENZIEL).empty());
  }

  // b) roll/2 without quant: starts at the press sample, the release returns to the shadow
  {
    RLauf x(ab.pfad);
    x.laden_und_warten(1);
    x.start(1, 16.0, 0.0);
    x.druck(RLauf::s_von(44.3), 1, ROLL_ZWEI);
    x.los(RLauf::s_von(45.9), 1, ROLL_ZWEI);
    x.bis(RLauf::s_von(49.0));
    const cdj::Ereignis* in = x.zust(1, RLauf::s_von(45.2));  // the loop of 2 beats runs from source 28.3 to 30.3
    PRUEF(in && in->status == 4);
    if (in) PRUEF(in->quell_beat >= 28.3 - 0.05 && in->quell_beat <= 30.3 + 0.05);
    const cdj::Ereignis* nach = x.zust(1, RLauf::s_von(45.9) + 2 * N);
    PRUEF(nach && nach->status == 2);
    if (nach) PRUEF_NAH(nach->quell_beat, 28.3 + (nach->beat - 44.3), 1.5 * FRAME);
  }

  // c) released before the quantised start: cancelled, the deck never rolls
  {
    RLauf x(ab.pfad);
    x.laden_und_warten(1);
    x.start(1, 16.0, 0.0);
    x.druck(RLauf::s_von(40.3), 1, ROLL_VIERTEL);
    x.los(RLauf::s_von(40.6), 1, ROLL_VIERTEL);
    x.bis(RLauf::s_von(44.0));
    for (double b : {40.9, 41.2, 41.6, 42.5, 43.5}) {
      const cdj::Ereignis* e = x.zust(1, RLauf::s_von(b));
      PRUEF(e && e->status == 2);
      if (e) PRUEF_NAH(e->quell_beat, 24.0 + (e->beat - 40.0), 1.5 * FRAME);
    }
    PRUEF(x.kern->hand_ereignisse() == 2 && x.kern->hand_ohne_wirkung() == 0);
  }

  // d) slip key toggles: on -> loop 4 at 40, loop off at 48 returns to source 32; off -> the loop keeps its own run
  {
    RLauf x(ab.pfad);
    x.laden_und_warten(1);
    x.start(1, 16.0, 0.0);
    x.druck(RLauf::s_von(38.5), 1, SLIP);
    x.los(RLauf::s_von(38.6), 1, SLIP);  // the release does nothing
    x.loop(1, 40.0, 4.0);
    x.loop(1, 48.0, 0.0);
    x.druck(RLauf::s_von(50.5), 1, SLIP);  // second press: slip off
    x.loop(1, 56.0, 4.0);                 // source 40..44
    x.loop(1, 62.0, 0.0);                 // without slip the head goes on from the loop's own position (42 at beat 62)
    x.bis(RLauf::s_von(64.0));
    const cdj::Ereignis* im_loop = x.zust(1, RLauf::s_von(45.0));
    PRUEF(im_loop && im_loop->status == 3);
    const cdj::Ereignis* zurueck = x.zust(1, RLauf::s_von(48.0) + 2 * N);  // back on the shadow: 24 + (beat - 40)
    PRUEF(zurueck && zurueck->status == 2);
    if (zurueck) PRUEF_NAH(zurueck->quell_beat, 24.0 + (zurueck->beat - 40.0), 1.5 * FRAME);
    const cdj::Ereignis* ohne = x.zust(1, RLauf::s_von(62.0) + 2 * N);  // slip off: 42 + a little, not 46
    PRUEF(ohne && ohne->status == 2);
    if (ohne) PRUEF_NAH(ohne->quell_beat, 42.0 + (ohne->beat - 62.0), 0.06);
    PRUEF(x.kern->hand_ereignisse() == 2 && x.kern->hand_ohne_wirkung() == 1);  // two presses act, the release does not
    PRUEF(x.alle(cdj::Ereignis::SEITENZIEL).empty());
  }

  // e) a Cypher deck command right after the press is refused: the key set the deck holder
  {
    RLauf x(ab.pfad);
    x.laden_und_warten(1);
    x.start(1, 16.0, 0.0);
    x.druck(RLauf::s_von(40.3), 1, SLIP);
    x.bis(RLauf::s_von(41.0));
    const int64_t c = x.cypher_roll(1, 42.0, 1.0);
    x.bis(RLauf::s_von(43.0));
    const auto* q = x.quittung(c, 6);
    PRUEF(q && q->grund == "deck_beruehrt");
    PRUEF(!x.quittung(c, 2));
  }

  // g) negatives
  {
    RLauf x(ab.pfad);
    x.laden_und_warten(1);
    // empty deck 2: roll and slip without effect, counted, no holder
    x.druck(RLauf::s_von(2.0), 2, 50);
    x.los(RLauf::s_von(2.2), 2, 50);
    x.druck(RLauf::s_von(2.5), 2, SLIP);
    x.bis(RLauf::s_von(4.0));
    PRUEF(x.kern->hand_ohne_wirkung() >= 2 && x.kern->hand_ereignisse() == 0);
    PRUEF(x.alle(cdj::Ereignis::HALTER, "deck/2/transport").empty());
    // stopped deck 1: a roll press has no effect, a release without a roll has none, a later start has no roll
    const uint64_t ohne0 = x.kern->hand_ohne_wirkung();
    x.druck(RLauf::s_von(5.0), 1, ROLL_ZWEI);
    x.los(RLauf::s_von(5.5), 1, ROLL_ZWEI);
    x.start(1, 8.0, 0.0);
    x.bis(RLauf::s_von(14.0));
    PRUEF(x.kern->hand_ohne_wirkung() == ohne0 + 2 && x.kern->hand_ereignisse() == 0);
    const cdj::Ereignis* e = x.zust(1, RLauf::s_von(12.0));
    PRUEF(e && e->status == 2);
    if (e) PRUEF_NAH(e->quell_beat, e->beat - 8.0, 1.5 * FRAME);
  }
  PRUEF_ENDE();
}
