// Container core K0: name-based oracle of the console, recorded on the base tree (d65f349e0, 14 source channels), re-recorded once for the isolator bypass (see "Re-recorded" below).
//
// Why it exists: the old golden test (deleted in K9) digested all 14 sources by index and dies when the console shrinks to four containers (K9).
// The rebuild needs an oracle that survives the shrink: the same signal through a container strip, the buses and the master must
// give the same bytes before and after. This test therefore uses names only:
//   - strips are found with Mixer::kanal_index("deck/1") etc., never by a literal index;
//   - komp/sc takes the values 0..2 only (0 own, 1 deck/1, 2 deck/2: the same meaning in both worlds);
//   - no duck (the duck target moves in K4), no spectrum, no cue-only channel, no erz/* strips.
// Only deck/1, deck/2, pad/1, pad/2, bus/1..4, fx/*, master and cue are used. These are the paths PULT_CONTAINER_PFAD keeps.
//
// Six cases, each an FNV-1a 64 digest over the bit patterns of master L/R (digest "master") and cue L/R (digest "cue") of 64
// blocks of 256 samples. Input is a fixed noise (xorshift) or sine per strip, stereo with a small L/R difference. Fader values
// are in dB (the table's unit): "fader 0.8" of the plan is the linear gain 0.8, that is -1.94 dB.
//   1 deck1_volle_kette   deck/1: trim +3, EQ, DJ filter, compressor on, send 1 and 2 at -6 dB, fader -1.94 dB
//   2 pad2_kill_und_pfl   pad/2: all three kills, PFL on (the cue digest is the PFL path), one band comes back at block 32
//   3 bus_und_xfader      deck/1 -> bus/1, deck/2 -> bus/2 through <strip>/ziel, crossfader at 0.3, strips on the two sides
//   4 master_beatfx       beat FX unit 1 (echo) assigned to the master, deck/1 and pad/1 play
//   5 sidechain_deck2     deck/1 komp/sc = 2 (key = deck/2 input), deck/2 plays kicks
//   6 fx_sends           (X1, R13) sends into fx/2 (hall) and into the graph sends fx/3 and fx/4 (an echo graph each), returns into the master
//                        sum; recorded on the base mixer sources (byte-identical to d65f349e0) in X1, compared by name old against new
// Each case also checks that the output carries signal (a silent case would make any digest "equal").
//
// Toolchain: like the old golden test. Equal digest: bit-exact, passed. Different digest on the recorded toolchain string: red.
// Different digest on another toolchain string: the sums of the four signals are compared with 1e-4 relative.
//
// Recording (`test_mixer_orakel --aufnehmen` prints the values without comparing): only on the base tree d65f349e0 or on a
// tree whose mixer sources are byte-identical to it. Never to make a failing run green after a change to src/mixer.cpp.
// Negative control: one flipped input sample must change the digest of case 1; two runs of a case must agree.
// Re-recorded 2026-12-15 (all six cases, one intended change): the channel strip bypasses the isolator at neutral EQ and kill instead of running the
// LR8 all-pass (f1531d6f7, 50381c15f), so every strip at neutral EQ passes its signal unrotated. Proof that nothing else moved: with the bypass switched
// off in the strip constructor (a scratch build of the merge tree) the old digests of this table came out unchanged, byte for byte.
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

