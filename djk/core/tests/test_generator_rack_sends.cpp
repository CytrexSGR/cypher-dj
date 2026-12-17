// Strudel machine, stream sends (spike W0-4, 2026-12-16; decision: ADR 024 section "Sends"; built in W2-G). The skeleton of the spike states the chosen behaviour in numbers; W2-G
// made it green. RACK_SENDS_ERWARTET is set in CMake: a missing piece of the send path is a failure, never a skip.
//
// The decision in one paragraph: the per-hit `room` / `delay` share of a kit stream is NOT written into the fx/3 and fx/4 buses straight from the stream. It rides the strom
// track strip like the dry stream (track fader, pan, mute/solo fade, group fader and fade), is weighted by the container module weight, gets the trim and fader of the container
// strip and its crossfader weight, and only then lands in fx_l_[2 + s] (s = 0 fx/3 room, s = 1 fx/4 delay). A bus without a graph hears nothing (no fallback to the master sum,
// unlike the FX 3 diversion of K4). The numbers below are the numbers of the K4 share (test_mixer_fx3_lane): the rack share uses the same stages.
//
// Cases (G = mixer half, runs against Mixer::rack_send_eingang_l/r + rack_send_markiere; S = strip half, E = Erzeuger half):
//  G1  graph on the bus of the send: the share arrives at fader 0 dB with its level (0.5000), at -6 dB it is exactly the fader's -6 dB (x0.5012), closed (-200 dB) nothing arrives
//  G2  the same through fx/4 (s = 1)
//  G3  the two sends are separate: a share on s = 0 puts 0.5000 on the fx/3 bus input and exactly 0 on the fx/4 bus input (and the other way round)
//  G4  no graph on the bus (or a graph only on the other bus): the share is silent on the master (< 1e-6), never falls back to the master sum
//  G5  crossfader weight: deck/1 on side A, crossfader +0.5 gives half (x0.5), fully cut gives nothing
//  G6  the strip's trim acts on the share: +6 dB gives x1.995
//  G7  a marked, all-zero share leaves the master sum bit-identical (memcmp over 40 blocks) to a run that never marks it, and nothing changes for the dry
//  G8  alloc trap: 100 blocks with both shares marked allocate, lock and sleep zero times (not available under ASan/TSan: reported as skipped)
//  S1..S6 (strip half) live in test_arr_rack_send_track.cpp (it needs the arrangement harness, which does not link with the allocation trap of this file):
//        S1 track fader -6 dB: share = send x dry factor, x0.5012 (the factor of the dry stream in the same block, same variable)
//        S2 pan centre: x0.70711 per channel (the pan law of the strip), exactly the dry's
//        S3 mute: the share fades to exactly 0 over ARR_STUMM_BLENDE = 480 samples, as the dry; solo of another track: same
//        S4 group fader -6 dB and a muted group: the share carries the product of the enclosing groups' fader and fade (as the fx/3 diversion)
//        S5 a track whose stream has no send flag: nothing is written, the DJ pair and the diversion are bit-identical to a build without the feature
//        S6 a stream without a strom track, or a track that does not lead into a DJ channel: the share is dropped, the stream's dry is unchanged
//  E1..E5 (Erzeuger half; kit voice with `room` code 99 / `delay` code 100; the pad default and the per-hit value are the same send):
//        E1 room 1, pad send 0.5: send[0] = dry x 0.5 sample for sample, send[1] exactly 0
//        E2 delay only: send[1] filled, send[0] exactly 0
//        E3 room 0 and delay 0 on every hit: no buffer touched, flag false, dry bit-identical to the build before
//        E4 voice steal (choke) or kit swap (soft swap, W1-A) while a hit with room is sounding: the share is exactly the dry times the send in every sample, so it fades with the dry
//        E5 alloc trap: block() with sends, a choke fade and a kit swap allocates, locks and sleeps zero times
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <memory>
#include <vector>

#include "cypherdj/cypher_bk_ffi.h"
#include "cypherdj/generator.h"
#include "cypherdj/kit.h"
#include "cypherdj/kit_param_ev.h"
#include "cypherdj/mixer.h"
#include "check.h"
#include "alloc_intercept.h"   // last: replaces malloc and relatives

