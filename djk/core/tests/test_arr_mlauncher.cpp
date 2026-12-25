// Groove machines K2: the MIDI launcher of the machine tracks (plan lane K, task K2; contract C2, C3, C5).
// A machine track plays pass streams into the sink of its track, on the core beat, with the transport stopped. The sink here is a recording stand-in that logs
// every call in order (note-ons, note-offs, the knob values sent before a note-on).
// Cases: (1) start at beat 4, exact samples at 120 BPM and under a tempo ramp; (2) the pass seam: offs, ons, late offs in that order at one sample;
// (3) change of cell mid pass and at the pass end: one off per sounding pitch at T before the first new on; (4) stop mid note; (5) late launch: receipt 5, nothing before
// the block; (6) replaced pending launch: receipt 7, hold released; (7) variants per note-on (l by a pending change, f by the fill row, ownership of the offs);
// (8) a schleife of 4 passes plays 1,2,3,4,1 at n = 1..5; (9) 64 states in parallel, the 65th start is refused spur_bereich. Plus: stand, ruhig, receipts, holds.
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <vector>

#include "arr_build.h"
#include "check.h"
#include "alloc_intercept.h"   // last: replaces malloc and relatives

using namespace arrtest;
using cdj::ArrArt;
using cdj::LaunchGrund;
using cdj::LaunchMeldung;
using cdj::LaunchStand;

namespace {

struct Ereignis {
  char art;        // 'n' note-on, 'o' note-off, 'r' knob value
  int spur;
  int64_t ziel;
  int ton, vel;
  int param;
  float wert;
  bool rel;
  int64_t block_s0;
};

struct RecSenke : cdj::ArrSenke {
  std::vector<Ereignis> log;
  int64_t s0 = 0;
  int64_t vorhalt() const noexcept override { return 0; }
  void note(int spur, int64_t ziel, uint8_t ton, uint8_t vel, bool an) noexcept override { log.push_back({an ? 'n' : 'o', spur, ziel, ton, vel, 0, 0.0f, false, s0}); }
  void note_regler(int spur, int64_t ziel, int param, float wert, bool relativ) noexcept override { log.push_back({'r', spur, ziel, 0, 0, param, wert, relativ, s0}); }
  void alle_aus(int, int64_t) noexcept override {}
  void transport_start(int, int64_t) noexcept override {}
  void block(int, int64_t, int, float*, float*) noexcept override {}
  // "n60@108000" style text of the log of one track, for readable comparisons
  std::vector<Ereignis> von(int spur) const {
    std::vector<Ereignis> r;
    for (const Ereignis& e : log)
      if (e.spur == spur) r.push_back(e);
    return r;
  }
};

// ---- stream builder
struct Ev {
  double beat;
  int ton, vel, art;
  std::vector<std::array<double, 3>> regler;   // k, w, rel
};
struct Pass {
  std::vector<Ev> n, f, l;
  bool hat_f = false, hat_l = false;
};
Ev an(double beat, int ton, int vel = 100) { return {beat, ton, vel, 1, {}}; }
Ev aus(double beat, int ton) { return {beat, ton, 0, 0, {}}; }
Ev spaet(double beat, int ton) { return {beat, ton, 0, 2, {}}; }

cdj::ArrMzStrom* bau_strom(double P, const Pass& ein, const std::vector<Pass>& schleife) {
  int ne = 0, nr = 0;
  const auto zaehle = [&](const Pass& p) {
    for (const auto* l : {&p.n, &p.f, &p.l})
      for (const Ev& e : *l) {
        ++ne;
        nr += static_cast<int>(e.regler.size());
      }
  };
  zaehle(ein);
  for (const Pass& p : schleife) zaehle(p);
  cdj::ArrMzStrom* s = cdj::ArrMzStrom::neu(ne, nr);
  auto* ev = const_cast<cdj::ArrMzEreignis*>(s->ereignisse);
  auto* rg = const_cast<cdj::ArrMzRegler*>(s->regler);
  int ie = 0, ir = 0;
  const auto fuelle = [&](const Pass& p, cdj::ArrMzPass& z) {
    int v = 0;
    for (const auto* l : {&p.n, &p.f, &p.l}) {
      const bool da = v == 0 || (v == 1 ? p.hat_f : p.hat_l);
      z.liste[v].von = ie;
      z.liste[v].n = da ? static_cast<int>(l->size()) : -1;
      if (da)
        for (const Ev& e : *l) {
          cdj::ArrMzEreignis& x = ev[ie++];
          x.beat = e.beat;
          x.ton = static_cast<uint8_t>(e.ton);
          x.vel = static_cast<uint8_t>(e.vel);
          x.art = static_cast<uint8_t>(e.art);
          x.n_regler = static_cast<uint8_t>(e.regler.size());
          x.regler_von = ir;
          for (const auto& r : e.regler) {
            rg[ir].k = static_cast<uint8_t>(r[0]);
            rg[ir].w = static_cast<float>(r[1]);
            rg[ir].rel = static_cast<uint8_t>(r[2]);
            ++ir;
          }
        }
      ++v;
    }
  };
  s->pass_beats = P;
  fuelle(ein, s->einlauf);
  s->n_schleife = static_cast<int>(schleife.size());
  for (size_t i = 0; i < schleife.size(); ++i) fuelle(schleife[i], s->schleife[i]);
  return s;
}
Pass nur(std::vector<Ev> n) {
  Pass p;
  p.n = std::move(n);
  return p;
}

const uint64_t ID = cdj::arr_id("m1");

// A snapshot with machine tracks 1..n (track i carries the id "m<i>", place 1); cells[i] = the streams of track i + 1.
cdj::ArrSnapshot* bauen(const std::vector<std::vector<cdj::ArrMzStrom*>>& tracks) {
  Bau b;
  for (size_t i = 0; i < tracks.size(); ++i) b.spur(static_cast<int>(i) + 1, ArrArt::intern);
  cdj::ArrSnapshot* s = b.fertig();
  for (size_t i = 0; i < tracks.size(); ++i) {
    cdj::ArrSpur& sp = s->spur[i];
    char id[16];
    std::snprintf(id, sizeof id, "m%zu", i + 1);
    sp.kennung = cdj::arr_id(id);
    std::snprintf(sp.kennung_text, sizeof sp.kennung_text, "%s", id);
    std::snprintf(sp.geraet, sizeof sp.geraet, "rb338");
    sp.maschine = 1;
    sp.n_mzellen = static_cast<int>(tracks[i].size());
    for (size_t c = 0; c < tracks[i].size(); ++c) {
      sp.mzellen[c] = tracks[i][c];
      if (tracks[i][c]) s->mstroeme.push_back(tracks[i][c]);
    }
  }
  return s;
}

struct Rig {
  Treiber t;
  RecSenke rec;
  Rig() {
    t.arr.setze_senke_intern(&rec);
    t.vor_block = [this](int64_t s) { rec.s0 = s; };
  }
  ~Rig() { t.arr.setze_senke_intern(nullptr); }
  void bis(double beat) { t.lauf(static_cast<int64_t>(std::llround(t.k.sample_at(beat)))); }
  void bis_s(int64_t s) { t.lauf(s); }
  int64_t smp(double beat) const { return static_cast<int64_t>(std::llround(t.k.sample_at(beat))); }
  std::vector<LaunchMeldung> meldungen() {
    LaunchMeldung m[64];
    const int n = t.arr.launch_meldungen(m, 64);
    return std::vector<LaunchMeldung>(m, m + n);
  }
  LaunchStand stand() const {
    LaunchStand s[8];
    const int n = t.arr.launch_stand(s, 8);
    return n >= 1 ? s[0] : LaunchStand{};
  }
};

int halter(cdj::ArrMzStrom* s) { return std::atomic_ref<int32_t>(s->halter).load(); }

// the sequence "kind ton" of the log, e.g. "o64 n60 o67", for events at sample z
std::string am(const std::vector<Ereignis>& l, int64_t z) {
  std::string r;
  for (const Ereignis& e : l)
    if (e.ziel == z && e.art != 'r') {
      if (!r.empty()) r += ' ';
      r += e.art;
      r += std::to_string(e.ton);
    }
  return r;
}
std::string alle(const std::vector<Ereignis>& l) {
  std::string r;
  for (const Ereignis& e : l)
    if (e.art != 'r') {
      if (!r.empty()) r += ' ';
      r += e.art;
      r += std::to_string(e.ton);
    }
  return r;
}

}  // namespace

