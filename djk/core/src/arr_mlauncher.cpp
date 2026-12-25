// Groove machines K2: the MIDI launcher of the machine tracks (plan lane K, task K2; contract C2, C3, C5).
// A machine track plays pass streams (ArrMzStrom, loaded by K1) into the sink of its track, on the core beat, whether the transport runs or not. The core holds no
// condition logic: it walks the event lists of the pass in force and decides one thing, the variant of each note-on (C5).
// Callback thread: no allocation, no lock, no system call. A launch is only recorded by the command; it takes effect in mlaunch_block(), where the tempo map is at hand
// (T = llround(sample_at(ab_beat))). Pass n starts at core beat basis_beat + (n - basis_n) * P: computed from the anchor, never accumulated.
//
// Order of the emissions at one sample (a pass seam; the ending pass is E, the new pass is N):
//   art 0 of E (an off at beat P sounds on the seam sample), the leftover offs of E (notes its owner list never ended), art 0 of N, art 1 of E, art 1 of N
//   (each with its note_regler calls first), art 2 of E, art 2 of N. A launch at a sample wins over everything the old pass has at that sample.
// Note-offs follow ownership: the pitch's off comes from the list that emitted the sounding note-on (`quelle`), so a variant change mid pass never leaves a note
// hanging and never cuts a note of the other variant early.
#include <atomic>
#include <cmath>
#include <cstring>

#include "cypherdj/arrangement.h"

namespace cdj {

namespace {

constexpr int PH_AUS0 = 0, PH_AN = 1, PH_AUS2 = 2;   // the event art of a phase: 0 off, 1 note on, 2 late off

void halt_nehmen(ArrMzStrom* s) {
  if (s) std::atomic_ref<int32_t>(s->halter).fetch_add(1, std::memory_order_seq_cst);
}
void halt_loesen(ArrMzStrom* s) {
  if (s) std::atomic_ref<int32_t>(s->halter).fetch_sub(1, std::memory_order_seq_cst);
}

bool beat_ok(double b) { return std::isfinite(b) && std::fabs(b) <= 1e9; }

inline bool bit(const uint64_t* m, int ton) { return (m[ton >> 6] >> (ton & 63)) & 1u; }
inline void bit_setzen(uint64_t* m, int ton) { m[ton >> 6] |= uint64_t{1} << (ton & 63); }
inline void bit_loeschen(uint64_t* m, int ton) { m[ton >> 6] &= ~(uint64_t{1} << (ton & 63)); }

inline int64_t sample_von(const Karte& k, double beat) { return static_cast<int64_t>(std::llround(k.sample_at(beat))); }

// The sample of an event of pass c: an event at beat P (an off) sits on the seam sample, the same value the seam uses.
inline int64_t ev_sample(const Karte& k, const ArrMPass& c, const ArrMzEreignis& e) {
  return sample_von(k, e.beat >= c.P ? c.ende_beat : c.start + e.beat);
}

// What the emitting side of one sample needs, bundled so the phases read like the order in the header comment.
struct Probe {
  ArrMSpur& t;
  ArrSenke* se;
  int spur;
  const Karte& k;
  int64_t s0;
  int64_t tn;     // the sample being processed (may lie before s0: a skipped event)
  float fill;     // maschine/<platz>/fill

  bool nur_stumm() const { return !se || tn < s0; }    // note-ons are not sent
  int64_t ziel() const { return tn < s0 ? s0 : tn; }   // an off that is due goes out no earlier than the block start

