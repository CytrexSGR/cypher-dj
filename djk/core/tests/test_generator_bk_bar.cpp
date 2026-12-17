// Wave 26 lane KERN C1: a Baukasten graph on a stream (Erzeuger) gets beat and tempo of the studio, like the graphs of the mixer,
// the inserts and the bk tracks (cypher_bk_takt per block). Before, the graph engine ran at its fixed start tempo (128 BPM) on every stream:
// a delay with `takt` 0.5 echoed after 234 ms at 174 BPM instead of 172 ms, tempo bound LFOs ran at 128 BPM.
//  1 echo_174   a delay of half a beat (takt 0.5) behind the note gate: the echo of a stream graph arrives half a beat of 174 BPM later
//               (8276 samples, not the 11250 of 128 BPM); same for the graph work (0 and 2 threads)
//  2 tempo_wechsel  after a tempo change of the map (87 BPM) the echo of the next note follows (16552 samples)
//  3 bitgleich  a tempo bound LFO behind a map with an offset and a tempo ramp is bit-identical to the same graph driven directly through
//               cypher_bk_takt(beat_at(s0), bpm_at(s0) / 60 / 48000) per block: stream without the work, with the work (0 threads), with 2 threads
//  3b ausklang  the ring out of a replaced graph gets the tempo too (first block after the change against the graph driven by hand)
//  4 ohne_allokation  block() with a graph, tempo ramp and the work (2 threads) still does not allocate
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <memory>
#include <thread>
#include <vector>

#include "cypherdj/cypher_bk_ffi.h"
#include "cypherdj/generator.h"
#include "cypherdj/graph_factory.h"
#include "check.h"
#include "alloc_intercept.h"   // last: replaces malloc and relatives

