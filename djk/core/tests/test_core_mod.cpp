// The mod wheel (CC1) of midi_ein at the kern, for the live-key stream (/k/live/tasten): coalesced to one value per cycle and handed to the sink of the target stream.
//   1) host stream (midi:1:1): the wheel goes out as a raw CC1 on the stream's port and channel; several events of one cycle give one message with the last value; the same value again
//      sends nothing; rest (0) goes out when the wheel returns; a wheel that never moved sends nothing at all
//   2) a wheel that is off rest when the target changes (or the stream changes its MIDI place) gives rest back on the old place
//   3) graph stream (bk): the `mod` output of the note block follows the wheel (level = gate x mod: half wheel is 64/127 of the full wheel, -5.95 dB), rest silences it exactly; a graph
//      that does not read the output is untouched by the wheel (bit-identical level)
//   4) a CC1 the learn table of its place maps is a knob, not the wheel
//   5) no allocation in the cycles with wheel events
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

void host_strom(Lauf& x, int nr, int port = 1, int kanal = 1) {
  auto s = x.neu(cdj::Befehl::ERZ_STROM, "erzeuger");
  s.nr = nr;
  std::snprintf(s.pfad, sizeof s.pfad, "erz/%d", nr);
  s.form = port;
  s.politik = kanal;
  s.zeiger = nullptr;
  x.sende(s);
}

void ziel(Lauf& x, int strom) {
  auto b = x.neu(cdj::Befehl::TASTEN_ZIEL, "andreas");
  b.nr = strom;
  x.sende(b);
}

// runs to `bis` and collects the messages of MIDI port `port` (1-based)
std::vector<Msg> lauf_bis(Lauf& x, int64_t bis, int port = 1) {
  std::vector<Msg> out;
  while (x.kern->sample() < bis) {
    const int64_t z0 = x.kern->sample();
    x.zyklen(z0 + N);
    const cdj::MidiAus& m = x.kern->midi_aus(port);
    for (int i = 0; i < m.n; ++i) out.push_back({z0 + m.ev[i].t, m.ev[i].b[0], m.ev[i].b[1], m.ev[i].b[2]});
  }
  return out;
}

std::vector<Msg> nur(const std::vector<Msg>& v, uint8_t st) {
  std::vector<Msg> o;
  for (const auto& m : v)
    if ((m.b0 & 0xf0) == st) o.push_back(m);
  return o;
}

// CC1 on a channel (0-based)
void rad(Lauf& x, int64_t t, int w, int kanal = 0) { x.midi_ein_bei(t, static_cast<uint8_t>(0xB0 | kanal), 1, static_cast<uint8_t>(w)); }

// level = gate x mod: the note block's mod output times the gate
const char* G = R"({"format":"baukasten/2","name":"t","stimmen":2,"knoten":[{"id":"n","art":"note"},{"id":"v","art":"mul"},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.mod","nach":"v.a"},{"von":"n.gate","nach":"v.b"},{"von":"v.aus","nach":"o.x"}]})";

float pegel_max(Lauf& x, const char* pfad) {
  float p = -999.0f;
  for (const auto& e : x.alle(cdj::Ereignis::PEGEL, pfad)) p = std::max(p, e.pegel[0]);
  return p;
}

}  // namespace