// ---- recorded values (K0, base tree d65f349e0) ---------------------------------------------------------------------------
static const char* ORAKEL_TOOLCHAIN = "gcc 13.3.0 | opt=on | fma=none | std=gnu | x86_64 | glibc 2.39 | rustc 1.93.1";
struct Soll {
  uint64_t master, cue;
  double summe[4];    // master L, master R, cue L, cue R: sum of the samples
  double betrag[4];   // and sum of |samples|
};
static const Soll ORAKEL[6] = {
    {0xd41397a1fdd1ad29ull, 0x8f3b5629a3de1daaull,
     {0x1.4fb5f083f80cp+3, 0x1.9bf0c35ca9bp+2, 0x1.db5476730b18p+1, 0x1.23a1ab11fb7p+1},
     {0x1.c9d9406f96476p+8, 0x1.bf79efd7f51bcp+8, 0x1.4421cb134144ap+7, 0x1.3cc9f970e2484p+7}},
    {0x0afa8e6d766124f6ull, 0x3a331e4d36a59a97ull,
     {-0x1.8bc4169be6c2cp+1, -0x1.35519e4d5690cp+2, -0x1.6a1e690222c54p+1, -0x1.1b056d2cc0f04p+2},
     {0x1.5236cc13f6048p+10, 0x1.52c006860ba05p+10, 0x1.3575b64584858p+10, 0x1.35f345fa03bb7p+10}},
    {0x556a08e09fbb1a1dull, 0x477df8ae2a358bc7ull,
     {-0x1.751332c739p+2, 0x1.d8ec74dd4bp+3, -0x1.081decfbe8p+1, 0x1.4ecde66ca41p+2},
     {0x1.1eef20ef8a688p+11, 0x1.1fae34431c1ap+11, 0x1.96447e8f555p+9, 0x1.97530959c94bep+9}},
    {0xc04c33b08691cb4full, 0x3c4adb6ad2790947ull,
     {0x1.c94d36467cep+1, 0x1.191b48bfb768p+4, 0x1.43bea468e22p+0, 0x1.8e0433dd04ep+2},
     {0x1.ed885a2018e4dp+10, 0x1.eec5b6a7a091ap+10, 0x1.5d64f2e74eca3p+9, 0x1.5e459fa00d2dcp+9}},
    {0xd88d00f6fc0a67acull, 0xede904fc274397c7ull,
     {0x1.332871fcc624p+6, 0x1.51330bf3c234ep+6, 0x1.b2e7035e354ep+4, 0x1.dd701205815b2p+4},
     {0x1.37d6db2628718p+9, 0x1.370f3de48e22ap+9, 0x1.b987d52d1dfccp+7, 0x1.b86d335a44df6p+7}},
    {0xa1b416bdfedc52a2ull, 0x563b7133c128bb4dull,   // case 6: recorded in X1 on the old mixer sources (d65f349e0), same bytes on the rebuilt console
     {-0x1.6e018372034p+3, 0x1.3b753131505fp+5, -0x1.031cc19ap+2, 0x1.bea76bebb82ap+3},
     {0x1.d331ffcd9ef74p+11, 0x1.d4549be8d4774p+11, 0x1.4abfba8d0f71p+10, 0x1.4b8d76f830817p+10}},
};

