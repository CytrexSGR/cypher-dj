// Plan 2026-09-27 Task 4: Erzeuger im Kern. Ein Impuls-Kit auf Strom 1 mit Ereignissen auf Beat 8,5 und 9,5.
// Container core X1: a stream has no strip and no fader, so the onsets are read from the stream buffer (Quellpuffer strom_l[0], before any
// track, isolator or limiter): distance exactly SPB, offset to the target llround(b · SPB) in [0, 200). Beat 8,5 lies 18 samples, beat 9,5
// 246 samples behind a block start: the failure case test_kern_erzeuger_mutation (onset at the block start) changes the distance by 228 and
// fails. Plus the receipt as an event and /pegel strom/1; negative control: a window without events puts nothing into the stream buffer.
#include <cmath>
#include <cstdlib>
#include <memory>
#include <new>

#include "cypherdj/cypher_bk_ffi.h"
#include "cypherdj/generator.h"
#include "cypherdj/kit_param_ev.h"
#include "cypherdj/net.h"
#include "peer.h"
#include "cypherdj/quellpuffer.h"
#include "core35.h"

bool g_waechter = false;  // core35.h: zählt Allokationen in zyklus(), wenn Lauf::bewachen gesetzt ist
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

static cdj::Kit impuls() {
  cdj::Kit k;
  k.klang[36].frames = 1;
  k.klang[36].daten = {0.5f, 0.5f};
  k.n = 1;
  return k;
}

static void lauf(const std::string& ab, bool mit_ereignissen, std::vector<int64_t>* einsaetze, int* quittungen,
                 float* pegel_erz) {
  cdj::Kit kit = impuls();
  Lauf x(ab, nullptr);
  auto s = x.neu(cdj::Befehl::ERZ_STROM, "erzeuger");
  s.nr = 1;
  std::snprintf(s.pfad, sizeof s.pfad, "erz/1");
  s.zeiger = &kit;
  x.sende(s);
  auto* f = new cdj::ErzFenster{};
  f->strom = 1;
  f->sendung = 7;
  f->ab_beat = 8.0;
  f->bis_beat = 12.0;
  if (mit_ereignissen) {
    f->ev[f->n++] = cdj::ErzEv{8.5, 36, 1, 1.0f};
    f->ev[f->n++] = cdj::ErzEv{9.5, 36, 1, 1.0f};
  }
  auto c = x.neu(cdj::Befehl::ERZ_FENSTER, "erzeuger");
  c.zeiger = f;
  x.sende(c);
  std::vector<float> strom;   // the stream buffer of stream 1 by absolute sample
  for (int64_t z = 0; z < 12 * SPB; z += N) {
    const int64_t n0 = x.kern->sample();
    x.zyklen(n0 + N);
    const cdj::Quellpuffer& qp = x.kern->quellpuffer();
    if (static_cast<int64_t>(strom.size()) < n0 + N) strom.resize(static_cast<size_t>(n0 + N), 0.0f);
    for (int i = 0; i < N; ++i) strom[static_cast<size_t>(n0 + i)] = qp.strom_l[0][i];
  }
  einsaetze->clear();
  for (int64_t n = 4 * SPB; n < static_cast<int64_t>(strom.size()); ++n) {   // the first |x| > 0.05 of an onset, then 1000 samples of rest
    if (std::fabs(strom[static_cast<size_t>(n)]) <= 0.05f) continue;
    einsaetze->push_back(n);
    n += 1000;
  }
  const auto q = x.alle(cdj::Ereignis::ERZ_QUITTUNG);
  *quittungen = (int)q.size();
  if (q.size() == 1 && mit_ereignissen) {
    PRUEF(q[0].zeiger == f && q[0].deck == 1 && q[0].fassung == 7);
    PRUEF(q[0].erz_zahl[2] == 2 && q[0].erz_zahl[3] == 0 && q[0].erz_zahl[4] == 0 && q[0].erz_zahl[5] == 0);  // eingefuegt, zu_spaet, ungehoert, voll
  }
  delete f;
  *pegel_erz = -999.0f;
  for (const auto& e : x.alle(cdj::Ereignis::PEGEL, "strom/1")) *pegel_erz = std::max(*pegel_erz, e.pegel[0]);
  PRUEF(x.alle(cdj::Ereignis::ERZ_ALT).empty());  // kein Tausch, also nichts freizugeben
}

