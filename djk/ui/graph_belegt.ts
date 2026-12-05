// Wave 26 E1/E2: which graph sits on which channel, as ONE picture shared by POST /graph (the refusal belegt), GET /graph/plaetze (the effect of a stream slot)
// and GET /graphen (field belegt). Pure: no I/O, the caller hands in the open project, the loaded-graph map and the graph kind lookup.
// A stream channel erz/<n> has two halves: the instrument graph of the stream (slot strom/<n>, kept in graphen_geladen) and the effect insert on the strom
// track of the open live project (slot ins/bk/<slot>). One graph per channel: either half may be taken, never both.
import { PULT_ALIAS_STROEME } from '../contract/pult.ts';
import { kanalVonStrom } from '../contract/streams.ts';
import { stromSpur, type Projekt } from './project/model.ts';
import type { GraphArt } from './graphs.ts';

/** The effect inserts on the strom track of stream `strom`: the slot id graph_plaetze lists the first one under (`platz`, with its `graph`), the track number and
 *  every slot (`alle`; a track can carry several bk inserts through project edits, the channel holds one graph by rule). null = none (or none with a graph). */
export function stromEffekt(projekt: Projekt | null, strom: number): { platz: string; graph: string; spur_nr: number; alle: string[] } | null {
  const s = projekt ? stromSpur(projekt, strom) : null;
  const bk = (s?.inserts ?? []).filter((x) => x.art === 'bk' && x.graph);
  return s && bk.length > 0 ? { platz: `ins/bk/${bk[0].slot}`, graph: bk[0].graph as string, spur_nr: s.nr, alle: bk.map((x) => `ins/bk/${x.slot}`) } : null;
}

export interface Belegung { graph: string; art: GraphArt | null; platz: string }

/** Every channel that carries a graph: `graphen_geladen` (console strips and stream instruments) plus the effect inserts of the stream channels without an instrument.
 *  `platz` is the slot id of `GET /graph/plaetze` that holds the graph (strom/<n>, the channel itself for a console strip, ins/bk/<slot> for a stream insert). */
export function kanalBelegung(projekt: Projekt | null, geladen: Readonly<Record<string, string>>, art: (name: string) => GraphArt | null): Record<string, Belegung> {
  const aus: Record<string, Belegung> = {};
  for (const [kanal, graph] of Object.entries(geladen)) {
    if (!graph) continue;
    const m = /^erz\/([1-9][0-9]?)$/.exec(kanal);
    aus[kanal] = { graph, art: art(graph), platz: m ? `strom/${m[1]}` : kanal };
  }
  for (const n of PULT_ALIAS_STROEME) {
    const kanal = kanalVonStrom(n) as string;
    const e = aus[kanal] ? null : stromEffekt(projekt, n);
    if (e) aus[kanal] = { graph: e.graph, art: art(e.graph) ?? 'effekt', platz: e.platz };
  }
  return aus;
}
