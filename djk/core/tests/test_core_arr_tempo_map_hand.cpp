// Tempo map task 3 (D7): the hand wins over the map, and the map switches back on.
//   (a) a ramp of the source "andreas" while the playback plays with an armed map: accepted as today (receipt 1, 2, 3), the waiting `projekt` entries are cancelled, the state
//       is 2 (uebersteuert) and the clock follows the hand's ramp at the map's entry beat (the entry does not play)
//   (b) a ramp of any other source (cypher, leitstand) in the state aktiv: receipt 6 with the reason `tempo_karte`, nothing changes (state 1, the entries stay armed)
//   (c) /k/arr/tempo_karte an 0: state 3 (aus), the waiting entries are cancelled, receipts 1 and 2; now every source may ramp; an 1 arms again from the current project beat
//   (d) after an override a ramp of cypher is accepted (the map is off the clock, the refusal is only for the state aktiv)
//   (e) state reports /zustand/arr/tempo_karte: 0 without a map, 1 with one, 2 and 3 on change; a swap that keeps a map keeps 2 and 3, a swap without a map reports 0, a map after it 1
//   (f) the transport stopped: nothing is armed, a ramp of cypher is accepted as today, and a ramp of andreas leaves the state alone
//   (g) a playback without a map: ramps of every source as today, state 0, an 1 is acknowledged and changes nothing
#include <cmath>
#include <cstdio>
#include <memory>
#include <string>
#include <vector>

#include "arr_run.h"
#include "cypherdj/clock.h"

bool g_waechter = false;

using k35::N;

namespace {
struct Aufbau {
  k35::Arbeitsbestand ab;
  std::unique_ptr<arr35::Lauf> x;
  std::string sp;
  int64_t nr = 0;
  explicit Aufbau(const char* name, const std::string& karte) : ab(name) {
    x.reset(new arr35::Lauf(ab.pfad, name));
    const std::string audio = x->ordner.audio('a', 1000000, 0.1f);
    sp = "{\"nr\":1,\"art\":\"audio\",\"clips\":[" + x->ordner.clip("c1", 0.0, 64.0, audio, 1000000) + "]}";
    laden(karte);
    x->zyklen(x->kern->sample() + 4 * N);
  }
  // load a playback (karte "" = without a map) as the next snapshot
  void laden(const std::string& karte) {
    ++nr;
    x->ordner.roh(nr, "{\"format\":\"cypherdj-arr/2\",\"nr\":" + std::to_string(nr) + (karte.empty() ? "" : ",\"tempo_karte\":" + karte) + ",\"spuren\":[" + sp + "]}");
    cdj::ArrLadeErgebnis e = cdj::lade_wiedergabe(x->ordner.pfad, nr, x->cache);
    PRUEF(e.snap != nullptr);
    if (!e.snap) return;
    cdj::Befehl b = x->neu(cdj::Befehl::ARR_LADEN, "andreas");
    b.zeiger = e.snap.release();
    b.arr_nr = nr;
    x->sende(b);
  }
  void bis(int64_t s) { x->zyklen(s); }
  void zyklen(int n) { x->zyklen(x->kern->sample() + n * N); }
  const cdj::Kern& kern() const { return *x->kern; }
  double starte(int quant = 2) {
    const int64_t id = x->start(0.0, quant);
    for (int i = 0; i < 4000 && !x->quittung(id, 2); ++i) zyklen(1);
    PRUEF(x->quittung(id, 2) != nullptr);
    const cdj::ArrZustand z = x->kern->arrangement().zustand(x->kern->karte(), x->kern->sample());
    return x->kern->karte().beat_at(static_cast<double>(z.ursprung_sample));
  }
  int64_t rampe(double ab_beat, double ziel, double dauer, const char* quelle) {
    cdj::Befehl r = x->neu(cdj::Befehl::TEMPO_RAMPE, quelle);
    r.ab_beat = ab_beat;
    r.ziel_bpm = ziel;
    r.dauer_beats = dauer;
    return x->sende(r);
  }
  int64_t schalter(int an, const char* quelle = "leitstand") {
    cdj::Befehl r = x->neu(cdj::Befehl::TEMPO_KARTE, quelle);
    r.an = an;
    return x->sende(r);
  }
  // the reported states in order, repeats collapsed
  std::vector<int> zustaende() const {
    std::vector<int> v;
    for (const cdj::Ereignis& e : x->alle(cdj::Ereignis::TEMPO_KARTE_ZUSTAND))
      if (v.empty() || v.back() != e.tempo_karte_zustand) v.push_back(e.tempo_karte_zustand);
    return v;
  }
  int zustand() const { return kern().tempo_karte_zustand(); }
  int projekt_wartend() const { return kern().tempoplan_projekt_wartend(); }
  bool abgelehnt(int64_t id, const char* grund) const {
    const auto* q = x->quittung(id, 6);
    return q && q->grund == grund && !x->quittung(id, 1);
  }
};
bool gleich(const std::vector<int>& a, const std::vector<int>& b) { return a == b; }
void zeige(const char* wo, const std::vector<int>& v) {
  std::printf("%s: reported states:", wo);
  for (int z : v) std::printf(" %d", z);
  std::printf("\n");
}
}  // namespace

