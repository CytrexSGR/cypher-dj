// Baukasten S3b Task 2 (Review F2 N3): der Erzeuger mit Graph-Werk gegen eine Attrappe statt des Rust-Graphen. Das Programm
// linkt hall_ffi NICHT und definiert cypher_bk_* selbst: je Handle ein Eintrittszähler (zwei gleichzeitige Aufrufe am selben
// Handle zählen als Überlappung), ein Notenprotokoll und je gehaltene Note 0,5 am Ausgang ab ihrem Versatz. block() lässt
// sich an einem Handle festhalten (halt/los, im_rechnen meldet den Eintritt), so wird ein Faden verspätet.
// 4) verspaetet_kein_notenverlust  5) wechsel_bei_besetztem_platz  6) midi_offs_ohne_midi (B1)  7) fenster_kein_doppel (D8b)
// 10) late_graph_without_time_is_not_computed_in_the_callback  11) the same for a graph that rings out (blocks of 64)
// 12) late_graph_with_time_is_computed_in_the_callback (one silent block only)
// Without begin_cycle() the callback has all the time it wants; `behind = 2` starts each cycle two blocks in the past.
#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <memory>
#include <thread>
#include <vector>

#include "cypherdj/cypher_bk_ffi.h"
#include "cypherdj/generator.h"
#include "cypherdj/graph_factory.h"
#include "check.h"

// ------------------------------------------------------------------------------------------------ Attrappe
struct CypherBk {
  std::atomic<int> drin{0};
  std::atomic<int> aufrufe{0};
  std::atomic<int> regler_aufrufe{0};  // S5r: Aufrufe von cypher_bk_regler (Task 3 prüft sie auf besetztem Platz)
  float regler_wert[64];   // knobs 1..64, every one 0.5 at the start (the stub of cypher_bk_regler takes nr 1..64 like the engine)
  CypherBk() { for (float& v : regler_wert) v = 0.5f; }
  std::atomic<bool> halt{false};   // nächster block() wartet auf los
  struct Ev { uint32_t versatz; uint8_t ton; bool an; };
  Ev offen_ev[256];                // vorgemerkt für den nächsten block()
  int n_ev = 0;
  bool klingt[128] = {};
  int an_zahl[128] = {}, aus_zahl[128] = {};
};

namespace {
std::atomic<int> g_ueberlappt{0};
std::atomic<bool> g_los{false}, g_im_rechnen{false};
std::atomic<uint64_t> g_computed{0};   // block() calls that have returned
const std::thread::id g_callback_thread = std::this_thread::get_id();   // the thread that runs main

struct Eintritt {
  CypherBk* h;
  explicit Eintritt(CypherBk* x) : h(x) {
    h->aufrufe.fetch_add(1);
    if (h->drin.fetch_add(1) != 0) g_ueberlappt.fetch_add(1);
  }
  ~Eintritt() { h->drin.fetch_sub(1); }
};

void merke(CypherBk* h, uint32_t v, uint8_t ton, bool an) {
  if (h->n_ev < 256) h->offen_ev[h->n_ev++] = CypherBk::Ev{v, ton, an};
  (an ? h->an_zahl : h->aus_zahl)[ton & 127]++;
}
}  // namespace

