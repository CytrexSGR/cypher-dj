// Scheibe 19: MIDI-Dekodierung (§7.2, §7.3 Punkt 1). Sample am Versatz, CC und Note, beide relativen Kodierungen
// vorzeichenrichtig, Tasten mit Druck und Loslassen, Schalter, Berührung, Tempo, Deck-Aktionen, Zähler.
#include <cstdint>
#include <memory>

#include "hand/mapping.h"
#include "hand/translator.h"
#include "check.h"

using namespace hand;

namespace {

const char* const MAPPING = R"({"version":1,"geraet":"test","quelle_port":"q","ziel_port":"z",
 "eintraege":[
  {"nachricht":{"typ":"cc","kanal":1,"nr":7},"ziel":"deck/1/fader","art":"absolut"},
  {"nachricht":{"typ":"cc","kanal":1,"nr":20},"ziel":"deck/1/eq/tief","art":"relativ","kodierung":"zweierkomplement"},
  {"nachricht":{"typ":"cc","kanal":2,"nr":20},"ziel":"deck/2/eq/tief","art":"relativ","kodierung":"versatz64"},
  {"nachricht":{"typ":"note","kanal":1,"nr":36},"ziel":"deck/1/kill/tief","art":"taste"},
  {"nachricht":{"typ":"note","kanal":1,"nr":37},"ziel":"deck/1/fader","art":"beruehrung"},
  {"nachricht":{"typ":"note","kanal":1,"nr":44},"ziel":"deck/1/play","art":"taste"},
  {"nachricht":{"typ":"cc","kanal":1,"nr":22},"ziel":"deck/1/nudge","art":"relativ","kodierung":"zweierkomplement"},
  {"nachricht":{"typ":"cc","kanal":16,"nr":9},"ziel":"tempo","art":"relativ","kodierung":"versatz64"},
  {"nachricht":{"typ":"note","kanal":16,"nr":0},"ziel":"taste/stopp","art":"taste"},
  {"nachricht":{"typ":"cc","kanal":16,"nr":1},"ziel":"taste/annehmen","art":"taste"},
  {"nachricht":{"typ":"cc","kanal":16,"nr":10},"ziel":"taste/autonomie","art":"absolut"},
  {"nachricht":{"typ":"cc","kanal":16,"nr":11},"ziel":"taste/spielart","art":"relativ","kodierung":"zweierkomplement"}]})";

enum { FADER, EQ1, EQ2, KILL, BERUEHR, PLAY, NUDGE, TEMPO, STOPP, ANNEHMEN, AUTONOMIE, SPIELART };

struct Aufbau {
  std::unique_ptr<Mapping> m = std::make_unique<Mapping>();
  std::unique_ptr<Uebersetzer> u;
  Aufbau() {
    Fehler f;
    if (!lade(MAPPING, stellwerk::ReglerTabelle(), m.get(), &f)) {
      std::printf("  Mapping: %s\n", f.text);
      pruef::fehler()++;
    }
    u = std::make_unique<Uebersetzer>(m.get());
  }
  // 1 und Ausgabe, oder 0
  int ein(uint8_t s, uint8_t a, uint8_t b, Ausgabe* aus, int64_t s0 = 0, uint32_t versatz = 0, uint32_t n = 256) {
    const uint8_t d[3] = {s, a, b};
    return u->ereignis(d, 3, s0, versatz, n, aus);
  }
};

}  // namespace

FALL(sample_am_versatz_nicht_am_blockanfang) {
  Aufbau a;
  Ausgabe x{};
  PRUEFE_GLEICH(a.ein(0xB0, 7, 64, &x, 1619968, 32, 256), 1);
  PRUEFE_GLEICH(x.sample, 1620000);      // 1619968 + 32
  PRUEFE_GLEICH(a.ein(0xB0, 7, 65, &x, 1619968, 255, 256), 1);
  PRUEFE_GLEICH(x.sample, 1620223);      // letzter Frame des Blocks
  PRUEFE_GLEICH(a.ein(0xB0, 7, 66, &x, 1619968, 0, 256), 1);
  PRUEFE_GLEICH(x.sample, 1619968);      // erster Frame
  PRUEFE_GLEICH(a.ein(0xB0, 7, 67, &x, 1619968, 300, 256), 1);
  PRUEFE_GLEICH(x.sample, 1620223);      // Versatz jenseits des Blocks wird auf den letzten Frame begrenzt
}

