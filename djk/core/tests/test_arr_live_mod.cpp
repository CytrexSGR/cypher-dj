// The mod wheel (CC1) of the keyboard on the MIDI-armed instrument tracks (Arrangement::live_mod -> ArrSenke::mod_rad), at the module without a kern.
//   M1 routing: the wheel reaches the sink in force for the track (A for track 1, B for track 2) with the 7-bit value and the stamp as they are; a track without a sink and an index out of
//      range get nothing; a sink that does not override it takes the default (ignored) without harm; it is no note
//   M2 Baukasten sink: a held live key of a graph with level = gate x mod: the level follows the wheel (full wheel = the full level, 64/127 = -5.95 dB), rest silences it exactly, the
//      wheel glides (the first samples after the event are far below the end value), a graph that does not read `mod` is bit-identical whatever the wheel does, an all-off puts the wheel
//      back to rest, and no allocation in the blocks with wheel events
//   M3 host sink (ArrWirtSenke): the raw CC1 on channel 1 at the stamp minus the lead
//   M4 kit sink: ignores the wheel (the output is bit-identical to a run without it)
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <memory>
#include <string>
#include <vector>

#include "arr_build.h"
#include "bk_help.h"
#include "cypherdj/arr_bk_sink.h"
#include "cypherdj/arr_intern_sink.h"
#include "cypherdj/arr_kit_sink.h"
#include "cypherdj/arr_rb_sink.h"
#include "cypherdj/arr_instrument_host_sink.h"
#include "cypherdj/spielhilfe.h"
#include "check.h"
#include "measure.h"
#include "alloc_intercept.h"   // last: replaces malloc and relatives. Exactly one translation unit per program includes it.

using namespace arrtest;
using cdj::ArrArt;

namespace {

struct ModSenke : PruefSenke {
  struct Rad { int spur; int64_t ziel; int wert; };
  std::vector<Rad> rad;
  explicit ModSenke(int64_t vorhalt = 0) : PruefSenke(vorhalt) {}
  void mod_rad(int spur, int64_t ziel, int wert7) noexcept override { rad.push_back({spur, ziel, wert7}); }
};

struct Sinken {
  cdj::ArrRbSenke rb;
  std::unique_ptr<cdj::ArrBkSenke> bk_h;
  cdj::ArrBkSenke& bk;
  cdj::ArrKitSenke kit;
  cdj::ArrInternSenke intern;
  explicit Sinken(cdj::Arrangement& a) : rb(a), bk_h(std::make_unique<cdj::ArrBkSenke>(a)), bk(*bk_h), kit(a), intern(a, &rb, &bk, &kit) { a.setze_senke_intern(&intern); }
};

// level = gate x mod; GP: level proportional to the pitch, does not read `mod`
const char* G = R"({"format":"baukasten/2","name":"t","stimmen":2,"knoten":[{"id":"n","art":"note"},{"id":"v","art":"mul"},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.mod","nach":"v.a"},{"von":"n.gate","nach":"v.b"},{"von":"v.aus","nach":"o.x"}]})";
const char* GP = R"({"format":"baukasten/2","name":"t","stimmen":2,"knoten":[{"id":"n","art":"note"},{"id":"m","art":"mul","b":0.001},{"id":"v","art":"mul"},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"m.a"},{"von":"m.aus","nach":"v.a"},{"von":"n.gate","nach":"v.b"},{"von":"v.aus","nach":"o.x"}]})";

float spitze(const std::vector<float>& v, int64_t a, int64_t b) { return messen::spitze_f_geklammert_a(v, a, b); }

struct BkLauf {
  std::unique_ptr<Treiber> tp{new Treiber()};
  Treiber& t = *tp;
  Sinken sk{t.arr};
  CypherBk* h;
  explicit BkLauf(const char* graph = G) : h(bkt::neu(graph)) {
    cdj::ArrSnapshot* s = Bau(1).spur(1, ArrArt::intern).fertig();
    bkt::spur(s, 1, h, 1);
    t.laden(s);
  }
  ~BkLauf() {
    t.arr.setze_senke_intern(nullptr);
    cypher_bk_frei(h);
  }
};

}  // namespace