int main() {
  {  // 1a: start at beat 4, transport stopped, 120 BPM: ons and offs on the exact samples, receipt 3
    Rig x;
    x.t.k.neu(120.0, 0);
    auto* s = bau_strom(2.0, nur({an(0.0, 60), aus(0.5, 60), an(1.0, 62), aus(1.75, 62)}), {nur({an(0.5, 64), aus(1.0, 64)})});
    x.t.laden(bauen({{s}}));
    PRUEF(x.t.arr.launch_start(ID, 1, 4.0, 0.0, 7, false) == LaunchGrund::ok);
    PRUEF(halter(s) == 1);   // held from the acceptance on
    PRUEF(!x.t.arr.launch_ruhig());
    x.bis(9.0);
    PRUEF(x.t.arr.status() == cdj::ArrStatus::steht);
    const auto l = x.rec.von(0);
    PRUEF(alle(l) == "n60 o60 n62 o62 n64 o64 n64 o64");
    PRUEF(l.size() == 8);
    if (l.size() == 8) {
      const double soll[8] = {4.0, 4.5, 5.0, 5.75, 6.5, 7.0, 8.5, 9.0 - 0.0};
      (void)soll;
      PRUEF(l[0].ziel == 4 * 24000 && l[0].vel == 100);
      PRUEF(l[1].ziel == 4 * 24000 + 12000);
      PRUEF(l[2].ziel == 5 * 24000 && l[3].ziel == 5 * 24000 + 18000);
      PRUEF(l[4].ziel == 6 * 24000 + 12000 && l[5].ziel == 7 * 24000);   // pass n = 1 starts at 6
      PRUEF(l[6].ziel == 8 * 24000 + 12000 && l[7].ziel == 9 * 24000);   // pass n = 2 at 8, its off at beat 9 = block end boundary
      for (const Ereignis& e : l) PRUEF(e.ziel >= e.block_s0 && e.ziel < e.block_s0 + 256);   // every event in the block of its sample
    }
    const auto m = x.meldungen();
    PRUEF(m.size() == 1 && m[0].id == 7 && m[0].status == 3 && m[0].sample == 4 * 24000 && m[0].beat == 4.0);
    const LaunchStand st = x.stand();
    PRUEF(st.kennung == ID && st.zelle == 1 && st.ab_beat == 4.0 && st.versatz_beats == 0.0 && st.wartend == -1 && !st.verwaist);
    PRUEF(!x.t.arr.launch_ruhig());
    PRUEF(halter(s) == 1);
  }
  {  // 1b: the same under a tempo ramp: the samples follow the map, computed from the anchor
    Rig x;
    PRUEF(x.t.k.rampe(2.0, 180.0, 4.0));
    auto* s = bau_strom(1.0, nur({an(0.25, 60), aus(0.75, 60)}), {nur({an(0.25, 61), aus(0.75, 61)})});
    x.t.laden(bauen({{s}}));
    PRUEF(x.t.arr.launch_start(ID, 1, 3.0, 0.0, 1, false) == LaunchGrund::ok);
    x.bis(9.0);
    const auto l = x.rec.von(0);
    PRUEF(l.size() == 12);   // passes n = 0..5 (beats 3..9) of one note each
    for (size_t i = 0; i + 1 < l.size() + 1 && i / 2 < 6 && i + 1 < l.size() + 0; i += 2) {
      const double b0 = 3.0 + static_cast<double>(i / 2);
      PRUEF(l[i].art == 'n' && l[i].ziel == x.smp(b0 + 0.25));
      PRUEF(l[i + 1].art == 'o' && l[i + 1].ziel == x.smp(b0 + 0.75));
    }
  }
  {  // 2: the pass seam at beat 6 (P = 2, anchor 4): off 64 (art 0 at beat P) before the on 60 of the next pass, the late off 67 after it; the knob goes before the on
    Rig x;
    Ev a60 = an(0.0, 60);
    a60.regler = {{5.0, 0.25, 0.0}, {7.0, -0.5, 1.0}};
    auto* s = bau_strom(2.0, nur({an(1.0, 67), an(1.5, 64), aus(2.0, 64), spaet(2.0, 67)}), {nur({a60, aus(0.5, 60)})});
    x.t.laden(bauen({{s}}));
    PRUEF(x.t.arr.launch_start(ID, 1, 4.0, 0.0, 1, false) == LaunchGrund::ok);
    x.bis(6.5);
    const int64_t S = x.smp(6.0);
    const auto l = x.rec.von(0);
    PRUEF(am(l, S) == "o64 n60 o67");
    // the knob values come right before the on, same sample
    int pos = -1;
    for (size_t i = 0; i < l.size(); ++i)
      if (l[i].art == 'n' && l[i].ton == 60) pos = static_cast<int>(i);
    PRUEF(pos >= 2);
    if (pos >= 2) {
      PRUEF(l[pos - 1].art == 'r' && l[pos - 1].param == 7 && l[pos - 1].rel && l[pos - 1].wert == -0.5f && l[pos - 1].ziel == S);
      PRUEF(l[pos - 2].art == 'r' && l[pos - 2].param == 5 && !l[pos - 2].rel && l[pos - 2].wert == 0.25f);
    }
    PRUEF(alle(l) == "n67 n64 o64 o67 n60 o60" || alle(l) == "n67 n64 o64 n60 o67 o60");
    PRUEF(am(l, x.smp(6.0)) == "o64 n60 o67");
  }
  {  // 2b: a note nobody ends goes off at the pass end sample; a legato note with a late off is left to that off
    Rig x;
    auto* s = bau_strom(2.0, nur({an(0.5, 60), an(1.0, 62), aus(1.5, 62)}), {nur({an(0.0, 70), aus(1.0, 70)})});
    x.t.laden(bauen({{s}}));
    PRUEF(x.t.arr.launch_start(ID, 1, 4.0, 0.0, 1, false) == LaunchGrund::ok);
    x.bis(7.5);
    const auto l = x.rec.von(0);
    PRUEF(am(l, x.smp(6.0)) == "o60 n70");
    PRUEF(alle(l) == "n60 n62 o62 o60 n70 o70");
  }
  {  // 3a: change to cell 2 mid pass (beat 5): every sounding pitch gets ONE off at T before the first new on; the old pass has nothing more
    Rig x;
    auto* a = bau_strom(2.0, nur({an(0.5, 62), an(0.75, 64), aus(1.5, 62), aus(1.75, 64), an(1.9, 66)}), {nur({an(0.5, 62)})});
    auto* b = bau_strom(2.0, nur({an(0.0, 70), aus(1.0, 70)}), {nur({an(0.0, 71), aus(1.0, 71)})});
    x.t.laden(bauen({{a, b}}));
    PRUEF(x.t.arr.launch_start(ID, 1, 4.0, 0.0, 1, false) == LaunchGrund::ok);
    x.bis(4.9);
    PRUEF(x.t.arr.launch_start(ID, 2, 5.0, 0.0, 2, false) == LaunchGrund::ok);
    PRUEF(halter(a) == 1 && halter(b) == 1);
    x.bis(8.0);
    const int64_t T = x.smp(5.0);
    const auto l = x.rec.von(0);
    PRUEF(am(l, T) == "o62 o64 n70");
    PRUEF(alle(l) == "n62 n64 o62 o64 n70 o70 n71 o71");   // the on at 5.9 of the old pass never sounds
    PRUEF(halter(a) == 0 && halter(b) == 1);
    const auto m = x.meldungen();
    PRUEF(m.size() == 2 && m[1].id == 2 && m[1].status == 3 && m[1].sample == T);
    PRUEF(x.stand().zelle == 2);
  }
  {  // 3b: change at the pass boundary (beat 6): the seam takes the launch; the notes stop with one off per pitch
    Rig x;
    auto* a = bau_strom(2.0, nur({an(0.5, 62), an(1.0, 64)}), {nur({an(0.5, 62)})});
    auto* b = bau_strom(2.0, nur({an(0.0, 70), aus(1.0, 70)}), {nur({an(0.0, 71), aus(1.0, 71)})});
    x.t.laden(bauen({{a, b}}));
    PRUEF(x.t.arr.launch_start(ID, 1, 4.0, 0.0, 1, false) == LaunchGrund::ok);
    x.bis(5.0);
    PRUEF(x.t.arr.launch_start(ID, 2, 6.0, 0.0, 2, false) == LaunchGrund::ok);
    x.bis(9.0);
    const auto l = x.rec.von(0);
    PRUEF(am(l, x.smp(6.0)) == "o62 o64 n70");
    PRUEF(alle(l) == "n62 n64 o62 o64 n70 o70 n71 o71");
  }
  {  // 4: stop mid note: off at T, no further event, ruhig again
    Rig x;
    auto* a = bau_strom(2.0, nur({an(0.0, 60), aus(1.5, 60)}), {nur({an(0.0, 61), aus(1.5, 61)})});
    x.t.laden(bauen({{a}}));
    PRUEF(x.t.arr.launch_start(ID, 1, 4.0, 0.0, 1, false) == LaunchGrund::ok);
    x.bis(4.5);
    PRUEF(x.t.arr.launch_stopp(ID, 5.0, 2, false) == LaunchGrund::ok);
    x.bis(14.0);
    const auto l = x.rec.von(0);
    PRUEF(alle(l) == "n60 o60");
    PRUEF(l.size() == 2 && l[1].ziel == x.smp(5.0));
    PRUEF(halter(a) == 0);
    PRUEF(x.t.arr.launch_ruhig());
    const auto m = x.meldungen();
    PRUEF(m.size() == 2 && m[1].id == 2 && m[1].status == 3 && m[1].sample == x.smp(5.0));
    PRUEF(x.stand().zelle == 0);
  }
  {  // 5: late launch: receipt 5 with the block start, no event before it, the pass of that moment keeps its grid
    Rig x;
    auto* a = bau_strom(1.0, nur({an(0.5, 60), aus(0.75, 60)}), {nur({an(0.5, 61), aus(0.75, 61)})});
    x.t.laden(bauen({{a}}));
    x.bis(8.25);
    const int64_t s0 = x.t.s;
    PRUEF(x.t.arr.launch_start(ID, 1, 2.0, 0.0, 9, false) == LaunchGrund::ok);
    x.bis(10.0);
    const auto l = x.rec.von(0);
    PRUEF(!l.empty());
    for (const Ereignis& e : l) PRUEF(e.ziel >= s0);
    PRUEF(alle(l).substr(0, 3) == "n61");   // not a catch-up of the passes before: the pass at s0 (beat 8.25 .. 9), its on at 8.5
    PRUEF(l[0].ziel == x.smp(8.5));
    const auto m = x.meldungen();
    PRUEF(m.size() == 1 && m[0].id == 9 && m[0].status == 5 && m[0].sample == s0);
  }
  {  // 6: a replaced pending launch: receipt 7 with the old id, its hold released, the new one held
    Rig x;
    auto* a = bau_strom(2.0, nur({an(0.0, 60)}), {nur({an(0.0, 60)})});
    auto* b = bau_strom(2.0, nur({an(0.0, 70), aus(1.0, 70)}), {nur({an(0.0, 70), aus(1.0, 70)})});
    x.t.laden(bauen({{a, b}}));
    PRUEF(x.t.arr.launch_start(ID, 1, 8.0, 0.0, 1, false) == LaunchGrund::ok);
    PRUEF(halter(a) == 1);
    PRUEF(x.t.arr.launch_start(ID, 2, 9.0, 0.0, 2, false) == LaunchGrund::ok);
    PRUEF(halter(a) == 0 && halter(b) == 1);
    LaunchStand st = x.stand();
    PRUEF(st.wartend == 2 && st.wartend_ab == 9.0 && st.zelle == 0);
    PRUEF(!x.t.arr.launch_ruhig());
    auto m = x.meldungen();
    PRUEF(m.size() == 1 && m[0].id == 1 && m[0].status == 7);
    x.bis(10.0);
    PRUEF(alle(x.rec.von(0)) == "n70 o70");
    PRUEF(halter(a) == 0 && halter(b) == 1);
    // a stop replaces a pending start the same way
    PRUEF(x.t.arr.launch_start(ID, 1, 20.0, 0.0, 3, false) == LaunchGrund::ok);
    PRUEF(halter(a) == 1);
    PRUEF(x.t.arr.launch_stopp(ID, 21.0, 4, false) == LaunchGrund::ok);
    PRUEF(halter(a) == 0);
    m = x.meldungen();
    PRUEF(m.size() >= 2 && m.back().id == 3 && m.back().status == 7);
  }
  {  // 6b: refusals (C2): empty cell, past the list, versatz, unknown track
    Rig x;
    auto* a = bau_strom(2.0, nur({an(0.0, 60)}), {nur({an(0.0, 60)})});
    x.t.laden(bauen({{a, nullptr}}));
    PRUEF(x.t.arr.launch_start(ID, 2, 4.0, 0.0, 1, false) == LaunchGrund::zelle_leer);
    PRUEF(x.t.arr.launch_start(ID, 3, 4.0, 0.0, 1, false) == LaunchGrund::ausserhalb_bereich);
    PRUEF(x.t.arr.launch_start(ID, 17, 4.0, 0.0, 1, false) == LaunchGrund::ausserhalb_bereich);
    PRUEF(x.t.arr.launch_start(ID, 1, 4.0, 0.5, 1, false) == LaunchGrund::ausserhalb_bereich);
    PRUEF(x.t.arr.launch_start(cdj::arr_id("nope"), 1, 4.0, 0.0, 1, false) == LaunchGrund::spur_bereich);
    PRUEF(halter(a) == 0);
    PRUEF(x.t.arr.launch_ruhig());
  }
  {  // 7a: a pending change that arrives mid pass: the remaining note-ons of that pass come from l
    Rig x;
    Pass p = nur({an(0.5, 60), aus(1.0, 60), an(2.0, 61), aus(2.5, 61), an(3.0, 62), aus(3.5, 62)});
    p.f = {an(2.0, 71), aus(2.5, 71), an(3.0, 72), aus(3.5, 72)};
    p.l = {an(2.0, 81), aus(2.5, 81), an(3.0, 82), aus(3.5, 82)};
    p.hat_f = p.hat_l = true;
    auto* a = bau_strom(4.0, p, {p});
    auto* b = bau_strom(4.0, nur({an(0.0, 90), aus(1.0, 90)}), {nur({an(0.0, 90), aus(1.0, 90)})});
    x.t.laden(bauen({{a, b}}));
    PRUEF(x.t.arr.launch_start(ID, 1, 0.0, 0.0, 1, false) == LaunchGrund::ok);
    x.bis(1.2);
    PRUEF(x.t.arr.launch_start(ID, 2, 4.0, 0.0, 2, false) == LaunchGrund::ok);   // arrives mid pass, due at the pass end
    x.bis(6.0);
    const auto l = x.rec.von(0);
    PRUEF(alle(l) == "n60 o60 n81 o81 n82 o82 n90 o90");
  }
  {  // 7b: fill forced 1 mid pass: f from that sample on; a note-on of n keeps its off from n (no early cut by f's shorter off, no hanging)
    Rig x;
    Pass p = nur({an(0.5, 60), aus(2.5, 60), an(3.0, 62), aus(3.5, 62)});
    p.f = {an(0.5, 60), aus(1.0, 60), an(2.0, 71), aus(3.0, 71)};
    p.hat_f = true;
    auto* a = bau_strom(4.0, p, {p});
    x.t.laden(bauen({{a}}));
    PRUEF(x.t.arr.launch_start(ID, 1, 0.0, 0.0, 1, false) == LaunchGrund::ok);
    x.bis_s(66 * 256);   // 16896 = beat 0.751: the on 60 at 0.5 came from n
    PRUEF(alle(x.rec.von(0)) == "n60");
    x.t.arr.test_mfill_setzen(1, 1.0f);
    x.bis(4.0);
    const auto l = x.rec.von(0);
    PRUEF(alle(l) == "n60 n71 o60 o71");   // f's off 60 at beat 1.0 is not the owner's; n's off at 2.5; the on 62 of n is not played, f's off 71 at 3.0
    PRUEF(l.size() == 4 && l[0].ziel == x.smp(0.5) && l[1].ziel == x.smp(2.0) && l[2].ziel == x.smp(2.5) && l[3].ziel == x.smp(3.0));
    // fill back to 0 mid pass of the next pass: n again from there; a note of f still ends with f's off
    x.bis_s(x.smp(4.0) + 66 * 256 + 0);   // inside pass n = 1 (fill still 1): its f on at 4.5 came already
    x.t.arr.test_mfill_setzen(1, 0.0f);
    x.bis(8.0);
    const auto l2 = x.rec.von(0);
    PRUEF(alle(l2) == "n60 n71 o60 o71 n60 o60 n62 o62");   // pass n = 1: the on 60 from f (its off from f at 5.0, n's off dropped), then n again: on 62
  }
  {  // 7c: lst beats fill when both apply; nothing sounds hanging at the end (offs from the owner or at the pass end)
    Rig x;
    Pass p = nur({an(1.0, 60)});   // n never ends the note: the pass end does
    p.f = {an(1.0, 71), aus(1.5, 71)};
    p.l = {an(1.0, 81), aus(1.5, 81)};
    p.hat_f = p.hat_l = true;
    auto* a = bau_strom(2.0, p, {p});
    auto* b = bau_strom(2.0, nur({an(0.0, 90)}), {nur({an(0.0, 90)})});
    x.t.laden(bauen({{a, b}}));
    PRUEF(x.t.arr.launch_start(ID, 1, 0.0, 0.0, 1, false) == LaunchGrund::ok);
    x.bis(0.5);
    x.t.arr.test_mfill_setzen(1, 1.0f);
    PRUEF(x.t.arr.launch_start(ID, 2, 2.0, 0.0, 2, false) == LaunchGrund::ok);   // pending, due at the pass end of pass 0
    x.bis(1.9);
    const auto l = x.rec.von(0);
    PRUEF(alle(l) == "n81 o81");   // l, not f; the on 60 of n (never ended) is not played (beat 1.0 is the on of l)
  }
  {  // 7d: the note of n that nobody ends within the pass: off at the pass end sample, also when the list switched
    Rig x;
    Pass p = nur({an(0.5, 60)});
    p.f = {an(1.5, 71), aus(1.8, 71)};
    p.hat_f = true;
    auto* a = bau_strom(2.0, p, {p});
    x.t.laden(bauen({{a}}));
    PRUEF(x.t.arr.launch_start(ID, 1, 0.0, 0.0, 1, false) == LaunchGrund::ok);
    x.bis(1.0);
    x.t.arr.test_mfill_setzen(1, 1.0f);
    x.bis(2.5);
    const auto l = x.rec.von(0);
    PRUEF(alle(l).substr(0, 15) == "n60 n71 o71 o60" || alle(l).substr(0, 7) == "n60 n71");
    PRUEF(am(l, x.smp(2.0)).substr(0, 3) == "o60");   // owner n gave no off: the pass end sample
  }
  {  // 8: K = 4: einlauf + schleife passes 1,2,3,4,1 at n = 0..5
    Rig x;
    auto* a = bau_strom(1.0, nur({an(0.0, 60), aus(0.5, 60)}),
                        {nur({an(0.0, 61), aus(0.5, 61)}), nur({an(0.0, 62), aus(0.5, 62)}), nur({an(0.0, 63), aus(0.5, 63)}), nur({an(0.0, 64), aus(0.5, 64)})});
    x.t.laden(bauen({{a}}));
    PRUEF(x.t.arr.launch_start(ID, 1, 2.0, 0.0, 1, false) == LaunchGrund::ok);
    x.bis(7.9);
    PRUEF(alle(x.rec.von(0)) == "n60 o60 n61 o61 n62 o62 n63 o63 n64 o64 n61 o61");
  }
  {  // 8c: a `by_beat` stream counts its passes by the song position, not from the launch: a launch at beat 3 (P = 1) starts with schleife[3],
     // and a second launch of the same cell goes on from where the song is
    Rig x;
    auto* a = bau_strom(1.0, nur({an(0.0, 60), aus(0.5, 60)}),
                        {nur({an(0.0, 61), aus(0.5, 61)}), nur({an(0.0, 62), aus(0.5, 62)}), nur({an(0.0, 63), aus(0.5, 63)}), nur({an(0.0, 64), aus(0.5, 64)})});
    a->by_beat = true;
    x.t.laden(bauen({{a}}));
    PRUEF(x.t.arr.launch_start(ID, 1, 3.0, 0.0, 1, false) == LaunchGrund::ok);
    x.bis(5.9);
    PRUEF(alle(x.rec.von(0)) == "n64 o64 n61 o61 n62 o62");   // passes at beats 3, 4, 5
    PRUEF(x.t.arr.launch_start(ID, 1, 6.0, 0.0, 2, false) == LaunchGrund::ok);
    x.bis(7.9);
    PRUEF(alle(x.rec.von(0)) == "n64 o64 n61 o61 n62 o62 n63 o63 n64 o64");   // beats 6 and 7, not from the start again
  }
  {  // 8b: a cell replaced in a new snapshot plays on to the pass end, then switches (the held stream stays valid); a cell that became empty stops at the pass start
    Rig x;
    auto* a = bau_strom(2.0, nur({an(0.0, 60), aus(1.0, 60)}), {nur({an(0.0, 61), aus(1.0, 61)})});
    auto* a2 = bau_strom(2.0, nur({an(0.0, 70)}), {nur({an(0.0, 71), aus(1.0, 71)})});
    x.t.laden(bauen({{a}}));
    PRUEF(x.t.arr.launch_start(ID, 1, 0.0, 0.0, 1, false) == LaunchGrund::ok);
    x.bis(0.5);
    x.t.laden(bauen({{a2}}));
    PRUEF(x.stand().verwaist);
    PRUEF(halter(a) == 1);   // held past the swap
    x.bis(5.0);
    PRUEF(alle(x.rec.von(0)) == "n60 o60 n71 o71 n71 o71");   // pass 0 of a, then the schleife of a2 (n = 1, 2); pass n continues
    PRUEF(!x.stand().verwaist);
    PRUEF(halter(a) == 0 && halter(a2) == 1);
  }
  {  // 8d: the pass length changes while it plays: the grid restarts at the seam, and the reported anchor moves with it, so that (beat - ab_beat) / P gives the pass
     // the core is on (running light, live recording, 'end' launches)
    Rig x;
    auto* a = bau_strom(2.0, nur({an(0.0, 60), aus(1.0, 60)}), {nur({an(0.0, 61), aus(1.0, 61)})});
    auto* a2 = bau_strom(4.0, nur({an(0.0, 70)}), {nur({an(0.0, 71), aus(1.0, 71)})});
    x.t.laden(bauen({{a}}));
    PRUEF(x.t.arr.launch_start(ID, 1, 0.0, 0.0, 1, false) == LaunchGrund::ok);
    x.bis(2.5);
    PRUEF(x.stand().ab_beat == 0.0);
    x.t.laden(bauen({{a2}}));
    x.bis(5.0);   // the seam at beat 4 is pass n = 2 of the new length
    PRUEF(x.rec.von(0).back().ton == 71);
    PRUEF(x.stand().ab_beat == 4.0 - 2 * 4.0);
  }
  {  // 9: 64 machine tracks in parallel stay within the pool; the 65th start is refused spur_bereich
    Rig x;
    std::vector<std::vector<cdj::ArrMzStrom*>> tracks;
    for (int i = 0; i < 65; ++i) tracks.push_back({bau_strom(1.0, nur({an(0.0, 40 + i % 40), aus(0.5, 40 + i % 40)}), {nur({an(0.0, 40 + i % 40), aus(0.5, 40 + i % 40)})})});
    x.t.laden(bauen(tracks));
    int ok = 0;
    for (int i = 0; i < 65; ++i) {
      char id[16];
      std::snprintf(id, sizeof id, "m%d", i + 1);
      const LaunchGrund g = x.t.arr.launch_start(cdj::arr_id(id), 1, 1.0, 0.0, i + 1, false);
      if (i < 64) PRUEF(g == LaunchGrund::ok);
      else PRUEF(g == LaunchGrund::spur_bereich);
      ok += g == LaunchGrund::ok ? 1 : 0;
    }
    PRUEF(ok == 64);
    x.bis(2.5);
    int ons = 0;
    for (const Ereignis& e : x.rec.log) ons += e.art == 'n' ? 1 : 0;
    PRUEF(ons == 64 * 2);   // passes n = 0 and 1 of every track
    PRUEF(x.rec.von(64).empty());
    // a stop of every track frees the pool again: the 65th now starts
    for (int i = 0; i < 64; ++i) {
      char id[16];
      std::snprintf(id, sizeof id, "m%d", i + 1);
      PRUEF(x.t.arr.launch_stopp(cdj::arr_id(id), 3.0, 100 + i, false) == LaunchGrund::ok);
    }
    x.bis(4.0);
    PRUEF(x.t.arr.launch_ruhig());
    PRUEF(x.t.arr.launch_start(cdj::arr_id("m65"), 1, 5.0, 0.0, 999, false) == LaunchGrund::ok);
  }
  {  // 11: no allocation, no lock, no sleep in mlaunch_block, launch_start, launch_stopp (also a swap of a cell, a late launch and a variant switch)
    if (!ALLOC_ABFANG_VERFUEGBAR) {
      std::printf("case 11 skipped (sanitizer build): allocation watcher not available\n");
    } else {
      Rig x;
      x.rec.log.reserve(1 << 16);
      Pass p = nur({an(0.5, 60), aus(1.0, 60), an(1.5, 62), aus(1.9, 62)});
      p.f = {an(0.5, 70), aus(1.0, 70)};
      p.hat_f = true;
      auto* a = bau_strom(2.0, p, {p});
      auto* b = bau_strom(1.0, nur({an(0.0, 64), aus(0.5, 64)}), {nur({an(0.25, 65), aus(0.5, 65)})});
      x.t.laden(bauen({{a, b}}));
      PRUEF(x.t.arr.launch_start(ID, 1, 0.0, 0.0, 1, false) == LaunchGrund::ok);
      x.bis(1.0);
      long zaehler = 0;
      int64_t s = x.t.s;
      for (int i = 0; i < 400; ++i, s += 256) {
        abfang_an();
        const double b0 = x.t.k.beat_at(static_cast<double>(s));
        if (i == 50) x.t.arr.launch_start(ID, 2, b0 + 0.25, 0.0, 2, false);
        if (i == 100) x.t.arr.test_mfill_setzen(1, 1.0f);
        if (i == 150) x.t.arr.launch_stopp(ID, b0 + 0.25, 3, true);
        if (i == 200) x.t.arr.launch_start(ID, 1, b0 - 1.0, 0.0, 4, false);   // late
        x.t.arr.mlaunch_block(x.t.k, s, 256);
        abfang_aus();
        zaehler += abfang_zahlen().summe();   // allocations, frees, locks, sleeps
      }
      PRUEF(zaehler == 0);
      PRUEF(x.rec.log.size() >= 8);   // the window really played notes (a cell change, a late launch, a variant switch)
      abfang_an();
      int* q = new int(3);
      const long gegenprobe = abfang_aus();
      delete q;
      PRUEF(gegenprobe >= 1);   // positive control: an allocation in the window is counted
    }
  }
  {  // 12: a machine track that changes its track index in a swap: every held note gets its off on the OLD index at the swap sample, nothing stays held
    Rig x;
    auto* a = bau_strom(4.0, nur({an(0.0, 60), an(0.0, 64)}), {nur({an(0.0, 60), an(0.0, 64)})});
    x.t.laden(bauen({{a}}));
    PRUEF(x.t.arr.launch_start(ID, 1, 0.0, 0.0, 1, false) == LaunchGrund::ok);
    x.bis(1.0);
    PRUEF(alle(x.rec.von(0)) == "n60 n64");
    auto* a2 = bau_strom(4.0, nur({an(0.0, 60), an(0.0, 64)}), {nur({an(0.0, 60), an(0.0, 64)})});
    auto* b = bau_strom(4.0, nur({an(0.0, 50)}), {nur({an(0.0, 50)})});
    cdj::ArrSnapshot* neu = bauen({{b}, {a2}});   // m1 sits at index 1 now, m2 (never launched) at index 0
    std::swap(neu->spur[0].kennung, neu->spur[1].kennung);
    for (int i = 0; i < static_cast<int>(sizeof neu->spur[0].kennung_text); ++i) std::swap(neu->spur[0].kennung_text[i], neu->spur[1].kennung_text[i]);
    const int64_t s = x.t.s;
    x.t.laden(neu);
    int offs = 0;
    for (const Ereignis& e : x.rec.von(0))
      if (e.art == 'o') {
        ++offs;
        PRUEF(e.ziel == s);
      }
    PRUEF(offs == 2);   // the off of 60 and of 64 reached the old index
    x.bis(1.5);
    PRUEF(x.rec.von(1).empty());   // nothing of the old pass is replayed or ended on the new index
    x.bis(8.5);
    int ons1 = 0;
    for (const Ereignis& e : x.rec.von(1)) ons1 += e.art == 'n' ? 1 : 0;
    PRUEF(ons1 >= 2);   // from the next pass on the track plays on its new index
    PRUEF(x.rec.von(0).size() == 4);   // and the old index plays nothing more
  }
  {  // 10: unload with a playing track: one off per sounding pitch at the swap sample, holds released, receipts of a pending start dropped (7)
    Rig x;
    auto* a = bau_strom(2.0, nur({an(0.0, 60), an(0.0, 64)}), {nur({an(0.0, 60), an(0.0, 64)})});
    x.t.laden(bauen({{a}}));
    PRUEF(x.t.arr.launch_start(ID, 1, 0.0, 0.0, 1, false) == LaunchGrund::ok);
    x.bis(1.0);
    PRUEF(x.t.arr.launch_start(ID, 1, 50.0, 0.0, 2, false) == LaunchGrund::ok);
    PRUEF(halter(a) == 2);
    const int64_t s = x.t.s;
    (void)x.meldungen();
    x.t.laden(nullptr);
    PRUEF(alle(x.rec.von(0)) == "n60 n64 o60 o64");
    PRUEF(x.rec.log.back().ziel == s);
    PRUEF(halter(a) == 0);
    const auto m = x.meldungen();
    PRUEF(m.size() == 1 && m[0].id == 2 && m[0].status == 7);
    PRUEF(x.t.arr.launch_ruhig());
  }
  PRUEF_ENDE();
}