namespace {

constexpr int BLOECKE = 64;
constexpr int N = 256;
constexpr double PI = 3.14159265358979323846;

struct Xorshift {
  uint64_t s;
  uint64_t next() {
    s ^= s << 13;
    s ^= s >> 7;
    s ^= s << 17;
    return s;
  }
  float rausch() { return static_cast<float>(static_cast<double>(next() >> 11) / 4503599627370496.0 - 1.0); }   // [-1, 1)
};

struct Fnv {
  uint64_t h = 0xcbf29ce484222325ull;
  void wort(float f) {
    uint32_t u;
    std::memcpy(&u, &f, sizeof u);
    for (int i = 0; i < 4; ++i) {
      h ^= static_cast<uint8_t>(u >> (8 * i));
      h *= 0x100000001b3ull;
    }
  }
};

struct Ergebnis {
  uint64_t master = 0, cue = 0;
  double summe[4] = {}, betrag[4] = {};
};

struct Flip {
  int block = -1, sample = 0;   // one sample of the first fed strip gets +0.25 (negative control)
};

// one fed strip: noise or sine, a name, its own noise state
struct Quelle {
  const char* name;
  bool rauschen;
  double hz;
  float amp;
  int idx = -1;
  Xorshift rs{};
};

// a kick every 6000 samples (200 samples long, 60 Hz burst), for the sidechain case
float kick(long t) {
  const long p = t % 6000;
  if (p >= 200) return 0.0f;
  return static_cast<float>(0.9 * std::sin(2.0 * PI * 60.0 * static_cast<double>(p) / 48000.0) * (1.0 - static_cast<double>(p) / 200.0));
}

struct Szene {
  std::unique_ptr<sw::ReglerTabelle> tab = std::make_unique<sw::ReglerTabelle>();
  std::unique_ptr<cdj::Mixer> m;
  Szene() { m = std::make_unique<cdj::Mixer>(*tab); }
  int r(const std::string& p) {
    const int i = tab->suche(p.c_str());
    PRUEF(i >= 0);
    return i;
  }
  void setze(const std::string& p, float w) { m->setze_sofort(r(p), w); }
};

// runs the scene: `aufbau` sets the console, `bewegung(block)` moves things at fixed blocks, `quellen` feed strips
template <class Aufbau, class Bewegung>
Ergebnis lauf(Quelle* q, int nq, Aufbau aufbau, Bewegung bewegung, bool kicks_auf_zweiten, Flip flip) {
  Szene s;
  // every strip starts closed (fader default is -200 dB); the case opens what it uses
  aufbau(s);
  for (int i = 0; i < nq; ++i) {
    q[i].idx = cdj::Mixer::kanal_index(q[i].name);
    PRUEF(q[i].idx >= 0);
    q[i].rs.s = 0x1234567ull * (i + 1) + 0xabcdefull;
  }
  float ml[N] = {}, mr[N] = {}, cl[N] = {}, cr[N] = {};
  Fnv fm, fc;
  Ergebnis e;
  long t = 0;
  for (int b = 0; b < BLOECKE; ++b) {
    bewegung(s, b);
    for (int k = 0; k < nq; ++k) {
      for (int i = 0; i < N; ++i) {
        float l, rr;
        if (kicks_auf_zweiten && k == 1) {
          l = rr = kick(t + i);
        } else if (q[k].rauschen) {
          l = q[k].amp * q[k].rs.rausch();
          rr = q[k].amp * q[k].rs.rausch();
        } else {
          l = static_cast<float>(q[k].amp * std::sin(2.0 * PI * q[k].hz * static_cast<double>(t + i) / 48000.0));
          rr = static_cast<float>(q[k].amp * std::sin(2.0 * PI * q[k].hz * static_cast<double>(t + i) / 48000.0 + 0.3));
        }
        if (k == 0 && b == flip.block && i == flip.sample) l += 0.25f;
        s.m->eingang_l(q[k].idx)[i] += l;
        s.m->eingang_r(q[k].idx)[i] += rr;
      }
    }
    s.m->fx_takt(static_cast<double>(t) / 22500.0, 128.0 / 60.0 / 48000.0);
    t += N;
    s.m->verarbeite(N, ml, mr, cl, cr);
    const float* aus[4] = {ml, mr, cl, cr};
    for (int g = 0; g < 4; ++g)
      for (int i = 0; i < N; ++i) {
        (g < 2 ? fm : fc).wort(aus[g][i]);
        e.summe[g] += static_cast<double>(aus[g][i]);
        e.betrag[g] += std::fabs(static_cast<double>(aus[g][i]));
      }
  }
  e.master = fm.h;
  e.cue = fc.h;
  return e;
}

void basis(Szene& s) {   // master open, cue open; no duck, nothing else
  s.setze("master/pegel", -1.0f);
  s.setze("cue/pegel", -3.0f);
  s.setze("cue/mix", 0.0f);
}

void offen(Szene& s, const char* kanal, float fader_db) { s.setze(std::string(kanal) + "/fader", fader_db); }

// ---- the five cases ---------------------------------------------------------------------------------------------------------
Ergebnis fall1(Flip flip) {
  Quelle q[] = {{"deck/1", true, 0.0, 0.3f}};
  return lauf(q, 1,
              [](Szene& s) {
                basis(s);
                offen(s, "deck/1", -1.94f);
                s.setze("deck/1/trim", 3.0f);
                s.setze("deck/1/eq/tief", -4.0f);
                s.setze("deck/1/eq/mitte", 2.0f);
                s.setze("deck/1/eq/hoch", -8.0f);
                s.setze("deck/1/filter", -0.35f);
                s.setze("deck/1/komp/an", 1.0f);
                s.setze("deck/1/komp/schwelle", -24.0f);
                s.setze("deck/1/komp/ratio", 3.0f);
                s.setze("deck/1/komp/makeup", 2.0f);
                s.setze("deck/1/send/1", -6.0f);
                s.setze("deck/1/send/2", -6.0f);
                s.setze("fx/1/rueckweg", -4.0f);
                s.setze("fx/2/rueckweg", -4.0f);
              },
              [](Szene& s, int b) {
                if (b == 30) s.setze("deck/1/filter", 0.4f);
                if (b == 45) s.setze("deck/1/eq/tief", -200.0f);
              },
              false, flip);
}

Ergebnis fall2() {
  Quelle q[] = {{"pad/2", false, 440.0, 0.4f}};
  return lauf(q, 1,
              [](Szene& s) {
                basis(s);
                offen(s, "pad/2", -3.0f);
                s.setze("pad/2/kill/tief", 1.0f);
                s.setze("pad/2/kill/mitte", 1.0f);
                s.setze("pad/2/kill/hoch", 1.0f);
                s.setze("pad/2/pfl", 1.0f);
              },
              [](Szene& s, int b) {
                if (b == 32) s.setze("pad/2/kill/mitte", 0.0f);   // one band comes back halfway
              },
              false, {});
}

Ergebnis fall3() {
  Quelle q[] = {{"deck/1", true, 0.0, 0.25f}, {"deck/2", false, 330.0, 0.4f}};
  return lauf(q, 2,
              [](Szene& s) {
                basis(s);
                offen(s, "deck/1", -3.0f);
                offen(s, "deck/2", -3.0f);
                s.setze("deck/1/ziel", 1.0f);
                s.setze("deck/2/ziel", 2.0f);
                s.setze("deck/1/xseite", 0.0f);
                s.setze("deck/2/xseite", 2.0f);
                offen(s, "bus/1", 0.0f);
                offen(s, "bus/2", -2.0f);
                s.setze("xfader", 0.3f);
              },
              [](Szene& s, int b) {
                if (b == 40) s.setze("xfader", -0.5f);
              },
              false, {});
}

Ergebnis fall4() {
  Quelle q[] = {{"deck/1", true, 0.0, 0.25f}, {"pad/1", false, 220.0, 0.4f}};
  return lauf(q, 2,
              [](Szene& s) {
                basis(s);
                offen(s, "deck/1", -3.0f);
                offen(s, "pad/1", -6.0f);
                s.m->fx_einheit_setze(0, cdj::BeatFx::ECHO, 0.5, 0.4f, 0.5f, 0.5, 0.5, true);
                s.m->fx_zuweisung_setze(0, cdj::Mixer::FX_MASTER, true);
              },
              [](Szene&, int) {}, false, {});
}

Ergebnis fall5() {
  Quelle q[] = {{"deck/1", true, 0.0, 0.3f}, {"deck/2", false, 0.0, 0.0f}};   // deck/2 is fed with kicks (kicks_auf_zweiten)
  return lauf(q, 2,
              [](Szene& s) {
                basis(s);
                offen(s, "deck/1", -3.0f);
                offen(s, "deck/2", -3.0f);
                s.setze("deck/1/komp/an", 1.0f);
                s.setze("deck/1/komp/schwelle", -30.0f);
                s.setze("deck/1/komp/ratio", 8.0f);
                s.setze("deck/1/komp/attack", 1.0f);
                s.setze("deck/1/komp/release", 80.0f);
                // key = deck/2 input. Value 2 means deck/2 in the base and container B in the rebuild.
                s.setze("deck/1/komp/sc", 2.0f);
              },
              [](Szene&, int) {}, true, {});
}

static CypherBk* graph(const char* json) {
  char f[256] = {};
  CypherBk* g = cypher_bk_neu(json, 48000.0, f, sizeof f);
  PRUEF(g != nullptr);
  return g;
}
static const char* ECHO6 =
    R"({"format":"baukasten/2","name":"echo6","stimmen":1,"knoten":[{"id":"e","art":"eingang"},{"id":"d","art":"delay","zeit":7,"fb":0.5,"mix":1,"max":100},{"id":"o","art":"ausgang"}],"kanten":[{"von":"e.l","nach":"d.l"},{"von":"e.r","nach":"d.r"},{"von":"d.l","nach":"o.l"},{"von":"d.r","nach":"o.r"}]})";

// sends into the three effective buses: fx/2 is the hall, fx/3 and fx/4 carry a send graph (an echo)
Ergebnis fall6() {
  Quelle q[] = {{"deck/1", true, 0.0, 0.25f}, {"deck/2", false, 330.0, 0.4f}};
  return lauf(q, 2,
              [](Szene& s) {
                basis(s);
                offen(s, "deck/1", -3.0f);
                offen(s, "deck/2", -3.0f);
                s.setze("deck/1/send/2", -6.0f);
                s.setze("deck/1/send/3", -4.0f);
                s.setze("deck/2/send/3", -9.0f);
                s.setze("deck/2/send/4", -5.0f);
                s.setze("fx/2/rueckweg", -4.0f);
                s.setze("fx/3/rueckweg", -3.0f);
                s.setze("fx/4/rueckweg", -5.0f);
                s.m->setze_send_graph(2, graph(ECHO6));
                s.m->setze_send_graph(3, graph(ECHO6));
              },
              [](Szene& s, int b) {
                if (b == 40) s.setze("deck/1/send/2", -200.0f);   // the hall tail rings out
              },
              false, {});
}

bool nah(double ist, double soll, double rel) { return std::fabs(ist - soll) <= rel * std::fmax(std::fabs(soll), 1e-12); }

}  // namespace

