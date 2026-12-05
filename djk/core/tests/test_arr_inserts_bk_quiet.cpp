// Stage sleep of the Baukasten insert stages (ArrInserts, decision D1..D5). Direct ArrInserts driver, one strip, blocks of 256 at 48 kHz.
// Cases:
//  1 ruhe_stille_schlaeft     an eligible graph with silent input is asleep from the first block: no device call, zeros out, the bypass blend and the stage stay as they are
//  2 ruhe_zwilling            a stage that sleeps and wakes answers like a twin that never slept (outputs differ by less than 2e-6): a burst, a long silence (the stage sleeps), a knob change WHILE it sleeps,
//                             then a second burst. The knob change does not wake it, the waking block plays the new value at once
//  3 ruhe_haelt_nach_signal   it falls asleep only after input and own output were quiet for the hold time (max(2 s, 2 x bound)), neither earlier nor much later
//  4 ruhe_leise_wecken        an input of 5e-8 (below the threshold of 1e-7) keeps it asleep, an input of 2e-7 wakes it with that block
//  5 ruhe_untauglich          a graph with an oscillator on the output is computed in every block, also with the switch on
//  6 ruhe_aus_rechnet_immer   the switch off (the default, as in the render and in every other test) computes every block
//  7 ruhe_neue_instanz        a new instance (graph swap, new owner) and a reset sleep at once and wake on the first loud block; a NaN input wakes it and reaches the guard
//  9 ruhe_waechter           no allocation, lock, sleep or free in 3000 blocks of sleeping, waking, knob moves while asleep, swap and reset (the allocation watcher; skipped under a sanitizer)
// 11 ruhe_schleife_wacht     echo graph, feedback 0.9, mix 0: after one impulse the output is silent while the loop rings. The stage stays awake while it rings (inner peak), raising the mix in the silence gives
//                             the same echoes as a twin that never slept, and it sleeps only after the loop fell below the threshold plus the hold
// 12 ruhe_zeit_laeuft_weiter  a free-running LFO tremolo: burst, 12 s of silence (asleep), burst. From the wake on it equals the twin that never slept (1e-5): the device was told how long it slept
//  8 ruhe_zeitmessung         ten stages (the production graphs) asleep against awake: the callback time of a block, printed, asleep at least 5 times cheaper
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstring>
#include <fstream>
#include <functional>
#include <memory>
#include <string>
#include <vector>

#include "cypherdj/arr_inserts.h"
#include "cypherdj/cypher_bk_ffi.h"
#include "check.h"
#include "alloc_intercept.h"   // last: replaces malloc and relatives

using cdj::ArrInsArt;
using cdj::ArrStufe;

bool g_waechter = false;