int main() {
  Arbeitsbestand ab("test_kern_mod");
  {  // 1) host stream
    Lauf x(ab.pfad, nullptr);
    x.kern->midi_ein_extern(true);
    host_strom(x, 2);
    ziel(x, 2);
    x.zyklen(2 * N);
    auto v = lauf_bis(x, 6 * N);
    PRUEF(v.empty());
    x.midi_ein_bei(7 * N + 10, 0x90, 60, 100);   // a key alone: no wheel message
    v = lauf_bis(x, 10 * N);
    PRUEF(nur(v, 0xB0).empty() && nur(v, 0x90).size() == 1);
    rad(x, 11 * N + 5, 127);
    v = lauf_bis(x, 14 * N);
    PRUEF(nur(v, 0xB0).size() == 1 && nur(v, 0xB0)[0].b0 == 0xB0 && nur(v, 0xB0)[0].b1 == 1 && nur(v, 0xB0)[0].b2 == 127);
    rad(x, 15 * N + 3, 30);   // three events in one cycle: one message with the last value
    rad(x, 15 * N + 90, 90);
    rad(x, 15 * N + 200, 64);
    v = lauf_bis(x, 18 * N);
    PRUEF(nur(v, 0xB0).size() == 1 && nur(v, 0xB0)[0].b1 == 1 && nur(v, 0xB0)[0].b2 == 64);
    rad(x, 19 * N + 5, 64);   // the same value again: nothing
    v = lauf_bis(x, 22 * N);
    PRUEF(nur(v, 0xB0).empty());
    rad(x, 23 * N + 5, 0);    // the wheel is back at rest
    v = lauf_bis(x, 26 * N);
    PRUEF(nur(v, 0xB0).size() == 1 && nur(v, 0xB0)[0].b2 == 0);
    rad(x, 27 * N + 5, 0);    // rest while at rest: nothing
    v = lauf_bis(x, 30 * N);
    PRUEF(nur(v, 0xB0).empty());
    rad(x, 31 * N + 5, 100, 5);   // any midi_ein channel moves the wheel; the message goes out on the channel of the stream
    v = lauf_bis(x, 34 * N);
    PRUEF(nur(v, 0xB0).size() == 1 && nur(v, 0xB0)[0].b0 == 0xB0 && nur(v, 0xB0)[0].b2 == 100);
    // CC64 and other CCs are not the wheel (the pedal is bookkeeping, the rest is not forwarded)
    x.midi_ein_bei(35 * N + 5, 0xB0, 7, 99);
    v = lauf_bis(x, 38 * N);
    PRUEF(nur(v, 0xB0).empty());
  }
  {  // 2) rest goes back where the wheel was
    Lauf x(ab.pfad, nullptr);
    x.kern->midi_ein_extern(true);
    host_strom(x, 2, 1, 3);   // port 1, channel 3
    host_strom(x, 3, 2, 1);   // port 2, channel 1
    ziel(x, 2);
    x.zyklen(2 * N);
    rad(x, 4 * N + 5, 110);
    auto v = lauf_bis(x, 8 * N);
    PRUEF(nur(v, 0xB0).size() == 1 && nur(v, 0xB0)[0].b0 == 0xB2);
    ziel(x, 3);   // the target moves on: stream 2 gets rest on its place
    v = lauf_bis(x, 12 * N);
    const auto c = nur(v, 0xB0);
    PRUEF(c.size() == 1 && c[0].b0 == 0xB2 && c[0].b1 == 1 && c[0].b2 == 0);
    rad(x, 13 * N + 5, 20);   // the new target
    v = lauf_bis(x, 16 * N, 2);
    PRUEF(nur(v, 0xB0).size() == 1 && nur(v, 0xB0)[0].b0 == 0xB0 && nur(v, 0xB0)[0].b2 == 20);
    host_strom(x, 3, 2, 4);     // the stream changes its channel: rest goes to the old one
    v = lauf_bis(x, 20 * N, 2);
    PRUEF(nur(v, 0xB0).size() == 1 && nur(v, 0xB0)[0].b0 == 0xB0 && nur(v, 0xB0)[0].b2 == 0);
    ziel(x, 0);                 // no target: a wheel is not sent anywhere
    rad(x, 21 * N + 5, 50);
    v = lauf_bis(x, 24 * N, 2);
    PRUEF(nur(v, 0xB0).empty());
  }
  {  // 3) graph stream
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
    x.midi_ein_bei(S, 0x90, 57, 127);   // held
    x.zyklen(S + 40 * N);
    // measures the level of the stream after the wheel has settled (settle 20 cycles, clear, measure 30)
    auto messe = [&]() {
      x.zyklen(x.kern->sample() + 20 * N);
      x.ev.clear();
      x.zyklen(x.kern->sample() + 30 * N);
      return pegel_max(x, "strom/2");
    };
    const float ruhe = messe();   // wheel at rest: the mod output is 0, nothing sounds
    rad(x, x.kern->sample() / N * N + 2 * N + 5, 127);
    const float voll = messe();
    rad(x, x.kern->sample() / N * N + 2 * N + 5, 64);
    const float halb = messe();
    rad(x, x.kern->sample() / N * N + 2 * N + 5, 0);
    const float zurueck = messe();
    std::printf("kern bk mod: rest %.2f dB, full %.4f dB, 64/127 %.4f dB (%+.4f), back at rest %.2f dB\n", ruhe, voll, halb, halb - voll, zurueck);
    PRUEF(ruhe < -100.0f);
    PRUEF(voll > -40.0f);
    PRUEF(std::fabs((halb - voll) - 20.0f * std::log10(64.0f / 127.0f)) < 0.05f);
    PRUEF(zurueck == ruhe);   // rest silences the output exactly again
    host_strom(x, 2);   // releases the graph
    x.zyklen(x.kern->sample() + 8 * N);
    for (const auto& e : x.alle(cdj::Ereignis::ERZ_BK_ALT)) if (e.zeiger == g) { cypher_bk_frei(g); g = nullptr; }
    if (g) cypher_bk_frei(g);
  }
  {  // 4) a CC1 the learn table maps is a knob, not the wheel
    Lauf x(ab.pfad, nullptr);
    const std::string tabelle = ab.pfad + "/lernen_cc1.json";
    {
      std::ofstream(tabelle) << R"J({"version":1,"geraet":"softcontroller","quelle_port":"Midi-Bridge:cypherdj-softcontroller:hand (capture)","ziel_port":"Midi-Bridge:cypherdj-softcontroller:led (playback)",
 "eintraege":[{"nachricht":{"typ":"cc","kanal":1,"nr":1},"ziel":"deck/1/eq/tief","art":"absolut"}]})J";
    }
    PRUEF(x.lern_laden(tabelle.c_str()));
    x.kern->midi_ein_extern(true);
    host_strom(x, 2);
    ziel(x, 2);
    x.zyklen(2 * N);
    rad(x, 4 * N + 5, 100, 0);   // channel 1 is mapped: a knob, not the wheel
    auto v = lauf_bis(x, 8 * N);
    PRUEF(nur(v, 0xB0).empty());
    rad(x, 9 * N + 5, 100, 1);   // channel 2 has no entry: the wheel
    v = lauf_bis(x, 12 * N);
    PRUEF(nur(v, 0xB0).size() == 1);
  }
  {  // 5) no allocation
    Lauf x(ab.pfad, nullptr);
    x.kern->midi_ein_extern(true);
    host_strom(x, 2);
    ziel(x, 2);
    x.zyklen(2 * N);
    x.bewachen = true;
    g_allokationen = 0;
    rad(x, 4 * N + 3, 110);
    rad(x, 4 * N + 9, 30);
    const auto v = lauf_bis(x, 9 * N);
    PRUEF(g_allokationen == 0);
    PRUEF(nur(v, 0xB0).size() == 1);
  }
  PRUEF_ENDE();
}
