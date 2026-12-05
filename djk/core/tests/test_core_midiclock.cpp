// Link and clock task 6: CLOCK in the core without JACK. The controller row `clock` (switch, default off) drives the MIDI clock writer
// of the core (clock_bar.h) on the final tempo map; the events of a cycle are Kern::clock_aus().
// (a) default: no event in 10 s. (b) clock 1: the receipt arrives, 0xFA lies on the next bar one of the core clock, the ticks follow on
// llround(sample_at(m / 24)), /e/regler clock carries 1. (c) clock 0: one 0xFC, then silence. (d) /k/set/neu while on: 0xFC in that
// cycle, then 0xFA at the first bar one of the new axis. (e) Restart with clock 1: the first cycle writes 0xFC, then 0xFA on the
// next bar one; a state made before the row was set restores with clock off and no event. (f) No allocation over 10000 cycles.
#include <cstdio>
#include <cstring>
#include <new>

#include "cypherdj/state.h"
#include "core25.h"
#include "check.h"

static bool g_waechter = false;
static long g_allokationen = 0;
void* operator new(std::size_t n) {
  if (g_waechter) ++g_allokationen;
  void* p = std::malloc(n ? n : 1);
  if (!p) throw std::bad_alloc();
  return p;
}
void operator delete(void* p) noexcept { std::free(p); }
void operator delete(void* p, std::size_t) noexcept { std::free(p); }

namespace {
struct Abs {
  int64_t s;
  uint8_t b;
};

struct Pruef {
  Kern25 k;
  std::vector<Abs> clk;
  void schritt(int n = 256) {
    k.zyklus(n);
    const int64_t s0 = k.kern->sample() - n;   // after the cycle: a /k/set/neu moved the axis inside it
    const cdj::ClockAus& a = k.kern->clock_aus();
    for (int i = 0; i < a.n; ++i) clk.push_back({s0 + a.ev[i].t, a.ev[i].b});
  }
  void bis(int64_t ziel) {
    while (k.kern->sample() < ziel) schritt();
  }
  void schalter(int64_t id, float an) { k.teil(id, "andreas", "p", 0, "clock", 0.0, 0.0, an, 0, 1, "", ""); }
  int zaehle(uint8_t b, int64_t ab = 0) const {
    int z = 0;
    for (const Abs& e : clk) z += e.b == b && e.s >= ab;
    return z;
  }
};

std::unique_ptr<cdj_z_echtzeit> fach_von(const Kern25& a) {
  auto f = std::make_unique<cdj_z_echtzeit>();
  std::memset(f.get(), 0, sizeof *f);
  a.kern->abbild(*f);
  f->anker_sample = a.kern->sample() - 256;
  f->quantum = 256;
  return f;
}
}  // namespace

