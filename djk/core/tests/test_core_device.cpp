// External instruments on a device port (spec 2026-12-23 I5 to I7, plan slices 3 and 4): /k/ext/clock, /k/ext/run, /k/ext/lead, /k/ext/probe and the delay of
// /k/container/input. Real kernel, no JACK. A fake instrument reads the device port and answers with a click on an input pair; like a JACK client that feeds the
// core back it answers one block late, plus its own delay D.
// Cases:
//   1 default: nothing on a device port; the port `clock` is not touched by a device clock
//   2 clock on: Stop first, then every tick on llround(sample_at(m / 24)) - lead, under a tempo ramp; the state is reported
//   3 run: Start immediately before the tick of the next bar one (3/4 too), never without a press; run off: Stop, the ticks go on; clock off: Stop, silence
//   4 a jump of the axis: Stop and the run is dropped; a (re)connected cable gets a Stop only while nothing is meant to run
//   5 a lead that changes while running loses and doubles no tick
//   6 the fake instrument's clicks sit on the beat over many bars, under a ramp, with a matching lead
//   7 ALIGN probe: D = 0, 300, 4000 is measured within one frame (D plus the one block of the loop), silence gives -1, a Stop follows
//   8 two instruments on one cable: the lead is the slower one's, the faster input is delayed by the difference, both land on the same frame
//   9 refusals: a port that is no device port, run without clock, a probe while running, out of range, Stop Cypher (which also stops what Cypher started)
//  10 no allocation in the cycle with clock, run and probe
#include <algorithm>
#include <cstdlib>
#include <new>
#include <set>

#include "cypherdj/capture.h"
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
constexpr int P = cdj::PULT_DEVICE_PORT[0];
constexpr uint8_t TICK = cdj::CLOCK_TICK, START = cdj::CLOCK_START, STOP = cdj::CLOCK_STOPP;

struct Byte {
  int64_t s;
  uint8_t b;
  int64_t idx = 0;   // a tick: the index of the beat/24 it belongs to with the lead the test expects, and how far it lies off that sample
  int64_t off = 0;
};
// One fake instrument on the device port P, answering on input pair `paar`.
struct Fake {
  int paar = 1;
  int64_t d = 0;
  bool je_beat = false;   // true: a click on every quarter after Start (a running sequencer); false: one click at Start or note on
  std::set<int64_t> klicks;
  int ticks = -1;   // ticks since Start, -1 stopped
  int beat_gut = 0, beat_falsch = 0;   // je_beat: clicks within one frame of the beat they belong to, and those off
};

