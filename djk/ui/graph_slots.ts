// Wave 4 lane A (D1): every place a Baukasten graph can sit as ONE record. Pure: no I/O, no server state; the page server hands in the contract
// tables it already imports, the open project, the loaded-graph map and the kern mirror of the knob rows.
//
// Hosting stays where it is (console inline in the core / GraphWerk for streams / ArrInserts and ArrBkSenke for the project); the record only
// carries what a client has to know: which graph kinds fit (`arten`), the latency account (`latenz_max`), who owns it (`besitzer`) and the native
// row prefix the knobs are written to (`knopf_praefix`), so a client never needs the four knob address families.
import { PULT_ALIAS_STROEME, pultBkN } from '../contract/pult.ts';
import { KONSOLE_PLAETZE, type PlatzArt } from './graph_platz_table.ts';
import { ALLE_STROEME, INSTRUMENT_STROEME, kanalVonStrom } from '../contract/streams.ts';
import { alleInserts, bkSlot, bkSpuren, BK_LIVE_SLOTS, MAX_INS_BK, type Insert, type Projekt, type Spur } from './project/model.ts';
import type { GraphArt } from './graphs.ts';
import { stromEffekt } from './graph_belegt.ts';
import { chainSlotOf } from './chain.ts';

export type { PlatzArt };
export { KONSOLE_PLAETZE };
export interface GraphPlatz {
  /** `deck/1`, `pad/2`, `fx/3`, `master` | `strom/<n>` | `ins/bk/<slot>` | `spur/<nr>/bk` */
  id: string;
  /** console strips are seen from the console (`pult`); streams, project inserts and bk tracks sit inside a module (`modul`) */
  ebene: 'pult' | 'modul';
  /** `ref`: container letter A..D, send/master path, stream number, track number, group id, return number, 'master' (arrangement master) */
  ort: { art: PlatzArt; ref: string | number };
  arten: GraphArt[];
  /** samples of latency the host takes: console strips and sends 128 (uncompensated, the strip sounds that late), master 0 (the sum stays sample exact), stream 0 (no limit is enforced), project insert 128, project bk track 4096 */
  latenz_max: number;
  besitzer: 'kern' | 'projekt';
  /** name of the loaded graph, null = empty */
  graph: string | null;
  /** native row prefix of the knobs, the knob number is appended (`deck/1/bk/`, `strom/2/bk/`, `ins/bk/3/k`, `spur/1/bk/`); '' = no live rows (a bk track beyond BK_LIVE_SLOTS) */
  knopf_praefix: string;
  /** the knobs the loaded graph names; `wert` only where a value is known (kern mirror or project) */
  knoepfe: { k: number; name: string; wert?: number }[];
  /** `strom/<n>` only, when the strom track of the stream carries an effect insert: the slot that holds it (`ins/bk/<slot>`) and its graph, `weitere` the slots of further bk inserts of that track. `graph` above is the
   *  instrument half of the channel, so null with `effekt` set means the channel is taken by the effect (one graph per channel). */
  effekt?: { platz: string; graph: string; weitere?: string[] };
  /** slots 2.. of an effect chain only: the strip the chain belongs to and the slot number (slot 1 is the strip's own record) */
  strip?: string;
  slot?: number;
}

/** What the builder needs from the page server. All inputs are plain data or a lookup, so a test builds them by hand. */
export interface PlatzEingabe {
  /** the open project (live or not), null = none open */
  projekt: Projekt | null;
  /** graphen_geladen of the page server: channel (`deck/1`, `erz/2`, `fx/3`, `master`) -> graph name */
  geladen: Readonly<Record<string, string>>;
  /** kern mirror of the knob rows by native path (`deck/1/bk/3`, `strom/2/bk/1`) */
  regler: Readonly<Record<string, number>>;
  /** the graph file behind a name: its kind and knob names; null = unknown */
  graph: (name: string) => { art: GraphArt; regler_namen: Readonly<Record<string, string>> } | null;
}

