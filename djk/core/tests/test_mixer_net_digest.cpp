// One-source net, pin 2 (spec 2026-12-20-one-source, "Proof", part "The net comes first"): a digest of the console with all four DJ places
// (deck/1, deck/2, pad/1, pad/2) and all four buses (bus/1..4) sounding at once, with sends, returns, send graphs, tools on the places and
// on buses 3 and 4, the sidechain key of a place, the crossfader sides and PFL on a place and on a bus.
//
// Why it exists: test_mixer_orakel never sums more than two sources and never uses bus/3 or bus/4 as a bus. The consumers of a console count
// are rewritten in the phases after this one; a wrong summation order over four places and four buses, a shifted bus index, a shifted send or
// return index, a changed sidechain key map or a changed strip order would pass that oracle. This test sees them.
//
// Two cases, each an FNV-1a 64 digest over the bit patterns of master L/R ("master") and cue L/R ("cue") of 64 blocks of 256 samples, plus
// the sum and the sum of |x| of the four signals (the tolerance branch for another toolchain):
//   1 all_places_all_buses  every place into its own bus, all sends and returns, echo graphs on fx/3 and fx/4, tools, two PFL, three moves
//   2 all_places_direct     every place straight to the master, one send per place into the hall, one PFL, one send closed at block 40
// Names only: strips are found with Mixer::kanal_index, rows with ReglerTabelle::suche.
//
// Checks besides the pins: two runs of a case agree; the cases differ; in case 1 every one of the eight strips carries signal at its tap and
// the three send sums fx/2..fx/4 carry signal; controls: swapping the inputs of deck/1 and pad/2 changes the master digest, and one input
// sample changed by +0.25 at block 30 changes it too (a digest that ignores a place or a block would make both equal).
//
// Toolchain guard as in test_mixer_orakel: equal digest passes (bit-exact); the same toolchain string with a different digest is red;
// another toolchain string compares the sums at 1e-4 relative.
//
// Recording: `test_mixer_net_digest --record` prints the toolchain line and the values without comparing. Recorded 2026-12-20 on the base
// commit 358ba7aef (the unchanged product; the strand changes only tests). The pins are frozen: never regenerate them to make a test green;
// a failing pin is a finding about the product.
#include <cinttypes>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <memory>
#include <string>

#include "cypherdj/cypher_bk_ffi.h"
#include "cypherdj/mixer.h"
#include "check.h"
#include "toolchain_text.h"

namespace sw = cypherdj::stellwerk;

// ---- recorded values (2026-12-20, base commit 358ba7aef) --------------------------------------------------------------------
static const char* RECORDED_TOOLCHAIN = "gcc 13.3.0 | opt=on | fma=none | std=gnu | x86_64 | glibc 2.39 | rustc 1.93.1";
struct Recorded {
  uint64_t master, cue;
  double sum[4];   // master L, master R, cue L, cue R: sum of the samples
  double abs[4];   // and sum of |samples|
};
static const Recorded RECORDED[2] = {
    {0xd095c53567bc0a54ull, 0xb2feb5d1c68b8028ull,
     {0x1.e44d54b9cf8p+4, 0x1.7fe940d8e94p+5, 0x1.a04cfb03bfep+4, 0x1.e67bd3527534p+4},
     {0x1.5c62244064afp+11, 0x1.5ed6a70e9488p+11, 0x1.675c669335804p+11, 0x1.68147e77b47dap+11}},
    {0xc4452fdfd392d599ull, 0x8ee00d527da250c1ull,
     {0x1.294226aa117p+4, 0x1.2a613df39bcp+5, 0x1.4836dd9fb6p+3, 0x1.1691187f31p+4},
     {0x1.9536fa8397466p+11, 0x1.96949a0c4079p+11, 0x1.ed255794cfccp+10, 0x1.e52888eebbc8p+10}},
};