// Glanz 2.4.1 (F11), since rack W1-A the soft swap, at the Kern path (core.cpp ERZ_STROM): ERZ_STROM swaps the kit while a 2 s sound plays. No allocation
// in the cycle; the voice plays on from the old kit, so the kit comes back as ERZ_ALT (exactly one, the old kit) only after the voice ended, not at the swap.
static void tausch(const std::string& ab) {
  auto a = std::make_unique<cdj::Kit>(), b = std::make_unique<cdj::Kit>();
  for (cdj::Kit* k : {a.get(), b.get()}) {
    k->klang[36].frames = 96000;
    k->klang[36].daten.assign(2 * 96000, 0.5f);
    k->n = 1;
  }
  Lauf x(ab, nullptr);
  x.bewachen = true;
  auto s = x.neu(cdj::Befehl::ERZ_STROM, "erzeuger");
  s.nr = 1;
  std::snprintf(s.pfad, sizeof s.pfad, "erz/1");
  s.zeiger = a.get();
  x.sende(s);
  auto* f = new cdj::ErzFenster{};
  f->strom = 1; f->sendung = 1; f->ab_beat = 8.0; f->bis_beat = 12.0;
  f->ev[f->n++] = cdj::ErzEv{8.0, 36, 1, 1.0f};
  auto c = x.neu(cdj::Befehl::ERZ_FENSTER, "erzeuger");
  c.zeiger = f;
  x.sende(c);
  x.zyklen(9 * SPB);
  auto t = x.neu(cdj::Befehl::ERZ_STROM, "erzeuger");
  t.nr = 1;
  std::snprintf(t.pfad, sizeof t.pfad, "erz/1");
  t.zeiger = b.get();
  x.sende(t);
  x.zyklen(10 * SPB);
  PRUEF(x.alle(cdj::Ereignis::ERZ_ALT).empty());   // the tail (until beat ~12.3) still reads the old kit: it is not handed back yet
  x.zyklen(14 * SPB);
  const auto alt = x.alle(cdj::Ereignis::ERZ_ALT);
  std::printf("F11 Kern-Weg: Allokationen im Zyklus %ld, ERZ_ALT %zu\n", g_allokationen, alt.size());
  PRUEF(g_allokationen == 0);
  PRUEF(alt.size() == 1 && alt[0].zeiger == a.get());
  delete f;
}

// Baukasten S3a Task 3 am Kern-Weg: ERZ_STROM mit form = -1 und einem Graphen; eine gehaltene Note klingt auf erz/1.
// Ein zweiter ERZ_STROM (Kit) löst den Graphen ab: im Zyklus keine Allokation, nach dem Ausklang genau ein
// Ereignis::ERZ_BK_ALT mit dem Graphen (Negativ-Kontrolle: vor dem Tausch keines).
static void bk_tausch(const std::string& ab) {
  const char* G = R"({"format":"baukasten/2","name":"t","stimmen":2,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"v","art":"mul"},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"s.aus","nach":"v.a"},{"von":"n.gate","nach":"v.b"},{"von":"v.aus","nach":"o.x"}]})";
  char fehler[256] = {};
  CypherBk* g = cypher_bk_neu(G, 48000.0, fehler, sizeof fehler);
  PRUEF(g != nullptr);
  cdj::Kit kit = impuls();
  Lauf x(ab, nullptr);
  x.bewachen = true;
  g_allokationen = 0;
  auto s = x.neu(cdj::Befehl::ERZ_STROM, "erzeuger");
  s.nr = 1;
  std::snprintf(s.pfad, sizeof s.pfad, "erz/1");
  s.form = -1;
  s.politik = 1;
  s.zeiger = g;
  x.sende(s);
  x.teil("erz/1/fader", 0.0f, 0.0, 0.0);  // wie lauf(): ohne Fader steht der Kanal auf -200 dB
  auto* f = new cdj::ErzFenster{};
  f->strom = 1; f->sendung = 1; f->ab_beat = 8.0; f->bis_beat = 12.0;
  cdj::ErzEv e{8.0, 57, 1, 1.0f};
  e.dauer = 4.0;
  f->ev[f->n++] = e;
  auto c = x.neu(cdj::Befehl::ERZ_FENSTER, "erzeuger");
  c.zeiger = f;
  x.sende(c);
  x.zyklen(9 * SPB);
  float pegel = -999.0f;
  for (const auto& p : x.alle(cdj::Ereignis::PEGEL, "strom/1")) pegel = std::max(pegel, p.pegel[0]);
  const size_t vorher = x.alle(cdj::Ereignis::ERZ_BK_ALT).size();
  auto t = x.neu(cdj::Befehl::ERZ_STROM, "erzeuger");
  t.nr = 1;
  std::snprintf(t.pfad, sizeof t.pfad, "erz/1");
  t.zeiger = &kit;
  x.sende(t);
  x.zyklen(10 * SPB);
  const auto alt = x.alle(cdj::Ereignis::ERZ_BK_ALT);
  std::printf("S3a Kern-Weg: Pegel erz/1 %.2f dB, ERZ_BK_ALT vor dem Tausch %zu, danach %zu, Allokationen im Zyklus %ld\n",
              pegel, vorher, alt.size(), g_allokationen);
  PRUEF(pegel > -40.0f);
  PRUEF(vorher == 0);
  PRUEF(alt.size() == 1 && alt[0].zeiger == g);
  PRUEF(g_allokationen == 0);
  delete f;
  cypher_bk_frei(g);
}

