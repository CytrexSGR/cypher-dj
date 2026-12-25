// Waiting deck starts and stops against a newer decision (bug hunt DS-2, DS-3, DS-4). A press of PLAY or CUE by the human and a stop for now
// discard the waiting starts and stops of that deck; parts of a set plan stay. The page server sends the agent's deck commands with plan "cypher".
//   DS-4: a quantised PLAY waits, CUE is tapped before its beat: the deck stays stopped
//   DS-2: a waiting start or stop of the agent, then PLAY or CUE: it is receipted 7 abbruch and never runs; a part of a set plan still runs
//   DS-3: a stop for now takes the waiting starts and stops with it; a stop booked for later does not; the agent's stop takes only the agent's
#include <cstring>

#include "core35.h"

bool g_waechter = false;

using namespace k35;

namespace {

const char* MID = "c1c0000000000036";

struct Deck1 {
  Lauf x;
  explicit Deck1(const std::string& ab) : x(ab) {
    x.laden(1, MID);
    x.zyklen(10 * N);
    x.teil("deck/1/fader", -10.0f, 1.0, 0.0);
    x.zyklen(3 * SPB);
  }
  int64_t befehl(int art, double ab, const char* quelle = "cypher", const char* plan = "cypher") {
    cdj::Befehl b = x.neu(art, quelle);
    std::snprintf(b.plan, sizeof b.plan, "%s", plan);
    b.deck = 1;
    b.ab_beat = ab;
    b.politik = art == cdj::Befehl::DECK_STOPP ? 1 : 0;
    return x.sende(b);
  }
  int64_t start(double ab, const char* quelle = "cypher", const char* plan = "cypher") { return befehl(cdj::Befehl::DECK_START, ab, quelle, plan); }
  int64_t stopp(double ab, const char* quelle = "cypher", const char* plan = "cypher") { return befehl(cdj::Befehl::DECK_STOPP, ab, quelle, plan); }
  int64_t stopp_jetzt(const char* quelle = "cypher") {
    return stopp(static_cast<double>(x.kern->sample()) / SPB + 0.2, quelle, std::strcmp(quelle, "cypher") ? "" : "cypher");
  }
  void bis(double beat) { x.zyklen(static_cast<int64_t>(beat * SPB)); }
  void taste(const char* pfad, float wert = 1.0f) {
    x.test_hand(pfad, wert, x.kern->sample());
    x.zyklen(x.kern->sample() + 8 * N);
  }
  void play() { taste("deck/1/play"); }
  void cue_tipp() {
    taste("deck/1/cue");
    taste("deck/1/cue", 0.0f);
  }
  bool laeuft() const { return x.kern->deck(1).laeuft(); }
  double quell_beat() const { return x.kern->deck(1).quell_beat_bei(x.kern->sample()); }
  bool abgebrochen(int64_t id) const {
    const Q* q = x.quittung(id, 7);
    return q && q->grund == "abbruch" && !x.quittung(id, 2);
  }
  bool ausgefuehrt(int64_t id) const { return x.quittung(id, 2) && !x.quittung(id, 7); }
};

void ds4(const std::string& ab) {
  Deck1 d(ab);
  d.bis(10.3);
  d.play();   // quantised: starts on beat 11
  PRUEF(!d.laeuft());
  d.cue_tipp();
  d.bis(14);
  PRUEF(!d.laeuft());
}

void ds2(const std::string& ab) {
  {   // a waiting start of the agent, the human presses PLAY: his start runs on, the deck does not jump back at the agent's beat
    Deck1 d(ab);
    const int64_t id = d.start(32);
    d.bis(10.3);
    d.play();
    d.bis(31);
    const double q0 = d.quell_beat();
    d.bis(34);
    PRUEF(d.laeuft());
    PRUEF_NAH(d.quell_beat() - q0, 3.0, 0.05);
    PRUEF(d.abgebrochen(id));
  }
  {   // a waiting stop of the agent, the human pauses and plays: the deck keeps running
    Deck1 d(ab);
    d.start(4, "andreas", "");
    d.bis(6);
    const int64_t id = d.stopp(32);
    d.bis(10.3);
    d.play();
    d.bis(12.3);
    d.play();
    d.bis(34);
    PRUEF(d.laeuft());
    PRUEF(d.abgebrochen(id));
  }
  {   // CUE takes a waiting start of the agent too
    Deck1 d(ab);
    const int64_t id = d.start(32);
    d.bis(10.3);
    d.cue_tipp();
    d.bis(34);
    PRUEF(!d.laeuft());
    PRUEF(d.abgebrochen(id));
  }
  {   // a part of a set plan stays
    Deck1 d(ab);
    const int64_t id = d.start(32, "cypher", "set-7");
    d.bis(10.3);
    d.cue_tipp();
    d.bis(34);
    PRUEF(d.laeuft());
    PRUEF(d.ausgefuehrt(id));
  }
}

void ds3(const std::string& ab) {
  {   // a start waits, the agent says stop now
    Deck1 d(ab);
    const int64_t id = d.start(32);
    d.bis(10.3);
    d.stopp_jetzt();
    d.bis(34);
    PRUEF(!d.laeuft());
    PRUEF(d.abgebrochen(id));
  }
  {   // the human's stop now takes the agent's waiting stop as well: a start booked after it is not stopped again
    Deck1 d(ab);
    d.start(4, "andreas", "");
    d.bis(6);
    const int64_t alt = d.stopp(32);
    d.bis(10.3);
    d.stopp_jetzt("andreas");
    d.start(16, "andreas", "");
    d.bis(34);
    PRUEF(d.laeuft());
    PRUEF(d.abgebrochen(alt));
  }
  {   // the human's stop now also takes his waiting quantised PLAY
    Deck1 d(ab);
    d.bis(10.3);
    d.play();
    d.stopp_jetzt("andreas");
    d.bis(14);
    PRUEF(!d.laeuft());
  }
  {   // the agent's stop now leaves the human's waiting start alone
    Deck1 d(ab);
    const int64_t id = d.start(32, "andreas", "");
    d.bis(10.3);
    d.stopp_jetzt();
    d.bis(34);
    PRUEF(d.laeuft());
    PRUEF(d.ausgefuehrt(id));
  }
  {   // a part of a set plan stays
    Deck1 d(ab);
    const int64_t id = d.start(32, "cypher", "set-7");
    d.bis(10.3);
    d.stopp_jetzt();
    d.bis(34);
    PRUEF(d.laeuft());
    PRUEF(d.ausgefuehrt(id));
  }
  {   // a stop booked for later discards nothing
    Deck1 d(ab);
    const int64_t id = d.start(32);
    d.bis(10.3);
    d.stopp(24);
    d.bis(34);
    PRUEF(d.laeuft());
    PRUEF(d.ausgefuehrt(id));
  }
}

}  // namespace

int main() {
  Arbeitsbestand ab("test_kern_deck_hand_wartet");
  traeger(ab.pfad, MID);
  ds4(ab.pfad);
  ds2(ab.pfad);
  ds3(ab.pfad);
  PRUEF_ENDE();
}
