// Effect chains in the mixer (chain.h, INTERFACES section 1.5 "Effect chains"): CHAIN_SLOTS graphs in series on every console strip and the DJ master.
// Signal on deck/1, read at the master sum (before master level and limiter). Time is the mixer's own sample count.
//  (a) no graph: the sum is the input; an echo in slot 1 is bit-identical to the same graph run alone, once it is faded in
//  (b) the tail of an echo survives off, remove, replace and reorder: compared with a run in which nothing changes
//  (c) no change makes a step above the click threshold, on a running sine and on a full signal, also a change within a change
//  (d) a graph that sounds on its own ends CHAIN_TAIL_MAX after it was removed; a second replacement fades the older one out quickly
//  (e) the dry path is delayed by the latency of the loaded graph, on or off; latencies add up
//  (f) silent slots sleep and wake; an off and silent slot costs nothing
//  (g) strips and master are separate; no allocation in the callback (alloc_intercept.h)
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <functional>
#include <memory>
#include <sstream>
#include <string>
#include <vector>

#include "cypherdj/cypher_bk_ffi.h"
#include "cypherdj/mixer.h"
#include "check.h"
#include "jump_measure.h"
#include "alloc_intercept.h"   // last: replaces malloc and relatives

namespace sw = cypherdj::stellwerk;

constexpr int N = 256;
constexpr double PI = 3.14159265358979323846;

static CypherBk* graph(const std::string& json) {
  char f[256] = {};
  CypherBk* g = cypher_bk_neu(json.c_str(), 48000.0, f, sizeof f);
  if (!g) std::fprintf(stderr, "graph: %s\n", f);
  PRUEF(g != nullptr);
  return g;
}
// input -> one stereo node -> output
static std::string kette(const std::string& name, const std::string& knoten) {
  return R"({"format":"baukasten/2","name":")" + name + R"(","stimmen":1,"knoten":[{"id":"e","art":"eingang"},)" + knoten +
         R"(,{"id":"o","art":"ausgang"}],"kanten":[{"von":"e.l","nach":"d.l"},{"von":"e.r","nach":"d.r"},{"von":"d.l","nach":"o.l"},{"von":"d.r","nach":"o.r"}]})";
}
static std::string echo(double ms, double fb) {
  return kette("echo", R"({"id":"d","art":"delay","zeit":)" + std::to_string(ms) + R"(,"fb":)" + std::to_string(fb) + R"(,"mix":1,"max":1000})");
}
static std::string limiter(double vorlauf_ms) {
  return kette("lim", R"({"id":"d","art":"limiter","decke":0,"vorlauf":)" + std::to_string(vorlauf_ms) + R"(,"release":100})");
}
static std::string mal(double faktor) {
  return R"({"format":"baukasten/2","name":"mal","stimmen":1,"knoten":[{"id":"e","art":"eingang"},{"id":"a","art":"mul","b":)" + std::to_string(faktor) +
         R"(},{"id":"b","art":"mul","b":)" + std::to_string(faktor) +
         R"(},{"id":"o","art":"ausgang"}],"kanten":[{"von":"e.l","nach":"a.a"},{"von":"e.r","nach":"b.a"},{"von":"a.aus","nach":"o.l"},{"von":"b.aus","nach":"o.r"}]})";
}
static const char* DURCH =
    R"({"format":"baukasten/2","name":"durch","stimmen":1,"knoten":[{"id":"e","art":"eingang"},{"id":"o","art":"ausgang"}],"kanten":[{"von":"e.l","nach":"o.l"},{"von":"e.r","nach":"o.r"}]})";
static const char* KONST =   // a generator: 0.3 on both channels whatever comes in
    R"({"format":"baukasten/2","name":"konst","stimmen":1,"knoten":[{"id":"c","art":"konst","wert":0.3},{"id":"o","art":"ausgang"}],"kanten":[{"von":"c.aus","nach":"o.x"}]})";

