// Studio S5.1 Task 1: ein Strom mit MIDI-Ziel spielt kein Kit, sondern schreibt Note-On am Sample des Beats und Note-Off
// nach dauer (Beats) in den MIDI-Puffer seines Ports; Versatz relativ zum Zyklusanfang. Umhängen des Ports schickt
// offene Noten aus. Negativ-Kontrolle: Strom ohne MIDI → keine Ereignisse; ohne Puffer (midi = nullptr) → nichts.
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <memory>
#include <string>
#include <vector>

#include "cypherdj/generator.h"
#include "check.h"

namespace {

constexpr int N = 256;
constexpr int64_t SPB = 22500;  // 128 BPM bei 48 kHz
constexpr int ERZ2 = 1;         // output index of stream 2
constexpr int NB = 1024;        // Glanz 2.7 Prüfung R3: Puffer für Zyklen bis Quantum 1024

struct Ev { int port; int64_t sample; uint8_t s, d1, d2; };

struct Welt {
  cdj::Karte karte{128.0, 0};
  // on the heap: with the sound parameters per event (drum rack) an Erzeuger no longer fits two or three times on the 8 MB stack
  std::unique_ptr<cdj::Erzeuger> erz_p = std::make_unique<cdj::Erzeuger>();
  cdj::Erzeuger& erz = *erz_p;
  std::vector<float> pl = std::vector<float>(cdj::MIX_KANAELE * NB), pr = pl;
  float* l[cdj::MIX_KANAELE];
  float* r[cdj::MIX_KANAELE];
  cdj::MidiAus midi[cdj::ERZ_MIDI_PORTS];
  std::vector<Ev> evs;
  float max_erz2 = 0.0f;
  int64_t erstes_erz2 = -1;
  int64_t s = 0;
  Welt() { for (int k = 0; k < cdj::MIX_KANAELE; ++k) { l[k] = &pl[k * NB]; r[k] = &pr[k * NB]; } }
  void bis(int64_t ende, bool mit_midi = true) {
    while (s < ende) {
      std::fill(pl.begin(), pl.end(), 0.0f);
      std::fill(pr.begin(), pr.end(), 0.0f);
      for (auto& m : midi) m.leer();
      erz.block(karte, s, N, l, r, mit_midi ? midi : nullptr, s);  // Zyklus = ein Block
      for (int p = 0; p < cdj::ERZ_MIDI_PORTS; ++p)
        for (int i = 0; i < midi[p].n; ++i) {
          const auto& e = midi[p].ev[i];
          evs.push_back({p + 1, s + (int64_t)e.t, e.b[0], e.b[1], e.b[2]});
        }
      for (int i = 0; i < N; ++i) { max_erz2 = std::max(max_erz2, std::abs(l[ERZ2][i])); if (erstes_erz2 < 0 && l[ERZ2][i] != 0.0f) erstes_erz2 = s + i; }
      s += N;
    }
  }
  // Glanz 2.7 Prüfung R3: ein Zyklus wie im Kern, Vorhalt aus dem Quantum n (2 · n, der Rundweg), dann ein block über n Samples
  void zyklus(int n) {
    erz.setze_midi_vorhalt(cdj::erz_midi_vorhalt(n));
    std::fill(pl.begin(), pl.end(), 0.0f);
    std::fill(pr.begin(), pr.end(), 0.0f);
    for (auto& m : midi) m.leer();
    erz.block(karte, s, n, l, r, midi, s);
    for (int p = 0; p < cdj::ERZ_MIDI_PORTS; ++p)
      for (int i = 0; i < midi[p].n; ++i) {
        const auto& e = midi[p].ev[i];
        evs.push_back({p + 1, s + (int64_t)e.t, e.b[0], e.b[1], e.b[2]});
      }
    s += n;
  }
};

cdj::ErzFenster fenster2(double ab, double bis, std::initializer_list<cdj::ErzEv> evs) {
  cdj::ErzFenster f{};
  f.strom = 2;
  f.sendung = 1;
  f.ab_beat = ab;
  f.bis_beat = bis;
  for (const auto& e : evs) f.ev[f.n++] = e;
  return f;
}

cdj::ErzEv ev(double beat, int note, float vel, double dauer) {
  cdj::ErzEv e{beat, note, 1, vel};
  e.dauer = dauer;
  return e;
}

}  // namespace

