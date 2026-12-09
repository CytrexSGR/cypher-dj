// Roll with shadow in the core (rollslip task 1, INTERFACES 4.4 /k/deck/roll, 5.5 status 4, 7.4 LED deck<n>_roll), no JACK.
// A roll loops the head over the roll length while the shadow (two numbers: master beat b0, source beat q0) keeps running 1:1 with the
// master; the release puts the head on q0 + (b - b0), wrapped into a loop that ran before. Frame: tests/core35.h (carrier material).
//   a) the numbers of contract/sequences/roll.jsonl: start 16 from source 0, roll 1 beat at 40, status 4 and q 24.5 at 42.5, off at 44 ->
//      q 28.0 within one frame, status 2 (golden: q 30.0 at 46); no allocation in the callback across it
//   b) roll inside a loop of 4 beats: the release returns into the loop at the shadow, status 3 again
//   c) a jump during a roll first returns to the shadow, then jumps; d) a hot cue likewise (phase of the shadow); e) a loop likewise
//   f) roll on a stopped deck: acknowledged 2, status 1, a later start has no roll; a release without a roll changes nothing
//   g) a second roll-on with another length keeps the first shadow
//   h) LED deck<n>_roll is derived by the kern: 1 during the roll, 0 after; deck<n>_loop is 0 during a roll
//   i) start and stop during a roll end it without return (status 2 / 1 afterwards, no loop left)
//   j) a roll window that leaves the material is refused (6, ausserhalb_bereich)
//   k) controller cue and controller pause during a roll end it (no stale LED, no roll loop left, a later play has no roll)
//   l) a version swap during a roll ends it with the return to the shadow (spec 3.1), the swap then keeps the head
//   m) load and unload during a roll end it without return; a later start has no roll
//   n) a jog grab and o) a grid change during a roll end it first (return to the shadow)
//   p) a second roll-on inside a loop keeps the loop that ran before the first one: the release returns into it
#include <new>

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

struct Led {
  int64_t sample;
  uint8_t note, wert;
};

