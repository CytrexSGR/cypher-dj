// The pitch wheel of the keyboard on the MIDI-armed instrument tracks (Arrangement::live_bend -> ArrSenke::bend_rad), at the module without a kern.
//   B1 routing: the wheel reaches the sink in force for the track (A for track 1, B for track 2) with the 14-bit value and the stamp as they are; a track without a sink and an index
//      out of range get nothing; a sink without a pitch takes the default (ignored) without harm
//   B2 Baukasten sink: a held live key of a graph whose level is proportional to the pitch: the wheel at the top raises the level by the default range (2 semitones = +1.0 dB), the centre
//      brings it back exactly; the bend of a wheel that never moved is no event at all (the output is bit-identical to a run without live_bend); the wheel glides (no step: the level of
//      the first samples after the event is below the end value), and no allocation in the blocks with wheel events
//   B3 host sink (ArrWirtSenke): the raw 0xE0 on channel 1 at the stamp minus the lead
//   B4 kit sink: a sounding voice of a ramp sample reads 12.25 % faster at the top of the wheel (2 semitones), the centre brings the reading speed back; a voice that starts while the wheel
//      is up starts at the bent pitch; a track whose wheel never moved (or sat at the centre) is bit-identical to a run without live_bend; an all-off puts the wheel back to the centre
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
#include "alloc_intercept.h"   // last: replaces malloc and relatives. Exactly one translation unit per program includes it.

using namespace arrtest;
using cdj::ArrArt;