int main() {
  const std::string karte = "{\"basis_bpm\":128,\"punkte\":[[24,140,1]]}";
  {  // (a) the hand overrides
    Aufbau a("test_kern_arr_tempo_karte_hand_a", karte);
    PRUEF(a.zustand() == 1);
    const double urs = a.starte();
    a.zyklen(4);
    PRUEF(a.projekt_wartend() > 0);   // the entry at beat 24 is armed
    const int64_t id = a.rampe(urs + 8.0, 110.0, 4.0, "andreas");
    for (int i = 0; i < 4000 && !a.x->quittung(id, 3); ++i) a.zyklen(1);
    PRUEF(a.x->quittung(id, 1) && a.x->quittung(id, 2) && a.x->quittung(id, 3) && !a.x->quittung(id, 6));
    PRUEF(a.zustand() == 2);
    PRUEF(a.projekt_wartend() == 0);
    // the entry's beat passes without the 140: the hand's 110 holds
    const int64_t s24 = static_cast<int64_t>(std::llround(a.kern().karte().sample_at(urs + 26.0)));
    a.bis(s24 + 2 * N);
    const double bpm = a.kern().karte().bpm_at(static_cast<double>(s24));
    std::printf("a: tempo at core beat %.1f is %.4f (the hand says 110, the map would say 140)\n", urs + 26.0, bpm);
    PRUEF(std::fabs(bpm - 110.0) < 1e-6);
    zeige("a", a.zustaende());
    PRUEF(gleich(a.zustaende(), {1, 2}));
  }
  {  // (b) any other source is refused while the state is aktiv
    Aufbau a("test_kern_arr_tempo_karte_hand_b", karte);
    const double urs = a.starte();
    a.zyklen(4);
    const int wartend = a.projekt_wartend();
    PRUEF(wartend > 0);
    const int64_t c = a.rampe(urs + 8.0, 110.0, 4.0, "cypher");
    const int64_t l = a.rampe(urs + 12.0, 100.0, 2.0, "leitstand");
    a.zyklen(4);
    PRUEF(a.abgelehnt(c, "tempo_karte"));
    PRUEF(a.abgelehnt(l, "tempo_karte"));
    PRUEF(a.zustand() == 1);
    PRUEF(a.projekt_wartend() == wartend);
    PRUEF(a.kern().tempoplan_eintraege() == wartend);   // the refused ramps took no place in the plan
  }
  {  // (c) off and on again
    Aufbau a("test_kern_arr_tempo_karte_hand_c", karte);
    const double urs = a.starte();
    a.zyklen(4);
    PRUEF(a.projekt_wartend() > 0);
    const int64_t aus = a.schalter(0);
    a.zyklen(2);
    PRUEF(a.x->quittung(aus, 1) && a.x->quittung(aus, 2) && !a.x->quittung(aus, 6));
    PRUEF(a.zustand() == 3);
    PRUEF(a.projekt_wartend() == 0);
    const int64_t c = a.rampe(urs + 8.0, 110.0, 4.0, "cypher");   // (d) while aus every source may ramp
    a.zyklen(2);
    PRUEF(a.x->quittung(c, 1) && !a.x->quittung(c, 6));
    const int64_t an = a.schalter(1);
    a.zyklen(4);
    PRUEF(a.x->quittung(an, 1) && a.x->quittung(an, 2) && !a.x->quittung(an, 6));
    PRUEF(a.zustand() == 1);
    PRUEF(a.projekt_wartend() > 0);   // armed again from the current project beat
    zeige("c", a.zustaende());
    PRUEF(gleich(a.zustaende(), {1, 3, 1}));
  }
  {  // (d) after the hand's override a ramp of cypher is accepted; on again refuses it
    Aufbau a("test_kern_arr_tempo_karte_hand_d", karte);
    const double urs = a.starte();
    a.zyklen(4);
    a.rampe(urs + 6.0, 120.0, 2.0, "andreas");
    a.zyklen(2);
    PRUEF(a.zustand() == 2);
    const int64_t c = a.rampe(urs + 10.0, 110.0, 4.0, "cypher");
    a.zyklen(2);
    PRUEF(a.x->quittung(c, 1) && !a.x->quittung(c, 6));
    a.schalter(1);
    a.zyklen(4);
    PRUEF(a.zustand() == 1);
    const int64_t c2 = a.rampe(urs + 40.0, 110.0, 4.0, "cypher");
    a.zyklen(2);
    PRUEF(a.abgelehnt(c2, "tempo_karte"));
  }
  {  // (e) the reports, and what a swap keeps
    Aufbau a("test_kern_arr_tempo_karte_hand_e", karte);
    a.zyklen(2);
    const double urs = a.starte();
    a.zyklen(2);
    a.rampe(urs + 6.0, 120.0, 2.0, "andreas");
    a.zyklen(2);
    PRUEF(a.zustand() == 2);
    a.laden(karte);   // the same project again: the override stays
    a.zyklen(4);
    PRUEF(a.zustand() == 2);
    PRUEF(a.projekt_wartend() == 0);
    a.schalter(0);
    a.zyklen(2);
    PRUEF(a.zustand() == 3);
    a.laden(karte);
    a.zyklen(4);
    PRUEF(a.zustand() == 3);
    a.laden("");   // a playback without a map
    a.zyklen(4);
    PRUEF(a.zustand() == 0);
    a.laden(karte);   // a map after that starts aktiv
    a.zyklen(4);
    PRUEF(a.zustand() == 1);
    PRUEF(a.projekt_wartend() > 0);
    zeige("e", a.zustaende());
    PRUEF(gleich(a.zustaende(), {1, 2, 3, 0, 1}));
  }
  {  // (f) stopped: nothing is armed, so the hand has nothing to override and cypher is not refused
    Aufbau a("test_kern_arr_tempo_karte_hand_f", karte);
    a.zyklen(2);
    PRUEF(a.zustand() == 1 && a.projekt_wartend() == 0);
    const int64_t c = a.rampe(500.0, 110.0, 4.0, "cypher");
    a.zyklen(2);
    PRUEF(a.x->quittung(c, 1) && !a.x->quittung(c, 6));
    const int64_t h = a.rampe(600.0, 120.0, 4.0, "andreas");
    a.zyklen(2);
    PRUEF(a.x->quittung(h, 1));
    PRUEF(a.zustand() == 1);
  }
  {  // (g) no map: as before
    Aufbau a("test_kern_arr_tempo_karte_hand_g", "");
    const double urs = a.starte();
    a.zyklen(2);
    PRUEF(a.zustand() == 0);
    const int64_t c = a.rampe(urs + 8.0, 110.0, 4.0, "cypher");
    a.zyklen(2);
    PRUEF(a.x->quittung(c, 1) && !a.x->quittung(c, 6));
    const int64_t an = a.schalter(1);
    a.zyklen(2);
    PRUEF(a.x->quittung(an, 1) && a.x->quittung(an, 2) && !a.x->quittung(an, 6));
    PRUEF(a.zustand() == 0);
    const int64_t aus = a.schalter(0);
    a.zyklen(2);
    PRUEF(a.x->quittung(aus, 2));
    PRUEF(a.zustand() == 0);
    zeige("g", a.zustaende());
    PRUEF(gleich(a.zustaende(), {0}));
  }
  PRUEF_ENDE();
}
