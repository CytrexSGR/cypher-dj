// Role offset (Arrangement versatz, samples) at the loop seam. Regression for the verifier probes of feat humanize-rosa.
//   A  loop 0..4, plain track, notes right before the seam (3.9, 3.99, 3.9999) and on the grid (0, 1): with a late offset (d > 0) the window of the block
//      after the wrap reaches back over the seam, so no note is lost or doubled, for every block size and sink lead
//   B  the same with a groove stage (swing 66, Humanise 10 ms): the shifted pairs keep the offset a constant shift
//   C  an early offset (d < 0) is unchanged: the first hit of the transport entry is clamped to the entry sample (no stage) and is never lost
//   D  the first hit under swing is not lost either; it plays at the entry sample or after it (the stage moves it by its groove), never before
//   E  the callback of a late and an early track with a groove stage over four loop passes: no allocation, free, lock or sleep (the extra pass step of the window)
// Reference of A and B: the run with d = 0. Every ON of it must appear exactly once at ziel0 + d (a note that would fall before the entry plays at the entry sample).
// 128 BPM, 48 kHz: one beat = 22500 samples, the loop is 90000 samples long.
// Call: test_arr_versatz_naht
#include <algorithm>
#include <cstdio>
#include <map>
#include <string>
#include <vector>

#include "arr_build.h"
#include "check.h"
#include "alloc_intercept.h"   // last: replaces malloc and relatives. Exactly one translation unit per program includes it.

using namespace arrtest;
using cdj::ArrArt;

namespace {

struct Cfg {
  int n = 256;
  int64_t v = 0;   // sink lead (a host sink when > 0)
  int d = 0;       // offset in samples
  bool groove = false;
  int swing = 50;
  int hum_ms = 0;
  int64_t bis = 0;
  std::vector<std::pair<double, int>> notes;   // beat, pitch
};

struct Res {
  std::vector<PruefSenke::Ev> on;
  int64_t start_s = -1;
};

Res lauf(const Cfg& c) {
  Treiber t;
  t.n = c.n;
  PruefSenke rb(c.v);
  t.senken.push_back(&rb);
  if (c.v > 0) t.arr.setze_senke_wirt(1, &rb);
  else t.arr.setze_senke_intern(&rb);
  Bau b;
  b.spur(1, c.v > 0 ? ArrArt::wirt : ArrArt::intern, c.v > 0 ? 1 : 0);
  int i = 0;
  for (auto& [beat, ton] : c.notes) b.note(1, ("n/" + std::to_string(i++)).c_str(), beat, 0.25, ton, 100);
  if (c.groove) {
    cdj::ArrMidiParam p;
    p.an = true;
    p.groove = true;
    p.swing = static_cast<uint8_t>(c.swing);
    p.groove_raster = 0.25;
    p.humanise = static_cast<uint16_t>(c.hum_ms * 48);
    p.saat = 1;
    b.midi(1, p);
  }
  cdj::ArrSnapshot* s = b.fertig();
  s->spur[0].versatz = c.d;
  t.laden(s);
  t.arr.loop(true, 0.0, 4.0, 0, t.k);
  t.arr.start(0.0, 2, false, t.s, c.v, c.n, t.k);
  t.lauf(c.bis);
  Res r;
  for (auto& e : rb.ons()) r.on.push_back(e);
  r.start_s = rb.start_ev.empty() ? -1 : rb.start_ev[0].second;
  return r;
}

// returns the number of differences between the d run and the d = 0 run shifted by d
int vergleiche(const char* name, const Cfg& c, bool klemme_pruefen) {
  Cfg c0 = c;
  c0.d = 0;
  const Res a = lauf(c0), b = lauf(c);
  const int64_t cut = c.bis - 4000;   // the last hits depend on where the run ends
  std::map<int, std::vector<int64_t>> ma, mb;
  for (auto& e : a.on)
    if (e.ziel < cut && (klemme_pruefen || e.ziel >= a.start_s + 4000)) ma[e.ton].push_back(e.ziel);
  for (auto& e : b.on)
    if (e.ziel - c.d < cut && (klemme_pruefen || e.ziel >= a.start_s + 4000 + std::min(c.d, 0))) mb[e.ton].push_back(e.ziel);
  int bad = 0;
  for (auto& [ton, va] : ma) {
    auto& vb = mb[ton];
    std::sort(va.begin(), va.end());
    std::sort(vb.begin(), vb.end());
    if (!klemme_pruefen) {   // groove run: a hit the clamp may have moved is not compared (D); the rest must be there once, shifted by d
      std::vector<int64_t> soll;
      for (int64_t z : va) soll.push_back(z + c.d);
      for (int64_t z : soll)
        if (std::count(vb.begin(), vb.end(), z) != 1) {
          if (bad < 5) std::printf("  [%s] ton %d: expected one hit at %lld, found %ld\n", name, ton, (long long)z, (long)std::count(vb.begin(), vb.end(), z));
          ++bad;
        }
      continue;
    }
    for (size_t j = 0; j < va.size(); ++j) {
      int64_t soll = va[j] + c.d;
      if (soll < a.start_s) soll = a.start_s;
      if (j >= vb.size() || vb[j] != soll) {
        if (bad < 5) std::printf("  [%s] ton %d #%zu: d0 at %lld, expected %lld, got %lld\n", name, ton, j, (long long)va[j], (long long)soll, j < vb.size() ? (long long)vb[j] : -1LL);
        ++bad;
      }
    }
    if (vb.size() != va.size()) {
      std::printf("  [%s] ton %d: %zu hits at d = 0, %zu at d = %d\n", name, ton, va.size(), vb.size(), c.d);
      ++bad;
    }
  }
  return bad;
}

}  // namespace

