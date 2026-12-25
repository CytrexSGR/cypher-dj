// One-source net, pin 3 (spec 2026-12-20-one-source, "Proof", part "The net comes first"): the defaults of a freshly built console and a
// freshly built core, as five digests.
//
// Why it exists: the consumers of a console count are rewritten in the phases after this one. A wrong initial value, a moved control row, a
// shifted name <-> strip index map or a changed fresh state of a strip, of the core or of the level reports would pass every existing test
// that sets its values by hand first. This test sets nothing (except in the probe) and looks at what a fresh build holds.
//
// Five digests (FNV-1a 64 over fixed-width fields):
//   1 table_by_index   every row of the control table in index order (all ReglerDef fields), then the channel names. Exact on every toolchain.
//   2 table_by_path    the same rows sorted by path, without the index. Exact on every toolchain. A pure reorder of rows changes 1 and not 2
//                      ("row order changed"); a changed value changes both ("row content changed").
//   3 mixer_fresh      a fresh Mixer, no block processed: the assignment of every row, the value of every row, the name <-> index maps, the
//                      state of every strip, every getter that has a plain initial value. Toolchain-guarded (some values go through libm).
//   4 kern_fresh       a fresh Kern (no material, no loader), 20 cycles of 256 samples: every level report in arrival order, the whole fresh
//                      restart-state subject written by Kern::abbild, the value of every row of the control desk. Toolchain-guarded.
//   5 probe_response   the private initial values that have no getter (multiband and limiter thresholds, beat effect parameters): a fresh
//                      Mixer with only the switches of all tools and the beat effect assignments set, four sines in, 32 blocks. Digest of the
//                      master and cue blocks, of every strip tap and of the send sums, plus sums for the other-toolchain branch.
//
// Verdict as in test_mixer_orakel: 1 and 2 must equal the pins on every toolchain. 3, 4 and 5: equal passes (bit-exact); the same toolchain
// string with another digest is red; on another toolchain string only 5 is compared (sums at 1e-4 relative), 3 and 4 are printed as not
// comparable and not asserted.
//
// Recording: `test_defaults_digest --record` prints the toolchain line and the values without comparing. Recorded 2026-12-20 on the base
// commit 358ba7aef (the unchanged product; the strand changes only tests). The pins are frozen: never regenerate them to make a test green;
// a failing pin is a finding about the product.
//
// Re-recorded 2026-12-22 after the flip to the places A to H and L (9ecae3b1b), same toolchain. Table: 25 483 -> 26 012 rows, none removed, no
// default changed. Added: <strip>/* of place/5..8 and loops/1 (41 strip + 64 bk rows each) and maschine/5..8/fill. Nine old rows have a wider
// upper bound and nothing else: <place>/komp/sc and <place>/gate/sc of deck/1, deck/2, pad/1, pad/2 (4 -> 9, one key per place) and
// spektrum/kanal (9 -> 14, one source per mixer index). Digests 3 to 5, computed with the added rows and strips left out and the strip indices
// of busses and master mapped back, gave the earlier values bit for bit.
//
// Re-recorded 2026-12-22 for the open loop strip (strip_fader_default_db of pult.json: the loop player has no hardware fader and was silent after
// every start), same toolchain. Table: 26 012 rows as before, one changed (dumped before and after with stellwerk_regler_liste): the default of
// loops/1/fader, -200 -> 0 dB. Digests 1 to 4 see it; digest 5 is unchanged (the probe sets its own faders). With that one row put back to -200
// (table copy, fresh mixer, fresh core) digests 1 to 4 gave the earlier values bit for bit.
//
// Re-recorded 2026-12-23 for the effect chains, same toolchain. Table: 26 012 -> 28 022 rows, all appended at the end (<slot>/bk, <slot>/on,
// <slot>/mix, <strip>/order), control table of the restart state 26 624 -> 28 672. Digest 5 (audio) is unchanged. With the appended rows left out
// (table copy, fresh mixer, fresh core, restart state without the longer part of its control table) all five digests gave the earlier values bit
// for bit.
#include <algorithm>
#include <cinttypes>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <memory>
#include <set>
#include <string>
#include <vector>