extern "C" {
CypherBk* cypher_bk_neu(const char*, double, char*, size_t) { return new CypherBk; }
void cypher_bk_frei(CypherBk* h) { delete h; }
int32_t cypher_bk_note_an(CypherBk* h, uint32_t v, uint8_t ton, float) { Eintritt e(h); merke(h, v, ton, true); return 0; }
int32_t cypher_bk_note_aus(CypherBk* h, uint32_t v, uint8_t ton) { Eintritt e(h); merke(h, v, ton, false); return 0; }
int32_t cypher_bk_alle_aus(CypherBk* h, uint32_t) { Eintritt e(h); return 0; }
int32_t cypher_bk_regler(CypherBk* h, uint32_t nr, float wert) {
  if (!h || nr < 1 || nr > 64) return -1;
  Eintritt e(h);
  h->regler_aufrufe.fetch_add(1);
  h->regler_wert[nr - 1] = wert;
  return 0;
}
int32_t cypher_bk_regler_bei(CypherBk*, uint32_t, uint32_t, float) { return -2; }   // no latched knob in the stub: the caller falls back to cypher_bk_regler
int32_t cypher_bk_block(CypherBk* h, float* l, float* r, size_t n) {
  if (!h) { std::fill(l, l + n, 0.0f); std::fill(r, r + n, 0.0f); return 0; }
  Eintritt e(h);
  // only a thread is held: a job no thread has started yet is computed by the callback (stolen), which nobody could release
  if (std::this_thread::get_id() != g_callback_thread && h->halt.exchange(false)) {
    g_im_rechnen.store(true);
    while (!g_los.load()) std::this_thread::sleep_for(std::chrono::microseconds(100));
  }
  for (size_t i = 0; i < n; ++i) {
    for (int k = 0; k < h->n_ev; ++k)
      if (h->offen_ev[k].versatz == i) h->klingt[h->offen_ev[k].ton & 127] = h->offen_ev[k].an;
    int z = 0;
    for (bool b : h->klingt) z += b;
    l[i] = r[i] = 0.5f * (float)z;
  }
  h->n_ev = 0;
  g_computed.fetch_add(1);
  return 0;
}
uint32_t cypher_bk_latenz(const CypherBk*) { return 0; }
uint32_t cypher_bk_rettungen(const CypherBk*) { return 0; }
uint32_t cypher_bk_verloren(const CypherBk*) { return 0; }
uint32_t cypher_bk_panik(const CypherBk*) { return 0; }
uint32_t cypher_bk_slept(const CypherBk*) { return 0; }   // the stand-in computes every block
int32_t cypher_bk_bend_bei(CypherBk*, uint32_t, float, uint32_t) { return 0; }   // pitch wheel: the stand-in has no pitch
int32_t cypher_bk_mod_bei(CypherBk*, uint32_t, float, uint32_t) { return 0; }    // mod wheel: likewise
void cypher_bk_takt(CypherBk* h, double, double) { if (h) Eintritt e(h); }   // wave 26 C1: counted like every call, so one on a handle a thread computes on shows as an overlap or as an entry in a `*_waehrend == 0` check
}

