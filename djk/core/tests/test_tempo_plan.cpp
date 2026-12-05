// Scheibe 08: Tempo-Rampen im Callback ohne JACK. Pünktlich: nur Start (2) und Ende (3) an den Golden-Samples §1.3
// (Negativ-Kontrolle). Zu spät: Start am Blockanfang mit 5, Ende-Beat unverändert. Überlappung, Storno davor, Karte
// voll beim 65. Segment (02 NP N4) und die Gegenprobe: 100 Rampen nacheinander laufen nie voll.
#include <cmath>
#include <cstring>
#include <vector>

#include "cypherdj/tempo_plan.h"
#include "check.h"

struct Meldung {
  int64_t id;
  int status;
  int64_t sample;
  double beat;
};

// Blöcke zu 256 von a bis ausschließlich b, wie der Callback: erst verwerfen, dann fällige melden
static void fahre(cdj::Tempoplan& p, int64_t a, int64_t b, std::vector<Meldung>& m) {
  for (int64_t n0 = a; n0 < b; n0 += 256) {
    p.verwerfe_vor(n0);
    p.faellige(n0, 256, [&](const cdj::RampeEintrag& e, int st, int64_t s, double bt) { m.push_back({e.id, st, s, bt}); });
  }
}

int main() {
  // 1) pünktlich: Rampe 128 -> 132 ab Beat 128 über 32 Beats, eingereicht bei Beat 96 (Sample 2 160 000)
  {
    cdj::Tempoplan p(128.0);
    std::vector<Meldung> m;
    fahre(p, 0, 2160000, m);
    PRUEF(p.rampe(2, "pruefstand", 128.0, 132.0, 32.0, 2160000) == cdj::Einsortiert::angenommen);
    PRUEF(p.wartend() == 1);
    // Golden-Werte §1.3, solange die Rampe noch in der Karte steht (danach verwirft verwerfe_vor sie)
    PRUEF_NAH(p.karte().sample_at(144.0), 3237188.004360675214, 1e-6);
    PRUEF_NAH(p.karte().sample_at(160.0), 3588923.076923076923, 1e-6);
    PRUEF_NAH(p.karte().sample_at(192.0), 4287104.895104895105, 1e-6);
    fahre(p, 2160000, 4400000, m);
    PRUEF(m.size() == 2);
    if (m.size() == 2) {
      PRUEF(m[0].status == 2 && m[0].sample == 2880000);
      PRUEF_NAH(m[0].beat, 128.0, 1e-9);
      PRUEF(m[1].status == 3 && m[1].sample == 3588923);
      PRUEF_NAH(m[1].beat, 160.0, 1e-5);
    }
    PRUEF_NAH(p.karte().sample_at(192.0), 4287104.895104895105, 1e-6);  // konstantes Segment bleibt
    PRUEF(p.karte().anzahl() == 1);  // Rampe und Anfangssegment verworfen (§1.3)
    PRUEF(p.eintraege() == 0 && p.wartend() == 0);
  }

  // 2) zu spät: dieselbe Rampe kommt erst 10 Blöcke nach ihrem Start-Sample an -> 5 am Blockanfang, Ende-Beat 160
  {
    cdj::Tempoplan p(128.0);
    std::vector<Meldung> m;
    const int64_t n0 = 2880000 + 10 * 256;
    fahre(p, 0, n0, m);
    PRUEF(p.rampe(2, "pruefstand", 128.0, 132.0, 32.0, n0) == cdj::Einsortiert::verspaetet);
    fahre(p, n0, 4400000, m);
    PRUEF(m.size() == 2);
    if (m.size() == 2) {
      PRUEF(m[0].status == 5 && m[0].sample == n0);
      PRUEF(m[1].status == 3);
      PRUEF_NAH(m[1].beat, 160.0, 2.5e-5);  // Ende-Beat unverändert (ganzzahliges Sample: bis 2,3e-5 Beats)
      PRUEF(m[1].sample == std::llround(p.karte().sample_at(160.0)));
    }
    PRUEF_NAH(p.karte().bpm_at(p.karte().sample_at(170.0)), 132.0, 1e-9);
  }

  // 3) so spät, dass das Ende schon vorbei ist: Rampe über 1 Beat ab dem Blockanfang (Mindestdauer, ADR 004)
  {
    cdj::Tempoplan p(128.0);
    std::vector<Meldung> m;
    const int64_t n0 = 100 * 22500;  // Beat 100
    fahre(p, 0, n0, m);
    PRUEF(p.rampe(3, "pruefstand", 10.0, 130.0, 1.0, n0) == cdj::Einsortiert::verspaetet);
    fahre(p, n0, n0 + 48000, m);
    PRUEF(m.size() == 2 && m[0].status == 5 && m[1].status == 3);
    if (m.size() == 2) PRUEF_NAH(m[1].beat, 101.0, 2.5e-5);
  }

  // 4) Überlappung: B schneidet A -> abgelehnt; C beginnt genau am Ende von A -> angenommen
  {
    cdj::Tempoplan p(128.0);
    PRUEF(p.rampe(1, "pruefstand", 64.0, 132.0, 32.0, 0) == cdj::Einsortiert::angenommen);
    PRUEF(p.rampe(2, "pruefstand", 80.0, 136.0, 32.0, 0) == cdj::Einsortiert::ueberlappung);
    PRUEF(p.rampe(3, "pruefstand", 96.0, 128.0, 4.0, 0) == cdj::Einsortiert::angenommen);
    PRUEF(p.eintraege() == 2);
  }

  // 5) Storno der früheren Rampe: die spätere gilt danach vom Tempo 128 aus (vom dann gültigen Tempo, §4.2)
  {
    cdj::Tempoplan p(128.0);
    PRUEF(p.rampe(2, "pruefstand", 64.0, 132.0, 32.0, 0) == cdj::Einsortiert::angenommen);
    PRUEF(p.rampe(4, "pruefstand", 128.0, 136.0, 32.0, 0) == cdj::Einsortiert::angenommen);
    PRUEF_NAH(p.karte().bpm_at(p.karte().sample_at(128.0) - 1.0), 132.0, 1e-9);  // vorher: B startet bei 132
    PRUEF(!p.storno(2, "cypher"));      // andere Quelle: nicht gefunden
    PRUEF(!p.storno(99, "pruefstand"));  // unbekannt
    PRUEF(p.storno(2, "pruefstand"));
    PRUEF(p.eintraege() == 1);
    PRUEF_NAH(p.karte().bpm_at(p.karte().sample_at(128.0) - 1.0), 128.0, 1e-9);
    PRUEF_NAH(p.karte().sample_at(128.0), 2880000.0, 1e-6);
    PRUEF_NAH(p.karte().sample_at(64.0), 1440000.0, 1e-6);
    // gestartete Rampe ist nicht mehr stornierbar
    std::vector<Meldung> m;
    fahre(p, 0, 2880000 + 256, m);
    PRUEF(m.size() == 1 && m[0].status == 2);
    PRUEF(!p.storno(4, "pruefstand"));
  }

  // 6) Karte voll: 62 Rampen zu je 1 Beat Stoß an Stoß ab Beat 8 belegen 64 Segmente; die 63. bräuchte das 65.
  {
    cdj::Tempoplan p(128.0);
    int ok = 0;
    for (int i = 0; i < 62; ++i)
      ok += p.rampe(10 + i, "pruefstand", 8.0 + i, (i % 2) ? 128.0 : 129.0, 1.0, 0) == cdj::Einsortiert::angenommen;
    PRUEF(ok == 62);
    PRUEF(p.karte().anzahl() == cdj::MAX_SEGMENTE);
    const double s_vorher = p.karte().sample_at(100.0);
    PRUEF(p.rampe(99, "pruefstand", 70.0, 129.0, 1.0, 0) == cdj::Einsortiert::karte_voll);
    PRUEF(p.karte().anzahl() == cdj::MAX_SEGMENTE);
    PRUEF(p.eintraege() == 62);
    PRUEF(p.karte().sample_at(100.0) == s_vorher);  // Karte unverändert
  }

  // 7) Gegenprobe zu 02 NP N4: 100 Rampen, jede erst nach dem Ende der vorigen eingereicht -> nie voll
  {
    cdj::Tempoplan p(128.0);
    std::vector<Meldung> m;
    int64_t n0 = 0;
    int ok = 0;
    for (int i = 0; i < 100; ++i) {
      const double ab = p.karte().beat_at((double)n0) + 2.0;
      ok += p.rampe(1000 + i, "pruefstand", ab, (i % 2) ? 128.0 : 130.0, 1.0, n0) == cdj::Einsortiert::angenommen;
      const int64_t bis = std::llround(p.karte().sample_at(ab + 1.0)) + 512;
      fahre(p, n0, bis, m);
      n0 = (bis + 255) / 256 * 256;  // nächster Blockanfang
      PRUEF(p.karte().anzahl() <= 3);
    }
    PRUEF(ok == 100);
    PRUEF(m.size() == 200);
  }

  // 8) Tempo map task 2: arme_projekt arms the map entries of one pass as ramps of the source "projekt" on core beats (p + offset); storno_quelle cancels the
  //    not started entries of one source; eintraege_ausser / wartend_quelle count by source.
  {
    const double beat[] = {64.0, 96.0, 160.0}, bpm[] = {140.0, 100.0, 150.0}, rampe[] = {1.0, 32.0, 16.0};
    const double off = 1000.0;   // core beat = project beat + 1000
    cdj::Tempoplan p(120.0);
    const cdj::ArmErgebnis a = p.arme_projekt(beat, bpm, rampe, 3, 0, 31, 0.0, INFINITY, off, 0);
    PRUEF(a.armiert == 3 && a.abgelehnt == 0 && a.naechster == 3);
    PRUEF(p.eintraege() == 3 && p.wartend() == 3 && p.wartend_quelle("projekt") == 3 && p.eintraege_ausser("projekt") == 0);
    PRUEF(std::strcmp(p.eintrag(0).quelle, "projekt") == 0 && p.eintrag(0).id < 0 && p.eintrag(1).id < 0 && p.eintrag(0).id != p.eintrag(1).id);
    PRUEF(p.eintrag(0).start_beat == 1064.0 && p.eintrag(0).ende_beat == 1065.0 && p.eintrag(0).ziel_bpm == 140.0);
    PRUEF(p.eintrag(1).start_beat == 1096.0 && p.eintrag(1).ende_beat == 1128.0 && p.eintrag(1).ziel_bpm == 100.0);
    cdj::Karte soll(120.0, 0);   // the same map on the core beats, built by the Karte alone
    PRUEF(soll.rampe(1064.0, 140.0, 1.0) && soll.rampe(1096.0, 100.0, 32.0) && soll.rampe(1160.0, 150.0, 16.0));
    for (double b : {1000.0, 1064.5, 1080.0, 1112.0, 1128.0, 1168.0, 1200.0}) PRUEF(p.karte().sample_at(b) == soll.sample_at(b));
    // arming the same pass again overlaps every entry: nothing changes
    const uint32_t gen = p.generation();
    const cdj::ArmErgebnis zwei = p.arme_projekt(beat, bpm, rampe, 3, 0, 31, 0.0, INFINITY, off, 0);
    PRUEF(zwei.armiert == 0 && zwei.abgelehnt == 3 && p.eintraege() == 3 && p.generation() == gen);
    // a hand ramp is not touched by storno_quelle("projekt"); the map entries are gone, the Karte is the base plus the hand ramp
    PRUEF(p.rampe(7, "andreas", 1300.0, 130.0, 4.0, 0) == cdj::Einsortiert::angenommen);
    PRUEF(p.eintraege_ausser("projekt") == 1 && p.eintraege() == 4);
    PRUEF(p.storno_quelle("projekt") == 3);
    PRUEF(p.eintraege() == 1 && p.eintraege_ausser("projekt") == 1 && std::strcmp(p.eintrag(0).quelle, "andreas") == 0);
    cdj::Karte nur_hand(120.0, 0);
    PRUEF(nur_hand.rampe(1300.0, 130.0, 4.0));
    PRUEF(p.karte().sample_at(1320.0) == nur_hand.sample_at(1320.0));
    PRUEF(p.storno_quelle("projekt") == 0);
  }
  {  // a range: an entry in progress at p_von is armed from p_von to its end with its target; an entry that ended is skipped; an entry at or behind p_bis is not armed
    const double beat[] = {64.0, 96.0, 160.0}, bpm[] = {140.0, 100.0, 150.0}, rampe[] = {1.0, 32.0, 16.0};
    cdj::Tempoplan p(140.0);
    const cdj::ArmErgebnis a = p.arme_projekt(beat, bpm, rampe, 3, 0, 31, 100.0, 170.0, 500.0, 0);
    PRUEF(a.armiert == 2 && a.abgelehnt == 0 && a.naechster == 3);
    PRUEF(p.eintraege() == 2);
    PRUEF(p.eintrag(0).start_beat == 600.0 && p.eintrag(0).ende_beat == 628.0 && p.eintrag(0).ziel_bpm == 100.0);   // 96..128 seen from 100
    PRUEF(p.eintrag(1).start_beat == 660.0 && p.eintrag(1).ende_beat == 676.0 && p.eintrag(1).ziel_bpm == 150.0);
    cdj::Tempoplan q(140.0);
    const cdj::ArmErgebnis b = q.arme_projekt(beat, bpm, rampe, 3, 0, 31, 0.0, 160.0, 0.0, 0);   // p_bis 160: the third entry starts there, not armed
    PRUEF(b.armiert == 2 && b.naechster == 3 && q.eintraege() == 2);
    cdj::Tempoplan r(120.0);   // at most max_n per call; the next call continues at naechster
    const cdj::ArmErgebnis c1 = r.arme_projekt(beat, bpm, rampe, 3, 0, 2, 0.0, INFINITY, 0.0, 0);
    PRUEF(c1.armiert == 2 && c1.naechster == 2 && r.eintraege() == 2);
    const cdj::ArmErgebnis c2 = r.arme_projekt(beat, bpm, rampe, 3, c1.naechster, 2, 0.0, INFINITY, 0.0, 0);
    PRUEF(c2.armiert == 1 && c2.naechster == 3 && r.eintraege() == 3);
    cdj::Tempoplan leer(120.0);   // nothing to arm: nothing changes
    const uint32_t g0 = leer.generation();
    const cdj::ArmErgebnis d = leer.arme_projekt(beat, bpm, rampe, 0, 0, 31, 0.0, INFINITY, 0.0, 0);
    PRUEF(d.armiert == 0 && d.naechster == 0 && leer.generation() == g0);
  }
  PRUEF_ENDE();
}