#include "cypherdj/core.h"
#include "cypherdj/mixer.h"
#include "cypherdj/state.h"
#include "check.h"
#include "toolchain_text.h"

namespace sw = cypherdj::stellwerk;
namespace dsp = cypherdj::dsp;

// ---- recorded values (2026-12-20, base commit 358ba7aef) --------------------------------------------------------------------
static const char* RECORDED_TOOLCHAIN = "gcc 13.3.0 | opt=on | fma=none | std=gnu | x86_64 | glibc 2.39 | rustc 1.93.1";
static const uint64_t RECORDED_DIGEST[5] = {0xeb1ab80f0c1a0d8full, 0x8c16c51b92d48c26ull, 0x5f8c036dbccc2ce8ull, 0x0a7dbe2444e69c5aull, 0xf2e7f8005a50e1a5ull};   // table_by_index, table_by_path, mixer_fresh, kern_fresh, probe_response
static const double RECORDED_PROBE_SUM[4] = {0x1.642edb6144003p+5, 0x1.5b747d9dc6cp+5, 0x1.65e0646739a03p+2, 0x1.5d1b6607f4p+2};   // master L, master R, cue L, cue R: sum of the samples
static const double RECORDED_PROBE_ABS[4] = {0x1.36b1945499d6p+10, 0x1.3822de05ddcep+10, 0x1.382bbe89422p+7, 0x1.399ec9b433e4p+7};   // and sum of |samples|

