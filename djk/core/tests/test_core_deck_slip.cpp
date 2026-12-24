// Slip in the core (rollslip task 2, INTERFACES 4.4 /k/deck/slip), no JACK. While the slip switch is on, the first event that
// displaces the head (loop on, loop length, jump, hot cue) on a running deck remembers the shadow (master beat b0, source beat q0);
// loop off puts the head on q0 + (b - b0) instead of letting it run on from the loop, slip off does the same and ends the loop.
// Frame: tests/core35.h (carrier material of 64 beats at 128 BPM), deck 1 started at beat 16 from source 0 (source = beat - 16).
//   a) slip on, loop 4 at 40, loop off at 48 -> source 32.0 at beat 48 (negative control: without slip the head stays in the loop's run)
//      no allocation in the callback across it
//   b) slip on, jump +16 at 40, slip off at 44 -> source 28.0 at beat 44
//   c) slip on, hot cue 1 at 40, loop 2 at 41, loop off at 45 -> 29.0 (the first displacing event set the shadow)
//   d) slip off without a shadow does not move the head
//   e) stop clears the shadow (a later slip off moves nothing); a new load clears the slip switch itself
//      (hot cue 1 sits at source 48 instead of the plan's 64: the carrier has 64 beats, a cue on its last beat would end the deck)
//   f) receipts 1, 2, 3 on a loaded and on an empty deck
//   g) loop length (fixed start) is a displacing event too: slip on, loop 4 at 40, length 8 at 42, loop off at 46 -> 30.0
//   h) slip off with a running loop: head on the shadow, loop gone, status 2
//   j) slip off during a roll: the roll ends first (return to its shadow), then the slip shadow wins and the loop is gone, status 2;
//      the later roll release changes nothing (it neither brings the old loop back nor moves the head)
//   i) a shadow behind the end of the material ends the deck like the normal end
#include <new>

#include "cypherdj/state.h"
#include "core35.h"

bool g_waechter = false;
static long g_allokationen = 0;
void* operator new(std::size_t n) {
  if (g_waechter) ++g_allokationen;
  void* p = std::malloc(n ? n : 1);
  if (!p) throw std::bad_alloc();
  return p;
}
void operator delete(void* p) noexcept { std::free(p); }
void operator delete(void* p, std::size_t) noexcept { std::free(p); }

using namespace k35;

static const char* MID = "f0000000000000a1";
constexpr double FRAME = 1.0 / 22500.0;  // one source frame in beats at 128 BPM