namespace sw = cypherdj::stellwerk;

constexpr int N = 256;
constexpr double PI = 3.14159265358979323846;
#ifdef RACK_SENDS_ERWARTET
constexpr bool ERWARTET = true;
#else
constexpr bool ERWARTET = false;
#endif

// The API the mixer half needs. Absent today: the group is PENDING until W2-G adds it.
template <class M>
concept HatRackSends = requires(M& m) {
  m.rack_send_eingang_l(0, 0);
  m.rack_send_eingang_r(0, 0);
  m.rack_send_markiere(0, 0);
};

static int g_offen = 0;   // groups that could not run because the API is missing
static void ausstehend(const char* gruppe, const char* wartet_auf) {
  ++g_offen;
  std::printf("PENDING %s: waits for %s\n", gruppe, wartet_auf);
}

static CypherBk* graph(const char* json) {
  char f[256] = {};
  CypherBk* g = cypher_bk_neu(json, 48000.0, f, sizeof f);
  if (!g) std::fprintf(stderr, "graph: %s\n", f);
  PRUEF(g != nullptr);
  return g;
}
static const char* DURCH =
    R"({"format":"baukasten/2","name":"durch","stimmen":1,"knoten":[{"id":"e","art":"eingang"},{"id":"o","art":"ausgang"}],"kanten":[{"von":"e.l","nach":"o.l"},{"von":"e.r","nach":"o.r"}]})";

// One container strip (deck/1) with the share of send `s` fed from a 1 kHz sine of amplitude 0.5 (amp = 0: a marked, all-zero share). `dry` > 0 feeds a 330 Hz sine into the strip input as well.
template <class M>
struct Lauf {
  std::unique_ptr<sw::ReglerTabelle> tab_ = std::make_unique<sw::ReglerTabelle>();   // heap: the table is large (two runs live side by side in G6, G7)
  sw::ReglerTabelle& tab = *tab_;
  std::unique_ptr<M> m;
  float ml[N], mr[N], cl[N], cr[N];
  float aus_l[N] = {};
  float bus_l[2][N] = {};   // the send bus inputs of the last block (fx/3, fx/4)
  long t = 0;
  int k;
  int s = 0;               // which send gets the share
  float amp = 0.5f;        // amplitude of the share
  bool markiere = true;    // false: the run never touches the rack API (reference run of G7)
  float dry = 0.0f;
  Lauf() : m(std::make_unique<M>(tab)), k(M::kanal_index("deck/1")) {
    PRUEF(k >= 0);
    for (const char* p : {"deck/2/fader", "pad/1/fader", "pad/2/fader"}) setze(p, -200.0f);
  }
  void setze(const char* pfad, float w) {
    const int r = tab.suche(pfad);
    PRUEF(r >= 0);
    m->setze_sofort(r, w);
  }
  void block() {
    for (int d = 0; d < 4; ++d) {
      std::memset(m->eingang_l(d), 0, sizeof(float) * N);
      std::memset(m->eingang_r(d), 0, sizeof(float) * N);
    }
    for (int i = 0; i < N; ++i) {
      const double u = static_cast<double>(t + i) / 48000.0;
      m->eingang_l(k)[i] = m->eingang_r(k)[i] = static_cast<float>(dry * std::sin(2.0 * PI * 330.0 * u));
    }
    if constexpr (HatRackSends<M>) {
      if (markiere) {
        for (int i = 0; i < N; ++i) {
          const float v = static_cast<float>(amp * std::sin(2.0 * PI * 1000.0 * static_cast<double>(t + i) / 48000.0));
          m->rack_send_eingang_l(k, s)[i] = v;
          m->rack_send_eingang_r(k, s)[i] = v;
        }
        m->rack_send_markiere(k, s);
      }
    }
    t += N;
    m->fx_takt(t / 22500.0, 128.0 / 60.0 / 48000.0);
    m->verarbeite(N, ml, mr, cl, cr);
    std::memcpy(aus_l, m->master_summe_l(), sizeof aus_l);
    for (int b = 0; b < 2; ++b) std::memcpy(bus_l[b], m->fx_l(2 + b), sizeof bus_l[b]);
  }
  static float spitze(const float* x) {
    float p = 0.0f;
    for (int i = 0; i < N; ++i) p = std::fmax(p, std::fabs(x[i]));
    return p;
  }
  float messen(int bloecke = 40) {
    for (int b = 0; b < bloecke; ++b) block();
    return spitze(aus_l);
  }
};