namespace {

constexpr int N = 256;
constexpr double PI = 3.14159265358979323846;
const char* const DIGEST_NAME[5] = {"table_by_index", "table_by_path", "mixer_fresh", "kern_fresh", "probe_response"};

struct Fnv {
  uint64_t h = 0xcbf29ce484222325ull;
  void byte(uint8_t b) {
    h ^= b;
    h *= 0x100000001b3ull;
  }
  void u32(uint32_t u) {
    for (int i = 0; i < 4; ++i) byte(static_cast<uint8_t>(u >> (8 * i)));
  }
  void u64(uint64_t u) {
    for (int i = 0; i < 8; ++i) byte(static_cast<uint8_t>(u >> (8 * i)));
  }
  void i32(int32_t v) { u32(static_cast<uint32_t>(v)); }
  void boolean(bool b) { byte(b ? 1 : 0); }
  void f32(float f) {
    uint32_t u;
    std::memcpy(&u, &f, sizeof u);
    u32(u);
  }
  void f64(double d) {
    uint64_t u;
    std::memcpy(&u, &d, sizeof u);
    u64(u);
  }
  // a string up to its terminator, at most max bytes, then the terminator marker (so "ab" + "c" differs from "a" + "bc")
  void text(const char* s, size_t max) {
    for (size_t i = 0; i < max && s[i]; ++i) byte(static_cast<uint8_t>(s[i]));
    byte(0);
  }
  void bytes(const void* p, size_t n) {
    const uint8_t* b = static_cast<const uint8_t*>(p);
    for (size_t i = 0; i < n; ++i) byte(b[i]);
  }
};

// ---- digests 1 and 2: the control table -------------------------------------------------------------------------------------

void def_fields(Fnv& f, const sw::ReglerDef& d) {
  f.text(d.pfad, sizeof d.pfad);
  f.i32(d.kanal);
  f.i32(d.deck);
  f.i32(static_cast<int32_t>(d.rolle));
  f.f32(d.min);
  f.f32(d.max);
  f.f32(d.vorgabe);
  f.i32(d.schalt_samples);
  f.boolean(d.nur_hand);
  f.boolean(d.db);
  f.boolean(d.keine_rampe);
  f.boolean(d.ganzzahlig);
  f.boolean(d.transport);
  f.i32(static_cast<int32_t>(d.kurve.typ));
  f.f32(d.kurve.min);
  f.f32(d.kurve.max);
  f.boolean(d.kurve.kill_unter_min);
}

struct TableCopy {
  std::vector<sw::ReglerDef> rows;
  std::vector<std::string> channels;
};

TableCopy copy_table(const sw::ReglerTabelle& t) {
  TableCopy c;
  for (int r = 0; r < t.anzahl(); ++r) c.rows.push_back(t.def(r));
  for (int k = 0; k < t.kanaele(); ++k) c.channels.push_back(t.kanal_name(k));
  return c;
}

uint64_t digest_by_index(const TableCopy& c) {
  Fnv f;
  f.i32(static_cast<int32_t>(c.rows.size()));
  for (size_t r = 0; r < c.rows.size(); ++r) {
    f.i32(static_cast<int32_t>(r));
    def_fields(f, c.rows[r]);
  }
  f.i32(static_cast<int32_t>(c.channels.size()));
  for (const std::string& n : c.channels) f.text(n.c_str(), n.size());
  return f.h;
}

uint64_t digest_by_path(const TableCopy& c) {
  std::vector<const sw::ReglerDef*> v;
  for (const sw::ReglerDef& d : c.rows) v.push_back(&d);
  std::stable_sort(v.begin(), v.end(), [](const sw::ReglerDef* a, const sw::ReglerDef* b) { return std::strcmp(a->pfad, b->pfad) < 0; });
  Fnv f;
  f.i32(static_cast<int32_t>(v.size()));
  for (const sw::ReglerDef* d : v) def_fields(f, *d);
  f.i32(static_cast<int32_t>(c.channels.size()));
  for (const std::string& n : c.channels) f.text(n.c_str(), n.size());
  return f.h;
}

// ---- digest 3: a fresh mixer ------------------------------------------------------------------------------------------------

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

uint64_t digest_mixer_fresh(Scene& s) {
  const cdj::Mixer& m = *s.m;
  Fnv f;
  for (int r = 0; r < s.tab->anzahl(); ++r) {
    const cdj::MixZuweisung& z = m.zuweisung(r);
    f.i32(r);
    f.i32(static_cast<int32_t>(z.rolle));
    f.i32(z.kanal);
    f.i32(static_cast<int32_t>(z.regler));
    f.i32(z.fx);
    f.i32(z.feld);
    f.i32(static_cast<int32_t>(z.werkzeug));
    f.f32(m.wert(r));
  }
  for (int k = -1; k <= cdj::MIX_ZUEGE; ++k) {
    const char* n = cdj::Mixer::kanal_name(k);
    f.i32(k);
    f.text(n, 32);
    f.i32(cdj::Mixer::kanal_index(n));
  }
  for (int k = -3; k <= cdj::MIX_ZUEGE; ++k) {
    f.i32(k);
    f.i32(cdj::Mixer::fx_ziel_index(k));
  }
  for (int k = 0; k < cdj::MIX_ZUEGE; ++k) {
    const dsp::Kanalzug& z = m.kanalzug(k);
    f.i32(k);
    for (int i = 0; i < dsp::kAnzahlRegler; ++i) {
      f.f32(z.wert(static_cast<dsp::Regler>(i)));
      f.f32(z.ziel(static_cast<dsp::Regler>(i)));
      f.boolean(z.faehrt(static_cast<dsp::Regler>(i)));
    }
    f.f32(z.kanalpegel_db());
    f.f64(z.filter_guete());
    f.i32(static_cast<int32_t>(z.color_art()));
    f.boolean(z.ruhig());
    for (int g = 0; g < 4; ++g) f.boolean(z.send_offen(g));
    f.i32(m.ziel_ist(k));
  }
  for (int k = 0; k < cdj::MIX_KANAELE; ++k) {
    f.i32(k);
    f.boolean(m.schlaeft(k));
    f.boolean(m.util_aktiv(k));
    f.boolean(m.mb_objekt(k));
    f.boolean(m.mb_aktiv(k));
    f.i32(static_cast<int32_t>(m.mb_blenden(k)));
    f.boolean(m.mb_grenzblende(k));
    f.i32(m.mb_blende(k));
    f.f64(m.mb_grenze_tief_hz(k));
    f.f64(m.mb_grenze_hoch_hz(k));
    f.boolean(m.kanal_limiter_aktiv(k));
  }
  for (int k = 0; k < cdj::MIX_QUELLEN; ++k) {
    f.i32(k);
    f.boolean(m.komp_aktiv(k));
    f.f32(m.komp_gr_db(k));
    f.boolean(m.gate_aktiv(k));
    f.boolean(m.fx3_zugewiesen(k));
  }
  const int targets[5] = {0, 1, 2, 3, cdj::Mixer::FX_MASTER};
  for (int e = 0; e < cdj::Mixer::FX_EINHEITEN; ++e)
    for (int k : targets) {
      const cdj::BeatFx& b = m.beatfx(e, k);
      f.i32(e);
      f.i32(k);
      f.boolean(m.fx_zugewiesen(e, k));
      f.boolean(b.klingt());
      f.boolean(b.pausiert());
      f.i32(b.art());
    }
  f.i32(m.mb_objekte());
  f.i32(m.limiter_vorhalt());
  f.i32(m.kanal_latenz());
  f.i32(m.color_art_ganz());
  f.f32(m.color_param_wert());
  f.i32(m.fx_routing());
  f.i32(m.hall_ruhe());
  f.boolean(m.kanal_limiter_gebaut());
  for (int g = 0; g < 2; ++g) f.boolean(m.send_graph_da(g));   // the two graph sends fx/3 and fx/4 (the arrays hold two entries)
  for (int b = 0; b < 4; ++b) f.f32(m.kanal_limiter_reduktion_db(b));
  return f.h;
}

// ---- digest 4: a fresh core -------------------------------------------------------------------------------------------------

struct KernResult {
  uint64_t digest = 0;
  std::set<std::string> level_names;
  int n_regler = -1;
  int n_events = 0;
};

KernResult run_kern_fresh() {
  std::unique_ptr<unsigned char[]> mem{new unsigned char[CDJ_RING_BYTES]()};
  cdj_ring_kopf* ring = reinterpret_cast<cdj_ring_kopf*>(mem.get());
  ring->version = CDJ_RING_VERSION;
  ring->rate = CDJ_RING_RATE;
  ring->kanaele = CDJ_RING_KANAELE;
  ring->cap = CDJ_RING_CAP;
  std::memcpy(ring->magic, "CDJB", 4);
  std::unique_ptr<cdj::Befehlsring> bef{new cdj::Befehlsring()};
  std::unique_ptr<cdj::Ereignisring> ere{new cdj::Ereignisring()};
  std::unique_ptr<cdj::Kern> kern{new cdj::Kern(128.0, ring, bef.get(), ere.get())};
  KernResult out;
  Fnv f;
  int64_t sample = 0;
  for (int c = 0; c < 20; ++c) {
    kern->zyklus(N, sample * 20833);
    sample += N;
    cdj::Ereignis e;
    while (ere->hole(e)) {
      if (e.art != cdj::Ereignis::PEGEL) continue;
      ++out.n_events;
      out.level_names.insert(e.pfad);
      f.i32(e.art);
      f.u64(static_cast<uint64_t>(e.sample));
      f.text(e.pfad, sizeof e.pfad);
      for (int i = 0; i < 7; ++i) f.f32(e.pegel[i]);
    }
  }
  std::unique_ptr<cdj_z_echtzeit> z = std::make_unique<cdj_z_echtzeit>();
  kern->abbild(*z);
  out.n_regler = z->n_regler;
  f.bytes(z.get(), sizeof *z);
  const sw::ReglerTabelle& tab = kern->stellwerk().tabelle();
  for (int r = 0; r < tab.anzahl(); ++r) f.f32(kern->stellwerk().wert(r));
  out.digest = f.h;
  return out;
}

// ---- digest 5: the probe ----------------------------------------------------------------------------------------------------

struct ProbeResult {
  uint64_t digest = 0;
  double sum[4] = {}, abs[4] = {};
};

ProbeResult run_probe() {
  Scene s;
  const char* const strips[8] = {"deck/1", "deck/2", "pad/1", "pad/2", "bus/1", "bus/2", "bus/3", "bus/4"};
  for (const char* n : strips) s.set(std::string(n) + "/fader", 0.0f);
  s.set("master/pegel", 0.0f);
  s.set("cue/mix", 0.0f);
  for (int i = 0; i < 4; ++i) {
    const std::string p = strips[i];
    s.set(p + "/komp/an", 1.0f);
    s.set(p + "/gate/an", 1.0f);
    const std::string b = strips[4 + i];
    s.set(b + "/mb/an", 1.0f);
    s.set(b + "/lim/an", 1.0f);
  }
  for (int k = 0; k < 4; ++k) s.m->fx_zuweisung_setze(0, k, true);   // the units keep their initial parameters
  s.m->setze_kanal_limiter(1.0, false);
  int idx[4];
  const double hz[4] = {110.0, 220.0, 330.0, 440.0};
  for (int i = 0; i < 4; ++i) {
    idx[i] = cdj::Mixer::kanal_index(strips[i]);
    PRUEF(idx[i] >= 0);
  }
  float ml[N] = {}, mr[N] = {}, cl[N] = {}, cr[N] = {};
  Fnv f;
  ProbeResult e;
  long t = 0;
  for (int b = 0; b < 32; ++b) {
    for (int k = 0; k < 4; ++k)
      for (int i = 0; i < N; ++i) {
        const double ph = 2.0 * PI * hz[k] * static_cast<double>(t + i) / 48000.0;
        s.m->eingang_l(idx[k])[i] += static_cast<float>(0.3 * std::sin(ph));
        s.m->eingang_r(idx[k])[i] += static_cast<float>(0.3 * std::sin(ph + 0.3));
      }
    s.m->fx_takt(static_cast<double>(t) / 22500.0, 128.0 / 60.0 / 48000.0);
    t += N;
    s.m->verarbeite(N, ml, mr, cl, cr);
    const float* out[4] = {ml, mr, cl, cr};
    for (int g = 0; g < 4; ++g)
      for (int i = 0; i < N; ++i) {
        f.f32(out[g][i]);
        e.sum[g] += static_cast<double>(out[g][i]);
        e.abs[g] += std::fabs(static_cast<double>(out[g][i]));
      }
    for (int k = 0; k < cdj::MIX_ZUEGE; ++k)
      for (int c = 0; c < 2; ++c) {
        const float* tap = s.m->kanalzug(k).abgriff(c);
        for (int i = 0; i < N; ++i) f.f32(tap[i]);
      }
    for (int g = 0; g < 4; ++g) {
      const float* l = s.m->fx_l(g);
      const float* r = s.m->fx_r(g);
      for (int i = 0; i < N; ++i) {
        f.f32(l[i]);
        f.f32(r[i]);
      }
    }
  }
  e.digest = f.h;
  return e;
}

// ---- all five -------------------------------------------------------------------------------------------------------------------

struct All {
  uint64_t d[5] = {};
  ProbeResult probe;
  KernResult kern;
};

All compute() {
  All a;
  {
    sw::ReglerTabelle t;
    const TableCopy c = copy_table(t);
    a.d[0] = digest_by_index(c);
    a.d[1] = digest_by_path(c);
  }
  {
    Scene s;
    a.d[2] = digest_mixer_fresh(s);
  }
  a.kern = run_kern_fresh();
  a.d[3] = a.kern.digest;
  a.probe = run_probe();
  a.d[4] = a.probe.digest;
  return a;
}

bool near_rel(double have, double want, double rel) { return std::fabs(have - want) <= rel * std::fmax(std::fabs(want), 1e-12); }

}  // namespace