FALL(cc_absolut_stellung_wert_durch_127) {
  Aufbau a;
  Ausgabe x{};
  PRUEFE_GLEICH(a.ein(0xB0, 7, 0, &x), 1);
  PRUEFE(x.art == AusgabeArt::regler_absolut && x.eintrag == FADER);
  PRUEFE_NAH(x.x, 0.0, 0);
  PRUEFE_GLEICH(a.ein(0xB0, 7, 127, &x), 1);
  PRUEFE_NAH(x.x, 1.0, 0);
  PRUEFE_GLEICH(a.ein(0xB0, 7, 64, &x), 1);
  PRUEFE_NAH(x.x, 64.0 / 127.0, 1e-7);
  PRUEFE_GLEICH(x.wert, 64);
}

FALL(zweierkomplement_vorzeichenrichtig) {
  const struct { uint8_t v; int r; } T[] = {{1, 1}, {2, 2}, {63, 63}, {64, -64}, {65, -63}, {126, -2}, {127, -1}, {0, 0}};
  for (const auto& t : T) PRUEFE_GLEICH(rasten(Kodierung::zweierkomplement, t.v), t.r);
  Aufbau a;
  Ausgabe x{};
  PRUEFE_GLEICH(a.ein(0xB0, 20, 1, &x), 1);
  PRUEFE(x.art == AusgabeArt::regler_relativ && x.eintrag == EQ1 && x.wert == 1);
  PRUEFE_NAH(x.x, 1.0 / 127.0, 1e-7);
  PRUEFE_GLEICH(a.ein(0xB0, 20, 127, &x), 1);
  PRUEFE_GLEICH(x.wert, -1);
  PRUEFE_NAH(x.x, -1.0 / 127.0, 1e-7);
  PRUEFE_GLEICH(a.ein(0xB0, 20, 0, &x), 0);   // keine Drehung, keine Ausgabe
}

FALL(versatz64_vorzeichenrichtig) {
  const struct { uint8_t v; int r; } T[] = {{65, 1}, {66, 2}, {127, 63}, {63, -1}, {62, -2}, {1, -63}, {0, -64}, {64, 0}};
  for (const auto& t : T) PRUEFE_GLEICH(rasten(Kodierung::versatz64, t.v), t.r);
  Aufbau a;
  Ausgabe x{};
  PRUEFE_GLEICH(a.ein(0xB1, 20, 65, &x), 1);
  PRUEFE(x.eintrag == EQ2 && x.wert == 1);
  PRUEFE_GLEICH(a.ein(0xB1, 20, 63, &x), 1);
  PRUEFE_GLEICH(x.wert, -1);
  PRUEFE_GLEICH(a.ein(0xB1, 20, 64, &x), 0);
}

FALL(fehlerfall_falsche_kodierung_dreht_die_richtung) {
  // Vergleich: dieselbe Raste "+1" im anderen Format gelesen ist fast der Endanschlag in Gegenrichtung
  PRUEFE_GLEICH(rasten(Kodierung::versatz64, 1), -63);         // zweierkomplement-Raste +1 als versatz64
  PRUEFE_GLEICH(rasten(Kodierung::zweierkomplement, 65), -63);  // versatz64-Raste +1 als zweierkomplement
}

