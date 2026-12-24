// Strudel machine W2-G (ADR 024, Sends), the strip half: the send share of a kit stream (room -> fx/3, delay -> fx/4) rides the `strom` track strip like the dry stream and lands in the DJ pair of the
// channel the track leads into (Arrangement::dj_rack_ausgang, dj_rack_da). The core weights the pairs with the container module weight and hands them to the Mixer (test_erzeuger_rack_sends G1..G8).
// Method: the share is the SAME signal as the stream, so a correct strip puts the share into its pair with exactly the dry's gains: pair == the dry pair of the same run, sample for sample (1e-6).
// Cases:
//  S1 track fader -6 dB: both pairs carry x0.5012 of the stream (the factor is read off the dry), and the two sends are separate (send 1 does not see send 0)
//  S2 pan: centre x1 per channel, hard left: all in the left channel, none in the right (the pan law of the strip)
//  S3 mute and solo of another track: the share fades with the dry over ARR_STUMM_BLENDE = 480 samples to exactly 0 and comes back
//  S4 group fader -6 dB, a muted group, and a group nested in a group: the share carries the product of the enclosing groups' fader and fade, as the dry
//  S5 a stream without a send flag: the pairs are not touched (sentinel), dj_rack_da is false, the DJ pair is bit-identical to a run that never hands the pairs
//  S6 a share without a strom track, a track that does not lead into a DJ channel, a stream other than the track's, and pairs never handed: dropped, the dry is unchanged
//  S7 the sink: send() returns the pair of the stream while the flag is set, nullptr otherwise and outside 1..16
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <memory>
#include <vector>

#include "arr_build.h"
#include "cypherdj/arr_stream_sink.h"
#include "cypherdj/quellpuffer.h"
#include "check.h"

bool g_waechter = false;

using namespace arrtest;
using cdj::ArrArt;

static constexpr int64_t V = 537;
static constexpr int KAN = cdj::PULT_PLACES;   // one DJ output per place of pult.json
static constexpr int STROM = 5;                      // the stream of track 1
static constexpr float MITTE = 1.0f;   // the track strip at centre pan: 0 dB (balance law)
static constexpr float SENTINEL = 7.0f;
#define TR(n) auto n##_p = std::make_unique<Treiber>(); Treiber& n = *n##_p;

static float strom_wert(int64_t s) { return 0.4f * std::sin(0.05f * static_cast<float>(s % 100000)); }

struct Lage {
  bool sende[2] = {true, true};      // the stream holds a share for send 0 / 1 (flag set)
  bool paare = true;                 // hand dj_rack_ausgang
  int fluss = STROM;                 // the stream that carries the audio (and the share)
  bool dj_ausgang = true;            // hand dj_ausgang as the kernel does
};
struct Paare {
  std::vector<float> l, r;           // the DJ pair of channel 3 (dry)
  std::vector<float> sl[2], sr[2];   // the send pairs of channel 3, zeros while dj_rack_da is false
  std::vector<char> da[2];
  bool angefasst = false;            // a pair of any channel other than 3 changed, or a pair that was not flagged changed
};