int main(int argc, char** argv) {
  const bool record = argc > 1 && std::strcmp(argv[1], "--record") == 0;
  const std::string tc = toolchain::toolchain_text();
  const All have = compute();
  const All again = compute();
  std::printf("toolchain: %s\n", tc.c_str());
  for (int i = 0; i < 5; ++i) {
    std::printf("digest %s 0x%016" PRIx64 "\n", DIGEST_NAME[i], have.d[i]);
    PRUEF(have.d[i] == again.d[i]);   // two fresh builds give the same digests
  }
  for (int g = 0; g < 4; ++g) std::printf("probe signal %d: sum %a abs %a\n", g, have.probe.sum[g], have.probe.abs[g]);
  std::printf("kern_fresh: %d level reports, n_regler %d\n", have.kern.n_events, have.kern.n_regler);

  // ---- controls: each shows that a digest sees what it claims ----
  {
    sw::ReglerTabelle t;
    const TableCopy c = copy_table(t);
    PRUEF(c.rows.size() > 10);
    TableCopy changed = c;   // a changed value changes both table digests
    changed.rows[5].vorgabe += 1.0f;
    PRUEF(digest_by_index(changed) != digest_by_index(c));
    PRUEF(digest_by_path(changed) != digest_by_path(c));
    TableCopy swapped = c;   // a swap of two rows changes the index digest and not the path digest
    std::swap(swapped.rows[3], swapped.rows[4]);
    PRUEF(digest_by_index(swapped) != digest_by_index(c));
    PRUEF(digest_by_path(swapped) == digest_by_path(c));
  }
  {
    Scene s;
    s.set("bus/4/fader", -1.0f);   // a changed fresh state changes the mixer digest
    PRUEF(digest_mixer_fresh(s) != have.d[2]);
  }
  for (const char* n : {"pad/1", "pad/2", "bus/1", "bus/2", "bus/3", "bus/4", "master", "cue", "ein/1", "ein/2", "ein/3", "ein/4"}) {
    if (have.kern.level_names.count(n) == 0) std::fprintf(stderr, "fresh core: no level report named %s\n", n);
    PRUEF(have.kern.level_names.count(n) == 1);
  }
  PRUEF(have.kern.level_names.count("deck/1") == 0);   // nothing loaded: the deck channels do not report
  PRUEF(have.kern.level_names.count("deck/2") == 0);
  PRUEF(have.kern.n_regler == 0);   // a fresh core writes no row that differs from its default
  PRUEF(have.probe.abs[0] + have.probe.abs[1] > 1.0);
  if (record) PRUEF_ENDE();

  // ---- pins ----
  for (int i = 0; i < 2; ++i) {   // exact on every toolchain
    if (have.d[i] != RECORDED_DIGEST[i])
      std::fprintf(stderr, "digest %s 0x%016" PRIx64 " differs from the recorded 0x%016" PRIx64 "\n", DIGEST_NAME[i], have.d[i], RECORDED_DIGEST[i]);
    PRUEF(have.d[i] == RECORDED_DIGEST[i]);
  }
  if (have.d[0] != RECORDED_DIGEST[0] && have.d[1] == RECORDED_DIGEST[1])
    std::fprintf(stderr, "table: the row order changed (the content by path is the recorded one)\n");
  if (have.d[1] != RECORDED_DIGEST[1]) std::fprintf(stderr, "table: the row content changed\n");
  const bool same_toolchain = tc == RECORDED_TOOLCHAIN;
  bool bit_exact = true;
  for (int i = 2; i < 5; ++i) bit_exact = bit_exact && have.d[i] == RECORDED_DIGEST[i];
  if (bit_exact) {
    std::printf("bit-exact: digests 3 to 5 equal to the recorded ones%s\n", same_toolchain ? "" : " (on another toolchain string)");
  } else if (same_toolchain) {
    for (int i = 2; i < 5; ++i) {
      if (have.d[i] != RECORDED_DIGEST[i])
        std::fprintf(stderr, "digest %s 0x%016" PRIx64 " differs from the recorded 0x%016" PRIx64 "\n", DIGEST_NAME[i], have.d[i], RECORDED_DIGEST[i]);
      PRUEF(have.d[i] == RECORDED_DIGEST[i]);   // same toolchain, different digest: the console or the core changed, no tolerance
    }
  } else {
    std::printf("NOT bit-exact: digests 3 and 4 not comparable on this toolchain; pins from another toolchain (recorded: %s; this: %s). "
                "Comparing the probe sums with 1e-4 relative.\n", RECORDED_TOOLCHAIN, tc.c_str());
    for (int g = 0; g < 4; ++g) {
      PRUEF(std::fabs(have.probe.sum[g] - RECORDED_PROBE_SUM[g]) <= 1e-4 * std::fmax(RECORDED_PROBE_ABS[g], 1e-9));
      PRUEF(near_rel(have.probe.abs[g], RECORDED_PROBE_ABS[g], 1e-4));
    }
  }
  PRUEF_ENDE();
}
