// D1 K1 Slice 6: Noten des Moduls Arrangement an Senken (Spec D1 2.2). Jede Note mit Ziel-Sample T geht im Block
// hinaus, der T − vorhalt() der Senke enthält (Wirt: Rundweg 2n, intern: 0); der Vorausblick rechnet über die
// Loop-Klammer und schickt die Noten des nächsten Durchlaufs rechtzeitig. Offene Noten (On gesendet, Off ausstehend)
// stehen in einer Liste fester Größe unabhängig vom Schnappschuss; ihr Off-Ziel ist an Naht und Stopp gekappt. Beim
// Tausch geht das Off einer Note sofort hinaus, wenn sie fehlt, ein anderes Ende, einen anderen Ton oder eine andere
// Senke hat.
#include <algorithm>
#include <cmath>

#include "cypherdj/arrangement.h"

namespace cdj {

namespace {

constexpr double EPS = 1e-9;

const ArrNote* finde_note(const ArrSpur& sp, uint64_t id) {
  int lo = 0, hi = sp.n_noten - 1;
  while (lo <= hi) {
    const int mi = (lo + hi) / 2;
    if (sp.noten_id[mi] == id) return &sp.noten[sp.noten_id_index[mi]];
    if (sp.noten_id[mi] < id) lo = mi + 1;
    else hi = mi - 1;
  }
  return nullptr;
}

int erste_note_ab(const ArrSpur& sp, double b) {   // erster Index mit beat >= b
  int lo = 0, hi = sp.n_noten;
  while (lo < hi) {
    const int mi = (lo + hi) / 2;
    if (sp.noten[mi].beat < b) lo = mi + 1;
    else hi = mi;
  }
  return lo;
}

// Tracker task 16: what a bend or pegel list says at project beat b: the value in force (a running glide interpolated), the value the glide is heading for and the beats it still needs
// (0: none). Only events strictly before b count (an event at b itself is sent by the window at its own sample). A glide starts from the value in force at its own beat, which
// is the target of the previous event unless that one is still gliding there: the walk back covers exactly such a chain of overlapping glides.
struct FxStand {
  float wert, ziel;
  double rest;
};

FxStand fx_stand(const ArrFxPunkt* e, int n, double b, float neutral) {
  int lo = 0, hi = n;
  while (lo < hi) {   // first index with beat >= b - EPS
    const int mi = (lo + hi) / 2;
    if (e[mi].beat < b - EPS) lo = mi + 1;
    else hi = mi;
  }
  const int k = lo - 1;
  if (k < 0) return {neutral, neutral, 0.0};
  int j0 = k;
  while (j0 > 0 && e[j0 - 1].gleit > 0.0f && e[j0 - 1].beat + static_cast<double>(e[j0 - 1].gleit) > e[j0].beat) --j0;
  float v = j0 == 0 ? neutral : e[j0 - 1].wert;
  for (int j = j0; j < k; ++j) v += (e[j].wert - v) * static_cast<float>((e[j + 1].beat - e[j].beat) / static_cast<double>(e[j].gleit));
  const ArrFxPunkt& l = e[k];
  const double ende = l.beat + static_cast<double>(l.gleit);
  if (l.gleit > 0.0f && ende > b + EPS) return {v + (l.wert - v) * static_cast<float>((b - l.beat) / static_cast<double>(l.gleit)), l.wert, ende - b};
  return {l.wert, l.wert, 0.0};
}

// Strand 7 task 5.2: the mask of the harmony lane in force at project beat b (the last entry at or before b), 0 before the first entry or without a lane
uint16_t harmonie_maske(const ArrSnapshot& s, double b) noexcept {
  int lo = 0, hi = s.n_harmonie;   // first index with beat > b
  while (lo < hi) {
    const int mi = (lo + hi) / 2;
    if (s.harmonie_beat[mi] <= b + EPS) lo = mi + 1;
    else hi = mi;
  }
  return lo == 0 ? 0 : s.harmonie_maske[lo - 1];
}

bool folgt_lane(const ArrSnapshot* s, int spur) noexcept {   // the stage of this track takes its scale from the lane
  return s && s->n_harmonie > 0 && s->spur[spur].midi.an && s->spur[spur].midi.skala_lane;
}

int erster_fx_ab(const ArrFxPunkt* e, int n, double b) {   // first index with beat >= b
  int lo = 0, hi = n;
  while (lo < hi) {
    const int mi = (lo + hi) / 2;
    if (e[mi].beat < b) lo = mi + 1;
    else hi = mi;
  }
  return lo;
}

}  // namespace

// Task 2.2 (decision 1): a track whose unit a late pool worker still computes is gated: every caller of senke_fuer for the snapshot in force gets a sink that does
// nothing (it remembers a note-off), so the callback never writes the sink state of that track while the worker reads it. The units use senke_roh.
ArrSenke* Arrangement::senke_fuer(const ArrSnapshot* s, int spur) const {
  if (s && s == snap_ && spur >= 0 && spur < ARR_SPUREN && spur_halter_[spur] >= 0) return &spur_sperre_;
  return senke_roh(s, spur);
}

ArrSenke* Arrangement::senke_roh(const ArrSnapshot* s, int spur) const {
  if (!s) return nullptr;
  const ArrSpur& sp = s->spur[spur];
  if (sp.ext.an) {   // hardware on a device port; an instrument that is not set up here has no sink and stays silent
    for (int d = 0; d < PULT_DEVICE_PORTS_N; ++d)
      if (PULT_DEVICE_PORT[d] == sp.ext.port) return senke_ext_[d];
    return nullptr;
  }
  if (sp.art == ArrArt::intern) return senke_intern_;
  if (sp.art == ArrArt::rack) return senke_rack_;   // 1.9 U6
  if (sp.art == ArrArt::strom) return senke_strom_;   // container core K7
  if (sp.art == ArrArt::wirt && sp.slot >= 1 && sp.slot <= ARR_WIRT_SLOTS) return senke_wirt_[sp.slot - 1];
  return nullptr;
}

void Arrangement::offen_aus_bis(int64_t ende) {
  int w = 0;
  for (int i = 0; i < n_offen_; ++i) {
    const Offen& o = offen_[i];
    if (o.aus - o.senke->vorhalt() < ende) {
      note_raus(o.spur, o.senke, o.aus, o.ton, 0, false, 0);
      continue;
    }
    offen_[w++] = o;
  }
  n_offen_ = w;
}

// A new tempo map: the off of a sounding note stays on its beat, not on the sample worked out at its note-on. A planned stop still caps it.
void Arrangement::noten_karte_neu(const Karte& k) {
  for (int i = 0; i < n_offen_; ++i) {
    Offen& o = offen_[i];
    if (o.aus <= o.an) continue;   // stopped before its entry: the off stays on the on
    int64_t aus = static_cast<int64_t>(std::llround(k.sample_at(o.aus_uhr))) + o.versatz;
    if (stopp_s_ >= 0) aus = std::min(aus, stopp_s_);
    o.aus = std::max(o.an, aus);
  }
}

void Arrangement::noten_fenster(const Karte& k, int spur, ArrSenke* se, int64_t von, int64_t bis, bool vorab) {
  const ArrSpur& sp = snap_->spur[spur];
  if (sp.n_noten == 0) return;
  const bool lane = folgt_lane(snap_, spur);   // task 5.2: a clip note takes the lane's mask at its own beat
  // Role offset of the track (playback key versatz_ms, in samples, early < 0 < late): the window of OUTPUT samples [von, bis) holds the notes whose logical sample
  // lies in [von - d, bis - d); each note then leaves at its logical sample + d. The beat map, the loop seam and the pass count all work on the logical axis.
  const int64_t d = sp.versatz;
  // An early offset (d < 0) pulls notes of the first logical d samples of the transport before its entry; they would fall out of every window. The window that holds the entry
  // takes them from the entry sample on (lo_l) and clamps them to the entry sample (below), so the first hit of a render or a play-from-start is never lost. Without a MIDI stage it plays exactly
  // AT the entry sample. A groove stage moves it by the swing / Humanise of the place it had BEFORE the clamp (`frueh` of note_raus: its pairs sit d behind the clamped sample), so a note on a pair start lands exactly at the entry, a note later in the pair at or after it, never before.
  const bool eintritt = d < 0 && von <= start_s_ && start_s_ < bis;
  const int64_t lo_l = eintritt ? std::min(von - d, start_s_) : von - d;
  double kb_lo = k.beat_at(static_cast<double>(lo_l) - 0.5);
  const double kb_hi = k.beat_at(static_cast<double>(bis - d) - 0.5);
  double urs = ursprung_;
  uint64_t dl = durchlauf_;   // strand 7 task 1.3: the pass of the window, part of the note key of the MIDI stage (D6)
  // Spec 2.2, §4.11: das Fenster liegt um den Vorhalt vor dem Kopf und kann schon hinter der Naht beginnen (die letzten
  // Blöcke vor dem Wrap); dann gehört es zum nächsten Durchlauf. bis − von ≥ 1 Beat ist länger als jeder Vorhalt, die
  // Schleife läuft höchstens einmal (Deckel 4 gegen Endlosschleifen bei kaputter Karte).
  for (int n = 0; n < 4 && klammer() && kb_lo - urs + start_beat_ >= bis_ + EPS; ++n) {
    urs += bis_ - von_;
    ++dl;
  }
  // A late offset (d > 0) puts the window behind the head: wrap() has already moved ursprung_ (it runs after the block that holds the seam), so the logical start of this window can
  // still lie before the seam, in the last part of the pass that just ended. That part belongs to the old pass: step back one pass; the loop below then crosses the seam again, so the
  // window covers the end of the old pass and the start of the new one, once each. The seam is compared in samples (the first sample of the current pass), not in beats.
  if (d > 0 && klammer() && dl > 0 && lo_l < std::llround(k.sample_at(von_ + urs - start_beat_))) {
    urs -= bis_ - von_;
    --dl;
  }
  for (int durchlauf = 0; durchlauf < 2; ++durchlauf) {
    const double p_a = kb_lo - urs + start_beat_;
    const double p_b = kb_hi - urs + start_beat_;
    const bool klammer = this->klammer() && p_a < bis_ + EPS;
    const double p_ende = klammer ? std::min(p_b + EPS, bis_) : p_b + EPS;
    for (int i = erste_note_ab(sp, p_a - EPS); i < sp.n_noten && sp.noten[i].beat < p_ende; ++i) {
      const ArrNote& n = sp.noten[i];
      const int64_t an_l = std::llround(k.sample_at(n.beat + urs - start_beat_));
      if (an_l < lo_l || an_l >= bis - d) continue;
      const int64_t an = eintritt ? std::max(an_l + d, start_s_) : an_l + d;
      if (an < start_s_ || (stopp_s_ >= 0 && an >= stopp_s_)) continue;
      // The core beat the note ends on: its own end, the loop seam, or the start of a later note of the same pitch inside it (row swing, versatz: a sink releases by pitch, so the
      // late off would cut the new note). It is kept as it is: after a new tempo map the off and the next note-on are worked out from the same beat and meet on the same sample.
      double aus_uhr = (klammer && n.beat + n.laenge > bis_ ? bis_ : n.beat + n.laenge) + urs - start_beat_;
      for (int j = i + 1; j < sp.n_noten && sp.noten[j].beat < n.beat + n.laenge; ++j) {
        if (sp.noten[j].ton != n.ton || sp.noten[j].beat <= n.beat) continue;
        aus_uhr = std::min(aus_uhr, sp.noten[j].beat + urs - start_beat_);
        break;
      }
      int64_t aus = std::llround(k.sample_at(aus_uhr)) + d;
      if (stopp_s_ >= 0) aus = std::min(aus, stopp_s_);
      aus = std::max(aus, an);
      // Strand F (Surge CC): a sink with a controller lead (regler_vorlauf) gets the per-note device values one window ahead of the note (vorab) and not again below (regler_bis_), so it can
      // put them a quantum before the note-on. The look-ahead pass does nothing else: no note, no open-note entry.
      if (vorab) {
        for (uint64_t m = sp.bk_rastet; m != 0 && sp.n_auto > 0; m &= m - 1) {
          const int param = __builtin_ctzll(m);
          float wert = 0.0f;
          bool relativ = false;
          if (arr_geraet_lane_wert(sp, param, n.beat, &wert, &relativ)) se->note_regler(spur, an, param, wert, relativ);
        }
        continue;
      }
      if (note_stumm(spur, se, an)) {   // the track is muted at this sample: no voice is started, the sink falls silent and rests (the off of an earlier note still comes)
        ++noten_stumm_;
        continue;
      }
      if (n_offen_ >= ARR_OFFEN) {   // Liste voll: lieber keine Note als eine hängende
        ++noten_verloren_;
        continue;
      }
      offen_[n_offen_++] = Offen{n.id, spur, n.ton, an, aus, n.beat + n.laenge, se, aus_uhr, d};
      // sampler A2 (E8.3): a latched device knob takes the lane value of THIS note's beat, not the value of the block's last sample: the sink puts it at the note's sample, before the note.
      // Only tracks with a mask pay for it (ctz over the set bits, one stateless lane read each); a track without a latched knob takes no step here.
      // A note whose values the look-ahead already handed over (an < regler_bis_) takes none here.
      for (uint64_t m = an >= regler_bis_[spur] ? sp.bk_rastet : 0; m != 0 && sp.n_auto > 0; m &= m - 1) {
        const int param = __builtin_ctzll(m);
        float wert = 0.0f;
        bool relativ = false;
        if (arr_geraet_lane_wert(sp, param, n.beat, &wert, &relativ)) se->note_regler(spur, an, param, wert, relativ);
      }
      // bit 63 of the stage key marks a live key (the stage does not move those); a clip note's hash must never carry it on a groove track.
      // Only a groove track is masked: without groove the full key keeps feeding chance and velocity random, so saved projects replay unchanged.
      uint64_t schl = n.id * 0x9e3779b97f4a7c15ull + dl;
      if (sp.midi.an && sp.midi.groove) schl &= ~(1ull << 63);
      note_raus(spur, se, an, n.ton, n.vel, true, schl, lane ? harmonie_maske(*snap_, n.beat) : 0, eintritt ? std::max<int64_t>(start_s_ - (an_l + d), 0) : 0);   // frueh: the clamp's pull
    }
    if (!klammer || p_b <= bis_) break;
    kb_lo = bis_ + urs - start_beat_;   // der nächste Durchlauf beginnt auf der Naht mit p = von
    urs += bis_ - von_;
    ++dl;
  }
}

// Tracker task 16: the bend and pegel events of a bk track in the window [von, bis), on the very structure of noten_fenster (the loop seam included), each at the sample of its beat with
// its glide length in samples from the beat map. Besides the events of the list the window carries the STATE of the list at the two places where the play position jumps: the transport
// entry (start_s_: the instance was just reset to neutral, the value in force at start_beat_ goes in, a running glide as a jump to its current value plus a glide to its target) and the
// loop seam (the new pass begins at von_: the value in force there, the same way, always sent because the instance holds what the end of the old pass left). Neutral at the entry is
// not sent (the reset did it). A track without events returns at once.
void Arrangement::fx_fenster(const Karte& k, int spur, ArrSenke* se, int64_t von, int64_t bis) {
  const ArrSpur& sp = snap_->spur[spur];
  if (sp.n_bend == 0 && sp.n_pegel == 0) return;
  // Role offset of the track (versatz, samples, early < 0 < late), the same structure as noten_fenster: the window of OUTPUT samples [von, bis) holds the events whose logical
  // sample lies in [von - d, bis - d); each leaves at its logical sample + d. The beat map, the loop seam and the pass count work on the logical axis.
  const int64_t d = sp.versatz;
  const struct Liste {
    const ArrFxPunkt* e;
    int n;
    bool pegel;
    float neutral;
  } listen[2] = {{sp.bend, sp.n_bend, false, 0.0f}, {sp.pegel, sp.n_pegel, true, 1.0f}};
  auto frei = [&](int64_t an) { return an >= von && an < bis && an >= start_s_ && !(stopp_s_ >= 0 && an >= stopp_s_); };
  // the state of both lists at project beat p, as events at OUTPUT sample `ziel` of the pass with origin `urs`; immer: also when the value is neutral and nothing glides.
  // A glide ends at its logical sample + d, so its length is the difference of the output samples.
  auto stand = [&](double p, int64_t ziel, double urs, bool immer) {
    for (const Liste& li : listen) {
      if (li.n == 0) continue;
      const FxStand st = fx_stand(li.e, li.n, p, li.neutral);
      int64_t gl = 0;
      if (st.rest > 0.0) gl = std::llround(k.sample_at(p + st.rest + urs - start_beat_)) + d - ziel;
      if (immer || st.wert != li.neutral || gl > 0) se->fx(spur, ziel, li.pegel, gl > 0 ? st.wert : st.ziel, 0);
      if (gl > 0) se->fx(spur, ziel, li.pegel, st.ziel, gl);
    }
  };
  // The transport entry: the value in force at start_beat_ goes in where the first logical sample leaves (a late offset: d behind the entry; an early one: clamped to the entry).
  const int64_t eintritt_s = start_s_ + std::max<int64_t>(d, 0);
  if (eintritt_s >= von && eintritt_s < bis && frei(eintritt_s)) stand(start_beat_, eintritt_s, ursprung_, false);
  // An early offset pulls events of the first logical |d| samples before the entry; the window that holds the entry takes them from the entry sample on and clamps them to it
  // (as noten_fenster does for notes), so the value in force after the shifted entry is the right one.
  const bool eintritt = d < 0 && von <= start_s_ && start_s_ < bis;
  const int64_t lo_l = eintritt ? std::min(von - d, start_s_) : von - d;
  double kb_lo = k.beat_at(static_cast<double>(lo_l) - 0.5);
  const double kb_hi = k.beat_at(static_cast<double>(bis - d) - 0.5);
  double urs = ursprung_;
  uint64_t dl = durchlauf_;
  for (int n = 0; n < 4 && klammer() && kb_lo - urs + start_beat_ >= bis_ + EPS; ++n) {
    urs += bis_ - von_;
    ++dl;
  }
  // A late offset: the logical start of the window can still lie before the seam although wrap() has run: that part belongs to the old pass (see noten_fenster)
  if (d > 0 && klammer() && dl > 0) {
    const int64_t naht_l = std::llround(k.sample_at(von_ + urs - start_beat_));
    if (lo_l < naht_l) {
      urs -= bis_ - von_;
      --dl;
    } else if (lo_l == naht_l && frei(naht_l + d)) {
      stand(von_, naht_l + d, urs, true);   // the window starts ON the seam sample of the pass wrap() already moved to: no window crosses it, so the seam value goes here
    }
  }
  for (int durchlauf = 0; durchlauf < 2; ++durchlauf) {
    const double p_a = kb_lo - urs + start_beat_;
    const double p_b = kb_hi - urs + start_beat_;
    const bool klammer = this->klammer() && p_a < bis_ + EPS;
    const double p_ende = klammer ? std::min(p_b + EPS, bis_) : p_b + EPS;
    if (durchlauf == 1) {   // the seam: the new pass begins at von_ on the (logical) sample of the seam
      const int64_t naht = std::llround(k.sample_at(kb_lo)) + d;
      if (frei(naht)) stand(von_, naht, urs, true);
    }
    for (const Liste& li : listen)
      for (int i = erster_fx_ab(li.e, li.n, p_a - EPS); i < li.n && li.e[i].beat < p_ende; ++i) {
        const ArrFxPunkt& x = li.e[i];
        const int64_t an_l = std::llround(k.sample_at(x.beat + urs - start_beat_));
        if (an_l < lo_l || an_l >= bis - d) continue;
        const int64_t an = eintritt ? std::max(an_l + d, start_s_) : an_l + d;
        if (!frei(an)) continue;
        const int64_t gl = x.gleit > 0.0f ? std::llround(k.sample_at(x.beat + static_cast<double>(x.gleit) + urs - start_beat_)) + d - an : 0;
        se->fx(spur, an, li.pegel, x.wert, gl > 0 ? gl : 0);
      }
    if (!klammer || p_b <= bis_) break;
    kb_lo = bis_ + urs - start_beat_;
    urs += bis_ - von_;
    ++dl;
  }
}

// Variant a of 2026-11-21: true = the note-on at sample `an` of track `spur` is not sent because the track's own mute is on at that very sample. The core hands the mute
// course of this block to the Arrangement before block() (Kern audio(): verlauf, then block), so a scene that unmutes on the bar keeps the note on that bar. Only where
// that course is the whole truth: an internal sink without look-ahead (vorhalt 0: the note lies in this block), no mute lane (auto_block replaces the course after
// this point), no track PFL (the cue hears the track in front of the mute), no freeze, tap or export run (they render the track whatever the mixer says).
bool Arrangement::note_stumm(int spur, const ArrSenke* se, int64_t an) const {
  if (!stumm_ruhe_ || !snap_ || sonderlauf() || !se || se->vorhalt() != 0) return false;
  if (spur < 0 || spur >= ARR_SPUREN || snap_->spur[spur].art != ArrArt::intern || auto_lane_da(spur, 2)) return false;
  const Wert& cu = w_[spur][ARR_F_CUE];
  if (cu.vl || cu.w >= 0.5f) return false;
  const int64_t t = an - noten_s0_;
  if (t < 0 || t >= noten_m_) return false;
  const Wert& mu = w_[spur][2];
  return (mu.vl ? mu.vl[t] : mu.w) >= 0.5f;
}

void Arrangement::noten_block(const Karte& k, int64_t s0, int m) {
  noten_s0_ = s0;
  noten_m_ = m;
  if (snap_ && snap_->n_harmonie > 0) {   // task 5.2: where the project beat stands in this block, for live keys and free arp steps (lane_maske_bei)
    lane_laeuft_ = status_ == ArrStatus::wartet || status_ == ArrStatus::spielt;
    lane_ab_ = start_s_;
    const bool drin = lane_laeuft_ && s0 >= start_s_;   // before the entry the line starts at the entry with start_beat_
    lane_s0_ = drin ? s0 : start_s_;
    lane_b0_ = drin ? projekt_beat_bei(k, s0) : start_beat_;
    lane_bps_ = m > 0 ? (k.beat_at(static_cast<double>(s0 + m)) - k.beat_at(static_cast<double>(s0))) / m : 0.0;
  }
  if (snap_ != regler_snap_) {   // another playback: its lane values may differ, the look-ahead starts over
    regler_snap_ = snap_;
    for (int64_t& b : regler_bis_) b = 0;
  }
  offen_aus_bis(s0 + m);   // fällige Offs zuerst, vor den Ons desselben Samples
  if (!snap_ || (status_ != ArrStatus::wartet && status_ != ArrStatus::spielt)) {
    stufen_lauf(k, s0, m);   // strand 7 task 1.3: a held live key arpeggiates on a stopped transport too
    return;
  }
  for (int i = 0; i < ARR_SPUREN; ++i) {
    ArrSenke* se = senke_fuer(snap_, i);
    if (!se) continue;
    const int64_t v = se->vorhalt();
    // Grenze (Review K2b F6): steigt das Quantum, wächst der Vorhalt der Wirt-Senke (2n) und von springt über
    // gesendet_bis hinaus. Note-Ein im übersprungenen Fenster [gesendet_bis, s0 + v) fallen weg (Probe 256 -> 512: 598
    // statt 600 gesendet); node.lock-quantum verhindert den Fall im Betrieb. Sinkt das Quantum, geht nichts verloren, die
    // schon gesendeten Noten kommen um die Differenz der Vorhalte zu früh (Probe 512 -> 256: höchstens 512 Samples).
    const int64_t von = std::max(s0 + v, gesendet_bis_[i]), bis = s0 + m + v;
    // Studio jam: a sink with a lead (v > 0) has sent the notes up to sample s0 + m + v before the swap of a pending playback at vor_s_. From vor_s_ on it plans from the pending
    // snapshot (same sink, no MIDI stage on the track), so the first beat after the swap is the new one and the old one is never sent. The sinks without a lead swap at vor_s_ itself.
    const bool vor = vor_ && v > 0 && bis > vor_s_ && senke_fuer(vor_, i) == se && !snap_->spur[i].midi.an && !vor_->spur[i].midi.an;
    const int64_t mitte = vor ? std::clamp(vor_s_, von, bis) : bis;
    // t_3a80f636: the pending snapshot has a later role offset of this track: the part from it starts where the logical stretch the old offset sent last ends, d_new - d_old later
    // (done once per swap, vor_gesch_; the block that holds the swap sample then finds the frontier moved). Without it the notes in between went out under both offsets.
    int64_t mitte2 = mitte;
    if (vor && vor_gesch_[i] != vor_folge_) {
      vor_gesch_[i] = vor_folge_;
      const ArrSpur& o = snap_->spur[i];
      const ArrSpur& n = vor_->spur[i];
      if (o.kennung == n.kennung && o.art == n.art) mitte2 = mitte + std::max<int64_t>(n.versatz - o.versatz, 0);   // the same track, as in tausche
    }
    if (mitte > von) {
      noten_fenster(k, i, se, von, mitte);
      fx_fenster(k, i, se, von, mitte);   // tracker task 16: the bend and pegel events of the same window
    }
    if (vor && bis > mitte2) {
      const ArrSnapshot* jetzt = snap_;
      snap_ = vor_;
      noten_fenster(k, i, se, mitte2, bis);
      fx_fenster(k, i, se, mitte2, bis);
      snap_ = jetzt;
    }
    if (const int64_t lv = se->regler_vorlauf(); lv > 0 && !vor && snap_->spur[i].bk_rastet != 0) {   // strand F: the per-note device values of the NEXT window, now
      const int64_t a = std::max(bis, regler_bis_[i]);
      if (bis + lv > a) {
        noten_fenster(k, i, se, a, bis + lv, true);
        regler_bis_[i] = bis + lv;
      }
    }
    gesendet_bis_[i] = std::max(gesendet_bis_[i], std::max(bis, mitte2));
  }
  offen_aus_bis(s0 + m);   // Offs kurzer Noten, die in diesem Block an- und ausgehen
  stufen_lauf(k, s0, m);   // strand 7 task 1.3: the MIDI stages send what this window holds
}

// Strand 7 task 1.3: the one way a note leaves the Arrangement. A track with an active stage in the snapshot in force queues the note in its stage (the stage sends it,
// or what it makes of it, to the sink named here in stufen_lauf); every other track sends to the sink at once, as before.
void Arrangement::note_raus(int spur, ArrSenke* se, int64_t ziel, uint8_t ton, uint8_t vel, bool an, uint64_t schluessel, uint16_t maske, int64_t frueh) noexcept {
  if (spur >= 0 && spur < ARR_SPUREN && spur_halter_[spur] >= 0) {   // task 2.2: a gated track (also through a sink pointer kept from before the drop)
    spur_sperre_.note(spur, ziel, ton, vel, an);
    return;
  }
  if (snap_ && snap_->spur[spur].midi.an) {
    stufen_->st[spur].ein(se, ziel, ton, vel, an, schluessel, maske, frueh);
    return;
  }
  se->note(spur, ziel, ton, vel, an);
}

// Grid points of `rate` beats whose sample lies in [von, bis), ascending, at most MIDI_RASTER_MAX (D4). While the transport plays (or waits for its entry), from
// the entry sample to a planned stop, the points are project beats g mapped to samples exactly as noten_fenster maps note beats (the same origin urs, the same
// loop-pass walk); in the first pass the grid runs from project beat 0, in every later pass it restarts at von_ (the seam sample is a point). The step number is the
// count since the transport start: j - j_start in the first pass, then n0 + (pass - 1) * nL + j. Outside that span (stopped, before the entry, after the stop) the
// points are multiples of `rate` on the clock beat axis of the map, numbered by the multiple.
// Task 5.2 (lane): every point carries the harmony lane's mask, at its project beat g, or at start_beat_ for a clock point.
void Arrangement::stufe_raster(const Karte& k, double rate, int64_t von, int64_t bis, MidiRaster& r, bool lane, int64_t d) const noexcept {
  r.n = 0;
  // Role offset: everything below works on the logical window [von - d, bis - d) (the transport entry, the stop and the loop seam are logical samples, as in groove_paare); the
  // points it finds leave d later, on whichever way out of the function.
  struct Schieben {
    MidiRaster& r;
    int64_t d;
    ~Schieben() {
      for (int i = 0; i < r.n; ++i) r.s[i] += d;
    }
  } schieben{r, d};
  von -= d;
  bis -= d;
  if (!(rate > 0.0) || bis <= von) return;
  auto rein = [&](int64_t s, uint64_t nr, uint16_t maske) {
    if (r.n < MIDI_RASTER_MAX && (r.n == 0 || s > r.s[r.n - 1])) {
      r.s[r.n] = s;
      r.nr[r.n] = nr;
      r.maske[r.n] = maske;
      ++r.n;
    }
  };
  const uint16_t uhr_maske = lane && snap_ ? harmonie_maske(*snap_, start_beat_) : 0;
  auto uhr = [&](int64_t a, int64_t b) {
    if (b <= a) return;
    for (int64_t j = static_cast<int64_t>(std::ceil(k.beat_at(static_cast<double>(a) - 0.5) / rate - EPS)), n = 0; n < MIDI_RASTER_MAX + 4 && r.n < MIDI_RASTER_MAX; ++j, ++n) {
      const int64_t s = std::llround(k.sample_at(static_cast<double>(j) * rate));
      if (s >= b) break;
      if (s >= a) rein(s, static_cast<uint64_t>(j), uhr_maske);
    }
  };
  const bool laeuft = snap_ && (status_ == ArrStatus::wartet || status_ == ArrStatus::spielt);
  if (!laeuft) {
    uhr(von, bis);
    return;
  }
  const int64_t pa = std::min(bis, std::max(von, start_s_));
  const int64_t pb = std::max(pa, stopp_s_ >= 0 ? std::min(bis, stopp_s_) : bis);
  uhr(von, pa);
  if (pb > pa) {
    const int64_t j_start = static_cast<int64_t>(std::ceil(start_beat_ / rate - EPS));
    const int64_t n0 = static_cast<int64_t>(std::ceil(bis_ / rate - EPS)) - j_start;   // points of the first pass, [start_beat_, bis_)
    const int64_t n_l = static_cast<int64_t>(std::ceil((bis_ - von_) / rate - EPS));    // points of every later pass, [von_, bis_)
    double kb_lo = k.beat_at(static_cast<double>(pa) - 0.5);
    const double kb_hi = k.beat_at(static_cast<double>(pb) - 0.5);
    double urs = ursprung_;
    uint64_t dl = durchlauf_;
    for (int n = 0; n < 4 && klammer() && kb_lo - urs + start_beat_ >= bis_ + EPS; ++n) {
      urs += bis_ - von_;
      ++dl;
    }
    for (int durchlauf = 0; durchlauf < 2; ++durchlauf) {
      const double p_a = kb_lo - urs + start_beat_;
      const double p_b = kb_hi - urs + start_beat_;
      const bool klammer = this->klammer() && p_a < bis_ + EPS;
      const double p_ende = klammer ? std::min(p_b + EPS, bis_) : p_b + EPS;
      const double o = dl > 0 ? von_ : 0.0;   // the grid origin of this pass
      int64_t j = static_cast<int64_t>(std::ceil((p_a - o) / rate - EPS));
      if (dl > 0 && j < 0) j = 0;
      for (int n = 0; n < MIDI_RASTER_MAX + 4 && r.n < MIDI_RASTER_MAX; ++j, ++n) {
        const double g = o + static_cast<double>(j) * rate;
        if (g >= p_ende) break;
        const int64_t s = std::llround(k.sample_at(g + urs - start_beat_));
        if (s >= pb) break;
        if (s < pa) continue;
        const int64_t nr = dl == 0 ? j - j_start : n0 + static_cast<int64_t>(dl - 1) * n_l + j;
        rein(s, static_cast<uint64_t>(nr), lane ? harmonie_maske(*snap_, g) : 0);
      }
      if (!klammer || p_b <= bis_) break;
      kb_lo = bis_ + urs - start_beat_;
      urs += bis_ - von_;
      ++dl;
    }
  }
  uhr(pb, bis);
}

// Groove pairs (plan 2026-12-04 midi-groove-stage, task 2): the pairs of 2 * raster beats whose [s0, s2) meets [von, bis), ascending, at most
// MIDI_GROOVE_PAARE. A pair is numbered on the PROJECT beat axis, P = floor(g / (2 * raster)) (the clock beat while the transport stands), never by a
// step count, so the Humanise key of a note is the same in every loop pass, from every start position and in the export. The samples come through the
// walk of stufe_raster (the same origin urs, the same loop-pass walk, the transport entry and a planned stop, the clock axis around them). A pair that
// the loop end or a planned stop cuts is clamped to the cut sample and has schwingt = false; so is the first pair of a later pass when the loop start
// lies inside it (its start beat is before the seam).
void Arrangement::groove_paare(const Karte& k, double raster, int64_t von, int64_t bis, MidiGroove& g, int64_t swing) const noexcept {
  g.n = 0;
  if (!(raster > 0.0) || bis <= von) return;
  const double laenge = 2.0 * raster;
  const double bruch = static_cast<double>(swing) / 100.0;
  const double unendlich = 1e18;
  // one pair P, mapped by sample_at(beat + off); lo_b / hi_b: the loop pass bounds in beats (a pair crossing them is cut), uhr: clock axis (no planned stop)
  auto rein = [&](int64_t P, double off, double lo_b, double hi_b, bool uhr) {
    if (g.n >= MIDI_GROOVE_PAARE) return;
    const double b0 = static_cast<double>(P) * laenge;
    auto smp = [&](double b) { return static_cast<int64_t>(std::llround(k.sample_at(b + off))); };
    int64_t s0 = smp(b0), s1 = smp(b0 + raster), sw = smp(b0 + laenge * bruch), s2 = smp(b0 + laenge);
    bool schwingt = true;
    if (b0 < lo_b - EPS) {
      s0 = smp(lo_b);
      schwingt = false;
    }
    if (b0 + laenge > hi_b + EPS) {
      s2 = std::min(s2, smp(hi_b));
      schwingt = false;
    }
    if (!uhr && stopp_s_ >= 0 && s2 > stopp_s_) {
      s2 = stopp_s_;
      schwingt = false;
    }
    s1 = std::clamp(s1, s0, s2);
    sw = std::clamp(sw, s0, s2);
    if (s2 <= s0 || s2 <= von || s0 >= bis) return;
    if (g.n > 0 && s0 < g.s2[g.n - 1]) return;   // already covered by the pair before (the seam of the walk)
    g.s0[g.n] = s0;
    g.s1[g.n] = s1;
    g.sw[g.n] = sw;
    g.s2[g.n] = s2;
    g.paar[g.n] = P;
    g.schwingt[g.n] = schwingt;
    ++g.n;
  };
  auto strecke = [&](double p_a, double p_b, double off, double lo_b, double hi_b, bool uhr) {
    int64_t P = static_cast<int64_t>(std::floor(p_a / laenge + EPS));
    if (lo_b > -unendlich / 2) P = std::max(P, static_cast<int64_t>(std::floor(lo_b / laenge + EPS)));
    for (int n = 0; n < MIDI_GROOVE_PAARE + 4 && g.n < MIDI_GROOVE_PAARE; ++P, ++n) {
      if (static_cast<double>(P) * laenge >= p_b) break;
      rein(P, off, lo_b, hi_b, uhr);
    }
  };
  auto uhr = [&](int64_t a, int64_t b) {
    if (b <= a) return;
    strecke(k.beat_at(static_cast<double>(a) - 0.5), k.beat_at(static_cast<double>(b) - 0.5) + EPS, 0.0, -unendlich, unendlich, true);
  };
  const bool laeuft = snap_ && (status_ == ArrStatus::wartet || status_ == ArrStatus::spielt);
  if (!laeuft) {
    uhr(von, bis);
    return;
  }
  const int64_t pa = std::min(bis, std::max(von, start_s_));
  const int64_t pb = std::max(pa, stopp_s_ >= 0 ? std::min(bis, stopp_s_) : bis);
  uhr(von, pa);
  if (pb > pa) {
    double kb_lo = k.beat_at(static_cast<double>(pa) - 0.5);
    const double kb_hi = k.beat_at(static_cast<double>(pb) - 0.5);
    double urs = ursprung_;
    uint64_t dl = durchlauf_;
    for (int n = 0; n < 4 && klammer() && kb_lo - urs + start_beat_ >= bis_ + EPS; ++n) {
      urs += bis_ - von_;
      ++dl;
    }
    // The window of a late-offset track (the caller passes [von - d, bis - d)) can start before the seam although wrap() has already run: its first part still belongs to the old
    // pass, exactly as in noten_fenster. Step back one pass; the loop below crosses the seam again.
    if (klammer() && dl > 0 && pa < std::llround(k.sample_at(von_ + urs - start_beat_))) {
      urs -= bis_ - von_;
      --dl;
    }
    for (int durchlauf = 0; durchlauf < 2; ++durchlauf) {
      const double p_a = kb_lo - urs + start_beat_;
      const double p_b = kb_hi - urs + start_beat_;
      const bool klammer = this->klammer() && p_a < bis_ + EPS;
      const double p_ende = klammer ? std::min(p_b + EPS, bis_) : p_b + EPS;
      strecke(p_a, p_ende, urs - start_beat_, dl > 0 ? von_ : -unendlich, klammer ? bis_ : unendlich, false);
      if (!klammer || p_b <= bis_) break;
      kb_lo = bis_ + urs - start_beat_;
      urs += bis_ - von_;
      ++dl;
    }
  }
  uhr(pb, bis);
}

// Strand 7 task 1.3: every track with an active stage runs its stage over the window of this block in sink time, [s0 + vorhalt, s0 + m + vorhalt) (D1 2.2, the
// look-ahead of noten_fenster), from where the last run ended. Called at the end of noten_block, also when the transport stands.
void Arrangement::stufen_lauf(const Karte& k, int64_t s0, int m) noexcept {
  if (!snap_) return;
  for (int i = 0; i < ARR_SPUREN; ++i) {
    const ArrMidiParam& p = snap_->spur[i].midi;
    if (!p.an || spur_halter_[i] >= 0) continue;   // task 2.2: the stage of a gated track keeps its outputs until the track is back
    ArrSenke* se = senke_fuer(snap_, i);
    if (!se) continue;
    const int64_t v = se->vorhalt();
    const int64_t von = std::max(s0 + v, stufe_bis_[i]), bis = s0 + m + v;
    MidiRaster r;
    r.n = 0;
    const bool lane = folgt_lane(snap_, i);   // task 5.2
    if (p.arp && p.sync) stufe_raster(k, p.rate_beats, von, bis, r, lane, snap_->spur[i].versatz);
    if (lane && p.arp && !p.sync) lane_frei(r, von, bis);
    if (p.groove) {
      MidiGroove g;   // on the stack, filled per run (a fixed array: no allocation)
      // The stage works on the shifted axis (the notes arrive at logical sample + d): the pairs of the logical window [von - d, bis - d) move by d as a whole, so the swing warp and
      // the Humanise key of a note are those of its logical place and the role offset is a constant shift, also under swing.
      const int64_t d = snap_->spur[i].versatz;
      groove_paare(k, p.groove_raster, von - d, bis - d, g, p.swing);
      for (int j = 0; j < g.n; ++j) {
        g.s0[j] += d;
        g.s1[j] += d;
        g.sw[j] += d;
        g.s2[j] += d;
      }
      stufen_->st[i].lauf(p, r, bis, &g);
    } else {
      stufen_->st[i].lauf(p, r, bis);
    }
    stufe_bis_[i] = std::max(stufe_bis_[i], bis);
  }
}

// Strand 7 task 1.3: a new snapshot (before snap_ is replaced, after noten_tauschen and live_tauschen queued their offs). A stage that goes away (no stage, no sink in
// the new snapshot) or moves to another sink ends every output at the swap; one that keeps its sink and changes its parameters swaps them at the swap (MidiStufe::tausch).
// The swap sample is in sink time: s plus the vorhalt of the sink the outputs went to.
void Arrangement::stufen_tauschen(const ArrSnapshot* neu, int64_t s) noexcept {
  if (!snap_) return;
  for (int i = 0; i < ARR_SPUREN; ++i) {
    const ArrMidiParam& alt = snap_->spur[i].midi;
    if (!alt.an) continue;
    ArrSenke* se = senke_fuer(snap_, i);
    if (!se) continue;
    MidiStufe& st = stufen_->st[i];
    const int64_t t = s + se->vorhalt();
    if (!neu || !neu->spur[i].midi.an || senke_fuer(neu, i) != se) st.alle_aus(t);
    else if (!gleich(alt, neu->spur[i].midi)) st.tausch(neu->spur[i].midi, t);
  }
}

// Strand 7 task 3.3: differences of 64-bit counters taken to 32 bits wrap (two's complement), as /zustand/arr/midi documents
ArrMidiZaehler Arrangement::midi_zaehler(int spur0) const noexcept {
  ArrMidiZaehler z;
  if (spur0 < 0 || spur0 >= ARR_SPUREN) return z;
  const MidiStufe& st = stufen_->st[spur0];
  const auto w = [](uint64_t a, uint64_t b) { return static_cast<int32_t>(static_cast<uint32_t>(a - b)); };
  z.gehalten = st.gehalten();
  z.ein = w(st.ein_noten(), stufe_basis_[spur0][0]);
  z.aus = w(st.aus_noten(), stufe_basis_[spur0][1]);
  z.verloren = w(st.verloren(), stufe_basis_[spur0][2]);
  return z;
}

// Task 5.2: the lane's beat at sample s (a live key, a free arp step): while the transport plays and s lies at or after its entry, the project beat of s from the
// block noten_block worked on last (linear inside it); a loop seam ahead of it is followed (past the loop end the beat wraps to the loop start); otherwise start_beat_.
double Arrangement::lane_beat_bei(int64_t s) const noexcept {
  if (!lane_laeuft_ || s < lane_ab_) return start_beat_;
  double b = lane_b0_ + static_cast<double>(s - lane_s0_) * lane_bps_;
  if (klammer() && bis_ > von_ && lane_b0_ < bis_ + EPS && b >= bis_ - EPS) b = von_ + std::fmod(std::max(0.0, b - bis_), bis_ - von_);
  return b;
}

uint16_t Arrangement::lane_maske_bei(int64_t s) const noexcept {
  if (!snap_ || snap_->n_harmonie == 0) return 0;
  return harmonie_maske(*snap_, lane_beat_bei(s));
}

// Free arp steps follow the lane at their own sample: the mask at the start of the run [von, bis) and every change inside it, at the sample of the change (a step's
// target sample is a project sample whatever the lead of its sink, like the target of a clip note or a live key). A loop seam inside the run restarts the lane at the
// loop start's mask. Past MIDI_RASTER_FREI_MAX changes the later ones wait for the next run.
void Arrangement::lane_frei(MidiRaster& r, int64_t von, int64_t bis) const noexcept {
  r.frei_n = 0;
  r.maske_frei = lane_maske_bei(von);
  if (!snap_ || !lane_laeuft_ || !(lane_bps_ > 0.0) || bis <= von) return;
  const int n = snap_->n_harmonie;
  const double* bt = snap_->harmonie_beat;
  const int64_t ref = std::max(von, lane_ab_);   // before the entry the lane stands at start_beat_
  const double bl = lane_beat_bei(ref), bh = bl + static_cast<double>(bis - ref) * lane_bps_;
  auto rein = [&](double beat, uint16_t maske) {
    const int64_t sc = ref + std::llround((beat - bl) / lane_bps_);
    if (sc <= von || sc >= bis || r.frei_n >= MIDI_RASTER_FREI_MAX) return;
    r.frei_s[r.frei_n] = sc;
    r.frei_maske[r.frei_n] = maske;
    ++r.frei_n;
  };
  const bool naht = klammer() && bis_ > von_ && bl < bis_ - EPS && bh >= bis_ - EPS;
  const double ende = naht ? bis_ : bh;
  for (int i = static_cast<int>(std::upper_bound(bt, bt + n, bl + EPS) - bt); i < n && bt[i] < ende - EPS; ++i) rein(bt[i], snap_->harmonie_maske[i]);
  if (!naht) return;
  rein(bis_, harmonie_maske(*snap_, von_));   // the seam: the loop start's mask
  const double rest = von_ + (bh - bis_);
  for (int i = static_cast<int>(std::upper_bound(bt, bt + n, von_ + EPS) - bt); i < n && bt[i] < rest - EPS; ++i) rein(bis_ + (bt[i] - von_), snap_->harmonie_maske[i]);
}

bool Arrangement::stufen_ruhig() const noexcept {
  for (int i = 0; i < ARR_SPUREN; ++i)
    if (!stufen_->st[i].ruhig()) return false;
  return true;
}

// 1.8 T7b: live notes (header). The On goes to the sink of the track now, the entry keeps that sink for the Off.
void Arrangement::live_note(int spur0, int64_t ziel, uint8_t ton, uint8_t vel, bool an) noexcept {
  if (spur0 < 0 || spur0 >= ARR_SPUREN) return;
  ton &= 0x7f;
  ArrSenke*& h = live_[spur0][ton];
  if (an) {
    ArrSenke* se = senke_fuer(snap_, spur0);
    if (!se) return;   // an empty track or none loaded: nothing to play, nothing to hold
    if (h) {   // retrigger: the old note ends at the new onset
      note_raus(spur0, h, ziel, ton, 0, false, 0);
      h = nullptr;
      --n_live_;
    }
    h = se;
    live_an_[spur0][ton] = ziel;
    ++n_live_;
    note_raus(spur0, se, ziel, ton, vel == 0 ? 1 : vel, true, (1ull << 63) | live_zaehler_++, folgt_lane(snap_, spur0) ? lane_maske_bei(ziel) : 0);
    return;
  }
  if (!h) return;   // an off with no on (a key held before the arm, a track without a sink)
  note_raus(spur0, h, ziel, ton, 0, false, 0);
  h = nullptr;
  --n_live_;
}

void Arrangement::live_bend(int spur0, int64_t ziel, int wert14) noexcept {
  if (spur0 < 0 || spur0 >= ARR_SPUREN) return;
  if (ArrSenke* se = senke_fuer(snap_, spur0)) se->bend_rad(spur0, ziel, wert14);
}

void Arrangement::live_mod(int spur0, int64_t ziel, int wert7) noexcept {
  if (spur0 < 0 || spur0 >= ARR_SPUREN) return;
  if (ArrSenke* se = senke_fuer(snap_, spur0)) se->mod_rad(spur0, ziel, wert7);
}

// kraken patch field: the pin goes to the sink of the track now, stamped with the generation of the snapshot it was sent against (header).
void Arrangement::live_stift(int spur0, int satz, int zeile, int spalte, float wert) noexcept {
  if (spur0 < 0 || spur0 >= ARR_SPUREN) return;
  ArrSenke* se = senke_fuer(snap_, spur0);
  if (!se) return;
  se->stift(spur0, satz, zeile, spalte, wert, snap_gen_);
}

void Arrangement::live_spur_aus(int spur0, int64_t ziel) noexcept {
  if (spur0 < 0 || spur0 >= ARR_SPUREN) return;
  for (int ton = 0; ton < 128; ++ton) {
    ArrSenke*& h = live_[spur0][ton];
    if (!h) continue;
    note_raus(spur0, h, ziel, static_cast<uint8_t>(ton), 0, false, 0);
    h = nullptr;
    --n_live_;
  }
}

void Arrangement::live_alle_aus(int64_t ziel) noexcept {
  if (n_live_ == 0) return;
  for (int i = 0; i < ARR_SPUREN; ++i) live_spur_aus(i, ziel);
}

// A swap: a held key whose track gets another sink (or none) ends on the sink that got the On, at the same sample and by the same rule as noten_tauschen (a track
// that stays on its sink keeps its keys: a rack changing its members ends what a member held by its own record, ArrRackSenke::abgaenge).
void Arrangement::live_tauschen(const ArrSnapshot* neu, int64_t s) {
  if (n_live_ == 0) return;
  for (int i = 0; i < ARR_SPUREN; ++i) {
    ArrSenke* nach = senke_fuer(neu, i);
    for (int ton = 0; ton < 128; ++ton) {
      ArrSenke*& h = live_[i][ton];
      if (!h || h == nach) continue;
      note_raus(i, h, s + h->vorhalt(), static_cast<uint8_t>(ton), 0, false, 0);
      h = nullptr;
      --n_live_;
    }
  }
}

// 1.8 T7b review fix: the transport stop (also a planned one, carried out at its own sample inside a block) closes the live keys that began at or before s. A key whose On is
// stamped AFTER s was queued by midi_ein_stempeln before Arrangement::block ran: closing it here would put its Off before its On in the sink (a hanging note, and the player's
// own Off would then be dropped for want of an entry). It stays held; the all-off of the sinks at s precedes its On, so it sounds from its onset on and the player's Off ends it.
void Arrangement::live_aus_bis(int64_t s) noexcept {
  if (n_live_ == 0) return;
  for (int i = 0; i < ARR_SPUREN; ++i)
    for (int ton = 0; ton < 128; ++ton) {
      ArrSenke*& h = live_[i][ton];
      if (!h || live_an_[i][ton] > s) continue;
      note_raus(i, h, s, static_cast<uint8_t>(ton), 0, false, 0);
      h = nullptr;
      --n_live_;
    }
}

void Arrangement::alle_noten_aus(int64_t s) {
  live_aus_bis(s);   // 1.8 T7b: transport stop and every other all-off close the held live keys first (their offs precede the all-off of the sinks)
  for (int i = 0; i < n_offen_; ++i) {
    const Offen& o = offen_[i];
    note_raus(o.spur, o.senke, std::max(o.an, std::min(o.aus, s)), o.ton, 0, false, 0);
  }
  n_offen_ = 0;
  for (int i = 0; i < ARR_SPUREN; ++i) stufen_->st[i].alle_aus(s);   // strand 7 task 1.3: every stage output off at s, inputs and pattern forgotten
  for (int i = 0; i < ARR_SPUREN; ++i)
    if (ArrSenke* se = snap_ && snap_->spur[i].maschine > 0 ? nullptr : senke_fuer(snap_, i)) se->alle_aus(i, s);   // groove machines K4: the launcher ends its own notes (a transport stop does not)
}

void Arrangement::noten_tauschen(const ArrSnapshot* neu, int64_t s) {
  int w = 0;
  for (int i = 0; i < n_offen_; ++i) {
    const Offen& o = offen_[i];
    const ArrNote* n2 = neu ? finde_note(neu->spur[o.spur], o.id) : nullptr;
    const bool bleibt = n2 && senke_fuer(neu, o.spur) == o.senke && n2->ton == o.ton &&
                        std::fabs(n2->beat + n2->laenge - o.ende_beat) < EPS;
    if (bleibt) {
      offen_[w++] = o;
      continue;
    }
    note_raus(o.spur, o.senke, std::max(o.an, s + o.senke->vorhalt()), o.ton, 0, false, 0);
  }
  n_offen_ = w;
}

}  // namespace cdj