using Quelle = std::function<float(int64_t)>;
static Quelle sinus(double amp) {
  return [amp](int64_t t) { return static_cast<float>(amp * std::sin(2.0 * PI * 1000.0 * static_cast<double>(t) / 48000.0)); };
}
static Quelle stoss(int64_t bis, double amp) {   // a sine burst from 0 to bis, then silence
  Quelle s = sinus(amp);
  return [s, bis](int64_t t) { return t < bis ? s(t) : 0.0f; };
}
static float voll(int64_t t) {   // three tones, peak near full scale
  const double x = static_cast<double>(t) * 2.0 * PI / 48000.0;
  return static_cast<float>(0.3 * (std::sin(131.0 * x) + std::sin(997.0 * x + 1.0) + std::sin(1753.0 * x + 2.0)));
}

struct Lauf {
  std::unique_ptr<sw::ReglerTabelle> tab_ = std::make_unique<sw::ReglerTabelle>();   // heap: the table is too large for the stack
  sw::ReglerTabelle& tab = *tab_;
  std::unique_ptr<cdj::Mixer> m;
  float ml[N], mr[N], cl[N], cr[N];
  int64_t t = 0;
  Quelle q;
  int kanal = 0;            // the place that gets the signal
  std::vector<float> aus;   // master sum, left
  std::vector<std::pair<int64_t, std::function<void(Lauf&)>>> plan;   // changes before the block that starts at this sample
  int frei = 0;
  explicit Lauf(Quelle quelle) : m(std::make_unique<cdj::Mixer>(tab)), q(std::move(quelle)) {
    setze("deck/1/fader", 0.0f);
    setze("deck/2/fader", 0.0f);
    aus.reserve(1 << 20);
  }
  int zeile(const std::string& pfad) {
    const int r = tab.suche(pfad.c_str());
    PRUEF(r >= 0);
    return r;
  }
  void setze(const std::string& pfad, float w) { m->setze_sofort(zeile(pfad), w); }
  void slot(int s, CypherBk* g, int strip = 0) { m->setze_chain_graph(strip, s - 1, g); }   // slot 1..4
  void bei(int64_t sample, std::function<void(Lauf&)> f) { plan.emplace_back(sample, std::move(f)); }
  void block() {
    for (size_t p = 0; p < plan.size(); ++p)   // a change may plan further changes
      if (plan[p].first >= t && plan[p].first < t + N) {
        const auto f = plan[p].second;
        f(*this);
      }
    for (int i = 0; i < N; ++i) {
      const float x = q(t + i);
      m->eingang_l(kanal)[i] = x;
      m->eingang_r(kanal)[i] = x;
    }
    t += N;
    m->fx_takt(static_cast<double>(t) / 22500.0, 128.0 / 60.0 / 48000.0);
    m->verarbeite(N, ml, mr, cl, cr);
    aus.insert(aus.end(), m->master_summe_l(), m->master_summe_l() + N);
    CypherBk* f[8] = {};
    const int n = m->bk_frei(f, 8);
    for (int i = 0; i < n; ++i) cypher_bk_frei(f[i]);
    frei += n;
  }
  void bis(int64_t sample) {
    while (t < sample) block();
  }
};

// largest |a - b| in [von, bis), without the window [aus_von, aus_bis)
static float abstand(const std::vector<float>& a, const std::vector<float>& b, int64_t von, int64_t bis, int64_t aus_von = 0, int64_t aus_bis = 0) {
  float d = 0.0f;
  for (int64_t i = von; i < bis; ++i)
    if (i < aus_von || i >= aus_bis) d = std::max(d, std::fabs(a[static_cast<size_t>(i)] - b[static_cast<size_t>(i)]));
  return d;
}
static float spitze(const std::vector<float>& a, int64_t von, int64_t bis) {
  float p = 0.0f;
  for (int64_t i = von; i < bis; ++i) p = std::max(p, std::fabs(a[static_cast<size_t>(i)]));
  return p;
}

