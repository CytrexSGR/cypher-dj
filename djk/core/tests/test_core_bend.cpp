// The pitch wheel (0xE0) of midi_ein at the kern, for the live-key stream (/k/live/tasten): coalesced to one value per cycle and handed to the sink of the target stream.
//   1) host stream (midi:1:1): the wheel goes out as a raw 0xE0 (14 bit) on the stream's port and channel; several events of one cycle give one message with the last value;
//      the same value again sends nothing; the centre goes out when the wheel returns; a wheel that never moved sends nothing at all
//   2) a wheel that is off-centre when the target changes (or the stream changes its MIDI place) gives the centre back on the old place
//   3) graph stream (bk): the wheel at the top bends the note up by the default range (2 semitones: +1.0 dB on a level that is proportional to the pitch), the centre brings the level
//      back exactly; the level without any wheel event is untouched
//   4) no allocation in the cycles with wheel events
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

// 0xE0 lsb msb of a 14-bit value
void rad(Lauf& x, int64_t t, int w, int kanal = 0) { x.midi_ein_bei(t, static_cast<uint8_t>(0xE0 | kanal), static_cast<uint8_t>(w & 0x7f), static_cast<uint8_t>(w >> 7)); }

// the level is proportional to the pitch: hz of the note x 0.001 x gate
const char* G = R"({"format":"baukasten/2","name":"t","stimmen":2,"knoten":[{"id":"n","art":"note"},{"id":"m","art":"mul","b":0.001},{"id":"v","art":"mul"},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"m.a"},{"von":"m.aus","nach":"v.a"},{"von":"n.gate","nach":"v.b"},{"von":"v.aus","nach":"o.x"}]})";

// peak level (dB) the meter of the stream reported in the cycles since the last ev.clear()
float pegel_max(Lauf& x, const char* pfad) {
  float p = -999.0f;
  for (const auto& e : x.alle(cdj::Ereignis::PEGEL, pfad)) p = std::max(p, e.pegel[0]);
  return p;
}

}  // namespace

