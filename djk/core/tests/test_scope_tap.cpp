// Live tap (INTERFACES 6.6) at the writer and at the module Arrangement: the scope ring (selection, wrap, gone), every point kind inside the
// arrangement against the same signal reached another way, a switching selection that changes no output sample, and the cost per block.
// Sines from arr_build.h, never a deck. The pipeline through the kern and the net is test_kern_scope.
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <memory>
#include <vector>

#include "arr_build.h"
#include "cypherdj/eq.h"
#include "cypherdj/scope_tap.h"
#include "check.h"

using namespace arrtest;
using cdj::ArrArt;
using cdj::ArrInsArt;
using cdj::ArrStufe;
using cdj::ScopePoint;
using cdj::ScopeTap;

namespace {

struct Ring {
  cdj_scope_head* h = static_cast<cdj_scope_head*>(std::aligned_alloc(64, CDJ_SCOPE_BYTES));
  Ring() { cdj_scope_init(h); }
  ~Ring() { std::free(h); }
  cdj_scope_slot* slot(int s) const { return cdj_scope_slot_of(h, static_cast<unsigned>(s)); }
  // frames [von, von + n) of channel c of slot s
  std::vector<float> lies(int s, int c, uint64_t von, size_t n) const {
    std::vector<float> v(n);
    const float* d = cdj_scope_data(h, static_cast<unsigned>(s), static_cast<unsigned>(c));
    for (size_t i = 0; i < n; ++i) v[i] = d[(von + i) % CDJ_SCOPE_CAP];
    return v;
  }
};

ScopePoint punkt(int kind, int nr, int point, int art = 0) {
  ScopePoint p;
  p.kind = kind;
  p.nr = nr;
  p.point = point;
  p.art = art;
  if (kind == CDJ_SCOPE_STAGE) p.stage = cdj::ins_global(static_cast<ArrInsArt>(art), nr - 1);
  return p;
}

int reg(Treiber& t, const char* pfad) {
  const int r = t.tab.suche(pfad);
  if (r < 0) std::fprintf(stderr, "no row %s\n", pfad);
  PRUEF(r >= 0);
  return r;
}
void setze(Treiber& t, const char* pfad, float w) { t.arr.setze_sofort(reg(t, pfad), w); }

// track 1 (sine) through an EQ into group 1; track 2 (sine) to the PM with a send into return 1 (dry); track 5 empty
cdj::ArrSnapshot* szene(const cdj::ArrAudio* a, const cdj::ArrAudio* b2) {
  Bau b;
  b.spur(1, ArrArt::audio).clip(1, "c1", 0.0, 40.0, a).ausgang(1, 1);
  b.spur(2, ArrArt::audio).clip(2, "c2", 0.0, 40.0, b2);
  b.kette(1, {ArrStufe{ArrInsArt::eq, 0}});
  cdj::ArrSnapshot* s = b.fertig();
  s->ret_da[0] = true;
  cdj::arr_pdc_rechnen(*s);
  return s;
}

struct Lauf {
  std::unique_ptr<Treiber> tp = std::make_unique<Treiber>();
  Treiber& t = *tp;
  Ring ring;
  std::unique_ptr<ScopeTap> tap = std::make_unique<ScopeTap>();
  std::unique_ptr<Audio> a1 = Audio::sinus(400000, 220.0, 0.4f), a2 = Audio::sinus(400000, 330.0, 0.3f);
  Lauf() {
    t.laden(szene(&a1->a, &a2->a));
    setze(t, "ret/1/hall/an", 0.0f);
    setze(t, "spur/2/send/1", 0.0f);
    setze(t, "spur/2/fader", -6.020599913f);
    setze(t, "grp/1/fader", -6.020599913f);
    tap->attach(ring.h);
    t.arr.set_scope(tap.get());
    PRUEF(t.arr.start(0.0, 0, false, 0, 0, t.n, t.k));
  }
  // two points, run, then the newest n frames of both slots (left channel) with their state
  struct Ergebnis { std::vector<float> a, b; int sa, sb; };
  Ergebnis fahr(const ScopePoint& p0, const ScopePoint& p1, int64_t bis, size_t n = 4096) {
    tap->select(0, p0);
    tap->select(1, p1);
    t.lauf(bis);
    Ergebnis e;
    const uint64_t w0 = cdj_lade(&ring.slot(0)->w), w1 = cdj_lade(&ring.slot(1)->w);
    e.a = ring.lies(0, 0, w0 - n, n);
    e.b = ring.lies(1, 0, w1 - n, n);
    e.sa = ring.slot(0)->state;
    e.sb = ring.slot(1)->state;
    return e;
  }
};

double spitze(const std::vector<float>& x) {
  double m = 0.0;
  for (float v : x) m = std::max(m, static_cast<double>(std::fabs(v)));
  return m;
}
// largest |a[i] - g * b[i - versatz]|
double abstand(const std::vector<float>& a, const std::vector<float>& b, float g = 1.0f, int versatz = 0) {
  double m = 0.0;
  for (size_t i = static_cast<size_t>(versatz); i < a.size(); ++i)
    m = std::max(m, static_cast<double>(std::fabs(a[i] - g * b[i - static_cast<size_t>(versatz)])));
  return m;
}

}  // namespace