struct SLauf : Lauf {
  explicit SLauf(const std::string& ab) : Lauf(ab) {}
  void bis(int64_t s) {
    while (kern->sample() < s) zyklen(kern->sample() + N);
  }
  cdj::Befehl teil(int art, int deck, double ab) {
    cdj::Befehl b = neu(art, "andreas");
    b.deck = deck;
    b.ab_beat = ab;
    b.politik = 1;
    return b;
  }
  int64_t slip(int deck, bool an, const char* quelle = "andreas") {
    cdj::Befehl b = neu(cdj::Befehl::DECK_SLIP, quelle);
    b.deck = deck;
    b.an = an ? 1 : 0;
    return sende(b);
  }
  int64_t sprung(int deck, double ab, double delta) {
    cdj::Befehl b = teil(cdj::Befehl::DECK_SPRUNG, deck, ab);
    b.wert_beats = delta;
    return sende(b);
  }
  int64_t loop(int deck, double ab, double laenge) {
    cdj::Befehl b = teil(cdj::Befehl::DECK_LOOP, deck, ab);
    b.wert_beats = laenge;
    return sende(b);
  }
  int64_t roll(int deck, double ab, double laenge) {  // laenge 0: release
    cdj::Befehl b = teil(cdj::Befehl::DECK_ROLL, deck, ab);
    b.wert_beats = laenge;
    b.nr = 0;
    return sende(b);
  }
  int64_t loop_laenge(int deck, double ab, double start_q, double laenge) {  // fixed start, the head runs on
    cdj::Befehl b = teil(cdj::Befehl::DECK_LOOP_LAENGE, deck, ab);
    b.quell_beat = start_q;
    b.wert_beats = laenge;
    return sende(b);
  }
  int64_t hotcue(int deck, double ab, int nr) {
    cdj::Befehl b = teil(cdj::Befehl::DECK_HOTCUE, deck, ab);
    b.nr = nr;
    return sende(b);
  }
  int64_t hotcue_setzen(int deck, int nr, double q) {
    cdj::Befehl b = neu(cdj::Befehl::DECK_HOTCUE_SETZEN, "andreas");
    b.deck = deck;
    b.nr = nr;
    b.quell_beat = q;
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
  // the source beat of the deck equals beat + versatz (within tol) at the first state report at or after beat `ab`
  bool quell_gleich(double ab, double versatz, double tol, int status = 2) const {
    const cdj::Ereignis* e = zust(1, s_von(ab));
    return e && e->status == status && std::fabs(e->quell_beat - (e->beat + versatz)) <= tol;
  }
};

int main() {
  Arbeitsbestand ab("test_kern_deck_slip");
  traeger(ab.pfad, MID);

  // a) the loop of 4 beats at 40 holds source 24..28; the loop off at 48 returns to the shadow 24 + 8 = 32
  {
    SLauf x(ab.pfad);
    x.laden_und_warten(1);
    x.start(1, 16.0, 0.0);
    x.slip(1, true);
    const int64_t lp = x.loop(1, 40.0, 4.0), aus = x.loop(1, 48.0, 0.0);
    x.bewachen = true;
    x.bis(SLauf::s_von(52.0));
    x.bewachen = false;
    PRUEF(g_allokationen == 0);  // no allocation in the callback across loop on, slip shadow and return
    PRUEF(x.quittung(lp, 2) && x.quittung(aus, 2) && !x.quittung(aus, 6));
    const cdj::Ereignis* in = x.zust(1, SLauf::s_von(46.5));
    PRUEF(in && in->status == 3 && in->quell_beat >= 24.0 - 1e-6 && in->quell_beat <= 28.0 + 1e-6);
    const cdj::Ereignis* e = x.zust(1, SLauf::s_von(49.0));
    PRUEF(e && e->status == 2);
    if (e) PRUEF_NAH(e->quell_beat, 32.0 + (e->beat - 48.0), 1.5 * FRAME);
    PRUEF(!x.kern->deck(1).loop_aktiv());
    // no shadow is left: a second loop and its off return again to a new shadow only after a new displacement (slip still on)
  }
  // a) negative control: without slip the head stays in the loop's run when the loop is switched off at 48 (8 beats = 2 loops later)
  {
    SLauf x(ab.pfad);
    x.laden_und_warten(1);
    x.start(1, 16.0, 0.0);
    x.loop(1, 40.0, 4.0);
    x.loop(1, 48.0, 0.0);
    x.bis(SLauf::s_von(52.0));
    const cdj::Ereignis* e = x.zust(1, SLauf::s_von(49.0));
    PRUEF(e && e->status == 2);
    if (e) PRUEF_NAH(e->quell_beat, 24.0 + (e->beat - 48.0), 1.5 * FRAME);  // 24 (loop start) + 1, not 32 + 1
  }

  // b) slip on, jump +16 at 40 (source 24 -> 40), slip off at 44: back on the shadow 24 + 4 = 28
  {
    SLauf x(ab.pfad);
    x.laden_und_warten(1);
    x.start(1, 16.0, 0.0);
    x.slip(1, true);
    x.sprung(1, 40.0, 16.0);
    x.bis(SLauf::s_von(44.0));
    const cdj::Ereignis* mid = x.zust(1, SLauf::s_von(42.0));
    PRUEF(mid && mid->status == 2);
    if (mid) PRUEF_NAH(mid->quell_beat, 40.0 + (mid->beat - 40.0), 1.5 * FRAME);
    const int64_t aus = x.slip(1, false);
    x.bis(SLauf::s_von(48.0));
    PRUEF(x.quittung(aus, 1) && x.quittung(aus, 2) && x.quittung(aus, 3));
    const cdj::Ereignis* e = x.zust(1, SLauf::s_von(45.0));
    PRUEF(e && e->status == 2);
    if (e) PRUEF_NAH(e->quell_beat, 24.0 + (e->beat - 40.0), 1.5 * FRAME);
  }

  // c) slip on, hot cue 1 (source 48, phase 0) at 40, then loop 2 at 41, loop off at 45: the shadow of the hot cue, 24 + 5 = 29
  {
    SLauf x(ab.pfad);
    x.laden_und_warten(1);
    x.hotcue_setzen(1, 1, 48.0);
    x.start(1, 16.0, 0.0);
    x.slip(1, true);
    x.hotcue(1, 40.0, 1);
    x.loop(1, 41.0, 2.0);
    x.loop(1, 45.0, 0.0);
    x.bis(SLauf::s_von(50.0));
    const cdj::Ereignis* hc = x.zust(1, SLauf::s_von(40.5));
    PRUEF(hc && hc->status == 2);
    if (hc) PRUEF_NAH(hc->quell_beat, 48.0 + (hc->beat - 40.0), 1.5 * FRAME);
    const cdj::Ereignis* e = x.zust(1, SLauf::s_von(46.0));
    PRUEF(e && e->status == 2);
    if (e) PRUEF_NAH(e->quell_beat, 24.0 + (e->beat - 40.0), 1.5 * FRAME);  // 29 at beat 45, 30 at 46
  }

  // d) slip off without a shadow does not move the head (switch on, nothing displaced, switch off)
  {
    SLauf x(ab.pfad);
    x.laden_und_warten(1);
    x.start(1, 16.0, 0.0);
    x.slip(1, true);
    x.bis(SLauf::s_von(30.0));
    const int64_t aus = x.slip(1, false);
    x.bis(SLauf::s_von(36.0));
    PRUEF(x.quittung(aus, 3));
    PRUEF(x.quell_gleich(31.0, -16.0, 1.5 * FRAME));
    PRUEF(x.quell_gleich(35.0, -16.0, 1.5 * FRAME));
  }

  // e) stop clears the shadow: slip on, jump +8 at 40 (shadow), stop at 42, start at 44 from source 30, slip off at 50 moves nothing
  {
    SLauf x(ab.pfad);
    x.laden_und_warten(1);
    x.start(1, 16.0, 0.0);
    x.slip(1, true);
    x.sprung(1, 40.0, 8.0);
    x.stopp(1, 42.0);
    x.start(1, 44.0, 30.0);
    x.bis(SLauf::s_von(50.0));
    x.slip(1, false);
    x.bis(SLauf::s_von(54.0));
    PRUEF(x.quell_gleich(52.0, 30.0 - 44.0, 1.5 * FRAME));
  }
  // e) a new load clears the switch: after it a loop left by loop off stays on its own run (b0 + 4 start 9, off at b0 + 12 -> 9 + 1)
  {
    SLauf x(ab.pfad);
    x.laden_und_warten(1);
    x.start(1, 16.0, 0.0);
    x.slip(1, true);
    x.bis(SLauf::s_von(20.0));
    const int64_t l = x.laden(1, MID);  // fader closed: a running deck may be loaded (as in test_kern_deck_roll m)
    x.bis(x.kern->sample() + 40 * N);
    PRUEF(x.quittung(l, 2));
    const double b0 = std::ceil(x.kern->karte().beat_at(static_cast<double>(x.kern->sample()))) + 2.0;
    x.start(1, b0, 5.0);
    x.loop(1, b0 + 4.0, 4.0);
    x.loop(1, b0 + 12.0, 0.0);
    x.bis(SLauf::s_von(b0 + 15.0));
    const cdj::Ereignis* e = x.zust(1, SLauf::s_von(b0 + 13.0));
    PRUEF(e && e->status == 2);
    if (e) PRUEF_NAH(e->quell_beat, 9.0 + (e->beat - (b0 + 12.0)), 1.5 * FRAME);  // slip would have put it on 17 + 1
  }

  // f) receipts 1, 2, 3 on a loaded deck and on an empty one
  {
    SLauf x(ab.pfad);
    x.laden_und_warten(1);
    const int64_t a1 = x.slip(1, true), a2 = x.slip(2, true), a3 = x.slip(2, false);
    x.bis(x.kern->sample() + 4 * N);
    for (int64_t i : {a1, a2, a3}) PRUEF(x.quittung(i, 1) && x.quittung(i, 2) && x.quittung(i, 3) && !x.quittung(i, 6));
  }

  // g) loop length with a fixed start is a displacing event: loop 4 at 40 (shadow 24 at 40), length 8 at 42, loop off at 46 -> 24 + 6
  {
    SLauf x(ab.pfad);
    x.laden_und_warten(1);
    x.start(1, 16.0, 0.0);
    x.slip(1, true);
    x.loop_laenge(1, 40.0, 24.0, 4.0);
    x.loop_laenge(1, 42.0, 24.0, 8.0);
    x.loop(1, 46.0, 0.0);
    x.bis(SLauf::s_von(50.0));
    const cdj::Ereignis* e = x.zust(1, SLauf::s_von(47.0));
    PRUEF(e && e->status == 2);
    if (e) PRUEF_NAH(e->quell_beat, 24.0 + (e->beat - 40.0), 1.5 * FRAME);
  }

  // h) slip off with a running loop: the head goes onto the shadow and the loop is gone, status 2
  {
    SLauf x(ab.pfad);
    x.laden_und_warten(1);
    x.start(1, 16.0, 0.0);
    x.slip(1, true);
    x.loop(1, 40.0, 4.0);
    x.bis(SLauf::s_von(44.5));
    PRUEF(x.kern->deck(1).loop_aktiv());
    x.slip(1, false);
    x.bis(SLauf::s_von(48.0));
    PRUEF(!x.kern->deck(1).loop_aktiv());
    const cdj::Ereignis* e = x.zust(1, SLauf::s_von(46.0));
    PRUEF(e && e->status == 2);
    if (e) PRUEF_NAH(e->quell_beat, 24.0 + (e->beat - 40.0), 1.5 * FRAME);
  }

  // i) a shadow behind the end of the material: loop 4 at 56 (source 40..44), the shadow reaches 64 at beat 80, loop off at 82 ends the
  //    deck like the normal end (status 1, no crash, no loop)
  {
    SLauf x(ab.pfad);
    x.laden_und_warten(1);
    x.start(1, 16.0, 0.0);
    x.slip(1, true);
    x.loop(1, 56.0, 4.0);
    const int64_t aus = x.loop(1, 82.0, 0.0);
    x.bis(SLauf::s_von(85.0));
    PRUEF(x.quittung(aus, 2));
    const cdj::Ereignis* e = x.zust(1, SLauf::s_von(84.0));
    PRUEF(e && e->status == 1 && !x.kern->deck(1).loop_aktiv() && !x.kern->deck(1).laeuft());
  }

  // j) slip on, loop 4 at 40 (shadow 24 at 40), roll of 1 beat at 42 (old loop remembered), slip off at 44, roll release at 47:
  //    at 44 the head is on the slip shadow 24 + 4 = 28 and stays on its run (status 2, no loop), the release at 47 changes nothing
  {
    SLauf x(ab.pfad);
    x.laden_und_warten(1);
    x.start(1, 16.0, 0.0);
    x.slip(1, true);
    x.loop(1, 40.0, 4.0);
    const int64_t r = x.roll(1, 42.0, 1.0);
    x.bis(SLauf::s_von(44.0));
    const cdj::Ereignis* im = x.zust(1, SLauf::s_von(43.0));
    PRUEF(x.quittung(r, 2) && im && im->status == 4);
    x.slip(1, false);
    x.bis(SLauf::s_von(46.0));
    PRUEF(!x.kern->deck(1).loop_aktiv());
    const cdj::Ereignis* e = x.zust(1, SLauf::s_von(45.0));
    PRUEF(e && e->status == 2);
    if (e) PRUEF_NAH(e->quell_beat, 24.0 + (e->beat - 40.0), 1.5 * FRAME);
    const int64_t los = x.roll(1, 47.0, 0.0);
    x.bis(SLauf::s_von(50.0));
    PRUEF(x.quittung(los, 2) && !x.kern->deck(1).loop_aktiv());
    const cdj::Ereignis* n = x.zust(1, SLauf::s_von(48.5));
    PRUEF(n && n->status == 2);
    if (n) PRUEF_NAH(n->quell_beat, 24.0 + (n->beat - 40.0), 1.5 * FRAME);
  }

  // k) section 4.4 "stop clears the shadow" holds for the controller's pause too: slip on, loop 4 at 40, play (pause) at 43, play again
  //    at 63, loop off at 70. The pause must not be counted into the jump: same head as without slip.
  {
    double nach[2] = {0.0, 0.0};
    for (int slip = 0; slip < 2; ++slip) {
      SLauf x(ab.pfad);
      x.laden_und_warten(1);
      x.start(1, 16.0, 0.0);
      x.slip(1, slip == 1);
      x.loop(1, 40.0, 4.0);
      x.bis(SLauf::s_von(43.0));
      x.test_hand("deck/1/play", 127.0f, x.kern->sample());  // a press acts on the deck as it is at the press
      x.bis(SLauf::s_von(62.0));
      PRUEF(!x.kern->deck(1).laeuft() && x.kern->deck(1).loop_aktiv());
      x.test_hand("deck/1/play", 127.0f, x.kern->sample());
      x.bis(SLauf::s_von(66.0));
      x.loop(1, 70.0, 0.0);  // sent after the pause: a press of the hand takes waiting deck parts back
      x.bis(SLauf::s_von(73.0));
      const cdj::Ereignis* e = x.zust(1, SLauf::s_von(71.0));
      PRUEF(e && e->status == 2);
      if (e) nach[slip] = e->quell_beat - e->beat;
    }
    std::printf("k: source minus master beat after loop off: without slip %.6f, with slip %.6f\n", nach[0], nach[1]);
    PRUEF_NAH(nach[1], nach[0], 1.5 * FRAME);
  }
  // l) the same for a deck that ran out: slip on, jump +36 at 40 (shadow), the deck ends at 44, hot cue 1, play, slip off moves nothing
  {
    SLauf x(ab.pfad);
    x.laden_und_warten(1);
    x.hotcue_setzen(1, 1, 8.0);
    x.start(1, 16.0, 0.0);
    x.slip(1, true);
    x.sprung(1, 40.0, 36.0);
    x.bis(SLauf::s_von(46.0));
    PRUEF(!x.kern->deck(1).laeuft());
    x.hotcue(1, 46.5, 1);
    x.bis(SLauf::s_von(47.5));
    x.test_hand("deck/1/play", 127.0f, x.kern->sample());
    x.bis(SLauf::s_von(52.0));
    const cdj::Ereignis* vor = x.zust(1, SLauf::s_von(51.0));
    PRUEF(vor && vor->status == 2);
    const double davor = vor ? vor->quell_beat - vor->beat : 1e9;
    x.slip(1, false);
    x.bis(SLauf::s_von(55.0));
    const cdj::Ereignis* e = x.zust(1, SLauf::s_von(54.0));
    PRUEF(e && e->status == 2);
    if (e) PRUEF_NAH(e->quell_beat - e->beat, davor, 1.5 * FRAME);
  }
  // m) the controller's cue clears the shadow too. Every later start clears it as well, so it is read inside the stop ramp, where the
  //    deck still runs and the state record still carries a shadow: slip on, jump +36 at 40 (shadow), cue at 42, one cycle later
  {
    SLauf x(ab.pfad);
    x.laden_und_warten(1);
    x.start(1, 16.0, 0.0);
    x.slip(1, true);
    x.sprung(1, 40.0, 36.0);
    x.bis(SLauf::s_von(42.0));
    auto f = std::make_unique<cdj_z_echtzeit>();
    std::memset(f.get(), 0, sizeof *f);
    x.kern->abbild(*f);
    PRUEF(std::isfinite(f->decks[0].schatten_quell_beat));  // control: the jump left a shadow
    x.test_hand("deck/1/cue", 127.0f, x.kern->sample());
    x.ein_zyklus();
    PRUEF(x.kern->deck(1).laeuft() && x.kern->deck(1).stoppt());
    x.kern->abbild(*f);
    std::printf("m: shadow in the stop ramp of the cue: %f\n", f->decks[0].schatten_quell_beat);
    PRUEF(std::isnan(f->decks[0].schatten_quell_beat));
  }
  PRUEF_ENDE();
}