int main() {
  cdj::Kit kit;  // ein Klang auf Note 36: darf bei MIDI-Ziel NICHT klingen
  kit.klang[36].frames = 1;
  kit.klang[36].daten = {1.0f, 1.0f};
  kit.n = 1;

  {  // 1) zwei Noten: On am Sample, Off nach dauer, Velocity 0..1 → 1..127, Kanal 1 (Status 0x90/0x80)
    Welt w;
    w.erz.setze_strom(2, &kit);
    w.erz.setze_midi(2, 1, 1);
    w.erz.fenster(fenster2(0.0, 8.0, {ev(1.0, 36, 1.0f, 0.5), ev(2.0, 39, 0.5f, 0.5)}), 0.0);
    w.bis(4 * SPB);
    std::printf("midi: %zu Ereignisse", w.evs.size());
    for (const auto& e : w.evs) std::printf(" [p%d %lld %02x %d %d]", e.port, (long long)e.sample, e.s, e.d1, e.d2);
    std::printf(", max erz/2 %.3f\n", w.max_erz2);
    PRUEF(w.evs.size() == 4);
    if (w.evs.size() == 4) {
      PRUEF(w.evs[0].port == 1 && w.evs[0].sample == SPB && w.evs[0].s == 0x90 && w.evs[0].d1 == 36 && w.evs[0].d2 == 127);
      PRUEF(w.evs[1].sample == SPB + SPB / 2 && w.evs[1].s == 0x80 && w.evs[1].d1 == 36);
      PRUEF(w.evs[2].sample == 2 * SPB && w.evs[2].s == 0x90 && w.evs[2].d1 == 39 && w.evs[2].d2 == 64);
      PRUEF(w.evs[3].sample == 2 * SPB + SPB / 2 && w.evs[3].s == 0x80 && w.evs[3].d1 == 39);
    }
    PRUEF(w.max_erz2 == 0.0f);  // das Kit schweigt, solange MIDI gilt
  }
  {  // instrument controls: CC codes are written as 0xB0|ch one quantum BEFORE the note-on (Surge hears a CC of the same JACK quantum as the note-on partly one quantum late, strand H); knob controls are ignored on a MIDI stream
    Welt w;
    w.erz.setze_strom(2, nullptr);
    w.erz.setze_midi(2, 1, 3);
    cdj::ErzEv e = ev(1.0, 40, 1.0f, 0.5);
    e.n_ctl = 3;
    e.ctl[0] = {cdj::ERZ_CTL_CC, 74, 0.5f};
    e.ctl[1] = {cdj::ERZ_CTL_REGLER, 1, 0.9f};
    e.ctl[2] = {cdj::ERZ_CTL_CC, 71, 1.0f};
    w.erz.fenster(fenster2(0.0, 8.0, {e}), 0.0);
    w.bis(3 * SPB);
    PRUEF(w.evs.size() == 4);
    if (w.evs.size() == 4) {
      PRUEF(w.evs[0].sample == SPB - N && w.evs[0].s == 0xB2 && w.evs[0].d1 == 74 && w.evs[0].d2 == 64);   // round(0.5 * 127)
      PRUEF(w.evs[1].sample == SPB - N && w.evs[1].s == 0xB2 && w.evs[1].d1 == 71 && w.evs[1].d2 == 127);
      PRUEF(w.evs[2].sample == SPB && w.evs[2].s == 0x92 && w.evs[2].d1 == 40);                         // the note-on follows one quantum later
      PRUEF(w.evs[3].s == 0x82 && w.evs[3].d1 == 40);
    }
  }
  {  // instrument controls close to the start: no quantum of lead left, the CC goes out as early as possible (cycle start), still before the note
    Welt w;
    w.erz.setze_strom(2, nullptr);
    w.erz.setze_midi(2, 1, 3);
    cdj::ErzEv e = ev(100.0 / SPB, 40, 1.0f, 0.5);
    e.n_ctl = 1;
    e.ctl[0] = {cdj::ERZ_CTL_CC, 74, 0.5f};
    w.erz.fenster(fenster2(0.0, 8.0, {e}), 0.0);
    w.bis(2 * N);
    PRUEF(w.evs.size() >= 2);
    if (w.evs.size() >= 2) {
      PRUEF(w.evs[0].sample == 0 && w.evs[0].s == 0xB2 && w.evs[0].d1 == 74);
      PRUEF(w.evs[1].sample == 100 && w.evs[1].s == 0x92 && w.evs[1].d1 == 40);
    }
  }
  {  // instrument controls: sent exactly once (the look-ahead and the playing pass must not both write them)
    Welt w;
    w.erz.setze_strom(2, nullptr);
    w.erz.setze_midi(2, 1, 3);
    cdj::ErzEv e = ev(1.0, 40, 1.0f, 0.5);
    e.n_ctl = 1;
    e.ctl[0] = {cdj::ERZ_CTL_CC, 74, 0.5f};
    w.erz.fenster(fenster2(0.0, 8.0, {e}), 0.0);
    w.bis(3 * SPB);
    int cc = 0;
    for (const auto& x : w.evs) cc += (x.s == 0xB2 && x.d1 == 74) ? 1 : 0;
    PRUEF(cc == 1);
  }
  {  // 2) Port umhängen mitten in der Note: Off auf dem ALTEN Port im nächsten Block, Kanal 3 → Status 0x92
    Welt w;
    w.erz.setze_strom(2, nullptr);
    w.erz.setze_midi(2, 1, 3);
    w.erz.fenster(fenster2(0.0, 8.0, {ev(1.0, 40, 1.0f, 2.0)}), 0.0);
    w.bis(SPB + N);
    w.erz.setze_midi(2, 2, 3);
    w.bis(SPB + 3 * N);
    PRUEF(w.evs.size() == 2);
    if (w.evs.size() == 2) {
      PRUEF(w.evs[0].port == 1 && w.evs[0].s == 0x92 && w.evs[0].d1 == 40);
      PRUEF(w.evs[1].port == 1 && w.evs[1].s == 0x82 && w.evs[1].d1 == 40 && w.evs[1].sample < SPB + 3 * N);
    }
  }
  {  // 3) Negativ-Kontrollen: Strom ohne MIDI → keine MIDI-Ereignisse (Kit klingt); midi = nullptr → nichts, kein Absturz
    Welt w;
    w.erz.setze_strom(2, &kit);
    w.erz.fenster(fenster2(0.0, 8.0, {ev(1.0, 36, 1.0f, 0.5)}), 0.0);
    w.bis(2 * SPB);
    PRUEF(w.evs.empty() && w.max_erz2 > 0.5f);
    Welt v;
    v.erz.setze_strom(2, nullptr);
    v.erz.setze_midi(2, 1, 1);
    v.erz.fenster(fenster2(0.0, 8.0, {ev(1.0, 36, 1.0f, 0.5)}), 0.0);
    v.bis(2 * SPB, false);
    PRUEF(v.evs.empty());
  }
  {  // 4) Glanz 2.7 (F19): Vorhalt 537 (a fixed example value): On/Off 537 Samples vor dem Beat. Negativ-Kontrolle: ein Kit-Strom mit
     // demselben Vorhalt klingt weiter genau am Sample des Beats.
    Welt w;
    w.erz.setze_midi_vorhalt(537);
    w.erz.setze_strom(2, nullptr);
    w.erz.setze_midi(2, 1, 1);
    w.erz.fenster(fenster2(0.0, 8.0, {ev(1.0, 36, 1.0f, 0.5)}), 0.0);
    w.bis(2 * SPB);
    std::printf("midi vorhalt: %zu Ereignisse, On %lld (Soll %lld)\n", w.evs.size(), w.evs.empty() ? -1LL : (long long)w.evs[0].sample,
                (long long)(SPB - 537));
    PRUEF(w.evs.size() == 2);
    if (w.evs.size() == 2) {
      PRUEF(w.evs[0].sample == SPB - 537 && w.evs[0].s == 0x90);
      PRUEF(w.evs[1].sample == SPB + SPB / 2 - 537 && w.evs[1].s == 0x80);
    }
    Welt k;
    k.erz.setze_midi_vorhalt(537);
    k.erz.setze_strom(2, &kit);
    k.erz.fenster(fenster2(0.0, 8.0, {ev(1.0, 36, 1.0f, 0.5)}), 0.0);
    k.bis(2 * SPB);
    std::printf("kit mit vorhalt: erstes erz/2-Sample %lld (Soll %lld)\n", (long long)k.erstes_erz2, (long long)SPB);
    PRUEF(k.evs.empty() && k.erstes_erz2 == SPB);
  }
  {  // 5) Glanz 2.7: für MIDI-Ströme liegt "jetzt" um den Vorhalt vorn (gesendet_bis). Ein Fenster, das die schon gesendete Note
     // (Beat 1) noch einmal bringt, spielt sie kein zweites Mal (zu_spaet); die Note dahinter (Beat 1,5) wird eingefügt.
    Welt w;
    w.erz.setze_midi_vorhalt(537);
    w.erz.setze_strom(2, nullptr);
    w.erz.setze_midi(2, 1, 1);
    w.erz.fenster(fenster2(0.0, 8.0, {ev(1.0, 36, 1.0f, 0.25)}), 0.0);
    w.bis(SPB - 256);  // s = 22272: das On (21963) ist hinaus, der Beat (22500) noch nicht
    const double jetzt = (double)w.s / SPB;
    const auto z = w.erz.fenster(fenster2(0.0, 8.0, {ev(1.0, 36, 1.0f, 0.25), ev(1.5, 38, 1.0f, 0.25)}), jetzt);
    w.bis(3 * SPB);
    int on36 = 0, on38 = 0;
    for (const auto& e : w.evs) {
      if (e.s == 0x90 && e.d1 == 36) ++on36;
      if (e.s == 0x90 && e.d1 == 38) ++on38;
    }
    std::printf("midi vorhalt fenster: On 36 %d (Soll 1), On 38 %d (Soll 1), zu_spaet %d (Soll 1), eingefuegt %d (Soll 1)\n", on36, on38,
                (int)z.zu_spaet, (int)z.eingefuegt);
    PRUEF(on36 == 1 && on38 == 1 && z.zu_spaet == 1 && z.eingefuegt == 1);
  }
  {  // 6) Glanz 2.7 Prüfung R3 (E3): Quantum 1024 -> 256 bei 88064. Gesendet ist bis 88064 + 2048, der erste 256er-Zyklus rechnet
     // MIDI-jetzt mit 88064 + 512. 40 Noten ab Beat 3,9 alle 112,5 Samples, ein spätes Fenster bringt alle noch einmal.
     // Soll: keine doppelt, keine fehlt (vorher 14 doppelt). Negativ-Kontrolle 6b: dasselbe ohne Quantumwechsel.
    for (int wechsel = 1; wechsel >= 0; --wechsel) {
      Welt w;
      w.erz.setze_strom(2, nullptr);
      w.erz.setze_midi(2, 1, 1);
      std::vector<cdj::ErzEv> v;
      for (int i = 0; i < 40; ++i) v.push_back(ev(3.9 + 0.005 * i, i, 1.0f, 0.004));
      cdj::ErzFenster f = fenster2(0.0, 16.0, {});
      for (const auto& e : v) f.ev[f.n++] = e;
      w.erz.fenster(f, 0.0);
      while (w.s < 88064) w.zyklus(wechsel ? 1024 : 256);
      w.erz.setze_midi_vorhalt(cdj::erz_midi_vorhalt(256));  // Kern: Zyklusanfang mit neuem Quantum, vor dem Einsortieren
      const double jetzt = w.karte.beat_at((double)w.s);
      f.ab_beat = jetzt;
      const auto z = w.erz.fenster(f, jetzt);
      while (w.s < 6 * SPB) w.zyklus(256);
      int on[40] = {}, doppelt = 0, fehlt = 0;
      for (const auto& e : w.evs)
        if (e.s == 0x90 && e.d1 < 40) ++on[e.d1];
      for (int i = 0; i < 40; ++i) { doppelt += on[i] > 1; fehlt += on[i] == 0; }
      std::printf("midi quantum %s: doppelt %d (Soll 0), fehlt %d (Soll 0), eingefuegt %d zu_spaet %d\n",
                  wechsel ? "1024->256" : "256 (Kontrolle)", doppelt, fehlt, (int)z.eingefuegt, (int)z.zu_spaet);
      PRUEF(doppelt == 0 && fehlt == 0);
    }
  }
  {  // 7) Glanz 2.7 Prüfung R3 (E4): Quantum 256 -> 1024 bei 87808. Noten zwischen alter und neuer Grenze gehen gesammelt am
     // Zyklusanfang hinaus; kurze Noten (90 Samples) hatten dort On und Off am selben Sample (vorher 13). Soll: jedes Off
     // mindestens ein Sample nach seinem On, keine Note verloren.
    Welt w;
    w.erz.setze_strom(2, nullptr);
    w.erz.setze_midi(2, 1, 1);
    cdj::ErzFenster f = fenster2(0.0, 16.0, {});
    for (int i = 0; i < 40; ++i) f.ev[f.n++] = ev(3.9 + 0.005 * i, i, 1.0f, 0.004);
    w.erz.fenster(f, 0.0);
    while (w.s < 87808) w.zyklus(256);
    const int64_t s1 = w.s;
    while (w.s < 6 * SPB) w.zyklus(1024);
    int64_t on_t[40], off_t[40];
    for (int i = 0; i < 40; ++i) on_t[i] = off_t[i] = -1;
    int am_anfang = 0, gleich = 0, falsch = 0;
    for (const auto& e : w.evs) {
      if (e.d1 >= 40) continue;
      if (e.s == 0x90) { on_t[e.d1] = e.sample; am_anfang += e.sample == s1; }
      if (e.s == 0x80) off_t[e.d1] = e.sample;
    }
    for (int i = 0; i < 40; ++i) {
      if (on_t[i] < 0 || off_t[i] < 0) ++falsch;
      else if (off_t[i] == on_t[i]) ++gleich;
      else if (off_t[i] < on_t[i]) ++falsch;
    }
    std::printf("midi quantum 256->1024: %d On am Zyklusanfang, On==Off %d (Soll 0), fehlend/Off vor On %d (Soll 0)\n", am_anfang, gleich,
                falsch);
    PRUEF(am_anfang > 0 && gleich == 0 && falsch == 0);
  }
  {  // Bug t_bffc3708 (2): kappe = 1 in the window sends the Note-Off of a note that still sounds at ab_beat, at that beat (stille on a MIDI stream)
    const auto lauf = [&](int kappe) {
      Welt w;
      w.erz.setze_strom(2, nullptr);
      w.erz.setze_midi(2, 1, 1);
      w.erz.fenster(fenster2(0.0, 8.0, {ev(1.0, 40, 1.0f, 6.0), ev(1.0, 44, 1.0f, 0.5)}), 0.0);   // 40 rings 6 beats, 44 ends by itself at 1.5
      w.bis(2 * SPB);
      cdj::ErzFenster f = fenster2(3.0, 8.0, {ev(5.0, 47, 1.0f, 0.5)});   // the window replaces the future and brings a new note at beat 5
      f.kappe = kappe;
      w.erz.fenster(f, 2.0);
      w.bis(7 * SPB);
      return w.evs;
    };
    const auto off40 = [](const std::vector<Ev>& e) { int64_t t = -1; for (const auto& x : e) if (x.s == 0x80 && x.d1 == 40) t = x.sample; return t; };
    const auto mit = lauf(1), ohne = lauf(0);
    std::printf("midi kappe: Off der Note 40 bei Sample %lld mit kappe (soll %lld), %lld ohne (soll %lld)\n", (long long)off40(mit), (long long)(3 * SPB),
                (long long)off40(ohne), (long long)(7 * SPB));
    PRUEF(off40(mit) == 3 * SPB);
    PRUEF(off40(ohne) == 7 * SPB);   // without kappe the note rings to its own end: the old behaviour stays
    int on47 = 0, off47 = 0, offs = 0;
    for (const auto& x : mit) { on47 += x.s == 0x90 && x.d1 == 47; off47 += x.s == 0x80 && x.d1 == 47; offs += x.s == 0x80; }
    PRUEF(on47 == 1 && off47 == 1);   // the new note after the cut is played and ends by itself
    PRUEF(offs == 3);                 // 44, 40 (cut) and 47: no Off twice
  }
  {  // Review t_bffc3708 Minor 1: stille, then a pattern with notes in the same bar. The planner sends the silence window (kappe 1) and then the
    // window of the new pattern (kappe 0, same ab). A later kappe-0 window that starts at or before the cut cancels the pending cut:
    // the held note 40 rings to its own end (beat 7).
    const auto lauf = [&](bool zweites) {
      Welt w;
      w.erz.setze_strom(2, nullptr);
      w.erz.setze_midi(2, 1, 1);
      w.erz.fenster(fenster2(0.0, 8.0, {ev(1.0, 40, 1.0f, 6.0)}), 0.0);
      w.bis(2 * SPB);
      cdj::ErzFenster stille = fenster2(3.0, 8.0, {});
      stille.kappe = 1;
      w.erz.fenster(stille, 2.0);
      if (zweites) w.erz.fenster(fenster2(3.0, 8.0, {ev(5.0, 47, 1.0f, 0.5)}), 2.0);   // kappe 0
      w.bis(7 * SPB);
      return w.evs;
    };
    const auto off40 = [](const std::vector<Ev>& e) { int64_t t = -1; for (const auto& x : e) if (x.s == 0x80 && x.d1 == 40) t = x.sample; return t; };
    PRUEF(off40(lauf(true)) == 7 * SPB);    // cancelled: the new pattern has notes, the old one rings on
    PRUEF(off40(lauf(false)) == 3 * SPB);   // positive control: without the second window the cut stays
  }
  {  // K4/K5: a note that starts in the same block as the cut and at the cut beat is a NEW note: it keeps its own length (off at beat 4, not one sample after its on)
    Welt w;
    w.erz.setze_strom(2, nullptr);
    w.erz.setze_midi(2, 1, 1);
    w.erz.fenster(fenster2(0.0, 8.0, {ev(1.0, 40, 1.0f, 6.0)}), 0.0);
    w.bis(2 * SPB);
    cdj::ErzFenster f = fenster2(3.0, 8.0, {ev(3.0, 47, 1.0f, 1.0)});
    f.kappe = 1;
    w.erz.fenster(f, 2.0);
    w.bis(6 * SPB);
    int64_t on47 = -1, off47 = -1, off40 = -1;
    for (const auto& x : w.evs) {
      if (x.s == 0x90 && x.d1 == 47) on47 = x.sample;
      if (x.s == 0x80 && x.d1 == 47) off47 = x.sample;
      if (x.s == 0x80 && x.d1 == 40) off40 = x.sample;
    }
    PRUEF(off40 == 3 * SPB && on47 == 3 * SPB && off47 == 4 * SPB);
  }
  {  // K1: a cut that lies before the block in which the note starts (the event came late) never puts the Off before the On: Off one sample after it
    Welt w;
    w.erz.setze_strom(2, nullptr);
    w.erz.setze_midi(2, 1, 1);
    w.erz.fenster(fenster2(0.0, 8.0, {ev(1.0, 40, 1.0f, 6.0)}), 0.0);
    cdj::ErzFenster f = fenster2(1.5, 8.0, {});
    f.kappe = 1;
    w.erz.fenster(f, 0.0);
    w.s = 4 * SPB;   // the first block starts long after the cut (beat 1.5) and after the note (beat 1)
    w.bis(5 * SPB);
    int64_t on = -1, off = -1;
    for (const auto& x : w.evs) { if (x.s == 0x90 && x.d1 == 40) on = x.sample; if (x.s == 0x80 && x.d1 == 40) off = x.sample; }
    PRUEF(on == 4 * SPB && off == on + 1);
  }
  {  // K2: MIDI goes out by the Vorhalt earlier (like On and Off of every MIDI note): the cut Off sits at the cut beat minus the Vorhalt, in that block
    Welt w;
    w.erz.setze_strom(2, nullptr);
    w.erz.setze_midi(2, 1, 1);
    w.erz.setze_midi_vorhalt(1000);
    w.erz.fenster(fenster2(0.0, 8.0, {ev(1.0, 40, 1.0f, 6.0)}), 0.0);
    w.bis(2 * SPB);
    cdj::ErzFenster f = fenster2(3.0, 8.0, {});
    f.kappe = 1;
    w.erz.fenster(f, 2.0);
    w.bis(5 * SPB);
    int64_t on = -1, off = -1;
    for (const auto& x : w.evs) { if (x.s == 0x90 && x.d1 == 40) on = x.sample; if (x.s == 0x80 && x.d1 == 40) off = x.sample; }
    PRUEF(on == SPB - 1000 && off == 3 * SPB - 1000);
  }
  // DS-1: back-to-back notes of DIFFERENT pitches (Strudel default: a note is as long as its step). The Off of the old note goes out before the On of the new one at their
  // common sample, as in the arrangement; otherwise a mono patch with single trigger or legato never sees a gap and keeps one envelope. The output sorts stably by offset.
  const auto lauf = [&](std::initializer_list<cdj::ErzEv> noten, int taste = -1) {
    Welt w;
    w.erz.setze_strom(2, nullptr);
    w.erz.setze_midi(2, 1, 1);
    if (taste >= 0) {
      w.erz.tasten_ziel(2);
      w.erz.taste(taste, 100, true, 0);
    }
    w.erz.fenster(fenster2(0.0, 8.0, noten), 0.0);
    w.bis(6 * SPB);
    std::stable_sort(w.evs.begin(), w.evs.end(), [](const Ev& a, const Ev& b) { return a.sample < b.sample; });
    return w.evs;
  };
  const auto reihe = [](const std::vector<Ev>& e) {   // "+38 -36 ..." in output order
    std::string t;
    for (const auto& x : e) t += (x.s == 0x90 ? " +" : " -") + std::to_string(x.d1);
    return t;
  };
  {  // a sixteenth bass line
    const auto e = lauf({ev(1.0, 36, 0.8f, 0.25), ev(1.25, 38, 0.8f, 0.25), ev(1.5, 40, 0.8f, 0.25), ev(1.75, 41, 0.8f, 0.25)});
    std::printf("ds1 line:%s\n", reihe(e).c_str());
    PRUEF(reihe(e) == " +36 -36 +38 -38 +40 -40 +41 -41");
    PRUEF(e.size() == 8 && e[1].sample == e[2].sample && e[2].sample == SPB + SPB / 4);
  }
  {  // chords: every Off of the old chord before the first On of the new one, and the new notes are not cut by each other
    const auto e = lauf({ev(1.0, 36, 0.8f, 1.0), ev(1.0, 40, 0.8f, 1.0), ev(1.0, 43, 0.8f, 1.0), ev(2.0, 38, 0.8f, 1.0), ev(2.0, 41, 0.8f, 1.0), ev(2.0, 45, 0.8f, 1.0)});
    std::printf("ds1 chords:%s\n", reihe(e).c_str());
    PRUEF(reihe(e) == " +36 +40 +43 -36 -40 -43 +38 +41 +45 -38 -41 -45");
    PRUEF(e.size() == 12 && e[9].sample == 3 * SPB);
  }
  {  // a slide is an overlap (clip/legato above 1): the new On still comes BEFORE the old Off
    const auto e = lauf({ev(1.0, 36, 0.8f, 0.5), ev(1.25, 38, 0.8f, 0.25)});
    std::printf("ds1 slide:%s\n", reihe(e).c_str());
    PRUEF(reihe(e) == " +36 +38 -36 -38");
  }
  {  // the handover on the first sample of a block (the old note is still open when that block starts)
    const double b = 23040.0 / SPB;   // sample 90 * N
    const auto e = lauf({ev(b / 2.0, 36, 0.8f, b / 2.0), ev(b, 38, 0.8f, 0.25)});
    PRUEF(reihe(e) == " +36 -36 +38 -38");
    PRUEF(e.size() == 4 && e[1].sample == 23040 && e[2].sample == 23040);
  }
  {  // a held key keeps its pitch: the pattern's due Off of that pitch is dropped, also in front of the next On
    const auto e = lauf({ev(1.0, 38, 0.8f, 0.25), ev(1.25, 40, 0.8f, 0.25)}, 38);
    std::printf("ds1 key held:%s\n", reihe(e).c_str());
    PRUEF(reihe(e) == " +38 -38 +38 +40 -40");   // key on, off-before-retrigger by the pattern note, its On, then 40; no Off of 38 while the key is down
  }
  PRUEF_ENDE();
}
