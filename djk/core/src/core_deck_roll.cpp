// Roll and slip in the callback (rollslip tasks 1 and 2). Declarations: core.h, state: deck_roll.h and
// DeckWerk (deck_factory.h). Roll: a loop of laenge_beats from the head while the key is held; the shadow (b0, q0) keeps running 1:1 with the
// master beat on the source timeline, so the release puts the head back where the music would be. All fixed fields, no allocation.
#include <algorithm>
#include <cmath>

#include "cypherdj/rendition.h"
#include "cypherdj/core.h"

namespace cdj {

void Kern::roll_ausfuehren(DeckAktion& a, int64_t s) {
  DeckWerk& w = *decks_;
  const int d = a.deck - 1;
  Deck& dk = w.deck[d];
  RollStand& r = w.roll[d];
  const double b = plan_.karte().beat_at(static_cast<double>(s));
  const int ok = (a.verspaetet || a.verschoben) ? 5 : 2;
  auto quitt = [&](int status, const char* grund = "") {  // a controller key (hand art 10) has no command id and gets no receipt
    if (!a.hand) quittung(a.id, a.quelle, status, s, b, grund);
  };
  if (!(a.wert_beats > 0.0)) {  // release; without a roll nothing changes
    roll_beenden(d, s);
    return quitt(ok);
  }
  const Material* m = dk.material();
  if (!m || !dk.laeuft()) return quitt(ok);  // a stopped deck has nothing to repeat
  const double l_x = a.wert_beats * (FRAMES_JE_MINUTE / m->basis_bpm);
  const int64_t a_f = dk.frame_bei(s), l_f = std::llround(l_x);
  if (a_f < 0 || a_f + static_cast<int64_t>(std::ceil(l_x)) > m->frames) return quitt(6, "ausserhalb_bereich");
  if (!r.an) {  // the first roll-on sets the shadow; a second one only restarts the loop at the head and keeps it
    r = RollStand{};
    r.an = true;
    r.b0 = b;
    r.q0 = dk.quell_beat_bei(s);
    r.hatte_loop = dk.loop_aktiv();
    if (r.hatte_loop) {
      r.alt_a = dk.loop_anfang();
      r.alt_l = dk.loop_laenge();
      r.alt_lx = dk.loop_laenge_exakt();
    }
  }
  dk.loop_an(s, a_f, l_f, l_x);
  quitt(ok);
}

bool Kern::roll_beenden(int d, int64_t s) {
  DeckWerk& w = *decks_;
  RollStand& r = w.roll[d];
  if (!r.an) return false;
  Deck& dk = w.deck[d];
  const Material* m = dk.material();
  const RollStand alt = r;
  r = RollStand{};
  if (!m || !dk.laeuft()) return true;
  const double q = schatten_quell_beat(alt.b0, alt.q0, plan_.karte().beat_at(static_cast<double>(s)));
  double f = frame_von(q, dk.schlag0(), m->basis_bpm);
  if (alt.hatte_loop && alt.alt_lx > 0.0) {  // back into the loop that ran before: the shadow wrapped into it
    const double rel = std::fmod(f - static_cast<double>(alt.alt_a), alt.alt_lx);
    f = static_cast<double>(alt.alt_a) + (rel < 0.0 ? rel + alt.alt_lx : rel);
    dk.setze_kopf(s, std::llround(f));
    dk.loop_an(s, alt.alt_a, alt.alt_l, alt.alt_lx);
  } else {
    dk.loop_aus(s);
    dk.setze_kopf(s, std::clamp<int64_t>(std::llround(f), 0, m->frames - 1));
  }
  return true;
}

// Slip (spec 3.2). The switch is per deck; while it is on, the first displacing event of a running deck remembers the shadow
// (master beat, source beat) and loop off / slip off put the head back onto it. Same two numbers as the roll, same return.
void Kern::slip_setzen(int d, bool an, int64_t s) {
  DeckWerk& w = *decks_;
  w.slip[d] = an;
  if (!an) {  // the shadow goes with the switch: back onto it (loop gone), or nothing moves without one
    roll_beenden(d, s);  // a running roll ends first (its own return), so the slip shadow wins and the release later changes nothing
    slip_zurueck(d, s);
    w.schatten[d] = Schatten{};
  }
}

void Kern::slip_schatten_merken(int d, int64_t s) {
  DeckWerk& w = *decks_;
  Deck& dk = w.deck[d];
  if (!w.slip[d] || w.schatten[d].an || w.roll[d].an || !dk.material() || !dk.laeuft()) return;  // a roll has its own shadow
  Schatten& sh = w.schatten[d];
  sh.an = true;
  sh.b0 = plan_.karte().beat_at(static_cast<double>(s));
  sh.q0 = dk.quell_beat_bei(s);
}

bool Kern::slip_zurueck(int d, int64_t s) {
  DeckWerk& w = *decks_;
  const Schatten alt = w.schatten[d];
  if (!alt.an) return false;
  w.schatten[d] = Schatten{};
  Deck& dk = w.deck[d];
  const Material* m = dk.material();
  if (!m || !dk.laeuft()) return false;
  const double q = schatten_quell_beat(alt.b0, alt.q0, plan_.karte().beat_at(static_cast<double>(s)));
  // behind the end of the material: the last frame, the deck then ends as at the normal end (as the roll return)
  const int64_t f = std::clamp<int64_t>(std::llround(frame_von(q, dk.schlag0(), m->basis_bpm)), 0, m->frames - 1);
  dk.loop_aus(s);
  dk.setze_kopf(s, f);
  return true;
}

// Controller keys (spec 3.3, task 3). They run in the core like play and cue and set the deck holder like every transport key.
// The queue entries are hand actions (art 10 roll, wert_beats 0 = release; art 11 slip toggle), executed by hand_ausfuehren at their sample.
// A press is quantised by the entry's quant (as play); the roll release is not (off at the sample of the release). False = no effect.
static int64_t gerastet(const Karte& k, hand::Quant quant, int takt_beats, int64_t s) {
  if (quant == hand::Quant::sofort) return s;
  const double schritt = quant == hand::Quant::takt ? static_cast<double>(takt_beats) : 1.0;
  double b = schritt * std::ceil(k.beat_at(static_cast<double>(s)) / schritt - 1e-9);
  int64_t ss = std::llround(k.sample_at(b));
  while (ss < s) {
    b += schritt;
    ss = std::llround(k.sample_at(b));
  }
  return ss;
}

bool Kern::hand_roll(const HandAktion& a, int quelle) {
  if (a.deck < 1 || a.deck > DECKS) return false;
  DeckWerk& w = *decks_;
  const int d = a.deck - 1;
  const Deck& dk = w.deck[d];
  if (!dk.geladen()) return false;
  const hand::Mapping* m = seite_mapping(quelle);
  if (!m || a.eintrag < 0 || a.eintrag >= m->n_eintraege) return false;
  if (a.wert == 0) {  // release: a start still waiting for its beat is taken back, else the roll ends at this sample
    bool wartet = false;
    for (DeckAktion& x : w.aktion)
      if (x.belegt && x.hand && x.deck == a.deck && x.art == 10 && x.wert_beats > 0.0) {
        if (x.ziel_sample > a.sample) {
          x.belegt = false;
          return true;
        }
        wartet = true;  // its start lies before this release and runs in this cycle: the off follows it
      }
    if (!w.roll[d].an && !wartet) return false;
    DeckAktion* x = hand_aktion_neu(d, 10, a.sample, 0);
    if (x) x->wert_beats = 0.0;
    return x != nullptr;
  }
  sw_->deck_taste(a.deck, a.sample);  // §7.3 point 5: a press of the deck sets the holder for 32 beats
  if (!dk.laeuft()) return false;     // a stopped deck has nothing to repeat (as /k/deck/roll)
  DeckAktion* x = hand_aktion_neu(d, 10, gerastet(plan_.karte(), a.quant, takt_beats_, a.sample), 0);
  if (x) x->wert_beats = m->eintrag[a.eintrag].roll_beats;
  return x != nullptr;
}

bool Kern::hand_slip(const HandAktion& a) {
  if (a.deck < 1 || a.deck > DECKS || a.wert == 0) return false;  // the release of a toggle key does nothing
  const int d = a.deck - 1;
  if (!decks_->deck[d].geladen()) return false;
  sw_->deck_taste(a.deck, a.sample);
  return hand_aktion_neu(d, 11, gerastet(plan_.karte(), a.quant, takt_beats_, a.sample), 0) != nullptr;
}

void Kern::roll_slip_loeschen(int d, bool auch_slip) {
  DeckWerk& w = *decks_;
  w.roll[d] = RollStand{};
  w.schatten[d] = Schatten{};
  if (auch_slip) w.slip[d] = false;
}

}  // namespace cdj
