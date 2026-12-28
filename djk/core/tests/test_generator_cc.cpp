// Rollslip Task 9 (INTERFACES 4.8, /erz/cc): CC events of a stream window. A MIDI stream writes `B0|ch cc round(wert * 127)` at
// llround(sample_at(beat)) minus the lead (2 * quantum), the CC BEFORE a note of the same beat; a second window over the same range
// replaces the CCs (same counters as /erz/ev); a CC behind "now" counts zu_spaet; kit and graph streams count the CC and write nothing.
// Under the allocation guard one window with CCs and its play allocate nothing.
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <memory>
#include <vector>

#include "cypherdj/cypher_bk_ffi.h"
#include "cypherdj/generator.h"
#include "check.h"
#include "alloc_intercept.h"   // last: replaces malloc and relatives

namespace {

constexpr int N = 256;
constexpr int64_t SPB = 22500;  // 128 BPM at 48 kHz
constexpr int NB = 1024;

struct Ev { int port; int64_t sample; uint8_t s, d1, d2; };

struct Welt {
  cdj::Karte karte{128.0, 0};
  cdj::Erzeuger erz;
  std::vector<float> pl = std::vector<float>(cdj::MIX_KANAELE * NB), pr = pl;
  float* l[cdj::MIX_KANAELE];
  float* r[cdj::MIX_KANAELE];
  cdj::MidiAus midi[cdj::ERZ_MIDI_PORTS];
  std::vector<Ev> evs;
  int64_t s = 0;
  Welt() { for (int k = 0; k < cdj::MIX_KANAELE; ++k) { l[k] = &pl[k * NB]; r[k] = &pr[k * NB]; } }
  // one cycle like the core: lead 2 * n, one block over n samples
  void bis(int64_t ende) {
    while (s < ende) {
      erz.setze_midi_vorhalt(cdj::erz_midi_vorhalt(N));
      std::fill(pl.begin(), pl.end(), 0.0f);
      std::fill(pr.begin(), pr.end(), 0.0f);
      for (auto& m : midi) m.leer();
      erz.block(karte, s, N, l, r, midi, s);
      for (int p = 0; p < cdj::ERZ_MIDI_PORTS; ++p)
        for (int i = 0; i < midi[p].n; ++i) {
          const auto& e = midi[p].ev[i];
          evs.push_back({p + 1, s + (int64_t)e.t, e.b[0], e.b[1], e.b[2]});
        }
      s += N;
    }
  }
};

cdj::ErzCc cc(double beat, int nr, float wert) {
  cdj::ErzCc c;
  c.beat = beat;
  c.cc = (uint8_t)nr;
  c.wert = wert;
  return c;
}

cdj::ErzFenster fenster2(double ab, double bis, std::initializer_list<cdj::ErzCc> ccs, std::initializer_list<cdj::ErzEv> evs = {}) {
  cdj::ErzFenster f{};
  f.strom = 2;
  f.sendung = 1;
  f.ab_beat = ab;
  f.bis_beat = bis;
  for (const auto& c : ccs) f.cc[f.n_cc++] = c;
  for (const auto& e : evs) f.ev[f.n++] = e;
  return f;
}

cdj::ErzEv note(double beat, int n, float vel, double dauer) {
  cdj::ErzEv e{beat, n, 1, vel};
  e.dauer = dauer;
  return e;
}

const char* GA = R"({"format":"baukasten/2","name":"t","stimmen":2,)"
                 R"("knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"v","art":"mul"},{"id":"o","art":"ausgang"}],)"
                 R"("kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"s.aus","nach":"v.a"},{"von":"n.gate","nach":"v.b"},{"von":"v.aus","nach":"o.x"}]})";

}  // namespace