// the run: the stream buffers are filled before every block, the pairs are handed like the kernel does; `schritt(blockanfang)` runs before the block (knob moves)
template <class F>
static Paare lauf(Treiber& t, cdj::Quellpuffer& q, const Lage& lg, int64_t bis, F schritt) {
  Paare p;
  float b[6][cdj::ARR_BLOCK];
  float dl[KAN][cdj::ARR_BLOCK], dr[KAN][cdj::ARR_BLOCK];
  static float rl[KAN][2][cdj::ARR_BLOCK], rr[KAN][2][cdj::ARR_BLOCK];
  while (t.s < bis) {
    const int n = t.n;
    schritt(t.s);
    q.leeren(n);
    for (int i = 0; i < n; ++i) {
      q.strom_l[lg.fluss - 1][i] = strom_wert(t.s + i);
      q.strom_r[lg.fluss - 1][i] = -strom_wert(t.s + i);
      for (int s = 0; s < 2; ++s)
        if (lg.sende[s]) {
          q.snd.l[s][lg.fluss - 1][i] = strom_wert(t.s + i);
          q.snd.r[s][lg.fluss - 1][i] = -strom_wert(t.s + i);
        }
    }
    for (int s = 0; s < 2; ++s) q.snd.da[s][lg.fluss - 1] = lg.sende[s];
    for (auto& x : b) std::fill(x, x + n, 0.0f);
    float* pl[KAN];
    float* pr[KAN];
    float* ql[KAN][2];
    float* qr[KAN][2];
    for (int c = 0; c < KAN; ++c) {
      std::fill(dl[c], dl[c] + n, 0.0f);
      std::fill(dr[c], dr[c] + n, 0.0f);
      pl[c] = dl[c];
      pr[c] = dr[c];
      for (int s = 0; s < 2; ++s) {
        std::fill(rl[c][s], rl[c][s] + cdj::ARR_BLOCK, SENTINEL);
        std::fill(rr[c][s], rr[c][s] + cdj::ARR_BLOCK, SENTINEL);
        ql[c][s] = rl[c][s];
        qr[c][s] = rr[c][s];
      }
    }
    if (lg.dj_ausgang) t.arr.dj_ausgang(pl, pr);
    if (lg.paare) t.arr.dj_rack_ausgang(ql, qr);
    t.arr.block(t.k, t.s, n, b[0], b[1], b[2], b[3], b[4], b[5]);
    p.l.insert(p.l.end(), dl[2], dl[2] + n);
    p.r.insert(p.r.end(), dr[2], dr[2] + n);
    for (int s = 0; s < 2; ++s) {
      const bool da = lg.paare && t.arr.dj_rack_da(3, s);
      p.da[s].push_back(da);
      for (int i = 0; i < n; ++i) {
        p.sl[s].push_back(da ? rl[2][s][i] : 0.0f);
        p.sr[s].push_back(da ? rr[2][s][i] : 0.0f);
      }
      if (!da)
        for (int i = 0; i < n; ++i) p.angefasst = p.angefasst || rl[2][s][i] != SENTINEL || rr[2][s][i] != SENTINEL;
      for (int c = 0; c < KAN; ++c) {
        if (c == 2) continue;
        if (t.arr.dj_rack_da(c + 1, s)) p.angefasst = true;
        for (int i = 0; i < n; ++i) p.angefasst = p.angefasst || rl[c][s][i] != SENTINEL || rr[c][s][i] != SENTINEL;
      }
    }
    t.s += n;
  }
  return p;
}
static auto nichts = [](int64_t) {};

// track 1 on `strom` into group 1 into DJ output 3 (pair index 2); with `zwei`: track 2 (stream 6, silent) into the same group; with `tief`: group 2 nested into group 1 under it
static cdj::ArrSnapshot* snap(int strom, bool zwei = false, bool tief = false, bool dj = true, int ausgang = 1) {
  Bau b(1);
  b.spur(1, ArrArt::strom).ausgang(1, tief ? 2 : ausgang);
  if (zwei) b.spur(2, ArrArt::strom).ausgang(2, tief ? 2 : ausgang);
  if (tief) b.gruppe_ausgang(2, 1);
  cdj::ArrSnapshot* s = b.fertig();
  s->spur[0].strom = static_cast<int8_t>(strom);
  if (zwei) s->spur[1].strom = 6;
  s->live = true;
  if (dj) s->gruppe_dj[0] = 3;
  return s;
}
static int reg(Treiber& t, const char* pfad) {
  const int r = t.tab.suche(pfad);
  if (r < 0) std::fprintf(stderr, "no row %s\n", pfad);
  PRUEF(r >= 0);
  return r;
}
static double spitze(const std::vector<float>& x, int64_t von, int64_t bis) {
  double m = 0.0;
  for (int64_t i = von; i < bis && i < static_cast<int64_t>(x.size()); ++i) m = std::max(m, static_cast<double>(std::fabs(x[static_cast<size_t>(i)])));
  return m;
}
static double abstand(const std::vector<float>& a, const std::vector<float>& b, int64_t von, int64_t bis) {
  double m = 0.0;
  for (int64_t i = von; i < bis; ++i) m = std::max(m, static_cast<double>(std::fabs(a[static_cast<size_t>(i)] - b[static_cast<size_t>(i)])));
  return m;
}

struct Bank {
  std::unique_ptr<float[]> mem{new float[cdj::QP_PUFFER * cdj::MIX_BLOCK]()};
  cdj::Quellpuffer q;
  Bank() { q.binde(mem.get()); }
};

