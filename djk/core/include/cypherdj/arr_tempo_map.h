// Tempo map task 2 (INTERFACES.md section 4.11, playback head key `tempo_karte`): the core plays the tempo map of the production project by arming its
// entries as ramps of the source "projekt" in the tempo plan (Tempoplan::arme_projekt), on the core beats of the project beats of every loop pass.
//
// Why per pass: the arrangement maps a project beat p to the core beat p - start_beat + ursprung, and ursprung moves by (bis - von) at every loop wrap (and is fixed inside the
// core at a quantized start), so only the core knows on which core beat project beat p sounds. The clock is one Karte in core beats (clock.h), so a ramp lives on the beats it was
// armed for and plays once; arming the same entries again for the next pass is what makes a loop follow the map on every pass.
//
// tempo_karte_zyklus runs once per cycle, before the plan reports starts (core.cpp), and needs no state of the callback but TempoKarteStand:
//   - no map, no run (stopped): the not started "projekt" entries are cancelled (a started ramp runs on, no jump);
//   - the run, the snapshot, the loop bracket or the origin changed (a new start, a swap, a loop edit): cancelled and armed again from the project beat of this block;
//   - otherwise this pass and the next one are armed (never further: a stop or an edit cancels what is armed), as far as the 64 segments of the clock leave room (4 are left
//     for the hand; an export run and the offline render may use all of them).
// The loop seam (wave 29 K1, spec D8: the map applies on every pass at the same project beats): a loop pass after the first arrives at the wrap with the tempo the previous pass
// ended with. When that differs from the map's tempo at the loop start, the pass begins with a one-beat ramp from the arriving tempo to the map's tempo at the loop start (the rule
// every step follows: ADR 004 rule 5, no jump), armed on the core beat of the wrap with the rest of the pass; after that beat the pass plays the map as the first pass did.
// No seam ramp (the pass then starts at the arriving tempo as before): a map entry that starts inside the first beat of the loop or is in progress at the loop start (the ramp
// would overlap it), or one that runs over the loop end (the arriving tempo is then not the map's), and no room in the 64 segments for its two segments before the wrap (the
// seam ramp is never armed late, wave 30 C1: room that comes back behind the wrap is too late, the pass has begun and a ramp inside it would not be the map).
// A freeze (`/k/arr/freeze`), a tap (`/k/arr/abgriff`) and an export run (`/k/arr/export_lauf`) arm the map like a playback does (tempo map 2 task 1): each is linear from its
// von_beat and may use all 64 segments. The window the run computed at its start (on the clock without the map) is recomputed once, as soon as the run's pass is fully armed
// (lauf_fenster). A run whose transport plays while its pass is not fully armed (no room in the segments) is ended, never played with a wrong window.
// No allocation, no lock: the whole file is callback-safe.
#pragma once

#include <cmath>
#include <cstdint>

#include "cypherdj/arr_export_run.h"
#include "cypherdj/arr_playback.h"
#include "cypherdj/arrangement.h"
#include "cypherdj/tempo_plan.h"
#include "cypherdj/clock.h"

