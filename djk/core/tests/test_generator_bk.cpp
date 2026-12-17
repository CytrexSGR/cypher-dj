// Baukasten S3a Task 2: ein Strom mit Graph (bk) spielt Noten am Sample des Beats in den Eingang seines Kanals, ohne
// Vorhalt, das Off am Sample nach dauer; Kit und MIDI schweigen, solange der Graph gilt. Wechsel: der alte behält seine
// Noten, klingt 240 Samples linear aus (bitgenau gegen eine Referenz) und kommt danach über bk_frei() zurück; ein zweiter
// Wechsel im Ausklang verliert nichts. Unter dem Allokationswächter allokieren block, setze_bk und bk_frei nicht und
// geben nicht frei. Die Ausgabe ist auf ±8 geklemmt. Negativ-Kontrolle: ein Kit-Strom ohne Graph klingt unverändert.
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <sstream>
#include <string>
#include <memory>
#include <vector>

#include "cypherdj/cypher_bk_ffi.h"
#include "cypherdj/generator.h"
#include "check.h"
#include "alloc_intercept.h"   // zuletzt: ersetzt malloc und Verwandte (wie test_core_arr_sinks_alloc.cpp:17)

namespace {

constexpr int N = 256;
constexpr int64_t SPB = 22500;  // 128 BPM bei 48 kHz
constexpr int ERZ2 = 1, ERZ3 = 2;   // output indices of streams 2 and 3 (stream - 1)
constexpr int ERZ_5 = 1, ERZ_6 = 2;   // S5r: the streams 2 and 3 of the knob cases (output index = stream - 1; also the knob row)
const char* G = R"({"format":"baukasten/2","name":"t","stimmen":2,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"v","art":"mul"},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"s.aus","nach":"v.a"},{"von":"n.gate","nach":"v.b"},{"von":"v.aus","nach":"o.x"}]})";

const char* GA = R"({"format":"baukasten/2","name":"t","stimmen":2,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"e","art":"adsr","a":0.001,"d":0.1,"s":1,"r":1.0},{"id":"v","art":"mul"},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"n.gate","nach":"e.gate"},{"von":"s.aus","nach":"v.a"},{"von":"e.aus","nach":"v.b"},{"von":"v.aus","nach":"o.x"}]})";
CypherBk* graphA() {
  char f[256] = {};
  CypherBk* h = cypher_bk_neu(GA, 48000.0, f, sizeof f);
  PRUEF(h != nullptr);
  return h;
}
// S5r: Säge x gate x Regler 1 (0..1) -> Pegel; der Regler skaliert die Ausgabe linear
const char* GR = R"({"format":"baukasten/2","name":"r","stimmen":1,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"v","art":"mul"},{"id":"r","art":"regler","nr":1,"min":0,"max":1},{"id":"w","art":"mul"},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"s.aus","nach":"v.a"},{"von":"n.gate","nach":"v.b"},{"von":"v.aus","nach":"w.a"},{"von":"r.aus","nach":"w.b"},{"von":"w.aus","nach":"o.x"}]})";
CypherBk* graphR() {
  char f[256] = {};
  CypherBk* h = cypher_bk_neu(GR, 48000.0, f, sizeof f);
  PRUEF(h != nullptr);
  return h;
}
CypherBk* graph() {
  char f[256] = {};
  CypherBk* h = cypher_bk_neu(G, 48000.0, f, sizeof f);
  PRUEF(h != nullptr);
  return h;
}

struct Welt {
  cdj::Karte karte{128.0, 0};
  // on the heap: with the sound parameters per event (drum rack) an Erzeuger no longer fits two or three times on the 8 MB stack
  std::unique_ptr<cdj::Erzeuger> erz_p = std::make_unique<cdj::Erzeuger>();
  cdj::Erzeuger& erz = *erz_p;
  std::vector<float> pl = std::vector<float>(cdj::MIX_KANAELE * N), pr = pl;
  float* l[cdj::MIX_KANAELE];
  float* r[cdj::MIX_KANAELE];
  std::vector<float> erz2, erz2r, erz3;
  int64_t s = 0;
  Welt() { for (int k = 0; k < cdj::MIX_KANAELE; ++k) { l[k] = &pl[k * N]; r[k] = &pr[k * N]; } }
  void bis(int64_t ende) {
    while (s < ende) {
      std::fill(pl.begin(), pl.end(), 0.0f);
      std::fill(pr.begin(), pr.end(), 0.0f);
      erz.block(karte, s, N, l, r, nullptr, s);
      erz2.insert(erz2.end(), l[ERZ2], l[ERZ2] + N);
      erz2r.insert(erz2r.end(), r[ERZ2], r[ERZ2] + N);
      erz3.insert(erz3.end(), l[ERZ3], l[ERZ3] + N);
      s += N;
    }
  }
};

cdj::ErzFenster fenster(int strom, std::initializer_list<cdj::ErzEv> evs) {
  cdj::ErzFenster f{};
  f.strom = strom;
  f.sendung = 1;
  f.ab_beat = 0.0;
  f.bis_beat = 8.0;
  for (const auto& e : evs) f.ev[f.n++] = e;
  return f;
}

cdj::ErzEv ev(double beat, int note, float vel, double dauer) {
  cdj::ErzEv e{beat, note, 1, vel};
  e.dauer = dauer;
  return e;
}

int64_t erstes(const std::vector<float>& x) {
  for (size_t i = 0; i < x.size(); ++i) if (x[i] != 0.0f) return (int64_t)i;
  return -1;
}

}  // namespace

