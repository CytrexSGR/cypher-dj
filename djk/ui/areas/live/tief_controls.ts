// Wave 31 G5: a pad that brings its own sub. A pattern written to a stream whose instrument graph has a sub level knob that stands above 0, while another
// stream holds the role bass or plays low voices, gets one hint with the call that closes the knob (`regler erz/<n>/bk/<nr> 0`). Said once per stream until
// the graph or the knob changes: a stream whose graph has no open sub knob any more forgets that it was told, so a later change speaks again.
// The knob position is the one the page server last saw (the mirror of the core), else the default of the graph file. Never a refusal.
import type { Oberflaeche } from '../../server.ts';
import { kanalVonStrom, ALLE_STROEME } from '../../../contract/streams.ts';
import { leseMusterStand } from '../../../generator/src/pattern_state.mjs';
import { tiefKnoepfeVonDatei, type TiefKnopf } from '../../graphs_tief.ts';
import { schritteKarte } from './schritte_route.ts';
import { graphTitel } from '../../graphs.ts';

const gesagt = new WeakMap<Oberflaeche, Map<number, string>>();
const wert = (x: number): number => Number(x.toPrecision(3));

/** The sub knobs of the graph on this stream that stand above 0: [knob, position 0..1]. */
function offeneKnoepfe(o: Oberflaeche, strom: number): { graph: string; offen: [TiefKnopf, number][] } {
  const kanal = kanalVonStrom(strom);
  const graph = kanal ? o.stand.graphen_geladen[kanal] : undefined;
  if (!graph) return { graph: '', offen: [] };
  const offen: [TiefKnopf, number][] = [];
  for (const k of tiefKnoepfeVonDatei(graph)) {
    const lauf = o.stand.regler[`erz/${strom}/bk/${k.nr}`] ?? o.stand.regler[`strom/${strom}/bk/${k.nr}`];
    const pos = typeof lauf === 'number' && Number.isFinite(lauf) ? lauf : k.norm;
    if (pos > 0) offen.push([k, pos]);
  }
  return { graph, offen };
}

/** What the other streams hold: the stream with the role bass (named first), else one whose voices on the step map are all low. Only a stream that sounds counts
 *  (a pattern on a Baukasten stream without a graph plays nothing). null: nothing low elsewhere. */
async function andereTiefe(o: Oberflaeche, strom: number): Promise<{ strom: number; wie: string } | null> {
  // a stream sounds when it has a generator that makes sound: the kit and the two Surge streams always, a Baukasten stream once a graph sits on it
  const klingt = (st: number): boolean => st <= 3 || Boolean(o.stand.graphen_geladen[kanalVonStrom(st) ?? '']);
  const spielt = (st: number): boolean => { const t = leseMusterStand(o.musterOrdner(st)).text.trim(); return t !== '' && t !== 'silence' && klingt(st); };
  const bass = ALLE_STROEME.find((st) => st !== strom && spielt(st) && o.gewissen.rolleVon(st, o.gewissenRolle) === 'bass');
  if (bass !== undefined) return { strom: bass, wie: 'holds the bass' };
  const k = await schritteKarte.call(o, { takte: 4 }).catch(() => null);
  if (k === null || !('karte' in k)) return null;
  const tief = k.karte.stimmen.find((s) => s.strom !== strom && s.nur_tief && klingt(s.strom));
  return tief ? { strom: tief.strom, wie: 'plays low voices' } : null;
}

/** The hint for a write to `strom`, or null. Asking marks the stream as told when a hint is returned. */
export async function tiefReglerHinweis(this: Oberflaeche, strom: number): Promise<string | null> {
  const mem = gesagt.get(this) ?? new Map<number, string>();
  gesagt.set(this, mem);
  const { graph, offen } = offeneKnoepfe(this, strom);
  const schluessel = `${graph}:${offen.map(([k]) => k.nr).join(',')}`;
  if (offen.length === 0) { mem.delete(strom); return null; }
  if (mem.get(strom) === schluessel) return null;
  const anderer = await andereTiefe(this, strom);
  if (anderer === null) return null;
  mem.set(strom, schluessel);
  const [k, pos] = offen[0]!;
  const alle = offen.length > 1 ? ` (and ${offen.length - 1} more sub knob${offen.length > 2 ? 's' : ''})` : '';
  return `stream ${strom} plays ${graphTitel(graph)} with its ${k.name} knob (${k.nr}) at ${wert(k.anzeige(pos))}${alle} while stream ${anderer.strom} ${anderer.wie}: `
    + `the graph adds low content that the kick and the bass already own. Close it with regler erz/${strom}/bk/${k.nr} 0.`;
}