int main(int argc, char** argv) {
  const bool aufnehmen = argc > 1 && std::strcmp(argv[1], "--aufnehmen") == 0;
  const std::string tc = toolchain::toolchain_text();
  const char* name[6] = {"deck1_volle_kette", "pad2_kill_und_pfl", "bus_und_xfader", "master_beatfx", "sidechain_deck2", "fx_sends"};
  Ergebnis ist[6] = {fall1({}), fall2(), fall3(), fall4(), fall5(), fall6()};
  const Ergebnis wieder[6] = {fall1({}), fall2(), fall3(), fall4(), fall5(), fall6()};
  std::printf("toolchain: %s\n", tc.c_str());
  for (int c = 0; c < 6; ++c) {
    std::printf("fall %d %s: master 0x%016" PRIx64 " cue 0x%016" PRIx64 "\n", c + 1, name[c], ist[c].master, ist[c].cue);
    for (int g = 0; g < 4; ++g) std::printf("fall %d signal %d: summe %a betrag %a\n", c + 1, g, ist[c].summe[g], ist[c].betrag[g]);
    PRUEF(ist[c].master == wieder[c].master && ist[c].cue == wieder[c].cue);   // two runs agree
  }
  // each case carries signal where it must: master in 1, 3, 4, 5; cue in 2 (PFL path)
  PRUEF(ist[0].betrag[0] > 10.0 && ist[0].betrag[1] > 10.0);
  PRUEF(ist[1].betrag[2] > 10.0 && ist[1].betrag[3] > 10.0);
  PRUEF(ist[2].betrag[0] > 10.0 && ist[2].betrag[1] > 10.0);
  PRUEF(ist[3].betrag[0] > 10.0 && ist[3].betrag[1] > 10.0);
  PRUEF(ist[4].betrag[0] > 10.0 && ist[4].betrag[1] > 10.0);
  PRUEF(ist[5].betrag[0] > 10.0 && ist[5].betrag[1] > 10.0);
  // the cases differ from each other (a digest that ignores the strips would make all of them equal)
  for (int a = 0; a < 6; ++a)
    for (int b = a + 1; b < 6; ++b) PRUEF(ist[a].master != ist[b].master);
  // negative control: one flipped input sample (deck/1, block 30, sample 0) changes the digest of case 1
  {
    Flip f;
    f.block = 30;
    f.sample = 0;
    const Ergebnis c = fall1(f);
    PRUEF(c.master != ist[0].master);
  }
  if (aufnehmen) PRUEF_ENDE();

  const bool gleiche_kette = tc == ORAKEL_TOOLCHAIN;
  bool bitgleich = true;
  for (int c = 0; c < 6; ++c) bitgleich = bitgleich && ist[c].master == ORAKEL[c].master && ist[c].cue == ORAKEL[c].cue;
  if (bitgleich) {
    std::printf("bit-exact: all digests equal to the recorded ones%s\n", gleiche_kette ? "" : " (on another toolchain string)");
  } else if (gleiche_kette) {
    for (int c = 0; c < 6; ++c) {
      PRUEF(ist[c].master == ORAKEL[c].master);   // same toolchain, different digest: the console changed, no tolerance
      PRUEF(ist[c].cue == ORAKEL[c].cue);
    }
  } else {
    std::printf("NOT bit-exact: oracle from another toolchain (recorded: %s; this: %s). Comparing sums with 1e-4 relative.\n",
                ORAKEL_TOOLCHAIN, tc.c_str());
    for (int c = 0; c < 6; ++c)
      for (int g = 0; g < 4; ++g) {
        PRUEF(std::fabs(ist[c].summe[g] - ORAKEL[c].summe[g]) <= 1e-4 * std::fmax(ORAKEL[c].betrag[g], 1e-9));
        PRUEF(nah(ist[c].betrag[g], ORAKEL[c].betrag[g], 1e-4));
      }
  }
  PRUEF_ENDE();
}