/** Latency limits of the project hosts (core/include/cypherdj/arr_inserts.h INS_LAT_MAX, arr_playback.h ARR_BK_INSTR_LAT_MAX). */
export const LATENZ_INSERT_MAX = 128;
export const LATENZ_BK_SPUR_MAX = 4096;
/** D4: the console channel inserts (deck/1, deck/2, pad/1, pad/2, fx/3, fx/4) and the effect insert of every stream channel (erz/<n>: a bk insert of the strom track, INS_LAT_MAX) take a graph with up to LATENZ_INSERT_MAX samples of latency,
 *  uncompensated (the core keeps no latency account: the strip sounds that many samples late). The master insert stays at 0: recording, the limiter chain and the published beat
 *  are sample exact. Anything else (an unknown channel) takes none. One function for the table, POST /graph and the pickers.
 *  On a strip with an effect chain the bound holds for the SUM of the chain's slots. */
const STROM_KANAELE: string[] = ALLE_STROEME.map((n) => kanalVonStrom(n) as string);
export function latenzMaxVonKanal(kanal: string): number {
  if (kanal === 'master' || chainSlotOf(kanal)?.strip === 'master') return 0;
  return KONSOLE_PLAETZE.some((p) => p.id === kanal) || STROM_KANAELE.includes(kanal) ? LATENZ_INSERT_MAX : 0;
}
const KNOPF_VORGABE = 0.5;

function knoepfe(graph: string | null, nachschlag: PlatzEingabe['graph'], wert: (k: number) => number | undefined): GraphPlatz['knoepfe'] {
  const g = graph === null ? null : nachschlag(graph);
  if (!g) return [];
  return Object.entries(g.regler_namen)
    .map(([nr, name]) => ({ k: Number(nr), name }))
    .filter((e) => Number.isInteger(e.k) && e.k >= 1 && e.k <= pultBkN)
    .sort((a, b) => a.k - b.k)
    .map((e) => { const w = wert(e.k); return w === undefined ? e : { ...e, wert: w }; });
}

/** Knob row prefix of the bk track with running slot `slot`; '' beyond the live rows (BK_LIVE_SLOTS of the contract, never a literal). */
const bkSpurPraefix = (slot: number): string => (slot <= BK_LIVE_SLOTS ? `spur/${slot}/bk/` : '');

/** Every slot, console first, then the streams, then the project (inserts by slot, then bk tracks by track number). */
export function baueGraphPlaetze(e: PlatzEingabe): GraphPlatz[] {
  const aus: GraphPlatz[] = [];
  for (const p of KONSOLE_PLAETZE) {
    const graph = e.geladen[p.id] || null;
    const praefix = `${p.id}/bk/`;
    aus.push({ id: p.id, ebene: 'pult', ort: { art: p.art, ref: p.ref }, arten: ['effekt'], latenz_max: latenzMaxVonKanal(p.id), besitzer: 'kern', graph,
      knopf_praefix: praefix, knoepfe: knoepfe(graph, e.graph, (k) => e.regler[`${praefix}${k}`]),
      ...(p.slot !== undefined && p.slot > 1 ? { strip: p.strip, slot: p.slot } : {}) });
  }
  for (const n of PULT_ALIAS_STROEME) {
    const kanal = kanalVonStrom(n) as string;   // the channel key the page server and POST /graph use (erz/<n>)
    const graph = e.geladen[kanal] || null;
    const praefix = `strom/${n}/bk/`;
    const instrument = (INSTRUMENT_STROEME as readonly number[]).includes(n);   // stream 1 is the drum kit: its notes are kit indices, no graph
    const fx = stromEffekt(e.projekt, n);
    aus.push({ id: `strom/${n}`, ebene: 'modul', ort: { art: 'strom', ref: n }, arten: instrument ? ['instrument'] : [], latenz_max: 0, besitzer: 'kern',
      graph: instrument ? graph : null, knopf_praefix: praefix, knoepfe: instrument ? knoepfe(graph, e.graph, (k) => e.regler[`${praefix}${k}`]) : [],
      ...(fx ? { effekt: { platz: fx.platz, graph: fx.graph, ...(fx.alle.length > 1 ? { weitere: fx.alle.slice(1) } : {}) } } : {}) });
  }
  const p = e.projekt;
  if (!p) return aus;
  const inserts = alleInserts(p).filter((x) => x.insert.art === 'bk').sort((a, b) => a.insert.slot - b.insert.slot);
  for (const { strang, strangId, insert } of inserts) {
    const graph = insert.graph || null;
    const spur = p.spuren.find((x) => x === strang);
    const ret = (p.returns ?? []).find((x) => x === strang);
    const ort: GraphPlatz['ort'] = spur ? { art: 'spur', ref: spur.nr } : ret ? { art: 'return', ref: ret.nr }
      : strang === p.master ? { art: 'arr_master', ref: 'master' } : { art: 'gruppe', ref: strangId };
    aus.push({ id: `ins/bk/${insert.slot}`, ebene: 'modul', ort, arten: ['effekt'], latenz_max: LATENZ_INSERT_MAX, besitzer: 'projekt', graph,
      knopf_praefix: `ins/bk/${insert.slot}/k`, knoepfe: knoepfe(graph, e.graph, (k) => insert.werte[`k${k}`] ?? KNOPF_VORGABE) });
  }
  // Only the tracks the playback holds: a parked track has no core slot, so it gets no place.
  for (const s of bkSpuren(p)) {
    const g = s.geraet as { graph: string; parameter: Record<string, number> };
    const slot = bkSlot(p, s.id) as number;   // never null: bkSpuren lists exactly the tracks that have a slot
    aus.push({ id: `spur/${s.nr}/bk`, ebene: 'modul', ort: { art: 'spur', ref: s.nr }, arten: ['instrument'], latenz_max: LATENZ_BK_SPUR_MAX, besitzer: 'projekt',
      graph: g.graph || null, knopf_praefix: bkSpurPraefix(slot),
      knoepfe: knoepfe(g.graph || null, e.graph, (k) => g.parameter[`k${k}`] ?? KNOPF_VORGABE) });
  }
  return aus;
}