int main() {
  const cdj::Karte karte{128.0, 0};
  const int64_t soll = std::llround(karte.sample_at(8.0)) - 2 * N;

  {  // 1) a CC on a MIDI stream: B0 4A 40 at the sample of beat 8 minus 2 * 256 (round(0.5 * 127) = 64)
    Welt w;
    w.erz.setze_strom(2, nullptr);
    w.erz.setze_midi(2, 1, 1);
    const cdj::ErzZaehler z = w.erz.fenster(fenster2(0.0, 16.0, {cc(8.0, 74, 0.5f)}), 0.0);
    PRUEF(z.eingefuegt == 1 && z.verworfen == 0 && z.zu_spaet == 0);
    w.bis(10 * SPB);
    std::printf("cc: %zu events", w.evs.size());
    for (const auto& e : w.evs) std::printf(" [p%d %lld %02x %02x %02x]", e.port, (long long)e.sample, e.s, e.d1, e.d2);
    std::printf(", expected sample %lld\n", (long long)soll);
    PRUEF(w.evs.size() == 1);
    if (w.evs.size() == 1) PRUEF(w.evs[0].port == 1 && w.evs[0].sample == soll && w.evs[0].s == 0xB0 && w.evs[0].d1 == 0x4A && w.evs[0].d2 == 0x40);
  }
  {  // 2) channel and port come from the stream; a value of 0 and 1 reach 0 and 127; two CCs keep their order
    Welt w;
    w.erz.setze_strom(2, nullptr);
    w.erz.setze_midi(2, 3, 5);
    w.erz.fenster(fenster2(0.0, 16.0, {cc(2.0, 1, 0.0f), cc(3.0, 1, 1.0f)}), 0.0);
    w.bis(5 * SPB);
    PRUEF(w.evs.size() == 2);
    if (w.evs.size() == 2) {
      PRUEF(w.evs[0].port == 3 && w.evs[0].s == 0xB4 && w.evs[0].d1 == 1 && w.evs[0].d2 == 0 && w.evs[0].sample == 2 * SPB - 2 * N);
      PRUEF(w.evs[1].port == 3 && w.evs[1].s == 0xB4 && w.evs[1].d2 == 127 && w.evs[1].sample == 3 * SPB - 2 * N);
    }
  }
  {  // 3) a note and a CC of the same beat: the CC goes out first, both at the same sample
    Welt w;
    w.erz.setze_strom(2, nullptr);
    w.erz.setze_midi(2, 1, 1);
    w.erz.fenster(fenster2(0.0, 16.0, {cc(8.0, 74, 1.0f)}, {note(8.0, 36, 1.0f, 0.5)}), 0.0);
    w.bis(10 * SPB);
    PRUEF(w.evs.size() == 3);   // CC, note on, note off
    if (w.evs.size() == 3) {
      PRUEF(w.evs[0].s == 0xB0 && w.evs[0].sample == soll);
      PRUEF(w.evs[1].s == 0x90 && w.evs[1].sample == soll);
    }
  }
  {  // 4) a second window over the same range replaces the CC (verworfen 1), only the new value goes out
    Welt w;
    w.erz.setze_strom(2, nullptr);
    w.erz.setze_midi(2, 1, 1);
    const cdj::ErzZaehler z1 = w.erz.fenster(fenster2(0.0, 16.0, {cc(8.0, 74, 0.5f)}), 0.0);
    const cdj::ErzZaehler z2 = w.erz.fenster(fenster2(0.0, 16.0, {cc(8.0, 74, 1.0f)}), 0.0);
    PRUEF(z1.eingefuegt == 1 && z1.verworfen == 0);
    PRUEF(z2.eingefuegt == 1 && z2.verworfen == 1 && z2.zu_spaet == 0 && z2.verworfen_anderes_muster == 0);
    w.bis(10 * SPB);
    PRUEF(w.evs.size() == 1);
    if (w.evs.size() == 1) PRUEF(w.evs[0].d2 == 127);
  }
  {  // 5) a CC outside the replaced range stays; a window without CCs over the range drops them
    Welt w;
    w.erz.setze_strom(2, nullptr);
    w.erz.setze_midi(2, 1, 1);
    w.erz.fenster(fenster2(0.0, 16.0, {cc(2.0, 74, 0.5f), cc(10.0, 74, 0.5f)}), 0.0);
    const cdj::ErzZaehler z = w.erz.fenster(fenster2(8.0, 16.0, {}), 0.0);   // [8, 16): the CC at 10 goes, the one at 2 stays
    PRUEF(z.verworfen == 1 && z.eingefuegt == 0);
    w.bis(12 * SPB);
    PRUEF(w.evs.size() == 1);
    if (w.evs.size() == 1) PRUEF(w.evs[0].sample == 2 * SPB - 2 * N);
  }
  {  // 6) a CC behind "now" counts zu_spaet and is not played
    Welt w;
    w.erz.setze_strom(2, nullptr);
    w.erz.setze_midi(2, 1, 1);
    const cdj::ErzZaehler z = w.erz.fenster(fenster2(4.0, 16.0, {cc(5.0, 74, 0.5f), cc(9.0, 74, 0.5f)}), 6.0);
    PRUEF(z.zu_spaet == 1 && z.eingefuegt == 1 && z.voll == 0);
    w.bis(12 * SPB);
    PRUEF(w.evs.size() == 1);
  }
  {  // 7) a kit stream: counted, nothing to a MIDI port
    cdj::Kit kit;
    kit.klang[36].frames = 1;
    kit.klang[36].daten = {1.0f, 1.0f};
    kit.n = 1;
    Welt w;
    w.erz.setze_strom(2, &kit);
    const cdj::ErzZaehler z = w.erz.fenster(fenster2(0.0, 16.0, {cc(8.0, 74, 0.5f)}), 0.0);
    PRUEF(z.eingefuegt == 1);
    w.bis(10 * SPB);
    PRUEF(w.evs.empty());
  }
  {  // 8) a graph stream: counted, nothing to a MIDI port
    Welt w;
    char f[256] = {};
    CypherBk* g = cypher_bk_neu(GA, 48000.0, f, sizeof f);
    PRUEF(g != nullptr);
    w.erz.setze_bk(2, g);
    const cdj::ErzZaehler z = w.erz.fenster(fenster2(0.0, 16.0, {cc(8.0, 74, 0.5f)}), 0.0);
    PRUEF(z.eingefuegt == 1);
    w.bis(10 * SPB);
    PRUEF(w.evs.empty());
    CypherBk* aus[4] = {};
    w.erz.setze_bk(2, nullptr);
    w.bis(11 * SPB);
    const int n = w.erz.bk_frei(aus, 4);
    for (int i = 0; i < n; ++i) cypher_bk_frei(aus[i]);
  }
  {  // 9) without a MIDI buffer the CC is dropped (never held back, never a crash); the queue does not fill up
    Welt w;
    w.erz.setze_strom(2, nullptr);
    w.erz.setze_midi(2, 1, 1);
    w.erz.fenster(fenster2(0.0, 16.0, {cc(1.0, 74, 0.5f)}), 0.0);
    while (w.s < 3 * SPB) {
      w.erz.block(w.karte, w.s, N, w.l, w.r, nullptr, w.s);
      w.s += N;
    }
    w.bis(5 * SPB);
    PRUEF(w.evs.empty());
  }
  {  // 10) the queue is as large as the event queue: the CCs beyond it count voll, not zu_spaet (never overflow)
    Welt w;
    w.erz.setze_strom(2, nullptr);
    w.erz.setze_midi(2, 1, 1);
    int eingefuegt = 0, zu_spaet = 0, voll = 0;
    for (int k = 0; k < 20; ++k) {   // 20 windows of 64 CCs (a window carries at most ERZ_FENSTER_CC), beats 0.. spread over ranges
      cdj::ErzFenster f{};
      f.strom = 2;
      f.sendung = k;
      f.ab_beat = 1000.0 + k * 100.0;
      f.bis_beat = f.ab_beat + 100.0;
      for (int i = 0; i < cdj::ERZ_FENSTER_CC; ++i) f.cc[f.n_cc++] = cc(f.ab_beat + i, 7, 0.5f);
      const cdj::ErzZaehler z = w.erz.fenster(f, 0.0);
      eingefuegt += z.eingefuegt;
      zu_spaet += z.zu_spaet;
      voll += z.voll;
    }
    std::printf("cc: queue %d inserted, %d full, %d late\n", eingefuegt, voll, zu_spaet);
    PRUEF(eingefuegt == cdj::ERZ_SCHLANGE && voll == 20 * cdj::ERZ_FENSTER_CC - cdj::ERZ_SCHLANGE && zu_spaet == 0);
  }
  {  // 11) leeren(): the CCs of the old time axis fall away like the events
    Welt w;
    w.erz.setze_strom(2, nullptr);
    w.erz.setze_midi(2, 1, 1);
    w.erz.fenster(fenster2(0.0, 16.0, {cc(8.0, 74, 0.5f)}), 0.0);
    w.erz.leeren();
    w.bis(10 * SPB);
    PRUEF(w.evs.empty());
  }
  {  // 12) allocation guard: one window with notes and CCs and its play allocate nothing (positive control: a malloc; a plain new gets elided)
    Welt w;
    w.erz.setze_strom(2, nullptr);
    w.erz.setze_midi(2, 1, 1);
    const cdj::ErzFenster f = fenster2(0.0, 16.0, {cc(1.0, 74, 0.5f), cc(2.0, 71, 0.25f)}, {note(1.0, 36, 1.0f, 0.5)});
    if (!ALLOC_ABFANG_VERFUEGBAR) std::printf("cc: allocation guard missing (sanitizer build), case 12 skipped\n");
    abfang_an();
    void* volatile probe = std::malloc(16);   // volatile: an optimizer must not elide the allocation
    const long pos = abfang_aus();
    std::free(probe);
    PRUEF(!ALLOC_ABFANG_VERFUEGBAR || pos > 0);
    abfang_an();
    w.erz.fenster(f, 0.0);
    int sah_cc = 0, sah_note = 0;   // plain counters: nothing may allocate inside the guard
    const int zyklen = (int)((2 * SPB) / N) + 4;   // past the last CC at beat 2 (sample 45000) and its lead
    for (int i = 0; i < zyklen; ++i) {
      w.erz.setze_midi_vorhalt(cdj::erz_midi_vorhalt(N));
      for (auto& m : w.midi) m.leer();
      w.erz.block(w.karte, w.s, N, w.l, w.r, w.midi, w.s);
      for (const auto& m : w.midi)
        for (int k = 0; k < m.n; ++k) {
          if ((m.ev[k].b[0] & 0xF0) == 0xB0) ++sah_cc;
          if ((m.ev[k].b[0] & 0xF0) == 0x90) ++sah_note;
        }
      w.s += N;
    }
    const AbfangZahlen az = abfang_zahlen();
    abfang_aus();
    std::printf("cc: allocations in the callback path %ld (positive control %ld)\n", az.summe(), pos);
    PRUEF(sah_cc == 2 && sah_note == 1);   // the guard really covered the output path
    if (ALLOC_ABFANG_VERFUEGBAR) PRUEF(az.summe() == 0);
  }
  PRUEF_ENDE();
}