FALL(taste_note_druck_und_loslassen) {
  Aufbau a;
  Ausgabe x{};
  PRUEFE_GLEICH(a.ein(0x9F, 0, 127, &x), 1);
  PRUEFE(x.art == AusgabeArt::taste && x.eintrag == STOPP && x.wert == 1);
  PRUEFE_GLEICH(a.ein(0x9F, 0, 0, &x), 1);    // Note-On mit Velocity 0 = Loslassen
  PRUEFE_GLEICH(x.wert, 0);
  PRUEFE_GLEICH(a.ein(0x8F, 0, 64, &x), 1);   // Note-Off
  PRUEFE_GLEICH(x.wert, 0);
  PRUEFE_GLEICH(a.ein(0xBF, 1, 127, &x), 1);  // CC-Taste: >= 64 gedrückt
  PRUEFE(x.eintrag == ANNEHMEN && x.wert == 1);
  PRUEFE_GLEICH(a.ein(0xBF, 1, 0, &x), 1);
  PRUEFE_GLEICH(x.wert, 0);
}

FALL(schalter_nur_beim_druck_beruehrung_nur_beim_beruehren) {
  Aufbau a;
  Ausgabe x{};
  PRUEFE_GLEICH(a.ein(0x90, 36, 100, &x), 1);
  PRUEFE(x.art == AusgabeArt::regler_umschalten && x.eintrag == KILL);
  PRUEFE_GLEICH(a.ein(0x80, 36, 0, &x), 0);
  PRUEFE_GLEICH(a.ein(0x90, 37, 1, &x), 1);
  PRUEFE(x.art == AusgabeArt::regler_beruehrung && x.eintrag == BERUEHR);
  PRUEFE_GLEICH(a.ein(0x90, 37, 0, &x), 0);
}

FALL(stufen_taste_nur_beim_druck_cc_und_note) {
  const char* const M = R"({"version":1,"geraet":"s","quelle_port":"q","ziel_port":"z","eintraege":[
    {"nachricht":{"typ":"cc","kanal":1,"nr":50},"ziel":"strom/5/bk/3","art":"taste","stufen":3},
    {"nachricht":{"typ":"note","kanal":1,"nr":51},"ziel":"strom/5/bk/4","art":"taste","stufen":4}]})";
  auto m = std::make_unique<Mapping>();
  Fehler f;
  PRUEFE(lade(M, stellwerk::ReglerTabelle(), m.get(), &f));
  Uebersetzer u(m.get());
  Ausgabe x{};
  auto ein = [&](uint8_t s, uint8_t a, uint8_t b) {
    const uint8_t d[3] = {s, a, b};
    return u.ereignis(d, 3, 0, 0, 256, &x);
  };
  PRUEFE_GLEICH(ein(0xB0, 50, 127), 1);   // CC >= 64 is a press
  PRUEFE(x.art == AusgabeArt::regler_stufe && x.eintrag == 0);
  PRUEFE_GLEICH(ein(0xB0, 50, 64), 1);
  PRUEFE_GLEICH(ein(0xB0, 50, 63), 0);    // release: no effect
  PRUEFE_GLEICH(ein(0xB0, 50, 0), 0);
  PRUEFE_GLEICH(ein(0x90, 51, 100), 1);   // note-on with velocity
  PRUEFE(x.art == AusgabeArt::regler_stufe && x.eintrag == 1);
  PRUEFE_GLEICH(ein(0x90, 51, 0), 0);     // note-on velocity 0 = release
  PRUEFE_GLEICH(ein(0x80, 51, 64), 0);    // note-off
}

