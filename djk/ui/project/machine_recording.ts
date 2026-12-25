// Recording model (groovebox housing plan 2, task 2): pure rules that turn played notes into one note diff per pass.
// No state, no clock: the caller passes beats. The velocity constants mirror public/maschine/rb_schritte.js (the server cannot import it).
import type { MaschinenZelle, Note } from './model_types.ts';
import { passSchritte, reihenfolge, schrittBeats } from './machine_direction.ts';

export type AufModus = 'overdub' | 'ersetzen';
// `versatz`: whole percent of one cell step, -95..95 without 0 (project/einspiel.ts); absent = on the step
// `retrig`: the hits of a note repeat finer than the step; the note then covers exactly its `schritte`
export interface AufNote {
  schritt: number; durchlauf: number; ton: number; vel: number; schritte: number; versatz?: number; retrig?: { rate: number; vfad: number };
}

export const RB_VEL = 100;
export const RB_AKZENT_VEL = 127;
export const AKZENT_AB = 111;
export const FLUSH_REST_BEATS = 1;

// step length in core beats, cell length in steps and pass length in steps (longer than the cell for pp and pp2); a degenerate cell is a caller bug
function raster(zelle: MaschinenZelle): { sb: number; L: number; P: number } {
  const L = Math.round(zelle.laenge_beats / schrittBeats(zelle)), f = zelle.tempo_faktor ?? 1;
  if (!Number.isFinite(L) || L < 1 || !Number.isFinite(f) || f <= 0) throw new RangeError('cell has no usable length');
  return { sb: schrittBeats(zelle) / f, L, P: passSchritte(L, zelle.richtung) };
}

// The cell step that sounds at `pos` of a pass. bwd, pp and pp2 are fixed orders and map back exactly; the pass of rnd is a draw per pass index that the
// recording does not know, so for rnd the played position counts as the step.
const schrittAn = (zelle: MaschinenZelle, L: number, pos: number): number => (
  zelle.richtung === undefined || zelle.richtung === 'fwd' || zelle.richtung === 'rnd' ? pos : reihenfolge(L, zelle.richtung)[pos]);

export function quantisiere(o: { beat: number; ab_beat: number; zelle: MaschinenZelle }): { schritt: number; durchlauf: number } {
  if (!Number.isFinite(o.beat) || !Number.isFinite(o.ab_beat)) throw new RangeError('beat must be finite');
  const { sb, L, P } = raster(o.zelle);
  const q = Math.round((o.beat - o.ab_beat) / sb) + 0;   // + 0 turns -0 into 0
  return { schritt: schrittAn(o.zelle, L, ((q % P) + P) % P), durchlauf: Math.floor(q / P) + 0 };
}

export function laengeSchritte(anBeat: number, ausBeat: number, zelle: MaschinenZelle): number {
  if (!Number.isFinite(anBeat) || !Number.isFinite(ausBeat)) throw new RangeError('beat must be finite');
  const { sb, L } = raster(zelle);
  return Math.min(L, Math.max(1, Math.round((ausBeat - anBeat) / sb)));
}

export function aufVel(vel: number, rb: boolean): number {
  if (rb) return vel >= AKZENT_AB ? RB_AKZENT_VEL : RB_VEL;
  return Math.min(127, Math.max(1, Math.round(vel)));
}

const schrittVon = (beat: number, sb: number): number => Math.floor(beat / sb + 1e-6);

/**
 * The note diff of one flush of a slot (one `maschine_noten_setzen`).
 * - overdub (`ersetzen` false): the later note wins at the same step (rb) or the same step and pitch (other tracks); everything else stays.
 * - replace (`ersetzen` true, REPL): per PASS the played range replaces what is there: every note of the cell whose step lies between the first and the last
 *   played step of that pass (both included, whatever the pitch) goes, the played notes come. A pass that played nothing removes nothing (no note, no
 *   AufNote, no call). The range is by cell step, not by time: for bwd and pp passes it is still the lowest to the highest played step.
 * Null when nothing is to be written.
 */