int main() {
  {  // (a)
    Pruef p;
    p.bis(48000 * 10);
    PRUEF(p.clk.empty());
  }
  {  // (b)
    Pruef p;
    p.bis(48000);
    p.schalter(1, 1.0f);
    p.bis(48000 * 12);
    PRUEF(p.k.q(1, 1) != nullptr);
    const cdj::Karte& karte = p.k.kern->karte();
    int64_t start = -1;
    for (const Abs& e : p.clk) if (e.b == cdj::CLOCK_START) { start = e.s; break; }
    PRUEF(start > 0 && p.zaehle(cdj::CLOCK_START) == 1 && p.zaehle(cdj::CLOCK_STOPP) == 0);
    const double beat = karte.beat_at((double)start);
    std::printf("b: start at sample %lld, beat %.6f\n", (long long)start, beat);
    PRUEF(std::fabs(beat / 4.0 - std::round(beat / 4.0)) < 1e-4);
    // no bar one between the switch and the start
    PRUEF(start > 48000 && start <= 48000 + std::llround(karte.sample_at(4.0)) - std::llround(karte.sample_at(0.0)) + 256);
    int64_t m = std::llround(beat * 24.0);
    bool genau = true;
    size_t i = 0;
    while (i < p.clk.size() && p.clk[i].b != cdj::CLOCK_START) ++i;
    for (++i; i < p.clk.size(); ++i, ++m)
      if (p.clk[i].b != cdj::CLOCK_TICK || p.clk[i].s != std::llround(karte.sample_at((double)m / 24.0))) { genau = false; break; }
    PRUEF(genau);
    PRUEF(p.zaehle(cdj::CLOCK_TICK) > 24 * 8);
    bool eins = false;
    for (const auto& e : p.k.ev) if (e.art == cdj::Ereignis::REGLER && !std::strcmp(e.pfad, "clock") && e.wert == 1.0f) eins = true;
    PRUEF(eins);
  }
  {  // (c)
    Pruef p;
    p.schalter(1, 1.0f);
    p.bis(48000 * 6);
    const size_t vor = p.clk.size();
    p.schalter(2, 0.0f);
    p.bis(48000 * 12);
    PRUEF(p.k.q(2, 1) != nullptr);
    int stopp = 0;
    size_t nach_stopp = 0;
    for (size_t i = vor; i < p.clk.size(); ++i) {
      if (p.clk[i].b == cdj::CLOCK_STOPP) ++stopp;
      else if (stopp) ++nach_stopp;
    }
    // ticks of the cycle that carries the switch may precede the stop; nothing follows it
    PRUEF(stopp == 1 && nach_stopp == 0);
  }
  {  // (d)
    Pruef p;
    p.schalter(1, 1.0f);
    p.bis(48000 * 6);
    const size_t vor = p.clk.size();
    cdj::Befehl sn = p.k.neu(cdj::Befehl::SET_NEU, 9, "andreas");
    sn.bpm = 100.0;
    p.k.bef->schiebe(sn);
    p.schritt();        // the axis restarts at sample 0 in this cycle
    p.bis(48000 * 2);
    PRUEF(p.clk.size() > vor + 2);
    if (p.clk.size() > vor + 2) {
      PRUEF(p.clk[vor].b == cdj::CLOCK_STOPP && p.clk[vor].s == 0);
      PRUEF(p.clk[vor + 1].b == cdj::CLOCK_START && p.clk[vor + 2].b == cdj::CLOCK_TICK);
      const double b = p.k.kern->karte().beat_at((double)p.clk[vor + 1].s);
      std::printf("d: stop at %lld, start at %lld, beat %.6f\n", (long long)p.clk[vor].s, (long long)p.clk[vor + 1].s, b);
      PRUEF(std::fabs(b / 4.0 - std::round(b / 4.0)) < 1e-4);
      PRUEF(p.zaehle(cdj::CLOCK_START, 0) >= 1);
    }
  }
  {  // (e)
    Pruef a;
    a.schalter(1, 1.0f);
    a.bis(48000 * 6);
    auto f = fach_von(a.k);
    bool mit_zeile = false;
    for (int i = 0; i < f->n_regler; ++i) mit_zeile |= !std::strcmp(f->regler[i].pfad, "clock");
    PRUEF(mit_zeile);
    Pruef b;
    PRUEF(b.k.kern->wiederherstellen(*f));
    const int64_t fort = 48000 * 6 + 4096;
    b.k.kern->fortsetzen(fort);
    b.bis(fort + 48000 * 6);
    PRUEF(b.clk.size() > 2 && b.clk[0].b == cdj::CLOCK_STOPP && b.clk[0].s == fort);
    if (b.clk.size() > 2) PRUEF(b.clk[1].b == cdj::CLOCK_START && b.clk[2].b == cdj::CLOCK_TICK);
    const double bt = b.clk.size() > 1 ? b.k.kern->karte().beat_at((double)b.clk[1].s) : -1.0;
    std::printf("e: restart: stop at %lld, start at beat %.6f\n", (long long)(b.clk.empty() ? -1 : b.clk[0].s), bt);
    PRUEF(std::fabs(bt / 4.0 - std::round(bt / 4.0)) < 1e-4);
    Pruef c;   // a state made before the row was set
    c.bis(48000);
    auto g = fach_von(c.k);
    bool ohne = true;
    for (int i = 0; i < g->n_regler; ++i) ohne &= !!std::strcmp(g->regler[i].pfad, "clock");
    PRUEF(ohne);
    Pruef d;
    PRUEF(d.k.kern->wiederherstellen(*g));
    d.k.kern->fortsetzen(48000 + 4096);
    d.bis(48000 * 8);
    PRUEF(d.clk.empty());
  }
  {  // (f)
    Pruef p;
    p.schalter(1, 1.0f);
    p.bis(48000);
    p.clk.reserve(1 << 20);
    g_allokationen = 0;
    cdj::Ereignis e;
    for (int i = 0; i < 10000; ++i) {
      g_waechter = true;
      p.k.kern->zyklus(256, 0);
      g_waechter = false;
      while (p.k.ere->hole(e)) {}
    }
    std::printf("f: %ld allocations in 10000 cycles with CLOCK on\n", g_allokationen);
    PRUEF(g_allokationen == 0);
  }
  PRUEF_ENDE();
}