struct Geraet {
  Lauf x;
  std::vector<Byte> aus;        // device port bytes, absolute samples
  std::vector<Byte> noten;      // note on/off status bytes on the device port
  std::vector<Fake> fakes;
  int64_t lead_soll = 0;   // the lead the ticks are judged against
  explicit Geraet(const std::string& ab) : x(ab, nullptr) {}
  void verbinde(int paar, int64_t d, bool je_beat) {
    fakes.push_back({paar, d, je_beat, {}, -1});
  }
  void quellen() {
    for (std::size_t i = 0; i < fakes.size(); ++i)
      x.ein_quelle[fakes[i].paar] = [this, i](int64_t s) { return fakes[i].klicks.count(s) ? 0.5f : 0.0f; };
  }
  void eins() {
    x.ein_zyklus();
    const int64_t s0 = x.kern->sample() - N;   // after the cycle: a jump of the axis moved it inside
    const cdj::ClockAus* c = x.kern->device_aus(P);
    PRUEF(c != nullptr);
    const cdj::Karte& karte = x.kern->karte();   // it still holds this cycle and what is planned after it
    for (int i = 0; c && i < c->n; ++i) {
      const int64_t s = s0 + c->ev[i].t;
      Byte e{s, c->ev[i].b};
      e.idx = std::llround(karte.beat_at(static_cast<double>(s + lead_soll)) * 24.0);
      e.off = s - (std::llround(karte.sample_at(static_cast<double>(e.idx) / 24.0)) - lead_soll);
      aus.push_back(e);
      for (Fake& f : fakes) {
        if (c->ev[i].b == START) {
          f.ticks = 0;
          if (!f.je_beat) f.klicks.insert(s + N + f.d);
        } else if (c->ev[i].b == STOP) {
          f.ticks = -1;
        } else if (c->ev[i].b == TICK && f.ticks >= 0) {
          if (f.je_beat && f.ticks % 24 == 0) {
            const int64_t klick = s + N + f.d;
            f.klicks.insert(klick);
            const double beat = std::round(karte.beat_at(static_cast<double>(s + lead_soll)));
            (std::llabs(klick - std::llround(karte.sample_at(beat))) <= 1 ? f.beat_gut : f.beat_falsch) += 1;
          }
          ++f.ticks;
        }
      }
    }
    const cdj::MidiAus& m = x.kern->midi_aus(P);
    for (int i = 0; i < m.n; ++i) {
      const int64_t s = s0 + m.ev[i].t;
      noten.push_back({s, m.ev[i].b[0]});
      if ((m.ev[i].b[0] & 0xF0) == 0x90 && m.ev[i].b[2] > 0)
        for (Fake& f : fakes) f.klicks.insert(s + N + f.d);
    }
  }
  void bis(int64_t ziel) {
    while (x.kern->sample() < ziel) eins();
  }
  int64_t befehl(int art, int port, int an, int64_t versatz = 0, const char* quelle = "andreas") {
    cdj::Befehl b = x.neu(art, quelle);
    b.nr = port;
    b.an = an;
    b.versatz_f = versatz;
    return x.sende(b);
  }
  int64_t uhr(int an, const char* quelle = "andreas") { return befehl(cdj::Befehl::EXT_CLOCK, P, an, 0, quelle); }
  int64_t run(int an, const char* quelle = "andreas") { return befehl(cdj::Befehl::EXT_RUN, P, an, 0, quelle); }
  int64_t lead(int64_t samples) { return befehl(cdj::Befehl::EXT_LEAD, P, 0, samples); }
  int64_t probe(int paar, int art, const char* quelle = "andreas") {
    cdj::Befehl b = x.neu(cdj::Befehl::EXT_PROBE, quelle);
    b.nr = P;
    b.deck = paar;
    b.form = art;
    b.fassung = 10;
    b.politik = 36;
    return x.sende(b);
  }
  int zaehle(uint8_t b, int64_t ab = 0, int64_t bis_s = INT64_MAX) const {
    int z = 0;
    for (const Byte& e : aus) z += e.b == b && e.s >= ab && e.s < bis_s;
    return z;
  }
  const Byte* erstes(uint8_t b, int64_t ab = 0) const {
    for (const Byte& e : aus)
      if (e.b == b && e.s >= ab) return &e;
    return nullptr;
  }
  int64_t samp(double beat) const { return std::llround(x.kern->karte().sample_at(beat)); }
  cdj::Ereignis stand() const {
    const auto v = x.alle(cdj::Ereignis::EXT);
    for (auto it = v.rbegin(); it != v.rend(); ++it)
      if (it->deck == P) return *it;
    return cdj::Ereignis{};
  }
  bool probe_da(int64_t id, int& samples, int& quantum) const {
    for (const auto& e : x.alle(cdj::Ereignis::EXT_PROBE))
      if (e.id == id && e.deck == P) {
        samples = e.status;
        quantum = e.nframes;
        return true;
      }
    return false;
  }
};

int64_t input_setzen(Lauf& x, int platz, int paar, int verzoegerung) {
  cdj::Befehl b = x.neu(cdj::Befehl::CONTAINER_INPUT, "andreas");
  b.nr = platz;
  b.an = paar;
  b.fassung = verzoegerung;
  x.sende(b);
  cdj::Befehl a = x.neu(cdj::Befehl::CONTAINER_QUELLE, "andreas");
  a.nr = platz;
  a.an = cdj::Kern::CONTAINER_ART_INPUT;
  return x.sende(a);
}
cdj::Mitschnitt* bestelle(Lauf& x, int platz) {
  auto* mt = new cdj::Mitschnitt();
  std::snprintf(mt->name, sizeof mt->name, "dev%d", platz);
  mt->beats = 4;
  mt->frames = 4 * SPB;
  mt->daten.assign(static_cast<size_t>(mt->frames) * 2, -999.0f);
  mt->abgriff = static_cast<int8_t>(cdj::MITSCHNITT_CONTAINER1 + platz - 1);
  mt->vor_fader = true;
  cdj::Befehl b = x.neu(cdj::Befehl::MITSCHNITT, "andreas");
  b.nr = 1;
  b.zeiger = mt;
  x.sende(b);
  return mt;
}
}  // namespace