export function flushBefehl(o: {
  spur_id: string; slot: number; zelle: MaschinenZelle; noten: AufNote[]; rb: boolean; ersetzen: boolean;
}): Record<string, unknown> | null {
  // the later note wins: same step (rb) or same step and pitch (other tracks)
  const sb = schrittBeats(o.zelle);
  const letzte = new Map<string, AufNote>();
  for (const n of o.noten) {
    const k = o.rb ? `${n.schritt}` : `${n.schritt}/${n.ton}`;
    const a = letzte.get(k);   // a plain hit on a roll of the same pass keeps the roll and only adds its velocity
    letzte.set(k, a?.retrig && !n.retrig && a.ton === n.ton && a.durchlauf === n.durchlauf ? { ...a, vel: Math.max(a.vel, n.vel) } : n);
  }
  const neu = [...letzte.values()];
  // an overdub over a note keeps its loop roll (`schleife`): the played note takes the field of the note it replaces (same step; same pitch unless rb)
  const behalten = (n: AufNote): number | undefined => (o.ersetzen ? undefined : o.zelle.noten.find((x) => x.schleife !== undefined
    && schrittVon(x.beat, sb) === n.schritt && (o.rb || x.ton === n.ton))?.schleife);
  const dazu = neu.map((n) => {
    const s = behalten(n);
    return { beat: n.schritt * sb, laenge: n.schritte * sb - (n.retrig ? 0 : sb / 2), ton: n.ton, vel: aufVel(n.vel, o.rb),
      ...(n.versatz ? { versatz: n.versatz } : {}), ...(n.retrig ? { retrig: n.retrig } : s !== undefined ? { schleife: s } : {}) };
  });
  const schritte = new Set(neu.map((n) => n.schritt)), paare = new Set(neu.map((n) => `${n.schritt}/${n.ton}`));
  const bereiche = new Map<number, { von: number; bis: number }>();   // pass -> first and last played step
  if (o.ersetzen) {
    for (const n of o.noten) {
      const b = bereiche.get(n.durchlauf);
      if (b) { b.von = Math.min(b.von, n.schritt); b.bis = Math.max(b.bis, n.schritt); } else bereiche.set(n.durchlauf, { von: n.schritt, bis: n.schritt });
    }
  }
  const imBereich = (s: number): boolean => { for (const b of bereiche.values()) if (s >= b.von && s <= b.bis) return true; return false; };
  const weg = o.zelle.noten.filter((n) => {
    const s = schrittVon(n.beat, sb);
    return imBereich(s) || (o.rb ? schritte.has(s) : paare.has(`${s}/${n.ton}`));   // the ranges are empty in overdub
  }).map((n) => n.id);
  if (dazu.length === 0 && weg.length === 0) return null;
  return { befehl: 'maschine_noten_setzen', spur_id: o.spur_id, slot: o.slot, weg, dazu };
}

export type NoteOhneId = Omit<Note, 'id'>;
/** The content of a note without its id (and the `alt` id of an undo copy), as one comparable text (keys sorted). */
export const inhaltVon = (n: NoteOhneId): string =>
  JSON.stringify(Object.entries(n).filter(([k]) => k !== 'id' && k !== 'alt').sort(([a], [b]) => (a < b ? -1 : 1)));

/**
 * Plays the recorded passes of a take again over a base cell (QUANT LETZTE): `zelle.noten` is the pattern as it was BEFORE the take, every group is the
 * notes of one flush with the mode it was written in. Each group is applied like `flushBefehl` would, in order, so overdub and replace behave as they did
 * while recording. Returns the notes the cell holds at the end (without ids).
 */
export function spieleTakeNach(
  o: { spur_id: string; slot: number; zelle: MaschinenZelle; rb: boolean; gruppen: { ersetzen: boolean; noten: AufNote[] }[] },
): NoteOhneId[] {
  let n = 0;
  let w: Note[] = o.zelle.noten.map((x) => ({ ...x }));
  for (const g of o.gruppen) {
    const cmd = flushBefehl({ spur_id: o.spur_id, slot: o.slot, zelle: { ...o.zelle, noten: w }, noten: g.noten, rb: o.rb, ersetzen: g.ersetzen });
    if (!cmd) continue;
    const weg = new Set(cmd.weg as string[]);
    w = [...w.filter((x) => !weg.has(x.id)), ...(cmd.dazu as NoteOhneId[]).map((x) => ({ ...x, id: `nach-${n++}` }))];
  }
  return w.map(({ id: _id, ...rest }) => rest);
}

/** Matches two lists of notes by content (a multiset): the entries of `a` that `b` does not hold, and the entries of `b` that `a` does not hold. */
export function inhaltsUnterschied<A extends NoteOhneId, B extends NoteOhneId>(a: A[], b: B[]): { nurA: A[]; nurB: B[] } {
  const frei = new Map<string, number[]>();
  b.forEach((x, i) => { const k = inhaltVon(x); frei.set(k, [...(frei.get(k) ?? []), i]); });
  const benutzt = new Set<number>(), nurA: A[] = [];
  for (const x of a) {
    const i = frei.get(inhaltVon(x))?.shift();
    if (i === undefined) nurA.push(x); else benutzt.add(i);
  }
  return { nurA, nurB: b.filter((_, i) => !benutzt.has(i)) };
}

export function flushFaellig(o: { beatJetzt: number; ab_beat: number; passBeats: number; durchlauf: number }): boolean {
  return o.beatJetzt >= o.ab_beat + (o.durchlauf + 1) * o.passBeats - Math.min(FLUSH_REST_BEATS, o.passBeats / 2);
}
