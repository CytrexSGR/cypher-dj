// Rack plan W1-A (soft kit swap): the kit side of the Erzeuger, moved out of generator.cpp (size ceiling). Real-time (callback): fixed sizes, no allocation.
//   kit_start   the onset of one kit voice (note -> KitEinsatz -> voice), moved here unchanged from Erzeuger::block
//   setze_strom the kit swap. Rule F11 ("the old kit is not read after setze_strom") is gone: a voice whose sound buffer is also in the new kit moves to
//               the new KitKlang and keeps sounding; a voice of a sound that left the kit plays on from the old kit, which is parked in a retire slot
//               (ERZ_RETIRE per stream) and handed back (alt_frei -> ERZ_ALT) only when no voice reads it any more, after at most ERZ_RETIRE_MAX samples
//               (then the 5 ms fade copy of ausklingen). With no free slot the old kit goes back at once and its voices fade out as before.
//   The reference counts of the shared data are never touched here: the callback holds raw pointers, the net thread holds the owning references.
// Rack plan W3-A (groups): kit_start lets a note that heads a group (Kit::gruppen, Kit::implizit, kit_group.h) play the member the group rule picks; the
//   pattern's own variant (tail flag 107) and every other note play as before. The pad hit goes through kit_start, so it picks the same way.
// Rack plan W2-C (drum rack): kit_start merges the pad defaults of the sound (KitKlang::param) with the values one hit carried (ErzEv::kp, tail codes 80..106) by
//   kit_param_mische and starts the sound path of the voice (KitKlangweg, kit_klangweg.h) and the reader extensions (decay, sustain, accelerate, loop). A hit without
//   any parameter (gesetzt 0) takes the code of before bit for bit. pad(), pad_einreihen and pad_spielen are the pad hit (/erz/pad, keys on a kit stream).
#include <algorithm>
#include <cmath>

#include "cypherdj/generator.h"