int main() {
  Arbeitsbestand ab("test_kern_bend");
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
    PRUEF(nur(v, 0xE0).empty() && nur(v, 0x90).size() == 1);
    rad(x, 11 * N + 5, 16383);
    v = lauf_bis(x, 14 * N);
    PRUEF(nur(v, 0xE0).size() == 1 && nur(v, 0xE0)[0].b0 == 0xE0 && nur(v, 0xE0)[0].b1 == 0x7f && nur(v, 0xE0)[0].b2 == 0x7f);
    // three events in one cycle: one message with the last value (4096 = lsb 0, msb 32)
    rad(x, 15 * N + 3, 9000);
    rad(x, 15 * N + 90, 12000);
    rad(x, 15 * N + 200, 4096);
    v = lauf_bis(x, 18 * N);
    const auto e3 = nur(v, 0xE0);
    PRUEF(e3.size() == 1 && e3[0].b1 == 0x00 && e3[0].b2 == 0x20);
    rad(x, 19 * N + 5, 4096);   // the same value again: nothing
    v = lauf_bis(x, 22 * N);
    PRUEF(nur(v, 0xE0).empty());
    rad(x, 23 * N + 5, 8192);   // the wheel springs back
    v = lauf_bis(x, 26 * N);
    PRUEF(nur(v, 0xE0).size() == 1 && nur(v, 0xE0)[0].b1 == 0x00 && nur(v, 0xE0)[0].b2 == 0x40);
    rad(x, 27 * N + 5, 8192);   // centre while at the centre: nothing
    v = lauf_bis(x, 30 * N);
    PRUEF(nur(v, 0xE0).empty());
    // any midi_ein channel moves the wheel, the message goes out on the channel of the stream
    rad(x, 31 * N + 5, 12000, 5);
    v = lauf_bis(x, 34 * N);
    PRUEF(nur(v, 0xE0).size() == 1 && nur(v, 0xE0)[0].b0 == 0xE0);
  }
  {  // 2) the wheel goes back to the centre where it was
    Lauf x(ab.pfad, nullptr);
    x.kern->midi_ein_extern(true);
    host_strom(x, 2, 1, 3);   // port 1, channel 3
    host_strom(x, 3, 2, 1);   // port 2, channel 1
    ziel(x, 2);
    x.zyklen(2 * N);
    rad(x, 4 * N + 5, 14000);
    auto v = lauf_bis(x, 8 * N);
    PRUEF(nur(v, 0xE0).size() == 1 && nur(v, 0xE0)[0].b0 == 0xE2);
    ziel(x, 3);   // the target moves on: stream 2 gets the centre on its place
    v = lauf_bis(x, 12 * N);
    const auto c = nur(v, 0xE0);
    PRUEF(c.size() == 1 && c[0].b0 == 0xE2 && c[0].b1 == 0x00 && c[0].b2 == 0x40);
    rad(x, 13 * N + 5, 2000);   // the new target
    v = lauf_bis(x, 16 * N, 2);
    PRUEF(nur(v, 0xE0).size() == 1 && nur(v, 0xE0)[0].b0 == 0xE0);
    host_strom(x, 3, 2, 4);     // the stream changes its channel: the centre goes to the old one
    v = lauf_bis(x, 20 * N, 2);
    PRUEF(nur(v, 0xE0).size() == 1 && nur(v, 0xE0)[0].b0 == 0xE0 && nur(v, 0xE0)[0].b2 == 0x40);
    ziel(x, 0);                 // no target: a wheel is not sent anywhere
    rad(x, 21 * N + 5, 5000);
    v = lauf_bis(x, 24 * N, 2);
    PRUEF(nur(v, 0xE0).empty());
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
    x.midi_ein_bei(S, 0x90, 57, 127);   // 220 Hz held
    x.zyklen(S + 40 * N);
    x.ev.clear();
    x.zyklen(x.kern->sample() + 30 * N);
    PRUEF(!x.alle(cdj::Ereignis::PEGEL, "strom/2").empty());
    const float mitte = pegel_max(x, "strom/2");
    rad(x, x.kern->sample() / N * N + 2 * N + 5, 16383);   // wheel to the top
    x.zyklen(x.kern->sample() + 20 * N);
    x.ev.clear();
    x.zyklen(x.kern->sample() + 30 * N);
    const float oben = pegel_max(x, "strom/2");
    rad(x, x.kern->sample() / N * N + 2 * N + 5, 8192);    // and back
    x.zyklen(x.kern->sample() + 20 * N);
    x.ev.clear();
    x.zyklen(x.kern->sample() + 30 * N);
    const float zurueck = pegel_max(x, "strom/2");
    std::printf("kern bk bend: level at centre %.4f dB, wheel up %.4f dB (%+.4f), back at centre %.4f dB\n", mitte, oben, oben - mitte, zurueck);
    PRUEF(mitte > -40.0f);
    PRUEF(std::fabs((oben - mitte) - 1.0f) < 0.03f);   // +2 semitones = x1.1225 = +1.0 dB (the wheel at 16383 is 0.01 cent short of the top)
    PRUEF(zurueck == mitte);                            // exactly the old level: the centre restores the pitch
    host_strom(x, 2);   // releases the graph
    x.zyklen(x.kern->sample() + 8 * N);
    for (const auto& e : x.alle(cdj::Ereignis::ERZ_BK_ALT)) if (e.zeiger == g) { cypher_bk_frei(g); g = nullptr; }
    if (g) cypher_bk_frei(g);
  }
  {  // 4) no allocation
    Lauf x(ab.pfad, nullptr);
    x.kern->midi_ein_extern(true);
    host_strom(x, 2);
    ziel(x, 2);
    x.zyklen(2 * N);
    x.bewachen = true;
    g_allokationen = 0;
    rad(x, 4 * N + 3, 15000);
    rad(x, 4 * N + 9, 3000);
    const auto v = lauf_bis(x, 9 * N);
    PRUEF(g_allokationen == 0);
    PRUEF(nur(v, 0xE0).size() == 1);
  }
  PRUEF_ENDE();
}
