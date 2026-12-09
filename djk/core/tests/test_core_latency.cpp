// Declared return latency per MIDI stream (rollslip task 11, spec 3.5, INTERFACES 4.7 /k/latenz). Two parts:
//   A) net thread over real UDP: /k/latenz erz/<m> with m in 1, 2, 3, 5, 6, 7, 9, 10 and fx/<n> with n in 1..4, samples 0..48000, lands in the
//      command ring (nr = stream, or -n for fx/<n>; versatz_f = samples); erz/4, erz/11, fx/5, fx/0, a negative and an over-range sample count and a foreign
//      source are answered with receipt 6 ausserhalb_bereich and leave the ring empty
//   B) core, no JACK (core35.h), two MIDI streams on one port (stream 2 channel 1, stream 3 channel 2):
//      1) erz/2 480: receipts 1, 2 and 3 (as the mock core); the note-on, the CC of the window and the tail CC of the note of stream 2
//         leave 480 samples earlier than the plain lead (sample_at(beat) - 2 * 256 - 480), the note-off too; stream 3 keeps the plain lead
//      2) erz/2 0 goes back to 2 * 256; fx/1 100 is accepted, stored (Kern::fx_latenz) and changes no event
//      3) a fresh kern (what a restart builds) knows nothing of it: the plain lead again
//      4) no allocation in the cycles of the command
#include <arpa/inet.h>
#include <netinet/in.h>
#include <poll.h>
#include <sys/socket.h>
#include <unistd.h>

#include <atomic>
#include <chrono>
#include <cstring>
#include <new>
#include <string>
#include <thread>
#include <vector>

#include "cypherdj/generator.h"
#include "cypherdj/net.h"
#include "peer.h"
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

namespace v = cypherdj::osc;
using namespace k35;

static bool hole(cdj::Befehlsring* rb, cdj::Befehl& b) {
  for (int t = 0; t < 500; ++t) {
    if (rb->hole(b)) return true;
    std::this_thread::sleep_for(std::chrono::milliseconds(1));
  }
  return false;
}

static void teil_a() {
  auto* bef = new cdj::Befehlsring();
  auto* ere = new cdj::Ereignisring();
  std::atomic<bool> stop{false};
  cdj::Netz netz(0, true, bef, ere);
  std::thread faden([&] { netz.laufen(stop); });
  Gegenstelle g(netz.port());
  { cdj::osc::Schreiber s(v::k_hallo); s.s("pruefstand").i(g.port).i(1); g.sende(s); }
  PRUEF(g.warte("/k/willkommen", 500));
  cdj::Befehl b{};
  auto latenz = [&](int64_t id, const char* quelle, const char* ziel, int samples) {
    cdj::osc::Schreiber s(v::k_latenz);
    s.h(id).s(quelle).s(ziel).i(samples);
    g.sende(s);
  };
  auto angenommen = [&](int64_t id, int nr, int samples) {
    PRUEF(hole(bef, b) && b.art == cdj::Befehl::LATENZ && b.id == id && b.nr == nr && b.versatz_f == samples);
  };
  auto abgelehnt = [&](int64_t id) {
    PRUEF(g.warte("/q", 500) && g.h(0) == id && g.i(2) == 6 && !std::strcmp(g.s(5), "ausserhalb_bereich"));
    PRUEF(!bef->hole(b));
  };
  // 1) every stream of the contract and every effect slot, both ends of the sample range
  const int strome[] = {1, 2, 3, 5, 6, 7, 9, 10};
  int64_t id = 1;
  for (int m : strome) {
    char z[16];
    std::snprintf(z, sizeof z, "erz/%d", m);
    latenz(id, "leitstand", z, m == 10 ? 48000 : 480);
    angenommen(id, m, m == 10 ? 48000 : 480);
    ++id;
  }
  latenz(id, "leitstand", "erz/2", 0);
  angenommen(id, 2, 0);
  ++id;
  latenz(id, "leitstand", "fx/1", 100);
  angenommen(id, -1, 100);
  ++id;
  latenz(id, "leitstand", "fx/4", 100);
  angenommen(id, -4, 100);
  ++id;
  // 2) refusals (negative controls): a stream the contract does not name, an effect slot out of 1..4, samples out of 0..48000,
  //    another form of target, a foreign source
  latenz(id, "leitstand", "erz/4", 10);
  abgelehnt(id++);
  latenz(id, "leitstand", "erz/11", 10);
  abgelehnt(id++);
  latenz(id, "leitstand", "erz/0", 10);
  abgelehnt(id++);
  latenz(id, "leitstand", "fx/5", 10);
  abgelehnt(id++);
  latenz(id, "leitstand", "fx/0", 10);
  abgelehnt(id++);
  latenz(id, "leitstand", "erz/2", -1);
  abgelehnt(id++);
  latenz(id, "leitstand", "erz/2", 48001);
  abgelehnt(id++);
  latenz(id, "leitstand", "erz/2x", 10);
  abgelehnt(id++);
  latenz(id, "leitstand", "deck/1", 10);
  abgelehnt(id++);
  latenz(id, "leitstand", "", 10);
  abgelehnt(id++);
  latenz(id, "dj", "erz/2", 10);
  abgelehnt(id++);
  stop = true;
  faden.join();
  delete bef;
  delete ere;
}

