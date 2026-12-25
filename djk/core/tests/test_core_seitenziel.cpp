// Learn page targets task 1 (§5.8 /e/seitenziel) at the kern: a learned deck action the core does not run itself (everything but play and cue)
// is reported as Ereignis SEITENZIEL (pfad = the entry's target text, status = 1 press / 0 release, deck = quelle 0 hand_in / 1..8 midi_ein_1..8,
// sample = cycle start + JACK offset, beat = clock beat at that sample); the page server carries it out.
//   a) note 36 on midi_ein_1 mapped to deck/2/hotcue/3 (art taste): press at offset 17 gives one event, the release gives status 0
//   b) deck/1/loop and deck/1/sprung_plus report the same way
//   c) deck/1/play on a loaded deck still starts it in the core and gives no event
//   d) 20 mapped presses in one cycle give 16 events and seite_verworfen() == 4; the next cycle reports again
//   e) slot 0 (hand_in, setze_mapping) with a deck/1/hotcue/1 entry reports quelle 0
// Task 4 (page-owned modul/<...> targets, art absolut or taste):
//   f) ten CCs on one modul/ knob in one cycle give ONE event with the last value and its sample; two knobs give two events
//   g) a note on a modul/ taste entry gives 1 then 0 (presses are never coalesced)
//   h) 16 different knobs plus one more in a cycle give 16 events and seite_verworfen() == 1
//   i) live capture K3 (aufnahme/<aktion>, art taste): the six record actions are reported like modul/ keys, press 1 then release 0, never coalesced
//   j) a controller unplugged with pads held (the midi_ein connection bit falls): every held learned key is released as if the pad had been let go: a page
//      target reports 0, a hold switch goes back to 0; a pad already let go, a plain switch and a knob are left alone; a second unplug releases nothing
#include <cmath>
#include <string>

#include "core35.h"

bool g_waechter = false;   // core35.h expects the allocation guard flag; this test does not count allocations

using namespace k35;

namespace {

std::vector<cdj::Ereignis> seite(const Lauf& x) { return x.alle(cdj::Ereignis::SEITENZIEL); }

// A learn table (geraet "lernen") from JSON text into slot 1 (midi_ein_1), or into slot 0 when basis is true.
bool tabelle(Lauf& x, const std::string& eintraege, bool basis = false) {
  const std::string t = std::string("{\"version\":1,\"geraet\":\"lernen\",\"quelle_port\":\"midi_ein_1\",\"eintraege\":[") + eintraege + "]}";
  hand::Fehler f{};
  hand::Mapping* m = basis ? x.mapping.get() : x.lern.get();
  *m = hand::Mapping{};
  const bool ok = hand::lade(t.c_str(), x.kern->stellwerk().tabelle(), m, &f);
  if (!ok) std::fprintf(stderr, "learn mapping: %s\n", f.text);
  PRUEF(ok);
  if (ok) {
    if (basis) x.kern->setze_mapping(m);
    else x.kern->setze_lern_mapping(m);
  }
  return ok;
}

std::string note(int nr, const char* ziel) {
  return "{\"nachricht\":{\"typ\":\"note\",\"kanal\":1,\"nr\":" + std::to_string(nr) + "},\"ziel\":\"" + ziel + "\",\"art\":\"taste\"}";
}

std::string cc(int nr, const char* ziel) {
  return "{\"nachricht\":{\"typ\":\"cc\",\"kanal\":1,\"nr\":" + std::to_string(nr) + "},\"ziel\":\"" + ziel + "\",\"art\":\"absolut\"}";
}

bool beat_passt(const cdj::Ereignis& e) { return std::fabs(e.beat - static_cast<double>(e.sample) / SPB) < 1e-6; }

}  // namespace