FALL(hold_reports_press_and_release) {
  // "hold": the control is on while the button or pad is held; press and release are both reported, unlike a toggle or a stepped button
  const char* const M = R"({"version":1,"geraet":"h","quelle_port":"q","ziel_port":"z","eintraege":[
    {"nachricht":{"typ":"note","kanal":1,"nr":60},"ziel":"deck/1/bk/11","art":"taste","hold":true},
    {"nachricht":{"typ":"cc","kanal":1,"nr":61},"ziel":"deck/1/kill/tief","art":"taste","hold":true}]})";
  auto m = std::make_unique<Mapping>();
  Fehler f;
  PRUEFE(lade(M, stellwerk::ReglerTabelle(), m.get(), &f));
  Uebersetzer u(m.get());
  Ausgabe x{};
  auto ein = [&](uint8_t s, uint8_t a, uint8_t b) {
    const uint8_t d[3] = {s, a, b};
    return u.ereignis(d, 3, 0, 0, 256, &x);
  };
  PRUEFE_GLEICH(ein(0x90, 60, 100), 1);
  PRUEFE(x.art == AusgabeArt::regler_hold && x.wert == 1 && x.eintrag == 0);
  PRUEFE_GLEICH(ein(0x80, 60, 0), 1);
  PRUEFE(x.art == AusgabeArt::regler_hold && x.wert == 0);
  PRUEFE_GLEICH(ein(0x90, 60, 0), 1);    // note-on with velocity 0 is a release too
  PRUEFE(x.art == AusgabeArt::regler_hold && x.wert == 0);
  PRUEFE_GLEICH(ein(0xB0, 61, 127), 1);
  PRUEFE(x.art == AusgabeArt::regler_hold && x.wert == 1 && x.eintrag == 1);
  PRUEFE_GLEICH(ein(0xB0, 61, 0), 1);
  PRUEFE(x.art == AusgabeArt::regler_hold && x.wert == 0);
}

FALL(kanal_0_trifft_jeden_kanal_exakt_gewinnt) {
  const char* const M = R"({"version":1,"geraet":"k","quelle_port":"q","ziel_port":"z","eintraege":[
    {"nachricht":{"typ":"cc","kanal":0,"nr":1},"ziel":"deck/1/fader","art":"absolut"},
    {"nachricht":{"typ":"cc","kanal":2,"nr":1},"ziel":"deck/2/fader","art":"absolut"},
    {"nachricht":{"typ":"cc","kanal":0,"nr":2},"ziel":"deck/1/eq/tief","art":"relativ","kodierung":"zweierkomplement"},
    {"nachricht":{"typ":"note","kanal":0,"nr":36},"ziel":"deck/1/kill/tief","art":"taste"},
    {"nachricht":{"typ":"cc","kanal":0,"nr":3},"ziel":"strom/5/bk/3","art":"taste","stufen":3}]})";
  auto m = std::make_unique<Mapping>();
  Fehler f;
  PRUEFE(lade(M, stellwerk::ReglerTabelle(), m.get(), &f));
  Uebersetzer u(m.get());
  Ausgabe x{};
  auto ein = [&](uint8_t s, uint8_t a, uint8_t b) {
    const uint8_t d[3] = {s, a, b};
    return u.ereignis(d, 3, 0, 0, 256, &x);
  };
  PRUEFE_GLEICH(ein(0xB3, 1, 100), 1);   // channel 4: the wildcard entry
  PRUEFE(x.art == AusgabeArt::regler_absolut && x.eintrag == 0);
  PRUEFE_GLEICH(ein(0xB1, 1, 100), 1);   // channel 2: the exact entry wins
  PRUEFE_GLEICH(x.eintrag, 1);
  PRUEFE_GLEICH(ein(0xB7, 2, 1), 1);     // relative
  PRUEFE(x.art == AusgabeArt::regler_relativ && x.eintrag == 2 && x.wert == 1);
  PRUEFE_GLEICH(ein(0x95, 36, 100), 1);  // note on channel 6
  PRUEFE(x.art == AusgabeArt::regler_umschalten && x.eintrag == 3);
  PRUEFE_GLEICH(ein(0xBF, 3, 127), 1);   // stufen on channel 16
  PRUEFE(x.art == AusgabeArt::regler_stufe && x.eintrag == 4);
  PRUEFE_GLEICH(ein(0xB3, 9, 100), 0);   // no entry on any channel
}