static void a_bitgleich() {
  Lauf ohne(sinus(0.5));
  ohne.bis(9600);
  int anders = 0;
  for (int64_t i = 0; i < ohne.t; ++i) anders += ohne.aus[static_cast<size_t>(i)] != ohne.q(i);
  PRUEF(anders == 0);
  const std::string e = echo(7.0, 0.5);
  const Quelle spaet = [](int64_t t) { return t < 1024 ? 0.0f : sinus(0.5)(t); };   // the signal starts after the graph is faded in
  Lauf mit(spaet);
  mit.slot(1, graph(e));
  mit.bis(48000);
  CypherBk* allein = graph(e);
  std::vector<float> ein(N), l(N), r(N);
  anders = 0;
  for (int64_t at = 0; at < 48000; at += N) {
    for (int i = 0; i < N; ++i) ein[static_cast<size_t>(i)] = spaet(at + i);
    cypher_bk_effekt(allein, ein.data(), ein.data(), l.data(), r.data(), N);
    for (int i = 0; i < N; ++i) anders += mit.aus[static_cast<size_t>(at + i)] != l[static_cast<size_t>(i)];
  }
  PRUEF(anders == 0);
  cypher_bk_frei(allein);
  // an order change on a chain that holds only slot 1 changes nothing
  Lauf um(spaet);
  um.slot(1, graph(e));
  um.bei(12288, [](Lauf& x) { x.setze("deck/1/order", 6.0f); });
  um.bis(48000);
  PRUEF(abstand(um.aus, mit.aus, 0, 48000) == 0.0f);
}

// (b) the tail of the echo in slot 1 against a run in which nothing changes
static void b_fahne() {
  constexpr int64_t WECHSEL = 9600, ENDE = 96000;
  const std::string e = echo(100.0, 0.6);
  struct Fall { const char* name; std::function<void(Lauf&)> was; int64_t luecke; float tol; };
  const Fall faelle[] = {
      {"off", [](Lauf& x) { x.setze("deck/1/on", 0.0f); }, 0, 1e-6f},
      {"remove", [](Lauf& x) { x.slot(1, nullptr); }, 0, 1e-6f},
      {"replace", [&](Lauf& x) { x.slot(1, graph(echo(33.0, 0.5))); }, 0, 1e-5f},
      {"reorder", [](Lauf& x) { x.setze("deck/1/order", 6.0f); }, 2 * cdj::CHAIN_REORDER_FADE + 2 * N, 1e-6f},
  };
  for (const Fall& f : faelle) {
    Lauf ref(stoss(4800, 0.5)), neu(stoss(4800, 0.5));
    for (Lauf* x : {&ref, &neu}) {
      x->slot(1, graph(e));
      x->slot(2, graph(DURCH));
    }
    neu.bei(WECHSEL, f.was);
    ref.bis(ENDE);
    neu.bis(ENDE);
    const int64_t von = WECHSEL - N, bis = f.luecke ? WECHSEL + f.luecke : von;   // the change takes effect at the start of its block
    const float d = abstand(neu.aus, ref.aus, 0, ENDE, von, bis);
    const float fahne = spitze(ref.aus, WECHSEL + 4800, ENDE);
    int64_t wo = -1;
    for (int64_t i = 0; i < ENDE && wo < 0; ++i)
      if ((i < von || i >= bis) && std::fabs(neu.aus[static_cast<size_t>(i)] - ref.aus[static_cast<size_t>(i)]) > f.tol) wo = i;
    std::printf("tail %-8s: distance to the running echo %.2e, tail peak %.3f, first difference at %lld\n", f.name, d, fahne, static_cast<long long>(wo));
    PRUEF(fahne > 0.05f);
    PRUEF(d <= f.tol);
  }
  // off and on again: a signal after "off" passes dry, the echo does not take it in
  Lauf aus(stoss(96000, 0.5)), nie(stoss(96000, 0.5));
  aus.slot(1, graph(e));
  aus.bei(0, [](Lauf& x) { x.setze("deck/1/on", 0.0f); });
  aus.bis(48000);
  nie.bis(48000);
  PRUEF(abstand(aus.aus, nie.aus, 960, 48000) <= 1e-6f);
  // mix: half of the way between dry and the graph
  Lauf halb(sinus(0.5));
  halb.setze("deck/1/mix", 0.5f);
  halb.slot(1, graph(mal(0.0)));
  halb.bis(9600);
  for (int64_t i = 960; i < 9600; ++i) {
    if (std::fabs(halb.aus[static_cast<size_t>(i)] - 0.5f * halb.q(i)) > 1e-6f) {
      PRUEF(false && "mix 0.5 of a muting graph is half of the input");
      break;
    }
  }
}

