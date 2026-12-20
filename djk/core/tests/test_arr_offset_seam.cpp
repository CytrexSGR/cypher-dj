// Role offset (Arrangement versatz, samples) at the loop seam. Regression for the verifier probes of feat humanize-rosa.
//   A  loop 0..4, plain track, notes right before the seam (3.9, 3.99, 3.9999) and on the grid (0, 1): with a late offset (d > 0) the window of the block
//      after the wrap reaches back over the seam, so no note is lost or doubled, for every block size and sink lead
//   B  the same with a groove stage (swing 66, Humanise 10 ms): the shifted pairs keep the offset a constant shift
//   C  an early offset (d < 0) is unchanged: the first hit of the transport entry is clamped to the entry sample (no stage) and is never lost
//   D  the first hit under swing is not lost either; a note on a pair start plays exactly at the entry sample (the stage works on its place before the clamp)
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
  bool arp = false;      // t_3a80f636: an arpeggio stage (up, 1/16 grid) instead of a groove stage; notes then are held for `laenge` beats
  double laenge = 0.25;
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
  for (auto& [beat, ton] : c.notes) b.note(1, ("n/" + std::to_string(i++)).c_str(), beat, c.laenge, ton, 100);
  if (c.groove || c.arp) {
    cdj::ArrMidiParam p;
    p.an = true;
    p.arp = c.arp;
    p.sync = true;
    p.rate_beats = 0.25;
    p.groove = c.groove;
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

  // C / D  first hit of the entry with an early offset: exactly on the entry sample without a stage and under swing (a note on a pair start)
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
    PRUEF(zg == rg.start_s);   // the swing warp works on the place before the clamp (frueh): a note on the pair start is not stretched behind the entry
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

  // ---- t_3a80f636 (core part): bend / pegel events (fx_fenster) and arp grid points (stufe_raster) honour the role offset, exactly like the notes
  // F  bend + pegel events: every event of the d = 0 run arrives once at ziel0 + d (same value, same glide in samples), over loop passes, for every block size and sink lead
  {
    struct FxRes {
      int64_t ziel;
      bool pegel;
      float wert;
      int64_t gleit;
    };
    auto fx_lauf = [&](int n, int64_t v, int d, int64_t bis, int64_t& start_s) {
      struct S : PruefSenke {
        std::vector<FxRes> fe;
        using PruefSenke::PruefSenke;
        void fx(int, int64_t ziel, bool pegel, float wert, int64_t gleit) noexcept override { fe.push_back({ziel, pegel, wert, gleit}); }
      };
      Treiber t;
      t.n = n;
      S rb(v);
      t.senken.push_back(&rb);
      if (v > 0) t.arr.setze_senke_wirt(1, &rb);
      else t.arr.setze_senke_intern(&rb);
      Bau b;
      b.spur(1, v > 0 ? ArrArt::wirt : ArrArt::intern, v > 0 ? 1 : 0).note(1, "n/0", 0.0, 0.25, 50, 100);
      b.fx(1, {{0.5, 2.0f, 0.0f}, {1.5, -3.0f, 0.5f}, {2.5, 1.0f, 0.0f}, {3.9, 5.0f, 0.0f}, {3.99, 6.0f, 0.25f}}, {{1.0, 0.5f, 0.0f}, {2.2, 0.8f, 1.0f}, {3.95, 0.25f, 0.0f}});
      cdj::ArrSnapshot* sn = b.fertig();
      sn->spur[0].versatz = d;
      t.laden(sn);
      t.arr.loop(true, 0.0, 4.0, 0, t.k);
      t.arr.start(0.0, 2, false, t.s, v, n, t.k);
      t.lauf(bis);
      start_s = rb.start_ev.empty() ? -1 : rb.start_ev[0].second;
      return rb.fe;
    };
    int bad = 0, runs = 0;
    for (int n : {100, 512})
      for (int64_t v : {0, 537}) {
        int64_t st0 = -1;
        const int64_t bis = 5 * 90000 + 5000;
        const auto a = fx_lauf(n, v, 0, bis, st0);   // the reference, d = 0
        for (int d : {288, 2400, -144, -2400}) {
          int64_t st1 = -1;
          const auto b = fx_lauf(n, v, d, bis, st1);
          const int64_t cut = bis - 4000;
          int local = 0;
          for (const FxRes& e : a) {
            if (e.ziel < st0 + 4000 + std::max(0, -d) || e.ziel >= cut) continue;   // the entry and the end of the run depend on the offset
            int found = 0;
            for (const FxRes& x : b) found += x.ziel == e.ziel + d && x.pegel == e.pegel && x.wert == e.wert && x.gleit == e.gleit;
            if (found != 1) {
              if (local < 3) std::printf("  [F] n=%d v=%lld d=%+d: event at %lld (%s %.2f gleit %lld) found %d times at %lld\n", n, (long long)v, d, (long long)e.ziel, e.pegel ? "pegel" : "bend", e.wert, (long long)e.gleit, found, (long long)(e.ziel + d));
              ++local;
            }
          }
          ++runs;
          bad += local;
        }
      }
    std::printf("F: %d runs, %d differences\n", runs, bad);
    PRUEF(bad == 0);
  }

  // G  arp grid (stufe_raster): the arpeggio of the d run is the d = 0 run shifted by d (late: the same notes; early: the same step times)
  {
    int bad = 0, runs = 0;
    for (int n : {100, 1000})
      for (int64_t v : {0, 537}) {
        Cfg c0;
        c0.n = n;
        c0.v = v;
        c0.arp = true;
        c0.laenge = 2.0;
        c0.bis = 5 * 90000 + 5000;
        c0.notes = {{0.0, 60}, {0.0, 64}, {2.0, 67}};
        const Res a = lauf(c0);   // the reference, d = 0
        for (int d : {288, 2400, -144, -2400}) {
          Cfg c = c0;
          c.d = d;
          const Res b = lauf(c);
          const int64_t cut = c.bis - 4000;
          int local = 0;
          for (auto& e : a.on) {
            if (e.ziel < a.start_s + 4000 + std::max(0, -d) || e.ziel >= cut) continue;
            int found = 0;
            for (auto& x : b.on) found += x.ziel == e.ziel + d && (d < 0 || x.ton == e.ton);   // early: the step before the entry plays nothing, the pattern starts at the first audible step (times only)
            if (found != 1) {
              if (local < 3) std::printf("  [G] n=%d v=%lld d=%+d: arp step ton %d at %lld found %d times at %lld\n", n, (long long)v, d, e.ton, (long long)e.ziel, found, (long long)(e.ziel + d));
              ++local;
            }
          }
          if (b.on.empty()) ++local;
          ++runs;
          bad += local;
        }
      }
    std::printf("G: %d runs, %d differences\n", runs, bad);
    PRUEF(bad == 0);
  }

  // H  a live offset change through a snapshot swap (later offset): every note plays exactly once, none twice. Plain swap at a block edge, and the planned swap of a sink with a lead
  // (vorschau: the sink plans from the pending snapshot before the swap sample)
  {
    int bad = 0, runs = 0;
    for (bool geplant : {false, true})
      for (int64_t v : {0, 537})
        for (int d2 : {2400, 6000}) {
          if (geplant && v == 0) continue;   // a sink without lead swaps at the swap sample itself, nothing is planned ahead
          Treiber t;
          t.n = 256;
          PruefSenke rb(v);
          t.senken.push_back(&rb);
          if (v > 0) t.arr.setze_senke_wirt(1, &rb);
          else t.arr.setze_senke_intern(&rb);
          auto baue = [&](int d) {
            Bau b;
            b.spur(1, v > 0 ? ArrArt::wirt : ArrArt::intern, v > 0 ? 1 : 0);
            for (int i = 0; i < 40; ++i) b.note(1, ("n/" + std::to_string(i)).c_str(), 1.0 + i * 0.25, 0.1, 30 + i, 100);
            cdj::ArrSnapshot* sn = b.fertig();
            sn->spur[0].versatz = d;
            return sn;
          };
          t.laden(baue(0));
          t.arr.start(0.0, 2, false, t.s, v, 256, t.k);
          const int64_t wechsel = 256 * 500;   // the swap sample, a block edge: the entry is at the first bar line (sample 90000), so about 1.7 beats into the notes
          t.lauf(wechsel - 1024);
          cdj::ArrSnapshot* neu = baue(d2);
          if (geplant) t.arr.vorschau(neu, wechsel);
          t.lauf(wechsel);
          if (geplant) t.arr.vorschau(nullptr, 0);
          t.laden(neu);
          t.lauf(wechsel + 14 * SPB);
          std::map<int, int> zahl;
          for (auto& e : rb.ons()) ++zahl[e.ton];
          int local = 0;
          for (int i = 0; i < 40; ++i) {
            if (zahl[30 + i] != 1) {
              if (local < 3) std::printf("  [H] geplant=%d v=%lld d2=%d: ton %d played %d times\n", geplant, (long long)v, d2, 30 + i, zahl[30 + i]);
              ++local;
            }
          }
          ++runs;
          bad += local;
        }
    std::printf("H: %d runs, %d wrong note counts\n", runs, bad);
    PRUEF(bad == 0);
  }
  PRUEF_ENDE();
}