namespace {

constexpr int N = 256;
constexpr int ERZ2 = 1;   // output index of stream 2

// note gate -> delay (takt 0.5 beats, no feedback, no smoothing, wet only added to the dry) -> out: step response, the echo is the second step
const char* G_ECHO =
    R"({"format":"baukasten/2","name":"echo","stimmen":1,"knoten":[{"id":"n","art":"note"},{"id":"d","art":"delay","takt":0.5,"fb":0,"mix":1,"glatt":0},{"id":"o","art":"ausgang"}],)"
    R"("kanten":[{"von":"n.gate","nach":"d.l"},{"von":"n.gate","nach":"d.r"},{"von":"d.l","nach":"o.l"},{"von":"d.r","nach":"o.r"}]})";
// a tempo bound LFO (one period per beat, phase from the host beat) straight to the output: continuous, needs no note
const char* G_LFO =
    R"({"format":"baukasten/2","name":"lfo","stimmen":1,"knoten":[{"id":"w","art":"lfo","form":0,"takt":1,"neustart":0},{"id":"o","art":"ausgang"}],)"
    R"("kanten":[{"von":"w.aus","nach":"o.l"},{"von":"w.aus","nach":"o.r"}]})";

CypherBk* neu(const char* json) {
  char f[256] = {};
  CypherBk* h = cypher_bk_neu(json, 48000.0, f, sizeof f);
  if (!h) std::fprintf(stderr, "bk_takt: cypher_bk_neu: %s\n", f);
  PRUEF(h != nullptr);
  return h;
}

// faeden < 0: without the work (S3a, the callback computes). With the work: a short sleep after each block so the threads compute the lead.
struct Welt {
  cdj::Karte karte;
  std::unique_ptr<cdj::GraphWerk> werk;
  // on the heap: with the sound parameters per event (drum rack) an Erzeuger no longer fits two or three times on the 8 MB stack
  std::unique_ptr<cdj::Erzeuger> erz_p = std::make_unique<cdj::Erzeuger>();
  cdj::Erzeuger& erz = *erz_p;
  std::vector<float> pl = std::vector<float>(cdj::MIX_KANAELE * N), pr = pl;
  float* l[cdj::MIX_KANAELE];
  float* r[cdj::MIX_KANAELE];
  std::vector<float> aus_l, aus_r;
  int64_t s = 0;
  bool schlaf = false;
  bool takt = false;   // busy wait instead of sleep (the allocation guard counts sleeping)
  Welt(int faeden, double bpm, int64_t s0 = 0) : karte(bpm, s0) {
    for (int k = 0; k < cdj::MIX_KANAELE; ++k) { l[k] = &pl[k * N]; r[k] = &pr[k * N]; }
    if (faeden >= 0) {
      werk = cdj::graph_werk_neu({faeden});
      erz.setze_graph_werk(werk.get());
      schlaf = faeden > 0;
    }
  }
  void bis(int64_t ende) {
    while (s < ende) {
      std::fill(pl.begin(), pl.end(), 0.0f);
      std::fill(pr.begin(), pr.end(), 0.0f);
      erz.block(karte, s, N, l, r, nullptr, s);
      aus_l.insert(aus_l.end(), l[ERZ2], l[ERZ2] + N);
      aus_r.insert(aus_r.end(), r[ERZ2], r[ERZ2] + N);
      s += N;
      if (schlaf) std::this_thread::sleep_for(std::chrono::milliseconds(1));
      if (takt)
        for (auto t0 = std::chrono::steady_clock::now(); std::chrono::steady_clock::now() - t0 < std::chrono::milliseconds(1);) {
        }
    }
  }
  int raeumen() {
    for (int st = 1; st <= cdj::ERZ_STROEME; ++st) erz.setze_bk(st, nullptr);
    bis(s + 4 * N);
    CypherBk* f[8];
    int ges = 0;
    for (int nf; (nf = erz.bk_frei(f, 8)) > 0; ges += nf)
      for (int i = 0; i < nf; ++i) cypher_bk_frei(f[i]);
    return ges;
  }
};

cdj::ErzFenster fenster(int strom, std::initializer_list<cdj::ErzEv> evs) {
  cdj::ErzFenster f{};
  f.strom = strom;
  f.sendung = 1;
  f.ab_beat = 0.0;
  f.bis_beat = 64.0;
  for (const auto& e : evs) f.ev[f.n++] = e;
  return f;
}

cdj::ErzEv ev(double beat, int note, float vel, double dauer) {
  cdj::ErzEv e{beat, note, 1, vel};
  e.dauer = dauer;
  return e;
}

// first index >= von where the left output is at least `schwelle`, -1 if none
int64_t erster_ab(const std::vector<float>& x, int64_t von, float schwelle) {
  for (size_t i = (size_t)std::max<int64_t>(von, 0); i < x.size(); ++i)
    if (x[i] >= schwelle) return (int64_t)i;
  return -1;
}

// The echo of a held note at map tempo `bpm`: the dry step is 1, the echo lifts it to 2. Returns the sample of the lift measured from the note on.
int64_t echo_abstand(int faeden, double bpm) {
  Welt w(faeden, bpm);
  w.erz.setze_bk(2, neu(G_ECHO));
  w.erz.fenster(fenster(2, {ev(0.0, 60, 1.0f, 8.0)}), 0.0);
  w.bis(4 * 22500);
  const int64_t an = erster_ab(w.aus_l, 0, 0.5f);       // dry step (the gate is 1 from the note on)
  const int64_t echo = erster_ab(w.aus_l, an + 1, 1.5f);  // dry + wet
  std::printf("echo faeden=%d bpm=%.0f: dry at %lld, echo at %lld, distance %lld samples\n", faeden, bpm, (long long)an, (long long)echo,
              (long long)(echo - an));
  PRUEF(an >= 0 && echo > an);
  PRUEF(w.raeumen() == 1);
  return echo - an;
}

// the LFO stream against the same graph driven by hand: the host beat and tempo per block as the other hosts pass them
void bitgleich(int faeden, int64_t versatz, bool rampe) {
  Welt w(faeden, 150.0, versatz);   // beat 0 lies on sample `versatz`: the blocks start at a beat that is not zero
  if (rampe) PRUEF(w.karte.rampe(0.1, 90.0, 0.4));   // from beat 0.1 the tempo glides 150 -> 90 BPM over 0.4 beat (inside the 10240 samples of the run)
  w.erz.setze_bk(2, neu(G_LFO));
  w.bis(40 * N);
  if (rampe) PRUEF(w.karte.bpm_at((double)(w.s - 1)) < 120.0);   // the ramp is part of the run, not behind it
  CypherBk* ref = neu(G_LFO);
  std::vector<float> rl(N), rr(N), soll_l;
  for (int64_t s = 0; s < w.s; s += N) {
    cypher_bk_takt(ref, w.karte.beat_at((double)s), w.karte.bpm_at((double)s) / 60.0 / 48000.0);
    cypher_bk_block(ref, rl.data(), rr.data(), N);
    soll_l.insert(soll_l.end(), rl.begin(), rl.end());
  }
  cypher_bk_frei(ref);
  PRUEF(soll_l.size() == w.aus_l.size());
  double spitze = 0.0;
  size_t erster_fehler = soll_l.size();
  for (size_t i = 0; i < soll_l.size(); ++i) {
    spitze = std::max(spitze, (double)std::fabs(soll_l[i]));
    if (soll_l[i] != w.aus_l[i] && erster_fehler == soll_l.size()) erster_fehler = i;
  }
  std::printf("bitgleich faeden=%d versatz=%lld rampe=%d: %zu samples, spitze %.3f, erster Unterschied %lld\n", faeden, (long long)versatz,
              (int)rampe, soll_l.size(), spitze, erster_fehler == soll_l.size() ? -1LL : (long long)erster_fehler);
  PRUEF(spitze > 0.5);                       // positive control: the LFO sounds
  PRUEF(erster_fehler == soll_l.size());     // bit-identical
  PRUEF(w.raeumen() == 1);
}

// the ring out of a replaced graph (240 samples, linear fade) keeps the beat of the map: the first block after the change against the graph driven by hand
const char* G_STILL =
    R"({"format":"baukasten/2","name":"still","stimmen":1,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"v","art":"mul"},{"id":"o","art":"ausgang"}],)"
    R"("kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"s.aus","nach":"v.a"},{"von":"n.gate","nach":"v.b"},{"von":"v.aus","nach":"o.x"}]})";