// (c) changes on a running signal: no step above the threshold. The largest second difference of a signal grows with its level: the limit is
// factor x the peak of the window. For a sine: its own curvature plus a half, which covers the corners of two gain ramps of 240 samples on top of
// each other; a step in the signal shows up with its full height in the second difference.
static void c_ohne_sprung(const char* name, const Quelle& q, double faktor) {
  struct Fall { const char* was; std::function<void(Lauf&)> vorher, wechsel; };
  auto leer = [](Lauf&) {};
  auto mit_echo = [](Lauf& x) {
    x.slot(1, graph(echo(5.0, 0.3)));
    x.slot(2, graph(mal(0.5)));
  };
  constexpr int64_t AT = 24000;
  const Fall faelle[] = {
      {"load", leer, [](Lauf& x) { x.slot(1, graph(echo(5.0, 0.3))); }},
      {"load generator", leer, [](Lauf& x) { x.slot(2, graph(KONST)); }},
      {"off", mit_echo, [](Lauf& x) { x.setze("deck/1.2/on", 0.0f); }},
      {"off on", mit_echo, [](Lauf& x) { x.setze("deck/1/on", 0.0f); x.bei(x.t + 2 * N, [](Lauf& y) { y.setze("deck/1/on", 1.0f); }); }},
      {"mix", mit_echo, [](Lauf& x) { x.setze("deck/1.2/mix", 0.1f); }},
      {"replace", mit_echo, [](Lauf& x) { x.slot(2, graph(mal(-1.0))); }},
      {"remove", mit_echo, [](Lauf& x) { x.slot(1, nullptr); }},
      {"add", mit_echo, [](Lauf& x) { x.slot(3, graph(mal(-1.0))); }},
      {"reorder", mit_echo, [](Lauf& x) { x.setze("deck/1/order", 6.0f); }},
      {"latency in", mit_echo, [](Lauf& x) { x.slot(3, graph(limiter(1.0))); }},
      {"change in a change", mit_echo,
       [](Lauf& x) {   // one change per block (256 samples), each inside the 480 sample fade of the one before
         x.slot(2, graph(mal(-1.0)));
         x.bei(x.t + N, [](Lauf& y) { y.slot(2, graph(DURCH)); });
         x.bei(x.t + 2 * N, [](Lauf& y) { y.slot(2, graph(mal(0.25))); });
         x.bei(x.t + 3 * N, [](Lauf& y) { y.slot(2, nullptr); });
         x.bei(x.t + 4 * N, [](Lauf& y) { y.slot(2, graph(mal(-1.0))); });
       }},
      {"reorder in a change", mit_echo,
       [](Lauf& x) {
         x.slot(2, graph(mal(-1.0)));
         x.bei(x.t + N, [](Lauf& y) { y.setze("deck/1/order", 6.0f); });
         x.bei(x.t + 2 * N, [](Lauf& y) { y.setze("deck/1/order", 0.0f); });
         x.bei(x.t + 3 * N, [](Lauf& y) { y.setze("deck/1/order", 6.0f); y.setze("deck/1/on", 0.0f); });
       }},
  };
  double schlimmst = 0.0;
  for (const Fall& f : faelle) {
    Lauf x(q);
    f.vorher(x);
    x.bei(AT, f.wechsel);
    x.bis(AT + 48000);
    const sprung::Mass m = sprung::messe(x.aus, AT - 2400, AT + 48000);
    const double grenze = faktor * spitze(x.aus, AT - 2400, AT + 48000);
    if (m.d2 > grenze) std::fprintf(stderr, "%s, %s: step %.4f at %lld (limit %.4f)\n", name, f.was, m.d2, static_cast<long long>(m.ort2), grenze);
    schlimmst = std::max(schlimmst, m.d2 / grenze);
    PRUEF(m.d2 <= grenze);
    PRUEF(x.m->bk_verloren() == 0);
  }
  std::printf("no step, %s: largest second difference at %.2f of its limit\n", name, schlimmst);
}

