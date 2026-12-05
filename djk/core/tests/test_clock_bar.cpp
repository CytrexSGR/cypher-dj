// Link and clock task 5: the one-byte MIDI clock writer on the tempo map (clock_bar.h). (a) 128 BPM from beat 1.3: nothing before
// bar one at beat 4, then 0xFA and the first 0xF8 on that sample, every later 0xF8 on llround(sample_at(m / 24)), 6144 ticks in two
// minutes. (b) A ramp to 140 and then 174 keeps every tick on the map. (c) Off writes one 0xFC at offset 0 and then silence; on
// again writes one 0xFA on the next bar one. (d) A new axis while running: 0xFC at 0, then 0xFA at the first bar one of the new axis.
// (e) The first cycle of a core process with the switch on writes 0xFC and arms. (f) The cycle size does not move a tick; at 200 BPM
// and 8192 frames no event is lost. (g) clock_ausgeben writes in order, skips t >= n, one byte each. (h) No allocation in zyklus.
#include <cmath>
#include <cstdlib>
#include <new>
#include <vector>

#include "cypherdj/clock_bar.h"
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

// Runs cycles of n frames from n0 over `bis` samples; `an` and `neue_achse` are given per cycle by the callbacks.
struct Lauf {
  cdj::ClockTakt c;
  cdj::Karte k;
  std::vector<Abs> ev;
  int64_t n0 = 0;
  int64_t verloren = 0;
  explicit Lauf(double bpm) : k(bpm, 0) { c.stand = cdj::ClockTakt::Stand::aus; }  // the first cycle of a process is test (e)
  void zyklus(int n, bool an, bool neue_achse = false) {
    cdj::ClockAus a;
    a.leer();
    c.zyklus(k, n0, n, an, neue_achse, a);
    verloren += a.verloren;
    for (int i = 0; i < a.n; ++i) ev.push_back({n0 + a.ev[i].t, a.ev[i].b});
    n0 += n;
  }
  void bis(int64_t s, int n, bool an) {
    while (n0 < s) zyklus(n, an);
  }
  int zaehle(uint8_t b) const {
    int z = 0;
    for (const Abs& e : ev) z += e.b == b;
    return z;
  }
};
}  // namespace