namespace {

constexpr int N = 256;
constexpr int64_t SPB = 22500;  // 128 BPM bei 48 kHz
constexpr int ERZ2 = 1, ERZ3 = 2;   // output indices of streams 2 and 3 (stream - 1)
constexpr int ERZ_5 = 1, ERZ_6 = 2;   // S5r: the streams 2 and 3 of the knob cases (output index = stream - 1; also the knob row)

void schlafe_ms(int ms) { std::this_thread::sleep_for(std::chrono::milliseconds(ms)); }
void warte_im_rechnen() {
  for (int i = 0; i < 20000 && !g_im_rechnen.load(); ++i) std::this_thread::sleep_for(std::chrono::microseconds(100));
}

int64_t steady_ns() {
  return std::chrono::duration_cast<std::chrono::nanoseconds>(std::chrono::steady_clock::now().time_since_epoch()).count();
}
// The audio cycle of `frames` began `behind` blocks ago: 2 = the callback has no time left for any graph, 0 = it has.
void start_cycle(cdj::Erzeuger& erz, int frames, int behind) {
  erz.begin_cycle(steady_ns() - static_cast<int64_t>(behind * frames * 1e9 / 48000.0), frames);
}

struct Welt {
  int behind = -1;   // -1: no begin_cycle(), the callback has all the time it wants
  cdj::Karte karte{128.0, 0};
  std::unique_ptr<cdj::GraphWerk> werk;
  // on the heap: with the sound parameters per event (drum rack) an Erzeuger no longer fits two or three times on the 8 MB stack
  std::unique_ptr<cdj::Erzeuger> erz_p = std::make_unique<cdj::Erzeuger>();
  cdj::Erzeuger& erz = *erz_p;
  std::vector<float> pl = std::vector<float>(cdj::MIX_KANAELE * N), pr = pl;
  float* l[cdj::MIX_KANAELE];
  float* r[cdj::MIX_KANAELE];
  std::vector<float> erz2, erz3;
  int64_t s = 0;
  explicit Welt(int faeden) {
    for (int k = 0; k < cdj::MIX_KANAELE; ++k) { l[k] = &pl[k * N]; r[k] = &pr[k * N]; }
    werk = cdj::graph_werk_neu({faeden});
    erz.setze_graph_werk(werk.get());
  }
  void ein(cdj::MidiAus* midi = nullptr) {
    std::fill(pl.begin(), pl.end(), 0.0f);
    std::fill(pr.begin(), pr.end(), 0.0f);
    if (midi) for (int p = 0; p < cdj::ERZ_MIDI_PORTS; ++p) midi[p].leer();
    if (behind >= 0) start_cycle(erz, N, behind);
    erz.block(karte, s, N, l, r, midi, s);
    erz2.insert(erz2.end(), l[ERZ2], l[ERZ2] + N);
    erz3.insert(erz3.end(), l[ERZ3], l[ERZ3] + N);
    s += N;
    settle();
  }
  const uint64_t computed_before = g_computed.load();
  // Until every job handed out is computed, or a thread is held by the test. A sleep is not enough: on a loaded machine a
  // thread may wake later, the next cycle then takes its job over and the cases see other blocks. Gives up after 2 s.
  void settle() {
    for (int i = 0; i < 20000; ++i) {
      const cdj::GraphZaehler z = werk->zaehler();
      const uint64_t held = g_im_rechnen.load() && !g_los.load() ? 1 : 0;
      if (g_computed.load() - computed_before + held >= z.auftraege + z.anlauf - z.cancelled) break;
      std::this_thread::sleep_for(std::chrono::microseconds(100));
    }
    schlafe_ms(1);   // the thread marks its job finished just after block() returns
  }
  void bis(int64_t ende) { while (s < ende) ein(); }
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

cdj::ErzEv ev(double beat, int note, double dauer) {
  cdj::ErzEv e{beat, note, 1, 1.0f};
  e.dauer = dauer;
  return e;
}

double beat_von(int64_t smp) { return (double)smp / (double)SPB; }

void neu_lauf() { g_los.store(false); g_im_rechnen.store(false); }

}  // namespace

// S5r: Reglerwerte je Mixer-Kanal, je Zeile und Regler verschieden, keiner gleich 0,5 (dem Vorgabewert der Attrappe)
void regler_werte(float (*w)[64]) {
  for (int k = 0; k < cdj::MIX_KANAELE; ++k)
    for (int nr = 1; nr <= 64; ++nr) w[k][nr - 1] = 0.05f + 0.0135f * (float)nr + 0.002f * (float)(k - 8) + 0.001f;
}
bool regler_gleich(const CypherBk* h, const float* soll) {
  for (int i = 0; i < 64; ++i) if (h->regler_wert[i] != soll[i]) return false;   // all 64 knobs, so knob 9, 32, 33 and 64 are covered
  return true;
}

int main() {
  for (int faeden : {0, 1}) {  // S5r 8) regler_werk: Werte kommen am Handle des Stroms an, Gegenprobe erz/6, Änderung, Tausch (D5)
    neu_lauf();
    const int ue0 = g_ueberlappt.load();
    static float wert[cdj::MIX_KANAELE][64];
    regler_werte(wert);
    Welt w(faeden);
    w.erz.setze_bk_wert(wert);
    CypherBk* a = cypher_bk_neu(nullptr, 48000.0, nullptr, 0);   // Strom 2 auf erz/5
    CypherBk* b = cypher_bk_neu(nullptr, 48000.0, nullptr, 0);   // Strom 3 auf erz/6
    w.erz.setze_bk(2, a);
    w.erz.setze_bk(3, b);
    w.bis(6 * N);
    const bool a1 = regler_gleich(a, wert[ERZ_5]), b1 = regler_gleich(b, wert[ERZ_6]);
    wert[ERZ_5][0] = 1.0f;   // nur erz/5/bk/1 ändert sich
    w.bis(w.s + 6 * N);
    const bool a2 = a->regler_wert[0] == 1.0f && a->regler_wert[1] == wert[ERZ_5][1], b2 = regler_gleich(b, wert[ERZ_6]);
    wert[ERZ_5][0] = 0.9f;   // Tausch: der neue Graph bekommt den aktuellen Wert, nicht seinen Vorgabewert 0,5
    CypherBk* c = cypher_bk_neu(nullptr, 48000.0, nullptr, 0);
    w.erz.setze_bk(2, c);
    w.bis(w.s + 30 * N);
    const bool c1 = regler_gleich(c, wert[ERZ_5]);
    std::printf("MESS regler_werk faeden=%d: a=%d b=%d nach_aenderung a=%d b=%d nach_tausch c=%d (c[0]=%.3f soll %.3f) aufrufe a=%d b=%d "
                "c=%d\n", faeden, a1, b1, a2, b2, c1, c->regler_wert[0], wert[ERZ_5][0], a->regler_aufrufe.load(),
                b->regler_aufrufe.load(), c->regler_aufrufe.load());
    PRUEF(a1);
    PRUEF(b1);   // Gegenprobe: erz/6 hat seine eigene Zeile, nicht die von erz/5
    PRUEF(a2);
    PRUEF(b2);   // erz/6 blieb unberührt
    PRUEF(c1);
    PRUEF(g_ueberlappt.load() - ue0 == 0);
    w.erz.setze_bk(2, nullptr);
    w.erz.setze_bk(3, nullptr);
    w.bis(w.s + 6 * N);
    CypherBk* f[8];
    int nf = 0;
    for (int k; (k = w.erz.bk_frei(f + nf, 8 - nf)) > 0;) nf += k;
    w.werk->stoppe();
    for (int i = 0; i < nf; ++i) cypher_bk_frei(f[i]);
    PRUEF(nf == 3);
  }
  {  // S5r 9) regler_nie_besetzt: solange der Platz nicht FREI ist (VERSPAETET), ruft der Erzeuger cypher_bk_regler nicht
    neu_lauf();
    const int ue0 = g_ueberlappt.load();
    static float wert[cdj::MIX_KANAELE][64];
    regler_werte(wert);
    Welt w(1);
    w.erz.setze_bk_wert(wert);
    CypherBk* h = cypher_bk_neu(nullptr, 48000.0, nullptr, 0);
    w.erz.setze_bk(2, h);
    w.erz.fenster(fenster(2, {ev(0.0, 48, 16.0)}), 0.0);
    w.bis(6 * N);
    const int vor = h->regler_aufrufe.load();
    PRUEF(vor > 0);               // Positivprobe: auf freiem Platz wird gemeldet
    h->halt.store(true);          // der Auftrag aus diesem Zyklus bleibt im Faden hängen
    w.ein();
    warte_im_rechnen();
    PRUEF(g_im_rechnen.load());
    const int beim_halt = h->regler_aufrufe.load();
    for (int i = 0; i < 3; ++i) w.ein();   // verspätet: Platz beim Faden
    const int waehrend = h->regler_aufrufe.load() - beim_halt;
    g_los.store(true);
    w.settle();
    w.bis(w.s + 4 * N);
    const int danach = h->regler_aufrufe.load() - beim_halt;
    std::printf("MESS regler_besetzt: vor=%d waehrend_verspaetet=%d nach_los=%d verspaetet=%u ueberlappt=%d\n", vor, waehrend, danach,
                w.erz.bk_stand().verspaetet, g_ueberlappt.load() - ue0);
    PRUEF(w.erz.bk_stand().verspaetet >= 1);
    PRUEF(waehrend == 0);
    PRUEF(danach > 0);            // und danach wieder
    PRUEF(g_ueberlappt.load() - ue0 == 0);
    w.erz.setze_bk(2, nullptr);
    w.bis(w.s + 3 * N);
    CypherBk* f[4];
    const int nf = w.erz.bk_frei(f, 4);
    w.werk->stoppe();
    for (int i = 0; i < nf; ++i) cypher_bk_frei(f[i]);
    PRUEF(nf == 1);
  }
  {  // 4) verspaetet_kein_notenverlust
    neu_lauf();
    const int ue0 = g_ueberlappt.load();
    Welt w(1);
    CypherBk* h = cypher_bk_neu(nullptr, 48000.0, nullptr, 0);
    w.erz.setze_bk(2, h);
    constexpr int B = 8;   // Note A im Block B, bei Sample B·N + 10; Grundton C hält von Beginn an
    const int64_t smp_a = B * N + 10;
    const int64_t aus_a = std::llround(w.karte.sample_at(beat_von(smp_a) + 2.0));
    w.erz.fenster(fenster(2, {ev(0.0, 48, 16.0), ev(beat_von(smp_a), 57, 2.0)}), 0.0);
    w.bis((B - 2) * N);           // bis vor Zyklus B-2
    w.behind = 2;                 // from here on the callback has no time for a graph
    h->halt.store(true);         // der Auftrag aus Zyklus B-2 (für Block B-1) bleibt im Faden hängen
    w.ein();                      // Zyklus B-2: Auftrag für B-1 (Noten bis B·N, A liegt dahinter)
    warte_im_rechnen();
    PRUEF(g_im_rechnen.load());
    for (int i = 0; i < 3; ++i) w.ein();   // Zyklen B-1, B, B+1: verspätet
    g_los.store(true);
    w.settle();
    w.bis(w.s + 4 * N);           // cycle B+2 drops the late block, silent; from B+3 on the thread's blocks, A at the window start
    w.bis(aus_a + 2 * N);
    float gehalten = 0.0f;
    for (int64_t i = (B - 1) * N + cdj::ERZ_DECLICK - 1; i < (B + 3) * N; ++i) gehalten = std::max(gehalten, std::abs(w.erz2[i]));
    const int64_t a_ab = (B + 3) * N;
    const int64_t a_voll = a_ab + cdj::ERZ_DECLICK - 1;   // the first block after the silence fades in
    const bool beide = w.erz2[a_voll] == 1.0f && w.erz2[aus_a - 1] == 1.0f;   // C + A
    const bool nach_off = w.erz2[aus_a] == 0.5f;                              // nur noch C
    const auto st = w.erz.bk_stand();
    const int an_a = h->an_zahl[57], aus_a_n = h->aus_zahl[57];
    const int ue = g_ueberlappt.load() - ue0;
    std::printf("MESS verspaetet: gehalten_spitze=%.2f vor=%.2f a_ab=%.2f a_vor_off=%.2f nach_off=%.2f note_an(A)=%d note_aus(A)=%d "
                "verspaetet=%u ueberlappt=%d\n", gehalten, w.erz2[(B - 2) * N + 5], w.erz2[a_ab], w.erz2[aus_a - 1], w.erz2[aus_a],
                an_a, aus_a_n, st.verspaetet, ue);
    PRUEF(w.erz2[(B - 2) * N + 5] == 0.5f);   // Positivprobe: C klingt vor dem Halt
    PRUEF(gehalten == 0.0f);                  // verspätete Blöcke: Stille (nach der Ausblende)
    PRUEF(w.erz2[(B - 1) * N] > 0.4f && w.erz2[(B - 1) * N] < 0.5f);   // which starts at the last sample played
    PRUEF(w.erz2[a_ab] > 0.0f && w.erz2[a_ab] < 0.1f);                 // and the return starts at zero
    PRUEF(st.verspaetet >= 1);
    PRUEF(an_a == 1);
    PRUEF(beide);
    PRUEF(aus_a_n == 1);
    PRUEF(nach_off);
    PRUEF(ue == 0);
    w.erz.setze_bk(2, nullptr);
    w.bis(w.s + 3 * N);
    CypherBk* f[4];
    const int nf = w.erz.bk_frei(f, 4);
    PRUEF(nf == 1);
    w.werk->stoppe();
    for (int i = 0; i < nf; ++i) cypher_bk_frei(f[i]);
  }
  {  // 5) wechsel_bei_besetztem_platz
    neu_lauf();
    const int ue0 = g_ueberlappt.load();
    Welt w(1);
    CypherBk* h1 = cypher_bk_neu(nullptr, 48000.0, nullptr, 0);
    CypherBk* h2 = cypher_bk_neu(nullptr, 48000.0, nullptr, 0);
    w.erz.setze_bk(2, h1);
    const int64_t smp_n = 16 * N + 7;   // Note des neuen Graphen, lange nach dem Wechsel
    w.erz.fenster(fenster(2, {ev(0.0, 48, 32.0), ev(beat_von(smp_n), 60, 1.0)}), 0.0);
    w.bis(4 * N);
    w.behind = 2;
    h1->halt.store(true);
    w.ein();                  // Auftrag hängt im Faden
    warte_im_rechnen();
    PRUEF(g_im_rechnen.load());
    const int aufrufe_halt = h1->aufrufe.load();
    w.erz.setze_bk(2, h2);   // the same stream gets a new graph (container core K1: streams carry no channel, the swap stays on the stream)
    CypherBk* f[4];
    int frei_waehrend = 0;
    for (int i = 0; i < 3; ++i) { w.ein(); frei_waehrend += w.erz.bk_frei(f, 4); }
    const int aufrufe_waehrend = h1->aufrufe.load() - aufrufe_halt;
    const size_t T = w.erz2.size();   // Wechselblock: der erste nach los
    g_los.store(true);
    w.settle();
    w.ein();
    const int frei_nach = w.erz.bk_frei(f, 4);
    CypherBk* zurueck = frei_nach == 1 ? f[0] : nullptr;
    w.bis(smp_n + 2 * N);
    float alt_danach = 0.0f;   // the late old graph has been silent for three blocks: it goes without a ramp
    for (size_t i = T; i < (size_t)smp_n; ++i) alt_danach = std::max(alt_danach, std::abs(w.erz2[i]));
    const bool neu_klingt = w.erz2[smp_n] == 0.5f && w.erz2[smp_n - 1] == 0.0f;
    const int ue = g_ueberlappt.load() - ue0;
    std::printf("MESS wechsel_besetzt: aufrufe_am_alten_waehrend=%d frei_waehrend=%d frei_nach=%d (alter=%s) "
                "alt_danach=%.2f neu_auf_erz3=%s ueberlappt=%d\n", aufrufe_waehrend, frei_waehrend, frei_nach,
                zurueck == h1 ? "ja" : "nein", alt_danach, neu_klingt ? "ja" : "nein", ue);
    PRUEF(aufrufe_waehrend == 0);
    PRUEF(frei_waehrend == 0);
    PRUEF(frei_nach == 1 && zurueck == h1);
    PRUEF(alt_danach == 0.0f);
    PRUEF(neu_klingt);          // the new graph sounds on the same stream, at the sample
    PRUEF(ue == 0);
    w.erz.setze_bk(2, nullptr);
    w.bis(w.s + 3 * N);
    const int nf = w.erz.bk_frei(f, 4);
    w.werk->stoppe();
    for (int i = 0; i < nf; ++i) cypher_bk_frei(f[i]);
    if (zurueck) cypher_bk_frei(zurueck);
    PRUEF(nf == 1);
  }
  {  // 6) midi_offs_ohne_midi (B1): offene MIDI-Note, Wechsel auf Graph, block ohne midi: das Off bleibt bis zum ersten midi
    neu_lauf();
    const int ue0 = g_ueberlappt.load();
    Welt w(1);
    static cdj::MidiAus midi[cdj::ERZ_MIDI_PORTS];
    w.erz.setze_strom(2, nullptr);
    w.erz.setze_midi(2, 1, 3);
    w.erz.fenster(fenster(2, {ev(0.0, 60, 8.0)}), 0.0);
    w.ein(midi);
    const bool an = midi[0].n == 1 && midi[0].ev[0].b[0] == 0x92;
    CypherBk* h = cypher_bk_neu(nullptr, 48000.0, nullptr, 0);
    w.erz.setze_bk(2, h);
    w.erz.setze_midi(2, 0, 1);   // Kern: Graph statt MIDI, offene Noten sofort aus auf ihrem alten Port/Kanal
    for (int i = 0; i < 3; ++i) w.ein(nullptr);
    w.ein(midi);
    bool off = false;
    for (int i = 0; i < midi[0].n; ++i) off = off || (midi[0].ev[i].b[0] == 0x82 && midi[0].ev[i].b[1] == 60);
    const int ue = g_ueberlappt.load() - ue0;
    std::printf("MESS midi_offs_ohne_midi: an=%s off_im_ersten_midi_block=%s ueberlappt=%d\n", an ? "ja" : "nein", off ? "ja" : "nein", ue);
    PRUEF(an);
    PRUEF(off);
    PRUEF(ue == 0);
    w.erz.setze_bk(2, nullptr);
    w.bis(w.s + 3 * N);
    CypherBk* f[4];
    const int nf = w.erz.bk_frei(f, 4);
    w.werk->stoppe();
    for (int i = 0; i < nf; ++i) cypher_bk_frei(f[i]);
    PRUEF(nf == 1);
  }
  {  // 7) fenster_kein_doppel (D8b): A liegt im schon vergebenen Fenster [n0+n, n0+2n); ein neues fenster() mit A spielt sie nicht doppelt
    neu_lauf();
    Welt w(0);
    CypherBk* h = cypher_bk_neu(nullptr, 48000.0, nullptr, 0);
    w.erz.setze_bk(2, h);
    const int64_t smp_a = 3 * N + 10;
    w.erz.fenster(fenster(2, {ev(beat_von(smp_a), 57, 0.5)}), 0.0);
    w.bis(3 * N);   // Zyklus 2 (n0 = 2N) hat A für [3N, 4N) vergeben
    const cdj::ErzZaehler z = w.erz.fenster(fenster(2, {ev(beat_von(smp_a), 57, 0.5)}), w.karte.beat_at((double)w.s));
    w.bis(6 * N);
    std::printf("MESS fenster_kein_doppel: note_an(A)=%d zu_spaet=%d eingefuegt=%d\n", h->an_zahl[57], z.zu_spaet, z.eingefuegt);
    PRUEF(h->an_zahl[57] == 1);
    w.erz.setze_bk(2, nullptr);
    w.bis(w.s + 3 * N);
    CypherBk* f[4];
    const int nf = w.erz.bk_frei(f, 4);
    for (int i = 0; i < nf; ++i) cypher_bk_frei(f[i]);
    PRUEF(nf == 1);
  }
  for (const bool time : {false, true}) {
    // 10) a graph whose thread was late, when the callback has no time for it (a graph dearer than what is left of the block
    // would drop the whole mix, not only its own stream): one silent block, then the thread again.
    // 12) the same graph when it fits: the callback computes it, the late block is the only silent one
    neu_lauf();
    Welt w(1);
    CypherBk* h = cypher_bk_neu(nullptr, 48000.0, nullptr, 0);
    w.erz.setze_bk(2, h);
    w.erz.fenster(fenster(2, {ev(0.0, 48, 32.0)}), 0.0);
    w.bis(4 * N);
    PRUEF(w.erz2[3 * N] == 0.5f);   // positive control: it sounds
    w.behind = time ? 0 : 2;
    w.bis(w.s + 2 * N);
    // `anlauf` counts the blocks the callback computes because no thread's block is there (a stolen job, not started by any
    // thread yet, is not one of them: it depends on how fast a thread wakes on a loaded machine)
    const uint64_t before = w.werk->zaehler().anlauf;
    const uint32_t silent_before = w.erz.bk_silent(2);
    for (int round = 0; round < 3; ++round) {   // late again and again, as a graph that is too dear would be
      neu_lauf();
      h->halt.store(true);
      w.ein();
      warte_im_rechnen();
      PRUEF(g_im_rechnen.load());
      w.ein();                      // late
      g_los.store(true);
      w.settle();
      const int64_t back = w.s;
      w.ein();                      // the late block arrived
      w.ein();                      // the thread's next block
      const int64_t in = cdj::ERZ_DECLICK - 1;   // the block that returns fades in over these samples
      PRUEF(w.erz2[back + in] == (time ? 0.5f : 0.0f));
      PRUEF(w.erz2[back + N + in] == 0.5f);
    }
    const uint64_t computed = w.werk->zaehler().anlauf - before;
    const uint32_t silent = w.erz.bk_silent(2) - silent_before;
    std::printf("MESS late_graph time=%d: computed_in_callback=%d late=%u silent_blocks=%u\n", (int)time, (int)computed,
                w.erz.bk_stand().verspaetet, silent);
    PRUEF(computed == (time ? 3u : 0u));
    PRUEF(silent == (time ? 3u : 6u));   // per round the late block, and without time the one after it
    PRUEF(w.erz.bk_stand().verspaetet >= 3);
    w.erz.setze_bk(2, nullptr);
    w.bis(w.s + 3 * N);
    CypherBk* f[4];
    const int nf = w.erz.bk_frei(f, 4);
    w.werk->stoppe();
    for (int i = 0; i < nf; ++i) cypher_bk_frei(f[i]);
    PRUEF(nf == 1);
  }
  {  // 11) the graph that rings out after a swap (blocks of 64: the ramp of 240 samples spans several): late, then silent and
     // released, never computed in the callback
    neu_lauf();
    Welt w(2);   // one thread hangs on the old graph, the other computes the new one (else the callback would take that job)
    constexpr int SHORT = 64;
    auto block = [&w] {
      std::fill(w.pl.begin(), w.pl.end(), 0.0f);
      std::fill(w.pr.begin(), w.pr.end(), 0.0f);
      if (w.behind >= 0) start_cycle(w.erz, SHORT, w.behind);
      w.erz.block(w.karte, w.s, SHORT, w.l, w.r, nullptr, w.s);
      w.s += SHORT;
      w.settle();
    };
    CypherBk* h1 = cypher_bk_neu(nullptr, 48000.0, nullptr, 0);
    CypherBk* h2 = cypher_bk_neu(nullptr, 48000.0, nullptr, 0);
    w.erz.setze_bk(2, h1);
    w.erz.fenster(fenster(2, {ev(0.0, 48, 32.0)}), 0.0);
    for (int i = 0; i < 6; ++i) block();
    w.erz.setze_bk(2, h2);
    w.behind = 2;                   // no time: what no thread has finished stays uncomputed
    h1->halt.store(true);           // the job for the second block of the ramp hangs
    block();                        // the swap: h1 moves to the ring-out place with a job
    warte_im_rechnen();
    PRUEF(g_im_rechnen.load());
    const uint64_t before = w.werk->zaehler().anlauf;
    block();                        // late
    g_los.store(true);
    w.settle();
    block();                        // arrived: released without being computed here
    block();
    CypherBk* f[4];
    const int nf = w.erz.bk_frei(f, 4);
    const int computed = (int)(w.werk->zaehler().anlauf - before);
    std::printf("MESS late_ring_out: computed_in_callback=%d released=%d ring_outs=%d\n", computed, nf, w.erz.ausklaenge());
    PRUEF(computed == 0);
    PRUEF(nf == 1 && f[0] == h1);
    for (int i = 0; i < nf; ++i) cypher_bk_frei(f[i]);
    w.erz.setze_bk(2, nullptr);
    for (int i = 0; i < 8; ++i) block();
    const int rest = w.erz.bk_frei(f, 4);
    w.werk->stoppe();
    for (int i = 0; i < rest; ++i) cypher_bk_frei(f[i]);
    PRUEF(rest == 1);
  }
  PRUEF_ENDE();
}
