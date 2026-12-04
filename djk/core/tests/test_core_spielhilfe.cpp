// Live performance controls of the keys at the kern: the sustain pedal (CC64) of midi_ein reaches every instrument kind of the live-key stream through Kern::midi_ein_stempeln.
//   1) host stream (midi:1:1): pedal down, key on and release: no note off until the pedal goes up, then exactly one off, at the stamp of the pedal event
//   2) a key struck again while its off is held back: the second on goes out (retrigger), only the last release is held back, the pedal up closes it once
//   3) a key still down when the pedal goes up is not released; its own release (pedal up) goes through at once
//   4) the threshold: value 63 is up, 64 is down; a repeated down or up changes nothing; pedal up with nothing held sends nothing; the pedal alone sends nothing to the stream
//   5) graph stream (bk): a released key keeps sounding while the pedal is down, silent after the pedal up
//   6) a lost midi_ein port forgets the pedal and the held-back offs; a CC64 that the learn table of its place maps is a knob, not a pedal
//   7) no allocation in the cycles with pedal events
#include <fstream>
#include <new>

#include "cypherdj/generator.h"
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

namespace {

struct Msg { int64_t t; uint8_t b0, b1, b2; };

void host_strom(Lauf& x, int nr) {
  auto s = x.neu(cdj::Befehl::ERZ_STROM, "erzeuger");
  s.nr = nr;
  std::snprintf(s.pfad, sizeof s.pfad, "erz/%d", nr);
  s.form = 1;     // MIDI port 1
  s.politik = 1;  // MIDI channel 1
  s.zeiger = nullptr;
  x.sende(s);
}

void ziel(Lauf& x, int strom) {
  auto b = x.neu(cdj::Befehl::TASTEN_ZIEL, "andreas");
  b.nr = strom;
  x.sende(b);
}

std::vector<Msg> lauf_bis(Lauf& x, int64_t bis) {
  std::vector<Msg> out;
  while (x.kern->sample() < bis) {
    const int64_t z0 = x.kern->sample();
    x.zyklen(z0 + N);
    const cdj::MidiAus& m = x.kern->midi_aus(1);
    for (int i = 0; i < m.n; ++i) out.push_back({z0 + m.ev[i].t, m.ev[i].b[0], m.ev[i].b[1], m.ev[i].b[2]});
  }
  return out;
}

int zaehle(const std::vector<Msg>& v, uint8_t st, uint8_t note) {
  int n = 0;
  for (const auto& m : v) n += (m.b0 & 0xf0) == st && m.b1 == note;
  return n;
}

// the first message of this kind (status nibble, note), or -1
int64_t zeit_von(const std::vector<Msg>& v, uint8_t st, uint8_t note, int nr = 0) {
  for (const auto& m : v)
    if ((m.b0 & 0xf0) == st && m.b1 == note && nr-- == 0) return m.t;
  return -1;
}

const char* G = R"({"format":"baukasten/2","name":"t","stimmen":2,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"v","art":"mul"},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"s.aus","nach":"v.a"},{"von":"n.gate","nach":"v.b"},{"von":"v.aus","nach":"o.x"}]})";

float pegel_max(Lauf& x, const char* pfad) {
  float p = -999.0f;
  for (const auto& e : x.alle(cdj::Ereignis::PEGEL, pfad)) p = std::max(p, e.pegel[0]);
  return p;
}

}  // namespace

