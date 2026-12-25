// Baukasten S20 (task 4): a Baukasten graph as the sink of an internal project track (arr_bk_sink.h).
//   1 the sink alone against the FFI called directly, bit-identical: knobs, takt, a transport start with a note from before (reset,
//     all notes off), events with offsets across block boundaries, a knob change in the middle of the run. Counter-check: other knob
//     values sound different.
//   2 transport start (RB rule A3): a restart while a note sounds gives, from the start block on, bit for bit the output of a fresh
//     instance that was idle until the same start.
//   3 knobs are fed in every block: k1 changed by a snapshot swap during a held note changes the level (the smoothed ramp ends at
//     the ratio of the knob values); the same run without the swap stays bit-identical to the one before the swap.
//   4 change of instance (another graph): the old tail fades out linearly over one block (the old output times (m-1-i)/m, step not
//     larger than inside the note before), then exact silence; nutzt() names the instance in use and lets the old one go.
//     Negative control: a new snapshot with the same instance changes nothing (bit-identical).
//   5 the track leaves the sink (becomes empty): the same fade, afterwards spielend() == 0 and nutzt() false; the track returns
//     in the same cycle (two swaps before one block): the old tail fades, the new note plays.
//   6 rest: with the transport standing and 1 s of exact silence the instance is reset and not computed (ruhend()); a running
//     transport never rests (long pause between two notes); a new start wakes it.
//   9 lane membership (parallel_faehig, leer; 7 and 8 are the knob cases below): a bk track without an instance, an empty slot, a track that left the
//     playback and out-of-range tracks are not lane-capable; a track whose snapshot gives it an instance is, also before a block took it over and while a
//     swap is pending (another instance, another generation, spur_weg; card t_7458afe1: the take-over and the fade are the slot's own work); leer: true
//     without an instance in use or to take over and for a rested instance with no event or start pending, false while anything is queued, due, in use or fading.
//  12 (wave 29 K2) the old instance of a swap is rendered with the beat and the tempo of the swap block: a delay bound to the tempo (takt 0.5 beat) in the instance that is
//     faded out sounds its echo at the time of the tempo of that block (140 BPM), bit for bit the FFI called directly with cypher_bk_takt of that block, and not the echo
//     of the tempo the instance had one block earlier (174 BPM).
//  13 (task 3.2, sleep during playback, switch on, transport running) an eligible graph after one note: once its hold of quiet samples has passed, cypher_bk_block is not
//     called any more, the bus is zero, schlafend() and geschlafen_bloecke() count it.
//  14 a note wakes it: the block of its event is computed whole, the onset sits at the note's offset in that block; the output is bit for bit the FFI called directly
//     with cypher_bk_schlaf_vorbei(slept samples) before that block (an LFO graph: without that call the output differs, so the slept time reaches the instance).
//  15 switch off: every block is computed, bit for bit the FFI called directly, nothing sleeps.
//  16 a graph that is not eligible (a quiet tone source reaches the output) keeps computing during playback.
//  17 a graph whose tail sits inside (a feedback delay at mix 0: the output is silent, the delay line is not) stays awake: the inner peak keeps it.
//  18 the stop-time rest takes everything below -140 dBFS as silence: the not-eligible graph of 16, whose output never reaches exact zero, rests after 1 s.
// Mutations: ARR_BK_VERSATZ_NULL (1), ARR_BK_OHNE_ZURUECKSETZEN (2), ARR_BK_REGLER_NUR_START (3), ARR_BK_WECHSEL_HART (4),
// ARR_BK_OHNE_AKTIV (4), ARR_BK_SCHLAF_OHNE_ZEIT (14), ARR_BK_SCHLAF_OHNE_INNEN (17), ARR_BK_RUHE_EXAKT_NULL (18).
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <string>
#include <tuple>
#include <vector>

#include "arr_build.h"
#include "bk_help.h"
#include "cypherdj/arr_bk_sink.h"
#include <cypherdj/dsp/denormal.h>
#include "check.h"

using namespace arrtest;
using cdj::ArrArt;