namespace {

struct Msg { int64_t t; uint8_t b0, b1, b2; };

void host_strom(Lauf& x, int nr, int port, int kanal) {
  auto s = x.neu(cdj::Befehl::ERZ_STROM, "erzeuger");
  s.nr = nr;
  std::snprintf(s.pfad, sizeof s.pfad, "erz/%d", nr);
  s.form = port;
  s.politik = kanal;
  s.zeiger = nullptr;
  x.sende(s);
}

// a window of one note, one CC and one tail CC on the note (the instrument control that goes out one quantum before the note-on)
void fenster(Lauf& x, int strom, double ab, double bis, double beat, int note) {
  auto* f = new cdj::ErzFenster{};
  f->strom = strom;
  f->sendung = 1;
  f->ab_beat = ab;
  f->bis_beat = bis;
  cdj::ErzEv e{beat, note, 1, 1.0f};
  e.dauer = 0.5;
  e.n_ctl = 1;
  e.ctl[0] = cdj::ErzCtl{cdj::ERZ_CTL_CC, 21, 0.5f};
  f->ev[f->n++] = e;
  f->cc[f->n_cc++] = cdj::ErzCc{beat, 74, 0.5f};
  auto c = x.neu(cdj::Befehl::ERZ_FENSTER, "erzeuger");
  c.zeiger = f;
  x.sende(c);
}

int64_t latenz(Lauf& x, const char* ziel, int nr, int samples) {
  auto b = x.neu(cdj::Befehl::LATENZ, "leitstand");
  std::snprintf(b.pfad, sizeof b.pfad, "%s", ziel);
  b.nr = nr;
  b.versatz_f = samples;
  return x.sende(b);
}

// runs to `bis` and collects the messages of MIDI port 1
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

// the sample of the first message with this status byte (channel included) and first data byte, -1 if none
int64_t finde(const std::vector<Msg>& v, uint8_t b0, int d1 = -1) {
  for (const auto& m : v)
    if (m.b0 == b0 && (d1 < 0 || m.b1 == d1)) return m.t;
  return -1;
}

void zwei_stroeme(Lauf& x) {
  host_strom(x, 2, 1, 1);
  host_strom(x, 3, 1, 2);
}

}  // namespace

int main() {
  teil_a();

  constexpr int64_t PLAIN = 2 * N;
  {
    Arbeitsbestand ab("test_kern_latenz");
    Lauf x(ab.pfad);
    zwei_stroeme(x);
    const int64_t id = latenz(x, "erz/2", 2, 480);
    fenster(x, 2, 0.0, 16.0, 8.0, 36);
    fenster(x, 3, 0.0, 16.0, 8.0, 40);
    const std::vector<Msg> a = lauf_bis(x, 9 * SPB);
    // 1) receipts, and stream 2 leaves 480 samples before the plain lead, stream 3 on the plain lead
    PRUEF(x.quittung(id, 1) && x.quittung(id, 2) && x.quittung(id, 3));
    const int64_t on2 = finde(a, 0x90, 36), cc2 = finde(a, 0xB0, 74), tail2 = finde(a, 0xB0, 21), off2 = finde(a, 0x80, 36);
    const int64_t on3 = finde(a, 0x91, 40), cc3 = finde(a, 0xB1, 74);
    std::printf("latenz: stream 2 on %lld cc %lld tail %lld off %lld, stream 3 on %lld cc %lld, expected %lld and %lld\n", (long long)on2, (long long)cc2,
                (long long)tail2, (long long)off2, (long long)on3, (long long)cc3, (long long)(8 * SPB - PLAIN - 480), (long long)(8 * SPB - PLAIN));
    PRUEF(on2 == 8 * SPB - PLAIN - 480);
    PRUEF(cc2 == 8 * SPB - PLAIN - 480);
    PRUEF(tail2 >= 0 && tail2 < on2 && tail2 >= on2 - N);   // the tail CC keeps its place one quantum ahead of the note, 480 earlier as well
    PRUEF(off2 == 8 * SPB + SPB / 2 - PLAIN - 480);
    PRUEF(on3 == 8 * SPB - PLAIN && cc3 == 8 * SPB - PLAIN);

    // 2) back to the plain lead; fx/1 is accepted and stored, and changes no event
    const int64_t id0 = latenz(x, "erz/2", 2, 0);
    const int64_t idf = latenz(x, "fx/1", -1, 100);
    fenster(x, 2, 12.0, 16.0, 12.0, 36);
    fenster(x, 3, 12.0, 16.0, 12.0, 40);
    const std::vector<Msg> b = lauf_bis(x, 13 * SPB);
    PRUEF(x.quittung(id0, 1) && x.quittung(id0, 3) && x.quittung(idf, 1) && x.quittung(idf, 3));
    PRUEF(x.kern->fx_latenz(1) == 100 && x.kern->fx_latenz(2) == 0);
    PRUEF(finde(b, 0x90, 36) == 12 * SPB - PLAIN);
    PRUEF(finde(b, 0xB0, 74) == 12 * SPB - PLAIN);
    PRUEF(finde(b, 0x91, 40) == 12 * SPB - PLAIN);

    // 4) the command allocates nothing in the audio cycles
    x.bewachen = true;
    g_allokationen = 0;
    latenz(x, "erz/2", 2, 64);
    latenz(x, "fx/3", -3, 7);
    x.zyklen(x.kern->sample() + 4 * N);
    x.bewachen = false;
    PRUEF(g_allokationen == 0);
  }
  {  // 3) a fresh kern (a restart builds one; the latency is not part of the restart state) plays with the plain lead
    Arbeitsbestand ab("test_kern_latenz_neu");
    Lauf x(ab.pfad);
    zwei_stroeme(x);
    fenster(x, 2, 0.0, 16.0, 8.0, 36);
    const std::vector<Msg> a = lauf_bis(x, 9 * SPB);
    PRUEF(finde(a, 0x90, 36) == 8 * SPB - PLAIN);
    PRUEF(x.kern->fx_latenz(1) == 0);
  }
  PRUEF_ENDE();
}