FALL(deck_tempo_und_tasten_mit_werten) {
  Aufbau a;
  Ausgabe x{};
  PRUEFE_GLEICH(a.ein(0x90, 44, 127, &x), 1);
  PRUEFE(x.art == AusgabeArt::deck && x.eintrag == PLAY && x.wert == 1);
  PRUEFE_GLEICH(a.ein(0x90, 44, 0, &x), 1);
  PRUEFE(x.art == AusgabeArt::deck && x.wert == 0);
  PRUEFE_GLEICH(a.ein(0xB0, 22, 126, &x), 1);
  PRUEFE(x.art == AusgabeArt::deck && x.eintrag == NUDGE && x.wert == -2);
  PRUEFE_GLEICH(a.ein(0xBF, 9, 67, &x), 1);
  PRUEFE(x.art == AusgabeArt::tempo && x.wert == 3);
  const struct { uint8_t v; int stufe; } S[] = {{0, 0}, {42, 1}, {85, 2}, {127, 3}, {21, 0}, {22, 1}};
  for (const auto& s : S) {
    PRUEFE_GLEICH(a.ein(0xBF, 10, s.v, &x), 1);
    PRUEFE(x.art == AusgabeArt::taste && x.eintrag == AUTONOMIE);
    PRUEFE_GLEICH(x.wert, s.stufe);
  }
  PRUEFE_GLEICH(a.ein(0xBF, 11, 127, &x), 1);
  PRUEFE(x.art == AusgabeArt::taste && x.eintrag == SPIELART && x.wert == -1);
}

FALL(fremdes_und_kurzes_wird_gezaehlt_nicht_uebersetzt) {
  Aufbau a;
  Ausgabe x{};
  PRUEFE_GLEICH(a.ein(0xB5, 7, 64, &x), 0);    // Kanal 6: kein Eintrag
  PRUEFE_GLEICH(a.ein(0x90, 7, 64, &x), 0);    // Note 7 statt CC 7
  PRUEFE_GLEICH(a.ein(0xE0, 0, 64, &x), 0);    // Pitch-Bend
  PRUEFE_GLEICH(a.ein(0xA0, 36, 64, &x), 0);   // Aftertouch
  const uint8_t uhr[1] = {0xF8};
  PRUEFE_GLEICH(a.u->ereignis(uhr, 1, 0, 0, 256, &x), 0);   // MIDI-Clock, ein Byte
  const UebersetzerZaehler& z = a.u->zaehler();
  PRUEFE_GLEICH(z.ereignisse, 5);
  PRUEFE_GLEICH(z.unbekannt, 2);
  PRUEFE_GLEICH(z.ignoriert, 3);
  PRUEFE_GLEICH(z.ausgaben, 0);
}

FALL(arr_start_stopp_ist_eine_taste) {
  // D1 K1 (§7.2): arr/start_stopp; Druck und Loslassen, Sample am Versatz
  const char* text = R"({"version":1,"geraet":"arr","quelle_port":"q","ziel_port":"z","eintraege":[
    {"nachricht":{"typ":"note","kanal":1,"nr":60},"ziel":"arr/start_stopp","art":"taste"}]})";
  auto m = std::make_unique<Mapping>();
  Fehler f;
  PRUEFE(lade(text, stellwerk::ReglerTabelle(), m.get(), &f));
  PRUEFE(m->eintrag[0].ziel_art == ZielArt::arr && m->eintrag[0].arr_aktion == ArrAktion::start_stopp);
  Uebersetzer u(m.get());
  Ausgabe x{};
  const uint8_t an[3] = {0x90, 60, 100}, aus[3] = {0x80, 60, 0};
  PRUEFE_GLEICH(u.ereignis(an, 3, 1000, 7, 256, &x), 1);
  PRUEFE(x.art == AusgabeArt::arr && x.wert == 1 && x.sample == 1007);
  PRUEFE_GLEICH(u.ereignis(aus, 3, 1000, 9, 256, &x), 1);
  PRUEFE(x.art == AusgabeArt::arr && x.wert == 0);
  PRUEFE(std::string(name(AusgabeArt::arr)) == "arr");
}