namespace {

std::vector<float> ffi_block(CypherBk* h, int n) {
  std::vector<float> l(static_cast<size_t>(n)), r(static_cast<size_t>(n));
  cypherdj::dsp::DenormalSchutz schutz;
  cypher_bk_block(h, l.data(), r.data(), static_cast<size_t>(n));
  return l;
}

double energie(const std::vector<float>& l, int64_t von, int64_t bis) {
  double e = 0.0;
  for (int64_t i = von; i < bis && i < static_cast<int64_t>(l.size()); ++i) e += static_cast<double>(l[i]) * l[i];
  return e;
}

// Case 1: the sink alone (track slot 2, index 1), blocks of 256. Start S = 1000 (block 768); a note from before the start at 100.
struct Fall1 {
  std::vector<float> senke, ref;
};
Fall1 fall1(float k1_start, float k1_spaeter) {
  Fall1 f;
  Treiber t;   // only holds the snapshot (arr.snapshot()); the module does not run here
  CypherBk* hs = bkt::neu(bkt::G_T);
  CypherBk* hr = bkt::neu(bkt::G_T);
  cdj::ArrSnapshot* a = Bau().spur(2, ArrArt::intern).fertig();
  bkt::spur(a, 2, hs, 1, {{"k1", k1_start}});
  t.laden(a);
  cdj::ArrBkSenke se(t.arr);
  const int64_t S = 1000;
  se.transport_start(1, S);
  float k1 = k1_start;
  for (int64_t s0 = 0; s0 < 256 * 48; s0 += 256) {
    if (s0 == 5120) {   // knob change in the middle of the run, same instance
      cdj::ArrSnapshot* b = Bau(2).spur(2, ArrArt::intern).fertig();
      bkt::spur(b, 2, hs, 1, {{"k1", k1_spaeter}});
      t.laden(b);
      k1 = k1_spaeter;
    }
    const double beat0 = static_cast<double>(s0) / SPB, bps = 128.0 / 60.0 / 48000.0;
    se.takt(beat0, bps);
    // events in the block that holds their target (the module does this at lead 0)
    if (s0 == 0) se.note(1, 100, 57, 100, true);
    if (s0 == 1024) se.note(1, 1300, 57, 100, true);
    if (s0 == 4096) {
      se.note(1, 4300, 57, 0, false);
      se.note(1, 4300, 64, 127, true);
    }
    if (s0 == 6912) se.note(1, 7000, 64, 0, false);
    std::vector<float> l(256, 0.0f), r(256, 0.0f);
    se.block(1, s0, 256, l.data(), r.data());
    f.senke.insert(f.senke.end(), l.begin(), l.end());
    // reference: the same FFI calls directly, in the same order
    const bool sofort = s0 == 0 || s0 == 768;
    for (int k = 1; k <= 32; ++k) {   // the sink reports all 32 knobs since the 32-knob widening (the others read 0.5)
      const float w = k == 1 ? k1 : 0.5f;
      if (sofort) cypher_bk_regler_sofort(hr, static_cast<uint32_t>(k), w);
      else cypher_bk_regler(hr, static_cast<uint32_t>(k), w);
    }
    cypher_bk_takt(hr, beat0, bps);
    if (s0 == 768) {
      cypher_bk_zuruecksetzen(hr);
      cypher_bk_alle_aus(hr, static_cast<uint32_t>(S - s0));
    }
    if (s0 == 0) cypher_bk_note_an(hr, 100, 57, 100.0f / 127.0f);
    if (s0 == 1024) cypher_bk_note_an(hr, 1300 - 1024, 57, 100.0f / 127.0f);
    if (s0 == 4096) {
      cypher_bk_note_aus(hr, 4300 - 4096, 57);
      cypher_bk_note_an(hr, 4300 - 4096, 64, 1.0f);
    }
    if (s0 == 6912) cypher_bk_note_aus(hr, 7000 - 6912, 64);
    std::vector<float> x = ffi_block(hr, 256);
    if (s0 == 512) {   // a start in the next block: the sink fades this block to 0 (6.28)
      for (int i = 0; i < 256; ++i) x[i] *= static_cast<float>(256 - 1 - i) / 256.0f;
    }
    f.ref.insert(f.ref.end(), x.begin(), x.end());
  }
  PRUEF(se.verloren() == 0);
  cypher_bk_frei(hs);
  cypher_bk_frei(hr);
  return f;
}

// Case 2: restart during a sounding note (X) against an idle instance with the same start (Y)
std::vector<float> fall2(bool vorleben, int64_t* einsatz) {
  Treiber t;
  CypherBk* h = bkt::neu(bkt::beispiel("juno-pad"));
  cdj::ArrBkSenke bk(t.arr);
  t.arr.setze_senke_intern(&bk);
  Bau b;
  b.spur(1, ArrArt::intern).note(1, "v/n1", 0.0, 1.5, 50, 127);   // the life before
  b.note(1, "a/n1", 8.0, 1.0, 57, 100);                            // the test note after the start at beat 8
  cdj::ArrSnapshot* s = b.fertig();
  bkt::spur(s, 1, h, 1, {{"k1", 0.4f}, {"k5", 0.7f}});
  t.laden(s);
  if (vorleben) t.arr.start(0.0, 0, false, t.s, 537, 256, t.k);
  t.lauf(SPB);   // the first note sounds (X) or the instance idles (Y); both reach the same sample
  const int64_t s_start = t.s;
  t.arr.start(8.0, 0, false, s_start, 537, 256, t.k);
  *einsatz = s_start + 537 + 256;
  t.lauf(s_start + 3 * SPB);
  cypher_bk_frei(h);   // the sink must not run again after this point
  return t.l;
}

// Case 4 and 5: a held note on track 1; at the swap block T the snapshot changes. art 0 no swap, 1 another instance (silent),
// 2 the same instance in a new snapshot, 3 the track becomes empty, 4 empty and back in the same cycle (new note after T)
struct Fall4 {
  std::vector<float> l;
  int64_t tausch = -1;
  bool nutzt_a_vor = false, nutzt_b_vor = false, nutzt_a_nach = true, nutzt_b_nach = false;
  int spielend_nach = -1;
  uint64_t verloren = 0;
};
Fall4 fall4(int art) {
  Fall4 f;
  Treiber t;
  CypherBk* ha = bkt::neu(bkt::G_T);
  CypherBk* hb = bkt::neu(bkt::G_T);
  cdj::ArrBkSenke bk(t.arr);
  t.arr.setze_senke_intern(&bk);
  auto projekt = [&](int64_t nr, CypherBk* h, uint64_t gen, double beat2) {
    Bau b(nr);
    b.spur(1, ArrArt::intern).note(1, "v/n1", 0.0, 4.0, 57, 127);
    if (beat2 > 0.0) b.note(1, "v/n2", beat2, 1.0, 62, 127);   // a second note
    cdj::ArrSnapshot* s = b.fertig();
    bkt::spur(s, 1, h, gen, {{"k1", 0.8f}});
    return s;
  };
  t.laden(projekt(1, ha, 1, 0.0));
  t.arr.start(0.0, 0, false, t.s, 537, 256, t.k);
  t.lauf(SPB + SPB / 2 + 13 * 256);
  f.tausch = t.s;
  f.nutzt_a_vor = bk.nutzt(ha);
  f.nutzt_b_vor = bk.nutzt(hb);
  if (art == 1) t.laden(projekt(2, hb, 2, 0.0));
  else if (art == 2) t.laden(projekt(2, ha, 1, 0.0));
  else if (art == 3) t.laden(Bau(2).fertig());
  else if (art == 4) {
    t.laden(Bau(2).fertig());
    t.laden(projekt(3, ha, 1, static_cast<double>(f.tausch + 64 - (537 + 256)) / SPB));   // 64 samples after the swap block
  }
  t.lauf(f.tausch + 2 * SPB);
  f.nutzt_a_nach = bk.nutzt(ha);
  f.nutzt_b_nach = bk.nutzt(hb);
  f.spielend_nach = bk.spielend();
  f.l = t.l;
  f.verloren = bk.verloren();
  cypher_bk_frei(ha);
  cypher_bk_frei(hb);
  return f;
}

// Case 12: note gate -> delay of half a beat (no feedback, no smoothing) -> out; tempo 174 BPM up to block 39, 140 BPM from the swap block 40 on. `art` 0: the sink with a swap to
// another instance at block 40; 1: the FFI called directly, the fade of the old output applied by hand, takt of block 40 given; 2: the same without the takt of block 40 (the stale
// tempo). Returns the left output of 44 blocks of 256.
const char* G_ECHO =
    R"({"format":"baukasten/2","name":"echo","stimmen":1,"knoten":[{"id":"n","art":"note"},{"id":"d","art":"delay","takt":0.5,"fb":0,"mix":1,"glatt":0},{"id":"o","art":"ausgang"}],)"
    R"("kanten":[{"von":"n.gate","nach":"d.l"},{"von":"n.gate","nach":"d.r"},{"von":"d.l","nach":"o.l"},{"von":"d.r","nach":"o.r"}]})";
std::vector<float> fall12(int art) {
  const int T = 40;   // the swap block
  const double bps_alt = 174.0 / 60.0 / 48000.0, bps_neu = 140.0 / 60.0 / 48000.0;
  std::vector<float> aus;
  CypherBk* ha = bkt::neu(G_ECHO);
  CypherBk* hb = bkt::neu(G_ECHO);
  if (art == 0) {
    Treiber t;
    cdj::ArrBkSenke se(t.arr);
    t.arr.setze_senke_intern(&se);
    cdj::ArrSnapshot* a = Bau(1).spur(1, ArrArt::intern).fertig();
    bkt::spur(a, 1, ha, 1);
    t.laden(a);
    for (int b = 0; b < 44; ++b) {
      const int64_t s0 = 256 * b;
      if (b == T) {
        cdj::ArrSnapshot* n = Bau(2).spur(1, ArrArt::intern).fertig();
        bkt::spur(n, 1, hb, 1);
        t.laden(n);
      }
      se.takt(static_cast<double>(s0) / SPB, b < T ? bps_alt : bps_neu);
      if (b == 8) se.note(0, s0 + 16, 57, 100, true);
      std::vector<float> l(256, 0.0f), r(256, 0.0f);
      se.block(0, s0, 256, l.data(), r.data());
      aus.insert(aus.end(), l.begin(), l.end());
    }
    PRUEF(se.verloren() == 0);
  } else {
    for (int b = 0; b < 44; ++b) {
      const int64_t s0 = 256 * b;
      std::vector<float> x(256, 0.0f);
      if (b <= T) {
        if (b < T || art == 1) cypher_bk_takt(ha, static_cast<double>(s0) / SPB, b < T ? bps_alt : bps_neu);
        if (b == 8) cypher_bk_note_an(ha, 16, 57, 100.0f / 127.0f);
        x = ffi_block(ha, 256);
        if (b == T)
          for (int i = 0; i < 256; ++i) x[static_cast<size_t>(i)] *= static_cast<float>(256 - 1 - i) / 256.0f;
      }
      aus.insert(aus.end(), x.begin(), x.end());
    }
  }
  cypher_bk_frei(ha);
  cypher_bk_frei(hb);
  return aus;
}

// Case 7 (32-knob widening): graph G_T with its regler node on knob `gn`, the sink alone, one held note. `params` is the knob list of the
// track (an old playback names k1..k8 only), `auto_param` >= 0 reports that knob index (0..31) at 1.0 before every block (a `geraet.k<n>` lane).
// Returns the left output of 40 blocks of 256.
// `vorgabe` >= 0 gives the regler node the start position `vorgabe` (case 8, the playback default).
std::vector<float> fall7(int gn, std::initializer_list<std::pair<const char*, float>> params, int auto_param = -1, float vorgabe = -1.0f) {
  std::string g = bkt::G_T;
  const size_t pos = g.find("\"nr\":1,");
  PRUEF(pos != std::string::npos);
  g.replace(pos, 7, "\"nr\":" + std::to_string(gn) + ",");
  if (vorgabe >= 0.0f) {
    const size_t mx = g.find("\"max\":1}");
    PRUEF(mx != std::string::npos);
    g.replace(mx, 8, "\"max\":1,\"vorgabe\":" + std::to_string(vorgabe) + "}");
  }
  Treiber t;
  CypherBk* h = bkt::neu(g);
  cdj::ArrSnapshot* a = Bau().spur(2, ArrArt::intern).fertig();
  bkt::spur(a, 2, h, 1, params);
  t.laden(a);
  cdj::ArrBkSenke se(t.arr);
  se.transport_start(1, 0);
  std::vector<float> aus;
  for (int64_t s0 = 0; s0 < 256 * 40; s0 += 256) {
    se.takt(static_cast<double>(s0) / SPB, 128.0 / 60.0 / 48000.0);
    if (s0 == 0) se.note(1, 100, 57, 100, true);
    if (auto_param >= 0) se.auto_parameter(1, auto_param, 1.0f);
    std::vector<float> l(256, 0.0f), r(256, 0.0f);
    se.block(1, s0, 256, l.data(), r.data());
    aus.insert(aus.end(), l.begin(), l.end());
  }
  PRUEF(se.verloren() == 0);
  cypher_bk_frei(h);
  return aus;
}

// Case 11 (groove machines K4 fix round 2): a base value of geraet_wert belongs to the instance it was sent for. `basis` < 0: never sent. `art`: 0 no swap; 1 swap to another instance on the same
// index at block 20 (same graph, not naming the knob); 2 the track leaves at block 20 and another instance takes the index at block 22; 3 as 1 but the value is sent again after the swap (the launcher's
// re-send), which keeps it. A note starts at block 24 (the first one in 0, 1, 2 where the second instance exists), the result is the left output of 40 blocks of 256.
std::vector<float> fall11(float basis, int art) {
  Treiber t;
  std::string g = bkt::G_T;
  const size_t pos = g.find("\"nr\":1,");
  PRUEF(pos != std::string::npos);
  g.replace(pos, 7, "\"nr\":9,");
  CypherBk* h1 = bkt::neu(g);
  CypherBk* h2 = bkt::neu(g);
  cdj::ArrSnapshot* a = Bau().spur(2, ArrArt::intern).fertig();
  bkt::spur(a, 2, h1, 1, {{"k1", 0.5f}});
  t.laden(a);
  cdj::ArrBkSenke se(t.arr);
  se.transport_start(1, 0);
  if (basis >= 0.0f) se.geraet_wert(1, 8, basis, 0);
  std::vector<float> aus;
  for (int64_t s0 = 0; s0 < 256 * 40; s0 += 256) {
    if (s0 == 256 * 20 && art >= 1) {
      cdj::ArrSnapshot* b = Bau(2).spur(2, ArrArt::intern).fertig();
      if (art == 2) std::memset(&b->spur[1], 0, sizeof b->spur[1]);
      else bkt::spur(b, 2, h2, 1, {{"k1", 0.5f}});
      t.s = s0;
      t.laden(b);
      if (art == 3 && basis >= 0.0f) se.geraet_wert(1, 8, basis, s0);
    }
    if (s0 == 256 * 22 && art == 2) {
      cdj::ArrSnapshot* b = Bau(3).spur(2, ArrArt::intern).fertig();
      bkt::spur(b, 2, h2, 1, {{"k1", 0.5f}});
      t.s = s0;
      t.laden(b);
    }
    se.takt(static_cast<double>(s0) / SPB, 128.0 / 60.0 / 48000.0);
    if (s0 == 0 || (s0 == 256 * 24 && art >= 1)) se.note(1, s0 + 100, 57, 100, true);
    std::vector<float> l(256, 0.0f), r(256, 0.0f);
    se.block(1, s0, 256, l.data(), r.data());
    aus.insert(aus.end(), l.begin(), l.end());
  }
  cypher_bk_frei(h1);
  cypher_bk_frei(h2);
  return aus;
}

// Case 10 (groove machines K4): the base value of geraet_wert on knob 9. The playback names k1 = 0.5 and, when `ref_wert` >= 0, k9 = `ref_wert`; geraet_wert(k9 = `basis`) is sent once
// before the first block (basis < 0: never). `tausch` < -1: no swap; -1: a swap at block 20 to a new snapshot that names the same; >= 0: the new snapshot names k9 = `tausch`.
// Returns the left output of 40 blocks of 256, one held note.
std::vector<float> fall10(float basis, float ref_wert, float tausch, float melden = -1.0f) {
  Treiber t;
  std::string g = bkt::G_T;
  const size_t pos = g.find("\"nr\":1,");
  PRUEF(pos != std::string::npos);
  g.replace(pos, 7, "\"nr\":9,");
  CypherBk* h = bkt::neu(g);
  cdj::ArrSnapshot* a = Bau().spur(2, ArrArt::intern).fertig();
  if (ref_wert >= 0.0f) bkt::spur(a, 2, h, 1, {{"k1", 0.5f}, {"k9", ref_wert}});
  else bkt::spur(a, 2, h, 1, {{"k1", 0.5f}});
  t.laden(a);
  cdj::ArrBkSenke se(t.arr);
  se.transport_start(1, 0);
  if (basis >= 0.0f) se.geraet_wert(1, 8, basis, 0);
  std::vector<float> aus;
  for (int64_t s0 = 0; s0 < 256 * 40; s0 += 256) {
    if (s0 == 256 * 20 && tausch >= -1.0f) {
      cdj::ArrSnapshot* b = Bau(2).spur(2, ArrArt::intern).fertig();
      if (tausch >= 0.0f) bkt::spur(b, 2, h, 1, {{"k1", 0.5f}, {"k9", tausch}});
      else if (ref_wert >= 0.0f) bkt::spur(b, 2, h, 1, {{"k1", 0.5f}, {"k9", ref_wert}});
      else bkt::spur(b, 2, h, 1, {{"k1", 0.5f}});
      t.laden(b);
    }
    se.takt(static_cast<double>(s0) / SPB, 128.0 / 60.0 / 48000.0);
    if (s0 == 0) se.note(1, 100, 57, 100, true);
    if (melden >= 0.0f) se.auto_parameter(1, 8, melden);   // a value reported in the block wins over the base value
    std::vector<float> l(256, 0.0f), r(256, 0.0f);
    se.block(1, s0, 256, l.data(), r.data());
    aus.insert(aus.end(), l.begin(), l.end());
  }
  PRUEF(se.verloren() == 0);
  cypher_bk_frei(h);
  return aus;
}

// Cases 13 to 18 (task 3.2): the sink alone on track 1 (index 0), blocks of 256, notes handed in the block that holds them. `spielt`: the arrangement is started (status wartet, the
// sink is not registered there, so only the rest rule sees it): the transport runs and nothing rests. Records per block the cypher_bk_block calls and the sleep flag.
using Noten = std::vector<std::tuple<int64_t, int, int>>;   // (sample, note, velocity; 0 = note off)
const double BPS13 = 128.0 / 60.0 / 48000.0;
struct Lauf13 {
  std::vector<float> l;
  std::vector<uint64_t> rufe;   // aufrufe(0) after each block
  std::vector<char> schlaf;     // schlaeft(0) after each block
  uint64_t grenze = 0;          // cypher_bk_ruhe of the graph
  uint64_t geschlafen_bloecke = 0;
  int schlafend = 0, ruhend = 0;
};
Lauf13 lauf13(const std::string& g, bool ruhe, bool spielt, int bloecke, const Noten& noten) {
  Lauf13 x;
  Treiber t;
  CypherBk* h = bkt::neu(g);
  PRUEF(h != nullptr);
  if (!h) return x;
  x.grenze = cypher_bk_ruhe(h);
  cdj::ArrSnapshot* a = Bau().spur(1, ArrArt::intern).fertig();
  bkt::spur(a, 1, h, 1);
  t.laden(a);
  if (spielt) PRUEF(t.arr.start(0.0, 0, false, t.s, 537, 256, t.k));
  cdj::ArrBkSenke se(t.arr);
  se.setze_ruhe(ruhe);
  for (int b = 0; b < bloecke; ++b) {
    const int64_t s0 = 256 * static_cast<int64_t>(b);
    se.takt(static_cast<double>(s0) / SPB, BPS13);
    for (const auto& [ziel, ton, vel] : noten)
      if (ziel >= s0 && ziel < s0 + 256) se.note(0, ziel, static_cast<uint8_t>(ton), static_cast<uint8_t>(vel), vel > 0);
    std::vector<float> l(256, 0.0f), r(256, 0.0f);
    se.block(0, s0, 256, l.data(), r.data());
    x.l.insert(x.l.end(), l.begin(), l.end());
    x.rufe.push_back(se.aufrufe(0));
    x.schlaf.push_back(se.schlaeft(0) ? 1 : 0);
  }
  x.geschlafen_bloecke = se.geschlafen_bloecke();
  x.schlafend = se.schlafend();
  x.ruhend = se.ruhend();
  PRUEF(se.verloren() == 0);
  cypher_bk_frei(h);
  return x;
}
// The FFI called directly in the order of the sink, computing exactly the blocks the sink computed (x.rufe); `mit_zeit`: cypher_bk_schlaf_vorbei(slept samples) before the
// first block after a skipped stretch. Knobs as the sink sets them (none named: 0.5, at once in the take-over block), before the wake.
std::vector<float> ref13(const std::string& g, const Lauf13& x, const Noten& noten, bool mit_zeit) {
  std::vector<float> aus;
  CypherBk* h = bkt::neu(g);
  int64_t geschlafen = 0;
  for (size_t b = 0; b < x.rufe.size(); ++b) {
    const int64_t s0 = 256 * static_cast<int64_t>(b);
    const bool rechnet = x.rufe[b] > (b > 0 ? x.rufe[b - 1] : 0);
    for (int k = 1; k <= cdj::BK_KNOEPFE; ++k) {
      if (b == 0) cypher_bk_regler_sofort(h, static_cast<uint32_t>(k), 0.5f);
      else cypher_bk_regler(h, static_cast<uint32_t>(k), 0.5f);
    }
    if (rechnet && geschlafen > 0) {
      if (mit_zeit) cypher_bk_schlaf_vorbei(h, static_cast<uint64_t>(geschlafen));
      geschlafen = 0;
    }
    cypher_bk_takt(h, static_cast<double>(s0) / SPB, BPS13);
    for (const auto& [ziel, ton, vel] : noten)
      if (ziel >= s0 && ziel < s0 + 256) {
        if (vel > 0) cypher_bk_note_an(h, static_cast<uint32_t>(ziel - s0), static_cast<uint8_t>(ton), static_cast<float>(vel) / 127.0f);
        else cypher_bk_note_aus(h, static_cast<uint32_t>(ziel - s0), static_cast<uint8_t>(ton));
      }
    std::vector<float> l(256, 0.0f);
    if (rechnet) l = ffi_block(h, 256);
    else geschlafen += 256;
    aus.insert(aus.end(), l.begin(), l.end());
  }
  cypher_bk_frei(h);
  return aus;
}
float spitze13(const std::vector<float>& l, int64_t von, int64_t bis) {
  float m = 0.0f;
  for (int64_t i = von; i < bis && i < static_cast<int64_t>(l.size()); ++i) m = std::fmax(m, std::fabs(l[static_cast<size_t>(i)]));
  return m;
}
// saw x gate x LFO (0.7 Hz): the LFO runs free, so the output after a sleep depends on the time the instance is told it slept
const char* G_LFO =
    R"({"format":"baukasten/2","name":"lfo","stimmen":2,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"v","art":"mul"},{"id":"m","art":"lfo","rate":0.7},{"id":"y","art":"mul"},{"id":"o","art":"ausgang"}],)"
    R"("kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"s.aus","nach":"v.a"},{"von":"n.gate","nach":"v.b"},{"von":"v.aus","nach":"y.a"},{"von":"m.aus","nach":"y.b"},{"von":"y.aus","nach":"o.x"}]})";