/** Parse a slot id: which family it belongs to and its number(s). null = not a slot id of any family. */
export function parsePlatzId(id: string): { familie: 'konsole'; id: string } | { familie: 'strom'; strom: number } | { familie: 'insert'; slot: number } | { familie: 'spur'; nr: number } | null {
  if (KONSOLE_PLAETZE.some((p) => p.id === id)) return { familie: 'konsole', id };
  let m = /^strom\/([1-9][0-9]?)$/.exec(id);
  if (m && (PULT_ALIAS_STROEME as readonly number[]).includes(Number(m[1]))) return { familie: 'strom', strom: Number(m[1]) };
  m = /^ins\/bk\/([1-9][0-9]?)$/.exec(id);
  if (m) return { familie: 'insert', slot: Number(m[1]) };
  m = /^spur\/([1-9][0-9]?)\/bk$/.exec(id);
  if (m) return { familie: 'spur', nr: Number(m[1]) };
  return null;
}

/** Slot ids a strip of the open project carries: `ins/bk/<slot>` per bk insert, `strom/<n>` of a stream track, `spur/<nr>/bk` of a bk instrument track. */
export function plaetzeVonStrang(strang: { inserts?: Insert[] }, spur?: Spur): string[] {
  const aus = (strang.inserts ?? []).filter((i) => i.art === 'bk').map((i) => `ins/bk/${i.slot}`);
  if (spur?.art === 'strom' && spur.strom !== undefined) aus.push(`strom/${spur.strom}`);
  if (spur?.geraet?.art === 'intern' && spur.geraet.name === 'bk') aus.push(`spur/${spur.nr}/bk`);
  return aus;
}

/** The native knob row prefix of a slot id (the row of knob k is `<prefix><k>`), same value as `GraphPlatz.knopf_praefix`. null: the id is no slot (or a
 *  bk track that does not exist in `projekt`); '' : a bk track without live rows. */
export function knopfPraefix(id: string, projekt: Projekt | null): string | null {
  const f = parsePlatzId(id);
  if (!f) return null;
  if (f.familie === 'konsole') return `${id}/bk/`;
  if (f.familie === 'strom') return `strom/${f.strom}/bk/`;
  if (f.familie === 'insert') return f.slot <= MAX_INS_BK ? `ins/bk/${f.slot}/k` : null;
  const s = projekt?.spuren.find((x) => x.nr === f.nr && x.geraet?.art === 'intern' && x.geraet.name === 'bk');
  const slot = s && projekt ? bkSlot(projekt, s.id) : null;
  return slot === null ? null : bkSpurPraefix(slot);
}