// Rack W2-C: the command ERZ_PAD (what /erz/pad queues) reaches the core: one voice at the start of the next block with the velocity, nothing for a
// stream without a kit, and the stream buffer stays silent until the hit.
static void pad_treffer(const std::string& ab) {
  cdj::Kit kit = impuls();
  Lauf x(ab, nullptr);
  auto s = x.neu(cdj::Befehl::ERZ_STROM, "erzeuger");
  s.nr = 1;
  std::snprintf(s.pfad, sizeof s.pfad, "erz/1");
  s.zeiger = &kit;
  x.sende(s);
  x.zyklen(x.kern->sample() + 4 * N);
  const int64_t vor = x.kern->sample();
  auto c = x.neu(cdj::Befehl::ERZ_PAD, "erzeuger");
  c.nr = 1;
  c.politik = 36;
  c.wert = 0.5f;   // velocity: the 0.5 impulse sounds with 0.25
  x.sende(c);
  auto c2 = x.neu(cdj::Befehl::ERZ_PAD, "erzeuger");
  c2.nr = 3;   // a stream without a kit: no effect
  c2.politik = 36;
  c2.wert = 1.0f;
  x.sende(c2);
  float spitze = 0.0f;
  int64_t erste = -1;
  for (int z = 0; z < 8; ++z) {
    const int64_t n0 = x.kern->sample();
    x.zyklen(n0 + N);
    const cdj::Quellpuffer& qp = x.kern->quellpuffer();
    for (int i = 0; i < N; ++i) {
      const float v = std::fabs(qp.strom_l[0][i]);
      if (v > 0.0f && erste < 0) erste = n0 + i;
      spitze = std::max(spitze, v);
    }
  }
  std::printf("erzeuger pad: first sample %lld (command after %lld), peak %.3f\n", (long long)erste, (long long)vor, spitze);
  PRUEF(erste >= vor && erste < vor + 2 * N);   // within the next cycle or two
  PRUEF(std::fabs(spitze - 0.25f) < 1e-3f);
}