namespace {

std::string lies(const std::string& pfad) {
  std::ifstream f(pfad, std::ios::binary);
  return std::string((std::istreambuf_iterator<char>(f)), std::istreambuf_iterator<char>());
}
std::string demo(const char* name) { return lies(std::string(CYPHERDJ_DJK) + "/instruments/modular_dsp/demos/" + name + ".json"); }

// an echo (100 ms, no feedback, max 200 ms) whose mix is the knob k1: eligible, no free-running source, ends exactly 100 ms after the input
const char* G_ECHO =
    R"({"format":"baukasten/2","name":"t-echo","stimmen":1,"knoten":[{"id":"ein","art":"eingang"},{"id":"k","art":"regler","nr":1,"min":0,"max":1,"vorgabe":0.2},)"
    R"({"id":"d","art":"delay","zeit":100,"fb":0,"max":200,"daempf":0},{"id":"aus","art":"ausgang"}],)"
    R"("kanten":[{"von":"ein.l","nach":"d.l"},{"von":"ein.r","nach":"d.r"},{"von":"k.aus","nach":"d.mix"},{"von":"d.l","nach":"aus.l"},{"von":"d.r","nach":"aus.r"}]})";
// the same echo with feedback 0.9: a loop that rings a long time after one impulse, silent at the output while the mix (k1) is 0
const char* G_ECHO_FB =
    R"({"format":"baukasten/2","name":"t-echo-fb","stimmen":1,"knoten":[{"id":"ein","art":"eingang"},{"id":"k","art":"regler","nr":1,"min":0,"max":1,"vorgabe":0},)"
    R"({"id":"d","art":"delay","zeit":100,"fb":0.9,"max":200,"daempf":0},{"id":"aus","art":"ausgang"}],)"
    R"("kanten":[{"von":"ein.l","nach":"d.l"},{"von":"ein.r","nach":"d.r"},{"von":"k.aus","nach":"d.mix"},{"von":"d.l","nach":"aus.l"},{"von":"d.r","nach":"aus.r"}]})";
// a tremolo: the input times a free-running LFO, its rate is the knob k1
const char* G_TREMOLO =
    R"({"format":"baukasten/2","name":"t-tremolo","stimmen":1,"knoten":[{"id":"ein","art":"eingang"},{"id":"aus","art":"ausgang"},{"id":"k","art":"regler","nr":1,"min":0.5,"max":8,"vorgabe":0.37},)"
    R"({"id":"m","art":"lfo","form":0},{"id":"x","art":"mul"},{"id":"y","art":"mul"}],)"
    R"("kanten":[{"von":"k.aus","nach":"m.rate"},{"von":"ein.l","nach":"x.a"},{"von":"m.aus","nach":"x.b"},{"von":"ein.r","nach":"y.a"},{"von":"m.aus","nach":"y.b"},{"von":"x.aus","nach":"aus.l"},{"von":"y.aus","nach":"aus.r"}]})";
// a sine on the left output next to the input: makes sound from time alone
const char* G_SINUS =
    R"({"format":"baukasten/2","name":"t-sinus","stimmen":1,"knoten":[{"id":"ein","art":"eingang"},{"id":"s","art":"sinus","hz":440},{"id":"aus","art":"ausgang"}],)"
    R"("kanten":[{"von":"s.aus","nach":"aus.l"},{"von":"ein.r","nach":"aus.r"}]})";

struct Graph {
  CypherBk* h = nullptr;
  uint64_t gen = 0;
  Graph(const std::string& text, uint64_t g) : gen(g) {
    char fehler[256] = {};
    h = cypher_bk_neu(text.c_str(), 48000.0, fehler, sizeof fehler);
    if (!h) std::fprintf(stderr, "graph: %s\n", fehler);
    PRUEF(h != nullptr);
  }
  ~Graph() { cypher_bk_frei(h); }
  Graph(const Graph&) = delete;
  ArrStufe stufe(int slot) const {
    ArrStufe s;
    s.art = ArrInsArt::bk;
    s.slot = static_cast<uint8_t>(slot);
    s.an = true;
    s.bk = h;
    s.bk_gen = gen;
    s.latenz = static_cast<uint16_t>(cypher_bk_latenz(h));
    return s;
  }
};

constexpr int M = 256;

struct Direkt {
  std::unique_ptr<cdj::ArrInserts> ins_p = std::make_unique<cdj::ArrInserts>();
  cdj::ArrInserts& ins = *ins_p;
  std::vector<cdj::ArrKette> ketten = std::vector<cdj::ArrKette>(cdj::ARR_KETTEN);
  std::vector<float> l, r;   // everything the strip played
  double beat = 0.0, bps = 128.0 / 60.0 / 48000.0;
  explicit Direkt(bool ruhe) { ins.setze_bk_ruhe(ruhe); }
  void kette(int strip, std::initializer_list<ArrStufe> st) {
    cdj::ArrKette& k = ketten[strip];
    k.n = 0;
    for (const ArrStufe& x : st) k.st[k.n++] = x;
  }
  void tausche() { ins.tausche(ketten.data()); }
  int g(int n = 0) const { return cdj::ins_global(ArrInsArt::bk, n); }
  void zeile(int n, int param, float w) { ins.setze_sofort(g(n), param, w); }
  // one block of the strip with the mono input `x` (m samples)
  void block(int strip, const float* x, int m = M) {
    float bl[M], br[M];
    for (int i = 0; i < m; ++i) bl[i] = br[i] = x[i];
    ins.takt(beat, bps);
    ins.kette(strip, &ketten[strip], bl, br, m);
    beat += static_cast<double>(m) * bps;
    l.insert(l.end(), bl, bl + m);
    r.insert(r.end(), br, br + m);
  }
  void stille(int strip, int bloecke, float pegel = 0.0f) {
    std::vector<float> x(M, pegel);
    for (int b = 0; b < bloecke; ++b) block(strip, x.data());
  }
  void ton(int strip, int bloecke, float amp = 0.5f) {
    std::vector<float> x(M);
    for (int b = 0; b < bloecke; ++b) {
      for (int i = 0; i < M; ++i) x[i] = amp * std::sin(0.0576f * static_cast<float>((l.size() + i) % 100000));
      block(strip, x.data());
    }
  }
};

float groesster_unterschied(const Direkt& a, const Direkt& b, size_t von = 0) {
  float m = 0.0f;
  for (size_t i = von; i < a.l.size() && i < b.l.size(); ++i) m = std::max({m, std::fabs(a.l[i] - b.l[i]), std::fabs(a.r[i] - b.r[i])});
  return m;
}
float spitze(const std::vector<float>& x, size_t von, size_t bis) {
  float m = 0.0f;
  for (size_t i = von; i < bis && i < x.size(); ++i) m = std::max(m, std::fabs(x[i]));
  return m;
}

}  // namespace