int main() {
  {  // M1: routing
    std::unique_ptr<Treiber> tp{new Treiber()};
    Treiber& t = *tp;
    ModSenke a(0), b(537);
    t.arr.setze_senke_intern(&a);
    t.arr.setze_senke_wirt(1, &b);
    t.senken.push_back(&a);
    t.senken.push_back(&b);
    t.laden(Bau(1).spur(1, ArrArt::intern).spur(2, ArrArt::wirt, 1).fertig());
    cdj::Arrangement& r = t.arr;
    r.live_mod(0, 1000, 127);
    r.live_mod(1, 2000, 0);
    r.live_mod(2, 3000, 80);   // track 3 is empty: no sink
    r.live_mod(-1, 1, 64);
    r.live_mod(cdj::ARR_SPUREN, 1, 64);
    PRUEF(a.rad.size() == 1 && b.rad.size() == 1);
    if (a.rad.size() == 1 && b.rad.size() == 1) {
      PRUEF(a.rad[0].spur == 0 && a.rad[0].ziel == 1000 && a.rad[0].wert == 127);
      PRUEF(b.rad[0].spur == 1 && b.rad[0].ziel == 2000 && b.rad[0].wert == 0);
    }
    PRUEF(a.ev.empty() && b.ev.empty());
    PRUEF(r.live_offene_noten() == 0);
    PruefSenke stumm(0);   // no override: the default ignores it
    t.arr.setze_senke_intern(&stumm);
    r.live_mod(0, 1000, 99);
    PRUEF(stumm.ev.empty());
    t.arr.setze_senke_intern(nullptr);
  }
  {  // M2: Baukasten sink
    // level of a held key after the wheel went to `rad` (127 / 64 / 0) in turn; with `graph`
    auto stufen = [](const char* graph, const int* rad, int n, float* pegel, float* anfang, std::vector<float>* aus) {
      BkLauf x(graph);
      cdj::Arrangement& r = x.t.arr;
      r.live_note(0, 100, 57, 127, true);
      x.t.lauf(8 * 256);
      for (int i = 0; i < n; ++i) {
        const int64_t z = x.t.s + 64;
        r.live_mod(0, z, rad[i]);
        x.t.lauf(z + 3 * 256);
        if (anfang && i == 0) *anfang = spitze(x.t.l, z, z + 8);
        x.t.lauf(z + 3 * 256 + 2048);
        pegel[i] = spitze(x.t.l, x.t.s - 1024, x.t.s);
      }
      if (aus) *aus = x.t.l;
    };
    const int fol[] = {127, 64, 0};
    float p[3] = {}, anf = 0;
    stufen(G, fol, 3, p, &anf, nullptr);
    const double db = 20.0 * std::log10(static_cast<double>(p[1]) / static_cast<double>(p[0]));
    std::printf("M2: full %.5f, 64/127 %.5f (%+.4f dB), rest %.6f, first samples after the event %.5f\n", p[0], p[1], db, p[2], anf);
    PRUEF(p[0] > 0.01f);
    PRUEF(std::fabs(db - 20.0 * std::log10(64.0 / 127.0)) < 0.05);
    PRUEF(p[2] == 0.0f);                // rest silences the output exactly
    PRUEF(anf < p[0] * 0.1f);           // the glide: 8 samples into a 240-sample ramp the value has moved 3 %, a step would show 100 %
    // a graph that does not read `mod` is bit-identical whatever the wheel does
    std::vector<float> ohne, mit;
    float q[3] = {};
    {
      BkLauf x(GP);
      x.t.arr.live_note(0, 100, 57, 127, true);
      x.t.lauf(12 * 256);
      ohne = x.t.l;
    }
    {
      BkLauf x(GP);
      x.t.arr.live_note(0, 100, 57, 127, true);
      x.t.lauf(4 * 256);
      x.t.arr.live_mod(0, x.t.s + 40, 127);
      x.t.lauf(8 * 256);
      x.t.arr.live_mod(0, x.t.s + 40, 0);
      x.t.lauf(12 * 256);
      mit = x.t.l;
    }
    (void)q;
    PRUEF(!ohne.empty() && ohne.size() == mit.size() && std::memcmp(ohne.data(), mit.data(), ohne.size() * sizeof(float)) == 0);
    // an all-off (transport start and stop) puts the wheel back to rest: a key struck afterwards is silent again
    {
      BkLauf x(G);
      cdj::Arrangement& r = x.t.arr;
      r.live_mod(0, 50, 127);
      r.live_note(0, 100, 57, 127, true);
      x.t.lauf(8 * 256);
      const float vorher = spitze(x.t.l, x.t.s - 1024, x.t.s);
      x.t.arr.start(0.0, 0, false, x.t.s, 537, 256, x.t.k);
      x.t.lauf(x.t.s + 2048);
      x.t.arr.stopp(0, x.t.s, x.t.k);
      x.t.lauf(x.t.s + 2048);
      const int64_t z2 = x.t.s + 100;
      r.live_note(0, z2, 57, 127, true);
      x.t.lauf(z2 + 4000);
      const float nachher = spitze(x.t.l, x.t.s - 1024, x.t.s);
      std::printf("M2: level with the wheel up %.5f, after an all-off and a new key %.6f\n", vorher, nachher);
      PRUEF(vorher > 0.01f && nachher == 0.0f);
    }
  }
  {  // M2b: a wheel left up is still up after the instance rested (1 s of silence with the transport standing); an all-off still returns it to rest
    BkLauf x(G);
    cdj::Arrangement& r = x.t.arr;
    auto anschlag = [&](float* pegel) {   // strike the key, read the level, release
      int64_t z = x.t.s + 100;
      r.live_note(0, z, 57, 127, true);
      x.t.lauf(z + 4096);
      *pegel = spitze(x.t.l, x.t.s - 1024, x.t.s);
      r.live_note(0, x.t.s + 10, 57, 127, false);
    };
    auto pause = [&]() {
      x.t.lauf(x.t.s + 2 * cdj::ARR_BK_RUHE);
      PRUEF(x.sk.bk.ruhend() == 1);   // control: the instance really went to rest
    };
    float vor = 0.0f, nach = 0.0f, halb = 0.0f, nach_aus = 1.0f;
    r.live_mod(0, 50, 127);
    anschlag(&vor);
    pause();
    anschlag(&nach);
    pause();
    r.live_mod(0, x.t.s + 40, 64);   // moved during the pause, then silence again
    x.t.lauf(x.t.s + 1024);
    pause();
    anschlag(&halb);
    r.start(0.0, 0, false, x.t.s, 537, 256, x.t.k);   // transport start and stop: all-off
    x.t.lauf(x.t.s + 2048);
    r.stopp(0, x.t.s, x.t.k);
    pause();
    anschlag(&nach_aus);
    std::printf("M2b: before the pause %.5f, after it %.5f, wheel moved in a pause %.5f, after an all-off and a pause %.6f\n", vor, nach, halb, nach_aus);
    PRUEF(vor > 0.01f);
    PRUEF(std::fabs(nach - vor) < 0.001f);
    PRUEF(std::fabs(halb - vor * 64.0f / 127.0f) < 0.001f);
    PRUEF(nach_aus == 0.0f);
  }
  {  // M2c: no allocation, no lock in the blocks with wheel events
    BkLauf x;
    cdj::Arrangement& r = x.t.arr;
    r.live_note(0, 100, 57, 127, true);
    x.t.lauf(8 * 256);
    float bf[6][cdj::ARR_BLOCK];
    int64_t smp = x.t.s;
    abfang_an();
    for (int blk = 0; blk < 400; ++blk) {
      r.live_mod(0, smp + 10, (blk * 37) % 128);
      for (auto& y : bf) std::fill(y, y + 256, 0.0f);
      r.block(x.t.k, smp, 256, bf[0], bf[1], bf[2], bf[3], bf[4], bf[5]);
      smp += 256;
    }
    const long im_fenster = abfang_aus();
    std::printf("M2c: allocations in 400 blocks with a wheel event each = %ld, events lost %llu\n", im_fenster, static_cast<unsigned long long>(x.sk.bk.verloren()));
    if (ALLOC_ABFANG_VERFUEGBAR) PRUEF(im_fenster == 0);
    PRUEF(x.sk.bk.verloren() == 0);
  }
  {  // M3: host sink
    int zn = 256;
    int64_t z0 = 0;
    cdj::ArrWirtSenke wirt(1, &zn, &z0);
    wirt.zyklus_anfang();
    wirt.mod_rad(0, 5000, 127);
    wirt.mod_rad(0, 5100, 0);
    const cdj::MidiAus& m = wirt.midi();
    PRUEF(m.n == 2);
    if (m.n == 2) {
      PRUEF(m.ev[0].b[0] == 0xB0 && m.ev[0].b[1] == 1 && m.ev[0].b[2] == 127);
      PRUEF(m.ev[1].b[0] == 0xB0 && m.ev[1].b[1] == 1 && m.ev[1].b[2] == 0);
      PRUEF(static_cast<int64_t>(m.ev[0].t) == 5000 - wirt.vorhalt() || m.ev[0].t == 0u);
    }
  }
  {  // M4: kit sink ignores it
    auto ramp = std::make_unique<cdj::Kit>();
    ramp->name = "ramp";
    ramp->n = cdj::KIT_NOTEN;
    for (int i = 0; i < cdj::KIT_NOTEN; ++i) {
      ramp->klang[i].name = "r:" + std::to_string(i);
      ramp->klang[i].frames = 40000;
      ramp->klang[i].daten.resize(80000);
      for (int f = 0; f < 40000; ++f) ramp->klang[i].daten[2 * f] = ramp->klang[i].daten[2 * f + 1] = static_cast<float>(f) * 1e-5f;
    }
    auto lauf = [&](bool mit) {
      std::unique_ptr<Treiber> tp{new Treiber()};
      Treiber& t = *tp;
      Sinken sk{t.arr};
      cdj::ArrSnapshot* s = Bau(1).spur(1, ArrArt::intern).fertig();
      cdj::ArrSpur& sp = s->spur[0];
      std::snprintf(sp.geraet, sizeof sp.geraet, "kit");
      std::snprintf(sp.kit, sizeof sp.kit, "%s", ramp->name.c_str());
      sp.kit_ptr = ramp.get();
      sp.kit_gen = static_cast<uint64_t>(reinterpret_cast<uintptr_t>(ramp.get()));
      t.laden(s);
      t.lauf(2 * 256);
      t.arr.live_note(0, 700, 60, 127, true);
      t.lauf(3000);
      if (mit) t.arr.live_mod(0, 3100, 127);
      t.lauf(12000);
      auto l = t.l;
      t.arr.setze_senke_intern(nullptr);
      return l;
    };
    const auto ohne = lauf(false), mit = lauf(true);
    PRUEF(!ohne.empty() && ohne.size() == mit.size() && std::memcmp(ohne.data(), mit.data(), ohne.size() * sizeof(float)) == 0);
  }
  PRUEF_ENDE();
}