int main() {
  const int64_t Z24 = 24;
  {  // (a)
    Lauf l(128.0);
    l.n0 = std::llround(l.k.sample_at(1.3));
    const int64_t bar = std::llround(l.k.sample_at(4.0));
    l.bis(bar + 2 * 60 * 48000, 256, true);
    PRUEF(!l.ev.empty() && l.ev[0].b == cdj::CLOCK_START && l.ev[0].s == bar);
    PRUEF(l.ev.size() > 1 && l.ev[1].b == cdj::CLOCK_TICK && l.ev[1].s == bar);
    int64_t m = 0;
    bool genau = true;
    for (size_t i = 1; i < l.ev.size(); ++i) {
      if (l.ev[i].b != cdj::CLOCK_TICK) { genau = false; break; }
      if (l.ev[i].s != std::llround(l.k.sample_at((4.0 * Z24 + m) / 24.0))) genau = false;
      ++m;
    }
    PRUEF(genau);
    const int ticks = l.zaehle(cdj::CLOCK_TICK);
    std::printf("a: first start at %lld (bar one %lld), %d ticks in two minutes\n", (long long)l.ev[0].s, (long long)bar, ticks);
    PRUEF(std::abs(ticks - 6144) <= 2);
    PRUEF(l.zaehle(cdj::CLOCK_START) == 1 && l.zaehle(cdj::CLOCK_STOPP) == 0);
  }
  {  // (b)
    Lauf l(128.0);
    l.k.rampe(8.0, 140.0, 4.0);
    l.k.rampe(16.0, 174.0, 4.0);
    l.n0 = 0;
    l.bis(std::llround(l.k.sample_at(64.0)), 256, true);
    int64_t m = 0;
    bool genau = !l.ev.empty() && l.ev[0].b == cdj::CLOCK_START;
    for (size_t i = 1; i < l.ev.size() && genau; ++i, ++m)
      if (l.ev[i].b != cdj::CLOCK_TICK || l.ev[i].s != std::llround(l.k.sample_at(m / 24.0))) genau = false;
    std::printf("b: %zu events on the map with two ramps, all exact %d\n", l.ev.size(), (int)genau);
    PRUEF(genau && l.ev.size() > 1000);
  }
  {  // (c)
    Lauf l(120.0);
    l.bis(48000 * 6, 256, true);
    PRUEF(l.zaehle(cdj::CLOCK_START) == 1);
    const size_t vor = l.ev.size();
    const int64_t aus_ab = l.n0;
    l.zyklus(256, false);
    PRUEF(l.ev.size() == vor + 1 && l.ev.back().b == cdj::CLOCK_STOPP && l.ev.back().s == aus_ab);
    l.bis(aus_ab + 48000 * 3, 256, false);
    PRUEF(l.ev.size() == vor + 1);
    const int starts = l.zaehle(cdj::CLOCK_START);
    l.bis(l.n0 + 48000, 256, true);
    PRUEF(l.zaehle(cdj::CLOCK_START) == starts + 1);
    const int64_t s_neu = [&] { for (const Abs& e : l.ev) if (e.s > aus_ab && e.b == cdj::CLOCK_START) return e.s; return (int64_t)-1; }();
    const double b = l.k.beat_at((double)s_neu);
    std::printf("c: restart at beat %.6f\n", b);
    PRUEF(s_neu > 0 && std::fabs(b / 4.0 - std::round(b / 4.0)) < 1e-4);
  }
  {  // (d)
    Lauf l(120.0);
    l.bis(48000 * 6, 256, true);
    const size_t vor = l.ev.size();
    l.k.neu(100.0, 0);   // /k/set/neu: beat 0 on sample 0 of the new axis
    l.n0 = 0;
    l.zyklus(256, true, true);
    PRUEF(l.ev.size() > vor && l.ev[vor].b == cdj::CLOCK_STOPP && l.ev[vor].s == 0);
    l.bis(48000 * 4, 256, true);
    int starts = 0;
    int64_t s_start = -1;
    for (size_t i = vor; i < l.ev.size(); ++i)
      if (l.ev[i].b == cdj::CLOCK_START) { ++starts; s_start = l.ev[i].s; }
    PRUEF(starts == 1);
    PRUEF(s_start == std::llround(l.k.sample_at(0.0)) || s_start == std::llround(l.k.sample_at(4.0)));
    PRUEF(l.ev.size() > vor + 2 && l.ev[vor + 1].b == cdj::CLOCK_START && l.ev[vor + 2].b == cdj::CLOCK_TICK && l.ev[vor + 2].s == l.ev[vor + 1].s);
  }
  {  // (e)
    cdj::ClockTakt c;
    PRUEF(c.stand == cdj::ClockTakt::Stand::unbekannt);
    cdj::Karte k(120.0, 0);
    cdj::ClockAus a;
    a.leer();
    const int64_t n0 = std::llround(k.sample_at(1.3));
    c.zyklus(k, n0, 256, true, false, a);
    PRUEF(a.n == 1 && a.ev[0].b == cdj::CLOCK_STOPP && a.ev[0].t == 0);
    PRUEF(c.stand == cdj::ClockTakt::Stand::scharf);
    std::vector<Abs> ev;
    int64_t p = n0 + 256;
    for (int i = 0; i < 400; ++i, p += 256) {
      a.leer();
      c.zyklus(k, p, 256, true, false, a);
      for (int j = 0; j < a.n; ++j) ev.push_back({p + a.ev[j].t, a.ev[j].b});
    }
    PRUEF(!ev.empty() && ev[0].b == cdj::CLOCK_START && ev[0].s == std::llround(k.sample_at(4.0)));
    cdj::ClockTakt c2;   // without the switch the first cycle writes nothing
    a.leer();
    c2.zyklus(k, 0, 256, false, false, a);
    PRUEF(a.n == 0 && c2.stand == cdj::ClockTakt::Stand::aus);
  }
  {  // (f)
    std::vector<Abs> ref;
    for (const int n : {64, 256, 1024, 8192}) {
      Lauf l(200.0);
      l.n0 = 0;
      l.bis(48000 * 20, n, true);
      PRUEF(l.verloren == 0);
      PRUEF(l.zaehle(cdj::CLOCK_START) == 1);
      // compare the common part: cycles of different sizes stop at different samples
      std::vector<Abs> kurz;
      for (const Abs& e : l.ev) if (e.s < 48000 * 19) kurz.push_back(e);
      if (ref.empty()) ref = kurz;
      bool gleich = ref.size() == kurz.size();
      for (size_t i = 0; gleich && i < ref.size(); ++i) gleich = ref[i].s == kurz[i].s && ref[i].b == kurz[i].b;
      std::printf("f: cycle %d: %zu events, same as the first size %d\n", n, kurz.size(), (int)gleich);
      PRUEF(gleich);
    }
  }
  {  // (g)
    cdj::ClockAus a;
    a.leer();
    PRUEF(a.schreibe(10, cdj::CLOCK_STOPP) && a.schreibe(20, cdj::CLOCK_START) && a.schreibe(20, cdj::CLOCK_TICK) && a.schreibe(300, cdj::CLOCK_TICK));
    std::vector<Abs> w;
    cdj::clock_ausgeben(a, 256u, [&](uint32_t t, uint8_t b) { w.push_back({(int64_t)t, b}); return true; });
    PRUEF(w.size() == 3);
    if (w.size() == 3) PRUEF(w[0].s == 10 && w[0].b == 0xFC && w[1].s == 20 && w[1].b == 0xFA && w[2].s == 20 && w[2].b == 0xF8);
    cdj::ClockAus v;
    v.leer();
    for (int i = 0; i < cdj::CLOCK_EV_MAX; ++i) PRUEF(v.schreibe(i, cdj::CLOCK_TICK));
    PRUEF(!v.schreibe(99, cdj::CLOCK_TICK) && v.verloren == 1 && v.n == cdj::CLOCK_EV_MAX);
  }
  {  // (h)
    Lauf l(128.0);
    l.ev.reserve(100000);
    cdj::ClockAus a;
    int64_t n0 = 0;
    g_allokationen = 0;
    g_waechter = true;
    for (int i = 0; i < 10000; ++i, n0 += 256) {
      a.leer();
      l.c.zyklus(l.k, n0, 256, i < 9000, i == 5000, a);
    }
    g_waechter = false;
    std::printf("h: %ld allocations in 10000 cycles\n", g_allokationen);
    PRUEF(g_allokationen == 0);
  }
  PRUEF_ENDE();
}