int main() {
  Arbeitsbestand ab("test_kern_spielhilfe");
  {  // 1) hold and release
    Lauf x(ab.pfad, nullptr);
    x.kern->midi_ein_extern(true);
    host_strom(x, 2);
    ziel(x, 2);
    x.zyklen(2 * N);
    x.midi_ein_bei(4 * N + 10, 0xB0, 64, 127);   // pedal down
    x.midi_ein_bei(5 * N + 20, 0x90, 60, 100);
    x.midi_ein_bei(6 * N + 30, 0x80, 60, 0);     // released with the pedal down: held back
    x.midi_ein_bei(7 * N + 40, 0x90, 64, 90);
    x.midi_ein_bei(8 * N + 50, 0x90, 64, 0);     // an on with velocity 0 is an off: held back too
    auto v = lauf_bis(x, 14 * N);
    PRUEF(zaehle(v, 0x90, 60) == 1 && zaehle(v, 0x90, 64) == 1);
    PRUEF(zaehle(v, 0x80, 60) == 0 && zaehle(v, 0x80, 64) == 0);   // nothing off while the pedal is down
    for (const auto& m : v) PRUEF((m.b0 & 0xf0) != 0xb0);             // CC64 itself never goes to the stream (the plugin would hold twice)
    const int64_t P = 15 * N + 60;
    x.midi_ein_bei(P, 0xB0, 64, 0);   // pedal up
    v = lauf_bis(x, 20 * N);
    std::printf("sustain release: off 60 at %lld, off 64 at %lld (pedal up at %lld)\n", (long long)zeit_von(v, 0x80, 60), (long long)zeit_von(v, 0x80, 64), (long long)P);
    PRUEF(zaehle(v, 0x80, 60) == 1 && zaehle(v, 0x80, 64) == 1);
    PRUEF(zeit_von(v, 0x80, 60) >= P - N && zeit_von(v, 0x80, 60) <= P + N);
    PRUEF(zeit_von(v, 0x80, 64) >= P - N && zeit_von(v, 0x80, 64) <= P + N);
  }
  {  // 2) retrigger while held back
    Lauf x(ab.pfad, nullptr);
    x.kern->midi_ein_extern(true);
    host_strom(x, 2);
    ziel(x, 2);
    x.midi_ein_bei(3 * N + 10, 0xB0, 64, 100);
    x.midi_ein_bei(4 * N + 10, 0x90, 60, 100);
    x.midi_ein_bei(5 * N + 10, 0x80, 60, 0);   // held back
    x.midi_ein_bei(6 * N + 10, 0x90, 60, 80);  // struck again: the key is down, the held-back off is void
    auto v = lauf_bis(x, 10 * N);
    PRUEF(zaehle(v, 0x90, 60) == 2);
    PRUEF(zaehle(v, 0x80, 60) == 1);   // the retrigger's off before the second on (as the live keys always do), nothing else
    x.midi_ein_bei(11 * N + 10, 0xB0, 64, 0);   // pedal up while the key is down: it is not released
    v = lauf_bis(x, 14 * N);
    PRUEF(zaehle(v, 0x80, 60) == 0);
    x.midi_ein_bei(15 * N + 10, 0x80, 60, 0);   // pedal is up: the release goes through
    v = lauf_bis(x, 18 * N);
    PRUEF(zaehle(v, 0x80, 60) == 1);
    // pedal down again, strike, release (held back), strike again, release (held back again): one off at the pedal up
    x.midi_ein_bei(19 * N + 10, 0xB0, 64, 127);
    x.midi_ein_bei(20 * N + 10, 0x90, 62, 100);
    x.midi_ein_bei(21 * N + 10, 0x80, 62, 0);
    x.midi_ein_bei(22 * N + 10, 0x90, 62, 100);
    x.midi_ein_bei(23 * N + 10, 0x80, 62, 0);
    v = lauf_bis(x, 26 * N);
    PRUEF(zaehle(v, 0x90, 62) == 2 && zaehle(v, 0x80, 62) == 1);   // only the retrigger's off
    x.midi_ein_bei(27 * N + 10, 0xB0, 64, 0);
    v = lauf_bis(x, 30 * N);
    PRUEF(zaehle(v, 0x80, 62) == 1);
  }
  {  // 3) the pedal up does not release a key that is still down
    Lauf x(ab.pfad, nullptr);
    x.kern->midi_ein_extern(true);
    host_strom(x, 2);
    ziel(x, 2);
    x.midi_ein_bei(3 * N + 10, 0x90, 60, 100);   // held by the hand
    x.midi_ein_bei(4 * N + 10, 0xB0, 64, 127);
    x.midi_ein_bei(5 * N + 10, 0x90, 64, 100);
    x.midi_ein_bei(6 * N + 10, 0x80, 64, 0);     // held back
    x.midi_ein_bei(8 * N + 10, 0xB0, 64, 0);
    auto v = lauf_bis(x, 12 * N);
    PRUEF(zaehle(v, 0x80, 64) == 1 && zaehle(v, 0x80, 60) == 0);
    x.midi_ein_bei(13 * N + 10, 0x80, 60, 0);
    v = lauf_bis(x, 16 * N);
    PRUEF(zaehle(v, 0x80, 60) == 1);
  }
  {  // 4) threshold and nothing-to-do cases
    Lauf x(ab.pfad, nullptr);
    x.kern->midi_ein_extern(true);
    host_strom(x, 2);
    ziel(x, 2);
    x.midi_ein_bei(3 * N + 10, 0xB0, 64, 63);    // 63: up
    x.midi_ein_bei(4 * N + 10, 0x90, 60, 100);
    x.midi_ein_bei(5 * N + 10, 0x80, 60, 0);     // not held back
    x.midi_ein_bei(6 * N + 10, 0xB0, 64, 0);     // up while up: nothing
    auto v = lauf_bis(x, 9 * N);
    PRUEF(zaehle(v, 0x80, 60) == 1 && v.size() == 2);
    x.midi_ein_bei(10 * N + 10, 0xB0, 64, 64);   // 64: down
    x.midi_ein_bei(10 * N + 20, 0xB0, 64, 127);  // down while down: nothing
    x.midi_ein_bei(11 * N + 10, 0x90, 60, 100);
    x.midi_ein_bei(12 * N + 10, 0x80, 60, 0);    // held back
    x.midi_ein_bei(13 * N + 10, 0xB0, 64, 0);
    x.midi_ein_bei(13 * N + 20, 0xB0, 64, 0);
    v = lauf_bis(x, 17 * N);
    PRUEF(zaehle(v, 0x90, 60) == 1 && zaehle(v, 0x80, 60) == 1);
    x.midi_ein_bei(18 * N + 10, 0xB0, 64, 127);   // pedal alone, nothing held: nothing goes out
    x.midi_ein_bei(19 * N + 10, 0xB0, 64, 0);
    v = lauf_bis(x, 22 * N);
    PRUEF(v.empty());
    // a key channel other than 1 and a pedal on another channel: one state for all channels
    x.midi_ein_bei(23 * N + 10, 0xB3, 64, 127);
    x.midi_ein_bei(24 * N + 10, 0x92, 65, 100);
    x.midi_ein_bei(25 * N + 10, 0x82, 65, 0);
    v = lauf_bis(x, 28 * N);
    PRUEF(zaehle(v, 0x90, 65) == 1 && zaehle(v, 0x80, 65) == 0);
    x.midi_ein_bei(29 * N + 10, 0xB3, 64, 0);
    v = lauf_bis(x, 32 * N);
    PRUEF(zaehle(v, 0x80, 65) == 1);
  }
  {  // 5) graph stream
    char fehler[256] = {};
    CypherBk* g = cypher_bk_neu(G, 48000.0, fehler, sizeof fehler);
    PRUEF(g != nullptr);
    Lauf x(ab.pfad, nullptr);
    x.kern->midi_ein_extern(true);
    auto s = x.neu(cdj::Befehl::ERZ_STROM, "erzeuger");
    s.nr = 2;
    std::snprintf(s.pfad, sizeof s.pfad, "erz/2");
    s.form = -1;
    s.politik = 1;
    s.zeiger = g;
    x.sende(s);
    x.teil("erz/2/fader", 0.0f, 0.0, 0.0);
    ziel(x, 2);
    x.zyklen(2 * N);
    const int64_t S = (x.kern->sample() / N + 4) * N + 5;
    x.midi_ein_bei(S, 0xB0, 64, 127);
    x.midi_ein_bei(S + N, 0x90, 57, 100);
    x.midi_ein_bei(S + 3 * N, 0x80, 57, 0);   // released, the pedal holds it
    x.zyklen(S + 6 * N);
    x.ev.clear();
    x.zyklen(S + 40 * N);
    PRUEF(!x.alle(cdj::Ereignis::PEGEL, "strom/2").empty());
    const float mit_pedal = pegel_max(x, "strom/2");
    x.midi_ein_bei(x.kern->sample() / N * N + 2 * N + 5, 0xB0, 64, 0);
    x.zyklen(x.kern->sample() + 30 * N);
    x.ev.clear();
    x.zyklen(x.kern->sample() + 40 * N);
    PRUEF(!x.alle(cdj::Ereignis::PEGEL, "strom/2").empty());   // the meter did report, so the silence below is a measurement
    const float nach = pegel_max(x, "strom/2");
    std::printf("kern bk sustain: level held by the pedal %.1f dB, after the pedal up %.1f dB\n", mit_pedal, nach);
    PRUEF(mit_pedal > -40.0f && nach < -80.0f);
    host_strom(x, 2);   // releases the graph
    x.zyklen(x.kern->sample() + 8 * N);
    for (const auto& e : x.alle(cdj::Ereignis::ERZ_BK_ALT)) if (e.zeiger == g) { cypher_bk_frei(g); g = nullptr; }
    if (g) cypher_bk_frei(g);
  }
  {  // 6a) a lost midi_ein port forgets the pedal and the held-back off
    Lauf x(ab.pfad, nullptr);
    x.kern->midi_ein_extern(true);
    x.kern->ein_verbunden(1u << 8);
    host_strom(x, 2);
    ziel(x, 2);
    x.midi_ein_bei(3 * N + 10, 0xB0, 64, 127);
    x.midi_ein_bei(4 * N + 10, 0x90, 60, 100);
    x.midi_ein_bei(5 * N + 10, 0x80, 60, 0);
    auto v = lauf_bis(x, 8 * N);
    PRUEF(zaehle(v, 0x90, 60) == 1 && zaehle(v, 0x80, 60) == 0);
    x.kern->ein_verbunden(0);   // the port went away: the held key closes, the pedal is forgotten
    v = lauf_bis(x, 11 * N);
    PRUEF(zaehle(v, 0x80, 60) == 1);
    x.kern->ein_verbunden(1u << 8);
    x.midi_ein_bei(13 * N + 10, 0x90, 62, 100);
    x.midi_ein_bei(14 * N + 10, 0x80, 62, 0);   // a new key: the pedal is up now, the release goes through
    v = lauf_bis(x, 18 * N);
    PRUEF(zaehle(v, 0x90, 62) == 1 && zaehle(v, 0x80, 62) == 1);
  }
  {  // 6b) a CC64 the learn table maps is a knob, not a pedal
    Lauf x(ab.pfad, nullptr);
    const std::string tabelle = ab.pfad + "/lernen_cc64.json";
    {
      std::ofstream(tabelle) << R"J({"version":1,"geraet":"softcontroller","quelle_port":"Midi-Bridge:cypherdj-softcontroller:hand (capture)","ziel_port":"Midi-Bridge:cypherdj-softcontroller:led (playback)",
 "eintraege":[{"nachricht":{"typ":"cc","kanal":1,"nr":64},"ziel":"deck/1/filter","art":"absolut"},{"nachricht":{"typ":"cc","kanal":1,"nr":1},"ziel":"deck/1/eq/tief","art":"absolut"}]})J";
    }
    PRUEF(x.lern_laden(tabelle.c_str()));
    x.kern->midi_ein_extern(true);
    host_strom(x, 2);
    ziel(x, 2);
    x.midi_ein_bei(3 * N + 10, 0xB0, 64, 127);   // mapped (channel 1): not a pedal
    x.midi_ein_bei(4 * N + 10, 0x90, 60, 100);
    x.midi_ein_bei(5 * N + 10, 0x80, 60, 0);     // goes through
    x.midi_ein_bei(6 * N + 10, 0xB1, 64, 127);   // channel 2 has no entry: a pedal
    x.midi_ein_bei(7 * N + 10, 0x90, 62, 100);
    x.midi_ein_bei(8 * N + 10, 0x80, 62, 0);     // held back
    auto v = lauf_bis(x, 12 * N);
    PRUEF(zaehle(v, 0x80, 60) == 1);
    PRUEF(zaehle(v, 0x90, 62) == 1 && zaehle(v, 0x80, 62) == 0);
  }
  {  // 7) no allocation
    Lauf x(ab.pfad, nullptr);
    x.kern->midi_ein_extern(true);
    host_strom(x, 2);
    ziel(x, 2);
    x.zyklen(2 * N);
    x.bewachen = true;
    g_allokationen = 0;
    x.midi_ein_bei(4 * N + 3, 0xB0, 64, 127);
    x.midi_ein_bei(4 * N + 9, 0x90, 60, 100);
    x.midi_ein_bei(5 * N + 9, 0x80, 60, 0);
    x.midi_ein_bei(6 * N + 9, 0xB0, 64, 0);
    const auto v = lauf_bis(x, 9 * N);
    PRUEF(g_allokationen == 0);
    PRUEF(zaehle(v, 0x80, 60) == 1);
  }
  PRUEF_ENDE();
}