template <class M>
static void gruppe_mixer() {
  if constexpr (!HatRackSends<M>) {
    ausstehend("G1..G8 (mixer half)", "Mixer::rack_send_eingang_l/r(k, s) and rack_send_markiere(k, s) (W2-G)");
  } else {
    const float db6 = std::pow(10.0f, -6.0f / 20.0f);
    for (int s = 0; s < 2; ++s) {   // G1 (fx/3, s = 0) and G2 (fx/4, s = 1)
      float p[3];
      const float fader[3] = {0.0f, -6.0f, -200.0f};
      for (int i = 0; i < 3; ++i) {
        Lauf<M> l;
        l.s = s;
        l.m->setze_send_graph(2 + s, graph(DURCH));
        l.setze("deck/1/fader", fader[i]);
        p[i] = l.messen();
      }
      std::printf("(G%d) share on fx/%d: 0 dB %.4f, -6 dB %.4f, closed %.3g\n", s + 1, s + 3, p[0], p[1], p[2]);
      PRUEF_NAH(p[0], 0.5000, 2e-3);
      PRUEF(std::fabs(p[1] / p[0] - db6) < 2e-3f);
      PRUEF(p[2] < 1e-6f);
    }
    for (int s = 0; s < 2; ++s) {   // G3: the sends are separate
      Lauf<M> l;
      l.s = s;
      l.m->setze_send_graph(2, graph(DURCH));
      l.m->setze_send_graph(3, graph(DURCH));
      l.setze("deck/1/fader", 0.0f);
      l.messen();
      const float an = Lauf<M>::spitze(l.bus_l[s]), aus = Lauf<M>::spitze(l.bus_l[1 - s]);
      std::printf("(G3) share on s=%d: its bus input %.4f, the other %.3g\n", s, an, aus);
      PRUEF_NAH(an, 0.5000, 2e-3);
      PRUEF(aus == 0.0f);
    }
    {   // G4: no graph on the bus, or a graph only on the other bus: silent, never the master sum
      Lauf<M> a;
      a.s = 0;
      a.setze("deck/1/fader", 0.0f);
      const float ohne = a.messen();
      Lauf<M> b;
      b.s = 1;
      b.m->setze_send_graph(2, graph(DURCH));   // a graph on fx/3 only, the share goes to fx/4
      b.setze("deck/1/fader", 0.0f);
      const float anders = b.messen();
      std::printf("(G4) no graph %.3g, graph on the other bus %.3g\n", ohne, anders);
      PRUEF(ohne < 1e-6f);
      PRUEF(anders < 1e-6f);
    }
    {   // G5: the crossfader weight
      float p[3];
      const float xf[3] = {0.0f, 0.5f, 1.0f};
      for (int i = 0; i < 3; ++i) {
        Lauf<M> l;
        l.m->setze_send_graph(2, graph(DURCH));
        l.setze("deck/1/fader", 0.0f);
        l.setze("deck/1/xseite", 0.0f);
        l.setze("xfader", xf[i]);
        p[i] = l.messen();
      }
      std::printf("(G5) crossfader: centre %.4f, +0.5 %.4f, cut %.3g\n", p[0], p[1], p[2]);
      PRUEF_NAH(p[0], 0.5000, 2e-3);
      PRUEF(std::fabs(p[1] / p[0] - 0.5f) < 1e-3f);
      PRUEF(p[2] < 1e-6f);
    }
    {   // G6: trim
      Lauf<M> l0, l6;
      l0.m->setze_send_graph(2, graph(DURCH));
      l6.m->setze_send_graph(2, graph(DURCH));
      l0.setze("deck/1/fader", 0.0f);
      l6.setze("deck/1/fader", 0.0f);
      l6.setze("deck/1/trim", 6.0f);
      const float a = l0.messen(), b = l6.messen();
      std::printf("(G6) trim +6 dB: x%.4f\n", b / a);
      PRUEF(std::fabs(b / a - 1.9953f) < 5e-3f * 1.9953f);
    }
    {   // G7: a marked, all-zero share changes nothing, bit for bit; the dry is untouched
      Lauf<M> ref, nul;
      ref.markiere = false;
      nul.amp = 0.0f;
      for (Lauf<M>* l : {&ref, &nul}) {
        l->dry = 0.3f;
        l->m->setze_send_graph(2, graph(DURCH));
        l->setze("deck/1/fader", -3.0f);
      }
      bool gleich = true;
      for (int b = 0; b < 40; ++b) {
        ref.block();
        nul.block();
        gleich = gleich && std::memcmp(ref.aus_l, nul.aus_l, sizeof ref.aus_l) == 0;
      }
      std::printf("(G7) zero share: master %s\n", gleich ? "bit-identical" : "DIFFERS");
      PRUEF(gleich);
      PRUEF(Lauf<M>::spitze(ref.aus_l) > 0.05f);   // positive control: the dry is audible
    }
    {   // G8: alloc trap
      Lauf<M> l;
      l.m->setze_send_graph(2, graph(DURCH));
      l.m->setze_send_graph(3, graph(DURCH));
      l.setze("deck/1/fader", 0.0f);
      l.messen(8);   // warm-up outside the window
      abfang_an();
      for (int b = 0; b < 100; ++b) {
        l.s = b & 1;
        l.block();
      }
      const AbfangZahlen z = abfang_zahlen();
      abfang_aus();
      if (!ALLOC_ABFANG_VERFUEGBAR) {
        std::printf("(G8) skipped: no alloc trap under a sanitizer\n");
      } else {
        std::printf("(G8) 100 blocks: %ld alloc, %ld free, %ld locks, %ld sleeps\n", z.alloc, z.frei, z.sperren, z.schlafen);
        PRUEF(z.summe() == 0);
      }
    }
  }
}

