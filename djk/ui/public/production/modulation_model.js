// Modulation matrix of a Baukasten track, pure part of the page (the DOM is modulation_view.js, tests/modulation_view_model.test.mjs).
// A slot is { quelle, ziel, tiefe, polaritaet?, via?, via_tiefe?, kurve?, glatt?, ebene?, rate?, bypass? } (rules: djk/ui/modulation_slots.ts, the engine has the last word).
// The catalog is GET /graphen/modulation_katalog: { quellen, ziele (each with `knopf`: the number of the knob that feeds the port, or null), knoepfe }.
// Names: a source `regler:k<n>` and a target port fed by knob n show the knob's name from the panel; every other port shows block.port.
import { skaliere, entskaliere, klemme01 } from '../panel_skala.js';

export const MOD_MAX = 64;   // = MOD_MAX_SLOTS of modulation_slots.ts (pinned by the test)
export const NOTE_NAMEN = { 'note.velocity': 'Note velocity', 'note.gate': 'Note gate', 'note.hz': 'Note pitch' };

/** `namen`: { k<n>: label } of the panel controls (the page's own words), `kat.knoepfe` the graph's regler_namen as fallback. */
export function knopfName(nr, kat, namen) {
  return namen?.[`k${nr}`] || kat?.knoepfe?.[nr]?.name || `Knob ${nr}`;
}
export function quelleName(id, kat, namen) {
  if (NOTE_NAMEN[id]) return NOTE_NAMEN[id];
  const m = /^regler:k(\d+)$/.exec(id ?? '');
  return m ? knopfName(Number(m[1]), kat, namen) : String(id ?? '');
}
export function zielName(id, kat, namen) {
  const z = kat?.ziele?.find((x) => x.id === id);
  return z && z.knopf !== null && z.knopf !== undefined ? knopfName(z.knopf, kat, namen) : String(id ?? '');
}
/** The knob a target port is fed by, or null (port unknown to the graph, or not fed by a knob). */
export const zielKnopf = (id, kat) => kat?.ziele?.find((x) => x.id === id)?.knopf ?? null;

/** [{ index, slot }] of the slots whose target is fed by knob `nr` (index = position in the list). */
export function slotsFuerKnopf(slots, kat, nr) {
  return (slots ?? []).map((slot, index) => ({ index, slot })).filter((x) => zielKnopf(x.slot.ziel, kat) === nr);
}
/** Map knob number -> number of slots that modulate it (a bypassed slot still counts: it is on the list). */
export function zaehlerJeKnopf(slots, kat) {
  const m = new Map();
  for (const s of slots ?? []) { const nr = zielKnopf(s.ziel, kat); if (nr !== null) m.set(nr, (m.get(nr) ?? 0) + 1); }
  return m;
}

/** The slot list a track plays: its own `geraet.modulation`, else the graph file's (factory). `werk`: GET /graphen/modulation slots. */
export function slotListe(geraet, werk) {
  const eigen = Array.isArray(geraet?.modulation);
  return { art: eigen ? 'track' : 'factory', slots: eigen ? geraet.modulation : (werk ?? []) };
}

const SPANNE_QUELLE = (kat, id) => {
  if (id === 'note.hz' || String(id).startsWith('takt:')) return [-1, 1];   // takt:<beats> is a bar-locked LFO, -1..1; it is not in kat.quellen
  return kat?.quellen?.find((q) => q.id === id)?.bipolar ? [-1, 1] : [0, 1];
};
/** Offset in the target's unit applied by `rel` (-1..1 of the depth range) to the plain value `w`, then clamped (the engine's ZielDef rules, modmatrix.rs). */
export function wendeAn(z, w, rel) {
  const d = rel * z.bereich;
  const v = z.einheit === 'Halbton' ? w * 2 ** (d / 12) : z.einheit === 'Oktave' ? w * 2 ** d : z.einheit === 'Db' ? w * 10 ** (d / 20) : w + d;
  return Math.min(z.hi, Math.max(z.lo, v));
}
/** The range the modulation can move knob `nr` from its position `k` (0..1): { von, bis } in knob positions, or null (nothing modulates it, or no range known).
 *  Per slot the offset runs over depth * (source range, shaped by the polarity); the slots of one port add up. Extremes only, `via` can only narrow it. */
export function ringBereich(slots, kat, nr, k, bereich) {
  const eigene = slotsFuerKnopf(slots, kat, nr).filter((x) => x.slot.bypass !== 1);
  if (!eigene.length || !bereich) return null;
  const jePort = new Map();
  for (const { slot } of eigene) {
    const [q0, q1] = slot.polaritaet === 'unipolar' ? [0, 1] : slot.polaritaet === 'invertiert' ? SPANNE_QUELLE(kat, slot.quelle).map((x) => -x).sort((a, b) => a - b) : SPANNE_QUELLE(kat, slot.quelle);
    const a = q0 * slot.tiefe, b = q1 * slot.tiefe;
    const r = jePort.get(slot.ziel) ?? [0, 0];
    jePort.set(slot.ziel, [r[0] + Math.min(a, b), r[1] + Math.max(a, b)]);
  }
  let von = klemme01(k), bis = klemme01(k);
  const w = skaliere(k, bereich);
  for (const [id, [lo, hi]] of jePort) {
    const z = kat.ziele.find((x) => x.id === id);
    const p = (rel) => entskaliere(wendeAn(z, w, Math.max(-1, Math.min(1, rel))), bereich);
    von = Math.min(von, p(lo), p(hi)); bis = Math.max(bis, p(lo), p(hi));
  }
  return bis - von > 0.002 ? { von, bis } : null;
}

// ---- edits: every function returns a NEW list ----
export function neuerSlot(kat) {
  const q = ['lfo', 'adsr'].map((a) => kat?.quellen?.find((x) => x.art === a)).find(Boolean) ?? kat?.quellen?.find((x) => x.gruppe === 'block') ?? kat?.quellen?.find((x) => x.gruppe === 'knopf') ?? kat?.quellen?.[0];   // an LFO first: the usual first modulation
  const z = kat?.ziele?.find((x) => x.knopf !== null && !x.szene) ?? kat?.ziele?.find((x) => !x.szene) ?? kat?.ziele?.[0];
  return q && z ? { quelle: q.id, ziel: z.id, tiefe: 0.25 } : null;
}
export function setzeFeld(slots, i, feld, wert) {
  return slots.map((s, j) => {
    if (j !== i) return s;
    const n = { ...s };
    if (wert === undefined || wert === null || wert === '') delete n[feld]; else n[feld] = wert;
    if (feld === 'via' && n.via === undefined) delete n.via_tiefe;   // via_tiefe needs via (modulation_slots.ts)
    if (feld === 'via' && n.via !== undefined && n.via_tiefe === undefined) n.via_tiefe = 1;
    return n;
  });
}
export const loescheSlot = (slots, i) => slots.filter((_, j) => j !== i);
export const hinzuSlot = (slots, kat) => { const s = neuerSlot(kat); return s && slots.length < MOD_MAX ? [...slots, s] : slots; };