int main() {
  cdj::Kit kit;  // Klang auf Note 57: darf auf dem Graph-Strom NICHT klingen, auf erz/3 schon
  kit.klang[57].frames = 1;
  kit.klang[57].daten = {1.0f, 1.0f};
  kit.n = 1;

  {  // 1) Note am Beat 1 klingt ab Sample SPB, nicht früher (Vorhalt 0); Kit schweigt; Off nach dauer 0,5 Beat
    Welt w;
    w.erz.setze_strom(2, &kit);
    w.erz.setze_bk(2, graph());
    w.erz.fenster(fenster(2, {ev(1.0, 57, 1.0f, 0.5)}), 0.0);
    w.bis(3 * SPB);
    std::printf("bk: erstes Sample %lld (soll %lld)\n", (long long)erstes(w.erz2), (long long)SPB);
    PRUEF(erstes(w.erz2) == SPB + 1);   // Note am Sample SPB, die Säge liefert dort selbst 0
    {  // Kit schweigt: derselbe Lauf ohne Kit am Strom ist bitgleich
      Welt o;
      o.erz.setze_bk(2, graph());
      o.erz.fenster(fenster(2, {ev(1.0, 57, 1.0f, 0.5)}), 0.0);
      o.bis(3 * SPB);
      PRUEF(o.erz2 == w.erz2);
      CypherBk* f[2];
      o.erz.setze_bk(2, nullptr);
      o.bis(o.s + 2 * N);
      for (int i = 0, nf = o.erz.bk_frei(f, 2); i < nf; ++i) cypher_bk_frei(f[i]);
    }
    PRUEF(w.erz2[SPB] == 0.0f);
    PRUEF(w.erz2[SPB + SPB / 2 - 1] != 0.0f);   // Off am Sample: das letzte Sample vor dem Off klingt
    PRUEF(w.erz2[SPB + SPB / 2] == 0.0f);       // und das Off-Sample selbst nicht (gate 0)
    float an = 0.0f, nach = 0.0f;
    for (int64_t i = SPB; i < SPB + SPB / 2; ++i) an = std::max(an, std::abs(w.erz2[i]));
    for (int64_t i = SPB + SPB / 2 + 10; i < 3 * SPB; ++i) nach = std::max(nach, std::abs(w.erz2[i]));
    PRUEF(an > 0.1f);
    PRUEF(nach == 0.0f);   // gate 0 nach dem Off: der Graph (Säge · gate) schweigt
    CypherBk* frei[4];
    PRUEF(w.erz.bk_frei(frei, 4) == 0);
    w.erz.setze_bk(2, nullptr);
    w.bis(4 * SPB);
    PRUEF(w.erz.bk_frei(frei, 4) == 1);
    cypher_bk_frei(frei[0]);
  }
  {  // 2) Negativ-Kontrolle: ohne Graph ist der Strom ein Kit-Strom wie bisher (das Kit klingt am Beat)
    Welt w;
    w.erz.setze_strom(3, &kit);
    w.erz.fenster(fenster(3, {ev(1.0, 57, 1.0f, 0.5)}), 0.0);
    w.bis(2 * SPB);
    PRUEF(erstes(w.erz3) == SPB);
    PRUEF(erstes(w.erz2) == -1);
  }
  {  // 3) Wechsel während die Note klingt: der alte (G, ohne Hüllkurve) behält die Note und blendet linear aus
    Welt w;
    w.erz.setze_bk(2, graph());
    w.erz.fenster(fenster(2, {ev(0.0, 57, 1.0f, 4.0)}), 0.0);
    w.bis(2 * N);
    CypherBk* frei[4];
    w.erz.setze_bk(2, graph());   // neuer Graph ohne Note: alles, was danach klingt, ist der Ausklang
    const size_t a = w.erz2.size();
    w.bis(w.s + 2 * N);
    float vor = 0.0f, spaet = 0.0f;
    for (size_t i = a; i < a + 16; ++i) vor = std::max(vor, std::abs(w.erz2[i]));
    for (size_t i = a + cdj::ERZ_AUSKLANG; i < w.erz2.size(); ++i) spaet = std::max(spaet, std::abs(w.erz2[i]));
    std::printf("F3: vor=%g spaet=%g\n", vor, spaet);
    PRUEF(vor > 0.05f);
    PRUEF(spaet == 0.0f);
    // Referenz: gleicher Graph, gleiche Note, direkt (Note gehalten, kein alle_aus), mal linearer Rampe
    CypherBk* ref = graph();
    cypher_bk_note_an(ref, 0, 57, 1.0f);
    std::vector<float> l(2 * N), r(2 * N);
    cypher_bk_block(ref, l.data(), r.data(), N);
    cypher_bk_block(ref, l.data(), r.data(), N);
    std::vector<float> rl(N), rr(N);
    cypher_bk_block(ref, rl.data(), rr.data(), N);
    double maxabw = 0.0;
    for (int i = 0; i < cdj::ERZ_AUSKLANG; ++i) {
      const float soll = rl[i] * (1.0f - (float)(i + 1) / (float)cdj::ERZ_AUSKLANG);
      maxabw = std::max(maxabw, (double)std::abs(w.erz2[a + i] - soll));
    }
    std::printf("F3: max Abweichung zur Referenz %g\n", maxabw);
    PRUEF(maxabw < 1e-6);
    cypher_bk_frei(ref);
    int nf = w.erz.bk_frei(frei, 4);
    PRUEF(nf == 1);
    for (int i = 0; i < nf; ++i) cypher_bk_frei(frei[i]);
    w.erz.setze_bk(2, nullptr);
    w.bis(w.s + 2 * N);
    nf = w.erz.bk_frei(frei, 4);
    PRUEF(nf == 1);
    for (int i = 0; i < nf; ++i) cypher_bk_frei(frei[i]);
  }
  {  // 3b) zweiter Wechsel noch im Ausklang: der erste Ausklang endet sofort, nichts geht verloren (A, B frei; C klingt)
    Welt w;
    CypherBk* frei[8];
    w.erz.setze_bk(2, graphA());
    w.bis(2 * N);
    w.erz.setze_bk(2, graphA());   // A klingt aus
    w.erz.setze_bk(2, graphA());   // B abgelöst, bevor ein Block lief: A geht sofort frei
    w.bis(w.s + 4 * N);
    const int nf = w.erz.bk_frei(frei, 8);
    PRUEF(nf == 2);
    for (int i = 0; i < nf; ++i) cypher_bk_frei(frei[i]);
    w.erz.setze_bk(2, nullptr);
    w.bis(w.s + 4 * N);
    PRUEF(w.erz.bk_frei(frei, 8) == 1);
    cypher_bk_frei(frei[0]);
  }
  {  // 4) Allokationswächter: block mit Noten, setze_bk (Graph vorher gebaut) und bk_frei allokieren nicht
    Welt w;
    CypherBk* a = graph();
    CypherBk* b = graph();
    w.erz.setze_bk(2, a);
    w.erz.fenster(fenster(2, {ev(0.5, 57, 1.0f, 0.5), ev(1.0, 60, 1.0f, 0.5), ev(1.5, 64, 0.7f, 2.0)}), 0.0);
    w.bis(N);   // erster Block außerhalb der Zählung (Vectors der Welt wachsen)
    w.erz2.reserve(1 << 20);
    w.erz2r.reserve(1 << 20);   // Hörprobe (Fall 6) sammelt den rechten Kanal mit: auch er darf in Fall 4 nicht wachsen
    w.erz3.reserve(1 << 20);
    CypherBk* frei[4];
    int nf = 0;
    if (!ALLOC_ABFANG_VERFUEGBAR) std::printf("bk: Allokationswaechter fehlt (Sanitizer-Bau), Fall 4 uebersprungen\n");
    abfang_an();   // Positiv-Kontrolle: der Wächter sieht Allokationen aus dem Rust-Teil
    CypherBk* probe = graph();
    const long pos = abfang_aus();
    cypher_bk_frei(probe);
    PRUEF(!ALLOC_ABFANG_VERFUEGBAR || pos > 0);
    abfang_an();   // tests/alloc_intercept.h; Form wie tests/test_core_arr_sinks_alloc.cpp:52-54
    w.bis(2 * SPB);
    w.erz.setze_bk(2, b);
    w.bis(w.s + 2 * N);
    nf = w.erz.bk_frei(frei, 4);
    const AbfangZahlen az = abfang_zahlen();
    abfang_aus();
    const long allok = az.summe();   // Allokation + free + Sperren + Schlafen
    std::printf("bk: Allokationen/Freigaben im Callback-Pfad %ld (Positiv-Kontrolle %ld)\n", allok, pos);
    PRUEF(!ALLOC_ABFANG_VERFUEGBAR || allok == 0);
    PRUEF(nf == 1);
    for (int i = 0; i < nf; ++i) cypher_bk_frei(frei[i]);
    w.erz.setze_bk(2, nullptr);
    w.bis(w.s + 2 * N);
    nf = w.erz.bk_frei(frei, 4);
    for (int i = 0; i < nf; ++i) cypher_bk_frei(frei[i]);
    const auto st = w.erz.bk_stand();
    PRUEF(st.verloren == 0 && st.panik == 0);
  }
  {  // 5) D7: Ausgabe über 8 wird auf 8 geklemmt (Graph liefert konstant 100); NaN/Inf fängt schon der Wächter des Programms
    const char* GK = R"({"format":"baukasten/2","name":"k","stimmen":1,"knoten":[{"id":"k","art":"konst","wert":100},{"id":"o","art":"ausgang"}],"kanten":[{"von":"k.aus","nach":"o.x"}]})";
    char f[256] = {};
    CypherBk* h = cypher_bk_neu(GK, 48000.0, f, sizeof f);
    PRUEF(h != nullptr);
    Welt w;
    w.erz.setze_bk(2, h);
    w.bis(2 * N);
    float mx = -1e9f, mn = 1e9f;
    for (float v : w.erz2) { mx = std::max(mx, v); mn = std::min(mn, v); }
    PRUEF(mx == 8.0f && mn == 8.0f);
    w.erz.setze_bk(2, nullptr);
    w.bis(w.s + 2 * N);
    CypherBk* frei[4];
    const int nf = w.erz.bk_frei(frei, 4);
    PRUEF(nf == 1);
    for (int i = 0; i < nf; ++i) cypher_bk_frei(frei[i]);
  }
  if (const char* wav = std::getenv("CYPHERDJ_BK_WAV")) {  // 6) Hörprobe: juno-pad.json im Erzeuger, A2 C#3 E3 A3, dann der Akkord, als WAV
    std::ifstream f(CYPHERDJ_DJK "/instruments/modular_dsp/demos/juno-pad.json");
    std::stringstream text;
    text << f.rdbuf();
    PRUEF(f.good() || f.eof());
    char fehler[256] = {};
    CypherBk* h = cypher_bk_neu(text.str().c_str(), 48000.0, fehler, sizeof fehler);
    PRUEF(h != nullptr);
    Welt w;
    w.erz.setze_bk(2, h);
    w.erz.fenster(fenster(2, {ev(0.0, 45, 0.8f, 1.0), ev(1.0, 49, 0.8f, 1.0), ev(2.0, 52, 0.8f, 1.0), ev(3.0, 57, 0.8f, 1.0),
                              ev(4.0, 45, 0.8f, 4.0), ev(4.0, 49, 0.8f, 4.0), ev(4.0, 52, 0.8f, 4.0), ev(4.0, 57, 0.8f, 4.0)}), 0.0);
    w.bis(10 * SPB);
    float spitze = 0.0f;
    for (size_t i = 0; i < w.erz2.size(); ++i) spitze = std::max({spitze, std::abs(w.erz2[i]), std::abs(w.erz2r[i])});
    std::printf("bk: Hoerprobe %zu Frames, Spitze %.4f, rettungen %u, verloren %u, panik %u\n", w.erz2.size(), spitze,
                cypher_bk_rettungen(h), w.erz.bk_stand().verloren, w.erz.bk_stand().panik);
    PRUEF(spitze > 0.01f);
    std::ofstream o(wav, std::ios::binary);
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
    w.erz.setze_bk(2, nullptr);
    w.bis(w.s + 2 * N);
    CypherBk* frei[4];
    const int nf = w.erz.bk_frei(frei, 4);
    PRUEF(nf == 1);
    for (int i = 0; i < nf; ++i) cypher_bk_frei(frei[i]);
  }
  {  // S5r 7) Regler <kanal>/bk/1: erz/5 folgt dem Wert, erz/6 bleibt bitgleich; ein getauschter Graph bekommt den aktuellen Wert (D5)
    constexpr int64_t N2 = 11250;   // Note des zweiten Graphen (Beat 0,5), hinter dem Tausch bei 40 N
    struct Aus { std::vector<float> k8, k9; };
    // wb: Wert von erz/5/bk/1 ab 20 N, wc: ab 40 N (dort Tausch auf einen neuen Graphen, wenn tausch)
    const auto lauf = [&](float wb, float wc, bool tausch) {
      static float wert[cdj::MIX_KANAELE][cypherdj::stellwerk::BK_REGLER_N];
      for (auto& z : wert) for (float& v : z) v = 0.5f;
      Welt w;
      w.erz.setze_bk_wert(wert);
      w.erz.setze_bk(2, graphR());
      w.erz.setze_bk(3, graphR());
      w.erz.fenster(fenster(2, {ev(0.0, 57, 1.0f, 8.0), ev(0.5, 57, 1.0f, 4.0)}), 0.0);
      w.erz.fenster(fenster(3, {ev(0.0, 57, 1.0f, 8.0)}), 0.0);
      Aus a;
      const auto bis = [&](int64_t ende) {
        while (w.s < ende) {
          std::fill(w.pl.begin(), w.pl.end(), 0.0f);
          std::fill(w.pr.begin(), w.pr.end(), 0.0f);
          w.erz.block(w.karte, w.s, N, w.l, w.r, nullptr, w.s);
          a.k8.insert(a.k8.end(), w.l[ERZ_5], w.l[ERZ_5] + N);
          a.k9.insert(a.k9.end(), w.l[ERZ_6], w.l[ERZ_6] + N);
          w.s += N;
        }
      };
      bis(20 * N);
      wert[ERZ_5][0] = wb;
      bis(40 * N);
      wert[ERZ_5][0] = wc;
      if (tausch) w.erz.setze_bk(2, graphR());
      bis(N2 + 40 * N);
      w.erz.setze_bk(2, nullptr);
      w.erz.setze_bk(3, nullptr);
      bis(w.s + 3 * N);
      CypherBk* f[8];
      for (int nf; (nf = w.erz.bk_frei(f, 8)) > 0;) for (int i = 0; i < nf; ++i) cypher_bk_frei(f[i]);
      return a;
    };
    const auto spitze = [](const std::vector<float>& x, int64_t von, int64_t bis) {
      float m = 0.0f;
      for (int64_t i = von; i < bis; ++i) m = std::max(m, std::abs(x[(size_t)i]));
      return m;
    };
    const Aus e = lauf(1.0f, 0.9f, true);     // erz/5/bk/1: 0,5 -> 1,0 bei 20 N, -> 0,9 und neuer Graph bei 40 N
    const Aus ref = lauf(1.0f, 1.0f, true);   // Referenz Tausch: derselbe Lauf mit 1,0 statt 0,9
    const Aus ruhe = lauf(0.5f, 0.5f, false); // nichts ändert sich
    const float a05 = spitze(e.k8, 10 * N, 20 * N), a10 = spitze(e.k8, 30 * N, 40 * N);
    const float c09 = spitze(e.k8, N2 + 20 * N, N2 + 40 * N), c10 = spitze(ref.k8, N2 + 20 * N, N2 + 40 * N);
    std::printf("bk regler: 0,5 -> %.4f, 1,0 -> %.4f (Faktor %.3f), nach Tausch 0,9 -> %.4f gegen 1,0 -> %.4f (Faktor %.3f), "
                "erz/6 gegen ruhigen Lauf %s\n", a05, a10, a10 / a05, c09, c10, c09 / c10, e.k9 == ruhe.k9 ? "bitgleich" : "ANDERS");
    PRUEF(a05 > 0.05f);                          // Positivprobe: der Graph klingt
    PRUEF(a10 / a05 > 1.95f && a10 / a05 < 2.05f);
    PRUEF(c10 > 0.05f);
    PRUEF(c09 / c10 > 0.88f && c09 / c10 < 0.92f);   // der getauschte Graph steht auf 0,9, nicht auf seinem Vorgabewert
    PRUEF(e.k9 == ruhe.k9);                      // Gegenprobe: erz/6 hört nichts von erz/5
    PRUEF(spitze(e.k9, 10 * N, 20 * N) > 0.05f); // und klingt
    {  // 7b) Allokationswächter über die Reglerfahrt
      static float wert[cdj::MIX_KANAELE][cypherdj::stellwerk::BK_REGLER_N];
      for (auto& z : wert) for (float& v : z) v = 0.5f;
      Welt w;
      w.erz.setze_bk_wert(wert);
      w.erz.setze_bk(2, graphR());
      w.erz.fenster(fenster(2, {ev(0.0, 57, 1.0f, 8.0)}), 0.0);
      w.bis(N);
      w.erz2.reserve(1 << 20);
      w.erz2r.reserve(1 << 20);
      w.erz3.reserve(1 << 20);
      abfang_an();
      for (int i = 0; i < 40; ++i) {
        wert[ERZ_5][0] = (float)(i % 7) / 6.0f;
        w.bis(w.s + N);
      }
      const AbfangZahlen az = abfang_zahlen();
      abfang_aus();
      std::printf("bk regler: Allokationen/Freigaben über die Reglerfahrt %ld\n", az.summe());
      PRUEF(!ALLOC_ABFANG_VERFUEGBAR || az.summe() == 0);
      w.erz.setze_bk(2, nullptr);
      w.bis(w.s + 2 * N);
      CypherBk* f[4];
      const int nf = w.erz.bk_frei(f, 4);
      PRUEF(nf == 1);
      for (int i = 0; i < nf; ++i) cypher_bk_frei(f[i]);
    }
    {  // 7d) 32-knob widening: the knobs 9 and 32 of erz/5 reach a graph that reads them; a neighbour knob does not move it
      // graph = GR with its regler node on knob `gn`; row erz/5, knob `bewegt` goes 0.5 -> 1.0 at 20 N. Returns peak(1.0) / peak(0.5) of erz/5.
      const auto knopf_lauf = [&](int gn, int bewegt) {
        static float wert[cdj::MIX_KANAELE][cypherdj::stellwerk::BK_REGLER_N];
        for (auto& z : wert) for (float& v : z) v = 0.5f;
        std::string json = GR;
        const size_t pos = json.find("\"nr\":1,");
        PRUEF(pos != std::string::npos);
        json.replace(pos, 7, "\"nr\":" + std::to_string(gn) + ",");
        char f[256] = {};
        CypherBk* h = cypher_bk_neu(json.c_str(), 48000.0, f, sizeof f);
        PRUEF(h != nullptr);
        Welt w;
        w.erz.setze_bk_wert(wert);
        w.erz.setze_bk(2, h);
        w.erz.fenster(fenster(2, {ev(0.0, 57, 1.0f, 8.0)}), 0.0);
        std::vector<float> k;
        const auto bis = [&](int64_t ende) {
          while (w.s < ende) {
            std::fill(w.pl.begin(), w.pl.end(), 0.0f);
            std::fill(w.pr.begin(), w.pr.end(), 0.0f);
            w.erz.block(w.karte, w.s, N, w.l, w.r, nullptr, w.s);
            k.insert(k.end(), w.l[ERZ_5], w.l[ERZ_5] + N);
            w.s += N;
          }
        };
        bis(20 * N);
        wert[ERZ_5][bewegt - 1] = 1.0f;
        bis(40 * N);
        w.erz.setze_bk(2, nullptr);
        bis(w.s + 3 * N);
        CypherBk* fr[8];
        for (int nf; (nf = w.erz.bk_frei(fr, 8)) > 0;) for (int i = 0; i < nf; ++i) cypher_bk_frei(fr[i]);
        const float vorher = spitze(k, 10 * N, 20 * N), nachher = spitze(k, 30 * N, 40 * N);
        PRUEF(vorher > 0.05f);   // positive control: the graph sounds
        return nachher / vorher;
      };
      const float r9 = knopf_lauf(9, 9), r32 = knopf_lauf(32, 32), r17 = knopf_lauf(17, 17);
      const float n32 = knopf_lauf(32, 31), n9 = knopf_lauf(9, 10);   // negative controls: the neighbour knob moves, the graph does not
      // 64-knob widening: the knobs 33, 48 and 64 (needs hall_ffi with REGLER 64: on an older library the node of such a knob is not in the path)
      const float r33 = knopf_lauf(33, 33), r48 = knopf_lauf(48, 48), r64 = knopf_lauf(64, 64);
      const float n64 = knopf_lauf(64, 63), n33 = knopf_lauf(33, 34);
      std::printf("bk regler 32: knob 9 x%.3f, knob 17 x%.3f, knob 32 x%.3f; neighbour knob: 32 -> x%.3f, 9 -> x%.3f\n", r9, r17, r32, n32, n9);
      std::printf("bk regler 64: knob 33 x%.3f, knob 48 x%.3f, knob 64 x%.3f; neighbour knob: 64 -> x%.3f, 33 -> x%.3f\n", r33, r48, r64, n64, n33);
      PRUEF(r33 > 1.95f && r33 < 2.05f);
      PRUEF(r48 > 1.95f && r48 < 2.05f);
      PRUEF(r64 > 1.95f && r64 < 2.05f);
      PRUEF(n64 > 0.99f && n64 < 1.01f);
      PRUEF(n33 > 0.99f && n33 < 1.01f);
      PRUEF(r9 > 1.95f && r9 < 2.05f);
      PRUEF(r17 > 1.95f && r17 < 2.05f);
      PRUEF(r32 > 1.95f && r32 < 2.05f);
      PRUEF(n32 > 0.99f && n32 < 1.01f);
      PRUEF(n9 > 0.99f && n9 < 1.01f);
    }
    {  // 7c) K10: ohne Werte-Zeiger keine Meldung, der Graph bleibt auf seinen Werten (kein Absturz)
      Welt w;
      w.erz.setze_bk(2, graphR());
      w.erz.fenster(fenster(2, {ev(0.0, 57, 1.0f, 8.0)}), 0.0);
      w.bis(20 * N);
      PRUEF(w.erz2.size() == 20 * (size_t)N);
      w.erz.setze_bk(2, nullptr);
      w.bis(w.s + 2 * N);
      CypherBk* f[4];
      const int nf = w.erz.bk_frei(f, 4);
      PRUEF(nf == 1);
      for (int i = 0; i < nf; ++i) cypher_bk_frei(f[i]);
    }
  }
  {  // Bug t_bffc3708 (2): a window with kappe = 1 ends the graph notes that still sound at its ab_beat (stille); without kappe they ring on.
    // Note at beat 1 for 6 beats (to beat 7). Window [3, 8) replaces the future; with kappe the graph hears note_aus at beat 3.
    const auto lauf = [&](int kappe, bool neue_note) {
      Welt w;
      w.erz.setze_bk(2, graph());
      w.erz.fenster(fenster(2, {ev(1.0, 57, 1.0f, 6.0)}), 0.0);
      w.bis(2 * SPB);   // the note sounds since beat 1
      cdj::ErzFenster f = neue_note ? fenster(2, {ev(5.0, 60, 1.0f, 0.5)}) : fenster(2, {});
      f.ab_beat = 3.0;
      f.kappe = kappe;
      w.erz.fenster(f, 2.0);
      w.bis(8 * SPB);
      CypherBk* fr[4];
      w.erz.setze_bk(2, nullptr);
      w.bis(w.s + 2 * N);
      for (int i = 0, nf = w.erz.bk_frei(fr, 4); i < nf; ++i) cypher_bk_frei(fr[i]);
      return w.erz2;
    };
    const auto spitze = [](const std::vector<float>& x, int64_t von, int64_t bis) {
      float m = 0.0f;
      for (int64_t i = von; i < bis; ++i) m = std::max(m, std::abs(x[(size_t)i]));
      return m;
    };
    const auto ohne = lauf(0, false), mit = lauf(1, false), mit_neu = lauf(1, true);
    std::printf("kappe: Spitze Beat 3..7 ohne %.3f, mit %.3f; letztes klingendes Sample mit kappe %lld (soll %lld)\n",
                spitze(ohne, 3 * SPB + 64, 7 * SPB), spitze(mit, 3 * SPB + 64, 7 * SPB), (long long)(3 * SPB), (long long)(3 * SPB));
    PRUEF(spitze(ohne, 3 * SPB + 64, 7 * SPB) > 0.1f);   // Positivprobe: without kappe the note rings to beat 7 (the old behaviour)
    PRUEF(spitze(mit, 2 * SPB, 3 * SPB - 1) > 0.1f);     // with kappe it sounds up to the cut
    PRUEF(spitze(mit, 3 * SPB, 8 * SPB) == 0.0f);        // and is gone at beat 3 (G has no release: gate 0 is silence)
    PRUEF(spitze(mit_neu, 3 * SPB, 5 * SPB - 1) == 0.0f);   // new window with a note at beat 5: the old one is cut ...
    PRUEF(spitze(mit_neu, 5 * SPB, 5 * SPB + SPB / 2 - 1) > 0.1f);   // ... the new note (after the cut) still plays
  }
  {  // Review t_bffc3708 Minor 1: stille, then a pattern with notes at the same ab (kappe 0 window): the pending cut is cancelled, the held note rings on
    const auto lauf = [&](bool zweites) {
      Welt w;
      w.erz.setze_bk(2, graph());
      w.erz.fenster(fenster(2, {ev(1.0, 57, 1.0f, 6.0)}), 0.0);
      w.bis(2 * SPB);
      cdj::ErzFenster stille = fenster(2, {});
      stille.ab_beat = 3.0;
      stille.kappe = 1;
      w.erz.fenster(stille, 2.0);
      if (zweites) { cdj::ErzFenster f = fenster(2, {ev(7.5, 60, 1.0f, 0.25)}); f.ab_beat = 3.0; w.erz.fenster(f, 2.0); }
      w.bis(7 * SPB);
      CypherBk* fr[4];
      w.erz.setze_bk(2, nullptr);
      w.bis(w.s + 2 * N);
      for (int i = 0, nf = w.erz.bk_frei(fr, 4); i < nf; ++i) cypher_bk_frei(fr[i]);
      return w.erz2;
    };
    const auto spitze = [](const std::vector<float>& x, int64_t von, int64_t bis) {
      float m = 0.0f;
      for (int64_t i = von; i < bis; ++i) m = std::max(m, std::abs(x[(size_t)i]));
      return m;
    };
    PRUEF(spitze(lauf(true), 3 * SPB + 64, 7 * SPB) > 0.1f);    // cancelled: rings to beat 7
    PRUEF(spitze(lauf(false), 3 * SPB + 64, 7 * SPB) == 0.0f);   // positive control: the cut stays without the second window
  }
  {  // K5 (S3a): a note that starts at the cut beat, in the cut block, is new: it sounds its full length (beat 3 to 4), not one sample
    Welt w;
    w.erz.setze_bk(2, graph());
    w.erz.fenster(fenster(2, {ev(1.0, 57, 1.0f, 6.0)}), 0.0);
    w.bis(2 * SPB);
    cdj::ErzFenster f = fenster(2, {ev(3.0, 60, 1.0f, 1.0)});
    f.ab_beat = 3.0;
    f.kappe = 1;
    w.erz.fenster(f, 2.0);
    w.bis(6 * SPB);
    float neu = 0.0f, danach = 0.0f;
    for (int64_t i = 3 * SPB + 64; i < 4 * SPB; ++i) neu = std::max(neu, std::abs(w.erz2[(size_t)i]));
    for (int64_t i = 4 * SPB + 64; i < 6 * SPB; ++i) danach = std::max(danach, std::abs(w.erz2[(size_t)i]));
    PRUEF(neu > 0.1f);
    PRUEF(danach == 0.0f);   // and nothing of the old note is left after the new one ended
    CypherBk* fr[4];
    w.erz.setze_bk(2, nullptr);
    w.bis(w.s + 2 * N);
    for (int i = 0, nf = w.erz.bk_frei(fr, 4); i < nf; ++i) cypher_bk_frei(fr[i]);
  }
  {  // instrument controls of a pattern event reach the graph before its note: a latched knob at the note's sample, another knob as target (glide);
     // the pattern's value is held against the Stellwerk value until the human moves that knob or the stream gets another graph
    static float wert[cdj::MIX_KANAELE][cypherdj::stellwerk::BK_REGLER_N];
    const auto spitze = [](const std::vector<float>& x, int64_t von, int64_t bis) {
      float m = 0.0f;
      for (int64_t i = von; i < bis; ++i) m = std::max(m, std::abs(x[(size_t)i]));
      return m;
    };
    const auto mit_ctl = [](double beat, double dauer, float k1) {
      cdj::ErzEv e = ev(beat, 57, 1.0f, dauer);
      e.n_ctl = 1;
      e.ctl[0] = {cdj::ERZ_CTL_REGLER, 1, k1};
      return e;
    };
    const auto frei = [](Welt& w) {
      CypherBk* f[8];
      for (int nf; (nf = w.erz.bk_frei(f, 8)) > 0;) for (int i = 0; i < nf; ++i) cypher_bk_frei(f[i]);
    };
    const auto lauf1 = [&](bool rastet, const cdj::ErzEv& e, int64_t bis) {   // one note on stream 2, Stellwerk 0.5
      for (auto& z : wert) for (float& v : z) v = 0.5f;
      Welt w;
      w.erz.setze_bk_wert(wert);
      std::string g = GR;
      if (rastet) g.replace(g.find("\"nr\":1,"), 7, "\"nr\":1,\"rastet\":1,");
      char fe[256] = {};
      CypherBk* h = cypher_bk_neu(g.c_str(), 48000.0, fe, sizeof fe);
      PRUEF(h != nullptr);
      w.erz.setze_bk(2, h);
      w.erz.fenster(fenster(2, {e}), 0.0);
      w.bis(bis);
      w.erz.setze_bk(2, nullptr);
      w.bis(w.s + 3 * N);
      frei(w);
      return w.erz2;
    };
    const cdj::ErzEv ohne = ev(1.0, 57, 1.0f, 0.5);
    {  // latched: the very first samples of the note already carry the pattern's value (0.2), no glide from 0.5
      const auto a = lauf1(true, mit_ctl(1.0, 0.5, 0.2f), 2 * SPB), r = lauf1(true, mit_ctl(1.0, 0.5, 1.0f), 2 * SPB);
      const float q = spitze(a, SPB, SPB + 48) / spitze(r, SPB, SPB + 48);
      std::printf("bk ctl latched: first 48 samples ratio %.3f (want 0.2)\n", q);
      PRUEF(q > 0.17f && q < 0.23f);
      PRUEF(spitze(a, 0, SPB) == 0.0f);
    }
    {  // not latched: the value becomes the target, the glide (20 ms) has arrived after 1500 samples; at the onset it is still near 0.5
      const auto a = lauf1(false, mit_ctl(1.0, 0.5, 0.2f), 2 * SPB), r = lauf1(false, mit_ctl(1.0, 0.5, 1.0f), 2 * SPB);
      const float spaet = spitze(a, SPB + 3000, SPB + 6000) / spitze(r, SPB + 3000, SPB + 6000);
      const float am_anfang = spitze(a, SPB, SPB + 48) / spitze(r, SPB, SPB + 48);
      std::printf("bk ctl not latched: late ratio %.3f (want 0.2), onset ratio %.3f (glide, not 0.2)\n", spaet, am_anfang);
      PRUEF(spaet > 0.17f && spaet < 0.23f);
      PRUEF(am_anfang > 0.5f);
      const auto n = lauf1(false, ohne, 2 * SPB);   // control: without a control the Stellwerk 0.5 plays
      PRUEF(spitze(n, SPB + 3000, SPB + 6000) / spitze(r, SPB + 3000, SPB + 6000) > 0.45f);
    }
    {  // hold: pattern 1.0 against an unchanged Stellwerk 0.5 -> plays 1.0 (not 0.5); the human moves the knob to 0.25 -> 0.25 plays
      for (auto& z : wert) for (float& v : z) v = 0.5f;
      Welt w;
      w.erz.setze_bk_wert(wert);
      w.erz.setze_bk(2, graphR());
      w.erz.fenster(fenster(2, {mit_ctl(1.0, 3.0, 1.0f)}), 0.0);
      w.bis(2 * SPB);
      const float gehalten = spitze(w.erz2, SPB + 3000, 2 * SPB);
      wert[ERZ_5][0] = 0.25f;
      w.bis(3 * SPB);
      const float mensch = spitze(w.erz2, 2 * SPB + 3000, 3 * SPB);
      std::printf("bk ctl hold: held %.4f, after the human moved the knob %.4f (ratio %.3f, want 0.25)\n", gehalten, mensch, mensch / gehalten);
      PRUEF(gehalten > 0.1f);
      PRUEF(mensch / gehalten > 0.21f && mensch / gehalten < 0.29f);
      w.erz.setze_bk(2, nullptr);
      w.bis(w.s + 3 * N);
      frei(w);
    }
    {  // hold ends with the graph: Stellwerk 0.25, pattern 1.0, then the stream gets another graph -> the new graph plays the Stellwerk 0.25
      for (auto& z : wert) for (float& v : z) v = 0.25f;
      Welt w;
      w.erz.setze_bk_wert(wert);
      w.erz.setze_bk(2, graphR());
      w.erz.fenster(fenster(2, {mit_ctl(1.0, 0.5, 1.0f), ev(3.0, 57, 1.0f, 0.5)}), 0.0);
      w.bis(2 * SPB);
      const float gehalten = spitze(w.erz2, SPB + 3000, SPB + SPB / 2);
      w.erz.setze_bk(2, graphR());   // another graph
      w.bis(4 * SPB);
      const float neu = spitze(w.erz2, 3 * SPB + 3000, 3 * SPB + SPB / 2);
      std::printf("bk ctl hold cleared by a graph change: held %.4f, new graph %.4f (ratio %.3f, want 0.25)\n", gehalten, neu, neu / gehalten);
      PRUEF(gehalten > 0.1f);
      PRUEF(neu / gehalten > 0.21f && neu / gehalten < 0.29f);
      w.erz.setze_bk(2, nullptr);
      w.bis(w.s + 3 * N);
      frei(w);
    }
  }
  {  // D2 (review findings 2 and 14): without a Werk the knob report runs before the events of the block, so a latched knob changes at its event's
     // sample and not at block start. An earlier note rings across the event's sample (and a second event's) in the same block: before its sample it
     // is bit-identical to the run whose events carry no control, after it the controls are audible.
    static float wert[cdj::MIX_KANAELE][cypherdj::stellwerk::BK_REGLER_N];
    const auto lauf = [&](bool mit) {
      for (auto& z : wert) for (float& v : z) v = 0.5f;
      Welt w;
      w.erz.setze_bk_wert(wert);
      std::string g = GR;
      g.replace(g.find("\"stimmen\":1"), 11, "\"stimmen\":4");
      g.replace(g.find("\"nr\":1,"), 7, "\"nr\":1,\"rastet\":1,");
      char fe[256] = {};
      CypherBk* h = cypher_bk_neu(g.c_str(), 48000.0, fe, sizeof fe);
      PRUEF(h != nullptr);
      w.erz.setze_bk(2, h);
      const auto ev_ctl = [&](double beat, int note, float k1) {
        cdj::ErzEv e = ev(beat, note, 1.0f, 2.0);
        if (mit) { e.n_ctl = 1; e.ctl[0] = {cdj::ERZ_CTL_REGLER, 1, k1}; }
        return e;
      };
      // the events sit at samples 8 N + 60 and 8 N + 160 (inside one block); the first note starts at beat 0 and rings through
      w.erz.fenster(fenster(2, {ev(0.0, 57, 1.0f, 8.0), ev_ctl((double)(8 * N + 60) / (double)SPB, 60, 0.2f), ev_ctl((double)(8 * N + 160) / (double)SPB, 64, 0.8f)}), 0.0);
      w.bis(12 * N);
      w.erz.setze_bk(2, nullptr);
      w.bis(w.s + 3 * N);
      CypherBk* f[8];
      for (int nf; (nf = w.erz.bk_frei(f, 8)) > 0;) for (int i = 0; i < nf; ++i) cypher_bk_frei(f[i]);
      return w.erz2;
    };
    const auto mit = lauf(true), ohne = lauf(false);
    float vor = 0.0f, danach = 0.0f, ton = 0.0f;
    for (int64_t i = 8 * N; i < 8 * N + 60; ++i) vor = std::max(vor, std::abs(mit[(size_t)i] - ohne[(size_t)i]));            // before the first event's sample
    for (int64_t i = 8 * N + 60; i < 8 * N + 160; ++i) ton = std::max(ton, std::abs(mit[(size_t)i] - ohne[(size_t)i]));      // between the two events
    for (int64_t i = 8 * N + 160; i < 9 * N; ++i) danach = std::max(danach, std::abs(mit[(size_t)i] - ohne[(size_t)i]));
    float klang = 0.0f;
    for (int64_t i = 8 * N - 100; i < 8 * N; ++i) klang = std::max(klang, std::abs(mit[(size_t)i]));
    std::printf("bk ctl sample exact without Werk: before the first event %g, between the events %g, after %g (earlier note peak %.3f)\n", vor, ton, danach, klang);
    PRUEF(klang > 0.05f);       // the earlier note sounds
    PRUEF(vor < 1e-6f);         // nothing of the events before their samples
    PRUEF(ton > 0.01f);         // positive control: the first control is audible after its sample
    PRUEF(danach > ton);        // ... and the second one differs again
  }
  {  // D1 without a Werk (same ctl_bk): an event that plays a note without the control releases the hold at its sample (latched: from the first sample)
    static float wert[cdj::MIX_KANAELE][cypherdj::stellwerk::BK_REGLER_N];
    const auto lauf = [&](bool explizit) {   // explizit: the second event carries the control 0.5 itself (the reference of the release)
      for (auto& z : wert) for (float& v : z) v = 0.5f;
      Welt w;
      w.erz.setze_bk_wert(wert);
      std::string g = GR;
      g.replace(g.find("\"nr\":1,"), 7, "\"nr\":1,\"rastet\":1,");
      char fe[256] = {};
      CypherBk* h = cypher_bk_neu(g.c_str(), 48000.0, fe, sizeof fe);
      PRUEF(h != nullptr);
      w.erz.setze_bk(2, h);
      cdj::ErzEv e1 = ev(1.0, 57, 1.0f, 0.25), e2 = ev(3.0, 57, 1.0f, 1.0);
      e1.n_ctl = 1;
      e1.ctl[0] = {cdj::ERZ_CTL_REGLER, 1, 1.0f};
      if (explizit) { e2.n_ctl = 1; e2.ctl[0] = {cdj::ERZ_CTL_REGLER, 1, 0.5f}; }
      w.erz.fenster(fenster(2, {e1, e2}), 0.0);
      w.bis(5 * SPB);
      w.erz.setze_bk(2, nullptr);
      w.bis(w.s + 3 * N);
      CypherBk* f[8];
      for (int nf; (nf = w.erz.bk_frei(f, 8)) > 0;) for (int i = 0; i < nf; ++i) cypher_bk_frei(f[i]);
      return w.erz2;
    };
    const auto a = lauf(false), r = lauf(true);
    float erst = 0.0f, abw = 0.0f;
    for (int64_t i = SPB + 3000; i < SPB + SPB / 4; ++i) erst = std::max(erst, std::abs(a[(size_t)i]));
    for (int64_t i = 3 * SPB; i < 3 * SPB + SPB / 2; ++i) abw = std::max(abw, std::abs(a[(size_t)i] - r[(size_t)i]));
    float zweit = 0.0f;
    for (int64_t i = 3 * SPB + 3000; i < 3 * SPB + SPB / 2; ++i) zweit = std::max(zweit, std::abs(a[(size_t)i]));
    std::printf("bk ctl release by an event without it: first %.4f, second %.4f, max deviation from the explicit 0.5 run %g\n", erst, zweit, abw);
    PRUEF(erst > 0.1f);
    PRUEF(zweit / erst > 0.45f && zweit / erst < 0.55f);   // the Stellwerk 0.5 plays again, the hold would give 1.0
    PRUEF(abw < 1e-6f);                                    // and from the very first sample of that note, as if it carried 0.5
  }
  PRUEF_ENDE();
}