int main() {
  {  // 1 the writer: selection fields, since, the same selection keeps it, wrap, gone and off
    Ring ring;
    auto tap = std::make_unique<ScopeTap>();
    tap->attach(ring.h);
    PRUEF(!tap->active() && !tap->arrangement());
    std::vector<float> l(1000), r(1000);
    for (int i = 0; i < 1000; ++i) l[i] = static_cast<float>(i), r[i] = -static_cast<float>(i);
    tap->write(0, l.data(), r.data(), 1000, true);   // nothing selected: nothing written
    PRUEF(cdj_lade(&ring.slot(0)->w) == 0);
    tap->select(0, punkt(CDJ_SCOPE_PLACE, 3, 0));
    PRUEF(tap->active() && !tap->arrangement());
    PRUEF(ring.slot(0)->kind == CDJ_SCOPE_PLACE && ring.slot(0)->nr == 3 && (cdj_lade(&ring.slot(0)->gen) & 1u) == 0 && ring.slot(0)->since == 0);
    for (int i = 0; i < 40; ++i) tap->write(0, l.data(), r.data(), 1000, true);   // 40000 frames: the ring of 32768 wrapped
    PRUEF(cdj_lade(&ring.slot(0)->w) == 40000 && ring.slot(0)->state == CDJ_SCOPE_STATE_LIVE);
    const auto letzte = ring.lies(0, 1, 39000, 1000);
    PRUEF(letzte == r);
    const uint64_t gen = cdj_lade(&ring.slot(0)->gen);
    tap->select(0, punkt(CDJ_SCOPE_PLACE, 3, 0));
    PRUEF(cdj_lade(&ring.slot(0)->gen) == gen && ring.slot(0)->since == 0);   // the same point again: nothing moves
    tap->select(0, punkt(CDJ_SCOPE_PLACE, 4, 0));
    PRUEF(cdj_lade(&ring.slot(0)->gen) > gen && ring.slot(0)->since == 40000 && ring.slot(0)->state == CDJ_SCOPE_STATE_OFF);
    tap->write(0, l.data(), r.data(), 1000, false);   // gone: zeros, and the slot says so
    PRUEF(ring.slot(0)->state == CDJ_SCOPE_STATE_GONE && spitze(ring.lies(0, 0, 40000, 1000)) == 0.0);
    tap->select(0, ScopePoint{});
    PRUEF(!tap->active() && ring.slot(0)->kind == CDJ_SCOPE_OFF && ring.slot(0)->state == CDJ_SCOPE_STATE_OFF);
    tap->write(0, l.data(), r.data(), 1000, true);
    PRUEF(cdj_lade(&ring.slot(0)->w) == 41000);
  }

  const int L_EQ = cdj::EqNativ().latenz();

  {  // 2 track pre and post, and the two sides of an insert stage (the flat EQ delays by its latency, nothing else)
    Lauf x;
    auto e = x.fahr(punkt(CDJ_SCOPE_TRACK, 2, 0), punkt(CDJ_SCOPE_TRACK, 2, 1), 48000);
    std::printf("2: track 2 pre peak %.4f, post peak %.4f, post - 0.5 pre %.3g\n", spitze(e.a), spitze(e.b), abstand(e.b, e.a, 0.5f));
    PRUEF(e.sa == CDJ_SCOPE_STATE_LIVE && e.sb == CDJ_SCOPE_STATE_LIVE);
    PRUEF_NAH(spitze(e.a), 0.3, 1e-3);
    PRUEF(abstand(e.b, e.a, 0.5f, L_EQ) < 1e-6);   // post: fader -6 dB, and aligned with the latency of the EQ on track 1 (delay compensation)
    auto f = x.fahr(punkt(CDJ_SCOPE_STAGE, 1, 0, 2), punkt(CDJ_SCOPE_STAGE, 1, 1, 2), 96000);
    std::printf("2: eq in peak %.4f, out - in delayed by %d: %.3g\n", spitze(f.a), L_EQ, abstand(f.b, f.a, 1.0f, L_EQ));
    PRUEF_NAH(spitze(f.a), 0.4, 1e-3);
    PRUEF(abstand(f.b, f.a, 1.0f, L_EQ) < 1e-3);
    auto g = x.fahr(punkt(CDJ_SCOPE_TRACK, 1, 0), punkt(CDJ_SCOPE_TRACK, 1, 1), 144000);
    PRUEF_NAH(spitze(g.a), 0.4, 1e-3);                      // in front of the chain
    PRUEF(abstand(g.b, g.a, 1.0f, L_EQ) < 1e-3);            // behind it: chain latency, fader at 0 dB
  }

  {  // 3 group and return
    Lauf x;
    auto e = x.fahr(punkt(CDJ_SCOPE_GROUP, 1, 0), punkt(CDJ_SCOPE_GROUP, 1, 1), 48000);
    std::printf("3: group pre peak %.4f, post - 0.5 pre %.3g\n", spitze(e.a), abstand(e.b, e.a, 0.5f));
    PRUEF_NAH(spitze(e.a), 0.4, 1e-3);
    PRUEF(abstand(e.b, e.a, 0.5f) < 1e-6);
    auto f = x.fahr(punkt(CDJ_SCOPE_RETURN, 1, 0), punkt(CDJ_SCOPE_RETURN, 1, 1), 96000);
    std::printf("3: return pre peak %.4f, post peak %.4f\n", spitze(f.a), spitze(f.b));
    PRUEF_NAH(spitze(f.a), 0.15, 1e-3);                     // track 2 post (0.3 at -6 dB) at send 0 dB
    PRUEF(abstand(f.b, f.a) < 1e-6 && f.sa == CDJ_SCOPE_STATE_LIVE);
  }

  {  // 4 production master: in front of its chain the sum, behind it exactly pm_l()
    Lauf x;
    setze(x.t, "pm/fader", -6.020599913f);
    auto e = x.fahr(punkt(CDJ_SCOPE_PM, 1, 0), punkt(CDJ_SCOPE_PM, 1, 1), 48000);
    PRUEF(spitze(e.a) > 0.1 && abstand(e.b, e.a, 0.5f) < 1e-6);
    const std::vector<float> pm(x.t.pml.end() - 4096, x.t.pml.end());
    PRUEF(abstand(e.b, pm) == 0.0);
  }

  {  // 5 a point that does not exist is silent and says so: empty track, free stage, unused group, missing return
    Lauf x;
    auto e = x.fahr(punkt(CDJ_SCOPE_TRACK, 5, 1), punkt(CDJ_SCOPE_STAGE, 9, 1, 1), 24000);
    PRUEF(e.sa == CDJ_SCOPE_STATE_GONE && e.sb == CDJ_SCOPE_STATE_GONE && spitze(e.a) == 0.0 && spitze(e.b) == 0.0);
    auto f = x.fahr(punkt(CDJ_SCOPE_GROUP, 3, 1), punkt(CDJ_SCOPE_RETURN, 3, 1), 48000);
    PRUEF(f.sa == CDJ_SCOPE_STATE_GONE && f.sb == CDJ_SCOPE_STATE_GONE && spitze(f.a) == 0.0 && spitze(f.b) == 0.0);
    // the track is deleted while it is tapped: the slot turns gone, the ring goes on in silence
    auto g = x.fahr(punkt(CDJ_SCOPE_TRACK, 2, 1), punkt(CDJ_SCOPE_STAGE, 1, 0, 2), 72000);
    PRUEF(g.sa == CDJ_SCOPE_STATE_LIVE && spitze(g.a) > 0.1);
    x.t.laden(new cdj::ArrSnapshot());
    const uint64_t w = cdj_lade(&x.ring.slot(0)->w);
    x.t.lauf(96000);
    std::printf("5: after the delete: state %d/%d, w +%llu, peak %.3g\n", x.ring.slot(0)->state, x.ring.slot(1)->state,
                static_cast<unsigned long long>(cdj_lade(&x.ring.slot(0)->w) - w), spitze(x.ring.lies(0, 0, cdj_lade(&x.ring.slot(0)->w) - 2048, 2048)));
    PRUEF(x.ring.slot(0)->state == CDJ_SCOPE_STATE_GONE && cdj_lade(&x.ring.slot(0)->w) > w);
    PRUEF(spitze(x.ring.lies(0, 0, cdj_lade(&x.ring.slot(0)->w) - 2048, 2048)) == 0.0);
  }

  {  // 6 the tap only reads: a run that switches through every kind of point is bit-equal to a run without a tap
    Lauf ohne, mit;
    const ScopePoint alle[] = {punkt(CDJ_SCOPE_TRACK, 1, 0), punkt(CDJ_SCOPE_TRACK, 1, 1), punkt(CDJ_SCOPE_TRACK, 2, 0), punkt(CDJ_SCOPE_GROUP, 1, 0),
                               punkt(CDJ_SCOPE_GROUP, 1, 1), punkt(CDJ_SCOPE_RETURN, 1, 0), punkt(CDJ_SCOPE_RETURN, 1, 1), punkt(CDJ_SCOPE_PM, 1, 0),
                               punkt(CDJ_SCOPE_PM, 1, 1), punkt(CDJ_SCOPE_STAGE, 1, 0, 2), punkt(CDJ_SCOPE_STAGE, 1, 1, 2), ScopePoint{}};
    constexpr int N = static_cast<int>(sizeof(alle) / sizeof(alle[0]));
    for (int i = 0; i < 4 * N; ++i) {
      const int64_t bis = static_cast<int64_t>(i + 1) * 1024;
      mit.tap->select(0, alle[i % N]);
      mit.tap->select(1, alle[(i + 5) % N]);
      ohne.t.lauf(bis);
      mit.t.lauf(bis);
    }
    PRUEF(ohne.t.l.size() == mit.t.l.size() && spitze(ohne.t.l) > 0.1);
    PRUEF(!std::memcmp(ohne.t.l.data(), mit.t.l.data(), sizeof(float) * ohne.t.l.size()));
    PRUEF(!std::memcmp(ohne.t.r.data(), mit.t.r.data(), sizeof(float) * ohne.t.r.size()));
  }

  {  // 7 cost: the writer alone at the largest block with both slots (capture plus ring), and a whole arrangement block with and without
    Ring ring;
    auto tap = std::make_unique<ScopeTap>();
    tap->attach(ring.h);
    tap->select(0, punkt(CDJ_SCOPE_PM, 1, 0));
    tap->select(1, punkt(CDJ_SCOPE_PM, 1, 1));
    std::vector<float> l(cdj::SCOPE_BLOCK, 0.25f), r(cdj::SCOPE_BLOCK, -0.25f);
    auto ns_je = [](int runden, auto&& f) {
      std::vector<double> t(64);
      for (double& x : t) {
        const auto a = std::chrono::steady_clock::now();
        for (int i = 0; i < runden; ++i) f();
        x = std::chrono::duration<double, std::nano>(std::chrono::steady_clock::now() - a).count() / runden;
      }
      std::sort(t.begin(), t.end());
      return t[t.size() / 2];
    };
    for (int m : {128, 256, cdj::SCOPE_BLOCK}) {
      const double ns = ns_je(200, [&] {
        tap->begin_block();
        for (int s = 0; s < cdj::SCOPE_SLOTS; ++s) {
          tap->capture(s, l.data(), r.data(), m);
          tap->write(s, tap->left(s), tap->right(s), m, true);
        }
      });
      std::printf("7: cost of 2 taps, block %4d: %.0f ns (median)\n", m, ns);
      PRUEF(ns < 50000.0);
    }
    // the block of the arrangement alone (no vectors of the driver), without and with two taps, alternated so a change of the clock rate hits both
    Lauf x;
    x.t.lauf(48000);
    float b[6][cdj::ARR_BLOCK];
    auto block = [&] {
      for (auto& v : b) std::fill(v, v + x.t.n, 0.0f);
      x.t.arr.block(x.t.k, x.t.s, x.t.n, b[0], b[1], b[2], b[3], b[4], b[5]);
      x.t.s += x.t.n;
    };
    x.tap->select(0, punkt(CDJ_SCOPE_TRACK, 2, 1));
    x.tap->select(1, punkt(CDJ_SCOPE_STAGE, 1, 1, 2));
    std::vector<double> ohne, mit;
    for (int i = 0; i < 6; ++i) {
      x.t.arr.set_scope(nullptr);
      ohne.push_back(ns_je(4, block));
      x.t.arr.set_scope(x.tap.get());
      mit.push_back(ns_je(4, block));
    }
    std::sort(ohne.begin(), ohne.end());
    std::sort(mit.begin(), mit.end());
    std::printf("7: arrangement block of %d: %.0f ns without, %.0f ns with 2 taps (track post + behind a stage)\n", x.t.n, ohne[3], mit[3]);
  }
  PRUEF_ENDE();
}