// (d) a leaving graph that sounds on its own
static void d_ende() {
  constexpr int64_t AT = 9600, FRIST = cdj::CHAIN_TAIL_MAX;
  Lauf x(stoss(0, 0.0));
  x.slot(2, graph(KONST));
  x.bei(AT, [](Lauf& y) { y.slot(2, nullptr); });
  x.bis(AT + FRIST - 4800);
  PRUEF(std::fabs(x.aus[static_cast<size_t>(x.t - 1)] - 0.3f) < 1e-6f);   // still sounding
  PRUEF(x.frei == 0);
  PRUEF(x.m->chain_leaving(0, 1));
  x.bis(AT + FRIST + 4800);
  PRUEF(spitze(x.aus, AT + FRIST + cdj::CHAIN_FADE + 2 * N, x.t) == 0.0f);
  PRUEF(x.frei == 1);
  PRUEF(!x.m->chain_leaving(0, 1));
  PRUEF(!x.m->chain_occupied(0));
  // two replacements: the older leaving graph goes at once, one stays
  Lauf y(stoss(0, 0.0));
  y.slot(1, graph(KONST));
  y.bei(4800, [](Lauf& z) { z.slot(1, graph(KONST)); });
  y.bei(9600, [](Lauf& z) { z.slot(1, graph(mal(1.0))); });
  y.bis(9600 + 2400);
  PRUEF(y.frei == 1);
  PRUEF(y.m->chain_leaving(0, 0));
  // a removed graph that is silent goes after its hold, long before the limit
  Lauf z(stoss(4800, 0.5));
  z.slot(1, graph(mal(0.5)));
  z.bei(9600, [](Lauf& w) { w.slot(1, nullptr); });
  z.bis(9600 + 4 * 48000);   // the hold is 2 s at least
  PRUEF(z.frei == 1);
  PRUEF(!z.m->chain_occupied(0));
}

// (e) latency
static void e_latenz() {
  CypherBk* probe = graph(limiter(1.0));
  const int lat = static_cast<int>(cypher_bk_latenz(probe));
  PRUEF(lat == 47);
  {   // the graph itself delays by what it reports
    std::vector<float> x(N), l(N), r(N);
    for (int i = 0; i < N; ++i) x[static_cast<size_t>(i)] = sinus(0.5)(i);
    cypher_bk_effekt(probe, x.data(), x.data(), l.data(), r.data(), N);
    float d = 0.0f;
    for (int i = 64; i < N; ++i) d = std::max(d, std::fabs(l[static_cast<size_t>(i)] - x[static_cast<size_t>(i - lat)]));
    std::printf("limiter alone: distance to the input delayed by %d: %.2e\n", lat, d);
    PRUEF(d < 1e-6f);
  }
  cypher_bk_frei(probe);
  auto verzoegert = [](const Lauf& x, int64_t von, int64_t bis, int d) {
    float m = 0.0f;
    for (int64_t i = von; i < bis; ++i) m = std::max(m, std::fabs(x.aus[static_cast<size_t>(i)] - x.q(i - d)));
    std::printf("latency %3d in [%lld, %lld): distance to the delayed input %.2e\n", d, static_cast<long long>(von), static_cast<long long>(bis), m);
    return m;
  };
  Lauf x(sinus(0.5));
  x.slot(1, graph(limiter(1.0)));
  constexpr int64_t OFF = 37 * N, ON = 75 * N, ADD = 112 * N, WEG = 150 * N;   // block starts: a change takes effect there
  x.bei(OFF, [](Lauf& y) { y.setze("deck/1/on", 0.0f); });
  x.bei(ON, [](Lauf& y) { y.setze("deck/1/on", 1.0f); });
  x.bei(ADD, [](Lauf& y) { y.slot(3, graph(limiter(1.0))); y.setze("deck/1.3/on", 0.0f); });
  x.bei(WEG, [](Lauf& y) { y.slot(1, nullptr); y.slot(3, nullptr); });
  x.bis(57600);
  PRUEF(verzoegert(x, 960, OFF, lat) < 1e-5f);
  PRUEF(verzoegert(x, OFF + 960, ON, lat) == 0.0f);    // off: exactly the delayed dry signal
  PRUEF(verzoegert(x, ON + 960, ADD, lat) < 1e-5f);
  PRUEF(verzoegert(x, ADD + 960, WEG, 2 * lat) < 1e-5f);
  PRUEF(verzoegert(x, WEG + 4800, 57600, 0) == 0.0f);    // removed: no delay left
}