namespace cdj {

// The tempo of the map at project beat p (BPM): basis before the first entry, then per entry a ramp linear in time from the tempo before it to its bpm over rampe beats (the closed
// form of Karte::rampe, clock.cpp), constant after it. 0 entries: 0.
inline double tempo_bei(const ArrSnapshot& s, double p) noexcept {
  if (s.n_tempo <= 0) return 0.0;
  double davor = s.tempo_basis;
  for (int i = 0; i < s.n_tempo; ++i) {
    if (p < s.tempo_beat[i]) return davor;
    const double ziel = s.tempo_bpm[i], db = p - s.tempo_beat[i];
    if (db < s.tempo_rampe[i]) {
      const double T = s.tempo_rampe[i] * 60.0 / ((davor + ziel) / 2.0);   // seconds of the whole ramp
      const double k = (ziel - davor) / T;                                  // BPM per second
      const double dt = 120.0 * db / (davor + std::sqrt(davor * davor + 120.0 * k * db));
      return davor + k * dt;
    }
    davor = ziel;
  }
  return davor;
}

// The tempo the seam ramp of a loop [von, bis) goes to (the map's tempo at von), or 0 when the loop needs none: the map has the same tempo at both ends, or an entry reaches into
// the first beat of the loop or over its end (see the header comment).
inline double tempo_naht_ziel(const ArrSnapshot& s, double von, double bis) noexcept {
  if (s.n_tempo <= 0) return 0.0;
  for (int i = 0; i < s.n_tempo; ++i) {
    const double ende = s.tempo_beat[i] + s.tempo_rampe[i];
    if (s.tempo_beat[i] < von + 1.0 && ende > von) return 0.0;   // overlaps the first beat of the pass
    if (s.tempo_beat[i] < bis && ende > bis) return 0.0;         // runs over the wrap
  }
  const double ziel = tempo_bei(s, von);
  return std::fabs(tempo_bei(s, bis) - ziel) < 1e-9 ? 0.0 : ziel;
}

// The project clock of a playback's map from beat 0 at sample 0 (the closed form of tempo_map.js tempoSegmente); false when it does not fit. A transport start, a swap or a wrap
// inside an unwarped clip finds the clip start on it (stimmen_einstieg, tempo map 2 task 3): the source position of a sample is the map integral since the clip start.
inline bool projekt_uhr(const ArrSnapshot& s, Karte& k) noexcept {
  k.neu(s.tempo_basis, 0);
  for (int i = 0; i < s.n_tempo; ++i)
    if (!k.rampe(s.tempo_beat[i], s.tempo_bpm[i], s.tempo_rampe[i])) return false;
  return true;
}

// What the arming remembers between two cycles.
struct TempoKarteStand {
  int zustand = 0;              // D7, /zustand/arr/tempo_karte: 0 no map, 1 aktiv (the core arms it), 2 uebersteuert (the hand ramped), 3 aus (switched off); 2 and 3 hold until /k/arr/tempo_karte an 1
  bool scharf = false;          // entries of this run are armed (or being armed)
  uint64_t gen = 0;             // Arrangement::snapshot_generation() they were armed for
  double start_beat = 0.0;      // the run's start beat, loop bracket and origin they were armed for
  bool klammer = false;
  double von = 0.0, bis = 0.0;
  uint64_t pass0 = 0;           // the pass count when armed, and the origin of that pass
  double urs0 = 0.0;
  double p_start = 0.0;         // project beat from which the first armed pass counts
  uint64_t pass = 0;            // the pass being armed
  int idx = 0;                  // the next entry of it
  bool naht = false;            // the seam ramp of the pass being armed is decided (armed or not needed)
  bool lauf_fix = false;        // the window of the running freeze, tap or export was recomputed
  int zustand_vor = 0;          // `zustand` at the end of the previous cycle: a run that starts in the block where it changes from 1 was requested under the map
};

// Access to the private state of the arrangement that the arming needs (a friend, so arrangement.h does not grow).
struct ArrTempoKarteZugriff {
  struct Lage {
    bool aktiv;          // a start waits or plays (a playback, a freeze, a tap or an export run)
    bool spielt;
    bool lauf;           // a freeze, a tap or an export run (linear from its von_beat, all 64 segments, the window is recomputed once armed)
    bool klammer;
    bool offline;        // the offline render (never the live kern): no hand needs room, and `frames` is computed from the map armed in the first cycle
    double urs, von, bis, start_beat;
    uint64_t durchlauf, gen;
  };
  static Lage lage(const Arrangement& a) noexcept {
    Lage l{};
    l.spielt = a.status_ == ArrStatus::spielt;
    l.aktiv = l.spielt || a.status_ == ArrStatus::wartet;
    l.lauf = a.freeze_ || a.abg_ || a.exp_;
    l.klammer = a.klammer();
    l.offline = a.dj_master_;   // render only (setze_dj_als_master)
    l.urs = a.ursprung_;
    l.von = a.von_;
    l.bis = a.bis_;
    l.start_beat = a.start_beat_;
    l.durchlauf = a.durchlauf_;
    l.gen = a.snap_gen_;
    return l;
  }
  // A freeze, a tap or an export run computed its window at its start on the clock without the map; recompute the end on the clock with the entries armed (the window length
  // in beats is fixed). A guard only: the buffer of a freeze or tap holds 60 BPM, and no map goes below that.
  static void lauf_fenster(Arrangement& a, const Karte& k, int64_t n0) noexcept {
    if (a.export_laeuft()) {
      ArrExportLauf* f = a.exp_;
      const int64_t ank = f->start_s - a.start_s_;   // the path latency that was added at the start
      const int64_t ende = std::llround(k.sample_at(a.ursprung_ + (f->bis_beat - f->von_beat)));
      f->frames = ende - a.start_s_;
      a.stopp_s_ = ende + ank;
    } else if (a.freeze_) {
      ArrFreeze* f = a.freeze_;
      const int64_t ende = std::llround(k.sample_at(a.ursprung_ + (f->bis_beat - f->von_beat) + ARR_FREEZE_NACHLAUF));
      f->frames = ende - a.start_s_;
      a.stopp_s_ = ende;
      if (f->frames > f->kap) a.freeze_abbrechen(n0, k);
    } else if (a.abg_) {
      ArrAbgriff* f = a.abg_;
      const int64_t ank = f->start_s - a.start_s_;   // the path latency that was added at the start
      const int64_t ende = std::llround(k.sample_at(a.ursprung_ + (f->bis_beat - f->von_beat)));
      f->frames = ende - a.start_s_;
      a.stopp_s_ = ende + ank;
      if (f->frames > f->kap) a.abgriff_abbrechen(n0, k);
    }
  }
  // The run ends: its transport plays but the map is not (fully) armed for it.
  static void lauf_abbrechen(Arrangement& a, const Karte& k, int64_t n0) noexcept {
    if (a.freeze_) a.freeze_abbrechen(n0, k);
    else if (a.abg_) a.abgriff_abbrechen(n0, k);
    else if (a.exp_) a.export_abbrechen(n0, k);
  }
};

// The map is on the clock of this run: a playback, a freeze, a tap or an export run with a map, a start that waits or plays, and the state aktiv. Only then the hand's ramp is an override
// and a ramp of another source is refused (D7).
inline bool tempo_karte_gilt(const Arrangement& a, const TempoKarteStand& st) noexcept {
  const ArrSnapshot* snap = a.snapshot();
  return st.zustand == 1 && snap && snap->n_tempo > 0 && ArrTempoKarteZugriff::lage(a).aktiv;
}

inline void tempo_karte_zyklus(Tempoplan& plan, Arrangement& a, TempoKarteStand& st, int64_t n0) {
  const ArrSnapshot* snap = a.snapshot();
  const ArrTempoKarteZugriff::Lage l = ArrTempoKarteZugriff::lage(a);
  const int vor = st.zustand_vor;
  if (!snap || snap->n_tempo <= 0) st.zustand = 0;          // no map: nothing to switch
  else if (st.zustand == 0) st.zustand = 1;                 // a map starts aktiv; 2 and 3 survive a swap that keeps a map
  st.zustand_vor = st.zustand;
  if (!snap || snap->n_tempo <= 0 || !l.aktiv || st.zustand != 1) {
    // A freeze, a tap or an export run whose window was already computed with the map must not go on at constant tempo (switched off by /k/arr/tempo_karte an 0, or the map gone):
    // its length is the map's, its sound would not be. The run ends (abort 7), never a file with a wrong length. The same when the map was switched off or overridden before the window
    // was fixed (the run was requested in the block where the state left 1): a run requested under a map never renders at the base tempo.
    const bool verlassen = vor == 1 && snap && snap->n_tempo > 0 && st.zustand != 1;
    if (l.lauf && l.aktiv && (st.lauf_fix || verlassen)) ArrTempoKarteZugriff::lauf_abbrechen(a, plan.karte(), n0);
    if (st.scharf) plan.storno_quelle("projekt");
    st.scharf = false;
    st.lauf_fix = false;
    return;
  }
  if (st.scharf) {
    const double urs_soll = st.urs0 + static_cast<double>(l.durchlauf - st.pass0) * (st.bis - st.von);
    const bool gleich = l.gen == st.gen && l.start_beat == st.start_beat && l.klammer == st.klammer && (!l.klammer || (l.von == st.von && l.bis == st.bis)) &&
                        l.durchlauf >= st.pass0 && std::fabs(l.urs - urs_soll) < 1e-9;
    if (!gleich) {
      plan.storno_quelle("projekt");
      st.scharf = false;
    }
  }
  if (!st.scharf) {
    st.scharf = true;
    st.gen = l.gen;
    st.start_beat = l.start_beat;
    st.klammer = l.klammer;
    st.von = l.von;
    st.bis = l.bis;
    st.pass0 = st.pass = l.durchlauf;
    st.urs0 = l.urs;
    st.p_start = l.spielt ? a.projekt_beat_bei(plan.karte(), n0) : l.start_beat;
    st.idx = 0;
    st.naht = false;
  }
  // The offline render arms the whole map at once (ARR_TEMPO_KARTE_MAX entries need 63 of the 64 segments): the render computes its frames once, right after the start
  // acknowledgement, so a late entry that waited for room would be missing from them. A freeze, a tap and an export run need the room for the same reason.
  const int kapazitaet = (l.lauf || l.offline) ? MAX_SEGMENTE : MAX_SEGMENTE - 4;
  while (st.pass <= l.durchlauf + 1 && (st.klammer || st.pass == st.pass0)) {
    const double offset = st.urs0 + static_cast<double>(st.pass - st.pass0) * (st.bis - st.von) - st.start_beat;
    if (st.klammer && st.pass > st.pass0 && !st.naht) {   // the loop seam: first, so the entries of the pass find it on the clock
      const double ziel = tempo_naht_ziel(*snap, st.von, st.bis);
      if (ziel > 0.0) {
        // Wave 30 C1: a seam ramp is armed before its wrap or not at all. Behind the wrap (the sample of the wrap is before this block, Tempoplan::rampe's own test) it would start
        // at the block start, a tempo ramp in the middle of the pass that can overlap an entry armed after it: it is dropped for this pass and the pass starts at the arriving tempo.
        const bool spaet = std::llround(plan.karte().sample_at(st.von + offset)) < n0;
        if (!spaet) {
          if (plan.karte().anzahl() + 2 > kapazitaet) break;   // no room yet, the wrap is still ahead: the next cycle decides again
          plan.arme_projekt_naht(st.von + offset, ziel, n0);
        }
      }
      st.naht = true;
    }
    const int frei = (kapazitaet - plan.karte().anzahl()) / 2;
    if (frei <= 0) break;   // no room now: the next cycle goes on at the same entry
    const double p_von = st.pass == st.pass0 ? st.p_start : st.von;
    const double p_bis = st.klammer ? st.bis : INFINITY;
    st.idx = plan.arme_projekt(snap->tempo_beat, snap->tempo_bpm, snap->tempo_rampe, snap->n_tempo, st.idx, frei, p_von, p_bis, offset, n0).naechster;
    if (st.idx < snap->n_tempo) break;
    ++st.pass;
    st.idx = 0;
    st.naht = false;
  }
  if (!l.lauf) {
    st.lauf_fix = false;
  } else if (st.pass > st.pass0) {   // the pass of the run is fully armed: the window is the map's, once
    if (!st.lauf_fix) {
      ArrTempoKarteZugriff::lauf_fenster(a, plan.karte(), n0);
      st.lauf_fix = true;
    }
  } else if (l.spielt) {   // the transport plays and the pass is not armed: never a wrong window
    ArrTempoKarteZugriff::lauf_abbrechen(a, plan.karte(), n0);
  }
}

}  // namespace cdj