void ausklang(int faeden) {
  constexpr int T = 20;   // the change happens before block T
  Welt w(faeden, 150.0, 1892);
  PRUEF(w.karte.rampe(0.1, 90.0, 0.4));
  w.erz.setze_bk(2, neu(G_LFO));
  w.bis(T * N);
  w.erz.setze_bk(2, neu(G_STILL));
  w.bis((T + 1) * N);
  CypherBk* ref = neu(G_LFO);
  std::vector<float> rl(N), rr(N);
  for (int b = 0; b <= T; ++b) {
    const int64_t s = (int64_t)b * N;
    cypher_bk_takt(ref, w.karte.beat_at((double)s), w.karte.bpm_at((double)s) / 60.0 / 48000.0);
    cypher_bk_block(ref, rl.data(), rr.data(), N);
  }
  cypher_bk_frei(ref);
  size_t falsch = 0;
  double spitze = 0.0;
  for (int i = 0; i < 240; ++i) {   // ERZ_AUSKLANG
    const float g = 1.0f - (float)(i + 1) / 240.0f;
    const float soll = 0.0f + g * std::clamp(rl[i], -8.0f, 8.0f);
    spitze = std::max(spitze, (double)std::fabs(soll));
    if (w.aus_l[(size_t)T * N + i] != soll) ++falsch;
  }
  std::printf("ausklang faeden=%d: spitze %.3f, abweichende Samples %zu von 240\n", faeden, spitze, falsch);
  PRUEF(spitze > 0.3);   // the old graph rings out
  PRUEF(falsch == 0);
  PRUEF(w.raeumen() == 2);
}

}  // namespace

