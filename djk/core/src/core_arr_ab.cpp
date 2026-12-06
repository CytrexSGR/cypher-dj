// Studio jam (/k/arr/laden_ab, plan studio-jam-stage1 A2): the one pending playback of the kern and its swap at the master beat. Receipts as /k/arr/laden:
// 1 when taken, 3 at the swap (5 before it when ab_beat had passed on arrival), 7 abbruch when a newer one replaces it or /k/arr/stopp or /k/set/neu drops it,
// 6 ki_gestoppt at the beat for cypher in the AI stop. The snapshot goes back as ARR_ALT like every other. Callback thread: fixed fields, no allocation, no lock, no I/O.
#include <cmath>
#include <cstdio>
#include <cstring>

#include "cypherdj/core.h"

namespace cdj {

// The swap itself, the body of the ARR_LADEN case at sample s (the cycle start for a plain load, the swap sample for a pending one): the Arrangement takes the snapshot,
// the old one goes back, and the initial mute (stumm_start) of the playback shows on the mixer row beside the fade the swap set to 0.
void Kern::arr_tauschen(const ArrSnapshot* neu, int64_t s) {
  arr_alt_melden(arr_->tausche(neu, s, plan_.karte()));
  if (!neu) return;
  for (int i = 0; i < ARR_SPUREN; ++i)
    if (neu->spur[i].nr > 0 && neu->spur[i].stumm_start) {
      char pfad[24];
      std::snprintf(pfad, sizeof pfad, "spur/%d/mute", i + 1);
      // the same three writes as Kern::regler_setzen, inline: core_state.cpp is not in every target that links this file
      const int r = sw_->tabelle().suche(pfad);
      if (r >= 0) { sw_->setze_direkt(r, 1.0f); mixer_->setze_sofort(r, 1.0f); arr_->setze_sofort(r, 1.0f); }
    }
}

// The pending load is due at sample s: the swap, or 6 for cypher in the AI stop (the snapshot goes back either way). The caller made sure the return has room.
void Kern::arr_ab_faellig(int64_t s) {
  const ArrSnapshot* neu = arr_ab_.snap;
  const double b = plan_.karte().beat_at(static_cast<double>(s));
  arr_ab_.snap = nullptr;
  arr_->vorschau(nullptr, 0);
  if (!std::strcmp(arr_ab_.quelle, "cypher") && sw_->ki_gestoppt()) {
    arr_alt_melden(neu);
    quittung(arr_ab_.id, arr_ab_.quelle, 6, s, b, "ki_gestoppt");
    return;
  }
  if (arr_ab_.spaet) quittung(arr_ab_.id, arr_ab_.quelle, 5, s, b);   // after the AI-stop check, like the stand-in: a load that is not swapped gets no 5
  arr_tauschen(neu, s);
  quittung(arr_ab_.id, arr_ab_.quelle, 3, s, b);
}

// A load with ab_beat arrives at the start of a cycle (beat0 = its beat). It replaces a pending one (7 abbruch, back as ARR_ALT). A beat that is not after beat0
// swaps at once (1, 5, 3; for cypher in the AI stop 1, 6), unless the return of an earlier snapshot is still open: then it stays pending and swaps in the first sub-block after the return went out.
void Kern::arr_ab_setzen(const Befehl& c, double beat0) {
  const auto* neu = static_cast<const ArrSnapshot*>(c.zeiger);
  // the net thread checks the same; the kern does not rely on it (a NaN would go through llround to "due at once", a null snapshot would be acknowledged and never end)
  if (!neu || !(c.ab_beat >= 0.0) || !std::isfinite(c.ab_beat)) {
    arr_alt_melden(neu);
    quittung(c.id, c.quelle, 6, sample_, beat0, neu ? "ausserhalb_bereich" : "format");
    return;
  }
  arr_ab_verwerfen(sample_, beat0);
  arr_ab_.snap = neu;
  arr_ab_.beat = c.ab_beat;
  arr_ab_.id = c.id;
  arr_ab_.spaet = c.ab_beat <= beat0;
  std::memcpy(arr_ab_.quelle, c.quelle, sizeof arr_ab_.quelle);
  quittung(c.id, c.quelle, 1, sample_, beat0);
  if (arr_ab_.spaet && !arr_alt_offen_ && arr_->tausch_frei(sample_)) arr_ab_faellig(sample_);   // task 2.2: else arr_ab_teil swaps it once no track worker is decoupled
}

// Called for every sub-block [s0, s0 + m) of Kern::audio; returns the length of the sub-block to run. The swap sample is d = llround(sample_at(beat)). Due (d <= s0)
// and the return free: swap now, before this sub-block. Inside the block (s0 < d < s0 + m): cut the sub-block so that the next one starts at d.
int Kern::arr_ab_teil(int64_t s0, int m) {
  if (!arr_ab_.snap) return m;
  const int64_t d = std::llround(plan_.karte().sample_at(arr_ab_.beat));
  // the sinks with a lead plan their notes from the pending snapshot from d on (Arrangement::vorschau); not for cypher in the AI stop, whose load is refused at the beat
  const bool ki = !std::strcmp(arr_ab_.quelle, "cypher") && sw_->ki_gestoppt();
  arr_->vorschau(ki ? nullptr : arr_ab_.snap, d);
  if (d > s0) return d < s0 + m ? static_cast<int>(d - s0) : m;
  if (arr_alt_offen_) return m;   // a second return in this cycle would be lost: wait for arr_nachreichen (at most one cycle)
  if (!arr_->tausch_frei(s0)) return m;   // real-time headroom task 2.2: a track worker still computes a unit of the snapshot in force: the swap waits for a later sub-block
  arr_ab_faellig(s0);
  return m;
}

// /k/arr/stopp, /k/set/neu, and a newer load: 7 abbruch for the pending one, the snapshot goes back.
void Kern::arr_ab_verwerfen(int64_t s, double beat) {
  if (!arr_ab_.snap) return;
  arr_alt_melden(arr_ab_.snap);
  arr_ab_.snap = nullptr;
  arr_->vorschau(nullptr, 0);   // the pending snapshot goes back to the loader thread: no plan may still point at it
  quittung(arr_ab_.id, arr_ab_.quelle, 7, s, beat, "abbruch");
}

}  // namespace cdj