FALL(seite_absolut_meldet_den_cc_wert_taste_druck_und_loslassen) {
  // Learn page targets task 4 (§7.2, §5.8): a modul/<...> entry is a page target; absolut gives the CC value 0..127, taste 1 / 0
  const char* text = R"({"version":1,"geraet":"seite","quelle_port":"q","eintraege":[
    {"nachricht":{"typ":"cc","kanal":1,"nr":21},"ziel":"modul/A/blend/drums","art":"absolut"},
    {"nachricht":{"typ":"note","kanal":1,"nr":36},"ziel":"modul/B/blend/bass","art":"taste"}]})";
  auto m = std::make_unique<Mapping>();
  Fehler f;
  PRUEFE(lade(text, stellwerk::ReglerTabelle(), m.get(), &f));
  Uebersetzer u(m.get());
  Ausgabe x{};
  const uint8_t cc[3] = {0xB0, 21, 90}, an[3] = {0x90, 36, 100}, aus[3] = {0x80, 36, 0};
  PRUEFE_GLEICH(u.ereignis(cc, 3, 1000, 5, 256, &x), 1);
  PRUEFE(x.art == AusgabeArt::seite && x.eintrag == 0 && x.sample == 1005);
  PRUEFE_GLEICH(x.wert, 90);
  PRUEFE_GLEICH(u.ereignis(an, 3, 1000, 7, 256, &x), 1);
  PRUEFE(x.art == AusgabeArt::seite && x.eintrag == 1 && x.wert == 1);
  PRUEFE_GLEICH(u.ereignis(aus, 3, 1000, 9, 256, &x), 1);
  PRUEFE(x.art == AusgabeArt::seite && x.eintrag == 1 && x.wert == 0);
  PRUEFE(std::string(name(AusgabeArt::seite)) == "seite");
}

FALL(steuermakro_absolut_gibt_die_stellung) {
  // Control macros task 5 (§7.2): a CC on a steuermakro entry gives AusgabeArt::steuermakro with x = CC / 127 and wert = CC
  const char* text = R"({"version":1,"geraet":"makro","quelle_port":"q","eintraege":[
    {"nachricht":{"typ":"cc","kanal":1,"nr":21},"ziel":"steuermakro/1","art":"absolut",
     "ziele":[{"ziel":"deck/1/filter","von":0,"bis":0.8},{"ziel":"deck/1/send/1","von":-60,"bis":-6}]}]})";
  auto m = std::make_unique<Mapping>();
  Fehler f;
  PRUEFE(lade(text, stellwerk::ReglerTabelle(), m.get(), &f));
  Uebersetzer u(m.get());
  Ausgabe x{};
  const uint8_t cc[3] = {0xB0, 21, 64};
  PRUEFE_GLEICH(u.ereignis(cc, 3, 1000, 5, 256, &x), 1);
  PRUEFE(x.art == AusgabeArt::steuermakro && x.eintrag == 0 && x.sample == 1005);
  PRUEFE_NAH(x.x, 64.0 / 127.0, 1e-6);
  PRUEFE_GLEICH(x.wert, 64);
  PRUEFE(std::string(name(AusgabeArt::steuermakro)) == "steuermakro");
}

FALL(negativ_kontrolle_ohne_ereignis_keine_ausgabe) {
  Aufbau a;
  const UebersetzerZaehler& z = a.u->zaehler();
  PRUEFE_GLEICH(z.ereignisse, 0);
  PRUEFE_GLEICH(z.ausgaben, 0);
  Uebersetzer ohne(nullptr);   // noch kein Mapping geladen
  Ausgabe x{};
  const uint8_t d[3] = {0xB0, 7, 64};
  PRUEFE_GLEICH(ohne.ereignis(d, 3, 0, 0, 256, &x), 0);
}