namespace cdj {

namespace {

// true when voice klang points into kit (a voice of a key-follow alias reads its source sound, which is in the same kit)
inline bool in_kit(const KitKlang* kl, const Kit* kit) noexcept { return kl && kit && kl >= &kit->klang[0] && kl < &kit->klang[0] + KIT_KLAENGE; }

}  // namespace

bool Erzeuger::kit_start(Strom& s, int si, const ErzEv& e, const Karte& k, int64_t smp, int64_t n0, int n, float* const* ein_l, float* const* ein_r,
                         ErzAusloeser* ausl) {
  // 8E-4d: the note resolves through kit_einsatz (key-follow alias, static window and parameters, the tail of this event)
  KitEvParam ep;
  ep.begin = e.begin;
  ep.end = e.end;
  ep.speed = e.speed;
  ep.halbton = e.halbton;
  ep.cut = e.cut;
  ep.halten = e.halten;
  ep.attack_ms = e.attack >= 0.0f ? e.attack * 1000.0f : -1.0f;
  ep.release_ms = e.release >= 0.0f ? e.release * 1000.0f : -1.0f;
  // W3-A: a note that heads a group plays the member the group rule picks (round robin, random, velocity layer) unless the pattern named the variant
  // itself (tail flag 107). The round advances only when the hit sounds (below), so a window that is replaced before its onset never moves it.
  int ton = e.note & (KIT_KLAENGE - 1);
  KitWahl wahl;
  if (!e.variante) {
    wahl = kit_gruppe_waehle(*s.kit, ton, e.velocity, s.gz, si, smp);
    ton = wahl.note;
  }
  KitEinsatz ez;
  if (!kit_einsatz(*s.kit, ton, ep, &ez)) return false;   // Note ohne Klang, leerer Ausschnitt oder speed 0
  if (wahl.id >= 0) s.gz.naechst[wahl.id][wahl.schicht] = wahl.naechst;
  if (e.laenge_beats > 0.0f) {   // D5/D9: the window plays in laenge_beats beats of the tempo map at the onset (sign and semitones stay)
    const double dauer_s = k.sample_at(e.beat + (double)e.laenge_beats) - k.sample_at(e.beat);
    if (dauer_s > 0.0) {
      const double r = ez.rate * (double)(ez.b - ez.a) / dauer_s;
      const double m = std::clamp(std::fabs(r), KIT_RATE_MIN, KIT_RATE_MAX);
      ez.rate = r < 0.0 ? -m : m;
    }
  }
  const KitKlang& kl = *ez.klang;
  // W2-C: the pad defaults of the note (its own entry: an alias has its own) and the values of this hit as one set; a pad hit has no tail and never loops
  KitKlangParam mp = e.pad ? s.kit->klang[ton].param : kit_param_mische(s.kit->klang[ton].param, e.kp);
  if (e.pad) mp.gesetzt &= ~(1u << KP_LOOP);
  // the onset: the nominal sample plus the nudge (seconds, merged: pad + hit); before the block it plays at the block start, past its end the voice waits
  const int64_t nudge = ((mp.gesetzt >> KP_NUDGE) & 1u) ? std::llround(static_cast<double>(mp.nudge) * 48000.0) : 0;
  const int64_t onset = std::max(smp + nudge, n0);   // absolute output sample
  const int64_t ab = onset - n0;                     // offset in the block, >= n: the voice starts in a later block
  const bool wartet = ab >= n;
  const int von = wartet ? n : static_cast<int>(ab);
  // Scheibe 3 (§4.8 begin/end): Ausschnitt [floor(begin · frames), floor(end · frames)) (kit_einsatz: of the static window)
  const int64_t start = ez.a, ende = ez.b;
  KitLeser les;
  if (!les.starte(ez)) return false;
  if (mp.gesetzt != 0) {   // W2-C: decay and sustain (the amplitude envelope of superdough, only when one of them is set), accelerate, loop
    const bool huellt = (mp.gesetzt & ((1u << KP_DECAY) | (1u << KP_SUSTAIN))) != 0;
    kit_leser_erweitern(les, mp, huellt && ez.att > 0, static_cast<double>(ez.att) / 48000.0, huellt && ez.rel > 0, static_cast<double>(ez.rel) / 48000.0);
  }
  // the end of the hold in output samples since the onset: a held sound releases there (the filter envelope too). Needed only by a held sound or by the
  // sound path, so the fast path pays no tempo map search. A late event (the release before the block start, a negative nudge longer than the hold)
  // gives a negative value: it clamps to 0 (release at once) and stays "known", -1 is only the marker "not known".
  const bool kw_an = mp.gesetzt != 0;
  int64_t los = -1;
  bool los_bekannt = false;
  if (e.pad) { los = les.laenge; los_bekannt = true; }   // a hit is a one-shot: the whole window, then released
  else if (les.halten || (kw_an && e.dauer > 0.0)) {
    los = std::max<int64_t>(0, std::llround(k.sample_at(e.beat + (e.dauer > 0.0 ? e.dauer : 0.25))) + nudge - onset);
    los_bekannt = true;
  }
  KitKlangweg kw;
  if (kw_an) {
    kw.starte(mp, 48000.0, los, e.velocity);
    if (!kw.neutral()) les.schnell = false;   // the sound path runs on the general reader
  }
  if (ausl && kl.duck && !wartet && ausl->n < ErzAusloeser::MAX) {  // K2 Task 1.2: der Klang steht fest und wird gespielt
    ausl->sample[ausl->n++] = onset;
  }
  if (ez.gruppe > 0)   // D7 choke (Strudel cut): every voice of THIS stream in the same group fades out (5 ms, ausklingen)
    for (Stimme& x : sti_)
      if (x.klang && x.strom == si && x.gruppe == ez.gruppe) ausklingen(x);
  Stimme* vp = nullptr;
  for (Stimme& x : sti_)  // F16 (Glanz 2.5.2): zuerst eine freie Stimme
    if (!x.klang) { vp = &x; break; }
  if (!vp) {  // alle belegt: die älteste klingt aus, statt hart zu enden
    vp = &sti_[0];
    for (Stimme& x : sti_)
      if (x.nr < vp->nr) vp = &x;
    ausklingen(*vp);
    ++gestohlen_;
  }
  Stimme& v = *vp;
  const float* kd = kl.ptr();
  const auto laut = [kd](int64_t f) { return std::max(std::fabs(kd[2 * f]), std::fabs(kd[2 * f + 1])) > ERZ_KANTE; };
  const int64_t len = ende - start;
  v = Stimme{};
  // with a parameter set the velocity is part of the sound path (it multiplies at the input of the chain, like the gain): the reader's own gain is 1
  v.klang = &kl; v.strom = si; v.pos = start; v.start = start; v.ende = ende; v.g = kw_an ? 1.0f : e.velocity; v.nr = ++gezaehlt_;
  v.les = les;
  v.gruppe = ez.gruppe;
  if (kw_an) v.kw = kw;
  if (v.les.schnell) {
    // F46: Einblende nur bei begin > 0 und lauter Kante (Anschläge am Klanganfang bleiben hart)
    v.ein = (start > 0 && laut(start)) ? (int)std::min<int64_t>(ERZ_EIN, len / 4) : 0;
    // F46 + F50 Kernseite: Ende des gespielten Bereichs, auch das Dateiende eines Mitschnitts
    v.aus = laut(ende - 1) ? (int)std::min<int64_t>(ERZ_AUS, len / 4) : 0;
  } else {   // 8E-4d: the same rule by output sample: the first and the last frame the voice plays
    const int64_t erst = les.rate > 0.0 ? start : ende - 1, letzt = les.rate > 0.0 ? ende - 1 : start;
    v.ein = ((les.rate < 0.0 || start > 0) && laut(erst)) ? (int)std::min<int64_t>(ERZ_EIN, les.laenge / 4) : 0;
    v.aus = laut(letzt) ? (int)std::min<int64_t>(ERZ_AUS, les.laenge / 4) : 0;
    if (les.halten && los_bekannt) v.les.loslassen_bei(los);   // the hold ends at dauer (D6): release from that output sample on
  }
  if (wartet) {
    v.wart = ab - n;
    v.duck_aus = ausl && kl.duck;
    return true;
  }
  spiele(v, von, n, ein_l, ein_r);
  return true;
}

// Rack W2-C. A pad hit waits in the queue until the block that holds its stamp; PAD_SOFORT (what /erz/pad leaves) is the start of the next block.
void Erzeuger::pad_einreihen(int si, int note, float vel, int64_t smp) {
  if (n_pad_ >= ERZ_PAD_EV) { ++pad_verloren_; return; }
  pad_ev_[n_pad_++] = PadEv{smp, static_cast<int16_t>(note), static_cast<uint8_t>(si), vel};
}

void Erzeuger::pad(int strom, int note, float velocity) { pad(strom, note, velocity, PAD_SOFORT); }

void Erzeuger::pad(int strom, int note, float velocity, int64_t sample) {
  if (strom < 1 || strom > ERZ_STROEME || note < 0 || note >= KIT_KLAENGE) return;
  const Strom& s = st_[strom - 1];
  if (!s.kit || !s.gesetzt || s.bk || s.midi_port > 0) return;   // a kit stream only: the others take the hit without effect
  pad_einreihen(strom - 1, note, std::isnan(velocity) ? 0.0f : std::clamp(velocity, 0.0f, 1.0f), sample);
}

void Erzeuger::pad_spielen(Strom& s, int si, const Karte& k, int64_t n0, int n, float* const* ein_l, float* const* ein_r, ErzAusloeser* ausl) {
  int w = 0;
  for (int i = 0; i < n_pad_; ++i) {
    const PadEv p = pad_ev_[i];
    if (p.strom != si || p.smp >= n0 + n) { pad_ev_[w++] = p; continue; }   // another stream, or a stamp in a later block: stays
    ErzEv e{};
    e.beat = 0.0;
    e.note = p.note;
    e.velocity = p.vel;
    e.pad = true;
    kit_start(s, si, e, k, std::max(p.smp, n0), n0, n, ein_l, ein_r, ausl);   // (the entries behind it are read from a copy: kit_start does not touch the queue)
  }
  n_pad_ = w;
}

const Kit* Erzeuger::setze_strom(int strom, const Kit* kit) {
  if (strom < 1 || strom > ERZ_STROEME) return kit;
  Strom& s = st_[strom - 1];
  const Kit* alt = s.kit;
  s.gesetzt = true;
  if (alt == kit) return nullptr;
  s.gz = KitGruppenZaehler{};   // W3-A: the round robin starts again on a new kit (a reload makes a new Kit object, so it restarts too)
  Retire* ret = ret_[strom - 1];
  if (kit)
    for (int i = 0; i < ERZ_RETIRE; ++i)
      if (ret[i].kit == kit) ret[i] = Retire{};   // the kit comes back (the same object): it is current again, no longer retired
  if (kit)   // a sounding voice of this stream whose buffer is in the new kit moves to it (same floats: the sound goes on unchanged)
    for (Stimme& v : sti_) {
      if (!v.klang || v.strom != strom - 1 || in_kit(v.klang, kit)) continue;
      const float* p = v.klang->ptr();
      if (!p || v.klang->frames <= 0) continue;
      for (int i = 0; i < KIT_KLAENGE; ++i) {
        const KitKlang& nk = kit->klang[i];
        if (nk.frames == v.klang->frames && nk.ptr() == p) {
          v.klang = &nk;
          break;
        }
      }
    }
  s.kit = kit;
  if (!alt) return nullptr;
  bool gelesen = false;
  for (const Stimme& v : sti_)
    if (in_kit(v.klang, alt)) { gelesen = true; break; }
  if (!gelesen) return alt;   // nothing reads it: the net thread frees it now
  for (int i = 0; i < retire_plaetze_; ++i)
    if (!ret[i].kit) {   // park it: the tails play on from it
      ret[i] = Retire{alt, lauf_};
      return nullptr;
    }
  for (Stimme& v : sti_)   // no free slot: the 5 ms fade copy (F11), then the old kit is not read any more
    if (in_kit(v.klang, alt)) ausklingen(v);
  return alt;
}

// After the voices of a block ran: a retired kit nobody reads goes to the hand-back list; one past the cap loses its voices to the fade copy first.
void Erzeuger::retire_pruefen(int n) {
  for (int si = 0; si < ERZ_STROEME; ++si)
    for (Retire& r : ret_[si]) {
      if (!r.kit) continue;
      bool gelesen = false;
      for (const Stimme& v : sti_)
        if (in_kit(v.klang, r.kit)) { gelesen = true; break; }
      if (gelesen && lauf_ + n - r.seit >= ERZ_RETIRE_MAX) {
        for (Stimme& v : sti_)
          if (in_kit(v.klang, r.kit)) ausklingen(v);
        gelesen = false;
      }
      if (!gelesen && n_alt_frei_ < ERZ_STROEME * ERZ_RETIRE) {   // (the list is as long as all slots: full cannot happen, a full list would only wait)
        alt_frei_[n_alt_frei_++] = r.kit;
        r = Retire{};
      }
    }
  lauf_ += n;
}

int Erzeuger::alt_frei(const Kit** aus, int max) {
  const int n = std::min(n_alt_frei_, max);
  for (int i = 0; i < n; ++i) aus[i] = alt_frei_[i];
  for (int i = n; i < n_alt_frei_; ++i) alt_frei_[i - n] = alt_frei_[i];
  n_alt_frei_ -= n;
  return n;
}

int Erzeuger::retire_belegt() const {
  int n = 0;
  for (const auto& zeile : ret_)
    for (const Retire& r : zeile) n += r.kit != nullptr;
  return n;
}

}  // namespace cdj
