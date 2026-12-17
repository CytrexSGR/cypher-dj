// Rack plan W3-A (groups, ADR 024 amendment 2026-12): which member of a group a kit voice plays. A group is the head note (noten[0], what a pattern
// or a pad names) and its other members; the player picks one at the onset of every hit that does not name its variant itself (tail flag 107, `n`).
//   rr         the members in order, one step per onset (per stream and group)
//   zufall     a member by a hash of (stream, group, onset sample): the same hit at the same sample always gives the same member, so renders repeat
//   schichten  velocity layers: `schwellen` split the members into equal runs (layer = number of thresholds <= velocity), round robin inside a layer
// The counters (KitGruppenZaehler) live per stream and are cleared when the stream gets another kit. The pick is a pure function: it reads the
// counter and returns the next value, the caller stores it only when the hit really sounds (a hit that plays nothing does not advance the round).
// Inline, POD, no allocation, no lock: it runs in the callback (generator_kit.cpp).
#pragma once

#include <cstdint>

#include "cypherdj/kit.h"

namespace cdj {

// Group ids: 0..KIT_GRUPPEN_MAX - 1 are the groups of the file (Kit::gruppen), KIT_GRUPPEN_MAX.. the implicit round robins (Kit::implizit).
constexpr int KIT_GRUPPE_IDS = 2 * KIT_GRUPPEN_MAX;

struct KitGruppenZaehler {
  uint8_t naechst[KIT_GRUPPE_IDS][KIT_SCHICHTEN_MAX] = {};   // next member inside the layer (0 .. members per layer - 1), per group and layer
};

struct KitWahl {
  int note = 0;          // the note to play (the asked one when it heads no group)
  int id = -1;           // the group, -1: none (nothing to store)
  int schicht = 0;       // the layer of a `schichten` group, else 0
  uint8_t naechst = 0;   // what the counter of (id, schicht) becomes when the hit sounds
};

// The group whose head is `note` (its id, its data in *g); -1 when the note heads none. A kit has at most two times KIT_GRUPPEN_MAX groups: the scan is short.
inline int kit_gruppe_von_kopf(const Kit& kit, int note, const KitGruppe** g) noexcept {
  for (int i = 0; i < kit.n_gruppen; ++i)
    if (kit.gruppen[i].noten[0] == note) { *g = &kit.gruppen[i]; return i; }
  for (int i = 0; i < kit.n_implizit; ++i)
    if (kit.implizit[i].noten[0] == note) { *g = &kit.implizit[i]; return KIT_GRUPPEN_MAX + i; }
  return -1;
}

// splitmix64 finaliser: a stable, well mixed 64 bit hash (no library hash: the pick has to repeat between machines and builds)
inline uint64_t kit_mische64(uint64_t x) noexcept {
  x += 0x9e3779b97f4a7c15ULL;
  x = (x ^ (x >> 30)) * 0xbf58476d1ce4e5b9ULL;
  x = (x ^ (x >> 27)) * 0x94d049bb133111ebULL;
  return x ^ (x >> 31);
}

// The pick for a hit on `note` with `velocity` (0..1) at the nominal output sample `smp` of stream index `strom` (0-based).
inline KitWahl kit_gruppe_waehle(const Kit& kit, int note, float velocity, const KitGruppenZaehler& z, int strom, int64_t smp) noexcept {
  KitWahl w;
  w.note = note;
  const KitGruppe* g = nullptr;
  const int id = kit_gruppe_von_kopf(kit, note, &g);
  if (id < 0 || g->n_noten < 2) return w;
  w.id = id;
  if (g->art == KG_ZUFALL) {
    const uint64_t h = kit_mische64((static_cast<uint64_t>(strom) << 48) ^ (static_cast<uint64_t>(id) << 40) ^ static_cast<uint64_t>(smp));
    w.note = g->noten[h % g->n_noten];
    w.naechst = z.naechst[id][0];   // random keeps no round
    return w;
  }
  int schichten = 1;
  if (g->art == KG_SCHICHTEN) {
    schichten = g->n_schwellen + 1;
    int s = 0;
    while (s < g->n_schwellen && g->schwellen[s] <= velocity) ++s;
    w.schicht = s;
  }
  const int je = g->n_noten / schichten;   // the loader checks that the members divide evenly into the layers
  if (je < 1) { w.id = -1; return w; }
  const int idx = z.naechst[id][w.schicht] < je ? z.naechst[id][w.schicht] : 0;
  w.note = g->noten[w.schicht * je + idx];
  w.naechst = static_cast<uint8_t>((idx + 1) % je);
  return w;
}

}  // namespace cdj