namespace {

constexpr int BLOCKS = 64;
constexpr int N = 256;
constexpr double PI = 3.14159265358979323846;
constexpr int STRIPS = 8;   // deck/1, deck/2, pad/1, pad/2, bus/1..4

struct Xorshift {
  uint64_t s;
  uint64_t next() {
    s ^= s << 13;
    s ^= s >> 7;
    s ^= s << 17;
    return s;
  }
  float noise() { return static_cast<float>(static_cast<double>(next() >> 11) / 4503599627370496.0 - 1.0); }   // [-1, 1)
};

struct Fnv {
  uint64_t h = 0xcbf29ce484222325ull;
  void word(float f) {
    uint32_t u;
    std::memcpy(&u, &f, sizeof u);
    for (int i = 0; i < 4; ++i) {
      h ^= static_cast<uint8_t>(u >> (8 * i));
      h *= 0x100000001b3ull;
    }
  }
};

struct Result {
  uint64_t master = 0, cue = 0;
  double sum[4] = {}, abs[4] = {};
  double cue_abs = 0.0;
  double tap_abs[STRIPS] = {};   // sum of |tap| of each strip over all blocks (kanalzug(k).abgriff(0))
  double fx_peak[3] = {};        // largest |sample| of the send sums fx/2..fx/4 over all blocks
};

// one fed place: noise or sine, a name, its own noise state
struct Source {
  const char* name;
  bool noise;
  double hz;
  float amp;
  int idx = -1;
  Xorshift rs{};
};

struct Controls {
  int flip_block = -1;     // one sample of deck/1 gets +0.25 at this block (negative control)
  bool swap_inputs = false;   // deck/1 and pad/2 receive each other's signal (negative control)
};

struct Scene {
  std::unique_ptr<sw::ReglerTabelle> tab = std::make_unique<sw::ReglerTabelle>();
  std::unique_ptr<cdj::Mixer> m;
  Scene() { m = std::make_unique<cdj::Mixer>(*tab); }
  int row(const std::string& p) {
    const int i = tab->suche(p.c_str());
    PRUEF(i >= 0);
    return i;
  }
  void set(const std::string& p, float v) { m->setze_sofort(row(p), v); }
};

const char* const STRIP_NAMES[STRIPS] = {"deck/1", "deck/2", "pad/1", "pad/2", "bus/1", "bus/2", "bus/3", "bus/4"};

template <class Setup, class Move>
Result run(Setup setup, Move move, Controls ctl) {
  Source q[4] = {{"deck/1", true, 0.0, 0.25f}, {"deck/2", false, 330.0, 0.35f}, {"pad/1", false, 220.0, 0.30f}, {"pad/2", true, 0.0, 0.20f}};
  Scene s;
  setup(s);
  for (int i = 0; i < 4; ++i) {
    q[i].idx = cdj::Mixer::kanal_index(q[i].name);
    PRUEF(q[i].idx >= 0);
    q[i].rs.s = 0x1234567ull * (i + 1) + 0xabcdefull;
  }
  if (ctl.swap_inputs) {
    const int t = q[0].idx;
    q[0].idx = q[3].idx;
    q[3].idx = t;
  }
  int strip_idx[STRIPS];
  for (int k = 0; k < STRIPS; ++k) {
    strip_idx[k] = cdj::Mixer::kanal_index(STRIP_NAMES[k]);
    PRUEF(strip_idx[k] >= 0);
  }
  float ml[N] = {}, mr[N] = {}, cl[N] = {}, cr[N] = {};
  Fnv fm, fc;
  Result e;
  long t = 0;
  for (int b = 0; b < BLOCKS; ++b) {
    move(s, b);
    for (int k = 0; k < 4; ++k) {
      for (int i = 0; i < N; ++i) {
        float l, r;
        if (q[k].noise) {
          l = q[k].amp * q[k].rs.noise();
          r = q[k].amp * q[k].rs.noise();
        } else {
          l = static_cast<float>(q[k].amp * std::sin(2.0 * PI * q[k].hz * static_cast<double>(t + i) / 48000.0));
          r = static_cast<float>(q[k].amp * std::sin(2.0 * PI * q[k].hz * static_cast<double>(t + i) / 48000.0 + 0.3));
        }
        if (k == 0 && b == ctl.flip_block && i == 0) l += 0.25f;
        s.m->eingang_l(q[k].idx)[i] += l;
        s.m->eingang_r(q[k].idx)[i] += r;
      }
    }
    s.m->fx_takt(static_cast<double>(t) / 22500.0, 128.0 / 60.0 / 48000.0);
    t += N;
    s.m->verarbeite(N, ml, mr, cl, cr);
    const float* out[4] = {ml, mr, cl, cr};
    for (int g = 0; g < 4; ++g)
      for (int i = 0; i < N; ++i) {
        (g < 2 ? fm : fc).word(out[g][i]);
        e.sum[g] += static_cast<double>(out[g][i]);
        e.abs[g] += std::fabs(static_cast<double>(out[g][i]));
      }
    for (int k = 0; k < STRIPS; ++k) {
      const float* tap = s.m->kanalzug(strip_idx[k]).abgriff(0);
      for (int i = 0; i < N; ++i) e.tap_abs[k] += std::fabs(static_cast<double>(tap[i]));
    }
    for (int f = 0; f < 3; ++f) {
      const float* fl = s.m->fx_l(f + 1);
      for (int i = 0; i < N; ++i) e.fx_peak[f] = std::fmax(e.fx_peak[f], std::fabs(static_cast<double>(fl[i])));
    }
  }
  e.master = fm.h;
  e.cue = fc.h;
  e.cue_abs = e.abs[2] + e.abs[3];
  return e;
}

CypherBk* make_graph(const char* json) {
  char f[256] = {};
  CypherBk* g = cypher_bk_neu(json, 48000.0, f, sizeof f);
  PRUEF(g != nullptr);
  return g;
}
const char* const ECHO6 =
    R"({"format":"baukasten/2","name":"echo6","stimmen":1,"knoten":[{"id":"e","art":"eingang"},{"id":"d","art":"delay","zeit":7,"fb":0.5,"mix":1,"max":100},{"id":"o","art":"ausgang"}],"kanten":[{"von":"e.l","nach":"d.l"},{"von":"e.r","nach":"d.r"},{"von":"d.l","nach":"o.l"},{"von":"d.r","nach":"o.r"}]})";

void base(Scene& s) {   // master and cue open, the channel limiters of the four buses built (before the first block)
  s.set("master/pegel", -1.0f);
  s.set("cue/pegel", -3.0f);
  s.set("cue/mix", 0.0f);
  s.m->setze_kanal_limiter(1.0, false);
}

void places(Scene& s) {   // the place settings the two cases share
  const char* const p[4] = {"deck/1", "deck/2", "pad/1", "pad/2"};
  const float fader[4] = {-2.0f, -3.0f, -4.0f, -5.0f};
  const float trim[4] = {1.0f, -1.0f, 2.0f, -2.0f};
  for (int i = 0; i < 4; ++i) {
    s.set(std::string(p[i]) + "/fader", fader[i]);
    s.set(std::string(p[i]) + "/trim", trim[i]);
  }
  s.set("deck/1/eq/tief", -3.0f);
  s.set("deck/2/eq/hoch", -6.0f);
  s.set("pad/1/eq/mitte", 2.0f);
  s.set("pad/2/eq/tief", 3.0f);
  s.set("deck/2/filter", -0.2f);
  s.set("pad/2/filter", 0.3f);
}

Result case1(Controls ctl) {
  return run(
      [](Scene& s) {
        base(s);
        places(s);
        const char* const p[4] = {"deck/1", "deck/2", "pad/1", "pad/2"};
        for (int i = 0; i < 4; ++i) s.set(std::string(p[i]) + "/ziel", static_cast<float>(i + 1));   // each place into its own bus
        const float bus_fader[4] = {0.0f, -1.0f, -2.0f, -3.0f};
        const float bus_side[4] = {0.0f, 2.0f, 1.0f, 1.0f};
        for (int i = 0; i < 4; ++i) {
          const std::string b = "bus/" + std::to_string(i + 1);
          s.set(b + "/fader", bus_fader[i]);
          s.set(b + "/xseite", bus_side[i]);
        }
        s.set("bus/3/trim", 1.5f);
        s.set("bus/4/trim", -1.5f);
        s.set("bus/3/eq/hoch", -4.0f);
        s.set("bus/4/eq/tief", -5.0f);
        s.set("xfader", 0.2f);
        s.set("deck/1/send/2", -8.0f);
        s.set("deck/2/send/3", -7.0f);
        s.set("pad/1/send/4", -6.0f);
        s.set("pad/2/send/2", -9.0f);
        s.set("pad/2/send/3", -10.0f);
        s.set("bus/3/send/4", -12.0f);
        s.set("bus/4/send/2", -11.0f);
        s.set("fx/2/rueckweg", -4.0f);
        s.set("fx/3/rueckweg", -5.0f);
        s.set("fx/4/rueckweg", -6.0f);
        s.m->setze_send_graph(2, make_graph(ECHO6));
        s.m->setze_send_graph(3, make_graph(ECHO6));
        s.set("deck/2/komp/an", 1.0f);
        s.set("deck/2/komp/schwelle", -24.0f);
        s.set("deck/2/komp/ratio", 4.0f);
        s.set("deck/2/komp/sc", 4.0f);   // key = pad/2 input (container + 1)
        s.set("pad/1/gate/an", 1.0f);
        s.set("pad/1/gate/schwelle", -30.0f);
        s.set("bus/3/mb/an", 1.0f);
        s.set("bus/3/mb/tief/schwelle", -20.0f);
        s.set("bus/3/mb/tief/ratio", 3.0f);
        s.set("bus/4/lim/an", 1.0f);
        s.set("bus/4/lim/decke", -6.0f);
        s.set("bus/4/util/balance", 0.3f);
        s.set("deck/2/util/breite", 150.0f);
        s.set("pad/1/pfl", 1.0f);
        s.set("bus/3/pfl", 1.0f);
      },
      [](Scene& s, int b) {
        if (b == 32) s.set("xfader", -0.4f);
        if (b == 40) s.set("pad/1/ziel", 0.0f);
        if (b == 48) s.set("bus/2/fader", -200.0f);
      },
      ctl);
}

Result case2(Controls ctl) {
  return run(
      [](Scene& s) {
        base(s);
        places(s);
        const char* const p[4] = {"deck/1", "deck/2", "pad/1", "pad/2"};
        const float side[4] = {0.0f, 2.0f, 1.0f, 1.0f};
        for (int i = 0; i < 4; ++i) {
          s.set(std::string(p[i]) + "/ziel", 0.0f);
          s.set(std::string(p[i]) + "/xseite", side[i]);
        }
        s.set("xfader", -0.1f);
        s.set("deck/1/send/2", -9.0f);
        s.set("deck/2/send/2", -10.0f);
        s.set("pad/1/send/2", -11.0f);
        s.set("pad/2/send/2", -12.0f);
        s.set("fx/2/rueckweg", -3.0f);
        s.set("deck/2/pfl", 1.0f);
      },
      [](Scene& s, int b) {
        if (b == 40) s.set("deck/1/send/2", -200.0f);   // the hall tail rings out
      },
      ctl);
}

bool near_rel(double have, double want, double rel) { return std::fabs(have - want) <= rel * std::fmax(std::fabs(want), 1e-12); }

}  // namespace

