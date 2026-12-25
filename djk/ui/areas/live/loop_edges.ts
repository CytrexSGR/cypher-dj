// Loop IN and OUT by hand: POST /deck/loop {deck, edge: 'in' | 'out', quell_beat?, raster}.
// No loop on the deck: IN remembers the place, OUT closes the loop from there. A loop on the deck: IN moves its start, OUT moves its end (the page
// uses the same call with an explicit quell_beat when a loop flag is dragged in the wave). With snap on (raster > 0) both land on the nearest beat of
// the track grid (a quarter beat on the 1/4 grid), without snap exactly where the head is. The core gets one /k/deck/loop_laenge (fixed start).
import type http from 'node:http';
import { rasterStelle } from '../../deck_operation.ts';
import { grundText } from '../../http/reasons.ts';
import { GRAPH_ABGELEHNT } from '../../server_kopf.ts';
import { ohneStand } from './deck.ts';
import type { Oberflaeche } from '../../server.ts';

export type Edge = 'in' | 'out';
export const LOOP_MIN_BEATS = 1 / 32, LOOP_MAX_BEATS = 128;   // the bounds of /k/deck/loop_laenge
type Range = { start: number; laenge: number };

/** Where a press lands: the nearest step of the track grid with snap on, the exact beat without. */
export function edgeBeat(q: number, raster: number, eins: number): number {
  return raster > 0 ? rasterStelle(q, Math.min(raster, 1), eins) : q;
}
// grid arithmetic must not leave a 4 beat loop 3.9999999 beats long: the loop library counts whole beats
const clean = (x: number): number => { const r = Math.round(x * 96) / 96; return Math.abs(r - x) < 1e-6 ? r : x; };

/** What a press on IN or OUT makes of the loop on the deck (`loop`) and the remembered IN (`pending`). */
export function loopRange(o: { edge: Edge; at: number; loop: Range | null; pending: number | null }): Range | { pending: number } | { fehler: string } {
  if (!o.loop && o.edge === 'in') return { pending: o.at };
  if (!o.loop && o.pending === null) return { fehler: 'kein_loop_in' };
  const start = o.edge === 'in' ? o.at : o.loop ? o.loop.start : o.pending!;
  const end = o.edge === 'out' ? o.at : o.loop!.start + o.loop!.laenge;
  const laenge = clean(end - start);
  if (laenge < LOOP_MIN_BEATS - 1e-9) return { fehler: o.edge === 'in' ? 'in_nach_out' : 'out_vor_in' };
  if (laenge > LOOP_MAX_BEATS) return { fehler: 'loop_zu_lang' };
  return { start, laenge };
}

// The remembered IN per page server and deck; it belongs to the version on the deck (another track forgets it)
const marks = new WeakMap<object, Record<string, { schluessel: string; beat: number }>>();
const marksOf = (o: object) => { let m = marks.get(o); if (!m) marks.set(o, m = {}); return m; };
export const forgetLoopIn = (o: object, deck: number): void => { delete marksOf(o)[String(deck)]; };
export function loopInOf(o: object, deck: number, schluessel: string): number | null {
  const m = marksOf(o)[String(deck)];
  return m && m.schluessel === schluessel ? m.beat : null;
}

export async function deckLoopEdge(o: Oberflaeche, d: Record<string, unknown>, raster: number, a: http.ServerResponse): Promise<void> {
  const refuse = (code: number, fehler: string): void => o.json(a, code, { fehler, text: grundText(fehler) });
  if (d.edge !== 'in' && d.edge !== 'out') return o.json(a, 400, { fehler: 'edge' });
  if (d.quell_beat !== undefined && (typeof d.quell_beat !== 'number' || !Number.isFinite(d.quell_beat))) return o.json(a, 400, { fehler: 'quell_beat' });
  const st = o.deckStand(d.deck);
  if (!st) return o.json(a, 409, { fehler: 'kein_kernstand', text: ohneStand(o, d.deck).text ?? grundText('kein_kernstand') });
  const schluessel = (o.constructor as typeof Oberflaeche).fassungSchluessel(st.f);
  const at = edgeBeat(typeof d.quell_beat === 'number' ? d.quell_beat : Number(st.z.quell_beat), raster, st.eins);
  const loop = o.loopVon(st), pending = loopInOf(o, st.deck, schluessel), edge = d.edge;
  const range = (place: number) => loopRange({ edge, at: place, loop, pending });
  const next = range(at);
  const tell = (): void => o.verteile({ a: 'deck_loop', f: { deck: st.deck } });   // a learned key moves the marks of the page too
  if ('fehler' in next) return refuse(409, next.fehler);
  if ('pending' in next) {
    marksOf(o)[String(st.deck)] = { schluessel, beat: next.pending };
    o.json(a, 200, { ok: true, in: next.pending });
    return tell();
  }
  // Sends the loop to the core; false when it would leave the track, then the core keeps what it had
  const send = async (l: Range): Promise<Record<string, unknown> | false> => {
    const before = o.aktiverLoop[String(st.deck)];
    o.setzeAktivenLoop(st.deck, { schluessel, ...l });
    const ab = o.deckAb(st, 0);
    const felder = o.deckTeil('/k/deck/loop_laenge', st, ab, 0, { start_beat: l.start, laenge_beats: l.laenge });
    const q = await o.warteBisAb(Number(felder.id), ab);
    if (!q || !GRAPH_ABGELEHNT.includes(q.status)) return felder;
    if (before) o.setzeAktivenLoop(st.deck, before);
    else { delete o.aktiverLoop[String(st.deck)]; o.sichereAktiveLoops(); }
    return false;
  };
  let set = next, felder = await send(set);
  // At the end of the track snap can round OUT past it: then the grid step before is meant
  if (!felder && edge === 'out' && raster > 0) {
    const back = range(at - Math.min(raster, 1));
    if ('start' in back) felder = await send(set = back);
  }
  if (!felder) return o.json(a, 409, { fehler: 'ausserhalb_bereich', text: 'that loop would leave the track' });
  forgetLoopIn(o, st.deck);   // only now: a refused OUT keeps the IN
  o.json(a, 200, { ok: true, loop: { start: set.start, laenge: set.laenge }, felder });
  tell();
}
