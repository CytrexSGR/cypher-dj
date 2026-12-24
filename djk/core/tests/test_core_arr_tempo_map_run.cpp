// Tempo map 2 task 1 (E1): a freeze (/k/arr/freeze) and a tap (/k/arr/abgriff) arm the project's tempo map like the export run does, so their window is the map integral of
// the range and not the range at the constant tempo of the clock.
// The harness Kern starts at 128 BPM. Before each run the master is brought to the map's tempo at the run's von_beat with a one beat ramp of the source "andreas" (what the
// server's tempoAnMaster(von) does); the reference is a Karte alone at that tempo with the entries behind von armed relative to von (case (h) of test_kern_arr_tempo_karte).
//   (a) freeze [0, 140) of track 1 under the map {120; [64,140,1], [96,100,32]}: receipt 1, no 6; the frames are the map integral of 142 beats (3,367,068 samples), not the
//       3,408,000 of the constant 120 BPM window; the transport stops where the window ends; the run completes (receipt 3, return 0)
//   (b) freeze [70, 140) and [110, 140): the second starts inside the ramp (124.0967 BPM) and is 18 beats of ramp plus 14 beats at 100
//   (c) tap [56, 132), art 3, point 1: frames 1,735,068 (the map integral is 36.147253 s); the window starts one path latency after the origin
//   (d) refusals: a waiting ramp of "leitstand" still refuses the freeze and the tap (tempo_rampe); so does a ramp of the map that runs on the clock after a stop inside it
//   (e) ramps during a run: a ramp of "cypher" is refused tempo_karte and the freeze ends with 3; a ramp of "andreas" aborts it (7 abbruch)
//   (e2) the map switched off during a freeze or a tap aborts it (7 abbruch)
//   (e3) the map switched off or overridden BEFORE the window is fixed (in the block of the request, the map not yet armed) ends a freeze, a tap or an export run too: 7 abbruch
//        and no sound at the base tempo; a run without a map and a run whose map stays on end as before
//   (f) capacity: 31 steps, all armed in the first cycle of the freeze, the frames equal the reference
//   (g) arming must be complete before the run's transport starts: with 59 of the 64 segments taken the run ends with 7 abbruch, never with a wrong window
// Task 2 (E1, the core proof, no production code): track 1 is the internal RB-338 with a note on every beat 0..139.
//   (h0) the instrument is sample-deterministic: two live runs at constant tempo are bit-equal
//   (h)  the freeze file of von 0, 70 and 110 equals the PM post point of a live start at the same von (the freeze is taken before the pan law, so the live signal is divided
//        by cos(pi/4)) within 1e-6 over the whole window; the note onsets of the live run lie within one block of the reference clock
//   (i)  the tap of art 3 point 1 over [56, 132) equals the PM post point of a live start at 56 within 1e-6 (no pan law)
#include <cmath>
#include <cstdio>
#include <memory>
#include <string>
#include <vector>

#include "arr_run.h"
#include "cypherdj/arr_export_run.h"
#include "cypherdj/arr_tempo_map.h"
#include "cypherdj/tempo_plan.h"
#include "cypherdj/clock.h"

bool g_waechter = false;

using k35::N;