// chaos x 0.5 x gate: the attractor itself is heard and has no closed form, so it has to walk on through the sleep (cypher_bk_rest_block)
const char* G_CHAOS =
    R"({"format":"baukasten/2","name":"chaos","stimmen":2,"knoten":[{"id":"n","art":"note"},{"id":"c","art":"chaos","rate":3,"saat":3},{"id":"k","art":"konst","wert":0.5},{"id":"m","art":"mul"},{"id":"v","art":"mul"},{"id":"o","art":"ausgang"}],)"
    R"("kanten":[{"von":"c.aus","nach":"m.a"},{"von":"k.aus","nach":"m.b"},{"von":"m.aus","nach":"v.a"},{"von":"n.gate","nach":"v.b"},{"von":"v.aus","nach":"o.x"}]})";
// G_T plus a free sine at 1e-9 on the output: never exact zero, always below the threshold, and not eligible (a tone source reaches the output)
const char* G_LEISE =
    R"({"format":"baukasten/2","name":"leise","stimmen":2,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"v","art":"mul"},{"id":"q","art":"sinus","hz":3},{"id":"k","art":"konst","wert":1e-9},)"
    R"({"id":"qk","art":"mul"},{"id":"a","art":"add"},{"id":"o","art":"ausgang"}],)"
    R"("kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"s.aus","nach":"v.a"},{"von":"n.gate","nach":"v.b"},{"von":"q.aus","nach":"qk.a"},{"von":"k.aus","nach":"qk.b"},{"von":"v.aus","nach":"a.a"},{"von":"qk.aus","nach":"a.b"},{"von":"a.aus","nach":"o.x"}]})";