// (f) sleep and wake, cost
static int64_t uhr_ns = 0;
static int64_t uhr() noexcept { return uhr_ns += 100000; }   // every reading 100 us later: a computed graph "costs" 100 us per block

static void f_schlaf() {
  auto quelle = [](int64_t t) { return t < 4800 || (t >= 480000 && t < 484800) ? sinus(0.5)(t) : 0.0f; };
  const std::string e = echo(50.0, 0.3);
  Lauf wach(quelle), schlaf(quelle);
  wach.m->setze_schlaf(false);
  schlaf.m->setze_chain_clock(uhr);
  for (Lauf* x : {&wach, &schlaf}) x->slot(1, graph(e));
  schlaf.bis(9600);
  PRUEF(!schlaf.m->chain_asleep(0, 0));
  PRUEF(schlaf.m->chain_cost(0, 0) > 0.01f);   // 100 us of a 5333 us period
  schlaf.bis(384000);
  PRUEF(schlaf.m->chain_asleep(0, 0));
  PRUEF(schlaf.m->schlaeft(0));
  PRUEF(schlaf.m->chain_cost(0, 0) < 1e-4f);
  schlaf.bis(576000);
  wach.bis(576000);
  PRUEF(!wach.m->chain_asleep(0, 0));
  PRUEF(spitze(schlaf.aus, 480000, 576000) > 0.1f);
  PRUEF(abstand(schlaf.aus, wach.aus, 0, 576000) <= 1e-6f);
  // off with a running signal: nothing of the slot is computed after its tail
  Lauf aus(sinus(0.5));
  aus.m->setze_chain_clock(uhr);
  aus.slot(1, graph(e));
  aus.setze("deck/1/on", 0.0f);
  aus.bis(384000);
  PRUEF(aus.m->chain_asleep(0, 0));
  PRUEF(aus.m->chain_cost(0, 0) < 1e-4f);
  PRUEF(!aus.m->schlaeft(0));
}

// (h) a load into a slot that is still ringing out leaves the tail alone: the chip of the page invites exactly that
static void h_laden_in_die_fahne() {
  constexpr int64_t WEG = 9600, NEU = 19200, ENDE = 96000;
  Lauf ref(stoss(4800, 0.5)), neu(stoss(4800, 0.5));
  for (Lauf* x : {&ref, &neu}) {
    x->slot(1, graph(echo(100.0, 0.6)));
    x->bei(WEG, [](Lauf& y) { y.slot(1, nullptr); });
  }
  neu.bei(NEU, [](Lauf& y) { y.slot(1, graph(DURCH)); });
  ref.bis(ENDE);
  neu.bis(ENDE);
  const float fahne = spitze(ref.aus, NEU + 4800, ENDE), d = abstand(neu.aus, ref.aus, 0, ENDE);
  std::printf("load into a ringing slot: distance to the tail left alone %.2e, tail peak %.3f\n", d, fahne);
  PRUEF(fahne > 0.01f);
  PRUEF(d <= 1e-6f);
  PRUEF(neu.m->chain_leaving(0, 0));
}

// (i) a slot that is off and silent costs nothing, also a graph without a sleep bound (cypher_bk_ruhe 0)
static const char* OHNE_GRENZE =   // the input plus a knob at 0: silent in, silent out, but not eligible for the stage sleep
    R"({"format":"baukasten/2","name":"ohne","stimmen":1,"knoten":[{"id":"e","art":"eingang"},{"id":"c","art":"regler","nr":1,"min":0,"max":1,"vorgabe":0},{"id":"a","art":"add"},{"id":"o","art":"ausgang"}],"kanten":[{"von":"e.l","nach":"a.a"},{"von":"c.aus","nach":"a.b"},{"von":"a.aus","nach":"o.x"}]})";