namespace {

struct Eintrag {
  double beat, bpm, rampe;
};

std::string karte_json(double basis, const std::vector<Eintrag>& e) {
  char b[160];
  std::snprintf(b, sizeof b, "{\"basis_bpm\":%.17g,\"punkte\":[", basis);
  std::string s = b;
  for (size_t i = 0; i < e.size(); ++i) {
    std::snprintf(b, sizeof b, "%s[%.17g,%.17g,%.17g]", i ? "," : "", e[i].beat, e[i].bpm, e[i].rampe);
    s += b;
  }
  return s + "]}";
}

struct Aufbau {
  k35::Arbeitsbestand ab;
  std::unique_ptr<arr35::Lauf> x;
  double basis;
  std::vector<Eintrag> eintraege;
  // e: the entries of the map (empty: a playback without a map)
  // instrument: track 1 is the internal RB-338 with one short note on every beat 0..139 (task 2), else an audio clip
  Aufbau(const char* name, double basis_bpm, const std::vector<Eintrag>& e, bool instrument = false) : ab(name), basis(basis_bpm), eintraege(e) {
    x.reset(new arr35::Lauf(ab.pfad, name));
    std::string sp;
    if (instrument) {
      sp = "{\"nr\":1,\"art\":\"intern\",\"geraet\":\"rb338\",\"parameter\":{\"cutoff\":0.3},\"noten\":[";
      for (int i = 0; i < 140; ++i) {
        char n[120];
        std::snprintf(n, sizeof n, "%s{\"id\":\"c1/n%d\",\"beat\":%d,\"laenge\":0.25,\"ton\":45,\"vel\":100}", i ? "," : "", i, i);
        sp += n;
      }
      sp += "]}";
    } else {
      const std::string audio = x->ordner.audio('a', 1000000, 0.1f);
      sp = "{\"nr\":1,\"art\":\"audio\",\"clips\":[" + x->ordner.clip("c1", 0.0, 32.0, audio, 1000000) + "]}";
    }
    if (e.empty()) {
      x->laden(1, sp, "andreas");
    } else {
      x->ordner.roh(1, "{\"format\":\"cypherdj-arr/2\",\"nr\":1,\"tempo_karte\":" + karte_json(basis_bpm, e) + ",\"spuren\":[" + sp + "]}");
      cdj::ArrLadeErgebnis l = cdj::lade_wiedergabe(x->ordner.pfad, 1, x->cache);
      PRUEF(l.snap != nullptr);
      if (!l.snap) std::printf("load: %s %s\n", l.grund.c_str(), l.meldung.c_str());
      cdj::Befehl b = x->neu(cdj::Befehl::ARR_LADEN, "andreas");
      b.zeiger = l.snap.release();
      b.arr_nr = 1;
      x->sende(b);
    }
    x->zyklen(x->kern->sample() + 4 * N);
  }
  const cdj::Arrangement& arr() const { return x->kern->arrangement(); }
  cdj::Arrangement& arr_w() { return const_cast<cdj::Arrangement&>(x->kern->arrangement()); }
  const cdj::Karte& karte() const { return x->kern->karte(); }
  void bis(int64_t s) { x->zyklen(s); }
  void zyklus() { x->zyklen(x->kern->sample() + N); }
  bool bis_quittung(int64_t id, int32_t st, int max_zyklen = 60000) {
    for (int i = 0; i < max_zyklen && !x->quittung(id, st); ++i) zyklus();
    return x->quittung(id, st) != nullptr;
  }
  // the map's tempo at project beat p as the core reads it from the snapshot
  double tempo_bei(double p) const { return cdj::tempo_bei(*arr().snapshot(), p); }
  int64_t rampe(double ab_beat, double ziel, double dauer, const char* quelle) {
    cdj::Befehl r = x->neu(cdj::Befehl::TEMPO_RAMPE, quelle);
    r.ab_beat = ab_beat;
    r.ziel_bpm = ziel;
    r.dauer_beats = dauer;
    return x->sende(r);
  }
  double jetzt_beat() const { return karte().beat_at(static_cast<double>(x->kern->sample())); }
  // what the server's tempoAnMaster does: the master to `bpm` over one beat, then wait for receipt 3 and let the finished segments go
  void master_auf(double bpm) {
    const int64_t id = rampe(std::ceil(jetzt_beat()) + 2.0, bpm, 1.0, "andreas");
    PRUEF(bis_quittung(id, 3, 4000));
    for (int i = 0; i < 16; ++i) zyklus();
  }
  // the frames of a run over `dauer` beats from project beat `von` on the reference clock
  int64_t soll(double von, double dauer) const {
    cdj::Karte ref(tempo_bei(von), 0);
    for (const Eintrag& e : eintraege) {
      const double ende = e.beat + e.rampe;
      if (ende <= von) continue;
      const double ab = e.beat < von ? von : e.beat;
      PRUEF(ref.rampe(ab - von, e.bpm, ende - ab));
    }
    return std::llround(ref.sample_at(dauer));
  }
  int64_t ursprung() const { return arr().zustand(karte(), x->kern->sample()).ursprung_sample; }
};

std::unique_ptr<cdj::ArrFreeze> freeze_auftrag(int spur, double von, double bis) {
  auto f = std::make_unique<cdj::ArrFreeze>();
  f->spur = spur;
  f->kennung = 3;
  f->von_beat = von;
  f->bis_beat = bis;
  f->kap = static_cast<int64_t>((bis - von + cdj::ARR_FREEZE_NACHLAUF) * 48000.0) + 2;
  f->daten.assign(static_cast<size_t>(f->kap) * 2, 0.0f);
  return f;
}

int64_t freeze(Aufbau& a, cdj::ArrFreeze* f, const char* quelle = "andreas") {
  cdj::Befehl b = a.x->neu(cdj::Befehl::ARR_FREEZE, quelle);
  b.nr = f->spur;
  b.zeiger = f;
  return a.x->sende(b);
}

std::unique_ptr<cdj::ArrAbgriff> abgriff_auftrag(int art, int nr, int punkt, double von, double bis) {
  auto f = std::make_unique<cdj::ArrAbgriff>();
  f->art = art;
  f->nr = nr;
  f->punkt = punkt;
  f->kennung = 3;
  f->von_beat = von;
  f->bis_beat = bis;
  f->kap = static_cast<int64_t>((bis - von) * 48000.0) + 2;
  f->daten.assign(static_cast<size_t>(f->kap) * 2, 0.0f);
  return f;
}

int64_t abgriff(Aufbau& a, cdj::ArrAbgriff* f, const char* quelle = "andreas") {
  cdj::Befehl b = a.x->neu(cdj::Befehl::ARR_ABGRIFF, quelle);
  b.nr = f->nr;
  b.zeiger = f;
  return a.x->sende(b);
}

const std::vector<Eintrag> KARTE = {{64.0, 140.0, 1.0}, {96.0, 100.0, 32.0}};

// ---- task 2: the freeze and the tap against the live playback ----

// a live transport start at beat `von` (the master already at the map's tempo there), recorded until `frames` samples after its onset
struct Live {
  int64_t start_s = -1;
  std::vector<float> pm;   // the PM post point of the kern, index = kern sample
};

Live live(Aufbau& a, double von, int64_t frames) {
  Live r;
  const int64_t sid = a.x->start(von, 0);
  for (int i = 0; i < 4000 && !a.x->quittung(sid, 2); ++i) a.x->lauf(a.x->kern->sample() + N);
  const k35::Q* q = a.x->quittung(sid, 2);
  PRUEF(q != nullptr);
  if (!q) return r;
  r.start_s = q->sample;
  a.x->lauf(r.start_s + frames + 4 * N);
  r.pm = a.x->pm_l;
  return r;
}

// the maximum absolute difference of `soll(j) / teiler` and the tap `ist(j)` over j in [0, n), and the peak of `ist`
struct Abstand {
  double max = 0.0, spitze = 0.0;
  int64_t erste = -1;
};

template <class F, class G>
Abstand vergleiche(int64_t n, F ist, G soll, double teiler) {
  Abstand d;
  for (int64_t j = 0; j < n; ++j) {
    const double i = ist(j), s = soll(j) / teiler;
    d.spitze = std::max(d.spitze, std::fabs(i));
    const double e = std::fabs(i - s);
    if (e > d.max) d.max = e;
    if (e > 1e-6 && d.erste < 0) d.erste = j;
  }
  return d;
}

}  // namespace