// saw x gate into a feedback delay at mix 0: the output is the dry voice (silent after the note-off), the delay line rings on inside (fb 0.95 every 100 ms)
const char* G_INNEN =
    R"({"format":"baukasten/2","name":"innen","stimmen":2,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"v","art":"mul"},{"id":"d","art":"delay","zeit":100,"fb":0.95,"mix":0,"max":200,"daempf":20000,"glatt":0},{"id":"o","art":"ausgang"}],)"
    R"("kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"s.aus","nach":"v.a"},{"von":"n.gate","nach":"v.b"},{"von":"v.aus","nach":"d.l"},{"von":"v.aus","nach":"d.r"},{"von":"d.l","nach":"o.l"},{"von":"d.r","nach":"o.r"}]})";

}  // namespace

int main() {
  {  // 1: the sink against the FFI called directly, bit-identical; counter-check with other knob values
    const Fall1 f = fall1(0.25f, 0.8f);
    PRUEF(f.senke.size() == f.ref.size());
    bool gleich = f.senke == f.ref, klingt = false;
    for (float v : f.senke) klingt = klingt || v != 0.0f;
    PRUEF(gleich);
    PRUEF(klingt);
    if (!gleich)
      for (size_t i = 0; i < f.senke.size(); ++i)
        if (f.senke[i] != f.ref[i]) {
          std::fprintf(stderr, "case 1: first difference at sample %zu: sink %.9g, FFI %.9g\n", i, f.senke[i], f.ref[i]);
          break;
        }
    PRUEF(fall1(0.6f, 0.2f).senke != f.senke);   // the knobs of the playback take effect
  }
  {  // 2: A3: the output from the start on does not depend on what played before
    int64_t ex = -1, ey = -1;
    const std::vector<float> x = fall2(true, &ex), y = fall2(false, &ey);
    PRUEF(ex == ey && ex > 0);
    const int64_t c = ex / 256 * 256, bis = ex + 2 * SPB;
    PRUEF(energie(x, ex - 20000, ex - 300) > 1e-3);   // the note before the restart sounds
    bool gleich = true;
    for (int64_t i = c; i < bis; ++i) gleich = gleich && x[i] == y[i];
    PRUEF(gleich);
    PRUEF(energie(y, ex, bis) > 1e-3);   // the test note sounds
    if (!gleich)
      for (int64_t i = c; i < bis; ++i)
        if (x[i] != y[i]) {
          std::fprintf(stderr, "case 2: first difference at sample %lld (start %lld): after life %.9g, fresh %.9g\n", (long long)i, (long long)ex, x[i], y[i]);
          break;
        }
  }
  {  // 3: knobs in every block: a knob change by a swap during a held note arrives
    auto lauf3 = [](bool tausch) {
      Treiber t;
      CypherBk* h = bkt::neu(bkt::G_T);
      cdj::ArrBkSenke bk(t.arr);
      t.arr.setze_senke_intern(&bk);
      auto projekt = [&](int64_t nr, float k1) {
        cdj::ArrSnapshot* s = Bau(nr).spur(1, ArrArt::intern).note(1, "v/n1", 0.0, 4.0, 57, 127).fertig();
        bkt::spur(s, 1, h, 1, {{"k1", k1}});
        return s;
      };
      t.laden(projekt(1, 0.25f));
      t.arr.start(0.0, 0, false, t.s, 537, 256, t.k);
      t.lauf(SPB);
      const int64_t T = t.s;
      if (tausch) t.laden(projekt(2, 0.9f));
      t.lauf(T + 3 * 4800);
      cypher_bk_frei(h);
      return std::make_pair(t.l, T);
    };
    const auto [a, T] = lauf3(false);
    const auto [b, T2] = lauf3(true);
    PRUEF(T == T2);
    bool vorher_gleich = true;
    for (int64_t i = 0; i < T; ++i) vorher_gleich = vorher_gleich && a[i] == b[i];
    PRUEF(vorher_gleich);
    float pa = 0.0f, pb = 0.0f;
    for (int64_t i = T + 2 * 4800; i < T + 3 * 4800; ++i) {   // after the 20 ms ramp
      pa = std::fmax(pa, std::fabs(a[i]));
      pb = std::fmax(pb, std::fabs(b[i]));
    }
    std::printf("case 3: level after the knob change %.5f, without %.5f, ratio %.3f (knob values 0.9 / 0.25 = 3.6)\n", pb, pa, pb / pa);
    PRUEF(pa > 1e-3f);
    PRUEF(pb / pa > 3.2f && pb / pa < 4.0f);
  }
  {  // 4 and 5: change of instance, the track leaves, the track returns in the same cycle
    static const char* name[] = {"no swap", "another instance", "same instance", "track empty", "empty and back"};
    const Fall4 ohne = fall4(0);
    PRUEF(ohne.nutzt_a_vor && !ohne.nutzt_b_vor);
    PRUEF(ohne.nutzt_a_nach && !ohne.nutzt_b_nach && ohne.spielend_nach == 1);
    const int64_t T = ohne.tausch;
    float dmax_spiel = 0.0f;
    for (int64_t i = T - 4000; i < T; ++i) dmax_spiel = std::fmax(dmax_spiel, std::fabs(ohne.l[i] - ohne.l[i - 1]));
    PRUEF(dmax_spiel > 1e-4f);
    for (int art = 1; art <= 4; ++art) {
      const Fall4 f = fall4(art);
      PRUEF(f.tausch == T);
      PRUEF(f.nutzt_a_vor && !f.nutzt_b_vor);
      if (art == 2) {   // negative control: the same instance in a new snapshot changes nothing
        PRUEF(f.l == ohne.l);
        PRUEF(f.nutzt_a_nach && f.spielend_nach == 1);
        continue;
      }
      if (art == 1) PRUEF(!f.nutzt_a_nach && f.nutzt_b_nach && f.spielend_nach == 1);   // the old one is let go, the new one is in use
      if (art == 3) PRUEF(!f.nutzt_a_nach && !f.nutzt_b_nach && f.spielend_nach == 0);
      float dmax = 0.0f, abw = 0.0f, ref_spitze = 0.0f;
      const int n = art == 4 ? 64 : 256;   // empty and back: the new note starts 64 samples into the swap block
      for (int64_t i = T - 1; i < T + n; ++i) dmax = std::fmax(dmax, std::fabs(f.l[i] - f.l[i - 1]));
      bool davor_gleich = true;
      for (int64_t i = 0; i < T; ++i) davor_gleich = davor_gleich && f.l[i] == ohne.l[i];
      for (int i = 0; i < 256; ++i) {   // swap block: the old output times (m - 1 - i) / m
        ref_spitze = std::fmax(ref_spitze, std::fabs(ohne.l[T + i]));
        const float soll = ohne.l[T + i] * (static_cast<float>(256 - 1 - i) / 256.0f);
        if (i < n) abw = std::fmax(abw, std::fabs(f.l[T + i] - soll));
      }
      std::printf("case 4/5 (%s): before bit-identical %d, largest difference to the fade of the old output %.3g (old peak %.5f), largest step %.6f (inside the note %.6f)\n",
                  name[art], davor_gleich, abw, ref_spitze, dmax, dmax_spiel);
      std::fflush(stdout);
      PRUEF(davor_gleich);
      PRUEF(ref_spitze > 1e-3f);                 // there is a tail to fade
      PRUEF(abw <= 1e-6f * ref_spitze + 1e-9f);
      PRUEF(dmax <= dmax_spiel * 1.01f);         // no step at the cut
      if (art == 4) {
        PRUEF(energie(f.l, T + 256, T + 2 * SPB) > 1e-2);   // the returned track plays its new note
      } else {
        bool still = true;
        for (int64_t i = T + 256; i < static_cast<int64_t>(f.l.size()); ++i) still = still && f.l[i] == 0.0f;
        PRUEF(still);
      }
      PRUEF(f.verloren == 0);
    }
  }
  {  // 6: rest after 1 s of exact silence, never while the transport runs, wakes with a start
    Treiber t;
    CypherBk* h = bkt::neu(bkt::G_T);
    cdj::ArrBkSenke bk(t.arr);
    t.arr.setze_senke_intern(&bk);
    cdj::ArrSnapshot* s = Bau().spur(1, ArrArt::intern).note(1, "v/n1", 0.0, 0.25, 57, 127).note(1, "v/n2", 6.0, 0.25, 62, 127).fertig();
    bkt::spur(s, 1, h, 1, {{"k1", 0.8f}});
    t.laden(s);
    PRUEF(bk.ruhend() == 0 && bk.spielend() == 0);
    t.arr.start(0.0, 0, false, t.s, 537, 256, t.k);
    t.lauf(SPB);
    PRUEF(bk.spielend() == 1 && bk.ruhend() == 0);
    t.lauf(4 * SPB);   // pause between the notes at beat 0 and 6: the transport runs, no rest
    PRUEF(bk.ruhend() == 0);
    t.arr.stopp(0, t.s, t.k);
    const int64_t stopp = t.s;
    t.lauf(stopp + 24000);
    PRUEF(bk.ruhend() == 0);   // not yet 1 s
    t.lauf(stopp + 3 * 48000);
    PRUEF(bk.ruhend() == 1);
    bool still = true;
    for (int64_t i = stopp + 256; i < static_cast<int64_t>(t.l.size()); ++i) still = still && t.l[i] == 0.0f;
    PRUEF(still);
    const int64_t neu = t.s;   // a new start wakes the instance: the first note plays again
    t.arr.start(0.0, 0, false, neu, 537, 256, t.k);
    t.lauf(neu + SPB);
    PRUEF(bk.ruhend() == 0);
    PRUEF(energie(t.l, neu + 537 + 256, neu + SPB) > 1e-3);
    cypher_bk_frei(h);
  }
  {  // 7: 32-knob widening: the knobs 9, 17 and 32 (64-knob widening: 33, 48 and 64 as well; those need hall_ffi with REGLER 64) of a track reach the graph (own snapshot value, and a lane value); a playback that names
     // k1..k8 only gives knob 9..32 their 0.5, bit for bit what an explicit 0.5 gives
    for (const int gn : {9, 17, 32, 33, 48, 64}) {
      char kn[8];
      std::snprintf(kn, sizeof kn, "k%d", gn);
      const std::vector<float> fehlt = fall7(gn, {{"k1", 0.5f}});                               // an old playback: k1..k8 only
      const std::vector<float> alt8 = fall7(gn, {{"k1", 0.5f}, {"k2", 0.5f}, {"k8", 0.5f}});    // old format with its eight knobs at 0.5
      const std::vector<float> halb = fall7(gn, {{kn, 0.5f}});
      const std::vector<float> voll = fall7(gn, {{kn, 1.0f}});
      const std::vector<float> nachbar = fall7(gn, {{gn == 32 ? "k31" : gn == 64 ? "k63" : gn == 33 ? "k34" : gn == 48 ? "k47" : "k10", 1.0f}});          // the neighbour knob does not move the graph
      const std::vector<float> lane = fall7(gn, {}, gn - 1);                                      // `geraet.k<n>` lane value 1.0 through auto_parameter
      const std::vector<float> lane_aussen = fall7(gn, {}, 64);                                   // knob index 64 does not exist: ignored
      const double e_fehlt = energie(fehlt, 4096, 10240), e_voll = energie(voll, 4096, 10240);
      std::printf("7: knob %d: missing %.5f, snapshot 1.0 %.5f (x%.3f), neighbour %.5f, lane 1.0 %.5f\n", gn, e_fehlt, e_voll, e_voll / e_fehlt,
                  energie(nachbar, 4096, 10240), energie(lane, 4096, 10240));
      PRUEF(e_fehlt > 1e-3);                           // positive control: the graph sounds
      PRUEF(fehlt == halb && fehlt == alt8);           // tolerant read: missing = 0.5, bit-identical
      PRUEF(e_voll / e_fehlt > 3.8 && e_voll / e_fehlt < 4.2);   // knob 1.0 is twice the amplitude of 0.5
      PRUEF(nachbar == fehlt);
      PRUEF(lane == voll);                             // the lane value reaches the same knob as the snapshot value
      PRUEF(lane_aussen == fehlt);
    }
  }
  {  // 8: playback default. A graph whose knob has `vorgabe` 0.2 starts the knob there: a playback that does not name the knob renders bit-equal
     // to one that names it at 0.2, and different from 0.5; a named knob always wins; a graph without `vorgabe` still gives a missing knob 0.5.
     // Knob 9 runs on every engine of this branch (REGLER >= 32), knob 40 and 64 need hall_ffi with REGLER 64.
    for (const int gn : {9, 40, 64}) {
      char kn[8];
      std::snprintf(kn, sizeof kn, "k%d", gn);
      const std::vector<float> fehlt = fall7(gn, {{"k1", 0.5f}}, -1, 0.2f);      // the playback names k1 only (an old one: k1..k8)
      const std::vector<float> leer = fall7(gn, {}, -1, 0.2f);                  // names nothing at all
      const std::vector<float> ist02 = fall7(gn, {{kn, 0.2f}}, -1, 0.2f);
      const std::vector<float> ist05 = fall7(gn, {{kn, 0.5f}}, -1, 0.2f);
      const std::vector<float> ist09 = fall7(gn, {{kn, 0.9f}}, -1, 0.2f);
      const std::vector<float> ohne09 = fall7(gn, {{kn, 0.9f}});                 // the same graph without `vorgabe`, knob named
      const std::vector<float> ohne_fehlt = fall7(gn, {{"k1", 0.5f}});            // without `vorgabe`: a missing knob
      const std::vector<float> ohne05 = fall7(gn, {{kn, 0.5f}});
      const double e02 = energie(ist02, 4096, 10240), e05 = energie(ist05, 4096, 10240);
      std::printf("8: knob %d vorgabe 0.2: missing = explicit 0.2 %s, energy %.5f (explicit 0.5: %.5f)\n", gn, fehlt == ist02 ? "yes" : "NO", e02, e05);
      PRUEF(e05 > 1e-3);                 // positive control: the graph sounds
      PRUEF(fehlt == ist02 && leer == ist02);   // the missing knob starts at the graph's default
      PRUEF(fehlt != ist05);             // ... and not at 0.5
      PRUEF(e05 / e02 > 5.8 && e05 / e02 < 6.8);   // amplitude 0.5 vs 0.2 = x2.5, energy x6.25
      PRUEF(ist09 == ohne09);            // a named knob always wins over the graph's default
      PRUEF(ohne_fehlt == ohne05);       // no `vorgabe`: missing = explicit 0.5 as before
    }
  }
  {  // 10: the base value of geraet_wert (groove machines K4): like a snapshot value, held over the blocks, a reported value wins, a new snapshot that changes the knob drops it
    const std::vector<float> ohne = fall10(-1.0f, -1.0f, -2.0f);          // knob 9 not named: 0.5
    const std::vector<float> voll = fall10(-1.0f, 1.0f, -2.0f);           // knob 9 named 1.0 by the playback
    const std::vector<float> basis = fall10(1.0f, -1.0f, -2.0f);          // base value 1.0 over an unnamed knob
    const std::vector<float> basis_tausch = fall10(1.0f, -1.0f, -1.0f);   // a swap that names nothing new: the base value stays
    const std::vector<float> basis_neu = fall10(1.0f, -1.0f, 0.5f);       // a swap that names the knob (it changed from unnamed to 0.5): the base value is dropped
    const std::vector<float> basis_gemeldet = fall10(1.0f, -1.0f, -2.0f, 0.5f);   // a reported value 0.5 wins over the base value 1.0
    const std::vector<float> ist05 = fall10(-1.0f, 0.5f, -2.0f);
    const double e_ohne = energie(ohne, 4096, 10240), e_voll = energie(voll, 4096, 10240);
    PRUEF(e_ohne > 1e-3);                        // positive control: the graph sounds
    PRUEF(e_voll / e_ohne > 3.8 && e_voll / e_ohne < 4.2);   // 1.0 is twice the amplitude of 0.5
    PRUEF(basis == voll);                        // the base value reaches the knob like a snapshot value
    PRUEF(basis_tausch == voll);                 // and survives a swap that leaves the knob alone
    PRUEF(basis_gemeldet == ist05);              // a reported value wins in its block
    const double e_neu = energie(basis_neu, 8192, 10240), e_voll2 = energie(voll, 8192, 10240);
    PRUEF(e_neu / e_voll2 > 0.2 && e_neu / e_voll2 < 0.3);   // after the swap the snapshot's 0.5 plays: a quarter of the energy of 1.0
  }
  {  // 11: a base value of geraet_wert does not survive another instance on the same index (the knob of a deleted machine must not act on the next bk track)
    for (int art : {1, 2}) {
      const std::vector<float> ohne = fall11(-1.0f, art), mit = fall11(1.0f, art);
      const double e_ohne = energie(ohne, 256 * 26, 256 * 38), e_mit = energie(mit, 256 * 26, 256 * 38);
      PRUEF(e_ohne > 1e-3);                              // positive control: the new instance sounds
      PRUEF(std::equal(mit.begin() + 256 * 22, mit.end(), ohne.begin() + 256 * 22));   // after the old instance's fade the base value is gone: bit-identical to a run that never had one
    }
    const std::vector<float> ohne3 = fall11(-1.0f, 3), mit3 = fall11(1.0f, 3);   // sent again for the new instance (the launcher's re-send): it acts
    const double r3 = energie(mit3, 256 * 26, 256 * 38) / energie(ohne3, 256 * 26, 256 * 38);
    PRUEF(r3 > 3.8 && r3 < 4.2);                         // 1.0 against the unnamed 0.5: twice the amplitude
  }
  {  // 12: the faded-out instance of a swap gets the beat and the tempo of the swap block (wave 29 K2)
    const std::vector<float> sink = fall12(0), soll = fall12(1), alt_tempo = fall12(2);
    const int64_t T = 256 * 40;
    double e_echo = 0.0, e_unterschied = 0.0;
    bool davor_gleich = true;
    for (int64_t i = 0; i < T; ++i) davor_gleich = davor_gleich && sink[static_cast<size_t>(i)] == soll[static_cast<size_t>(i)];
    for (int64_t i = T; i < T + 256; ++i) {
      e_echo += static_cast<double>(soll[static_cast<size_t>(i)]) * soll[static_cast<size_t>(i)];
      const double d = static_cast<double>(soll[static_cast<size_t>(i)]) - alt_tempo[static_cast<size_t>(i)];
      e_unterschied += d * d;
    }
    bool gleich = true;
    double abw = 0.0;
    for (int64_t i = T; i < static_cast<int64_t>(sink.size()); ++i) {
      gleich = gleich && sink[static_cast<size_t>(i)] == soll[static_cast<size_t>(i)];
      abw = std::fmax(abw, std::fabs(static_cast<double>(sink[static_cast<size_t>(i)]) - soll[static_cast<size_t>(i)]));
    }
    std::printf("case 12: before the swap bit-identical %d; swap block energy %.3f, difference of the stale tempo (174 BPM) to the swap tempo (140 BPM) %.3f; sink against the FFI of the swap block: bit-identical %d, largest difference %.3g\n",
                davor_gleich, e_echo, e_unterschied, gleich, abw);
    std::fflush(stdout);
    PRUEF(davor_gleich);
    PRUEF(e_echo > 1e-3);                        // there is a tail to fade
    PRUEF(e_unterschied > 1e-2 * e_echo);        // positive control: the stale tempo gives another block (the echo of 174 BPM lies inside it, the one of 140 BPM does not)
    PRUEF(gleich);
  }
  {  // 9: lane membership
    Treiber t;
    CypherBk* h = bkt::neu(bkt::G_T);
    CypherBk* h2 = bkt::neu(bkt::G_T);
    cdj::ArrBkSenke bk(t.arr);
    t.arr.setze_senke_intern(&bk);
    int64_t s0 = 0;
    const auto blocke = [&](int spur) {
      std::vector<float> l(256, 0.0f), r(256, 0.0f);
      bk.takt(static_cast<double>(s0) / SPB, 128.0 / 60.0 / 48000.0);
      bk.block(spur, s0, 256, l.data(), r.data());
    };
    const auto lade = [&](int64_t nr, CypherBk* inst, uint64_t gen, bool mit_spur) {
      cdj::ArrSnapshot* sn = Bau(nr).spur(1, ArrArt::intern).spur(2, ArrArt::intern).fertig();
      bkt::spur(sn, 1, mit_spur ? inst : nullptr, gen, {{"k1", 0.8f}});
      if (!mit_spur) std::memset(&sn->spur[0], 0, sizeof sn->spur[0]);   // the track is gone
      bkt::spur(sn, 2, nullptr, 1);                                       // track index 1: a bk track without an instance
      t.s = s0;
      t.laden(sn);
    };
    lade(1, h, 1, true);
    PRUEF(bk.parallel_faehig(0) && !bk.leer(0));      // an instance in the snapshot, no block took it over yet: the take-over is due (lane work)
    PRUEF(!bk.parallel_faehig(1) && bk.leer(1));      // bk track without an instance
    PRUEF(!bk.parallel_faehig(2) && bk.leer(2));      // no such track in the snapshot
    PRUEF(!bk.parallel_faehig(-1) && bk.leer(-1));
    PRUEF(!bk.parallel_faehig(cdj::ARR_SENKEN_PLAETZE) && bk.leer(cdj::ARR_SENKEN_PLAETZE));
    bk.transport_start(0, s0);
    bk.note(0, s0 + 10, 57, 100, true);
    PRUEF(!bk.leer(0) && bk.parallel_faehig(0));      // still no instance in use (the events wait for the take-over)
    blocke(0);
    blocke(1);
    s0 += 256;
    PRUEF(bk.parallel_faehig(0) && !bk.leer(0));      // in use and sounding
    PRUEF(!bk.parallel_faehig(1) && bk.leer(1));      // still no instance
    lade(2, h2, 1, true);                             // another instance: the swap is pending (lane work)
    PRUEF(bk.parallel_faehig(0));
    PRUEF(!bk.leer(0));                               // the old instance still has a fade to render
    blocke(0);
    s0 += 256;
    PRUEF(bk.parallel_faehig(0) && !bk.leer(0));
    lade(3, h2, 2, true);                             // the same instance, another generation: the block swaps (fade and reset)
    PRUEF(bk.parallel_faehig(0) && !bk.leer(0));
    blocke(0);
    s0 += 256;
    PRUEF(bk.parallel_faehig(0));
    PRUEF(bk.spur_weg(0, s0, false));                 // the track is told to leave while the snapshot still holds it (it comes back within the cycle)
    PRUEF(bk.parallel_faehig(0) && !bk.leer(0));
    blocke(0);
    s0 += 256;
    PRUEF(bk.parallel_faehig(0));
    lade(4, h2, 2, false);                            // the track leaves the playback
    PRUEF(!bk.parallel_faehig(0));
    PRUEF(!bk.leer(0) && bk.spielend() == 1);         // the old instance fades in the next block
    PRUEF(bk.spur_weg(0, s0, false));
    blocke(0);
    s0 += 256;
    PRUEF(!bk.parallel_faehig(0) && bk.leer(0) && bk.spielend() == 0);
    // rest: the instance of a track that plays again rests after 1 s of silence with the transport standing; leer then, but not while an event or a start waits
    lade(5, h, 1, true);
    blocke(0);
    s0 += 256;
    PRUEF(bk.parallel_faehig(0));
    for (int i = 0; i < 2 + static_cast<int>(cdj::ARR_BK_RUHE / 256); ++i) {
      blocke(0);
      s0 += 256;
    }
    PRUEF(bk.ruhend() == 1);
    PRUEF(bk.parallel_faehig(0) && bk.leer(0));       // at rest, nothing queued: no load
    bk.note(0, s0 + 5, 60, 100, true);
    PRUEF(!bk.leer(0));                               // an event wakes it in the next block: that block does work
    blocke(0);
    s0 += 256;
    PRUEF(bk.ruhend() == 0 && !bk.leer(0));
    for (int i = 0; i < 2 + static_cast<int>(cdj::ARR_BK_RUHE / 256) + 400; ++i) {   // the note is held: it never rests; release it, then rest again
      if (i == 3) bk.note(0, s0 + 5, 60, 0, false);
      blocke(0);
      s0 += 256;
    }
    PRUEF(bk.ruhend() == 1 && bk.leer(0));
    bk.transport_start(0, s0 + 100);
    PRUEF(!bk.leer(0));                               // a pending start wakes it too
    cypher_bk_frei(h);
    cypher_bk_frei(h2);
  }
  {  // 13 and 14: sleep during playback after the hold, wake by a note with its onset at the note's offset, bit for bit the FFI with the slept time
    for (const char* g : {bkt::G_T, G_LFO}) {
      const int64_t weck = 610 * 256 + 77;   // the wake note: block 610, offset 77
      const Noten noten = {{100, 57, 100}, {4000, 57, 0}, {weck, 57, 100}};
      const Lauf13 x = lauf13(g, true, true, 700, noten);
      const int64_t halte = cdj::bk_ruhe_halte(x.grenze);
      std::printf("case 13/14 (%s): bound %llu, hold %lld, calls at block 400 %llu, at 609 %llu, at 699 %llu; asleep at 609 %d; blocks slept %llu\n", g == bkt::G_T ? "saw x gate" : "saw x gate x lfo",
                  (unsigned long long)x.grenze, (long long)halte, (unsigned long long)x.rufe[400], (unsigned long long)x.rufe[609], (unsigned long long)x.rufe[699], x.schlaf[609],
                  (unsigned long long)x.geschlafen_bloecke);
      std::fflush(stdout);
      PRUEF(x.grenze > 0);                                     // the test graph is eligible (task 3.1)
      PRUEF(halte < 380 * 256);                                // the hold ends before block 400 (the note-off is in block 15)
      PRUEF(x.schlaf[400] && x.rufe[609] == x.rufe[400]);      // asleep: the instance is not computed any more
      PRUEF(spitze13(x.l, 16 * 256, 610 * 256) == 0.0f);       // and the bus stays silent
      PRUEF(x.geschlafen_bloecke >= 200);
      PRUEF(x.rufe[610] == x.rufe[609] + 1 && !x.schlaf[610]);  // 14: the block of the note is computed
      PRUEF(spitze13(x.l, 610 * 256, weck) == 0.0f);           // nothing before the note's offset
      PRUEF(spitze13(x.l, weck, 611 * 256) > 1e-3f);           // the onset at the offset
      PRUEF(x.rufe[699] == x.rufe[610] + 89);                  // the held note keeps it awake
      PRUEF(x.schlafend == 0);
      const std::vector<float> soll = ref13(g, x, noten, true);
      bool gleich = soll == x.l;
      PRUEF(gleich);
      if (!gleich)
        for (size_t i = 0; i < soll.size(); ++i)
          if (soll[i] != x.l[i]) {
            std::fprintf(stderr, "case 14: first difference at sample %zu: sink %.9g, FFI %.9g\n", i, x.l[i], soll[i]);
            break;
          }
      if (g == G_LFO) {   // positive control: without the slept time the free LFO stands elsewhere and the woken note sounds different
        const std::vector<float> ohne = ref13(g, x, noten, false);
        PRUEF(!std::equal(ohne.begin() + 610 * 256, ohne.end(), x.l.begin() + 610 * 256));
      }
      const Lauf13 y = lauf13(g, true, true, 500, {{100, 57, 100}, {4000, 57, 0}});   // counters: asleep now
      PRUEF(y.schlafend == 1 && y.geschlafen_bloecke > 0);
    }
  }
  {  // 14b: a heard chaos source walks on alone through the sleep: bit for bit the track that never slept
    const Noten noten = {{100, 57, 100}, {4000, 57, 0}, {610 * 256 + 77, 57, 100}};
    const Lauf13 x = lauf13(G_CHAOS, true, true, 700, noten), wach = lauf13(G_CHAOS, false, true, 700, noten);
    PRUEF(x.geschlafen_bloecke >= 200 && wach.geschlafen_bloecke == 0);
    PRUEF(spitze13(x.l, 610 * 256, 700 * 256) > 1e-3f);
    PRUEF(x.l == wach.l);
  }
  {  // 15: switch off: every block computed, bit for bit the FFI, nothing sleeps
    const Noten noten = {{100, 57, 100}, {4000, 57, 0}, {610 * 256 + 77, 57, 100}};
    const Lauf13 x = lauf13(G_LFO, false, true, 700, noten);
    bool alle = true;
    for (size_t b = 0; b < x.rufe.size(); ++b) alle = alle && x.rufe[b] == b + 1 && !x.schlaf[b];
    PRUEF(alle);
    PRUEF(x.geschlafen_bloecke == 0 && x.schlafend == 0);
    PRUEF(ref13(G_LFO, x, noten, true) == x.l);
  }
  {  // 16: a graph that is not eligible keeps computing during playback
    const Lauf13 x = lauf13(G_LEISE, true, true, 800, {{100, 57, 100}, {4000, 57, 0}});
    PRUEF(x.grenze == 0);
    PRUEF(x.rufe.back() == 800 && x.schlafend == 0 && x.geschlafen_bloecke == 0);
  }
  {  // 17: a tail inside the graph (the delay line rings on behind a silent output) keeps the track awake past its hold
    const Lauf13 x = lauf13(G_INNEN, true, true, 1500, {{100, 57, 100}, {4000, 57, 0}});
    const float aussen = spitze13(x.l, 40 * 256, 1500 * 256);
    std::printf("case 17: bound %llu, hold %lld, output peak after the note %.3g, calls %llu of 1500, asleep %d\n", (unsigned long long)x.grenze, (long long)cdj::bk_ruhe_halte(x.grenze), aussen,
                (unsigned long long)x.rufe.back(), x.schlaf.back());
    std::fflush(stdout);
    PRUEF(x.grenze > 0);
    PRUEF(aussen < cdj::INS_BK_RUHE_SCHWELLE);                  // the output alone would let it sleep after the hold
    PRUEF(cdj::bk_ruhe_halte(x.grenze) < 1000 * 256);
    PRUEF(x.rufe.back() == 1500 && !x.schlaf.back());
  }
  {  // 18: the stop-time rest: below -140 dBFS is silence (the output of G_LEISE never reaches exact zero)
    const Lauf13 x = lauf13(G_LEISE, false, false, 800, {{100, 57, 100}, {4000, 57, 0}});
    const float rest = spitze13(x.l, 40 * 256, 200 * 256);
    std::printf("case 18: output after the note %.3g, at rest %d, calls %llu of 800\n", rest, x.ruhend, (unsigned long long)x.rufe.back());
    std::fflush(stdout);
    PRUEF(rest > 0.0f && rest < cdj::INS_BK_RUHE_SCHWELLE);   // not exact zero, below the threshold
    PRUEF(x.ruhend == 1 && x.rufe.back() < 800);
  }
  PRUEF_ENDE();
}
