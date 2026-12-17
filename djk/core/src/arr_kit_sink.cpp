// Package 1.9 (E4): a Kit as the sink of the internal project tracks (arr_kit_sink.h). Order per block: take over a new Kit (fading out
// the old voices for one block), then the collected events and the transport start in the order of their target samples, with the voices
// mixed between them, then the short fade before a pending start.
#include "cypherdj/arr_kit_sink.h"

#include <algorithm>
#include <cmath>
#include <cstring>

#include <cypherdj/dsp/denormal.h>

#include "cypherdj/spielhilfe.h"

namespace cdj {

namespace {

constexpr double ARR_KIT_SR = 48000.0;   // the arrangement runs at 48 kHz (KitEinsatz counts attack and release in samples at 48 kHz too)
// The pad keys that are no stage of the voice chain: sends (stream only, see arr_kit_sink.h) and nudge (the onset sample is exact here).
constexpr uint32_t KEIN_KETTENGLIED = (1u << KP_ROOM) | (1u << KP_DELAY) | (1u << KP_NUDGE);

}  // namespace

int ArrKitSenke::stimmen(int spur) const {
  int n = 0;
  if (spur < 0 || spur >= ARR_SENKEN_PLAETZE) return 0;
  for (const Stimme& v : sp_[spur].sti) n += v.klang ? 1 : 0;
  return n;
}

int ArrKitSenke::ausklingend(int spur) const {
  int n = 0;
  if (spur < 0 || spur >= ARR_SENKEN_PLAETZE) return 0;
  for (const Stimme& v : sp_[spur].ak) n += v.klang ? 1 : 0;
  return n;
}

int ArrKitSenke::spielend() const {
  int n = 0;
  for (int i = 0; i < ARR_SENKEN_PLAETZE; ++i) n += sp_[i].kit ? 1 : 0;
  return n;
}

bool ArrKitSenke::nutzt(const Kit* k) const noexcept {
  if (!k) return false;
  for (int i = 0; i < ARR_SENKEN_PLAETZE; ++i) {   // aktiv first, blende second: the sink publishes blende before it overwrites aktiv and clears it last
    const Spur& p = sp_[i];
    if (p.aktiv.load(std::memory_order_acquire) == k) return true;
    if (p.blende.load(std::memory_order_acquire) == k) return true;
  }
  return false;
}

void ArrKitSenke::schiebe(Spur& p, const Ev& e) noexcept {
  if (p.n >= ARR_KIT_WARTE) {   // more than fits until the next block: counted, not reported
    verloren_.erhoehe();
    return;
  }
  int i = p.n++;
  while (i > 0 && p.ev[i - 1].ziel > e.ziel) {   // keep the queue in the order of the target samples (stable for equal ones)
    p.ev[i] = p.ev[i - 1];
    --i;
  }
  p.ev[i] = e;
}

void ArrKitSenke::note(int spur, int64_t ziel, uint8_t ton, uint8_t vel, bool an) noexcept {
  if (spur < 0 || spur >= ARR_SENKEN_PLAETZE) return;
  if (!an) {   // a note off matters only for a held sound: a Kit without one queues none (a one-shot plays its window to the end)
    const Kit* k = sp_[spur].kit;
    if (const ArrSnapshot* s = arr_.snapshot()) {   // the Kit of the current snapshot: the first block on a new Kit has not taken it over yet
      const ArrSpur& x = s->platz(spur);
      if (x.art == ArrArt::intern && std::strcmp(x.geraet, "kit") == 0 && x.kit_ptr) k = x.kit_ptr;
    }
    if (!k || !k->hat_halten) return;
    schiebe(sp_[spur], Ev{ziel, 1, ton, vel});
    return;
  }
  schiebe(sp_[spur], Ev{ziel, 0, ton, vel});
}

void ArrKitSenke::bend_rad(int spur, int64_t ziel, int wert14) noexcept {
  if (spur < 0 || spur >= ARR_SENKEN_PLAETZE) return;
  schiebe(sp_[spur], Ev{ziel, 3, static_cast<uint8_t>(wert14 & 0x7f), static_cast<uint8_t>((wert14 >> 7) & 0x7f)});
}

void ArrKitSenke::alle_aus(int spur, int64_t ziel) noexcept {
  if (spur < 0 || spur >= ARR_SENKEN_PLAETZE) return;
  schiebe(sp_[spur], Ev{ziel, 2, 0, 0});
}

void ArrKitSenke::transport_start(int spur, int64_t ziel) noexcept {
  if (spur < 0 || spur >= ARR_SENKEN_PLAETZE) return;
  sp_[spur].start = ziel;   // acts in the block that holds ziel
}

void ArrKitSenke::transport_abbruch(int spur) noexcept {
  if (spur < 0 || spur >= ARR_SENKEN_PLAETZE) return;
  sp_[spur].start = -1;      // the abandoned entry never comes: no reset, no all-off, no fade before it
  sp_[spur].stumm = false;   // a fade that already ran for it ends (the track sounds again from the next block)
}

bool ArrKitSenke::spur_weg(int spur, int64_t, bool) noexcept {
  if (spur < 0 || spur >= ARR_SENKEN_PLAETZE || !sp_[spur].kit) return false;
  sp_[spur].weg = true;   // acts in the next block() of this track: fade out, release
  return true;
}

void ArrKitSenke::leeren(Spur& p) noexcept {
  p.bend = 1.0;
  for (Stimme& v : p.sti) v.klang = nullptr;
  for (Stimme& v : p.ak) v.klang = nullptr;
}

// A voice ends with the 5 ms fade: it moves to the pool of fading voices (a free place, else the one nearest its end is cut short).
void ArrKitSenke::ausklingen(Spur& p, Stimme& v) noexcept {
  if (!v.klang) return;
  Stimme* z = nullptr;
  for (Stimme& x : p.ak)
    if (!x.klang) {
      z = &x;
      break;
    }
  if (!z) {
    z = &p.ak[0];
    for (Stimme& x : p.ak)
      if (x.aus > z->aus) z = &x;
    abgeschnitten_.erhoehe();
  }
  *z = v;
  z->aus = 0;
  v.klang = nullptr;
}

void ArrKitSenke::einsatz(Spur& p, const Ev& e) noexcept {
  if (e.art == 2) {   // all notes off: every voice ends with the fade
    for (Stimme& v : p.sti) ausklingen(p, v);
    p.bend = 1.0;   // the wheel starts from the centre again (the fading voices keep the pitch they have)
    return;
  }
  if (e.art == 3) {   // pitch wheel
    const double f = std::exp2(static_cast<double>(bend_halbtoene(e.ton | (e.vel << 7))) / 12.0);
    p.bend = f;
    for (Stimme& v : p.sti)
      if (v.klang) v.les.setze_bend(f, BEND_GLEIT);
    for (Stimme& v : p.ak)
      if (v.klang) v.les.setze_bend(f, BEND_GLEIT);
    return;
  }
  if (e.ton >= KIT_NOTEN || !p.kit) return;
  if (e.art == 1) {   // note off: the oldest open held voice of this note releases
    Stimme* o = nullptr;
    for (Stimme& v : p.sti)
      if (v.klang && v.ton == e.ton && v.les.offen() && (!o || v.nr < o->nr)) o = &v;
    if (o) {
      o->les.loslassen();
      if (o->kw_an) o->kw.loslassen();
    }
    return;
  }
  KitEinsatz ez;
  if (!kit_einsatz(*p.kit, e.ton, KitEvParam{}, &ez)) return;   // note without a sound in the Kit (or an alias of none)
  KitLeser les;
  if (!les.starte(ez)) return;
  // Schema 3 pad values: a pad with a chain parameter starts KitKlangweg and the reader extensions (decay, sustain, accelerate, loop) as the stream
  // does; velocity then goes into the chain input (gain x velocity), so the voice factor g is 1. A pad without one keeps the old path bit for bit.
  const KitKlangParam& kp = ez.klang->param;
  const bool kw_an = (kp.gesetzt & ~KEIN_KETTENGLIED) != 0;
  KitKlangweg kw;
  if (kw_an) {
    kit_leser_erweitern(les, kp, ez.att > 0, static_cast<double>(ez.att) / ARR_KIT_SR, ez.rel > 0, static_cast<double>(ez.rel) / ARR_KIT_SR, ARR_KIT_SR);
    les.schnell = false;   // the fast loop would bypass the chain
    kw.starte(kp, ARR_KIT_SR, -1, static_cast<float>(e.vel) / 127.0f);
  }
  if (p.bend != 1.0) les.setze_bend(p.bend, 0);   // the wheel is off-centre: the new voice starts at the bent pitch
  if (ez.gruppe > 0)   // choke: every voice of this track in the same group ends with the 5 ms fade
    for (Stimme& v : p.sti)
      if (v.klang && v.gruppe == ez.gruppe) ausklingen(p, v);
  Stimme* z = nullptr;
  for (Stimme& v : p.sti)
    if (!v.klang) {
      z = &v;
      break;
    }
  if (!z) {   // all voices sound: the oldest ends with the fade while the new note starts
    z = &p.sti[0];
    for (Stimme& v : p.sti)
      if (v.nr < z->nr) z = &v;
    ausklingen(p, *z);
  }
  z->klang = ez.klang;
  z->les = les;
  z->kw = kw;
  z->kw_an = kw_an;
  z->ton = e.ton;
  z->gruppe = ez.gruppe;
  z->g = kw_an ? 1.0f : static_cast<float>(e.vel) / 127.0f;
  z->nr = ++p.zaehler;
  einsaetze_.erhoehe();
  z->aus = 0;
}

// Adds the voices for the samples [von, bis) of the block to the work buffers.
void ArrKitSenke::mische(Spur& p, int von, int bis, float* puf_l, float* puf_r) noexcept {
  if (bis <= von) return;
  for (Stimme& v : p.sti) {
    if (!v.klang) continue;
    KitLeser& q = v.les;
    if (q.schnell) {   // fast path (rate 1, no envelope): the integer loop of 1.9, bit for bit
      const float* d = q.d;
      const int64_t n = q.b;
      int i = von;
      for (; i < bis && q.pos < n; ++i, ++q.pos) {
        puf_l[i] += d[2 * q.pos] * v.g;
        puf_r[i] += d[2 * q.pos + 1] * v.g;
      }
      if (q.pos >= n) v.klang = nullptr;
      continue;
    }
    for (int i = von; i < bis; ++i) {
      float sl, sr;
      if (!q.schritt(sl, sr)) {
        v.klang = nullptr;
        break;
      }
      if (v.kw_an) v.kw.schritt(sl, sr);
      puf_l[i] += sl * v.g;
      puf_r[i] += sr * v.g;
    }
  }
  for (Stimme& v : p.ak) {
    if (!v.klang) continue;
    KitLeser& q = v.les;
    if (q.schnell) {   // fast path: the fade loop of 1.9, bit for bit
      const float* d = q.d;
      const int64_t n = q.b;
      int i = von;
      for (; i < bis && v.aus < ARR_KIT_AUSKLANG && q.pos < n; ++i, ++q.pos, ++v.aus) {
        const float g = v.g * static_cast<float>(ARR_KIT_AUSKLANG - v.aus) / static_cast<float>(ARR_KIT_AUSKLANG + 1);
        puf_l[i] += d[2 * q.pos] * g;
        puf_r[i] += d[2 * q.pos + 1] * g;
      }
      if (v.aus >= ARR_KIT_AUSKLANG || q.pos >= n) v.klang = nullptr;
      continue;
    }
    for (int i = von; i < bis && v.aus < ARR_KIT_AUSKLANG; ++i, ++v.aus) {
      float sl, sr;
      if (!q.schritt(sl, sr)) {
        v.klang = nullptr;
        break;
      }
      if (v.kw_an) v.kw.schritt(sl, sr);
      const float g = v.g * static_cast<float>(ARR_KIT_AUSKLANG - v.aus) / static_cast<float>(ARR_KIT_AUSKLANG + 1);
      puf_l[i] += sl * g;
      puf_r[i] += sr * g;
    }
    if (v.aus >= ARR_KIT_AUSKLANG) v.klang = nullptr;
  }
}

void ArrKitSenke::block(int spur, int64_t s0, int m, float* l, float* r) noexcept { block_(spur, s0, m, l, r, puf_l_, puf_r_); }

void ArrKitSenke::block_bahn(int spur, int64_t s0, int m, float* l, float* r, ArrArbeit& a) noexcept {
  block_(spur, s0, m, l, r, a.kit_l, a.kit_r);
}

// A Kit track (or a Kit member slot) is lane-capable: its state is per slot, its buffers come from the lane, its counters are atomic.
bool ArrKitSenke::parallel_faehig(int spur) const noexcept {
  if (spur < 0 || spur >= ARR_SENKEN_PLAETZE) return false;
  const ArrSnapshot* s = arr_.snapshot();
  if (!s) return false;
  const ArrSpur& x = s->platz(spur);
  return x.art == ArrArt::intern && std::strcmp(x.geraet, "kit") == 0;
}

void ArrKitSenke::block_(int spur, int64_t s0, int m, float* l, float* r, float* puf_l, float* puf_r) noexcept {
  if (spur < 0 || spur >= ARR_SENKEN_PLAETZE || m <= 0 || m > ARR_BLOCK) return;
  cypherdj::dsp::DenormalSchutz schutz;   // the filter tails of schema 3 voices decay into denormals otherwise (the stream voices run under it too)
  Spur& p = sp_[spur];
  const ArrSnapshot* snap = arr_.snapshot();
  const ArrSpur* q = nullptr;   // the track of the current snapshot when it is a kit track with a Kit
  if (snap) {
    const ArrSpur& x = snap->platz(spur);
    if (x.art == ArrArt::intern && std::strcmp(x.geraet, "kit") == 0 && x.kit_ptr) q = &x;
  }
  const Kit* kit_neu = q ? q->kit_ptr : nullptr;
  const uint64_t gen_neu = q ? q->kit_gen : 0;
  // Change of Kit: another Kit, a reloaded kit.json (new generation), the track left (spur_weg), or it returned within the cycle. The old
  // voices are rendered once more with a linear fade to 0 and dropped. The old Kit stays published (blende) until then.
  if (p.kit && (p.weg || kit_neu != p.kit || gen_neu != p.gen)) {
    p.blende.store(p.kit, std::memory_order_release);
    p.kit = kit_neu;
    p.gen = gen_neu;
    p.aktiv.store(kit_neu, std::memory_order_release);
    std::fill(puf_l, puf_l + m, 0.0f);
    std::fill(puf_r, puf_r + m, 0.0f);
    mische(p, 0, m, puf_l, puf_r);
    for (int i = 0; i < m; ++i) {
      const float g = static_cast<float>(m - 1 - i) / static_cast<float>(m);
      l[i] += g * puf_l[i];
      r[i] += g * puf_r[i];
    }
    leeren(p);
    p.blende.store(nullptr, std::memory_order_release);
    p.weg = false;
    p.stumm = false;
    if (!kit_neu) {   // the track is gone: nothing pending applies any more
      p.n = 0;
      p.start = -1;
      return;
    }
  } else if (!p.kit && kit_neu) {   // first Kit on this track
    p.kit = kit_neu;
    p.gen = gen_neu;
    p.aktiv.store(kit_neu, std::memory_order_release);
    p.stumm = false;
  }
  p.weg = false;
  if (!p.kit || !q) {   // not a kit track: notes for it (an old queue) are dropped
    p.n = 0;
    return;
  }
  auto rein = [&](int64_t ziel) -> int { return ziel > s0 ? static_cast<int>(std::min<int64_t>(ziel - s0, m)) : 0; };
  auto versatz = [&](int64_t ziel) -> int {
    return rein(ziel);
  };
  std::fill(puf_l, puf_l + m, 0.0f);
  std::fill(puf_r, puf_r + m, 0.0f);
  bool start_offen = p.start >= 0 && p.start < s0 + m;
  const int64_t start = p.start;
  int pos = 0;
  // the clear of a transport start sits in the stream of the events at its sample: notes before it are wiped, notes at it and after it play
  auto start_ausfuehren = [&]() {
    const int off = std::max(pos, rein(start));
    mische(p, pos, off, puf_l, puf_r);
    pos = off;
    leeren(p);   // RB-338 rule A3: the output from the start on does not depend on what played before
    start_offen = false;
    p.start = -1;
    p.stumm = false;
  };
  for (int i = 0; i < p.n; ++i) {
    const Ev& e = p.ev[i];
    if (start_offen && e.ziel >= start) start_ausfuehren();
    const int off = std::max(pos, versatz(e.ziel));
    mische(p, pos, off, puf_l, puf_r);
    pos = off;
    einsatz(p, e);
  }
  p.n = 0;
  if (start_offen) start_ausfuehren();
  mische(p, pos, m, puf_l, puf_r);
  // Short fade before a reset: a pending start in the next block (same size as this one) fades this block to 0; the track stays silent
  // until the block of the start (the voices play on, only their output is dropped).
  int blende = 0;   // 0 full, 1 fade in this block, 2 silent
  if (p.start >= s0 + m) {
    if (p.stumm) {
      blende = 2;
    } else if (p.start < s0 + 2 * static_cast<int64_t>(m)) {
      blende = 1;
      p.stumm = true;
    }
  }
  for (int i = 0; i < m; ++i) {
    const float g = blende == 0 ? 1.0f : blende == 1 ? static_cast<float>(m - 1 - i) / static_cast<float>(m) : 0.0f;
    l[i] += g * puf_l[i];
    r[i] += g * puf_r[i];
  }
}

}  // namespace cdj