int main() {
  Arbeitsbestand ab("test_kern_seitenziel");
  {  // a) + b)
    Lauf x(ab.pfad, nullptr);
    PRUEF(tabelle(x, note(36, "deck/2/hotcue/3") + "," + note(37, "deck/1/loop") + "," + note(38, "deck/1/sprung_plus")));
    x.kern->midi_ein_extern(true);
    x.zyklen(2 * N);
    const int64_t Z = (x.kern->sample() / N + 3) * N;   // start of a later cycle
    x.midi_ein_bei(Z + 17, 0x90, 36, 100);
    x.midi_ein_bei(Z + N + 40, 0x80, 36, 0);
    x.zyklen(Z + 3 * N);
    auto v = seite(x);
    PRUEF(v.size() == 2);
    if (v.size() == 2) {
      PRUEF(!std::strcmp(v[0].pfad, "deck/2/hotcue/3") && v[0].status == 1 && v[0].deck == 1 && v[0].sample == Z + 17 && beat_passt(v[0]));
      PRUEF(!std::strcmp(v[1].pfad, "deck/2/hotcue/3") && v[1].status == 0 && v[1].deck == 1 && v[1].sample == Z + N + 40 && beat_passt(v[1]));
    }
    x.midi_ein_bei(Z + 4 * N + 3, 0x90, 37, 127);
    x.midi_ein_bei(Z + 4 * N + 9, 0x90, 38, 127);
    x.midi_ein_bei(Z + 4 * N + 11, 0x80, 38, 0);   // press and release in one cycle: two events in order
    x.zyklen(Z + 6 * N);
    v = seite(x);
    PRUEF(v.size() == 5);
    if (v.size() == 5) {
      PRUEF(!std::strcmp(v[2].pfad, "deck/1/loop") && v[2].status == 1 && v[2].deck == 1 && v[2].sample == Z + 4 * N + 3);
      PRUEF(!std::strcmp(v[3].pfad, "deck/1/sprung_plus") && v[3].status == 1 && v[3].sample == Z + 4 * N + 9);
      PRUEF(!std::strcmp(v[4].pfad, "deck/1/sprung_plus") && v[4].status == 0 && v[4].sample == Z + 4 * N + 11);
    }
    PRUEF(x.kern->seite_verworfen() == 0);
    std::printf("a/b: %zu SEITENZIEL events, first %s status %d quelle %d sample %lld\n", v.size(), v.empty() ? "-" : v[0].pfad,
                v.empty() ? -1 : v[0].status, v.empty() ? -1 : v[0].deck, v.empty() ? -1LL : (long long)v[0].sample);
  }
  {  // c) play stays in the core
    Lauf x(ab.pfad, nullptr);
    traeger(ab.pfad, "d0c0000000000066");
    x.laden(1, "d0c0000000000066");
    x.zyklen(10 * N);
    PRUEF(x.kern->deck(1).geladen());
    PRUEF(tabelle(x, note(36, "deck/1/play")));
    x.kern->midi_ein_extern(true);
    x.midi_ein_bei(x.kern->sample() + 2 * N + 5, 0x90, 36, 127);
    x.zyklen(x.kern->sample() + 3 * SPB);
    PRUEF(x.kern->deck(1).laeuft());
    PRUEF(seite(x).empty());
    std::printf("c: deck 1 runs %d, SEITENZIEL events %zu\n", x.kern->deck(1).laeuft() ? 1 : 0, seite(x).size());
  }
  {  // d) at most 16 per cycle, the rest counted
    Lauf x(ab.pfad, nullptr);
    std::string t;
    for (int i = 0; i < 20; ++i) t += (i ? "," : "") + note(40 + i, ("deck/1/hotcue/" + std::to_string(1 + i % 8)).c_str());
    PRUEF(tabelle(x, t));
    x.kern->midi_ein_extern(true);
    x.zyklen(2 * N);
    const int64_t Z = (x.kern->sample() / N + 3) * N;
    for (int i = 0; i < 20; ++i) x.midi_ein_bei(Z + 10 + i, 0x90, static_cast<uint8_t>(40 + i), 127);
    x.zyklen(Z + 2 * N);
    auto v = seite(x);
    PRUEF(v.size() == 16);
    PRUEF(x.kern->seite_verworfen() == 4);
    if (v.size() == 16) PRUEF(v[0].sample == Z + 10 && v[15].sample == Z + 25 && !std::strcmp(v[15].pfad, "deck/1/hotcue/8"));
    x.midi_ein_bei(Z + 3 * N + 1, 0x80, 40, 0);
    x.zyklen(Z + 5 * N);
    v = seite(x);
    PRUEF(v.size() == 17);
    if (v.size() == 17) PRUEF(v[16].status == 0 && v[16].sample == Z + 3 * N + 1);
    PRUEF(x.kern->seite_verworfen() == 4);
    std::printf("d: %zu events, seite_verworfen %llu\n", v.size(), (unsigned long long)x.kern->seite_verworfen());
  }
  {  // e) slot 0 on hand_in reports quelle 0
    Lauf x(ab.pfad, nullptr);
    PRUEF(tabelle(x, note(36, "deck/1/hotcue/1"), true));
    x.zyklen(2 * N);
    const int64_t Z = (x.kern->sample() / N + 3) * N;
    x.midi_bei(Z + 33, 0x90, 36, 127);
    x.zyklen(Z + 2 * N);
    const auto v = seite(x);
    PRUEF(v.size() == 1);
    if (v.size() == 1)
      PRUEF(!std::strcmp(v[0].pfad, "deck/1/hotcue/1") && v[0].status == 1 && v[0].deck == 0 && v[0].sample == Z + 33 && beat_passt(v[0]));
    std::printf("e: %zu events, quelle %d\n", v.size(), v.empty() ? -1 : v[0].deck);
  }
  {  // f) task 4: ten CCs on one modul/ knob in one cycle give ONE event with the last value and its sample; two knobs give two events
    Lauf x(ab.pfad, nullptr);
    PRUEF(tabelle(x, cc(21, "modul/A/blend/drums") + "," + cc(22, "modul/A/blend/bass")));
    x.kern->midi_ein_extern(true);
    x.zyklen(2 * N);
    const int64_t Z = (x.kern->sample() / N + 3) * N;
    for (int i = 0; i < 10; ++i) x.midi_ein_bei(Z + 5 + 10 * i, 0xB0, 21, static_cast<uint8_t>(10 * i));
    x.zyklen(Z + 2 * N);
    auto v = seite(x);
    PRUEF(v.size() == 1);
    if (v.size() == 1)
      PRUEF(!std::strcmp(v[0].pfad, "modul/A/blend/drums") && v[0].status == 90 && v[0].deck == 1 && v[0].sample == Z + 95 && beat_passt(v[0]));
    // two knobs interleaved in one cycle: one event each, in the order they first came, each with its own last value
    x.midi_ein_bei(Z + 3 * N + 1, 0xB0, 21, 3);
    x.midi_ein_bei(Z + 3 * N + 2, 0xB0, 22, 4);
    x.midi_ein_bei(Z + 3 * N + 3, 0xB0, 21, 5);
    x.midi_ein_bei(Z + 3 * N + 4, 0xB0, 22, 127);
    x.zyklen(Z + 5 * N);
    v = seite(x);
    PRUEF(v.size() == 3);
    if (v.size() == 3) {
      PRUEF(!std::strcmp(v[1].pfad, "modul/A/blend/drums") && v[1].status == 5 && v[1].sample == Z + 3 * N + 3);
      PRUEF(!std::strcmp(v[2].pfad, "modul/A/blend/bass") && v[2].status == 127 && v[2].sample == Z + 3 * N + 4);
    }
    // the next cycle reports the same knob again
    x.midi_ein_bei(Z + 6 * N + 8, 0xB0, 21, 64);
    x.zyklen(Z + 8 * N);
    v = seite(x);
    PRUEF(v.size() == 4);
    if (v.size() == 4) PRUEF(v[3].status == 64 && v[3].sample == Z + 6 * N + 8);
    PRUEF(x.kern->seite_verworfen() == 0);
    std::printf("f: %zu events, first value %d\n", v.size(), v.empty() ? -1 : v[0].status);
  }
  {  // g) a note on a modul/ taste entry gives 1 then 0, never coalesced (press and release in one cycle are two events)
    Lauf x(ab.pfad, nullptr);
    PRUEF(tabelle(x, note(36, "modul/B/blend/bass")));
    x.kern->midi_ein_extern(true);
    x.zyklen(2 * N);
    const int64_t Z = (x.kern->sample() / N + 3) * N;
    x.midi_ein_bei(Z + 12, 0x90, 36, 100);
    x.midi_ein_bei(Z + 30, 0x80, 36, 0);
    x.zyklen(Z + 2 * N);
    const auto v = seite(x);
    PRUEF(v.size() == 2);
    if (v.size() == 2) {
      PRUEF(!std::strcmp(v[0].pfad, "modul/B/blend/bass") && v[0].status == 1 && v[0].sample == Z + 12);
      PRUEF(!std::strcmp(v[1].pfad, "modul/B/blend/bass") && v[1].status == 0 && v[1].sample == Z + 30);
    }
    std::printf("g: %zu events\n", v.size());
  }
  {  // h) 16 different knobs plus one more in a cycle: 16 events, seite_verworfen() == 1; a known knob still coalesces when full
    Lauf x(ab.pfad, nullptr);
    std::string t;
    for (int i = 0; i < 17; ++i) t += (i ? "," : "") + cc(30 + i, ("modul/A/k" + std::to_string(i)).c_str());
    PRUEF(tabelle(x, t));
    x.kern->midi_ein_extern(true);
    x.zyklen(2 * N);
    const int64_t Z = (x.kern->sample() / N + 3) * N;
    for (int i = 0; i < 17; ++i) x.midi_ein_bei(Z + 10 + i, 0xB0, static_cast<uint8_t>(30 + i), static_cast<uint8_t>(i));
    x.midi_ein_bei(Z + 40, 0xB0, 30, 99);   // the first knob again: coalesced into its slot, not dropped
    x.zyklen(Z + 2 * N);
    const auto v = seite(x);
    PRUEF(v.size() == 16);
    PRUEF(x.kern->seite_verworfen() == 1);
    if (v.size() == 16) PRUEF(!std::strcmp(v[0].pfad, "modul/A/k0") && v[0].status == 99 && !std::strcmp(v[15].pfad, "modul/A/k15"));
    std::printf("h: %zu events, seite_verworfen %llu\n", v.size(), (unsigned long long)x.kern->seite_verworfen());
  }
  {  // i) live capture K3: aufnahme/<aktion> taste entries report /e/seitenziel with the entry's target text, press 1 and release 0, in the order they came
    Lauf x(ab.pfad, nullptr);
    const char* aktionen[] = {"rec", "rec_alle", "undo", "quant_weiter", "start_weiter", "klick"};
    std::string t;
    for (int i = 0; i < 6; ++i) t += (i ? "," : "") + note(36 + i, (std::string("aufnahme/") + aktionen[i]).c_str());
    PRUEF(tabelle(x, t));
    x.kern->midi_ein_extern(true);
    x.zyklen(2 * N);
    const int64_t Z = (x.kern->sample() / N + 3) * N;
    for (int i = 0; i < 6; ++i) {
      x.midi_ein_bei(Z + 10 + 4 * i, 0x90, static_cast<uint8_t>(36 + i), 100);
      x.midi_ein_bei(Z + 12 + 4 * i, 0x80, static_cast<uint8_t>(36 + i), 0);
    }
    x.zyklen(Z + 2 * N);
    const auto v = seite(x);
    PRUEF(v.size() == 12);
    for (int i = 0; i < 6 && v.size() == 12; ++i) {
      const std::string ziel = std::string("aufnahme/") + aktionen[i];
      PRUEF(ziel == v[2 * i].pfad && v[2 * i].status == 1 && v[2 * i].sample == Z + 10 + 4 * i);
      PRUEF(ziel == v[2 * i + 1].pfad && v[2 * i + 1].status == 0 && v[2 * i + 1].sample == Z + 12 + 4 * i);
    }
    PRUEF(x.kern->seite_verworfen() == 0);
    std::printf("i: %zu events\n", v.size());
  }
  {  // j) unplugged while held
    Lauf x(ab.pfad, nullptr);
    auto halt = [](int nr, const char* ziel) {
      return "{\"nachricht\":{\"typ\":\"note\",\"kanal\":1,\"nr\":" + std::to_string(nr) + "},\"ziel\":\"" + ziel + "\",\"art\":\"taste\",\"hold\":true}";
    };
    const std::string cc_taste = "{\"nachricht\":{\"typ\":\"cc\",\"kanal\":1,\"nr\":80},\"ziel\":\"modul/throw/deck/1/send/2\",\"art\":\"taste\"}";
    PRUEF(tabelle(x, note(36, "modul/throw/deck/1/send/1") + "," + note(37, "modul/desk/echo/A") + "," + halt(38, "deck/1/kill/tief") + "," +
                         note(39, "deck/1/pfl") + "," + cc(21, "modul/A/blend/drums") + "," + cc_taste));
    x.kern->midi_ein_extern(true);
    x.kern->ein_verbunden(1u << 8);
    x.zyklen(2 * N);
    const auto& tab = x.kern->stellwerk().tabelle();
    const int16_t tief = tab.suche("deck/1/kill/tief"), pfl = tab.suche("deck/1/pfl");
    const int64_t Z = (x.kern->sample() / N + 3) * N;
    x.midi_ein_bei(Z + 1, 0x90, 36, 100);
    x.midi_ein_bei(Z + 2, 0x90, 37, 100);
    x.midi_ein_bei(Z + 3, 0x80, 37, 0);     // let go before the unplug
    x.midi_ein_bei(Z + 4, 0x90, 38, 100);
    x.midi_ein_bei(Z + 5, 0x90, 39, 100);
    x.midi_ein_bei(Z + 6, 0xB0, 21, 90);    // a knob: stays where it is
    x.midi_ein_bei(Z + 7, 0xB0, 80, 127);
    x.zyklen(Z + 4 * N);
    PRUEF(x.kern->stellwerk().wert(tief) == 1.0f && x.kern->stellwerk().wert(pfl) == 1.0f);
    const size_t vor = seite(x).size();
    x.kern->ein_verbunden(0);
    x.zyklen(x.kern->sample() + 8 * N);
    auto v = seite(x);
    PRUEF(v.size() == vor + 2);
    int los = 0;
    for (size_t i = vor; i < v.size(); ++i)
      if (v[i].status == 0 && v[i].deck == 1 && (!std::strcmp(v[i].pfad, "modul/throw/deck/1/send/1") || !std::strcmp(v[i].pfad, "modul/throw/deck/1/send/2"))) ++los;
    PRUEF(los == 2);
    PRUEF(x.kern->stellwerk().wert(tief) == 0.0f);
    PRUEF(x.kern->stellwerk().wert(pfl) == 1.0f);   // a switch that toggles on press keeps what the press did
    x.kern->ein_verbunden(1u << 8);
    x.zyklen(x.kern->sample() + 3 * N);
    x.kern->ein_verbunden(0);
    x.zyklen(x.kern->sample() + 3 * N);
    PRUEF(seite(x).size() == v.size());
    std::printf("j: %d page keys released on the unplug, hold switch %.0f\n", los, x.kern->stellwerk().wert(tief));
  }
  PRUEF_ENDE();
}