// Rack W2-C, end to end in one run: the UDP packet /erz/pad goes through the net parser into the command ring, the core takes the command from there and the
// hit sounds in the stream buffer with the velocity of the packet (net test and core test cover the halves; this one is the whole path).
static void pad_ueber_netz(const std::string& ab) {
  cdj::Kit kit = impuls();
  Lauf x(ab, nullptr);
  auto s = x.neu(cdj::Befehl::ERZ_STROM, "erzeuger");
  s.nr = 1;
  std::snprintf(s.pfad, sizeof s.pfad, "erz/1");
  s.zeiger = &kit;
  x.sende(s);
  x.zyklen(x.kern->sample() + 4 * N);
  auto* bef = new cdj::Befehlsring();
  auto* ere = new cdj::Ereignisring();
  float spitze = 0.0f;
  int64_t erste = -1, vor = -1;
  {
    cdj::Netz netz(0, false, bef, ere);
    Gegenstelle g;
    cdj::osc::Schreiber h(cypherdj::osc::k_hallo);
    h.s("x").i(g.port).i(1);
    netz.paket(h.daten(), h.groesse());
    PRUEF(g.warte("/k/willkommen", 200));
    cdj::osc::Schreiber p(cypherdj::osc::erz_pad);
    p.i(1).i(36).f(0.5f);
    netz.paket(p.daten(), p.groesse());
    cdj::Befehl b{};
    PRUEF(bef->hole(b) && b.art == cdj::Befehl::ERZ_PAD);
    b.id = 99;
    std::snprintf(b.quelle, sizeof b.quelle, "netz");
    vor = x.kern->sample();
    x.sende(b);
  }
  delete bef;
  delete ere;
  for (int z = 0; z < 8; ++z) {
    const int64_t n0 = x.kern->sample();
    x.zyklen(n0 + N);
    const cdj::Quellpuffer& qp = x.kern->quellpuffer();
    for (int i = 0; i < N; ++i) {
      const float v = std::fabs(qp.strom_l[0][i]);
      if (v > 0.0f && erste < 0) erste = n0 + i;
      spitze = std::max(spitze, v);
    }
  }
  std::printf("erzeuger pad over the net: first sample %lld (command after %lld), peak %.3f\n", (long long)erste, (long long)vor, spitze);
  PRUEF(erste >= vor && erste < vor + 2 * N);
  PRUEF(std::fabs(spitze - 0.25f) < 1e-3f);
}