namespace {

struct BendSenke : PruefSenke {
  struct Rad { int spur; int64_t ziel; int wert; };
  std::vector<Rad> rad;
  explicit BendSenke(int64_t vorhalt = 0) : PruefSenke(vorhalt) {}
  void bend_rad(int spur, int64_t ziel, int wert14) noexcept override { rad.push_back({spur, ziel, wert14}); }
};

struct Sinken {
  cdj::ArrRbSenke rb;
  std::unique_ptr<cdj::ArrBkSenke> bk_h;
  cdj::ArrBkSenke& bk;
  cdj::ArrKitSenke kit;
  cdj::ArrInternSenke intern;
  explicit Sinken(cdj::Arrangement& a) : rb(a), bk_h(std::make_unique<cdj::ArrBkSenke>(a)), bk(*bk_h), kit(a), intern(a, &rb, &bk, &kit) { a.setze_senke_intern(&intern); }
};

// level proportional to the pitch: hz of the note x 0.001 x gate
const char* G = R"({"format":"baukasten/2","name":"t","stimmen":2,"knoten":[{"id":"n","art":"note"},{"id":"m","art":"mul","b":0.001},{"id":"v","art":"mul"},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"m.a"},{"von":"m.aus","nach":"v.a"},{"von":"n.gate","nach":"v.b"},{"von":"v.aus","nach":"o.x"}]})";

float spitze(const std::vector<float>& v, int64_t a, int64_t b) {
  float m = 0.0f;
  for (int64_t i = std::max<int64_t>(a, 0); i < b && i < static_cast<int64_t>(v.size()); ++i) m = std::max(m, std::fabs(v[i]));
  return m;
}

struct BkLauf {
  std::unique_ptr<Treiber> tp{new Treiber()};
  Treiber& t = *tp;
  Sinken sk{t.arr};
  CypherBk* h = bkt::neu(G);
  BkLauf() {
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
  {  // B1: routing
    std::unique_ptr<Treiber> tp{new Treiber()};
    Treiber& t = *tp;
    BendSenke a(0), b(537);
    t.arr.setze_senke_intern(&a);
    t.arr.setze_senke_wirt(1, &b);
    t.senken.push_back(&a);
    t.senken.push_back(&b);
    t.laden(Bau(1).spur(1, ArrArt::intern).spur(2, ArrArt::wirt, 1).fertig());
    cdj::Arrangement& r = t.arr;
    r.live_bend(0, 1000, 16383);
    r.live_bend(1, 2000, 0);
    r.live_bend(2, 3000, 8000);   // track 3 is empty: no sink
    r.live_bend(-1, 1, 8192);
    r.live_bend(cdj::ARR_SPUREN, 1, 8192);
    PRUEF(a.rad.size() == 1 && b.rad.size() == 1);
    if (a.rad.size() == 1 && b.rad.size() == 1) {
      PRUEF(a.rad[0].spur == 0 && a.rad[0].ziel == 1000 && a.rad[0].wert == 16383);
      PRUEF(b.rad[0].spur == 1 && b.rad[0].ziel == 2000 && b.rad[0].wert == 0);
    }
    PRUEF(a.ev.empty() && b.ev.empty());   // a wheel is not a note: nothing in the note lists, nothing in the live table
    PRUEF(r.live_offene_noten() == 0);
    PruefSenke stumm(0);   // no override: the default ignores it
    t.arr.setze_senke_intern(&stumm);
    r.live_bend(0, 1000, 12345);
    PRUEF(stumm.ev.empty());
    t.arr.setze_senke_intern(nullptr);
  }
  {  // B2: Baukasten sink
    auto lauf = [](bool mit_rad, int rad_wert, bool zurueck, float* anfang, float* ende, float* nach_zurueck) {
      BkLauf x;
      cdj::Arrangement& r = x.t.arr;
      r.live_note(0, 100, 57, 127, true);
      x.t.lauf(8 * 256);
      const int64_t z1 = x.t.s + 64;
      if (mit_rad) r.live_bend(0, z1, rad_wert);
      x.t.lauf(z1 + 3 * 256);
      if (anfang) *anfang = spitze(x.t.l, z1, z1 + 8);
      x.t.lauf(z1 + 3 * 256 + 2048);
      if (ende) *ende = spitze(x.t.l, x.t.s - 1024, x.t.s);
      if (zurueck) {
        const int64_t z2 = x.t.s + 64;
        r.live_bend(0, z2, cdj::BEND_MITTE);
        x.t.lauf(z2 + 3 * 256 + 2048);
        if (nach_zurueck) *nach_zurueck = spitze(x.t.l, x.t.s - 1024, x.t.s);
      }
      return x.t.l;
    };
    float anf0 = 0, end0 = 0, anf1 = 0, end1 = 0, zur = 0;
    const auto ohne = lauf(false, 0, false, &anf0, &end0, nullptr);
    const auto mit_mitte = lauf(true, cdj::BEND_MITTE, false, nullptr, nullptr, nullptr);
    (void)lauf(true, 16383, true, &anf1, &end1, &zur);
    const double db = 20.0 * std::log10(static_cast<double>(end1) / static_cast<double>(end0));
    std::printf("B2: level %.5f, wheel up %.5f (%+.4f dB), first samples after the event %.5f, back at centre %.5f\n", end0, end1, db, anf1, zur);
    PRUEF(end0 > 0.01f);
    PRUEF(std::fabs(db - 1.0) < 0.03);
    PRUEF(anf1 < end0 * 1.02f);   // the glide: 8 samples into a 240-sample ramp the pitch has moved 0.07 semitones (+0.4 %), a step would show +12 %
    PRUEF(zur == end0);              // the centre restores the pitch exactly
    // the wheel at the centre is an event, but a no-op for the output: bit-identical to the run without it
    PRUEF(ohne.size() == mit_mitte.size() && std::memcmp(ohne.data(), mit_mitte.data(), ohne.size() * sizeof(float)) == 0);
    (void)anf0;
  }
  {  // B2c: no allocation, no lock in the blocks with wheel events
    BkLauf x;
    cdj::Arrangement& r = x.t.arr;
    r.live_note(0, 100, 57, 127, true);
    x.t.lauf(8 * 256);
    float bf[6][cdj::ARR_BLOCK];
    int64_t smp = x.t.s;
    abfang_an();
    for (int blk = 0; blk < 400; ++blk) {
      r.live_bend(0, smp + 10, 8192 + (blk * 97) % 8000);
      for (auto& y : bf) std::fill(y, y + 256, 0.0f);
      r.block(x.t.k, smp, 256, bf[0], bf[1], bf[2], bf[3], bf[4], bf[5]);
      smp += 256;
    }
    const long im_fenster = abfang_aus();
    std::printf("B2c: allocations in 400 blocks with a wheel event each = %ld, events lost %llu\n", im_fenster, static_cast<unsigned long long>(x.sk.bk.verloren()));
    if (ALLOC_ABFANG_VERFUEGBAR) PRUEF(im_fenster == 0);
    PRUEF(x.sk.bk.verloren() == 0);
  }
  {  // B3: host sink
    int zn = 256;
    int64_t z0 = 0;
    cdj::ArrWirtSenke wirt(1, &zn, &z0);
    wirt.zyklus_anfang();
    wirt.bend_rad(0, 5000, 16383);
    wirt.bend_rad(0, 5100, 8192);
    const cdj::MidiAus& m = wirt.midi();
    PRUEF(m.n == 2);
    if (m.n == 2) {
      PRUEF(m.ev[0].b[0] == 0xE0 && m.ev[0].b[1] == 0x7f && m.ev[0].b[2] == 0x7f);
      PRUEF(m.ev[1].b[0] == 0xE0 && m.ev[1].b[1] == 0x00 && m.ev[1].b[2] == 0x40);
      PRUEF(static_cast<int64_t>(m.ev[0].t) == 5000 - wirt.vorhalt() || m.ev[0].t == 0u);
    }
  }
  {  // B4: kit sink
    // every key plays a ramp (frame i = i x 1e-5 on both channels): the output slope is the reading speed
    auto ramp = std::make_unique<cdj::Kit>();
    ramp->name = "ramp";
    ramp->n = cdj::KIT_NOTEN;
    for (int i = 0; i < cdj::KIT_NOTEN; ++i) {
      ramp->klang[i].name = "r:" + std::to_string(i);
      ramp->klang[i].frames = 40000;
      ramp->klang[i].daten.resize(80000);
      for (int f = 0; f < 40000; ++f) ramp->klang[i].daten[2 * f] = ramp->klang[i].daten[2 * f + 1] = static_cast<float>(f) * 1e-5f;
    }
    struct KitLauf {
      std::unique_ptr<Treiber> tp{new Treiber()};
      Treiber& t = *tp;
      Sinken sk{t.arr};
      explicit KitLauf(const cdj::Kit* k) {
        cdj::ArrSnapshot* s = Bau(1).spur(1, ArrArt::intern).fertig();
        cdj::ArrSpur& sp = s->spur[0];
        std::snprintf(sp.geraet, sizeof sp.geraet, "kit");
        std::snprintf(sp.kit, sizeof sp.kit, "%s", k->name.c_str());
        sp.kit_ptr = k;
        sp.kit_gen = static_cast<uint64_t>(reinterpret_cast<uintptr_t>(k));
        t.laden(s);
        t.lauf(2 * 256);
      }
      ~KitLauf() { t.arr.setze_senke_intern(nullptr); }
      // slope of the output over 64 samples from sample a
      double steigung(int64_t a) const { return (static_cast<double>(t.l[a + 64]) - static_cast<double>(t.l[a])) / 64.0; }
    };
    double s0 = 0.0, s_oben = 0.0, s_zurueck = 0.0, s_neu = 0.0, s_neu0 = 0.0;
    std::vector<float> ohne, mit_mitte;
    {  // reference: no wheel at all
      KitLauf x(ramp.get());
      x.t.arr.live_note(0, 700, 60, 127, true);
      x.t.lauf(12000);
      s0 = x.steigung(5000);
      ohne = x.t.l;
    }
    {  // the wheel at the centre: not a single sample differs
      KitLauf x(ramp.get());
      x.t.arr.live_note(0, 700, 60, 127, true);
      x.t.lauf(3000);
      x.t.arr.live_bend(0, 3100, cdj::BEND_MITTE);
      x.t.lauf(12000);
      mit_mitte = x.t.l;
    }
    {  // up, then back
      KitLauf x(ramp.get());
      x.t.arr.live_note(0, 700, 60, 127, true);
      x.t.lauf(3000);
      x.t.arr.live_bend(0, 3100, 16383);
      x.t.lauf(8000);
      s_oben = x.steigung(6000);
      x.t.arr.live_bend(0, 8100, cdj::BEND_MITTE);
      x.t.lauf(12000);
      s_zurueck = x.steigung(10500);
    }
    {  // a voice that starts while the wheel is up, and an all-off that puts the wheel back
      KitLauf x(ramp.get());
      x.t.arr.live_bend(0, 400, 16383);
      x.t.arr.live_note(0, 700, 60, 127, true);
      x.t.lauf(4000);
      s_neu = x.steigung(2500);
      x.t.arr.start(0.0, 0, false, x.t.s, 537, 256, x.t.k);   // a transport that runs and stops: its all-off ends the voices and puts the wheel back
      x.t.lauf(x.t.s + 2048);
      x.t.arr.stopp(0, x.t.s, x.t.k);
      x.t.lauf(x.t.s + 2048);
      const int64_t z2 = x.t.s + 100;
      x.t.arr.live_note(0, z2, 60, 127, true);
      x.t.lauf(z2 + 4000);
      s_neu0 = x.steigung(z2 + 1000);
    }
    const double r_oben = s_oben / s0, r_zurueck = s_zurueck / s0, r_neu = s_neu / s0, r_neu0 = s_neu0 / s0;
    std::printf("B4: slope ratio wheel up %.5f (2^(1/6) = 1.12246), back at centre %.5f, voice started while up %.5f, after an all-off %.5f\n", r_oben, r_zurueck, r_neu, r_neu0);
    PRUEF(s0 > 0.0);
    PRUEF(std::fabs(r_oben - 1.122462) < 0.002);
    PRUEF(std::fabs(r_zurueck - 1.0) < 0.0005);
    PRUEF(std::fabs(r_neu - 1.122462) < 0.002);
    PRUEF(std::fabs(r_neu0 - 1.0) < 0.0005);
    PRUEF(ohne.size() == mit_mitte.size() && std::memcmp(ohne.data(), mit_mitte.data(), ohne.size() * sizeof(float)) == 0);
  }
  PRUEF_ENDE();
}