int main() {
  {  // (a) freeze [0, 140) under the map
    Aufbau a("test_kern_arr_tempo_karte_lauf_a", 120.0, KARTE);
    a.master_auf(a.tempo_bei(0.0));
    auto f = freeze_auftrag(1, 0.0, 140.0);
    const int64_t id = freeze(a, f.get());
    a.zyklus();
    PRUEF(a.x->quittung(id, 1) && !a.x->quittung(id, 6));
    const int64_t soll = a.soll(0.0, 142.0);
    std::printf("a: window %lld frames, the map integral of 142 beats says %lld, the constant tempo window is %lld; stop at %lld, start %lld\n", (long long)f->frames,
                (long long)soll, (long long)std::llround(142.0 * 60.0 / 120.0 * 48000.0), (long long)a.arr().stopp_sample(), (long long)f->start_s);
    PRUEF(std::llabs(f->frames - soll) <= 2);
    PRUEF(std::llabs(soll - 3367068) <= 2);   // 70.147253 s
    PRUEF(f->frames != 3408000);              // not the constant 120 BPM window
    PRUEF(a.arr().stopp_sample() == f->start_s + f->frames);
    PRUEF(a.bis_quittung(id, 3));
    PRUEF(!a.x->quittung(id, 7) && f->status == 0);
    PRUEF(a.x->quittung(id, 3)->sample == f->start_s + f->frames);
  }
  {  // (b) freeze [70, 140) and [110, 140)
    for (const double von : {70.0, 110.0}) {
      Aufbau a(von == 70.0 ? "test_kern_arr_tempo_karte_lauf_b1" : "test_kern_arr_tempo_karte_lauf_b2", 120.0, KARTE);
      const double bpm = a.tempo_bei(von);
      a.master_auf(bpm);
      auto f = freeze_auftrag(1, von, 140.0);
      const int64_t id = freeze(a, f.get());
      a.zyklus();
      PRUEF(a.x->quittung(id, 1) && !a.x->quittung(id, 6));
      const int64_t soll = a.soll(von, 140.0 - von + 2.0);
      std::printf("b: von %.0f (tempo %.4f BPM): window %lld frames, the reference says %lld\n", von, bpm, (long long)f->frames, (long long)soll);
      PRUEF(std::llabs(f->frames - soll) <= 2);
      PRUEF(a.arr().stopp_sample() == f->start_s + f->frames);
      PRUEF(a.bis_quittung(id, 3) && !a.x->quittung(id, 7));
    }
    Aufbau c("test_kern_arr_tempo_karte_lauf_b3", 120.0, KARTE);
    PRUEF(std::fabs(c.tempo_bei(110.0) - 124.0967) < 1e-3);
  }
  {  // (c) tap [56, 132), art 3 (the PM), point 1 (post)
    Aufbau a("test_kern_arr_tempo_karte_lauf_c", 120.0, KARTE);
    a.master_auf(a.tempo_bei(56.0));
    auto f = abgriff_auftrag(3, 1, 1, 56.0, 132.0);
    const int64_t id = abgriff(a, f.get());
    a.zyklus();
    PRUEF(a.x->quittung(id, 1) && !a.x->quittung(id, 6));
    const int64_t soll = a.soll(56.0, 76.0);
    const int64_t urs = a.ursprung();
    std::printf("c: window %lld frames, the reference says %lld (the plan: 1735068); start %lld, origin %lld, latency %lld; stop at %lld\n", (long long)f->frames,
                (long long)soll, (long long)f->start_s, (long long)urs, (long long)(f->start_s - urs), (long long)a.arr().stopp_sample());
    PRUEF(std::llabs(f->frames - soll) <= 2);
    PRUEF(std::llabs(f->frames - 1735068) <= 2);
    PRUEF(a.arr().stopp_sample() == f->start_s + f->frames);
    // the latency of the path is that of a tap without a map
    Aufbau b("test_kern_arr_tempo_karte_lauf_c0", 0.0, {});
    auto g = abgriff_auftrag(3, 1, 1, 0.0, 4.0);
    const int64_t id0 = abgriff(b, g.get());
    b.zyklus();
    PRUEF(b.x->quittung(id0, 1));
    PRUEF(f->start_s - urs == g->start_s - b.ursprung());
    PRUEF(a.bis_quittung(id, 3) && !a.x->quittung(id, 7) && f->status == 0);
  }
  {  // (d) refusals
    for (const bool tap : {false, true}) {   // a waiting ramp of "leitstand"
      Aufbau a(tap ? "test_kern_arr_tempo_karte_lauf_d1t" : "test_kern_arr_tempo_karte_lauf_d1f", 120.0, KARTE);
      const int64_t r = a.rampe(std::ceil(a.jetzt_beat()) + 400.0, 130.0, 4.0, "leitstand");
      a.zyklus();
      PRUEF(!a.x->quittung(r, 6));
      auto f = freeze_auftrag(1, 0.0, 8.0);
      auto g = abgriff_auftrag(3, 1, 1, 0.0, 8.0);
      const int64_t id = tap ? abgriff(a, g.get()) : freeze(a, f.get());
      a.zyklus();
      PRUEF(a.x->quittung(id, 6) && a.x->quittung(id, 6)->grund == "tempo_rampe" && !a.x->quittung(id, 1));
    }
    {  // a ramp of the map that still runs on the clock after the transport stopped inside it
      Aufbau a("test_kern_arr_tempo_karte_lauf_d2", 120.0, KARTE);
      a.master_auf(a.tempo_bei(90.0));
      double urs = 0.0;
      const int64_t sid = a.x->start(90.0, 0);
      PRUEF(a.bis_quittung(sid, 2, 4000));
      (void)urs;
      for (int i = 0; i < 20000 && a.arr().projekt_beat_bei(a.karte(), a.x->kern->sample()) < 100.0; ++i) a.zyklus();
      PRUEF(a.arr().projekt_beat_bei(a.karte(), a.x->kern->sample()) >= 100.0);
      a.x->stopp(0);
      a.zyklus();
      a.zyklus();
      PRUEF(a.arr().status() == cdj::ArrStatus::steht);
      PRUEF(a.karte().k_at(static_cast<double>(a.x->kern->sample())) != 0.0);   // the scenario: the clock ramps now
      auto f = freeze_auftrag(1, 0.0, 8.0);
      const int64_t id = freeze(a, f.get());
      a.zyklus();
      PRUEF(a.x->quittung(id, 6) && a.x->quittung(id, 6)->grund == "tempo_rampe");
      auto g = abgriff_auftrag(3, 1, 1, 0.0, 8.0);
      const int64_t id2 = abgriff(a, g.get());
      a.zyklus();
      PRUEF(a.x->quittung(id2, 6) && a.x->quittung(id2, 6)->grund == "tempo_rampe");
    }
  }
  {  // (e) ramps during a run
    {
      Aufbau a("test_kern_arr_tempo_karte_lauf_e1", 120.0, KARTE);
      a.master_auf(a.tempo_bei(60.0));
      auto f = freeze_auftrag(1, 60.0, 70.0);
      const int64_t id = freeze(a, f.get());
      PRUEF(a.bis_quittung(id, 2, 4000));
      const int64_t r = a.rampe(std::ceil(a.jetzt_beat()) + 4.0, 130.0, 2.0, "cypher");
      a.zyklus();
      PRUEF(a.x->quittung(r, 6) && a.x->quittung(r, 6)->grund == "tempo_karte");
      PRUEF(a.bis_quittung(id, 3) && !a.x->quittung(id, 7) && f->status == 0);
    }
    {
      Aufbau a("test_kern_arr_tempo_karte_lauf_e2", 120.0, KARTE);
      a.master_auf(a.tempo_bei(60.0));
      auto f = freeze_auftrag(1, 60.0, 70.0);
      const int64_t id = freeze(a, f.get());
      PRUEF(a.bis_quittung(id, 2, 4000));
      a.rampe(std::ceil(a.jetzt_beat()) + 4.0, 130.0, 2.0, "andreas");
      for (int i = 0; i < 8; ++i) a.zyklus();
      PRUEF(a.x->quittung(id, 7) && a.x->quittung(id, 7)->grund == "abbruch" && !a.x->quittung(id, 3));
      PRUEF(f->status == 1);
    }
  }
  {  // (e2) the map is switched off (/k/arr/tempo_karte an 0) during a freeze or a tap whose window was computed with it: abort 7, never a file whose length is the map's and whose sound is constant
    for (const bool tap : {false, true}) {
      Aufbau a(tap ? "test_kern_arr_tempo_karte_lauf_e3t" : "test_kern_arr_tempo_karte_lauf_e3f", 120.0, KARTE);
      a.master_auf(a.tempo_bei(60.0));
      auto f = freeze_auftrag(1, 60.0, 70.0);
      auto g = abgriff_auftrag(3, 1, 1, 60.0, 70.0);
      const int64_t id = tap ? abgriff(a, g.get()) : freeze(a, f.get());
      PRUEF(a.bis_quittung(id, 2, 4000));
      a.zyklus();
      cdj::Befehl r = a.x->neu(cdj::Befehl::TEMPO_KARTE, "andreas");
      r.an = 0;
      a.x->sende(r);
      for (int i = 0; i < 8; ++i) a.zyklus();
      PRUEF(a.x->quittung(id, 7) && a.x->quittung(id, 7)->grund == "abbruch" && !a.x->quittung(id, 3));
      PRUEF(tap ? g->status == 1 : f->status == 1);
    }
  }
  {  // (e3) the map is switched off in the block of the request, before its window is fixed: the run ends (7 abbruch), it never renders at the base tempo
    for (const int art : {0, 1, 2}) {   // freeze, tap, export run
      for (const bool aus : {true, false}) {   // an 0, or a ramp of the hand (override)
        Aufbau a("test_kern_arr_tempo_karte_lauf_e4", 120.0, KARTE);
        a.master_auf(a.tempo_bei(60.0));
        auto f = freeze_auftrag(1, 60.0, 70.0);
        auto g = abgriff_auftrag(3, 1, 1, 60.0, 70.0);
        auto x = std::make_unique<cdj::ArrExportLauf>();
        x->von_beat = 60.0;
        x->bis_beat = 70.0;
        int64_t id;
        if (art == 0) {
          id = freeze(a, f.get());
        } else if (art == 1) {
          id = abgriff(a, g.get());
        } else {
          cdj::Befehl b = a.x->neu(cdj::Befehl::ARR_EXPORT_LAUF, "andreas");
          b.zeiger = x.get();
          id = a.x->sende(b);
        }
        if (aus) {
          cdj::Befehl r = a.x->neu(cdj::Befehl::TEMPO_KARTE, "andreas");
          r.an = 0;
          a.x->sende(r);
        } else {
          a.rampe(std::ceil(a.jetzt_beat()) + 4.0, 130.0, 2.0, "andreas");
        }
        for (int i = 0; i < 40; ++i) a.zyklus();
        std::printf("e3: kind %d %s: receipt 1 %d, 3 %d, 7 %d, running %d\n", art, aus ? "off" : "ramp", a.x->quittung(id, 1) != nullptr, a.x->quittung(id, 3) != nullptr,
                    a.x->quittung(id, 7) != nullptr, (int)(a.arr().freeze_laeuft() || a.arr().abgriff_laeuft() || a.arr().export_laeuft()));
        PRUEF(!a.x->quittung(id, 3));
        if (aus) PRUEF(a.x->quittung(id, 7));   // the abort is receipted, not silent
        PRUEF(!a.arr().freeze_laeuft() && !a.arr().abgriff_laeuft() && !a.arr().export_laeuft());
        if (art == 0) PRUEF(f->status == 1);
        if (art == 1) PRUEF(g->status == 1);
      }
    }
  }
  {  // (e3b) a run without a map keeps its constant tempo window and ends with 3, not 7
    Aufbau a("test_kern_arr_tempo_karte_lauf_e5", 128.0, {});
    auto f = freeze_auftrag(1, 0.0, 10.0);
    const int64_t id = freeze(a, f.get());
    PRUEF(a.bis_quittung(id, 3));
    const int64_t konst = std::llround((10.0 + cdj::ARR_FREEZE_NACHLAUF) * 60.0 / 128.0 * 48000.0);
    std::printf("e3b: no map: window %lld frames, constant tempo says %lld\n", (long long)f->frames, (long long)konst);
    PRUEF(!a.x->quittung(id, 7) && f->status == 0 && std::llabs(f->frames - konst) <= 2);
  }
  {  // (f) 31 steps: 62 ramp segments and the current one fit in the first cycle
    std::vector<Eintrag> e;
    for (int i = 1; i <= 31; ++i) e.push_back({4.0 * i, i % 2 ? 130.0 : 120.0, 1.0});
    Aufbau a("test_kern_arr_tempo_karte_lauf_f", 120.0, e);
    a.master_auf(120.0);
    auto f = freeze_auftrag(1, 0.0, 128.0);
    const int64_t id = freeze(a, f.get());
    a.zyklus();
    PRUEF(a.x->quittung(id, 1) && !a.x->quittung(id, 6));
    const int64_t soll = a.soll(0.0, 130.0);
    std::printf("f: segments on the clock %d of 64 (31 entries = 62, plus the current one), window %lld frames, the reference says %lld\n", a.karte().anzahl(),
                (long long)f->frames, (long long)soll);
    PRUEF(a.karte().anzahl() >= 63);   // all 31 entries armed in the first cycle
    PRUEF(std::llabs(f->frames - soll) <= 2);
    PRUEF(a.arr().stopp_sample() == f->start_s + f->frames);
    PRUEF(a.bis_quittung(id, 3) && !a.x->quittung(id, 7));
  }
  {  // (g) the arming of the run's pass is not complete when the transport starts: abort 7, never a wrong window
    // The kern cannot be starved of segments from outside while a run is accepted (a ramp of the hand refuses the run, one of the map is its own), so this case drives
    // tempo_karte_zyklus on a Tempoplan of its own over the arrangement of a real, running freeze, in the pattern of case (k) of test_kern_arr_tempo_karte: 29 filler ramps
    // take 59 of the 64 segments, the 5 entries of the map need 11.
    const std::vector<Eintrag> e = {{10.0, 130.0, 1.0}, {20.0, 120.0, 1.0}, {30.0, 130.0, 1.0}, {40.0, 120.0, 1.0}, {50.0, 130.0, 1.0}};
    Aufbau a("test_kern_arr_tempo_karte_lauf_g", 120.0, e);
    a.master_auf(120.0);
    auto f = freeze_auftrag(1, 0.0, 100.0);
    const int64_t id = freeze(a, f.get());
    PRUEF(a.bis_quittung(id, 2, 4000));
    PRUEF(a.arr().freeze_laeuft() && cdj::ArrTempoKarteZugriff::lage(a.arr()).spielt);
    const int64_t n0 = a.x->kern->sample();
    cdj::Tempoplan plan(128.0);
    cdj::TempoKarteStand st;
    st.zustand = 1;
    for (int i = 0; i < 29; ++i) PRUEF(plan.rampe(1000 + i, "andreas", 10000.0 + 2.0 * i, 140.0, 1.0, n0) == cdj::Einsortiert::angenommen);
    PRUEF(plan.karte().anzahl() == 59);
    cdj::tempo_karte_zyklus(plan, a.arr_w(), st, n0);
    std::printf("g: segments %d of 64 after the cycle, entries armed %lld of 5 (the rest found no room)\n", plan.karte().anzahl(), (long long)plan.wartend_quelle("projekt"));
    PRUEF(!a.arr().freeze_laeuft());   // aborted, no wrong window
    for (int i = 0; i < 8; ++i) a.zyklus();
    PRUEF(a.x->quittung(id, 7) && a.x->quittung(id, 7)->grund == "abbruch" && !a.x->quittung(id, 3));
    PRUEF(f->status == 1);
  }
  {  // (h0) the instrument is sample-deterministic between two runs at constant tempo (without a map), so (h) and (i) may compare sample by sample
    Aufbau a1("test_kern_arr_tempo_karte_lauf_h01", 0.0, {}, true), a2("test_kern_arr_tempo_karte_lauf_h02", 0.0, {}, true);
    const int64_t n = 16 * 24000;   // 16 beats at 120 BPM and a bit
    const Live l1 = live(a1, 0.0, n), l2 = live(a2, 0.0, n);
    PRUEF(l1.start_s == l2.start_s && l1.start_s > 0);
    double spitze = 0.0;
    bool gleich = l1.pm.size() == l2.pm.size();
    for (size_t i = 0; gleich && i < l1.pm.size(); ++i) {
      gleich = l1.pm[i] == l2.pm[i];
      spitze = std::max(spitze, (double)std::fabs(l1.pm[i]));
    }
    std::printf("h0: two live runs at constant tempo: bit-equal %s, peak %.4f\n", gleich ? "yes" : "NO", spitze);
    PRUEF(gleich && spitze > 1e-3);
  }
  {  // (h) the frozen audio of an instrument track equals the live playback
    const double pan = 1.0;   // the pan law of the track strip at the centre (balance law: 0 dB)
    for (const double von : {0.0, 70.0, 110.0}) {
      char n1[80], n2[80];
      std::snprintf(n1, sizeof n1, "test_kern_arr_tempo_karte_lauf_h1_%d", (int)von);
      std::snprintf(n2, sizeof n2, "test_kern_arr_tempo_karte_lauf_h2_%d", (int)von);
      Aufbau fz(n1, 120.0, KARTE, true);
      fz.master_auf(fz.tempo_bei(von));
      auto f = freeze_auftrag(1, von, 140.0);
      const int64_t id = freeze(fz, f.get());
      fz.zyklus();
      PRUEF(fz.x->quittung(id, 1) && !fz.x->quittung(id, 6));
      PRUEF(fz.bis_quittung(id, 3) && f->status == 0);
      Aufbau lv(n2, 120.0, KARTE, true);
      lv.master_auf(lv.tempo_bei(von));
      const Live l = live(lv, von, f->frames);
      PRUEF(l.start_s == f->start_s);
      const Abstand d = vergleiche(f->frames, [&](int64_t j) { return (double)f->daten[2 * j]; },
                                   [&](int64_t j) { return (double)l.pm[l.start_s + j]; }, pan);
      std::printf("h: von %.0f: %lld frames, freeze peak %.4f, max |freeze - live / pan| %.3g, first difference above 1e-6 at %lld\n", von, (long long)f->frames, d.spitze,
                  d.max, (long long)d.erste);
      PRUEF(d.spitze > 1e-3);
      PRUEF(d.max < 1e-6);
      // the note onsets of the live run lie where the reference clock puts the beats, within one block (a cross-check of the clock)
      cdj::Karte ref(fz.tempo_bei(von), 0);
      for (const Eintrag& e : KARTE) {
        if (e.beat + e.rampe <= von) continue;
        const double ab = e.beat < von ? von : e.beat;
        PRUEF(ref.rampe(ab - von, e.bpm, e.beat + e.rampe - ab));
      }
      int64_t schlimmste = 0;
      int fehlend = 0;
      for (int b = static_cast<int>(von); b < 140; ++b) {
        const int64_t soll_s = l.start_s + std::llround(ref.sample_at(b - von));
        int64_t erst = -1;
        for (int64_t k = -N; k < N && erst < 0; ++k)
          if (std::fabs(l.pm[soll_s + k]) > 1e-3) erst = k;
        if (erst < 0) ++fehlend; else schlimmste = std::max<int64_t>(schlimmste, std::llabs(erst));
      }
      std::printf("h: von %.0f: note onsets of the live run %d of %d found within one block of the reference clock, the worst offset is %lld samples\n", von,
                  (140 - static_cast<int>(von)) - fehlend, 140 - static_cast<int>(von), (long long)schlimmste);
      PRUEF(fehlend == 0 && schlimmste < N);
    }
  }
  {  // (i) the tap of art 3 point 1 over [56, 132) equals the PM post point of a live start at 56 (no pan law: the tap is the master side)
    Aufbau tp("test_kern_arr_tempo_karte_lauf_i1", 120.0, KARTE, true);
    tp.master_auf(tp.tempo_bei(56.0));
    auto f = abgriff_auftrag(3, 1, 1, 56.0, 132.0);
    const int64_t id = abgriff(tp, f.get());
    tp.zyklus();
    PRUEF(tp.x->quittung(id, 1) && !tp.x->quittung(id, 6));
    PRUEF(tp.bis_quittung(id, 3) && f->status == 0);
    Aufbau lv("test_kern_arr_tempo_karte_lauf_i2", 120.0, KARTE, true);
    lv.master_auf(lv.tempo_bei(56.0));
    const Live l = live(lv, 56.0, f->frames);
    const int64_t urs = tp.ursprung();
    PRUEF(l.start_s == urs && f->start_s == urs);   // no path latency here: the tap begins at the onset
    const Abstand d = vergleiche(f->frames, [&](int64_t j) { return (double)f->daten[2 * j]; },
                                 [&](int64_t j) { return (double)l.pm[f->start_s + j]; }, 1.0);
    std::printf("i: tap %lld frames, peak %.4f, max |tap - live| %.3g, first difference above 1e-6 at %lld\n", (long long)f->frames, d.spitze, d.max, (long long)d.erste);
    PRUEF(d.spitze > 1e-3);
    PRUEF(d.max < 1e-6);
  }
  PRUEF_ENDE();
}