namespace {
// Endless encoders with a sensitivity factor (INTERFACES §7.2 "faktor")
const char* const MAPPING_FAKTOR = R"({"version":1,"geraet":"test","quelle_port":"q","ziel_port":"z",
 "eintraege":[
  {"nachricht":{"typ":"cc","kanal":1,"nr":7},"ziel":"deck/1/fader","art":"absolut"},
  {"nachricht":{"typ":"cc","kanal":1,"nr":8},"ziel":"deck/2/fader","art":"absolut","faktor":3},
  {"nachricht":{"typ":"cc","kanal":1,"nr":9},"ziel":"deck/2/fader","art":"absolut","faktor":1},
  {"nachricht":{"typ":"cc","kanal":1,"nr":20},"ziel":"deck/1/eq/tief","art":"relativ","kodierung":"zweierkomplement","faktor":2.5},
  {"nachricht":{"typ":"cc","kanal":1,"nr":21},"ziel":"deck/2/eq/tief","art":"relativ","kodierung":"zweierkomplement"},
  {"nachricht":{"typ":"cc","kanal":1,"nr":10},"ziel":"deck/1/eq/hoch","art":"absolut","endlos":true},
  {"nachricht":{"typ":"cc","kanal":1,"nr":11},"ziel":"deck/1/eq/mitte","art":"absolut","endlos":true,"faktor":2}]})";
struct AufbauF {
  std::unique_ptr<Mapping> m = std::make_unique<Mapping>();
  std::unique_ptr<Uebersetzer> u;
  AufbauF() {
    Fehler f;
    if (!lade(MAPPING_FAKTOR, stellwerk::ReglerTabelle(), m.get(), &f)) {
      std::printf("  Mapping: %s\n", f.text);
      pruef::fehler()++;
    }
    u = std::make_unique<Uebersetzer>(m.get());
  }
  int ein(uint8_t nr, uint8_t wert, Ausgabe* aus) {
    const uint8_t d[3] = {0xB0, nr, wert};
    return u->ereignis(d, 3, 0, 0, 256, aus);
  }
};
}  // namespace

FALL(faktor_relativ_multipliziert_x) {
  AufbauF a;
  Ausgabe x{};
  PRUEFE_GLEICH(a.ein(20, 1, &x), 1);
  PRUEFE(x.art == AusgabeArt::regler_relativ);
  PRUEFE_NAH(x.x, 2.5 / 127.0, 1e-7);
  PRUEFE_GLEICH(x.wert, 1);
  PRUEFE_GLEICH(a.ein(20, 127, &x), 1);   // -1 Raste
  PRUEFE_NAH(x.x, -2.5 / 127.0, 1e-7);
  PRUEFE_GLEICH(a.ein(21, 1, &x), 1);     // ohne faktor: wie bisher
  PRUEFE_NAH(x.x, 1.0 / 127.0, 1e-9);
}

FALL(faktor_absolut_erster_wert_stumm_dann_delta_mal_faktor) {
  AufbauF a;
  Ausgabe x{};
  PRUEFE_GLEICH(a.ein(8, 40, &x), 0);   // first value after start: stores only
  PRUEFE_GLEICH(a.ein(8, 41, &x), 1);
  PRUEFE(x.art == AusgabeArt::regler_relativ && x.eintrag == 1);
  PRUEFE_NAH(x.x, 3.0 / 127.0, 1e-7);
  PRUEFE_GLEICH(x.wert, 1);
  PRUEFE_GLEICH(a.ein(8, 39, &x), 1);   // two steps back
  PRUEFE_NAH(x.x, -6.0 / 127.0, 1e-7);
  PRUEFE_GLEICH(x.wert, -2);
  PRUEFE_GLEICH(a.ein(8, 39, &x), 0);   // no change: nothing
}

FALL(faktor_absolut_sprung_ueber_12_ist_resync) {
  AufbauF a;
  Ausgabe x{};
  PRUEFE_GLEICH(a.ein(8, 10, &x), 0);
  PRUEFE_GLEICH(a.ein(8, 22, &x), 1);   // |12| still counts
  PRUEFE_NAH(x.x, 36.0 / 127.0, 1e-7);
  PRUEFE_GLEICH(a.ein(8, 100, &x), 0);  // jump of 78: resync, stores
  PRUEFE_GLEICH(a.ein(8, 101, &x), 1);  // continues from the new position
  PRUEFE_NAH(x.x, 3.0 / 127.0, 1e-7);
  PRUEFE_GLEICH(a.ein(8, 88, &x), 0);   // -13 is a resync as well
  PRUEFE_GLEICH(a.ein(8, 89, &x), 1);
}