int main() {
  Arbeitsbestand ab("test_kern_device");
  static_assert(cdj::PULT_DEVICE_PORTS_N == 2);

  {  // 1
    Geraet g(ab.pfad);
    g.bis(48000 * 4);
    PRUEF(g.aus.empty() && g.noten.empty());
    PRUEF(g.x.kern->device_aus(1) == nullptr);
    g.uhr(1);
    g.bis(48000 * 8);
    PRUEF(!g.aus.empty());
    PRUEF(g.x.kern->clock_aus().n == 0);   // the port `clock` belongs to its own switch
  }
  {  // 2 and 3
    Geraet g(ab.pfad);
    g.bis(48000);
    g.lead_soll = 700;
    const int64_t q0 = g.lead(700);
    const int64_t q1 = g.uhr(1);
    const int64_t t0 = g.x.kern->sample();
    g.bis(48000 * 3);
    PRUEF(g.x.quittung(q0, 3) && g.x.quittung(q1, 1) && g.x.quittung(q1, 3));
    PRUEF(!g.aus.empty() && g.aus[0].b == STOP && g.aus[0].s == t0);
    PRUEF(g.zaehle(START) == 0 && g.zaehle(STOP) == 1);
    PRUEF(g.stand().status == 1 && g.stand().fassung == 0 && g.stand().teil == 700);
    // a ramp: 128 -> 140 BPM over 8 beats
    cdj::Befehl r = g.x.neu(cdj::Befehl::TEMPO_RAMPE, "andreas");
    r.ab_beat = 12.0;
    r.ziel_bpm = 140.0;
    r.dauer_beats = 8.0;
    g.x.sende(r);
    const std::size_t vor = g.aus.size();
    g.bis(48000 * 12);
    const cdj::Karte& karte = g.x.kern->karte();
    bool genau = true;
    int64_t m = -1;
    int ticks = 0;
    for (std::size_t i = vor; i < g.aus.size(); ++i) {
      if (g.aus[i].b != TICK) continue;
      if (g.aus[i].off != 0 || (m >= 0 && g.aus[i].idx != m + 1)) genau = false;
      m = g.aus[i].idx;
      ++ticks;
    }
    std::printf("2: %d ticks across the ramp on their sample minus the lead: %s\n", ticks, genau ? "yes" : "no");
    PRUEF(genau && ticks > 400);
    const int64_t q2 = g.run(1);
    const int64_t vor_start = g.x.kern->sample();
    g.bis(vor_start + N);
    PRUEF(g.x.quittung(q2, 3) && g.stand().fassung == 1);
    g.bis(vor_start + 48000 * 3);
    const Byte* s = g.erstes(START);
    PRUEF(s != nullptr && g.zaehle(START) == 1 && g.stand().fassung == 2);
    if (s) {
      const double beat = karte.beat_at(static_cast<double>(s->s + 700));
      std::printf("3: start at %lld, beat %.6f\n", static_cast<long long>(s->s), beat);
      PRUEF(std::fabs(beat / 4.0 - std::round(beat / 4.0)) < 1e-3);
      PRUEF(s->s >= vor_start && s->s <= vor_start + 4 * SPB);
      const std::size_t i = static_cast<std::size_t>(s - g.aus.data());
      PRUEF(g.aus[i + 1].b == TICK && g.aus[i + 1].s == s->s);   // Start, then the clock of the downbeat
    }
    const int64_t q3 = g.run(0);
    const int64_t ab_stop = g.x.kern->sample();
    g.bis(ab_stop + 48000);
    PRUEF(g.x.quittung(q3, 3) && g.stand().fassung == 0);
    PRUEF(g.zaehle(STOP, ab_stop) == 1 && g.zaehle(TICK, ab_stop) > 40);
    g.uhr(0);
    const int64_t ab_aus = g.x.kern->sample();
    g.bis(ab_aus + 48000);
    PRUEF(g.zaehle(STOP, ab_aus) == 1 && g.zaehle(TICK, ab_aus) == 0 && g.stand().status == 0);
  }
  {  // 3 in 3/4: bar one of the studio's time signature
    Geraet g(ab.pfad);
    cdj::Befehl t = g.x.neu(cdj::Befehl::TAKTART, "andreas");
    t.nr = 3;
    g.x.sende(t);
    g.uhr(1);
    g.bis(48000);
    g.run(1);
    g.bis(48000 * 4);
    const Byte* s = g.erstes(START);
    PRUEF(s != nullptr);
    if (s) {
      const double beat = g.x.kern->karte().beat_at(static_cast<double>(s->s));
      std::printf("3: 3/4 start at beat %.6f\n", beat);
      PRUEF(std::fabs(beat / 3.0 - std::round(beat / 3.0)) < 1e-3);
    }
  }
  {  // 4
    Geraet g(ab.pfad);
    g.uhr(1);
    g.run(1);
    g.bis(48000 * 4);
    PRUEF(g.stand().fassung == 2);
    const std::size_t vor = g.aus.size();
    g.x.kern->device_neu_verbunden(P);   // running: the new cable gets no Stop
    g.bis(48000 * 5);
    for (std::size_t i = vor; i < g.aus.size(); ++i) PRUEF(g.aus[i].b == TICK);
    cdj::Befehl sn = g.x.neu(cdj::Befehl::SET_NEU, "andreas");
    sn.bpm = 100.0;
    g.x.sende(sn);
    const std::size_t neu = g.aus.size();
    g.eins();
    PRUEF(g.aus.size() > neu && g.aus[neu].b == STOP && g.aus[neu].s == 0);
    g.bis(48000 * 8);
    PRUEF(g.zaehle(START, 0) == 1 && g.stand().fassung == 0);   // never started again without a press
    const std::size_t v2 = g.aus.size();
    g.x.kern->device_neu_verbunden(P);
    g.eins();
    PRUEF(g.aus.size() > v2 && g.aus[v2].b == STOP);
  }
  {  // 5 a lead change while running: ticks counted from Start stay one per 1/24 beat
    Geraet g(ab.pfad);
    g.uhr(1);
    g.run(1);
    g.bis(48000 * 4);
    g.lead(9000);   // ten ticks forward at once
    g.bis(48000 * 6);
    g.lead(200);    // and back
    g.bis(48000 * 9);
    const Byte* s = g.erstes(START);
    PRUEF(s != nullptr);
    if (s) {
      const int n_ticks = g.zaehle(TICK, s->s);
      const double start_beat = std::round(g.x.kern->karte().beat_at(static_cast<double>(s->s)));
      const double soll = (g.x.kern->karte().beat_at(static_cast<double>(g.x.kern->sample() + 200)) - start_beat) * 24.0;
      std::printf("5: %d ticks since Start, %.2f expected\n", n_ticks, soll);
      PRUEF(std::fabs(n_ticks - soll) <= 1.0);
    }
    PRUEF(g.zaehle(STOP) == 1);   // only the one from turning the clock on
  }
  {  // 6 the clicks of the fake on the beat
    Geraet g(ab.pfad);
    constexpr int64_t D = 612;
    g.verbinde(1, D, true);
    g.quellen();
    g.lead_soll = D + N;
    g.lead(D + N);
    g.uhr(1);
    g.run(1);
    g.bis(48000);
    cdj::Befehl r = g.x.neu(cdj::Befehl::TEMPO_RAMPE, "andreas");
    r.ab_beat = 16.0;
    r.ziel_bpm = 122.0;
    r.dauer_beats = 16.0;
    g.x.sende(r);
    g.bis(48000 * 20);
    std::printf("6: %d clicks on the beat, %d off\n", g.fakes[0].beat_gut, g.fakes[0].beat_falsch);
    PRUEF(g.fakes[0].beat_gut > 30 && g.fakes[0].beat_falsch == 0);
  }
  for (const int64_t d : {int64_t{0}, int64_t{300}, int64_t{4000}})   // 7
    for (const int art : {0, 1}) {
      Geraet g(ab.pfad);
      g.verbinde(2, d, false);
      g.quellen();
      g.lead(1234);   // the measurement does not depend on the lead in force
      g.uhr(1);
      g.bis(48000);
      const int64_t q = g.probe(2, art);
      g.bis(48000 * 3);
      int samples = -99, quantum = 0;
      PRUEF(g.probe_da(q, samples, quantum));
      std::printf("7: delay %lld, art %d: measured %d (quantum %d)\n", static_cast<long long>(d), art, samples, quantum);
      PRUEF(std::llabs(samples - (d + N)) <= 1 && quantum == N);
      PRUEF(g.x.quittung(q, 1) && g.x.quittung(q, 3));
      if (art == 0) {
        PRUEF(g.zaehle(START) == 1 && g.zaehle(STOP, 48000) == 1);
      } else {
        PRUEF(g.zaehle(START) == 0 && g.noten.size() == 2 && (g.noten[0].b & 0xF0) == 0x90 && (g.noten[1].b & 0xF0) == 0x80);
      }
      PRUEF(g.stand().fassung == 0);
    }
  {  // 7 a quiet instrument: a real one was heard with its first hit at 0.012 to 0.02 over a floor of 0.0001 (Electribe at the S8, 2026-12-23)
    Geraet g(ab.pfad);
    g.verbinde(2, 200, false);
    g.x.ein_quelle[2] = [&g](int64_t s) { return g.fakes[0].klicks.count(s) ? 0.012f : (s % 2 ? 0.0001f : -0.0001f); };
    g.uhr(1);
    g.bis(48000);
    const int64_t q = g.probe(2, 0);
    g.bis(48000 * 3);
    int samples = -99, quantum = 0;
    PRUEF(g.probe_da(q, samples, quantum));
    std::printf("7: a quiet instrument: measured %d\n", samples);
    PRUEF(std::llabs(samples - (200 + N)) <= 1);
  }
  {  // 7 silence, and a noise floor raises the threshold
    Geraet g(ab.pfad);
    g.x.ein_quelle[1] = [](int64_t s) { return s % 2 ? 0.01f : -0.01f; };
    g.uhr(1);
    g.bis(48000);
    const int64_t q = g.probe(1, 0);
    g.bis(48000 * 3);
    int samples = -99, quantum = 0;
    PRUEF(g.probe_da(q, samples, quantum) && samples == -1);
    PRUEF(g.zaehle(STOP, 48000) == 1);
  }
  {  // 8
    Geraet g(ab.pfad);
    constexpr int64_t DA = 300, DB = 1000;
    g.verbinde(1, DA, false);
    g.verbinde(2, DB, false);
    g.quellen();
    g.lead(DB + N);
    input_setzen(g.x, 1, 1, static_cast<int>(DB - DA));
    input_setzen(g.x, 2, 2, 0);
    g.uhr(1);
    g.bis(2 * SPB);
    cdj::Mitschnitt* a = bestelle(g.x, 1);
    cdj::Mitschnitt* b = bestelle(g.x, 2);
    g.bis(3 * SPB);
    g.run(1);   // Start on beat 4
    g.bis(12 * SPB);
    const auto erster = [](const cdj::Mitschnitt* mt) {
      for (int64_t i = 0; i < mt->frames; ++i)
        if (mt->daten[static_cast<std::size_t>(2 * i)] != 0.0f) return mt->ab_sample + i;
      return int64_t{-1};
    };
    const int64_t sa = erster(a), sb = erster(b);
    std::printf("8: clicks at %lld and %lld, bar one at %lld\n", static_cast<long long>(sa), static_cast<long long>(sb), static_cast<long long>(4 * SPB));
    PRUEF(sa == 4 * SPB && sb == 4 * SPB);
    delete a;
    delete b;
  }
  {  // 9
    Geraet g(ab.pfad);
    const int64_t a = g.befehl(cdj::Befehl::EXT_CLOCK, 1, 1), b = g.run(1), c = g.lead(24001), d = g.lead(-1), e = g.probe(1, 0),
                  f = g.befehl(cdj::Befehl::EXT_RUN, 0, 1), h = g.probe(0, 0), i = g.probe(1, 2);
    g.bis(4 * N);
    for (const int64_t id : {a, b, c, d, e, f, h, i}) {
      PRUEF(g.x.quittung(id, 6) != nullptr);
      PRUEF(!g.x.quittung(id, 3));
    }
    PRUEF(g.aus.empty());
    g.uhr(1);
    g.run(1, "cypher");
    g.bis(48000 * 3);
    PRUEF(g.stand().fassung == 2);
    const int64_t p = g.probe(1, 0);
    g.bis(48000 * 3 + 4 * N);
    PRUEF(g.x.quittung(p, 6) && g.x.quittung(p, 6)->grund == "ueberlappung");
    g.x.sende(g.x.neu(cdj::Befehl::KI_STOPP, "andreas"));
    g.bis(48000 * 4);
    PRUEF(g.stand().fassung == 0 && g.zaehle(STOP) == 2);
    const int64_t j = g.run(1, "cypher");
    g.bis(48000 * 4 + 4 * N);
    PRUEF(g.x.quittung(j, 6) && g.x.quittung(j, 6)->grund == "ki_gestoppt");
  }
  {  // 10
    Geraet g(ab.pfad);
    g.verbinde(1, 100, false);
    g.quellen();
    g.uhr(1);
    g.bis(48000);
    g.probe(1, 0);
    g.x.abholen = true;
    g.aus.reserve(1 << 16);
    g.noten.reserve(1 << 10);
    g_allokationen = 0;
    g.x.bewachen = true;
    for (int i = 0; i < 200; ++i) g.x.zyklen(g.x.kern->sample() + 1);
    g.run(1);
    for (int i = 0; i < 2000; ++i) g.x.zyklen(g.x.kern->sample() + 1);
    g.x.bewachen = false;
    std::printf("10: %ld allocations\n", g_allokationen);
    PRUEF(g_allokationen == 0);
  }
  PRUEF_ENDE();
}