static std::string demo(const std::string& name) {   // a shipped effect graph
  const std::string hier = __FILE__;   // ninja passes it relative to the build folder, where ctest runs the test
  std::ifstream f(hier.substr(0, hier.rfind('/')) + "/../../instruments/modular_dsp/demos/" + name + ".json");
  std::stringstream s;
  s << f.rdbuf();
  return s.str();
}

static void i_aus_ohne_grenze() {
  CypherBk* g = graph(OHNE_GRENZE);
  PRUEF(cypher_bk_ruhe(g) == 0);
  Lauf x(sinus(0.5));
  x.m->setze_chain_clock(uhr);
  x.slot(1, g);
  x.bis(9600);
  PRUEF(!x.m->chain_asleep(0, 0) && x.m->chain_cost(0, 0) > 0.01f);
  x.setze("deck/1/on", 0.0f);
  x.bis(9600 + 12 * 48000);
  PRUEF(x.m->chain_asleep(0, 0));
  PRUEF(x.m->chain_cost(0, 0) < 1e-4f);
  PRUEF(abstand(x.aus, x.aus, x.t - N, x.t) == 0.0f && spitze(x.aus, x.t - N, x.t) > 0.4f);   // the dry signal passes
  x.setze("deck/1/on", 1.0f);
  x.bis(x.t + 9600);
  PRUEF(!x.m->chain_asleep(0, 0) && x.m->chain_cost(0, 0) > 0.01f);
  // on with a silent input: such a graph may start by itself, it is computed
  Lauf still(stoss(0, 0.0));
  still.m->setze_chain_clock(uhr);
  still.slot(1, graph(OHNE_GRENZE));
  still.setze("deck/1/on", 0.0f);
  still.bis(10 * 48000);
  PRUEF(still.m->chain_asleep(0, 0));
  still.setze("deck/1/on", 1.0f);
  still.bis(still.t + 9600);
  PRUEF(!still.m->chain_asleep(0, 0));
  // shipped graphs without a sleep bound, off under a running signal
  for (const char* name : {"fx-drive", "fx-shimmer"}) {
    CypherBk* d = graph(demo(name));
    PRUEF(cypher_bk_ruhe(d) == 0);
    Lauf y(sinus(0.5));
    y.m->setze_chain_clock(uhr);
    y.slot(1, d);
    y.bis(9600);
    y.setze("deck/1/on", 0.0f);
    y.bis(40 * 48000);
    std::printf("%s off for 40 s: asleep %d, cost %.4f\n", name, y.m->chain_asleep(0, 0) ? 1 : 0, y.m->chain_cost(0, 0));
    PRUEF(y.m->chain_asleep(0, 0));
    PRUEF(y.m->chain_cost(0, 0) < 1e-4f);
  }
}