int main() {
  // 1) the echo of half a beat comes after half a beat of the map tempo (samples per beat at 174 BPM: 16551.7)
  for (int faeden : {-1, 0, 2}) {
    const int64_t d174 = echo_abstand(faeden, 174.0);
    PRUEF(std::llabs(d174 - 8276) <= 4);   // before the fix 11250 (128 BPM)
    const int64_t d128 = echo_abstand(faeden, 128.0);
    PRUEF(std::llabs(d128 - 11250) <= 4);  // control: the start tempo of the engine stays right where the map says 128
    const int64_t d87 = echo_abstand(faeden, 87.0);
    PRUEF(std::llabs(d87 - 16552) <= 4);
  }
  {  // 2) a tempo change of the map between two notes: the echo of the second note follows
    Welt w(-1, 174.0);
    w.erz.setze_bk(2, neu(G_ECHO));
    w.erz.fenster(fenster(2, {ev(0.0, 60, 1.0f, 0.5)}), 0.0);
    w.bis(2 * 22500);
    w.karte.neu(87.0, w.s);   // a new axis at this block start: beat 0 on sample w.s, 87 BPM
    w.erz.fenster(fenster(2, {ev(0.0, 60, 1.0f, 8.0)}), 0.0);
    const int64_t von = w.s;
    w.bis(w.s + 6 * 22500);
    const int64_t an = erster_ab(w.aus_l, von, 0.5f);
    const int64_t echo = erster_ab(w.aus_l, an + 1, 1.5f);
    std::printf("tempo_wechsel: second note dry at %lld, echo at %lld, distance %lld samples (87 BPM: 16552)\n", (long long)an, (long long)echo,
                (long long)(echo - an));
    PRUEF(an >= von && echo > an && std::llabs((echo - an) - 16552) <= 4);
    PRUEF(w.raeumen() == 1);
  }
  // 3) beat position and tempo are the ones the map gives, bit for bit
  for (int faeden : {-1, 0, 2})
    for (bool rampe : {false, true}) bitgleich(faeden, 7 * N + 100, rampe);
  for (int faeden : {-1, 0, 2}) ausklang(faeden);   // 3b) the ring out of a replaced graph
  {  // 4) no allocation in block() with the work, a tempo ramp and a graph change
    Welt w(2, 150.0);
    PRUEF(w.karte.rampe(2.0, 90.0, 6.0));
    CypherBk* a = neu(G_LFO);
    CypherBk* b = neu(G_LFO);
    w.erz.setze_bk(2, a);
    w.bis(N);
    w.schlaf = false;
    w.takt = true;
    w.aus_l.reserve(1 << 20);
    w.aus_r.reserve(1 << 20);
    if (!ALLOC_ABFANG_VERFUEGBAR) std::printf("bk_takt: allocation guard missing (sanitizer build), case 4 skipped\n");
    abfang_an();
    CypherBk* probe = neu(G_LFO);
    const long pos = abfang_aus();
    cypher_bk_frei(probe);
    PRUEF(!ALLOC_ABFANG_VERFUEGBAR || pos > 0);
    CypherBk* frei[4];
    abfang_an();
    w.bis(2 * 22500);
    w.erz.setze_bk(2, b);
    w.bis(w.s + 4 * N);
    const int nf = w.erz.bk_frei(frei, 4);
    const AbfangZahlen az = abfang_zahlen();
    abfang_aus();
    std::printf("MESS ohne_allokation: alloc+free+locks+sleep=%ld (positive control %ld) freed=%d\n", az.summe(), pos, nf);
    PRUEF(!ALLOC_ABFANG_VERFUEGBAR || az.summe() == 0);
    PRUEF(nf == 1);
    for (int i = 0; i < nf; ++i) cypher_bk_frei(frei[i]);
    PRUEF(w.raeumen() == 1);
  }
  PRUEF_ENDE();
}