  // events of pass c with sample <= tn
  void ende_suchen(ArrMPass& c) const {
    for (int v = 0; v < 3; ++v) {
      c.ende[v] = c.idx[v];
      if (c.src[v] != v) continue;
      while (c.ende[v] < c.n[v] && ev_sample(k, c, c.ev[v][c.ende[v]]) <= tn) ++c.ende[v];
    }
  }
  // C5 per note-on: lst when a start or stop is pending that is due by the end of this pass, else fill, else normal
  int aktiv(const ArrMPass& c) const {
    const bool wart = t.wartend >= 0 && t.wartend_ab <= c.ende_beat + 1e-9;
    return c.src[wart ? ARR_MZ_LST : (fill >= 0.5f ? ARR_MZ_FILL : ARR_MZ_NORMAL)];
  }
  void aus_senden(int ton) const {
    if (se) se->note(spur, ziel(), static_cast<uint8_t>(ton), 0, false);
  }
  void phase(const ArrMPass& c, int art) const {
    const int av = art == PH_AN ? aktiv(c) : 0;
    for (int v = 0; v < 3; ++v) {
      if (c.src[v] != v) continue;
      for (int i = c.idx[v]; i < c.ende[v]; ++i) {
        const ArrMzEreignis& e = c.ev[v][i];
        if (e.art != art) continue;
        const int ton = e.ton & 127;
        if (art == PH_AN) {
          if (av != v || tn < s0) {   // another variant is active, or the event lies before the block (late launch): not sent, its off is dropped too
            bit_setzen(t.unterdr, ton);
            continue;
          }
          if (nur_stumm()) continue;
          const int64_t z = tn;
          for (int r = 0; r < e.n_regler; ++r) {
            const ArrMzRegler& g = c.s->regler[e.regler_von + r];
            se->note_regler(spur, z, g.k, g.w, g.rel == 1);
          }
          se->note(spur, z, static_cast<uint8_t>(ton), e.vel, true);
          if (t.klingt[ton] < 255) ++t.klingt[ton];
          t.quelle[ton] = static_cast<uint8_t>(v);
        } else {
          if (t.klingt[ton] > 0) {
            if (t.quelle[ton] != v) continue;   // not the owner of the sounding note
          } else {
            if (bit(t.unterdr, ton)) {          // nothing sounds and this list's on was not sent: the off goes with it
              bit_loeschen(t.unterdr, ton);
              continue;
            }
            if (aktiv(c) != v) continue;        // an off without an on: only the active list's is still sent (the count stays exact, no duplicate from the other lists)
          }
          aus_senden(ton);
          if (t.klingt[ton] > 0) --t.klingt[ton];
        }
      }
    }
  }
  void festschreiben(ArrMPass& c) const {
    for (int v = 0; v < 3; ++v) c.idx[v] = c.ende[v];
  }
  // The offs the ending pass c has not given: every sounding pitch whose owner list has no late off left for it. Called at the seam after the art 0 phase of c.
  void rest_aus(const ArrMPass& c) const {
    uint64_t hat2[3][2] = {};
    for (int v = 0; v < 3; ++v) {
      if (c.src[v] != v) continue;
      for (int i = c.idx[v]; i < c.n[v]; ++i)
        if (c.ev[v][i].art == PH_AUS2) bit_setzen(hat2[v], c.ev[v][i].ton & 127);
    }
    for (int ton = 0; ton < 128; ++ton) {
      if (t.klingt[ton] == 0) continue;
      if (bit(hat2[t.quelle[ton] > 2 ? 0 : t.quelle[ton]], ton)) continue;
      aus_senden(ton);
      t.klingt[ton] = 0;
    }
  }
};

}  // namespace

int Arrangement::mlaunch_spur_suchen(uint64_t kennung) const {
  if (!snap_ || kennung == 0) return -1;
  for (int i = 0; i < ARR_SPUREN; ++i)
    if (snap_->spur[i].kennung == kennung && snap_->spur[i].n_mzellen > 0) return i;
  return -1;
}

LaunchGrund Arrangement::mlaunch_start(int idx, uint64_t kennung, int zelle, double ab_beat, double versatz_beats, int64_t id, bool von_cypher) {
  if (zelle < 1 || zelle > ARR_MZELLEN || !beat_ok(ab_beat) || !(versatz_beats == 0.0)) return LaunchGrund::ausserhalb_bereich;
  const ArrSpur& sp = snap_->spur[idx];
  if (zelle > sp.n_mzellen) return LaunchGrund::ausserhalb_bereich;
  ArrMzStrom* z = sp.mzellen[zelle - 1];
  if (!z) return LaunchGrund::zelle_leer;
  MSpur* t = nullptr;
  for (MSpur& x : ms_)
    if (x.belegt && x.kennung == kennung) t = &x;
  if (!t)
    for (MSpur& x : ms_)
      if (!x.belegt) { t = &x; break; }
  if (!t) return LaunchGrund::spur_bereich;   // no room for another machine track
  if (!t->belegt) {
    t->belegt = true;
    t->kennung = kennung;
    std::memcpy(t->text, sp.kennung_text, sizeof t->text);
    t->zelle = 0;
    t->live_da = 0;   // K4: a free slot starts without live values
    t->neu_senden = false;
  }
  t->spur = idx;
  t->maschine = sp.maschine;
  halt_nehmen(z);   // from the acceptance on: the swap may come long before ab_beat; the replaced start's hold goes after
  if (t->wartend >= 0) launch_melden(t->wartend_id, 7, -1, t->wartend_ab);
  if (t->wartend >= 1) halt_loesen(t->wartend_strom);
  t->wartend = zelle;
  t->vorab_da = 0;
  t->wartend_ab = ab_beat;
  t->wartend_id = id;
  t->wartend_cypher = von_cypher;
  t->wartend_strom = z;
  ++launch_aend_;
  return LaunchGrund::ok;
}

LaunchGrund Arrangement::mlaunch_stopp(int idx, uint64_t kennung, double ab_beat, int64_t id, bool von_cypher) {
  if (!beat_ok(ab_beat)) return LaunchGrund::ausserhalb_bereich;
  MSpur* t = nullptr;
  for (MSpur& x : ms_)
    if (x.belegt && x.kennung == kennung) t = &x;
  if (!t) {
    for (MSpur& x : ms_)
      if (!x.belegt) { t = &x; break; }
    if (!t) return LaunchGrund::spur_bereich;
    t->belegt = true;
    t->kennung = kennung;
    t->zelle = 0;
    t->live_da = 0;
    t->neu_senden = false;
    if (idx >= 0) {
      std::memcpy(t->text, snap_->spur[idx].kennung_text, sizeof t->text);
      t->spur = idx;
      t->maschine = snap_->spur[idx].maschine;
    }
  }
  if (t->wartend >= 0) launch_melden(t->wartend_id, 7, -1, t->wartend_ab);
  if (t->wartend >= 1) halt_loesen(t->wartend_strom);   // the replaced start lets go
  t->wartend_strom = nullptr;
  t->wartend = 0;
  t->wartend_ab = ab_beat;
  t->wartend_id = id;
  t->wartend_cypher = von_cypher;
  ++launch_aend_;
  return LaunchGrund::ok;
}

LaunchGrund Arrangement::launch_verwerfen(uint64_t kennung, double ab_beat, double beat_jetzt) {
  if (!beat_ok(ab_beat)) return LaunchGrund::ausserhalb_bereich;
  bool da = mlaunch_spur_suchen(kennung) >= 0;
  for (MSpur& t : ms_) {
    if (!t.belegt || t.kennung != kennung || kennung == 0) continue;
    da = true;
    if (t.wartend < 0 || std::fabs(t.wartend_ab - ab_beat) >= 1e-6) continue;
    launch_melden(t.wartend_id, 7, -1, t.wartend_ab);
    if (t.wartend >= 1) halt_loesen(t.wartend_strom);
    t.wartend_strom = nullptr;
    t.wartend = -1;
    ++launch_aend_;
    return LaunchGrund::ok;
  }
  if (!da) return LaunchGrund::spur_bereich;
  return ab_beat > beat_jetzt ? LaunchGrund::ok : LaunchGrund::zu_spaet;
}

void Arrangement::mlaunch_alle_aus(MSpur& t, int64_t s) {
  ArrSenke* se = snap_ && t.spur >= 0 && t.spur < ARR_SPUREN ? senke_fuer(snap_, t.spur) : nullptr;
  for (int ton = 0; ton < 128; ++ton) {
    if (t.klingt[ton] == 0) continue;
    if (se) se->note(t.spur, s, static_cast<uint8_t>(ton), 0, false);   // one off per pitch, however many ons it counted
    t.klingt[ton] = 0;
  }
  t.unterdr[0] = t.unterdr[1] = 0;
}

void Arrangement::mlaunch_ende(MSpur& t) {
  halt_loesen(t.strom);
  t.strom = nullptr;
  t.zelle = 0;
  t.verwaist = false;
  t.cur = MPass{};
  ++launch_aend_;
}

// The kit of the held stream goes to the sink as base values (the sink keeps them; nothing is allocated). With live_auch the live values of the track follow (they win over the kit, plan open question 8).
void Arrangement::mlaunch_kit_senden(MSpur& t, int64_t s, bool live_auch) {
  if (!snap_ || !t.strom || t.spur < 0 || t.spur >= ARR_SPUREN) return;
  ArrSenke* se = senke_fuer(snap_, t.spur);
  if (!se) return;
  const ArrMzStrom& z = *t.strom;
  if (!t.geraet_neu)   // the kit numbers of the old device mean nothing to the new one (live values written after the swap do)
    for (int i = 0; i < z.n_kit; ++i) se->geraet_wert(t.spur, z.kit[i].p, z.kit[i].w, s);
  if (live_auch)
    for (int p = 0; p < 64; ++p)
      if ((t.live_da >> p) & 1u) se->geraet_wert(t.spur, p, t.live_w[p], s);
}

// K4: at the launch sample the kit of the stream sets the base values of the parameters it carries; a live value of such a parameter is void (the kit sets the base again, addendum L).
// A parameter the kit does not carry keeps its live value (an empty kit, and the kit of a `perform` machine which the server omits, change nothing): the sinks keep it, so the track state
// keeps it too, and the re-send after a swap that changes a device value brings it back.
void Arrangement::mlaunch_kit(MSpur& t, int64_t s) {
  t.geraet_neu = false;   // the new stream was built for the device that is there now
  if (t.strom)
    for (int i = 0; i < t.strom->n_kit; ++i) {
      t.live_da &= ~(uint64_t{1} << (t.strom->kit[i].p & 63));
      bk_ueber_frei(t.spur, t.strom->kit[i].p);   // the hand (a controller row) holds until the next cell start: the kit sets the base again
    }
  mlaunch_kit_senden(t, s, false);
  ArrSenke* se = snap_ && t.spur >= 0 && t.spur < ARR_SPUREN ? senke_fuer(snap_, t.spur) : nullptr;
  for (int p = 0; se && p < 64; ++p)   // the values sent for this very start: over the kit, and the live values of the track from here on
    if ((t.vorab_da >> p) & 1u) {
      t.live_w[p] = t.vorab_w[p];
      t.live_da |= uint64_t{1} << p;
      se->geraet_wert(t.spur, p, t.vorab_w[p], s);
    }
  t.vorab_da = 0;
}

// K4: the recorded live values reach the sinks at the start of the block, in the order they came. A value for a track that is gone is dropped. The track state keeps them for the re-send after a swap.
void Arrangement::mlaunch_live_anwenden(int64_t s0) {
  const int n = mlive_n_;
  mlive_n_ = 0;
  for (int i = 0; i < n; ++i) {
    const MLive& v = mlive_[i];
    const int idx = mlaunch_spur_suchen(v.kennung);
    if (idx < 0) continue;
    if (ArrSenke* se = senke_fuer(snap_, idx)) se->geraet_wert(idx, v.param, v.wert, s0);
    bk_ueber_frei(idx, v.param);   // a live value is the newer hand than a written row: as the housing knob, the row no longer covers it
    for (MSpur& t : ms_)
      if (t.belegt && t.kennung == v.kennung) {
        t.live_w[v.param & 63] = v.wert;
        t.live_da |= uint64_t{1} << (v.param & 63);
      }
  }
}

LaunchGrund Arrangement::geraet_wert_live(uint64_t kennung, int param, float wert) {
  if (!snap_) return LaunchGrund::nicht_geladen;
  const int idx = mlaunch_spur_suchen(kennung);
  if (idx < 0 || snap_->spur[idx].maschine <= 0) return LaunchGrund::spur_bereich;
  const ArrSpur& sp = snap_->spur[idx];
  const int grenze = sp.art == ArrArt::intern && std::strcmp(sp.geraet, "bk") == 0 ? 64 : 8;   // bk: knobs 0..63, rb338: the RB_PARAMETER order
  if (param < 0 || param >= grenze || !std::isfinite(wert) || wert < 0.0f || wert > 1.0f) return LaunchGrund::ausserhalb_bereich;
  for (int i = 0; i < mlive_n_; ++i)
    if (mlive_[i].kennung == kennung && mlive_[i].param == param) {   // the last value of a knob wins, in the place of the older one
      mlive_[i].wert = wert;
      return LaunchGrund::ok;
    }
  if (mlive_n_ >= MLIVE_MAX) return LaunchGrund::spur_bereich;   // no room: more distinct knobs in one block than the table holds
  mlive_[mlive_n_++] = MLive{kennung, param, wert};
  return LaunchGrund::ok;
}

LaunchGrund Arrangement::geraet_wert_start(uint64_t kennung, int param, float wert, double ab_beat) {
  if (!snap_) return LaunchGrund::nicht_geladen;
  const int idx = mlaunch_spur_suchen(kennung);
  if (idx < 0 || snap_->spur[idx].maschine <= 0) return LaunchGrund::spur_bereich;
  const ArrSpur& sp = snap_->spur[idx];
  const int grenze = sp.art == ArrArt::intern && std::strcmp(sp.geraet, "bk") == 0 ? 64 : 8;
  if (param < 0 || param >= grenze || !std::isfinite(wert) || wert < 0.0f || wert > 1.0f) return LaunchGrund::ausserhalb_bereich;
  for (MSpur& t : ms_)
    if (t.belegt && t.kennung == kennung && t.wartend >= 1 && std::fabs(t.wartend_ab - ab_beat) < 1e-6) {
      t.vorab_w[param] = wert;
      t.vorab_da |= uint64_t{1} << param;
      if (t.zelle == 0) return geraet_wert_live(kennung, param, wert);   // a silent track takes it at once too: the sink's smoothers have arrived by the first note
      return LaunchGrund::ok;
    }
  return LaunchGrund::zu_spaet;
}

void Arrangement::mlaunch_pass_laden(MSpur& t, MPass& p, int64_t n) {
  const ArrMzStrom* s = t.strom;
  p = MPass{};
  p.s = s;
  p.P = s->pass_beats;
  p.start = t.basis_beat + static_cast<double>(n - t.basis_n) * p.P;
  p.ende_beat = t.basis_beat + static_cast<double>(n + 1 - t.basis_n) * p.P;
  // a `by_beat` stream counts its passes by the song position (LIFE): a chain or a relaunch goes on instead of starting over
  int64_t j = (n - 1) % std::max(s->n_schleife, 1);
  if (s->by_beat && s->n_schleife > 0)
    j = ((static_cast<int64_t>(std::floor(p.start / p.P + 1e-9)) % s->n_schleife) + s->n_schleife) % s->n_schleife;
  const ArrMzPass& ps = (s->n_schleife <= 0 || (n == 0 && !s->by_beat)) ? s->einlauf : s->schleife[j];
  for (int v = 0; v < 3; ++v) {
    p.src[v] = static_cast<int8_t>(v == 0 || ps.liste[v].n >= 0 ? v : 0);   // an absent f or l is the n list
    p.ev[v] = s->hole(ps, v, &p.n[v]);
  }
}

// The pending launch of t takes effect in the block starting at s0 (its sample T lies before the end of the block).
void Arrangement::mlaunch_anwenden(MSpur& t, const Karte& k, int64_t s0) {
  if (!snap_ && t.wartend >= 1) {   // unloaded since the acceptance: dropped
    halt_loesen(t.wartend_strom);
    t.wartend_strom = nullptr;
    launch_melden(t.wartend_id, 7, -1, t.wartend_ab);
    t.wartend = -1;
    ++launch_aend_;
    return;
  }
  const int64_t T = sample_von(k, t.wartend_ab);
  const bool spaet = T < s0;
  const int64_t teff = spaet ? s0 : T;
  mlaunch_alle_aus(t, teff);   // first an off for every note the track still sounds, before any new note-on
  if (t.wartend >= 1) {
    ArrMzStrom* alt = t.strom;
    t.strom = t.wartend_strom;   // the hold taken at the acceptance becomes the playing hold; the old one is let go after
    t.wartend_strom = nullptr;
    halt_loesen(alt);
    mlaunch_kit(t, teff);
    t.zelle = t.wartend;
    t.anker = t.wartend_ab;
    t.basis_beat = t.wartend_ab;
    t.basis_n = 0;
    t.n = 0;
    if (spaet) {   // late: no catch-up; the pass that sounds at s0 runs from there (whole passes before it are not walked one by one)
      const double P = t.strom->pass_beats;
      int64_t n0 = static_cast<int64_t>(std::floor((k.beat_at(static_cast<double>(s0)) - t.anker) / P));
      if (n0 < 0) n0 = 0;
      for (int g = 0; g < 4 && sample_von(k, t.basis_beat + static_cast<double>(n0 + 1) * P) <= s0; ++g) ++n0;
      for (int g = 0; g < 4 && n0 > 0 && sample_von(k, t.basis_beat + static_cast<double>(n0) * P) > s0; ++g) --n0;
      t.n = n0;
    }
    const ArrSpur& sp = snap_->spur[t.spur];
    t.verwaist = t.zelle > sp.n_mzellen || sp.mzellen[t.zelle - 1] != t.strom;
    mlaunch_pass_laden(t, t.cur, t.n);
  } else {
    mlaunch_ende(t);
  }
  launch_melden(t.wartend_id, spaet ? 5 : 3, teff, spaet ? k.beat_at(static_cast<double>(s0)) : t.wartend_ab);
  t.wartend = -1;
  ++launch_aend_;
}

void Arrangement::mlaunch_spur_block(MSpur& t, const Karte& k, int64_t s0, int m) {
  const int64_t s1 = s0 + m;
  ArrSenke* se = snap_ && t.spur >= 0 && t.spur < ARR_SPUREN ? senke_fuer(snap_, t.spur) : nullptr;
  for (int guard = 0; guard < (1 << 16); ++guard) {
    const int64_t tw = t.wartend >= 0 ? std::max(sample_von(k, t.wartend_ab), s0) : INT64_MAX;
    int64_t tn = INT64_MAX, naht = INT64_MAX;
    if (t.zelle > 0) {
      naht = sample_von(k, t.cur.ende_beat);
      tn = naht;
      for (int v = 0; v < 3; ++v)
        if (t.cur.src[v] == v && t.cur.idx[v] < t.cur.n[v]) tn = std::min(tn, ev_sample(k, t.cur, t.cur.ev[v][t.cur.idx[v]]));
    }
    if (tw < s1 && tw <= tn) {   // a launch at a sample wins over what the old pass has there
      mlaunch_anwenden(t, k, s0);
      continue;
    }
    if (tn >= s1) break;
    Probe pr{t, se, t.spur, k, s0, tn, mfill(t.maschine)};
    if (tn < naht) {   // events inside the pass
      pr.ende_suchen(t.cur);
      pr.phase(t.cur, PH_AUS0);
      pr.phase(t.cur, PH_AN);
      pr.phase(t.cur, PH_AUS2);
      pr.festschreiben(t.cur);
      continue;
    }
    // the pass seam: E = the ending pass (a copy), N = t.cur after the switch
    MPass e = t.cur;
    pr.ende_suchen(e);
    pr.phase(e, PH_AUS0);
    pr.rest_aus(e);
    const int64_t n1 = t.n + 1;
    ArrMzStrom* alt = nullptr;
    bool stopp = false;
    {
      const ArrSpur* sp = snap_ ? &snap_->spur[t.spur] : nullptr;
      ArrMzStrom* ns = sp && t.zelle <= sp->n_mzellen ? sp->mzellen[t.zelle - 1] : nullptr;
      if (ns != t.strom) {
        if (!ns) {
          stopp = true;   // the cell became empty while it played: the track stops at this pass start
        } else {
          halt_nehmen(ns);   // new hold first, then the old one goes
          alt = t.strom;
          t.strom = ns;
          if (ns->pass_beats != e.P) {   // another pass length: pass n1 starts where the ending pass ends
            t.basis_beat = e.ende_beat;
            t.basis_n = n1;
          }
          t.verwaist = false;
          ++launch_aend_;
        }
      }
    }
    if (stopp) {
      pr.phase(e, PH_AN);
      pr.phase(e, PH_AUS2);
      mlaunch_alle_aus(t, pr.ziel());
      mlaunch_ende(t);
      continue;
    }
    t.n = n1;
    mlaunch_pass_laden(t, t.cur, n1);
    pr.ende_suchen(t.cur);
    pr.phase(t.cur, PH_AUS0);
    pr.phase(e, PH_AN);
    pr.phase(t.cur, PH_AN);
    pr.phase(e, PH_AUS2);
    pr.phase(t.cur, PH_AUS2);
    pr.festschreiben(t.cur);
    halt_loesen(alt);
  }
}

void Arrangement::mlaunch_block(const Karte& k, int64_t s0, int m) {
  for (int p = 1; p <= PULT_MACHINE_PLACES; ++p)   // the fill switch is read once per block: the last sample of the course the row handed in (a value set at once stays as it is)
    if (mfill_vl_[p]) {
      if (m > 0) mfill_w_[p] = mfill_vl_[p][m - 1];
      mfill_vl_[p] = nullptr;
    }
  if (snap_) {
    for (MSpur& t : ms_)   // after a swap the sinks lost what the old snapshot's device values stood for: kit and live values again, before anything of this block
      if (t.belegt && t.neu_senden) {
        t.neu_senden = false;
        if (t.zelle > 0) mlaunch_kit_senden(t, s0, true);
      }
    mlaunch_live_anwenden(s0);
  } else {
    mlive_n_ = 0;
  }
  for (MSpur& t : ms_) {
    if (!t.belegt) continue;
    // a sink with a head start (an external instrument) gets the pattern that much ahead; every other sink has none (machine tracks are refused for plugin hosts)
    const ArrSenke* se = snap_ && t.spur >= 0 && t.spur < ARR_SPUREN ? senke_fuer(snap_, t.spur) : nullptr;
    mlaunch_spur_block(t, k, s0 + (se ? se->vorhalt() : 0), m);
    if (t.zelle == 0 && t.wartend < 0) {   // nothing left of it: the slot is free again
      t.belegt = false;
      t.kennung = 0;
    }
  }
}

// ---- swap, unload, KI stop

void Arrangement::mlaunch_alles_aus(int64_t s) {
  for (MSpur& t : ms_) {
    if (!t.belegt) continue;
    if (t.wartend >= 0) {
      launch_melden(t.wartend_id, 7, -1, t.wartend_ab);
      if (t.wartend >= 1) halt_loesen(t.wartend_strom);
      t.wartend_strom = nullptr;
      t.wartend = -1;
    }
    mlaunch_alle_aus(t, s);
    if (t.zelle > 0 || t.strom) mlaunch_ende(t);
    t.belegt = false;
    t.kennung = 0;
    ++launch_aend_;
  }
}

void Arrangement::mlaunch_ki_stopp() {
  for (MSpur& t : ms_) {
    if (!t.belegt || t.wartend < 0 || !t.wartend_cypher) continue;
    launch_melden(t.wartend_id, 7, -1, t.wartend_ab);
    if (t.wartend >= 1) halt_loesen(t.wartend_strom);
    t.wartend_strom = nullptr;
    t.wartend = -1;
    ++launch_aend_;
  }
}

// Called by launch_tauschen before snap_ is replaced (snap_ is still the old snapshot: the offs of a track that goes away reach its old sink).
void Arrangement::mlaunch_tauschen(const ArrSnapshot* neu, int64_t s) {
  if (!neu) {
    mlive_n_ = 0;   // a value recorded for the project that goes must not reach a track of the next one
    mlaunch_alles_aus(s);
    return;
  }
  for (MSpur& t : ms_) {
    if (!t.belegt) continue;
    int idx = -1;
    for (int i = 0; i < ARR_SPUREN && t.kennung != 0; ++i)
      if (neu->spur[i].kennung == t.kennung && neu->spur[i].n_mzellen > 0) idx = i;
    if (idx < 0) {   // the track is gone: its notes end at s, a pending launch is dropped
      if (t.wartend >= 0) {
        launch_melden(t.wartend_id, 7, -1, t.wartend_ab);
        if (t.wartend >= 1) halt_loesen(t.wartend_strom);
        t.wartend_strom = nullptr;
        t.wartend = -1;
      }
      mlaunch_alle_aus(t, s);
      if (t.zelle > 0 || t.strom) mlaunch_ende(t);
      t.belegt = false;
      t.kennung = 0;
      continue;
    }
    // the track keeps its index for the old sink until snap_ is replaced; the new index is taken by the next block
    const ArrSpur& sp = neu->spur[idx];
    if (t.wartend >= 1 && (t.wartend > sp.n_mzellen || !sp.mzellen[t.wartend - 1])) {   // an empty cell stops its track: the pending start becomes a pending stop
      halt_loesen(t.wartend_strom);
      t.wartend_strom = nullptr;
      t.wartend = 0;
    }
    if (t.zelle > 0) t.verwaist = t.zelle > sp.n_mzellen || sp.mzellen[t.zelle - 1] != t.strom;
    if (t.spur >= 0 && t.spur < ARR_SPUREN && (idx != t.spur || senke_fuer(snap_, t.spur) != senke_fuer(neu, idx)))
      mlaunch_alle_aus(t, s);   // the track moves to another index or sink: its held notes end on the old one (snap_ is still the old snapshot), the state goes on from there
    if (t.spur >= 0 && t.spur < ARR_SPUREN && snap_ && std::strncmp(snap_->spur[t.spur].geraet, sp.geraet, sizeof sp.geraet) != 0) {   // another device: kit and live values are void
      t.geraet_neu = true;
      t.live_da = 0;
      t.vorab_da = 0;
    }
    t.spur_neu = idx;
    t.maschine = sp.maschine;
    ++launch_aend_;
  }
}

void Arrangement::mlaunch_nach_tausch() {
  for (MSpur& t : ms_)
    if (t.belegt) {
      if (t.spur_neu >= 0) {
        t.spur = t.spur_neu;
        t.spur_neu = -1;
      }
      if (t.zelle > 0) t.neu_senden = true;
    }
}

int Arrangement::mlaunch_stand(LaunchStand* aus, int n, int max) const {
  auto fuellen = [&](const MSpur* t, uint64_t kennung, const char* text) {
    if (n >= max) return;
    LaunchStand& s = aus[n++];
    std::memset(&s, 0, sizeof s);
    s.kennung = kennung;
    std::memcpy(s.text, text, sizeof s.text);
    s.wartend = -1;
    if (t) {
      s.zelle = t->zelle;
      s.verwaist = t->verwaist;
      // the anchor of the pass grid, not the launch beat: after a change of the pass length (beat - ab_beat) / P still gives the pass the core is on (may be negative)
      s.ab_beat = t->zelle > 0 ? t->basis_beat - static_cast<double>(t->basis_n) * t->strom->pass_beats : 0.0;
      s.versatz_beats = 0.0;
      s.wartend = t->wartend;
      s.wartend_ab = t->wartend >= 0 ? t->wartend_ab : 0.0;
    }
    s.meldungen_verloren = lm_verloren_;
  };
  auto slot = [&](uint64_t kennung) -> const MSpur* {
    for (const MSpur& t : ms_)
      if (t.belegt && t.kennung == kennung) return &t;
    return nullptr;
  };
  if (snap_)
    for (int i = 0; i < ARR_SPUREN; ++i) {
      const ArrSpur& sp = snap_->spur[i];
      if (sp.kennung == 0 || sp.n_mzellen == 0) continue;
      fuellen(slot(sp.kennung), sp.kennung, sp.kennung_text);
    }
  for (const MSpur& t : ms_) {   // tracks that are no longer in the snapshot but still sound or wait
    if (!t.belegt) continue;
    bool da = false;
    if (snap_)
      for (int i = 0; i < ARR_SPUREN; ++i) da = da || (snap_->spur[i].kennung == t.kennung && snap_->spur[i].n_mzellen > 0);
    if (!da) fuellen(&t, t.kennung, t.text);
  }
  return n;
}

}  // namespace cdj