// Rack W2-C acceptance at the core, without an audio device: a two bar pattern through the whole kern cycle (window command, Erzeuger, stream buffer) with `pan`
// and `cutoff` per hit. The left/right balance moves with pan, the 4 kHz band drops with the cutoff. (The click-to-sound over a JACK device is not measured here.)
static double goertzel_pegel(const std::vector<float>& v, int64_t von, int64_t n, double hz) {
  const double w = 2.0 * M_PI * hz / 48000.0, c = 2.0 * std::cos(w);
  double s1 = 0.0, s2 = 0.0;
  for (int64_t i = 0; i < n; ++i) {
    const double s0 = static_cast<double>(v[static_cast<size_t>(von + i)]) + c * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  return s1 * s1 + s2 * s2 - c * s1 * s2;
}

static void muster_zwei_takte(const std::string& ab) {
  cdj::Kit kit;
  kit.klang[36].frames = 20000;
  kit.klang[36].daten.resize(2 * 20000);
  uint32_t z = 12345u;
  for (int64_t i = 0; i < 20000; ++i) {
    z = z * 1664525u + 1013904223u;
    kit.klang[36].daten[static_cast<size_t>(2 * i)] = kit.klang[36].daten[static_cast<size_t>(2 * i + 1)] = (static_cast<float>(z >> 8) / 8388608.0f - 1.0f) * 0.3f;
  }
  kit.n = 1;
  Lauf x(ab, nullptr);
  auto s = x.neu(cdj::Befehl::ERZ_STROM, "erzeuger");
  s.nr = 1;
  std::snprintf(s.pfad, sizeof s.pfad, "erz/1");
  s.zeiger = &kit;
  x.sende(s);
  auto* f = new cdj::ErzFenster{};
  f->strom = 1;
  f->sendung = 3;
  f->ab_beat = 8.0;
  f->bis_beat = 16.0;
  const struct { float pan, cutoff; } hits[8] = {{-1, -1}, {0.0f, -1}, {1.0f, -1}, {-1, 500.0f}, {-1, -1}, {0.5f, -1}, {0.0f, 500.0f}, {-1, -1}};
  for (int i = 0; i < 8; ++i) {   // one hit per beat, 2 bars
    cdj::ErzEv e{8.0 + i, 36, 1, 1.0f};
    if (hits[i].pan >= 0.0f) cdj::kit_param_setze(e.kp, cdj::KP_PAN, hits[i].pan);
    if (hits[i].cutoff >= 0.0f) cdj::kit_param_setze(e.kp, cdj::KP_CUTOFF, hits[i].cutoff);
    f->ev[f->n++] = e;
  }
  auto c = x.neu(cdj::Befehl::ERZ_FENSTER, "erzeuger");
  c.zeiger = f;
  x.sende(c);
  std::vector<float> l, r;
  for (int64_t t = 0; t < static_cast<int64_t>(16.5 * SPB); t += N) {
    const int64_t n0 = x.kern->sample();
    x.zyklen(n0 + N);
    const cdj::Quellpuffer& qp = x.kern->quellpuffer();
    if (static_cast<int64_t>(l.size()) < n0 + N) { l.resize(static_cast<size_t>(n0 + N), 0.0f); r.resize(static_cast<size_t>(n0 + N), 0.0f); }
    for (int i = 0; i < N; ++i) { l[static_cast<size_t>(n0 + i)] = qp.strom_l[0][i]; r[static_cast<size_t>(n0 + i)] = qp.strom_r[0][i]; }
  }
  delete f;
  const auto von = [](int i) { return static_cast<int64_t>(std::llround((8.0 + i) * SPB)) + 400; };   // the onset lies 0 to 200 samples behind the beat
  const auto energie = [&](const std::vector<float>& v, int i) { double e = 0.0; for (int64_t k = 0; k < 12000; ++k) e += static_cast<double>(v[static_cast<size_t>(von(i) + k)]) * v[static_cast<size_t>(von(i) + k)]; return e; };
  const auto anteil_links = [&](int i) { const double a = energie(l, i), b = energie(r, i); return a / (a + b); };
  const auto band4k = [&](int i) { double p = 0.0; for (int k = 0; k < 20; ++k) p += goertzel_pegel(l, von(i), 8192, 3600.0 + 40.0 * k); return p; };
  std::printf("erzeuger pattern: left share pan 0 %.5f, pan 1 %.5f, none %.3f, pan 0.5 %.3f; 4 kHz: plain %.3g, cutoff 500 %.3g (%.1f dB down)\n", anteil_links(1), anteil_links(2),
              anteil_links(0), anteil_links(5), band4k(0), band4k(3), 10.0 * std::log10(band4k(0) / band4k(3)));
  PRUEF(anteil_links(1) >= 0.999);                     // pan 0: left
  PRUEF(anteil_links(2) <= 0.001);                     // pan 1: right
  PRUEF(std::fabs(anteil_links(0) - 0.5) < 0.01);      // no pan: centre
  PRUEF(std::fabs(anteil_links(5) - 0.5) < 0.01);      // pan 0.5: centre
  PRUEF(band4k(3) > 0.0 && 10.0 * std::log10(band4k(0) / band4k(3)) >= 18.0);
  PRUEF(10.0 * std::log10(band4k(4) / band4k(3)) >= 18.0);   // the next plain hit is back at full level
  PRUEF(anteil_links(6) >= 0.999 && band4k(6) < band4k(0) / 60.0);   // both on one hit
}

int main() {
  Arbeitsbestand ab("test_kern_erzeuger");
  std::vector<int64_t> k;
  int q = 0;
  float p = 0;
  lauf(ab.pfad, true, &k, &q, &p);
  Lauf ref(ab.pfad, nullptr);
  const int vh = ref.vh;
  const int64_t soll1 = std::llround(8.5 * SPB);   // the stream buffer sits before the limiter lookahead (vh)
  (void)vh;
  const int64_t versatz = k.empty() ? -1 : k[0] - soll1;
  std::printf("erzeuger: Einsätze %zu, erster %lld (Soll ab %lld, Versatz %lld), Abstand %lld (Soll %lld), Quittungen %d, "
              "Pegel erz/1 %.2f dB\n", k.size(), k.empty() ? -1LL : (long long)k[0], (long long)soll1, (long long)versatz,
              k.size() > 1 ? (long long)(k[1] - k[0]) : -1LL, (long long)SPB, q, p);
  PRUEF(k.size() == 2 && k[1] - k[0] == SPB);
  PRUEF(versatz >= 0 && versatz < 200);
  PRUEF(q == 1);
  PRUEF(p > -20.0f && p <= -5.9f);  // Impuls 0,5 (−6,02 dB) nach dem Isolator, Fader 0 dB: kleiner, nie größer
  // negative control: a window without events leaves the stream buffer empty
  lauf(ab.pfad, false, &k, &q, &p);
  PRUEF(k.empty() && q == 1);
  tausch(ab.pfad);
  bk_tausch(ab.pfad);
  pad_treffer(ab.pfad);
  pad_ueber_netz(ab.pfad);
  muster_zwei_takte(ab.pfad);
  PRUEF_ENDE();
}