static constexpr int64_t K = 184 * 256;   // after the 2 beat count-in and the blends, on a block start
static constexpr int64_t E = K + 40 * 256;
static constexpr int64_t BL = 256;

int main() {
  // S1 fader -6 dB, S2 pan
  for (int fall = 0; fall < 3; ++fall) {   // 0: fader -6 dB, 1: pan centre (reference), 2: pan hard left
    TR(t)
    Bank bk;
    cdj::ArrStromSenke se(t.arr, bk.q);
    t.arr.setze_senke_strom(&se);
    if (fall == 0) t.arr.setze_sofort(reg(t, "spur/1/fader"), -6.0f);
    if (fall == 2) t.arr.setze_sofort(reg(t, "spur/1/pan"), -1.0f);
    t.laden(snap(STROM));
    t.arr.start(0.0, 0, false, 0, V, 256, t.k);
    Paare p = lauf(t, bk.q, Lage{}, E, nichts);
    const double faktor = fall == 0 ? std::pow(10.0, -6.0 / 20.0) * MITTE : fall == 1 ? MITTE : 1.0;
    double ref = 0.0, d0 = 0.0, d1 = 0.0, dr0 = 0.0;
    for (int64_t i = K; i < E; ++i) {
      ref = std::max(ref, static_cast<double>(std::fabs(strom_wert(i))));
      d0 = std::max(d0, std::fabs(static_cast<double>(p.sl[0][static_cast<size_t>(i)]) - faktor * strom_wert(i)));
      d1 = std::max(d1, std::fabs(static_cast<double>(p.sl[1][static_cast<size_t>(i)]) - faktor * strom_wert(i)));
      dr0 = std::max(dr0, std::fabs(static_cast<double>(p.sr[0][static_cast<size_t>(i)]) + (fall == 2 ? 0.0 : faktor) * strom_wert(i)));
    }
    std::printf("S%d.%d: share pair vs %.4f x stream: error send0 %.3g, send1 %.3g, right %.3g; dry vs share %.3g\n", fall == 0 ? 1 : 2, fall, faktor, d0, d1, dr0,
                abstand(p.l, p.sl[0], K, E));
    PRUEF(ref > 0.35);
    PRUEF(d0 < 1e-6 && d1 < 1e-6 && dr0 < 1e-6);                 // pair == the factor x the stream, both sends
    PRUEF(abstand(p.l, p.sl[0], K, E) < 1e-6);                    // and the dry's pair of the same run
    PRUEF(abstand(p.l, p.sl[1], K, E) < 1e-6);
    if (fall == 2) PRUEF(spitze(p.sr[0], K, E) == 0.0 && spitze(p.sr[1], K, E) == 0.0);
    PRUEF(!p.angefasst);
  }
  // S1b the two sends are separate: only send 1 flagged
  {
    TR(t)
    Bank bk;
    cdj::ArrStromSenke se(t.arr, bk.q);
    t.arr.setze_senke_strom(&se);
    t.laden(snap(STROM));
    t.arr.start(0.0, 0, false, 0, V, 256, t.k);
    Lage lg;
    lg.sende[0] = false;
    Paare p = lauf(t, bk.q, lg, E, nichts);
    PRUEF(spitze(p.sl[0], 0, E) == 0.0 && spitze(p.sr[0], 0, E) == 0.0);   // send 0: not flagged, never marked
    PRUEF(abstand(p.l, p.sl[1], K, E) < 1e-6 && spitze(p.sl[1], K, E) > 0.2);
    for (char c : p.da[0]) PRUEF(!c);
    PRUEF(!p.angefasst);
  }
  // S3 mute of track 1, and solo of track 2 (track 1 is the other one then)
  for (int fall = 0; fall < 2; ++fall) {
    TR(t)
    Bank bk;
    cdj::ArrStromSenke se(t.arr, bk.q);
    t.arr.setze_senke_strom(&se);
    t.laden(snap(STROM, true));
    t.arr.start(0.0, 0, false, 0, V, 256, t.k);
    const int r = reg(t, fall == 0 ? "spur/1/mute" : "spur/2/solo");
    const int64_t M0 = K + 10 * BL, M1 = K + 25 * BL;
    Paare p = lauf(t, bk.q, Lage{}, E, [&](int64_t st) {
      if (st == M0) t.arr.setze_sofort(r, 1.0f);
      if (st == M1) t.arr.setze_sofort(r, 0.0f);
    });
    double d = abstand(p.l, p.sl[0], K, E);
    const double tief = spitze(p.sl[0], M0 + 480 + BL, M1);
    const double davor = spitze(p.sl[0], K, M0), danach = spitze(p.sl[1], M1 + 480 + BL, E);
    std::printf("S3.%d: share vs dry over the whole run %.3g; peak before the %s %.3f, muted %.3g, after %.3f\n", fall, d, fall == 0 ? "mute" : "solo", davor, tief, danach);
    PRUEF(d < 1e-6);
    PRUEF(davor > 0.2 && danach > 0.2);
    PRUEF(tief == 0.0);                                       // exactly 0 after the 480 sample fade
    PRUEF(spitze(p.sl[0], M0 + 5, M0 + 240) > 0.0 && spitze(p.sl[0], M0 + 5, M0 + 240) < davor);   // a fade, not a cut
  }
  // S4 group fader -6 dB, muted group, nested groups
  for (int fall = 0; fall < 3; ++fall) {   // 0: group fader -6, 1: group mute in the middle, 2: nested, inner fader -6 and outer fader -3
    TR(t)
    Bank bk;
    cdj::ArrStromSenke se(t.arr, bk.q);
    t.arr.setze_senke_strom(&se);
    if (fall == 0) t.arr.setze_sofort(reg(t, "grp/1/fader"), -6.0f);
    if (fall == 2) {
      t.arr.setze_sofort(reg(t, "grp/2/fader"), -6.0f);
      t.arr.setze_sofort(reg(t, "grp/1/fader"), -3.0f);
    }
    t.laden(snap(STROM, false, fall == 2));
    t.arr.start(0.0, 0, false, 0, V, 256, t.k);
    const int gm = reg(t, "grp/1/mute");
    const int64_t M0 = K + 10 * BL, M1 = K + 25 * BL;
    Paare p = lauf(t, bk.q, Lage{}, E, [&](int64_t st) {
      if (fall != 1) return;
      if (st == M0) t.arr.setze_sofort(gm, 1.0f);
      if (st == M1) t.arr.setze_sofort(gm, 0.0f);
    });
    const double d = abstand(p.l, p.sl[0], K, E), d1 = abstand(p.l, p.sl[1], K, E);
    const double faktor = fall == 0 ? std::pow(10.0, -6.0 / 20.0) : fall == 2 ? std::pow(10.0, -9.0 / 20.0) : 1.0;
    const double soll = faktor * MITTE * 0.4;
    std::printf("S4.%d: share vs dry %.3g / %.3g, peak %.4f (expected about %.4f)\n", fall, d, d1, spitze(p.sl[0], K, E), soll);
    PRUEF(d < 1e-6 && d1 < 1e-6);
    PRUEF(fall == 1 || std::fabs(spitze(p.sl[0], K, E) - soll) < 2e-3);
    if (fall == 1) {
      PRUEF(spitze(p.sl[0], M0 + 480 + BL, M1) == 0.0 && spitze(p.sl[1], M0 + 480 + BL, M1) == 0.0);   // nothing of the muted group's share
      PRUEF(spitze(p.sl[0], M1 + 480 + BL, E) > 0.2);
    }
    PRUEF(!p.angefasst);
  }
  // S5 no send flag: pairs untouched, the dry bit-identical to a run that never hands the pairs
  {
    TR(a)
    Bank ba;
    cdj::ArrStromSenke sa(a.arr, ba.q);
    a.arr.setze_senke_strom(&sa);
    a.laden(snap(STROM));
    a.arr.start(0.0, 0, false, 0, V, 256, a.k);
    Lage ohne;
    ohne.sende[0] = ohne.sende[1] = false;
    Paare pa = lauf(a, ba.q, ohne, E, nichts);
    TR(b)
    Bank bb;
    cdj::ArrStromSenke sb(b.arr, bb.q);
    b.arr.setze_senke_strom(&sb);
    b.laden(snap(STROM));
    b.arr.start(0.0, 0, false, 0, V, 256, b.k);
    Lage nie = ohne;
    nie.paare = false;
    Paare pb = lauf(b, bb.q, nie, E, nichts);
    PRUEF(pa.l.size() == pb.l.size() && std::memcmp(pa.l.data(), pb.l.data(), pa.l.size() * sizeof(float)) == 0);
    PRUEF(std::memcmp(pa.r.data(), pb.r.data(), pa.r.size() * sizeof(float)) == 0);
    PRUEF(spitze(pa.l, K, E) > 0.25);
    PRUEF(!pa.angefasst);
    for (int s = 0; s < 2; ++s) for (char c : pa.da[s]) PRUEF(!c);
    // and with the share on and the pairs handed, the dry is still the same bits (the share is additive on its own pair)
    TR(c)
    Bank bc;
    cdj::ArrStromSenke sc(c.arr, bc.q);
    c.arr.setze_senke_strom(&sc);
    c.laden(snap(STROM));
    c.arr.start(0.0, 0, false, 0, V, 256, c.k);
    Paare pc = lauf(c, bc.q, Lage{}, E, nichts);
    PRUEF(std::memcmp(pa.l.data(), pc.l.data(), pa.l.size() * sizeof(float)) == 0);
    PRUEF(std::memcmp(pa.r.data(), pc.r.data(), pa.r.size() * sizeof(float)) == 0);
    std::printf("S5: no send flag: pairs untouched, dry bit-identical to a run without the pairs and to a run with the share on\n");
  }
  // S6 dropped shares
  {
    struct Fall { const char* name; Lage lg; int strom; bool dj; int ausgang; bool track; };
    Lage nopaare;
    nopaare.paare = false;
    Lage andere;
    andere.fluss = 7;   // the share sits on stream 7, the track reads stream 5
    const Fall faelle[] = {
        {"no pairs handed", nopaare, STROM, true, 1, true},
        {"share on another stream", andere, STROM, true, 1, true},
        {"track not leading into a DJ channel", Lage{}, STROM, false, 1, true},
        {"track on the master", Lage{}, STROM, true, 0, true},
        {"no strom track", Lage{}, STROM, true, 1, false},
    };
    for (const Fall& f : faelle) {
      TR(t)
      Bank bk;
      cdj::ArrStromSenke se(t.arr, bk.q);
      t.arr.setze_senke_strom(&se);
      if (f.track) {
        t.laden(snap(f.strom, false, false, f.dj, f.ausgang));
      } else {
        Bau b(1);
        b.spur(1, ArrArt::audio);   // an audio track without clips: no strom track exists
        cdj::ArrSnapshot* s = b.fertig();
        s->live = true;
        t.laden(s);
      }
      t.arr.start(0.0, 0, false, 0, V, 256, t.k);
      Paare p = lauf(t, bk.q, f.lg, E, nichts);
      for (int s = 0; s < 2; ++s) PRUEF(spitze(p.sl[s], 0, E) == 0.0 && spitze(p.sr[s], 0, E) == 0.0);
      std::printf("S6: %s: share dropped (pairs untouched %s), dry peak %.3f\n", f.name, p.angefasst ? "NO" : "yes", spitze(p.l, K, E));
      PRUEF(!p.angefasst);
      for (int s = 0; s < 2; ++s) for (char c : p.da[s]) PRUEF(!c);
      if (f.track && f.dj && f.ausgang == 1 && f.lg.fluss == STROM) PRUEF(spitze(p.l, K, E) > 0.25);   // the dry still plays
    }
  }
  // S7 the sink
  {
    TR(t)
    Bank bk;
    cdj::ArrStromSenke se(t.arr, bk.q);
    t.arr.setze_senke_strom(&se);
    t.laden(snap(STROM));
    bk.q.snd.da[1][STROM - 1] = true;
    PRUEF(se.send(0, 0, 0) == nullptr);                                   // send 0 has no flag
    PRUEF(se.send(0, 1, 0) == bk.q.snd.l[1][STROM - 1]);
    PRUEF(se.send(0, 1, 1) == bk.q.snd.r[1][STROM - 1]);
    PRUEF(se.send(0, 2, 0) == nullptr && se.send(0, -1, 0) == nullptr);   // no such send
    PRUEF(se.send(1, 1, 0) == nullptr && se.send(-1, 1, 0) == nullptr && se.send(99, 1, 0) == nullptr);   // no strom track on that slot
    std::printf("S7: sink send(): pointers while flagged, nullptr otherwise\n");
  }
  std::puts("test_arr_rack_send_spur: ok");
  PRUEF_ENDE();
}