FALL(faktor_absolut_zustand_je_eintrag_getrennt) {
  AufbauF a;
  Ausgabe x{};
  PRUEFE_GLEICH(a.ein(8, 50, &x), 0);
  PRUEFE_GLEICH(a.ein(7, 50, &x), 1);   // faktor 1 entry: the absolute path, no first-value silence
  PRUEFE(x.art == AusgabeArt::regler_absolut);
  PRUEFE_GLEICH(a.ein(8, 51, &x), 1);
  PRUEFE_NAH(x.x, 3.0 / 127.0, 1e-7);
}

FALL(faktor_1_bleibt_der_absolute_weg) {
  AufbauF a;
  Ausgabe x{};
  for (const uint8_t nr : {7, 9}) {   // no faktor / faktor 1 written out
    PRUEFE_GLEICH(a.ein(nr, 64, &x), 1);
    PRUEFE(x.art == AusgabeArt::regler_absolut);
    PRUEFE_NAH(x.x, 64.0 / 127.0, 1e-7);
    PRUEFE_GLEICH(x.wert, 64);
    PRUEFE_GLEICH(a.ein(nr, 120, &x), 1);   // a jump is no resync here
    PRUEFE_NAH(x.x, 120.0 / 127.0, 1e-7);
  }
}

FALL(endlos_faktor_1_ist_ein_schritt_gleich_ein_127stel_an_jeder_stelle) {
  AufbauF a;
  Ausgabe x{};
  PRUEFE_GLEICH(a.ein(10, 115, &x), 0);   // device position 115, the value is somewhere else: only stored
  PRUEFE_GLEICH(a.ein(10, 116, &x), 1);
  PRUEFE(x.art == AusgabeArt::regler_relativ && x.eintrag == 5);
  PRUEFE_NAH(x.x, 1.0 / 127.0, 1e-7);
  PRUEFE_GLEICH(a.ein(10, 115, &x), 1);   // the other direction is as large, not scaled by the distance to the value
  PRUEFE_NAH(x.x, -1.0 / 127.0, 1e-7);
  PRUEFE_GLEICH(a.ein(10, 114, &x), 1);
  PRUEFE_NAH(x.x, -1.0 / 127.0, 1e-7);
  PRUEFE_GLEICH(a.ein(10, 2, &x), 0);     // resync
  PRUEFE_GLEICH(a.ein(10, 3, &x), 1);
  PRUEFE_NAH(x.x, 1.0 / 127.0, 1e-7);
  PRUEFE_GLEICH(a.ein(11, 5, &x), 0);
  PRUEFE_GLEICH(a.ein(11, 6, &x), 1);     // endlos with faktor 2
  PRUEFE_NAH(x.x, 2.0 / 127.0, 1e-7);
}

FALL(endlos_stellung_von_aussen_setzt_den_zaehler) {
  AufbauF a;
  Ausgabe x{};
  PRUEFE_GLEICH(a.ein(10, 100, &x), 0);
  PRUEFE_GLEICH(a.ein(10, 101, &x), 1);
  const int16_t r = a.m->eintrag[5].regler;
  PRUEFE(r >= 0);
  a.u->stellung(r, 96.0 / 127.0);          // the bridge put the device to 96 (the value), the device was at 101
  PRUEFE_GLEICH(a.ein(10, 97, &x), 1);     // one step right from 96: +1, not -4
  PRUEFE_NAH(x.x, 1.0 / 127.0, 1e-7);
  a.u->stellung(static_cast<int16_t>(r + 1000), 0.0);   // another row: nothing changes
  PRUEFE_GLEICH(a.ein(10, 96, &x), 1);
  PRUEFE_NAH(x.x, -1.0 / 127.0, 1e-7);
}

FALL(faktor_neues_mapping_vergisst_letzte_werte) {
  AufbauF a;
  Ausgabe x{};
  PRUEFE_GLEICH(a.ein(8, 40, &x), 0);
  a.u->mapping(a.m.get());
  PRUEFE_GLEICH(a.ein(8, 41, &x), 0);   // stores again after the swap
}

PRUEF_MAIN