int main() {
  Graph echo(G_ECHO, 1);
  const uint64_t grenze = cypher_bk_ruhe(echo.h);
  std::printf("echo graph: bound %llu samples\n", static_cast<unsigned long long>(grenze));
  PRUEF(grenze == 16384);   // the longest single ring: 200 ms + 8 = 9608 -> 16384 (the two channels run in parallel, no sum)

  {  // 1 ruhe_stille_schlaeft
    Direkt d(true);
    d.zeile(0, 0, 1.0f);
    d.kette(0, {echo.stufe(0)});
    d.tausche();
    PRUEF(d.ins.bk_schlaeft(d.g()));   // a new stage with no input yet is asleep at once
    d.stille(0, 100);
    PRUEF(d.ins.bk_aufrufe(d.g()) == 0);
    PRUEF(d.ins.bk_schlaeft(d.g()));
    PRUEF(spitze(d.l, 0, d.l.size()) == 0.0f && spitze(d.r, 0, d.r.size()) == 0.0f);
    // the bypass: the row `an` 0 passes the (silent) input, the stage still asleep, and a loud signal through the bypass is untouched
    d.zeile(0, 0, 0.0f);
    d.ton(0, 40);
    PRUEF(d.ins.bk_aufrufe(d.g()) <= 3);   // the blend out of the stage runs a few blocks (the loud input wakes it for them), then it is fully off and computes nothing; the signal passes
    PRUEF(spitze(d.l, d.l.size() - 40 * M, d.l.size()) > 0.4f);
  }

  {  // 2 ruhe_zwilling
    const auto lauf = [&](bool ruhe) {
      auto d = std::make_unique<Direkt>(ruhe);
      d->zeile(0, 0, 1.0f);
      d->zeile(0, 1, 0.2f);
      d->kette(0, {echo.stufe(0)});
      d->tausche();
      d->stille(0, 20);
      d->ton(0, 30);                 // burst, with the echo behind it
      d->stille(0, 600);             // 154k samples of silence: the stage sleeps after the hold of 96000
      d->zeile(0, 1, 0.8f);          // the knob moves while it sleeps
      d->stille(0, 50);
      d->ton(0, 30);                 // the second burst plays at mix 0.8
      d->stille(0, 20);
      return d;
    };
    auto aus = lauf(false), ein = lauf(true);
    PRUEF(aus->l.size() == ein->l.size());
    const float dmax = groesster_unterschied(*aus, *ein);
    std::printf("2: sleeping stage against never-slept twin: largest difference %.3g, calls %llu of %zu blocks\n", static_cast<double>(dmax),
                static_cast<unsigned long long>(ein->ins.bk_aufrufe(ein->g())), ein->l.size() / M);
    PRUEF(dmax < 2e-6f);
    PRUEF(spitze(ein->l, ein->l.size() - 50 * M, ein->l.size() - 20 * M) > 0.1f);   // the second burst is audible, at the new mix
    PRUEF(ein->ins.bk_aufrufe(ein->g()) < ein->l.size() / M - 150);                   // it really slept (at least 150 blocks not computed)
    PRUEF(aus->ins.bk_aufrufe(aus->g()) == aus->l.size() / M);
  }

  {  // 3 ruhe_haelt_nach_signal
    const int64_t halte = std::max<int64_t>(cdj::INS_BK_RUHE_MIN, static_cast<int64_t>(grenze) + cdj::INS_BK_RUHE_PUFFER_PLUS);
    Direkt d(true);
    d.zeile(0, 0, 1.0f);
    d.kette(0, {echo.stufe(0)});
    d.tausche();
    d.ton(0, 10);
    PRUEF(!d.ins.bk_schlaeft(d.g()));
    const size_t ende_signal = d.l.size();
    int64_t schlaf_ab = -1;   // first sample index at which the stage was asleep after a block
    for (int b = 0; b < 800 && schlaf_ab < 0; ++b) {
      d.stille(0, 1);
      if (d.ins.bk_schlaeft(d.g())) schlaf_ab = static_cast<int64_t>(d.l.size());
    }
    PRUEF(schlaf_ab > 0);
    // quiet since the last loud output sample: the echo ends 100 ms after the input, then `halte` samples of quiet
    size_t laut = 0;
    for (size_t i = 0; i < d.l.size(); ++i)
      if (std::fabs(d.l[i]) >= cdj::INS_BK_RUHE_SCHWELLE || std::fabs(d.r[i]) >= cdj::INS_BK_RUHE_SCHWELLE) laut = i;
    const int64_t quiet_samples = schlaf_ab - static_cast<int64_t>(laut) - 1;
    std::printf("3: asleep after %lld quiet output samples (hold %lld), signal ended at %zu\n", static_cast<long long>(quiet_samples), static_cast<long long>(halte), ende_signal);
    PRUEF(quiet_samples >= halte - 2 * M);   // not earlier than the hold (the input of the last block counts in whole blocks)
    PRUEF(quiet_samples <= halte + 4 * M);   // and not much later
  }

  {  // 4 ruhe_leise_wecken
    Direkt d(true);
    d.zeile(0, 0, 1.0f);
    d.zeile(0, 1, 0.0f);   // mix 0: the stage plays its input (dry), so a computed block is visible at the output
    d.kette(0, {echo.stufe(0)});
    d.tausche();
    d.stille(0, 100, 5e-8f);
    PRUEF(d.ins.bk_aufrufe(d.g()) == 0 && d.ins.bk_schlaeft(d.g()));
    PRUEF(spitze(d.l, 4 * M, d.l.size()) == 0.0f);   // asleep: zeros once the fade-in of the stage is through (the blend still passes the dry input while it runs), the quiet input is not passed
    d.stille(0, 1, 2e-7f);
    PRUEF(d.ins.bk_aufrufe(d.g()) == 1 && !d.ins.bk_schlaeft(d.g()));
    PRUEF(std::fabs(d.l.back() - 2e-7f) < 1e-9f && std::fabs(d.r.back() - 2e-7f) < 1e-9f);   // the waking block is computed whole, from its first sample
    PRUEF(std::fabs(d.l[d.l.size() - M] - 2e-7f) < 1e-9f);
  }

  {  // 5 ruhe_untauglich
    Graph sinus(G_SINUS, 2), sinus2(G_SINUS, 3);   // one instance each: the two strips must not share a device
    PRUEF(cypher_bk_ruhe(sinus.h) == 0);
    Direkt d(true), z(false);
    d.zeile(0, 0, 1.0f);
    d.kette(0, {sinus.stufe(0)});
    d.tausche();
    z.zeile(0, 0, 1.0f);
    z.kette(0, {sinus2.stufe(0)});
    z.tausche();
    PRUEF(!d.ins.bk_schlaeft(d.g()));
    d.stille(0, 100);
    z.stille(0, 100);
    PRUEF(d.ins.bk_aufrufe(d.g()) == 100);   // every block computed
    PRUEF(spitze(d.l, 0, d.l.size()) > 0.1f);
    PRUEF(groesster_unterschied(d, z) == 0.0f);   // and byte for byte what a stage without sleep plays (two instances of the same graph)
  }

  {  // 6 ruhe_aus_rechnet_immer
    Direkt d(false);
    d.zeile(0, 0, 1.0f);
    d.kette(0, {echo.stufe(0)});
    d.tausche();
    d.stille(0, 200);
    PRUEF(d.ins.bk_aufrufe(d.g()) == 200);
  }

  {  // 7 ruhe_neue_instanz
    Graph a1(G_ECHO, 4), b1(G_ECHO, 5), a2(G_ECHO, 6), b2(G_ECHO, 7);   // d (sleeps) and z (twin) each run their own instances
    Direkt d(true), z(false);
    d.zeile(0, 0, 1.0f);
    d.zeile(0, 1, 0.5f);
    d.kette(0, {a1.stufe(0)});
    d.tausche();
    d.ton(0, 10);
    PRUEF(d.ins.bk_aufrufe(d.g()) == 9 || d.ins.bk_aufrufe(d.g()) == 10);   // asleep at the start, the first loud block wakes it
    PRUEF(!d.ins.bk_schlaeft(d.g()));
    // a reset (a strip that falls silent) puts it to sleep at once
    d.ins.schweige(0);
    PRUEF(d.ins.bk_schlaeft(d.g()));
    // another instance in the same stage: asleep at once (the counter starts over), the old one fades out in the next block
    d.kette(0, {a1.stufe(0)});
    d.tausche();
    d.ton(0, 5);
    PRUEF(!d.ins.bk_schlaeft(d.g()));
    d.kette(0, {b1.stufe(0)});
    d.tausche();
    PRUEF(d.ins.bk_schlaeft(d.g()) && d.ins.bk_aufrufe(d.g()) == 0);
    d.stille(0, 3);
    PRUEF(d.ins.bk_aufrufe(d.g()) == 0);
    d.ton(0, 1);
    PRUEF(d.ins.bk_aufrufe(d.g()) == 1 && !d.ins.bk_schlaeft(d.g()));
    // a NaN input wakes a sleeping stage and reaches the guard exactly as without sleep: the block is silent and the stage is cleared
    z.zeile(0, 0, 1.0f);
    z.zeile(0, 1, 0.5f);
    z.kette(0, {b2.stufe(0)});
    z.tausche();
    d.ins.schweige(0);
    PRUEF(d.ins.bk_schlaeft(d.g()));
    d.l.clear(); d.r.clear();
    std::vector<float> nan(M, 0.0f);
    nan[100] = std::nanf("");
    const uint64_t vor = d.ins.bk_aufrufe(d.g());
    d.block(0, nan.data());
    z.block(0, nan.data());
    PRUEF(d.ins.bk_aufrufe(d.g()) == vor + 1);   // woke: the block was computed
    PRUEF(spitze(d.l, 0, d.l.size()) == 0.0f && spitze(d.r, 0, d.r.size()) == 0.0f);   // the guard saw the NaN: a silent block
    PRUEF(spitze(z.l, 0, z.l.size()) == 0.0f && spitze(z.r, 0, z.r.size()) == 0.0f);   // exactly as the twin without sleep
    PRUEF(d.ins.bk_schlaeft(d.g()));   // the guard cleared the stage: asleep again
  }

  {  // 11 ruhe_schleife_wacht
    Graph fb1(G_ECHO_FB, 40), fb2(G_ECHO_FB, 41), fb3(G_ECHO_FB, 42);
    PRUEF(cypher_bk_ruhe(fb1.h) > 0);
    const auto lauf = [&](bool ruhe, Graph& g) {
      auto d = std::make_unique<Direkt>(ruhe);
      d->zeile(0, 0, 1.0f);
      d->zeile(0, 1, 0.0f);          // mix 0: the loop rings behind a silent output
      d->kette(0, {g.stufe(0)});
      d->tausche();
      d->stille(0, 20);
      d->ton(0, 3);                  // the burst feeds the loop
      d->stille(0, 1000);            // 5.3 s: the output is silent, the loop still rings (0.9 per 100 ms)
      d->zeile(0, 1, 0.8f);          // the mix is raised in the silence
      d->stille(0, 300);
      return d;
    };
    auto aus = lauf(false, fb1), ein = lauf(true, fb2);
    const size_t n = ein->l.size();
    const float dmax = groesster_unterschied(*aus, *ein);
    const float echo = spitze(ein->l, n - 300 * M, n);
    std::printf("11: loop at mix 0, mix raised in the silence: difference to the never-slept twin %.3g, echo peak %.3g, calls %llu of %zu blocks\n", static_cast<double>(dmax),
                static_cast<double>(echo), static_cast<unsigned long long>(ein->ins.bk_aufrufe(ein->g())), n / M);
    PRUEF(spitze(ein->l, 23 * M, n - 300 * M) < 1e-6f);                   // silent while the mix is 0 (after the dry burst)
    PRUEF(echo > 1e-3f);                                                  // the echoes are still there to be heard
    PRUEF(dmax < 2e-6f);                                                  // and they are the twin's echoes
    PRUEF(ein->ins.bk_aufrufe(ein->g()) == n / M - 20);                   // asleep for the 20 blocks before the burst, awake from the burst on: the ringing loop never let it sleep
    PRUEF(!ein->ins.bk_schlaeft(ein->g()));
    // the sleep only after the loop is below the threshold: 0.45 x 0.9^n < 1e-7 after about 146 repeats = 14.6 s, plus the hold of 2 s
    Direkt d(true);
    d.zeile(0, 0, 1.0f);
    d.zeile(0, 1, 0.0f);
    d.kette(0, {fb3.stufe(0)});
    d.tausche();
    d.ton(0, 3);
    const size_t ab = d.l.size();
    int64_t schlaf_ab = -1;
    for (int b = 0; b < 6000 && schlaf_ab < 0; ++b) {
      d.stille(0, 1);
      if (d.ins.bk_schlaeft(d.g())) schlaf_ab = static_cast<int64_t>(d.l.size() - ab);
    }
    PRUEF(schlaf_ab > 0);
    const double sek = static_cast<double>(schlaf_ab) / 48000.0;
    std::printf("11: the ringing loop let the stage sleep %.1f s after the burst (expected 14.6 s ring-down + 2 s hold)\n", sek);
    PRUEF(sek > 15.5 && sek < 18.5);
  }

  {  // 12 ruhe_zeit_laeuft_weiter
    Graph t1(G_TREMOLO, 50), t2(G_TREMOLO, 51);
    PRUEF(cypher_bk_ruhe(t1.h) > 0);
    const auto lauf = [&](bool ruhe, Graph& g) {
      auto d = std::make_unique<Direkt>(ruhe);
      d->zeile(0, 0, 1.0f);
      d->zeile(0, 1, 0.37f);
      d->kette(0, {g.stufe(0)});
      d->tausche();
      d->stille(0, 20);
      d->ton(0, 30);
      d->stille(0, 2237);            // 11.9 s of silence: the sleeper sleeps after 2 s
      d->ton(0, 60);
      return d;
    };
    auto aus = lauf(false, t1), ein = lauf(true, t2);
    const size_t von = ein->l.size() - 60 * M;
    const float dmax = groesster_unterschied(*aus, *ein);
    std::printf("12: tremolo, sleeper against twin: largest difference %.3g, calls %llu of %zu blocks\n", static_cast<double>(dmax),
                static_cast<unsigned long long>(ein->ins.bk_aufrufe(ein->g())), ein->l.size() / M);
    PRUEF(spitze(ein->l, von, ein->l.size()) > 0.1f);
    PRUEF(ein->ins.bk_aufrufe(ein->g()) < ein->l.size() / M - 1500);   // it slept for most of the silence
    PRUEF(dmax < 1e-5f);
  }

  {  // 8 ruhe_zeitmessung: ten stages of the production graphs, silent input
    const char* namen[10] = {"fx-feinpitch", "fx-pitch-roh", "fx-pitch-roh-dual", "fx-feinpitch", "fx-pitch-roh",
                             "fx-werkbank", "fx-diatonik-vier", "fx-diatonik-vier", "fx-diatonik-acht", "fx-diatonik-acht"};
    std::vector<std::unique_ptr<Graph>> g[2];
    double ns[2] = {0.0, 0.0};
    uint64_t aufrufe[2] = {0, 0};
    for (int lauf = 0; lauf < 2; ++lauf) {   // 0 awake (switch off), 1 asleep
      Direkt d(lauf == 1);
      for (int n = 0; n < 10; ++n) {
        g[lauf].push_back(std::make_unique<Graph>(demo(namen[n]), 10 + static_cast<uint64_t>(n)));
        PRUEF(cypher_bk_ruhe(g[lauf][n]->h) > 0);
        d.zeile(n, 0, 1.0f);
        d.kette(n, {g[lauf][n]->stufe(n)});
      }
      d.tausche();
      std::vector<float> x(M, 0.0f);
      float bl[M], br[M];
      for (int b = 0; b < 20; ++b)   // warm up (instruction cache, the first knob application)
        for (int n = 0; n < 10; ++n) { std::fill(bl, bl + M, 0.0f); std::fill(br, br + M, 0.0f); d.ins.kette(n, &d.ketten[n], bl, br, M); }
      const auto t0 = std::chrono::steady_clock::now();
      constexpr int BLOECKE = 1500;
      for (int b = 0; b < BLOECKE; ++b)
        for (int n = 0; n < 10; ++n) { std::fill(bl, bl + M, 0.0f); std::fill(br, br + M, 0.0f); d.ins.kette(n, &d.ketten[n], bl, br, M); }
      const auto t1 = std::chrono::steady_clock::now();
      ns[lauf] = std::chrono::duration<double, std::nano>(t1 - t0).count() / BLOECKE;
      for (int n = 0; n < 10; ++n) aufrufe[lauf] += d.ins.bk_aufrufe(d.g(n));
    }
    std::printf("8: ten silent bk stages, per block of 256: awake %.1f us (%llu device calls), asleep %.1f us (%llu device calls), factor %.1f\n", ns[0] / 1000.0,
                static_cast<unsigned long long>(aufrufe[0]), ns[1] / 1000.0, static_cast<unsigned long long>(aufrufe[1]), ns[0] / std::max(ns[1], 1.0));
    PRUEF(aufrufe[1] == 0);
    PRUEF(aufrufe[0] == 10ull * 1520);
    PRUEF(ns[1] * 5.0 < ns[0]);
  }
  {  // 9 ruhe_waechter
    if (!ALLOC_ABFANG_VERFUEGBAR) {
      std::printf("9: skipped (sanitizer build): allocation watcher not available\n");
    } else {
      Graph a(G_ECHO, 20), b(G_ECHO, 21);
      Direkt d(true);
      d.zeile(0, 0, 1.0f);
      d.kette(0, {a.stufe(0)});
      d.tausche();
      std::vector<float> still(M, 0.0f), laut(M);
      for (int i = 0; i < M; ++i) laut[i] = 0.4f * std::sin(0.0576f * static_cast<float>(i));
      float bl[M], br[M];
      long viel = 0;
      uint64_t schlafbloecke = 0;
      for (int blk = 0; blk < 3000; ++blk) {
        const bool ton = blk % 1000 < 20;   // short bursts, long silences: the stage sleeps and wakes
        const float* x = ton ? laut.data() : still.data();
        std::copy(x, x + M, bl);
        std::copy(x, x + M, br);
        abfang_an();
        d.zeile(0, 1, 0.1f + 0.8f * static_cast<float>(blk % 7) / 7.0f);   // knob moves, also while it sleeps
        if (blk == 1500) { d.kette(0, {b.stufe(0)}); d.tausche(); }          // swap of the graph
        if (blk == 2400) { d.ins.schweige(0); }                              // reset
        d.ins.takt(d.beat, d.bps);
        d.ins.kette(0, &d.ketten[0], bl, br, M);
        viel += abfang_aus();
        if (d.ins.bk_schlaeft(d.g())) ++schlafbloecke;
      }
      std::printf("9: allocations, locks, sleeps and frees in 3000 blocks of sleep and wake: %ld (%llu blocks asleep at the end of the block)\n", viel,
                  static_cast<unsigned long long>(schlafbloecke));
      PRUEF(viel == 0);
      PRUEF(schlafbloecke > 500);   // the case really slept
    }
  }
  {  // 10 ruhe_sonderlauf: a freeze, tap or export run (setze_bk_sonderlauf) computes every block, a sleeping stage wakes and sleeps again after the hold
    Graph a(G_ECHO, 30);
    Direkt d(true);
    d.zeile(0, 0, 1.0f);
    d.kette(0, {a.stufe(0)});
    d.tausche();
    d.stille(0, 10);
    PRUEF(d.ins.bk_schlaeft(d.g()) && d.ins.bk_aufrufe(d.g()) == 0);   // a new stage with no input sleeps at once
    d.ins.setze_bk_sonderlauf(true);
    d.stille(0, 5);
    PRUEF(!d.ins.bk_schlaeft(d.g()));
    PRUEF(d.ins.bk_aufrufe(d.g()) == 5);   // every block of the run was computed
    d.stille(0, 600);
    PRUEF(!d.ins.bk_schlaeft(d.g()) && d.ins.bk_aufrufe(d.g()) == 605);   // however long it is silent during the run
    d.ins.setze_bk_sonderlauf(false);
    d.stille(0, 600);   // the hold is 96000 samples: asleep after the run, not at once
    PRUEF(d.ins.bk_schlaeft(d.g()));
    PRUEF(d.ins.bk_aufrufe(d.g()) > 605 + 300 && d.ins.bk_aufrufe(d.g()) < 605 + 600);
  }
  PRUEF_ENDE();
}
