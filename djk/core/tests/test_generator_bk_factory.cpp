// Baukasten S3b Task 2: der Erzeuger mit Graph-Werk (ein Block Vorlauf) gegen S3a im Callback, mit echtem Graphen.
// 1) Ohne Wechsel ist der Kanalpuffer bitgleich: ohne Werk, Werk mit 0 Fäden (synchron) und mit 2 Fäden (1 ms Schlaf
//    zwischen den Blöcken, damit die Fäden rechnen statt dass der Callback stiehlt).
// 2) Wechsel G1 -> G2 im Block T: G1 spielt T mit der Ausklang-Rampe ab 0 (gegen eine Referenzrechnung), G2 klingt ab T+1,
//    kein Sprung am Blockrand, G1 kommt über bk_frei() zurück.
// 3) Unter dem Allokationswächter allokiert block() mit Werk (2 Fäden) nicht.
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <sstream>
#include <string>
#include <memory>
#include <thread>
#include <vector>

#include "cypherdj/cypher_bk_ffi.h"
#include "cypherdj/generator.h"
#include "cypherdj/graph_factory.h"
#include "check.h"
#include "alloc_intercept.h"   // zuletzt: ersetzt malloc und Verwandte (wie test_generator_bk.cpp)

namespace {

constexpr int N = 256;
constexpr int64_t SPB = 22500;  // 128 BPM bei 48 kHz
constexpr int ERZ2 = 1, ERZ3 = 2;   // output indices of streams 2 and 3 (stream - 1)
const char* G = R"({"format":"baukasten/2","name":"t","stimmen":2,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"v","art":"mul"},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"s.aus","nach":"v.a"},{"von":"n.gate","nach":"v.b"},{"von":"v.aus","nach":"o.x"}]})";
const char* GA = R"({"format":"baukasten/2","name":"t","stimmen":2,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"e","art":"adsr","a":0.001,"d":0.1,"s":1,"r":1.0},{"id":"v","art":"mul"},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"n.gate","nach":"e.gate"},{"von":"s.aus","nach":"v.a"},{"von":"e.aus","nach":"v.b"},{"von":"v.aus","nach":"o.x"}]})";

// Graph with one knob (regler nr 1) that scales the voices:: the level of the stream is the knob value times the voice.
const char* GR = R"({"format":"baukasten/2","name":"r","stimmen":4,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"v","art":"mul"},{"id":"r","art":"regler","nr":1,"min":0,"max":1},{"id":"w","art":"mul"},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"s.aus","nach":"v.a"},{"von":"n.gate","nach":"v.b"},{"von":"v.aus","nach":"w.a"},{"von":"r.aus","nach":"w.b"},{"von":"w.aus","nach":"o.x"}]})";

CypherBk* neu(const char* json) {
  char f[256] = {};
  CypherBk* h = cypher_bk_neu(json, 48000.0, f, sizeof f);
  PRUEF(h != nullptr);
  return h;
}

// faeden < 0: ohne Werk (S3a). schlaf: 1 ms nach jedem Block (die Fäden rechnen den Vorlauf).
struct Welt {
  cdj::Karte karte{128.0, 0};
  std::unique_ptr<cdj::GraphWerk> werk;
  // on the heap: with the sound parameters per event (drum rack) an Erzeuger no longer fits two or three times on the 8 MB stack
  std::unique_ptr<cdj::Erzeuger> erz_p = std::make_unique<cdj::Erzeuger>();
  cdj::Erzeuger& erz = *erz_p;
  std::vector<float> pl = std::vector<float>(cdj::MIX_KANAELE * N), pr = pl;
  float* l[cdj::MIX_KANAELE];
  float* r[cdj::MIX_KANAELE];
  std::vector<float> erz2, erz2r, erz3;
  int64_t s = 0;
  bool schlaf = false;
  int bn = N;          // Blockgröße (Fall 2b: 128, kleiner als ERZ_AUSKLANG)
  bool takt = false;   // Fall 3: 1 ms aktiv warten statt schlafen (der Wächter zählt Schlafen, nicht Rechnen)
  int cut = 0;         // case 1b: every cycle after the first is computed in two parts, cut here
  explicit Welt(int faeden) {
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
      if (cut > 0 && s > 0) {   // the first block computes the new graph without a time budget, then the cycles are announced
        erz.begin_cycle(0, bn);
        float *l2[cdj::MIX_KANAELE], *r2[cdj::MIX_KANAELE];
        for (int k = 0; k < cdj::MIX_KANAELE; ++k) { l2[k] = l[k] + cut; r2[k] = r[k] + cut; }
        erz.block(karte, s, cut, l, r, nullptr, s);
        erz.block(karte, s + cut, bn - cut, l2, r2, nullptr, s);
        erz.end_cycle();
      } else {
        erz.block(karte, s, bn, l, r, nullptr, s);
      }
      erz2.insert(erz2.end(), l[ERZ2], l[ERZ2] + bn);
      erz2r.insert(erz2r.end(), r[ERZ2], r[ERZ2] + bn);
      erz3.insert(erz3.end(), l[ERZ3], l[ERZ3] + bn);
      s += bn;
      if (schlaf) std::this_thread::sleep_for(std::chrono::milliseconds(1));
      if (takt)
        for (auto t0 = std::chrono::steady_clock::now(); std::chrono::steady_clock::now() - t0 < std::chrono::milliseconds(1);) {
        }
    }
  }
  int raeumen() {  // Graph ab, ausklingen lassen, alles freigeben; Rückgabe: Anzahl freigegebener Graphen
    for (int st = 1; st <= cdj::ERZ_STROEME; ++st) erz.setze_bk(st, nullptr);
    bis(s + 4 * N);   // bei bn = 128: 512 Samples, reicht für zwei Blöcke Ausklang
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

// Szenario 1: Noten am Sample (auch mitten im Block), Off nach dauer, eine Note doppelt (aus vor an), Hüllkurven-Graph auf
// Strom 2, dazu ein Kit-Strom 3 auf demselben Kanal wie der Graph. Ton 49 schlägt bei Beat 0.5 wieder an, während sein
// erster Anschlag (Beat 0.37, dauer 0.5, Off bei 0.87) noch klingt: der Zweig "Note klingt noch" in bk_noten.
std::vector<float> szenario(int faeden, const cdj::Kit& kit, std::vector<float>* rechts, int cut = 0) {
  Welt w(faeden);
  w.cut = cut;
  w.erz.setze_bk(2, neu(GA));
  w.erz.setze_strom(3, &kit);
  w.erz.fenster(fenster(2, {ev(0.0, 45, 0.8f, 1.0), ev(0.37, 49, 0.6f, 0.5), ev(0.5, 49, 0.8f, 0.5), ev(1.0, 52, 0.9f, 0.25), ev(1.1, 45, 0.7f, 2.0),
                            ev(2.0, 57, 1.0f, 3.0), ev(2.0, 61, 1.0f, 3.0)}), 0.0);
  w.erz.fenster(fenster(3, {ev(0.5, 57, 1.0f, 0.0), ev(1.75, 57, 0.5f, 0.0)}), 0.0);
  w.bis(6 * SPB);
  const auto st = w.erz.bk_stand();
  std::printf("szenario faeden=%d: verloren %u panik %u verspaetet %u\n", faeden, st.verloren, st.panik, st.verspaetet);
  PRUEF(st.verloren == 0 && st.panik == 0 && st.verspaetet == 0);
  if (w.werk) {
    const auto z = w.werk->zaehler();
    std::printf("MESS szenario faeden=%d: auftraege=%llu gestohlen=%llu anlauf=%llu verspaetet=%llu verworfen=%llu\n", faeden,
                (unsigned long long)z.auftraege, (unsigned long long)z.gestohlen, (unsigned long long)z.anlauf,
                (unsigned long long)z.verspaetet, (unsigned long long)z.verworfen);
    PRUEF(z.auftraege > 0 && z.anlauf == 1 && z.verspaetet == 0);   // genau ein Anlauf: der erste Block
  }
  PRUEF(w.raeumen() == 1);
  if (rechts) *rechts = w.erz2r;
  return w.erz2;
}

// Fall 2b: Wechsel G1 -> G2 bei Blockgröße bn < ERZ_AUSKLANG = 240: G1 klingt im Ausklang-Platz über mehrere Blöcke aus
// (bk_ausklang_werk). faeden < 0: Referenz ohne Werk (S3a). zweiter: ein dritter Graph kommt, solange G1 noch ausklingt
// (der Ausklang-Platz ist besetzt, der Wechsel wartet). Die Zeitpunkte des zweiten Wechsels sind in S3a und mit Werk nicht
// dieselben (das Werk gibt den Ausklang-Platz einen Block früher frei), deshalb vergleicht Fall 2b nur ohne ihn bitgleich.
struct Wechsel128 {
  std::vector<float> aus;
  int frei = 0;
  float ausklang = 0.0f, g3 = 0.0f;
  unsigned verspaetet = 0;
};
Wechsel128 wechsel128(int faeden, int bn, bool zweiter) {
  Welt w(faeden);
  w.bn = bn;
  w.erz.setze_bk(2, neu(G));
  w.erz.fenster(fenster(2, {ev(0.0, 57, 1.0f, 8.0), ev((double)(778) / (double)SPB, 64, 1.0f, 1.0),
                            ev((double)(1546) / (double)SPB, 60, 1.0f, 1.0)}), 0.0);
  w.bis(512);
  w.erz.setze_bk(2, neu(G));
  const size_t T = w.erz2.size();
  if (zweiter) {
    w.bis(w.s + 2 * bn);
    w.erz.setze_bk(2, neu(G));
  }
  w.bis(2816);
  Wechsel128 e;
  for (size_t i = T; i < T + 2 * (size_t)bn; ++i) e.ausklang = std::max(e.ausklang, std::abs(w.erz2[i]));
  for (size_t i = 1546 + 300; i < 1546 + 1000; ++i) e.g3 = std::max(e.g3, std::abs(w.erz2[i]));
  e.verspaetet = w.erz.bk_stand().verspaetet;
  e.frei = w.raeumen();
  CypherBk* f[8];
  for (int nf; (nf = w.erz.bk_frei(f, 8)) > 0; e.frei += nf)
    for (int i = 0; i < nf; ++i) cypher_bk_frei(f[i]);
  e.aus = w.erz2;
  return e;
}

// Instrument controls under the Werk (D1, D2): the real FFI, the real Werk, the Stellwerk row of stream 2 (index 1) is `wert`.
float wert[cdj::MIX_KANAELE][cypherdj::stellwerk::BK_REGLER_N];
void wert_setzen(float v) {
  for (auto& z : wert) for (float& x : z) x = v;
}
CypherBk* knobgraph(bool rastet) {
  std::string g = GR;
  if (rastet) g.replace(g.find("\"nr\":1,"), 7, "\"nr\":1,\"rastet\":1,");
  return neu(g.c_str());
}
float spitze_bis(const std::vector<float>& x, int64_t von, int64_t bis) {
  float m = 0.0f;
  for (int64_t i = von; i < bis; ++i) m = std::max(m, std::abs(x[(size_t)i]));
  return m;
}
float abw_bis(const std::vector<float>& a, const std::vector<float>& b, int64_t von, int64_t bis) {
  float m = 0.0f;
  for (int64_t i = von; i < bis; ++i) m = std::max(m, std::abs(a[(size_t)i] - b[(size_t)i]));
  return m;
}
cdj::ErzEv mit_ctl(double beat, int note, double dauer, float k1) {
  cdj::ErzEv e = ev(beat, note, 1.0f, dauer);
  e.n_ctl = 1;
  e.ctl[0] = {cdj::ERZ_CTL_REGLER, 1, k1};
  return e;
}
void alles_frei(Welt& w) {   // graph off, ring out, free every graph the stream gave back
  w.erz.setze_bk(2, nullptr);
  w.bis(w.s + 4 * N);
  CypherBk* f[8];
  for (int nf; (nf = w.erz.bk_frei(f, 8)) > 0;) for (int i = 0; i < nf; ++i) cypher_bk_frei(f[i]);
}
// One graph on stream 2, Stellwerk `sw`, the given events; runs to sample `bis`; returns the left channel of stream 2.
std::vector<float> knob_lauf(int faeden, bool rastet, float sw, std::initializer_list<cdj::ErzEv> evs, int64_t bis) {
  wert_setzen(sw);
  Welt w(faeden);
  w.erz.setze_bk_wert(wert);
  w.erz.setze_bk(2, knobgraph(rastet));
  w.erz.fenster(fenster(2, evs), 0.0);
  w.bis(bis);
  alles_frei(w);
  return w.erz2;
}

}  // namespace

int main() {
  cdj::Kit kit;
  kit.klang[57].frames = 3;
  kit.klang[57].daten = {0.5f, 0.5f, 0.25f, 0.25f, 0.125f, 0.125f};
  kit.n = 1;

  {  // 1) bitgleich ohne Werk / Werk 0 Fäden / Werk 2 Fäden
    std::vector<float> r0, r1, r2;
    const std::vector<float> a = szenario(-1, kit, &r0), b = szenario(0, kit, &r1), c = szenario(2, kit, &r2);
    float spitze = 0.0f;
    for (float v : a) spitze = std::max(spitze, std::abs(v));
    const bool gleich_b = a.size() == b.size() && std::memcmp(a.data(), b.data(), a.size() * sizeof(float)) == 0 && r0 == r1;
    const bool gleich_c = a.size() == c.size() && std::memcmp(a.data(), c.data(), a.size() * sizeof(float)) == 0 && r0 == r2;
    std::printf("MESS bitgleich: %zu Samples, spitze=%.4f, faeden0=%s faeden2=%s\n", a.size(), spitze, gleich_b ? "gleich" : "UNGLEICH",
                gleich_c ? "gleich" : "UNGLEICH");
    PRUEF(spitze > 0.1f);   // Positivprobe: das Szenario klingt
    PRUEF(gleich_b);
    PRUEF(gleich_c);
    for (const int cut : {1, 100, 255}) {   // 1b) blocks cut in two: the block computed ahead is shared by the parts, bit for bit
      std::vector<float> r3;
      const std::vector<float> d = szenario(0, kit, &r3, cut);   // no threads: the parts are shared the same way, on every machine
      // while the graph plays; after that the graph is taken off, which happens in the last part of a cycle (a later ramp)
      const size_t played = 6 * SPB;
      const bool same = a.size() == d.size() && a.size() >= played && std::memcmp(a.data(), d.data(), played * sizeof(float)) == 0 &&
                        std::memcmp(r0.data(), r3.data(), played * sizeof(float)) == 0;
      std::printf("MESS cut at %d: %s over %zu samples\n", cut, same ? "identical" : "DIFFERENT", played);
      PRUEF(same);
    }
  }
  for (int faeden : {0, 2}) {  // 2) Wechsel G1 -> G2 im Block T = 2
    Welt w(faeden);
    w.erz.setze_bk(2, neu(G));
    // G1: Note ab Sample 0, gehalten; G2 bekommt die Note bei Sample 3N + 10 (liegt hinter dem Fenster, das G1 vorab bekam)
    const double beat_g2 = (double)(3 * N + 10) / (double)SPB;
    w.erz.fenster(fenster(2, {ev(0.0, 57, 1.0f, 8.0), ev(beat_g2, 64, 1.0f, 1.0)}), 0.0);
    w.bis(2 * N);
    w.erz.setze_bk(2, neu(G));
    const size_t T = w.erz2.size();
    w.bis(w.s + 3 * N);
    CypherBk* ref = neu(G);   // Referenz: G1 mit derselben Note, Block T mal Rampe ab 0
    cypher_bk_note_an(ref, 0, 57, 1.0f);
    std::vector<float> rl(N), rr(N);
    for (int b = 0; b <= 2; ++b) cypher_bk_block(ref, rl.data(), rr.data(), N);
    cypher_bk_frei(ref);
    double maxabw = 0.0;
    float nach_rampe = 0.0f;
    for (int i = 0; i < N; ++i) {
      const float soll = i < cdj::ERZ_AUSKLANG ? rl[i] * (1.0f - (float)(i + 1) / (float)cdj::ERZ_AUSKLANG) : 0.0f;
      maxabw = std::max(maxabw, (double)std::abs(w.erz2[T + i] - soll));
      if (i >= cdj::ERZ_AUSKLANG) nach_rampe = std::max(nach_rampe, std::abs(w.erz2[T + i]));
    }
    float vor = 0.0f, g2 = 0.0f, sprung = 0.0f;
    for (size_t i = T - 16; i < T; ++i) vor = std::max(vor, std::abs(w.erz2[i]));
    for (size_t i = T + N + 11; i < T + 2 * N; ++i) g2 = std::max(g2, std::abs(w.erz2[i]));
    for (size_t b : {T, T + N}) sprung = std::max(sprung, std::abs(w.erz2[b] - w.erz2[b - 1]));   // Wechselblock: Anfang, Ende
    CypherBk* frei[4];
    const int nf = w.erz.bk_frei(frei, 4);
    for (int i = 0; i < nf; ++i) cypher_bk_frei(frei[i]);
    std::printf("MESS wechsel faeden=%d: vor=%.4f maxabw=%g nach_rampe=%g g2=%.4f sprung_blockrand=%.4f frei=%d\n", faeden, vor,
                maxabw, nach_rampe, g2, sprung, nf);
    PRUEF(vor > 0.05f);          // G1 klang vor dem Wechsel
    PRUEF(maxabw < 1e-6);        // Rampe ab 0 im Wechselblock
    PRUEF(nach_rampe == 0.0f);   // danach nichts mehr von G1
    PRUEF(g2 > 0.05f);           // G2 klingt ab T+1
    PRUEF(sprung <= 0.1f);       // kein Knacks an einem Blockrand
    PRUEF(nf == 1);              // G1 zurück
    PRUEF(w.raeumen() == 1);     // G2
  }
  for (int faeden : {0, 2}) {  // 2b) Ausklang über mehrere Blöcke (Quantum 128), bitgleich gegen S3a ohne Werk
    const Wechsel128 ref = wechsel128(-1, 128, false), got = wechsel128(faeden, 128, false);
    const bool gleich = ref.aus.size() == got.aus.size() &&
                        std::memcmp(ref.aus.data(), got.aus.data(), ref.aus.size() * sizeof(float)) == 0;
    std::printf("MESS wechsel128 faeden=%d: %zu Samples %s, ausklang_spitze=%.4f (ref %.4f), frei=%d (ref %d), verspaetet=%u\n",
                faeden, got.aus.size(), gleich ? "gleich" : "UNGLEICH", got.ausklang, ref.ausklang, got.frei, ref.frei, got.verspaetet);
    PRUEF(got.ausklang > 0.05f);   // Positivprobe: im Ausklang klingt G1
    PRUEF(gleich);                 // bitgleich zur Referenz ohne Werk
    PRUEF(got.verspaetet == 0);    // kein verspäteter Block
    PRUEF(got.frei == 2);          // G1 und G2: alle Graphen zurück
    // Quantum 64: der Ausklang dauert vier Blöcke, ein zweiter Wechsel wartet auf den besetzten Platz
    const Wechsel128 z = wechsel128(faeden, 64, true);
    std::printf("MESS wechsel64_zweiter faeden=%d: ausklang_spitze=%.4f g3=%.4f frei=%d verspaetet=%u\n", faeden, z.ausklang, z.g3,
                z.frei, z.verspaetet);
    PRUEF(z.ausklang > 0.05f);
    PRUEF(z.g3 > 0.05f);           // G3 klingt, nachdem er den Platz bekommen hat
    PRUEF(z.verspaetet == 0);
    PRUEF(z.frei == 3);            // G1, G2, G3
  }
  {  // 3) Allokationswächter: block() mit Werk (2 Fäden), Noten, Wechsel und bk_frei allokieren nicht
    Welt w(2);
    CypherBk* a = neu(G);
    CypherBk* b = neu(G);
    w.erz.setze_bk(2, a);
    w.erz.fenster(fenster(2, {ev(0.5, 57, 1.0f, 0.5), ev(1.0, 60, 1.0f, 0.5), ev(1.5, 64, 0.7f, 2.0)}), 0.0);
    w.bis(N);   // erster Block außerhalb der Zählung (Vectors der Welt wachsen)
    w.schlaf = false;   // Schlafen zählt der Wächter; Takt wie ein Callback (ohne ihn wäre fast jeder Block verspätet, gemessen 136-147
    w.takt = true;      // von ~190, und der Wechsel käme in 4 Blöcken nicht dran)
    w.erz2.reserve(1 << 20);
    w.erz2r.reserve(1 << 20);
    w.erz3.reserve(1 << 20);
    if (!ALLOC_ABFANG_VERFUEGBAR) std::printf("bk_werk: Allokationswaechter fehlt (Sanitizer-Bau), Fall 3 uebersprungen\n");
    abfang_an();   // Positiv-Kontrolle: der Wächter sieht Allokationen aus dem Rust-Teil
    CypherBk* probe = neu(G);
    const long pos = abfang_aus();
    cypher_bk_frei(probe);
    PRUEF(!ALLOC_ABFANG_VERFUEGBAR || pos > 0);
    CypherBk* frei[4];
    abfang_an();
    w.bis(2 * SPB);
    w.erz.setze_bk(2, b);
    w.bis(w.s + 4 * N);
    const int nf = w.erz.bk_frei(frei, 4);
    const AbfangZahlen az = abfang_zahlen();
    abfang_aus();
    const long allok = az.summe();
    std::printf("MESS ohne_allokation: alloc+frei+sperren+schlafen=%ld (Positiv-Kontrolle %ld) frei=%d verspaetet=%u\n", allok, pos, nf,
                w.erz.bk_stand().verspaetet);
    PRUEF(!ALLOC_ABFANG_VERFUEGBAR || allok == 0);
    PRUEF(nf == 1);
    for (int i = 0; i < nf; ++i) cypher_bk_frei(frei[i]);
    PRUEF(w.raeumen() == 1);
  }
  if (const char* wav = std::getenv("CYPHERDJ_BK_WAV_WERK")) {  // Task 4 Step 3: Hörprobe wie test_erzeuger_bk Fall 6, mit Werk (2 Fäden)
    std::ifstream f(CYPHERDJ_DJK "/instruments/modular_dsp/demos/juno-pad.json");
    std::stringstream text;
    text << f.rdbuf();
    PRUEF(f.good() || f.eof());
    Welt w(2);
    w.erz.setze_bk(2, neu(text.str().c_str()));
    w.erz.fenster(fenster(2, {ev(0.0, 45, 0.8f, 1.0), ev(1.0, 49, 0.8f, 1.0), ev(2.0, 52, 0.8f, 1.0), ev(3.0, 57, 0.8f, 1.0),
                              ev(4.0, 45, 0.8f, 4.0), ev(4.0, 49, 0.8f, 4.0), ev(4.0, 52, 0.8f, 4.0), ev(4.0, 57, 0.8f, 4.0)}), 0.0);
    w.bis(10 * SPB);
    const auto z = w.werk->zaehler();
    std::printf("MESS hoerprobe_werk: %zu Frames, auftraege=%llu gestohlen=%llu verspaetet=%llu\n", w.erz2.size(),
                (unsigned long long)z.auftraege, (unsigned long long)z.gestohlen, (unsigned long long)z.verspaetet);
    std::ofstream o(wav, std::ios::binary);   // Format wie test_erzeuger_bk Fall 6 (16 bit Stereo, 48 kHz)
    const uint32_t frames = (uint32_t)w.erz2.size(), bytes = frames * 4, rate = 48000;
    const auto u32 = [&](uint32_t v) { o.write(reinterpret_cast<const char*>(&v), 4); };
    const auto u16 = [&](uint16_t v) { o.write(reinterpret_cast<const char*>(&v), 2); };
    o.write("RIFF", 4); u32(36 + bytes); o.write("WAVEfmt ", 8); u32(16); u16(1); u16(2); u32(rate); u32(rate * 4); u16(4); u16(16);
    o.write("data", 4); u32(bytes);
    const auto pcm = [](float v) { return (int16_t)std::lrintf(std::clamp(v, -1.0f, 1.0f) * 32767.0f); };
    for (uint32_t i = 0; i < frames; ++i) {
      const int16_t a = pcm(w.erz2[i]), b = pcm(w.erz2r[i]);
      o.write(reinterpret_cast<const char*>(&a), 2);
      o.write(reinterpret_cast<const char*>(&b), 2);
    }
    PRUEF(o.good());
    PRUEF(w.raeumen() == 1);
  }
  for (int faeden : {0, 2}) {  // Bug t_bffc3708 (2): kappe = 1 ends the notes of a graph stream that still sound at ab_beat, also with the Werk (stille)
    const auto lauf = [&](int kappe) {
      Welt w(faeden);
      w.erz.setze_bk(2, neu(G));
      w.erz.fenster(fenster(2, {ev(1.0, 57, 1.0f, 6.0)}), 0.0);   // sounds from beat 1 to beat 7
      w.bis(2 * SPB);
      cdj::ErzFenster f = fenster(2, {});
      f.ab_beat = 3.0;
      f.kappe = kappe;
      w.erz.fenster(f, 2.0);
      w.bis(8 * SPB);
      PRUEF(w.raeumen() == 1);
      return w.erz2;
    };
    const auto spitze = [](const std::vector<float>& x, int64_t von, int64_t bis) {
      float m = 0.0f;
      for (int64_t i = von; i < bis; ++i) m = std::max(m, std::abs(x[(size_t)i]));
      return m;
    };
    const auto ohne = lauf(0), mit = lauf(1);
    std::printf("werk kappe faeden=%d: Spitze Beat 3..7 ohne %.3f, mit %.3f\n", faeden, spitze(ohne, 3 * SPB + 512, 7 * SPB), spitze(mit, 3 * SPB + 512, 7 * SPB));
    PRUEF(spitze(ohne, 3 * SPB + 512, 7 * SPB) > 0.1f);   // Positivprobe: without kappe the note rings to beat 7
    PRUEF(spitze(mit, 2 * SPB, 3 * SPB - 1024) > 0.1f);   // with kappe it sounds until the cut ...
    PRUEF(spitze(mit, 3 * SPB + 512, 8 * SPB) == 0.0f);   // ... and is gone right after it
  }
  for (int faeden : {0, 2}) {  // Review t_bffc3708 Minor 1 and K5 with the Werk: stille then a pattern at the same ab cancels the cut; a note at the cut beat is new
    const auto spitze = [](const std::vector<float>& x, int64_t von, int64_t bis) {
      float m = 0.0f;
      for (int64_t i = von; i < bis; ++i) m = std::max(m, std::abs(x[(size_t)i]));
      return m;
    };
    const auto abgebrochen = [&](bool zweites) {
      Welt w(faeden);
      w.erz.setze_bk(2, neu(G));
      w.erz.fenster(fenster(2, {ev(1.0, 57, 1.0f, 6.0)}), 0.0);
      w.bis(2 * SPB);
      cdj::ErzFenster stille = fenster(2, {});
      stille.ab_beat = 3.0;
      stille.kappe = 1;
      w.erz.fenster(stille, 2.0);
      if (zweites) { cdj::ErzFenster f = fenster(2, {ev(7.5, 60, 1.0f, 0.25)}); f.ab_beat = 3.0; w.erz.fenster(f, 2.0); }
      w.bis(7 * SPB);
      PRUEF(w.raeumen() == 1);
      return w.erz2;
    };
    PRUEF(spitze(abgebrochen(true), 3 * SPB + 512, 7 * SPB) > 0.1f);
    PRUEF(spitze(abgebrochen(false), 3 * SPB + 512, 7 * SPB) == 0.0f);
    Welt w(faeden);   // K5: bk_noten applies the cut before the first event at or after the cut beat
    w.erz.setze_bk(2, neu(G));
    w.erz.fenster(fenster(2, {ev(1.0, 57, 1.0f, 6.0)}), 0.0);
    w.bis(2 * SPB);
    cdj::ErzFenster f = fenster(2, {ev(3.0, 60, 1.0f, 1.0)});
    f.ab_beat = 3.0;
    f.kappe = 1;
    w.erz.fenster(f, 2.0);
    w.bis(6 * SPB);
    PRUEF(spitze(w.erz2, 3 * SPB + 512, 4 * SPB - 512) > 0.1f);
    PRUEF(spitze(w.erz2, 4 * SPB + 512, 6 * SPB) == 0.0f);
    PRUEF(w.raeumen() == 1);
  }
  for (int faeden : {0, 2}) {  // Instrument controls under the Werk (review finding 1; D1, D2): ctl_bk in bk_noten, the hold in bk_regler_melden, the clear in bk_wechsel
    const cdj::ErzEv ohne = ev(1.0, 57, 1.0f, 0.5);
    for (bool rastet : {true, false}) {
      // the control of an event reaches the graph before its note: latched = sample exact (no glide from the Stellwerk 0.5), else target + glide
      const auto a = knob_lauf(faeden, rastet, 0.5f, {mit_ctl(1.0, 57, 0.5, 0.2f)}, 2 * SPB);
      const auto r = knob_lauf(faeden, rastet, 0.5f, {mit_ctl(1.0, 57, 0.5, 1.0f)}, 2 * SPB);
      const auto n = knob_lauf(faeden, rastet, 0.5f, {ohne}, 2 * SPB);
      const float anfang = spitze_bis(a, SPB, SPB + 48) / spitze_bis(r, SPB, SPB + 48);
      const float spaet = spitze_bis(a, SPB + 3000, SPB + 6000) / spitze_bis(r, SPB + 3000, SPB + 6000);
      const float ohne_ctl = spitze_bis(n, SPB + 3000, SPB + 6000) / spitze_bis(r, SPB + 3000, SPB + 6000);
      std::printf("werk ctl faeden=%d rastet=%d: onset ratio %.3f, late ratio %.3f, no-control ratio %.3f\n", faeden, (int)rastet, anfang, spaet, ohne_ctl);
      PRUEF(spitze_bis(r, 0, SPB) == 0.0f && spitze_bis(r, SPB, SPB + 48) > 0.1f);   // silent before the note, positive control
      PRUEF(spaet > 0.17f && spaet < 0.23f);                                          // the pattern's value 0.2 arrived (not the Stellwerk 0.5)
      PRUEF(ohne_ctl > 0.45f && ohne_ctl < 0.55f);                                    // control run: without a control the Stellwerk 0.5 plays
      if (rastet) PRUEF(anfang > 0.17f && anfang < 0.23f);                            // latched: the first samples already carry 0.2
      else PRUEF(anfang > 0.5f);                                                      // not latched: the glide has not arrived at the onset
    }
    // hold: the pattern's 1.0 against an unchanged Stellwerk 0.5 plays 1.0 (twice the Stellwerk run), then the human moves the knob to 0.25 -> 0.25 plays
    for (bool rastet : {true, false}) {
      wert_setzen(0.5f);
      Welt w(faeden);
      w.erz.setze_bk_wert(wert);
      w.erz.setze_bk(2, knobgraph(rastet));
      w.erz.fenster(fenster(2, {mit_ctl(1.0, 57, 3.0, 1.0f)}), 0.0);
      w.bis(2 * SPB);
      const float gehalten = spitze_bis(w.erz2, SPB + 3000, 2 * SPB);
      wert[ERZ2][0] = 0.25f;
      w.bis(3 * SPB);
      const float mensch = spitze_bis(w.erz2, 2 * SPB + 8000, 3 * SPB);
      const float stellwerk = spitze_bis(knob_lauf(faeden, rastet, 0.5f, {ev(1.0, 57, 1.0f, 3.0)}, 2 * SPB), SPB + 3000, 2 * SPB);
      std::printf("werk ctl hold faeden=%d rastet=%d: held %.4f (Stellwerk run %.4f), human moved %.4f (ratio %.3f)\n", faeden, (int)rastet, gehalten,
                  stellwerk, mensch, mensch / gehalten);
      PRUEF(gehalten > 0.1f);
      PRUEF(gehalten / stellwerk > 1.8f && gehalten / stellwerk < 2.2f);   // held against the unchanged Stellwerk value
      PRUEF(mensch / gehalten > 0.21f && mensch / gehalten < 0.29f);      // the human's move released the hold
      alles_frei(w);
    }
    // D1: the pattern owns the knob while its events carry a control. An event that plays a note WITHOUT it releases the hold at its sample:
    // the Stellwerk value (0.5) plays from there (latched: from the very first sample of that note).
    for (bool rastet : {true, false}) {
      const auto a = knob_lauf(faeden, rastet, 0.5f, {mit_ctl(1.0, 57, 0.25, 1.0f), ev(3.0, 57, 1.0f, 1.0), ev(5.0, 57, 1.0f, 1.0)}, 6 * SPB + N);
      const float erst = spitze_bis(a, SPB + 3000, SPB + SPB / 4);
      const float zweit_anfang = spitze_bis(a, 3 * SPB, 3 * SPB + 48);
      const float zweit_spaet = spitze_bis(a, 3 * SPB + 3000, 3 * SPB + SPB / 2);
      const float dritt = spitze_bis(a, 5 * SPB + 3000, 5 * SPB + SPB / 2);
      std::printf("werk ctl release by an event without it faeden=%d rastet=%d: first %.4f, second onset %.4f late %.4f, third %.4f\n", faeden, (int)rastet,
                  erst, zweit_anfang, zweit_spaet, dritt);
      PRUEF(erst > 0.1f);
      PRUEF(zweit_spaet / erst > 0.45f && zweit_spaet / erst < 0.55f);   // 0.5 plays again (the hold would give 1.0)
      PRUEF(dritt / erst > 0.45f && dritt / erst < 0.55f);               // and stays released
      const auto ref = knob_lauf(faeden, rastet, 0.5f, {mit_ctl(1.0, 57, 0.25, 1.0f), mit_ctl(3.0, 57, 1.0, 0.5f), mit_ctl(5.0, 57, 1.0, 0.5f)}, 6 * SPB + N);   // the same with an explicit 0.5
      const float ref_anfang = spitze_bis(ref, 3 * SPB, 3 * SPB + 48);
      if (rastet) PRUEF(zweit_anfang / ref_anfang > 0.95f && zweit_anfang / ref_anfang < 1.05f);   // sample exact: even the first samples of the note carry 0.5, not 1.0
      PRUEF(zweit_spaet / spitze_bis(ref, 3 * SPB + 3000, 3 * SPB + SPB / 2) > 0.95f && zweit_spaet / spitze_bis(ref, 3 * SPB + 3000, 3 * SPB + SPB / 2) < 1.05f);
    }
    // D1, documented consequence: the human's move releases the hold, but the next event WITH a control (here beat 3) takes the knob back.
    {
      wert_setzen(0.5f);
      Welt w(faeden);
      w.erz.setze_bk_wert(wert);
      w.erz.setze_bk(2, knobgraph(true));
      w.erz.fenster(fenster(2, {mit_ctl(1.0, 57, 3.0, 1.0f), mit_ctl(3.0, 57, 2.0, 1.0f)}), 0.0);
      w.bis(SPB * 2 + SPB / 5);
      wert[ERZ2][0] = 0.25f;
      w.bis(5 * SPB);
      const float vor = spitze_bis(w.erz2, SPB + 3000, 2 * SPB), mensch = spitze_bis(w.erz2, 2 * SPB + 8000, 3 * SPB - 500),
                  nach = spitze_bis(w.erz2, 3 * SPB + 3000, 4 * SPB);
      std::printf("werk ctl retake faeden=%d: before %.4f, human %.4f, after the next event with a control %.4f\n", faeden, vor, mensch, nach);
      PRUEF(mensch / vor > 0.21f && mensch / vor < 0.29f);
      PRUEF(nach / vor > 0.9f && nach / vor < 1.1f);
      alles_frei(w);
    }
    // D1: a graph swap through bk_wechsel releases all holds. The new graph already sounds a note of its own (no event of the stream is needed to
    // make the knob audible); it plays the Stellwerk value 0.25, not the old graph's held 1.0.
    for (bool rastet : {true, false}) {
      wert_setzen(0.25f);
      Welt w(faeden);
      w.erz.setze_bk_wert(wert);
      w.erz.setze_bk(2, knobgraph(rastet));
      w.erz.fenster(fenster(2, {mit_ctl(0.5, 57, 6.0, 1.0f)}), 0.0);
      w.bis(SPB);
      const float alt = spitze_bis(w.erz2, SPB / 2 + 3000, SPB);
      CypherBk* neu_g = knobgraph(rastet);
      PRUEF(cypher_bk_note_an(neu_g, 0, 57, 1.0f) == 0);
      w.erz.setze_bk(2, neu_g);
      w.bis(2 * SPB);
      const float neu_pegel = spitze_bis(w.erz2, SPB + 3000, 2 * SPB);
      std::printf("werk ctl swap faeden=%d rastet=%d: old graph held %.4f, new graph %.4f (ratio %.3f, want 0.25)\n", faeden, (int)rastet, alt, neu_pegel, neu_pegel / alt);
      PRUEF(alt > 0.1f);
      PRUEF(neu_pegel / alt > 0.21f && neu_pegel / alt < 0.29f);
      alles_frei(w);
    }
  }
  PRUEF_ENDE();
}