int main(int argc, char** argv) {
  const bool record = argc > 1 && std::strcmp(argv[1], "--record") == 0;
  const std::string tc = toolchain::toolchain_text();
  const char* const name[2] = {"all_places_all_buses", "all_places_direct"};
  const Result have[2] = {case1({}), case2({})};
  const Result again[2] = {case1({}), case2({})};
  std::printf("toolchain: %s\n", tc.c_str());
  for (int c = 0; c < 2; ++c) {
    std::printf("case %d %s: master 0x%016" PRIx64 " cue 0x%016" PRIx64 "\n", c + 1, name[c], have[c].master, have[c].cue);
    for (int g = 0; g < 4; ++g) std::printf("case %d signal %d: sum %a abs %a\n", c + 1, g, have[c].sum[g], have[c].abs[g]);
    PRUEF(have[c].master == again[c].master && have[c].cue == again[c].cue);   // two runs agree
  }
  // every case carries signal on the master, case 1 also on the cue (PFL on a place and on a bus)
  PRUEF(have[0].abs[0] > 10.0 && have[0].abs[1] > 10.0);
  PRUEF(have[1].abs[0] > 10.0 && have[1].abs[1] > 10.0);
  PRUEF(have[0].abs[2] > 10.0 && have[0].abs[3] > 10.0);
  // the two cases differ
  PRUEF(have[0].master != have[1].master);
  // case 1: no strip is silent at its tap, so the digest is not blind to any of the four places and four buses
  for (int k = 0; k < STRIPS; ++k) {
    if (!(have[0].tap_abs[k] > 1.0)) std::fprintf(stderr, "strip %s tap |x| sum %g is not above 1.0\n", STRIP_NAMES[k], have[0].tap_abs[k]);
    PRUEF(have[0].tap_abs[k] > 1.0);
  }
  // case 1: the three effective send sums (fx/2 hall, fx/3 and fx/4 graph sends) carry signal in at least one block
  for (int f = 0; f < 3; ++f) {
    if (!(have[0].fx_peak[f] > 0.0)) std::fprintf(stderr, "send sum fx/%d is silent in every block\n", f + 2);
    PRUEF(have[0].fx_peak[f] > 0.0);
  }
  // control: the inputs of deck/1 and pad/2 swapped give another master digest
  {
    Controls c;
    c.swap_inputs = true;
    PRUEF(case1(c).master != have[0].master);
  }
  // control: one input sample of deck/1 at block 30 changed by +0.25 gives another master digest
  {
    Controls c;
    c.flip_block = 30;
    PRUEF(case1(c).master != have[0].master);
  }
  if (record) PRUEF_ENDE();

  const bool same_toolchain = tc == RECORDED_TOOLCHAIN;
  bool bit_exact = true;
  for (int c = 0; c < 2; ++c) bit_exact = bit_exact && have[c].master == RECORDED[c].master && have[c].cue == RECORDED[c].cue;
  if (bit_exact) {
    std::printf("bit-exact: all digests equal to the recorded ones%s\n", same_toolchain ? "" : " (on another toolchain string)");
  } else if (same_toolchain) {
    for (int c = 0; c < 2; ++c) {
      if (have[c].master != RECORDED[c].master)
        std::fprintf(stderr, "case %d %s: master digest 0x%016" PRIx64 " differs from the recorded 0x%016" PRIx64 "\n", c + 1, name[c],
                     have[c].master, RECORDED[c].master);
      if (have[c].cue != RECORDED[c].cue)
        std::fprintf(stderr, "case %d %s: cue digest 0x%016" PRIx64 " differs from the recorded 0x%016" PRIx64 "\n", c + 1, name[c],
                     have[c].cue, RECORDED[c].cue);
      PRUEF(have[c].master == RECORDED[c].master);   // same toolchain, different digest: the console changed, no tolerance
      PRUEF(have[c].cue == RECORDED[c].cue);
    }
  } else {
    std::printf("NOT bit-exact: pins from another toolchain (recorded: %s; this: %s). Comparing sums with 1e-4 relative.\n", RECORDED_TOOLCHAIN,
                tc.c_str());
    for (int c = 0; c < 2; ++c)
      for (int g = 0; g < 4; ++g) {
        PRUEF(std::fabs(have[c].sum[g] - RECORDED[c].sum[g]) <= 1e-4 * std::fmax(RECORDED[c].abs[g], 1e-9));
        PRUEF(near_rel(have[c].abs[g], RECORDED[c].abs[g], 1e-4));
      }
  }
  PRUEF_ENDE();
}