int main() {
  const std::vector<std::pair<double, int>> noten = {{0.0, 50}, {1.0, 52}, {3.9, 53}, {3.99, 54}, {3.9999, 55}, {2.0, 56}};
  int bad_a = 0, lauefe = 0;
  for (int n : {64, 100, 256, 512, 1000})
    for (int64_t v : {0, 537})
      for (int d : {288, 2400, -144, -2400}) {
        Cfg c;
        c.n = n;
        c.v = v;
        c.d = d;
        c.bis = 5 * 90000 + 5000;
        c.notes = noten;
        const int bad = vergleiche("A plain", c, true);
        ++lauefe;
        if (bad) std::printf("A plain n=%d v=%lld d=%+d: %d differences\n", n, (long long)v, d, bad);
        bad_a += bad;
      }
  std::printf("A: %d runs, %d differences\n", lauefe, bad_a);
  PRUEF(bad_a == 0);

  // the verifier's counts: +288 samples, block 64: 3 hits of the note at beat 3.99 in three passes, not 1
  {
    Cfg c;
    c.n = 64;
    c.d = 288;
    c.bis = 4 * 90000 + 1000;
    c.notes = {{3.99, 54}};
    const Res r = lauf(c);
    std::printf("note 3.99, +288, block 64, three passes: %zu hits\n", r.on.size());
    PRUEF(r.on.size() == 3);
  }

  int bad_b = 0, lauefe_b = 0;
  for (int n : {64, 100, 256, 512, 1000})
    for (int d : {288, 2400, -144, -2400}) {
      Cfg c;
      c.n = n;
      c.d = d;
      c.groove = true;
      c.swing = 66;
      c.hum_ms = 10;
      c.bis = 5 * 90000 + 5000;
      c.notes = noten;
      c.notes.push_back({1.1, 70});
      const int bad = vergleiche("B groove", c, false);
      ++lauefe_b;
      if (bad) std::printf("B groove n=%d d=%+d: %d differences\n", n, d, bad);
      bad_b += bad;
    }
  std::printf("B: %d runs, %d differences\n", lauefe_b, bad_b);
  PRUEF(bad_b == 0);

  // C / D  first hit of the entry with an early offset: exactly on the entry sample without a stage, never lost and never before the entry under swing
  for (int d : {-144, -2400}) {
    Cfg c;
    c.d = d;
    c.bis = 150000;
    c.notes = {{0.0, 50}, {0.01, 51}};
    const Res r = lauf(c);
    int64_t z50 = -1;
    for (auto& e : r.on)
      if (e.ton == 50) z50 = e.ziel;
    std::printf("C no stage, d=%+d: first hit at %lld, entry %lld\n", d, (long long)z50, (long long)r.start_s);
    PRUEF(z50 == r.start_s);
    Cfg g = c;
    g.groove = true;
    g.swing = 66;
    const Res rg = lauf(g);
    int64_t zg = -1;
    for (auto& e : rg.on)
      if (e.ton == 50) zg = e.ziel;
    std::printf("D swing 66, d=%+d: first hit at %lld, entry %lld\n", d, (long long)zg, (long long)rg.start_s);
    PRUEF(zg >= rg.start_s && zg < rg.start_s + 2000);
  }

  // E  realtime: a late and an early track, groove stage, loop, 256-sample blocks
  {
    Treiber t;
    PruefSenke rb(0), w(537);
    t.arr.setze_senke_intern(&rb);
    t.arr.setze_senke_wirt(1, &w);
    Bau b;
    b.spur(1, ArrArt::intern).spur(2, ArrArt::wirt, 1);
    for (int i = 0; i < 16; ++i) {
      b.note(1, ("a/" + std::to_string(i)).c_str(), i * 0.25, 0.25, 40 + i);
      b.note(2, ("b/" + std::to_string(i)).c_str(), i * 0.25, 0.25, 40 + i);
    }
    b.note(1, "a/s", 3.99, 0.25, 70, 100).note(2, "b/s", 3.99, 0.25, 70, 100);
    cdj::ArrMidiParam p;
    p.an = true;
    p.groove = true;
    p.swing = 66;
    p.humanise = 480;
    p.rosa = true;
    b.midi(1, p);
    b.midi(2, p);
    cdj::ArrSnapshot* s = b.fertig();
    s->spur[0].versatz = -144;
    s->spur[1].versatz = 2400;
    t.arr.tausche(s, 0, t.k);
    t.arr.loop(true, 0.0, 4.0, 0, t.k);
    float buf[6][cdj::ARR_BLOCK];
    AbfangZahlen z;
    int64_t sm = 0;
    for (int blk = 0; blk < 3000; ++blk, sm += 256) {
      if (blk == 10) t.arr.start(0.0, 2, false, sm, 537, 256, t.k);
      for (auto& x : buf) std::fill(x, x + 256, 0.0f);
      rb.block_s0 = sm;
      w.block_s0 = sm;
      abfang_an();
      t.arr.block(t.k, sm, 256, buf[0], buf[1], buf[2], buf[3], buf[4], buf[5]);
      abfang_aus();
      z += abfang_zahlen();
    }
    std::printf("E realtime: alloc %ld free %ld locks %ld sleeps %ld, ons %zu/%zu\n", z.alloc, z.frei, z.sperren, z.schlafen, rb.ons().size(), w.ons().size());
    if (ALLOC_ABFANG_VERFUEGBAR) PRUEF(z.summe() == 0);
    PRUEF(rb.ons().size() > 100 && w.ons().size() > 100);
  }
  PRUEF_ENDE();
}