// (j) a build up ends with its slot: switched off, removed or replaced, the output is the input again and stays so; nothing of the old
// build comes back when the slot is switched on, and a Fire on the switched off slot starts nothing
static void j_build_up() {
  constexpr int64_t CUT = 1400 * N, AGAIN = 1800 * N, END = 2400 * N;   // beat = sample / 22500: the 4 bar build runs from beat 4 to 20
  struct Case { const char* name; std::function<void(Lauf&)> what; };
  const Case cases[] = {
      {"off", [](Lauf& x) { x.setze("deck/1/on", 0.0f); }},
      {"remove", [](Lauf& x) { x.slot(1, nullptr); }},
      {"replace", [](Lauf& x) { x.slot(1, graph(DURCH)); }},
  };
  for (const Case& c : cases) {
    CypherBk* g = graph(demo("fx-build-up"));
    cypher_bk_regler(g, 2, 0.4f);   // Bars: 4
    cypher_bk_regler(g, 4, 1.0f);   // Riser full
    cypher_bk_regler(g, 5, 1.0f);   // Roll 1/32
    auto tap = [g](Lauf& x) {
      cypher_bk_regler(g, 1, 1.0f);
      x.bei(x.t + 4 * N, [g](Lauf&) { cypher_bk_regler(g, 1, 0.0f); });
    };
    Lauf x(sinus(0.5));
    x.slot(1, g);
    x.bei(8 * N, tap);
    x.bei(CUT, c.what);
    const bool stays = std::string(c.name) == "off";
    if (stays) {
      x.bei(CUT + 40 * N, tap);   // Fire on the switched off slot
      x.bei(AGAIN, [](Lauf& y) { y.setze("deck/1/on", 1.0f); });
    }
    x.bis(END);
    float before = 0.0f, after = 0.0f;
    for (int64_t i = CUT - 24000; i < CUT; ++i) before = std::max(before, std::fabs(x.aus[static_cast<size_t>(i)] - x.q(i)));
    for (int64_t i = CUT + 960; i < END; ++i) after = std::max(after, std::fabs(x.aus[static_cast<size_t>(i)] - x.q(i)));
    std::printf("build up, slot %-7s: distance to the input while it builds %.3f, afterwards %.2e\n", c.name, before, after);
    PRUEF(before > 0.1f);
    PRUEF(after <= 1e-6f);
  }
  // switched on again, a new Fire builds as before
  CypherBk* g = graph(demo("fx-build-up"));
  cypher_bk_regler(g, 2, 0.4f);
  cypher_bk_regler(g, 4, 1.0f);
  Lauf x(sinus(0.5));
  x.slot(1, g);
  x.setze("deck/1/on", 0.0f);
  x.bis(400 * N);
  x.setze("deck/1/on", 1.0f);
  x.bei(408 * N, [g](Lauf&) { cypher_bk_regler(g, 1, 1.0f); });
  x.bis(1400 * N);
  float d = 0.0f;
  for (int64_t i = 1300 * N; i < 1400 * N; ++i) d = std::max(d, std::fabs(x.aus[static_cast<size_t>(i)] - x.q(i)));
  PRUEF(d > 0.1f);
}

// (g) strips and master, no allocation
static void g_zuege() {
  Lauf x(sinus(0.5));
  x.slot(1, graph(mal(0.5)));
  x.slot(4, graph(mal(0.5)));
  x.slot(2, graph(mal(0.5)), 1);                     // deck/2: no signal there
  x.slot(3, graph(mal(0.5)), cdj::CHAIN_MASTER);     // master.3
  x.slot(1, graph(mal(0.5)), cdj::CHAIN_MASTER);
  x.bis(9600);
  for (int64_t i = 4800; i < 9600; ++i)
    if (x.aus[static_cast<size_t>(i)] != x.q(i) / 16.0f) {
      PRUEF(false && "four halving graphs: two on deck/1, two on the master");
      break;
    }
  x.setze("master.3/on", 0.0f);
  x.bis(19200);
  for (int64_t i = 14400; i < 19200; ++i)
    if (x.aus[static_cast<size_t>(i)] != x.q(i) / 8.0f) {
      PRUEF(false && "master.3 off");
      break;
    }
  CypherBk* neu = graph(mal(1.0));
  CypherBk* weg = graph(mal(1.0));
  x.aus.reserve(x.aus.size() + 200 * N);
  x.plan.clear();
  const int r_order = x.zeile("deck/1/order");
  abfang_an();
  x.m->setze_chain_graph(0, 1, neu);
  x.m->setze_chain_graph(0, 2, weg);
  x.m->setze_sofort(r_order, 23.0f);
  for (int k = 0; k < 40; ++k) x.block();
  x.m->setze_chain_graph(0, 2, nullptr);
  for (int k = 0; k < 40; ++k) x.block();
  const long allokationen = abfang_aus();
  PRUEF(!ALLOC_ABFANG_VERFUEGBAR || allokationen == 0);
}

int main() {
  a_bitgleich();
  b_fahne();
  const double sine_curve = 4.0 * std::pow(std::sin(PI * 1000.0 / 48000.0), 2);
  c_ohne_sprung("sine", sinus(0.5), 1.5 * sine_curve);
  c_ohne_sprung("full signal", voll, 0.045);
  d_ende();
  e_latenz();
  f_schlaf();
  g_zuege();
  h_laden_in_die_fahne();
  i_aus_ohne_grenze();
  j_build_up();
  PRUEF_ENDE();
}