// A run that also collects the LED messages of the kern (what main.cpp would write into the JACK MIDI buffer) after every cycle.
struct RLauf : Lauf {
  std::vector<Led> led;
  explicit RLauf(const std::string& ab) : Lauf(ab) {}
  void bis(int64_t s) {
    while (kern->sample() < s) {
      zyklen(kern->sample() + N);
      uint8_t puf[cdj::Kern::LED_MAX_JE_ZYKLUS][3];
      const int n = kern->hand_led_hole(puf, cdj::Kern::LED_MAX_JE_ZYKLUS);
      for (int i = 0; i < n; ++i)
        if (puf[i][0] == 0x90) led.push_back({kern->sample(), puf[i][1], puf[i][2]});
    }
  }
  int led_bei(uint8_t note, int64_t s) const {  // last value sent for the note until sample s (-1: nothing sent)
    int w = -1;
    for (const Led& l : led)
      if (l.note == note && l.sample <= s) w = l.wert;
    return w;
  }
  cdj::Befehl teil(int art, int deck, double ab, int politik = 1) {
    cdj::Befehl b = neu(art, "andreas");
    b.deck = deck;
    b.ab_beat = ab;
    b.politik = politik;
    return b;
  }
  int64_t roll(int deck, double ab, double laenge, int politik = 1) {
    cdj::Befehl b = teil(cdj::Befehl::DECK_ROLL, deck, ab, politik);
    b.wert_beats = laenge;
    b.nr = 0;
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
  int64_t entladen(int deck) {
    cdj::Befehl b = neu(cdj::Befehl::DECK_ENTLADEN, "andreas");
    b.deck = deck;
    return sende(b);
  }
  int64_t scrub(int deck, int phase, double delta_beats) {  // immediate, no receipt
    cdj::Befehl b = neu(cdj::Befehl::DECK_SCRUB, "andreas");
    b.deck = deck;
    b.nr = phase;
    b.wert_beats = delta_beats;
    return sende(b);
  }
  int64_t raster_setzen(int deck, int64_t versatz_frames) {
    cdj::Befehl b = neu(cdj::Befehl::DECK_RASTER, "andreas");
    b.deck = deck;
    std::snprintf(b.material_id, sizeof b.material_id, "%s", MID);
    b.bpm = 128.0;
    b.fassung = 1;
    b.versatz_f = versatz_frames;
    return sende(b);
  }
  int64_t tausch(int deck, double ab, double bpm) {
    cdj::Befehl b = neu(cdj::Befehl::DECK_TAUSCH, "andreas");
    b.deck = deck;
    b.ab_beat = ab;
    b.bpm = bpm;
    b.fassung = 1;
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
  Arbeitsbestand ab("test_kern_deck_roll");
  traeger(ab.pfad, MID);
  // the second version of the same music for the swap in l): the generator replaces a whole material, so it writes into a second store
  // and the version folder is copied beside the first one
  Arbeitsbestand ab2("test_kern_deck_roll_v2");
  traeger(ab2.pfad, MID, "--bpm 130");
  PRUEF(std::system(("cp -r " + ab2.pfad + "/" + MID + "/fassungen/130000_r1 " + ab.pfad + "/" + MID + "/fassungen/").c_str()) == 0);

  // a) golden numbers of roll.jsonl
  {
    RLauf x(ab.pfad);
    x.laden_und_warten(1);
    x.start(1, 16.0, 0.0);
    const int64_t on = x.roll(1, 40.0, 1.0, 0), off = x.roll(1, 44.0, 0.0, 0);
    x.bewachen = true;
    x.bis(RLauf::s_von(48.0));
    x.bewachen = false;
    PRUEF(g_allokationen == 0);  // g) no allocation in the callback across roll on and off
    PRUEF(x.quittung(on, 1) && x.quittung(on, 2) && x.quittung(on, 2)->sample == 900000);
    PRUEF(x.quittung(off, 1) && x.quittung(off, 2) && x.quittung(off, 2)->sample == 990000);
    PRUEF(!x.quittung(on, 6) && !x.quittung(off, 6));
    const cdj::Ereignis* e0 = x.zust(1, 956250);  // beat 42.5: the roll head sits on 24 + frac(beat - 40)
    PRUEF(e0 && e0->status == 4);
    if (e0) {
      PRUEF_NAH(e0->quell_beat, 24.0 + std::fmod(e0->beat - 40.0, 1.0), 2 * FRAME);
      PRUEF_NAH(e0->quell_beat, 24.5, 0.06);
    }
    const cdj::Ereignis* e1 = x.zust(1, 990000 + 2 * N);  // after the release: the shadow, 24 + (beat - 40), within one frame
    PRUEF(e1 && e1->status == 2);
    if (e1) PRUEF_NAH(e1->quell_beat, 24.0 + (e1->beat - 40.0), 1.5 * FRAME);
    const cdj::Ereignis* e2 = x.zust(1, 1035000);
    PRUEF(e2 && e2->status == 2);
    if (e2) PRUEF_NAH(e2->quell_beat, 30.0, 0.06);
    // negative control: without the roll the head would have been at the same place, so check that the roll really moved it
    const cdj::Ereignis* em = x.zust(1, RLauf::s_von(43.9));
    PRUEF(em && em->status == 4 && em->quell_beat < 25.0 + 1e-3);  // still inside the roll window while the shadow is at 27.9
  }

  // b) roll inside a loop of 4 beats started at 32 (source 24..28): the release returns into the loop at the shadow
  {
    RLauf x(ab.pfad);
    x.laden_und_warten(1);
    x.start(1, 8.0, 0.0);
    x.loop(1, 32.0, 4.0);
    x.roll(1, 41.0, 0.5);
    x.roll(1, 45.0, 0.0);
    x.bis(RLauf::s_von(52.0));
    const cdj::Ereignis* in = x.zust(1, RLauf::s_von(43.3));
    PRUEF(in && in->status == 4 && in->quell_beat >= 25.0 - 1e-6 && in->quell_beat <= 25.5 + 1e-6);
    for (double b : {45.1, 46.6, 49.3, 51.5}) {
      const cdj::Ereignis* e = x.zust(1, RLauf::s_von(b));
      PRUEF(e && e->status == 3);
      if (e) PRUEF_NAH(e->quell_beat, 24.0 + std::fmod(e->beat - 32.0, 4.0), 2 * FRAME);
    }
    PRUEF(x.led_bei(65, RLauf::s_von(43.3)) == 0 && x.led_bei(65, RLauf::s_von(49.0)) == 127);  // h) loop LED rests during the roll
    PRUEF(x.led_bei(66, RLauf::s_von(43.3)) == 127 && x.led_bei(66, RLauf::s_von(49.0)) == 0);   // h) roll LED
  }

  // c) a jump during a roll first returns to the shadow (24 + 3.3), then jumps by 2 beats; roll length 0.4 so that the roll head
  //    (24.1 at that moment) differs from the shadow (27.3)
  {
    RLauf x(ab.pfad);
    x.laden_und_warten(1);
    x.start(1, 16.0, 0.0);
    x.roll(1, 40.0, 0.4);
    const int64_t sp = x.sprung(1, 43.3, 2.0);
    x.bis(RLauf::s_von(46.0));
    PRUEF(x.quittung(sp, 2) && !x.quittung(sp, 6));
    const cdj::Ereignis* in = x.zust(1, RLauf::s_von(42.0));
    PRUEF(in && in->status == 4 && in->quell_beat >= 24.0 - 1e-6 && in->quell_beat <= 24.4 + 1e-6);
    const cdj::Ereignis* e = x.zust(1, RLauf::s_von(44.0));
    PRUEF(e && e->status == 2);
    if (e) PRUEF_NAH(e->quell_beat, 24.0 + 3.3 + 2.0 + (e->beat - 43.3), 1.5 * FRAME);
    PRUEF(x.led_bei(66, RLauf::s_von(44.0)) == 0);
  }

  // d) a hot cue during a roll: phase-true to the shadow (27.3 -> phase 0.3), not to the roll head (24.1)
  {
    RLauf x(ab.pfad);
    x.laden_und_warten(1);
    x.hotcue_setzen(1, 1, 8.0);
    x.start(1, 16.0, 0.0);
    x.roll(1, 40.0, 0.4);
    const int64_t hc = x.hotcue(1, 43.3, 1);
    x.bis(RLauf::s_von(46.0));
    PRUEF(x.quittung(hc, 2));
    const cdj::Ereignis* e = x.zust(1, RLauf::s_von(44.0));
    PRUEF(e && e->status == 2);
    if (e) PRUEF_NAH(e->quell_beat, 8.3 + (e->beat - 43.3), 1.5 * FRAME);
  }

  // e) a loop during a roll: the roll ends first, the loop starts at the head on the shadow (27 at beat 43)
  {
    RLauf x(ab.pfad);
    x.laden_und_warten(1);
    x.start(1, 16.0, 0.0);
    x.roll(1, 40.0, 1.0);
    const int64_t lp = x.loop(1, 43.0, 2.0);
    x.bis(RLauf::s_von(48.0));
    PRUEF(x.quittung(lp, 2));
    for (double b : {44.2, 46.9, 47.6}) {
      const cdj::Ereignis* e = x.zust(1, RLauf::s_von(b));
      PRUEF(e && e->status == 3);
      if (e) PRUEF(e->quell_beat >= 27.0 - 1e-3 && e->quell_beat <= 29.0 + 1e-3);
    }
    PRUEF(x.led_bei(66, RLauf::s_von(44.0)) == 0 && x.led_bei(65, RLauf::s_von(44.0)) == 127);
  }

  // f) roll on a stopped deck: acknowledged, no effect; a later start has no roll; a release without a roll changes nothing
  {
    RLauf x(ab.pfad);
    x.laden_und_warten(1);
    x.start(1, 8.0, 0.0);
    x.stopp(1, 12.0);
    const int64_t on = x.roll(1, 16.0, 1.0);
    x.start(1, 20.0, 3.0);
    const int64_t off = x.roll(1, 26.0, 0.0);
    x.bis(RLauf::s_von(30.0));
    PRUEF(x.quittung(on, 2) && !x.quittung(on, 6));
    const cdj::Ereignis* st = x.zust(1, RLauf::s_von(17.0));
    PRUEF(st && st->status == 1);
    PRUEF(x.led_bei(66, RLauf::s_von(17.0)) != 127);
    for (double b : {23.3, 25.5, 28.4}) {
      const cdj::Ereignis* e = x.zust(1, RLauf::s_von(b));
      PRUEF(e && e->status == 2);
      if (e) PRUEF_NAH(e->quell_beat, 3.0 + (e->beat - 20.0), 1.5 * FRAME);
    }
    PRUEF(x.quittung(off, 2) && !x.quittung(off, 6));
  }

  // g) a second roll-on with another length restarts the roll at the current head and keeps the first shadow
  {
    RLauf x(ab.pfad);
    x.laden_und_warten(1);
    x.start(1, 16.0, 0.0);
    x.roll(1, 40.0, 1.0);
    x.roll(1, 42.25, 0.5);
    x.roll(1, 46.0, 0.0);
    x.bis(RLauf::s_von(49.0));
    const cdj::Ereignis* a1 = x.zust(1, RLauf::s_von(41.5));
    PRUEF(a1 && a1->status == 4 && a1->quell_beat >= 24.0 - 1e-6 && a1->quell_beat <= 25.0 + 1e-6);
    const cdj::Ereignis* a2 = x.zust(1, RLauf::s_von(44.3));  // second roll: window starts at the head of beat 42.25 (24.25)
    PRUEF(a2 && a2->status == 4 && a2->quell_beat >= 24.25 - 1e-6 && a2->quell_beat <= 24.75 + 1e-6);
    const cdj::Ereignis* e = x.zust(1, RLauf::s_von(47.0));
    PRUEF(e && e->status == 2);
    if (e) PRUEF_NAH(e->quell_beat, 24.0 + (e->beat - 40.0), 1.5 * FRAME);  // 31 at beat 47: the first shadow, not 24.25 + 4.75
  }

  // i) start and stop during a roll end it without return
  {
    RLauf x(ab.pfad);
    x.laden_und_warten(1);
    x.start(1, 16.0, 0.0);
    x.roll(1, 30.0, 1.0);
    x.start(1, 33.0, 10.0);   // a start on the running deck ends the roll (the loop goes with it)
    x.roll(1, 36.0, 1.0);
    x.stopp(1, 38.0);         // a stop ends the roll
    x.start(1, 41.0, 20.0);
    x.bis(RLauf::s_von(45.0));
    const cdj::Ereignis* a = x.zust(1, RLauf::s_von(32.0));
    PRUEF(a && a->status == 4);
    for (double b : {34.5, 35.5, 44.3}) {
      const cdj::Ereignis* e = x.zust(1, RLauf::s_von(b));
      PRUEF(e && e->status == 2);
      if (e) PRUEF_NAH(e->quell_beat, b < 40.0 ? 10.0 + (e->beat - 33.0) : 20.0 + (e->beat - 41.0), 1.5 * FRAME);
    }
    const cdj::Ereignis* s = x.zust(1, RLauf::s_von(39.5));
    PRUEF(s && s->status == 1);
    PRUEF(x.led_bei(66, RLauf::s_von(34.0)) == 0 && x.led_bei(66, RLauf::s_von(39.5)) == 0 && x.led_bei(66, RLauf::s_von(44.0)) == 0);
  }

  // j) a roll window that leaves the material is refused like a loop (65 beats of material with the tail, head at 63.5, roll of 2 beats)
  {
    RLauf x(ab.pfad);
    x.laden_und_warten(1);
    x.start(1, 8.0, 50.0);
    const int64_t r = x.roll(1, 21.5, 2.0);
    x.bis(RLauf::s_von(22.0));
    PRUEF(x.quittung(r, 6) && x.quittung(r, 6)->grund == "ausserhalb_bereich");
    const cdj::Ereignis* e = x.zust(1, RLauf::s_von(21.8));
    PRUEF(e && e->status == 2);
    PRUEF(x.led_bei(66, RLauf::s_von(21.8)) != 127);
  }
  // k) controller cue (hand art 4) and controller pause (hand art 2) during a roll: the roll ends, the deck stops, no stale LED, a later
  //    controller play (hand art 1, keeps a held loop) runs 1:1 with the master and without a loop
  for (const char* taste : {"deck/1/cue", "deck/1/play"}) {
    RLauf x(ab.pfad);
    x.laden_und_warten(1);
    x.start(1, 16.0, 0.0);
    x.roll(1, 40.0, 0.4);
    x.bis(RLauf::s_von(43.3));
    PRUEF(x.led_bei(66, RLauf::s_von(43.3)) == 127);
    x.test_hand(taste, 1.0f, RLauf::s_von(43.3));
    x.test_hand(taste, 0.0f, RLauf::s_von(43.3) + 50);
    x.bis(RLauf::s_von(46.0));
    const cdj::Ereignis* st = x.zust(1, RLauf::s_von(45.0));
    PRUEF(st && st->status == 1);
    PRUEF(!x.kern->deck(1).laeuft() && !x.kern->deck(1).loop_aktiv());
    PRUEF(x.led_bei(66, RLauf::s_von(45.0)) == 0 && x.led_bei(65, RLauf::s_von(45.0)) != 127);
    x.test_hand("deck/1/play", 1.0f, RLauf::s_von(47.0));
    x.bis(RLauf::s_von(52.0));
    const cdj::Ereignis* e = x.zust(1, RLauf::s_von(51.0));
    PRUEF(e && e->status == 2);
    PRUEF(x.kern->deck(1).laeuft() && !x.kern->deck(1).loop_aktiv());
    PRUEF(x.led_bei(66, RLauf::s_von(51.0)) == 0);
  }

  // l) a version swap during a roll: the roll ends with the return to the shadow (42 + 1.3 at the swap beat 59.3), the swap keeps that head
  {
    RLauf x(ab.pfad);
    x.laden_und_warten(1);
    x.start(1, 16.0, 0.0);
    const int64_t tw = x.tausch(1, 59.3, 130.0);
    x.roll(1, 58.0, 0.4);
    x.bis(RLauf::s_von(62.0));
    PRUEF(x.quittung(tw, 3) && !x.quittung(tw, 6) && !x.quittung(tw, 7));
    const cdj::Ereignis* in = x.zust(1, RLauf::s_von(59.0));
    PRUEF(in && in->status == 4 && in->quell_beat >= 42.0 - 1e-6 && in->quell_beat <= 42.4 + 1e-6);
    const cdj::Ereignis* e = x.zust(1, RLauf::s_von(60.5));
    PRUEF(e && e->status == 2 && e->basis_bpm == 130.0);
    if (e) PRUEF_NAH(e->quell_beat, 42.0 + (e->beat - 58.0), 0.06);
    PRUEF(x.kern->deck(1).material() && x.kern->deck(1).material()->basis_bpm == 130.0);
    PRUEF(!x.kern->deck(1).loop_aktiv() && x.led_bei(66, RLauf::s_von(60.5)) == 0);
  }

  // m) load and unload during a roll (fader closed, so the running deck may be loaded): the roll is gone, a later start has no roll
  for (int entladen : {0, 1}) {
    RLauf x(ab.pfad);
    x.laden_und_warten(1);
    x.start(1, 16.0, 0.0);
    x.roll(1, 30.0, 1.0);
    x.bis(RLauf::s_von(31.5));
    PRUEF(x.led_bei(66, RLauf::s_von(31.5)) == 127);
    if (entladen) x.entladen(1);
    else x.laden(1, MID);
    x.bis(x.kern->sample() + 40 * N);
    PRUEF(x.led_bei(66, x.kern->sample()) == 0);
    if (!entladen) {
      const double b0 = std::ceil(x.kern->karte().beat_at(static_cast<double>(x.kern->sample()))) + 2.0;
      x.start(1, b0, 5.0);
      x.bis(RLauf::s_von(b0 + 4.5));
      const cdj::Ereignis* e = x.zust(1, RLauf::s_von(b0 + 3.5));
      PRUEF(e && e->status == 2 && !x.kern->deck(1).loop_aktiv());
      if (e) PRUEF_NAH(e->quell_beat, 5.0 + (e->beat - b0), 1.5 * FRAME);
    } else {
      PRUEF(!x.kern->deck(1).geladen());
    }
  }

  // n) a jog grab during a roll: the roll ends first, the head is back on the shadow (a grab without travel keeps the phase)
  {
    RLauf x(ab.pfad);
    x.laden_und_warten(1);
    x.start(1, 16.0, 0.0);
    x.roll(1, 40.0, 0.4);
    x.bis(RLauf::s_von(43.3));
    x.scrub(1, 1, 0.0);
    x.bis(RLauf::s_von(43.6));
    x.scrub(1, 3, 0.0);
    x.bis(RLauf::s_von(47.0));
    PRUEF(x.led_bei(66, RLauf::s_von(43.5)) == 0 && !x.kern->deck(1).loop_aktiv());
    const cdj::Ereignis* e = x.zust(1, RLauf::s_von(46.0));
    PRUEF(e && e->status == 2);
    if (e) PRUEF_NAH(e->quell_beat, 24.0 + (e->beat - 40.0), 0.05);
  }

  // o) a grid change during a roll (versatz 0 moves nothing, but the roll ends first with the return to the shadow)
  {
    RLauf x(ab.pfad);
    x.laden_und_warten(1);
    x.start(1, 16.0, 0.0);
    x.roll(1, 40.0, 0.4);
    x.bis(RLauf::s_von(43.3));
    const int64_t r = x.raster_setzen(1, 0);
    x.bis(RLauf::s_von(46.0));
    PRUEF(x.quittung(r, 1) && !x.quittung(r, 6));
    PRUEF(x.led_bei(66, RLauf::s_von(45.0)) == 0 && !x.kern->deck(1).loop_aktiv());
    const cdj::Ereignis* e = x.zust(1, RLauf::s_von(45.0));
    PRUEF(e && e->status == 2);
    if (e) PRUEF_NAH(e->quell_beat, 24.0 + (e->beat - 40.0), 1.5 * FRAME);
  }

  // p) a loop of 4 beats at 32 (source 24..28), a roll of 0.5 at 41, a second roll-on of 0.25 at 42.25, off at 45: back in the loop
  {
    RLauf x(ab.pfad);
    x.laden_und_warten(1);
    x.start(1, 8.0, 0.0);
    x.loop(1, 32.0, 4.0);
    x.roll(1, 41.0, 0.5);
    x.roll(1, 42.25, 0.25);
    x.roll(1, 45.0, 0.0);
    x.bis(RLauf::s_von(52.0));
    const cdj::Ereignis* in = x.zust(1, RLauf::s_von(43.6));
    PRUEF(in && in->status == 4);
    for (double b : {45.3, 47.1, 51.4}) {
      const cdj::Ereignis* e = x.zust(1, RLauf::s_von(b));
      PRUEF(e && e->status == 3);
      if (e) PRUEF_NAH(e->quell_beat, 24.0 + std::fmod(e->beat - 32.0, 4.0), 2 * FRAME);
    }
    PRUEF(x.led_bei(66, RLauf::s_von(49.0)) == 0 && x.led_bei(65, RLauf::s_von(49.0)) == 127);
  }
  PRUEF_ENDE();
}