// ---- E: the Erzeuger half --------------------------------------------------------------------------------------------------------------------------------------------------------
namespace {

constexpr int EN = 128;   // the quantum of the studio
constexpr double SPB = 22500.0;   // samples per beat at 128 bpm and 48 kHz
using Puffer = std::shared_ptr<const std::vector<float>>;

std::unique_ptr<cdj::Kit> konstanter_kit(float x, int64_t frames, const cdj::KitKlangParam& p = {}) {
  auto k = std::make_unique<cdj::Kit>();
  cdj::KitKlang& kl = k->klang[0];
  kl.name = "x:0";
  kl.frames = frames;
  kl.ende = frames;
  kl.geteilt = std::make_shared<std::vector<float>>(static_cast<size_t>(frames) * 2, x);
  kl.param = p;
  k->n = 1;
  return k;
}

// One stream-1 world: the stream buffers and the send buffers are zeroed before every block, as Quellpuffer::leeren does for them in the Kern.
struct ErzWelt {
  cdj::Karte karte{128.0, 0};
  std::unique_ptr<cdj::Erzeuger> erz = std::make_unique<cdj::Erzeuger>();
  std::vector<float> puffer_l = std::vector<float>(cdj::MIX_KANAELE * EN), puffer_r = puffer_l;
  float* l[cdj::MIX_KANAELE];
  float* r[cdj::MIX_KANAELE];
  std::vector<float> sl = std::vector<float>(cdj::ERZ_SENDS * cdj::ERZ_STROEME * EN), sr = sl;
  cdj::ErzSend snd;
  std::vector<float> dry_l, dry_r, send_l[2], send_r[2];   // stream 1 over all blocks
  bool da[2] = {false, false};                              // the flag of stream 1 was set in some block
  int64_t t = 0;
  bool abfang = false;
  AbfangZahlen az;
  ErzWelt() {
    for (int k = 0; k < cdj::MIX_KANAELE; ++k) { l[k] = &puffer_l[k * EN]; r[k] = &puffer_r[k * EN]; }
    for (int s = 0; s < cdj::ERZ_SENDS; ++s)
      for (int k = 0; k < cdj::ERZ_STROEME; ++k) {
        snd.l[s][k] = &sl[static_cast<size_t>((s * cdj::ERZ_STROEME + k) * EN)];
        snd.r[s][k] = &sr[static_cast<size_t>((s * cdj::ERZ_STROEME + k) * EN)];
      }
  }
  void block(bool mit_sends = true) {
    std::fill(puffer_l.begin(), puffer_l.end(), 0.0f);
    std::fill(puffer_r.begin(), puffer_r.end(), 0.0f);
    std::fill(sl.begin(), sl.end(), 0.0f);
    std::fill(sr.begin(), sr.end(), 0.0f);
    for (auto& a : snd.da) for (bool& b : a) b = false;
    if (abfang) abfang_an();
    erz->block(karte, t, EN, l, r, nullptr, 0, nullptr, mit_sends ? &snd : nullptr);
    if (abfang) { abfang_aus(); az += abfang_zahlen(); }
    dry_l.insert(dry_l.end(), l[0], l[0] + EN);
    dry_r.insert(dry_r.end(), r[0], r[0] + EN);
    for (int s = 0; s < 2; ++s) {
      send_l[s].insert(send_l[s].end(), snd.l[s][0], snd.l[s][0] + EN);
      send_r[s].insert(send_r[s].end(), snd.r[s][0], snd.r[s][0] + EN);
      da[s] = da[s] || snd.da[s][0];
    }
    t += EN;
  }
  void bis(int64_t ende) { while (t < ende) block(); }
  void treffer(int64_t smp, const cdj::KitKlangParam& kp, int cut = -1) {
    auto f = std::make_unique<cdj::ErzFenster>();
    f->strom = 1;
    f->sendung = 1;
    f->ab_beat = 0.0;
    f->bis_beat = 16.0;
    cdj::ErzEv e{static_cast<double>(smp) / SPB, 0, 1, 1.0f};
    e.kp = kp;
    e.cut = static_cast<int16_t>(cut);
    f->ev[f->n++] = e;
    erz->fenster(*f, 0.0);
  }
};

cdj::KitKlangParam kp_aus(std::initializer_list<std::pair<int, float>> w) {
  cdj::KitKlangParam p;
  for (const auto& x : w) cdj::kit_param_setze(p, x.first, x.second);
  return p;
}

bool gleich_mal(const std::vector<float>& teil, const std::vector<float>& ganz, float f) {   // teil[i] == ganz[i] * f exactly for every sample
  if (teil.size() != ganz.size()) return false;
  for (size_t i = 0; i < teil.size(); ++i)
    if (teil[i] != ganz[i] * f) return false;
  return true;
}
float spitze_v(const std::vector<float>& v) {
  float p = 0.0f;
  for (float x : v) p = std::fmax(p, std::fabs(x));
  return p;
}

void gruppe_erzeuger() {
  {   // E1: the per-hit room 0.5 (tail code 99): send[0] = dry x 0.5 sample for sample, send[1] exactly 0
    ErzWelt w;
    w.erz->setze_strom(1, konstanter_kit(0.4f, 4800).release());
    w.treffer(300, kp_aus({{cdj::KP_ROOM, 0.5f}}));
    w.bis(9600);
    std::printf("(E1) dry peak %.4f, room share peak %.4f, delay share peak %.3g, flags %d %d\n", spitze_v(w.dry_l), spitze_v(w.send_l[0]), spitze_v(w.send_l[1]), w.da[0], w.da[1]);
    PRUEF(spitze_v(w.dry_l) > 0.39f);
    PRUEF(gleich_mal(w.send_l[0], w.dry_l, 0.5f) && gleich_mal(w.send_r[0], w.dry_r, 0.5f));
    PRUEF(spitze_v(w.send_l[1]) == 0.0f && spitze_v(w.send_r[1]) == 0.0f);
    PRUEF(w.da[0] && !w.da[1]);
    ErzWelt v;   // room 1: the share is the dry; a pad default does the same as a per-hit value
    v.erz->setze_strom(1, konstanter_kit(0.4f, 4800, kp_aus({{cdj::KP_ROOM, 1.0f}})).release());
    v.treffer(300, {});
    v.bis(9600);
    PRUEF(gleich_mal(v.send_l[0], v.dry_l, 1.0f) && spitze_v(v.send_l[0]) > 0.39f);
    ErzWelt u;   // the share is behind the sound path: pan 0 puts the whole share on the left, as the dry
    u.erz->setze_strom(1, konstanter_kit(0.4f, 4800).release());
    u.treffer(300, kp_aus({{cdj::KP_ROOM, 0.5f}, {cdj::KP_PAN, 0.0f}}));
    u.bis(9600);
    std::printf("(E1) pan 0: dry %.4f / %.4f, share %.4f / %.4f\n", spitze_v(u.dry_l), spitze_v(u.dry_r), spitze_v(u.send_l[0]), spitze_v(u.send_r[0]));
    PRUEF(spitze_v(u.dry_r) < 1e-4f && spitze_v(u.send_r[0]) < 1e-4f);
    PRUEF(gleich_mal(u.send_l[0], u.dry_l, 0.5f));
  }
  {   // E2: delay only (code 100): send[1] filled, send[0] exactly 0
    ErzWelt w;
    w.erz->setze_strom(1, konstanter_kit(0.4f, 4800).release());
    w.treffer(300, kp_aus({{cdj::KP_DELAY, 0.25f}}));
    w.bis(9600);
    std::printf("(E2) delay share peak %.4f, room share peak %.3g, flags %d %d\n", spitze_v(w.send_l[1]), spitze_v(w.send_l[0]), w.da[0], w.da[1]);
    PRUEF(gleich_mal(w.send_l[1], w.dry_l, 0.25f) && spitze_v(w.send_l[1]) > 0.09f);
    PRUEF(spitze_v(w.send_l[0]) == 0.0f);
    PRUEF(!w.da[0] && w.da[1]);
  }
  {   // E3: room 0 and delay 0 on every hit (also set explicitly), and a hit without any: no flag, no buffer touched, the dry is bit-identical to a run without send buffers
    ErzWelt a, b, c;
    for (ErzWelt* w : {&a, &b, &c}) w->erz->setze_strom(1, konstanter_kit(0.4f, 4800).release());
    a.treffer(300, kp_aus({{cdj::KP_ROOM, 0.0f}, {cdj::KP_DELAY, 0.0f}}));
    b.treffer(300, {});
    c.treffer(300, kp_aus({{cdj::KP_ROOM, 0.0f}, {cdj::KP_DELAY, 0.0f}}));
    a.bis(9600);
    b.bis(9600);
    while (c.t < 9600) c.block(false);   // no send buffers handed at all
    std::printf("(E3) flags a %d %d, b %d %d; share peaks %.3g %.3g\n", a.da[0], a.da[1], b.da[0], b.da[1], spitze_v(a.send_l[0]), spitze_v(a.send_l[1]));
    PRUEF(!a.da[0] && !a.da[1] && !b.da[0] && !b.da[1]);
    PRUEF(spitze_v(a.send_l[0]) == 0.0f && spitze_v(a.send_l[1]) == 0.0f && spitze_v(b.send_l[0]) == 0.0f);
    PRUEF(a.dry_l == c.dry_l && a.dry_r == c.dry_r && b.dry_l == c.dry_l);
    PRUEF(spitze_v(c.dry_l) > 0.39f);
    ErzWelt d, e;   // with a room hit the dry is the same as without the send (the send only adds into its own buffer)
    d.erz->setze_strom(1, konstanter_kit(0.4f, 4800).release());
    e.erz->setze_strom(1, konstanter_kit(0.4f, 4800).release());
    d.treffer(300, kp_aus({{cdj::KP_ROOM, 0.7f}}));
    e.treffer(300, {});
    d.bis(9600);
    e.bis(9600);
    PRUEF(d.dry_l == e.dry_l && d.dry_r == e.dry_r);
  }
  {   // E4: a choke (the older voice fades through ausklingen, 240 samples) and a kit swap while a hit with room sounds: the share is the dry times the send in every sample
    ErzWelt w;
    w.erz->setze_strom(1, konstanter_kit(0.4f, 48000).release());
    w.treffer(300, kp_aus({{cdj::KP_ROOM, 0.5f}}), 1);
    {   // the second hit of the same choke group at 4000: it fades the first
      auto f = std::make_unique<cdj::ErzFenster>();
      f->strom = 1;
      f->sendung = 2;
      f->ab_beat = 0.0;
      f->bis_beat = 16.0;
      for (int64_t smp : {300, 4000}) {
        cdj::ErzEv e{static_cast<double>(smp) / SPB, 0, 1, 1.0f};
        e.kp = kp_aus({{cdj::KP_ROOM, 0.5f}});
        e.cut = 1;
        f->ev[f->n++] = e;
      }
      w.erz->fenster(*f, 0.0);
    }
    w.bis(2048);
    const cdj::Kit* alt = w.erz->setze_strom(1, konstanter_kit(0.3f, 48000).release());   // a swap with voices sounding: the retire slot keeps them
    PRUEF(alt == nullptr);
    w.bis(12000);
    std::printf("(E4) share == dry x 0.5 in every sample through the choke and the swap: %s (dry peak %.4f)\n", gleich_mal(w.send_l[0], w.dry_l, 0.5f) ? "yes" : "NO", spitze_v(w.dry_l));
    PRUEF(gleich_mal(w.send_l[0], w.dry_l, 0.5f) && gleich_mal(w.send_r[0], w.dry_r, 0.5f));
    PRUEF(spitze_v(w.dry_l) > 0.39f);
    // the fade copy exists: between the second onset and its fade end the dry is above 0.4 only as the sum of the fading and the new voice, which the equality above covers
    bool stufe = false;
    for (size_t i = 1; i < w.dry_l.size(); ++i) stufe = stufe || std::fabs(w.dry_l[i] - w.dry_l[i - 1]) > 0.45f;   // a click would be a step of the whole level
    PRUEF(!stufe);
  }
  {   // E5: the allocation trap over block() with sends on, a choke fade and a kit swap
    ErzWelt w;
    w.erz->setze_strom(1, konstanter_kit(0.4f, 48000).release());
    auto f = std::make_unique<cdj::ErzFenster>();
    f->strom = 1;
    f->sendung = 1;
    f->ab_beat = 0.0;
    f->bis_beat = 16.0;
    for (int64_t smp : {300, 2000, 4000}) {
      cdj::ErzEv e{static_cast<double>(smp) / SPB, 0, 1, 1.0f};
      e.kp = kp_aus({{cdj::KP_ROOM, 0.5f}, {cdj::KP_DELAY, 0.3f}, {cdj::KP_CUTOFF, 2000.0f}});
      e.cut = 1;
      f->ev[f->n++] = e;
    }
    w.erz->fenster(*f, 0.0);
    w.block();   // warm-up outside the window (vectors of the harness grow here)
    w.dry_l.reserve(40000);
    w.dry_r.reserve(40000);
    for (auto& v : w.send_l) v.reserve(40000);
    for (auto& v : w.send_r) v.reserve(40000);
    w.abfang = true;
    for (int i = 0; i < 20; ++i) w.block();
    w.abfang = false;
    cdj::Kit* neu = konstanter_kit(0.3f, 48000).release();
    w.abfang = true;
    const cdj::Kit* alt = w.erz->setze_strom(1, neu);
    for (int i = 0; i < 20; ++i) w.block();
    w.abfang = false;
    (void)alt;
    std::printf("(E5) %ld alloc, %ld free, %ld locks, %ld sleeps over 40 blocks%s\n", w.az.alloc, w.az.frei, w.az.sperren, w.az.schlafen, ALLOC_ABFANG_VERFUEGBAR ? "" : " (no trap under a sanitizer)");
    if (ALLOC_ABFANG_VERFUEGBAR) PRUEF(w.az.summe() == 0);
    PRUEF(w.da[0] && w.da[1]);
  }
}

}  // namespace

int main() {
  gruppe_mixer<cdj::Mixer>();
  gruppe_erzeuger();
  if (pruef_fehler) {
    std::fprintf(stderr, "%d check(s) failed\n", pruef_fehler);
    return 1;
  }
  if (g_offen > 0) {
    if (ERWARTET) {
      std::fprintf(stderr, "RACK_SENDS_ERWARTET: %d group(s) still pending: red\n", g_offen);
      return 1;
    }
    std::printf("PENDING: %d group(s) wait for W2-G / W2-C; ctest reports this test as skipped\n", g_offen);
    return 77;
  }
  PRUEF_ENDE();
}
