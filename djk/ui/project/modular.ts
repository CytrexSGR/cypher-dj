// S17: sound snapshot of a project (which Baukasten graph sits on which live channel and the graph knob values, 8..64 numbers).
// Pure leaf module: no runtime import of model.ts or commands.ts (those import this file), results are { grund, text } /
// { wo, text } that the callers turn into their own error type. Plan archiv/vor-aufraeumen-2026-12-07:docs/superpowers/plans/2026-11-01-baukasten-s17.md.

import { KONSOLE_PLAETZE } from '../graph_platz_table.ts';
import { INSTRUMENT_STROEME, stromVonKanal } from '../../contract/streams.ts';
import { CHAIN_NUMBERS, chainSlotOf, orderEncode } from '../chain.ts';
import { INSTRUMENT_KIND_STREAMS } from '../public/pult_derived.js';

// `on`, `mix`, `order`: a slot of an effect chain only, written only where they differ from the default (switched off, mixed below 1, another playing
// order than the slot order), so an older project stays as it is. `order` is the order of the whole strip, the same on each of its entries.
// `anfang`: numbers of the graph's `anfang` knobs (Velocity) whose stored value is their own, so it is restored even after the graph file changed;
// written only for a knob away from its start value, so an entry without one stays as older builds read it.
export interface BkKanal { id: string; graph: string; regler: number[]; sha256?: string; anfang?: number[]; on?: 0; mix?: number; order?: number[] }
// regler: the kern has <kanal>/bk/1..64 (the restore sends the knobs; a snapshot holds 8..64 numbers, see bkReglerKanonisch);
// vorgabe: a plain "save sound" captures this channel. strip/slot: the channel is a slot of an effect chain.
export interface BkKanalDef { id: string; kanal: string; regler: boolean; vorgabe: boolean; strip?: string; slot?: number }

// ONE table for every slice, DERIVED from the graph slot table (graph_platz_table.ts, wave 4 lane A D3): the console slots
// (deck/1, deck/2, pad/1, pad/2, fx/3, fx/4, master) and the instrument streams (erz/<n>, the page key of the stream).
// Effect graphs on a stream strip are project inserts, not part of the snapshot.
// A new slot is one row in the slot table, nothing here. ids carry no "/" because patch paths split on "/" (model.ts ID rule).
// `vorgabe`: a plain "save sound" captures these channels (every slot of every effect chain, that is every strip with an effect and the master, and
// the two melodic streams); the rest only when named. A strip is captured as a whole chain.
const VORGABE_KANAELE: readonly string[] = INSTRUMENT_KIND_STREAMS.map((n) => `erz/${n}`);
export const BK_KANAELE: readonly BkKanalDef[] = [...KONSOLE_PLAETZE.map((p) => p.id), ...INSTRUMENT_STROEME.map((n) => `erz/${n}`)]
  .map((kanal) => {
    const s = chainSlotOf(kanal);
    return { id: kanal.replace('/', ''), kanal, regler: true, vorgabe: s !== null || VORGABE_KANAELE.includes(kanal),
      ...(s ? { strip: s.strip, slot: s.slot } : {}) };
  });
/** A strip name stands for its whole chain: the defs of all its slots; any other channel stands for itself. */
export const bkKette = (d: BkKanalDef): BkKanalDef[] => (d.slot === 1 ? BK_KANAELE.filter((x) => x.strip === d.strip) : [d]);
const ORDNUNG = CHAIN_NUMBERS.join();
/** The settings of a chain slot as a snapshot keeps them: only what differs from the default. */
export const bkKettenFelder = (a: { on?: unknown; mix?: unknown; order?: unknown }): Pick<BkKanal, 'on' | 'mix' | 'order'> => ({
  ...(a.on === 0 ? { on: 0 as const } : {}),
  ...(typeof a.mix === 'number' && a.mix !== 1 ? { mix: a.mix } : {}),
  ...(Array.isArray(a.order) && a.order.join() !== ORDNUNG ? { order: [...a.order] as number[] } : {}),
});
const kettenFehler = (a: Record<string, unknown>): { wo: string; text: string } | null => {
  if (a.on !== undefined && a.on !== 0 && a.on !== 1) return { wo: 'on', text: '0 or 1 expected' };
  if (a.mix !== undefined && !(typeof a.mix === 'number' && a.mix >= 0 && a.mix <= 1)) return { wo: 'mix', text: 'number 0..1 expected' };
  if (a.order !== undefined && orderEncode(a.order) === null) {
    return { wo: 'order', text: `the ${CHAIN_NUMBERS.length} slot numbers in playing order expected` };
  }
  return null;
};
export const BK_REGLER_ZAHL = 64;       // knobs per graph (the kern's <kanal>/bk/1..64)
export const BK_REGLER_MIN = 8;         // shortest stored `regler` array: the pre-32 project format, readable by old builds
export const BK_VORGABE_WERT = 0.5;
export const BK_GRAPH_NAME = /^[a-z0-9_-]{1,32}$/;   // = graphs.ts GRAPH_NAME (kern kit_name_ok); a test asserts equality
const SHA = /^[0-9a-f]{64}$/;

// The core row of knob `n` of a channel. A stream channel is the page alias erz/<m> (ADR 043 point 6): the core only knows strom/<m>/bk/<n>, so a row
// written or read as erz/<m>/bk/<n> would be refused (unbekannter_regler) or never be seen in the kern mirror. Console channels are their own rows.
export const bkKernZeile = (kanal: string, n: number): string => {
  const strom = stromVonKanal(kanal);
  return `${strom !== null ? `strom/${strom}` : kanal}/bk/${n}`;
};

export const bkKanalVon = (kanal: string): BkKanalDef | null => BK_KANAELE.find((d) => d.kanal === kanal) ?? null;
export const bkDefVonId = (id: string): BkKanalDef | null => BK_KANAELE.find((d) => d.id === id) ?? null;

const istObjekt = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const anfangGueltig = (a: unknown): boolean => Array.isArray(a) && a.length > 0 && new Set(a).size === a.length
  && a.every((n) => Number.isInteger(n) && n >= 1 && n <= BK_REGLER_ZAHL);
const ANFANG_TEXT = `distinct knob numbers 1..${BK_REGLER_ZAHL} expected`;
const reglerFehler = (r: unknown, wo: string): string | null => {
  if (!Array.isArray(r) || r.length < BK_REGLER_MIN || r.length > BK_REGLER_ZAHL) return `${wo}: ${BK_REGLER_MIN}..${BK_REGLER_ZAHL} numbers expected`;
  for (let i = 0; i < r.length; i++) {
    if (typeof r[i] !== 'number' || !Number.isFinite(r[i]) || r[i] < 0 || r[i] > 1) return `${wo}[${i}]: number 0..1 expected`;
  }
  return null;
};

// The graph's start position per knob (`vorgabe`, index 0 = knob 1) by graph name; null when the graph is unknown. The storage layer
// and the commands get it by injection (this file stays a leaf, graphs.ts imports it); the page server wires graphs.ts `vorgabenVon`.
// ONE source for fill and trim: trimming against 0.5 while filling with a `vorgabe` would lose a stored 0.5 on a knob whose start is 0.
export type VorgabenQuelle = (graph: string) => readonly number[] | null;
let vorgabenQuelle: VorgabenQuelle = () => null;
export const setzeVorgabenQuelle = (f: VorgabenQuelle | null): void => { vorgabenQuelle = f ?? (() => null); };
export const vorgabenVonGraph = (graph: string): readonly number[] | null => vorgabenQuelle(graph);

// Where a graph STARTS (the panel default per knob, else the graph's `vorgabe`, else 0.5; graph_startwerte.ts, wired by the project session).
// Not the fill and trim source above: that one says what a STORED array means and must not move under a stored project.
// This one is asked when a stage or device is created.
let startwerteQuelle: VorgabenQuelle = () => null;
export const setzeStartwerteQuelle = (f: VorgabenQuelle | null): void => { startwerteQuelle = f ?? (() => null); };
export const startwerteVonGraph = (graph: string): readonly number[] | null => startwerteQuelle(graph);
// Sets the knobs of a NEW stage or device to the start values of its graph: every knob of `werte` (a {k<n>: value} map) that the caller did not
// give in `gegeben` and whose start differs from `neutral` (the fill of the stage itself: 0.5 for an insert stage, the graph's `vorgabe` for a device).
// A value the caller gives wins. Without a source nothing changes.
export const bkStartwerteSetzen = (
  werte: Record<string, number>, gegeben: Record<string, unknown> | undefined, graph: string, neutral: readonly number[] | null = null,
): void => {
  const start = startwerteVonGraph(graph);
  if (!start) return;
  for (let i = 0; i < BK_REGLER_ZAHL; i++) {
    const k = `k${i + 1}`, w = start[i];
    if (gegeben?.[k] !== undefined || typeof w !== 'number' || !Number.isFinite(w)) continue;
    if (w !== (neutral?.[i] ?? BK_VORGABE_WERT)) werte[k] = w;
  }
};

const vorgabeAn = (v: readonly number[] | null | undefined, i: number): number => {
  const w = v?.[i];
  return typeof w === 'number' && Number.isFinite(w) ? w : BK_VORGABE_WERT;
};
// Reading: pads a stored `regler` array (8..64 numbers, an old project holds 8 or 32) to 64 with the graph's `vorgabe` per knob
// (0.5 where `v` is null, i.e. the graph file is unknown, or has no entry).
export const bkReglerAuffuellen = (r: readonly number[], v: readonly number[] | null = null): number[] => {
  const aus = r.slice(0, BK_REGLER_ZAHL);
  while (aus.length < BK_REGLER_ZAHL) aus.push(vorgabeAn(v, aus.length));
  return aus;
};
// Writing: with the graph's `vorgabe` list, pad to 64 and cut trailing values equal to the same `vorgabe` down to BK_REGLER_MIN. A project that
// does not touch a knob beyond 8 is written with exactly 8 numbers and stays readable by builds from before the 32-knob limit.
// Without a list (graph file unknown, renamed, half written) the array is NOT cut: it may have been stored against a `vorgabe` list, and cutting
// against 0.5 would lose values (stored 0.5 on a knob whose start is 0 reads back as 0 once the graph is there). It is kept as stored, at least 8 numbers.
export const bkReglerKanonisch = (r: readonly number[], v: readonly number[] | null = null): number[] => {
  if (v === null) {
    const roh = r.slice(0, BK_REGLER_ZAHL);
    while (roh.length < BK_REGLER_MIN) roh.push(BK_VORGABE_WERT);
    return roh;
  }
  const aus = bkReglerAuffuellen(r, v);
  while (aus.length > BK_REGLER_MIN && aus[aus.length - 1] === vorgabeAn(v, aus.length - 1)) aus.pop();
  return aus;
};

// Stored `werte` of a bk insert stage: an old project holds k1..k8 only. k9..k64 are optional in the file, read as 0.5 and not
// written while they are 0.5 (effect graphs carry no `vorgabe`, Task 8 pins that), so a project that never touches them stays readable by older builds.
export const BK_INSERT_OPTIONAL: readonly string[] = Array.from({ length: BK_REGLER_ZAHL - BK_REGLER_MIN }, (_, i) => `k${BK_REGLER_MIN + 1 + i}`);
export const bkInsertAuffuellen = (werte: Record<string, number>): void => {
  for (const k of BK_INSERT_OPTIONAL) if (!(k in werte)) werte[k] = BK_VORGABE_WERT;
};
export const bkInsertKanonisch = (werte: Record<string, number>): void => {
  for (const k of BK_INSERT_OPTIONAL) if (werte[k] === BK_VORGABE_WERT) delete werte[k];
};

// File validation of Projekt.baukasten (the caller checks that the key is present).
export function pruefeBkListe(x: unknown): { wo: string; text: string } | null {
  if (!Array.isArray(x) || x.length < 1) return { wo: 'baukasten', text: 'non-empty list expected (absent when nothing is saved)' };
  if (x.length > BK_KANAELE.length) return { wo: 'baukasten', text: `at most ${BK_KANAELE.length} entries` };
  const ids = new Set<string>();
  for (let i = 0; i < x.length; i++) {
    const wo = `baukasten[${i}]`, e = x[i];
    if (!istObjekt(e)) return { wo, text: 'object expected' };
    const kette = typeof e.id === 'string' && bkDefVonId(e.id)?.strip !== undefined;
    const felder = ['id', 'graph', 'regler', 'sha256', 'anfang', ...(kette ? ['on', 'mix', 'order'] : [])];
    for (const k of Object.keys(e)) if (!felder.includes(k)) return { wo: `${wo}.${k}`, text: 'unknown field' };
    const kf = kettenFehler(e);
    if (kf) return { wo: `${wo}.${kf.wo}`, text: kf.text };
    for (const k of ['id', 'graph', 'regler']) if (!(k in e)) return { wo: `${wo}.${k}`, text: 'missing' };
    if (typeof e.id !== 'string' || !bkDefVonId(e.id)) return { wo: `${wo}.id`, text: `one of ${BK_KANAELE.map((d) => d.id).join(', ')} expected` };
    if (ids.has(e.id)) return { wo: `${wo}.id`, text: `duplicate (${e.id})` };
    ids.add(e.id);
    if (typeof e.graph !== 'string' || !BK_GRAPH_NAME.test(e.graph)) return { wo: `${wo}.graph`, text: 'graph name (a-z 0-9 _ -, 1..32) expected' };
    const rf = reglerFehler(e.regler, `${wo}.regler`);
    if (rf) return { wo: `${wo}.regler`, text: rf };
    if ('anfang' in e && !anfangGueltig(e.anfang)) return { wo: `${wo}.anfang`, text: ANFANG_TEXT };
    if ('sha256' in e && (typeof e.sha256 !== 'string' || !SHA.test(e.sha256))) return { wo: `${wo}.sha256`, text: '64 lower-case hex characters expected' };
  }
  return null;
}

// Command bk_setzen {kanal, graph | null, regler?, sha256?, anfang?} on the current list. Returns a NEW list, never mutates.
// graph null removes the entry; regler omitted keeps the old values of the same channel, else the graph's `vorgabe` throughout (0.5 for an unknown graph);
// the stored array is canonical (bkReglerKanonisch);
// sha256 and anfang omitted are kept only when the graph name is unchanged.
export function bkSetzen(liste: readonly BkKanal[] | undefined, a: Record<string, unknown>): { liste: BkKanal[] } | { grund: string; text: string } {
  const ab = (grund: string, text: string) => ({ grund, text });
  const known = ['befehl', 'kanal', 'graph', 'regler', 'sha256', 'anfang', 'on', 'mix', 'order'];
  for (const k of Object.keys(a)) if (!known.includes(k)) return ab('argument_unbekannt', k);
  const def = typeof a.kanal === 'string' ? bkKanalVon(a.kanal) : null;
  if (!def) return ab('argument_ungueltig', `kanal: one of ${BK_KANAELE.map((d) => d.kanal).join(', ')} expected`);
  for (const k of def.strip === undefined ? ['on', 'mix', 'order'] : []) {
    if (a[k] !== undefined) return ab('argument_unbekannt', `${k}: only for a slot of an effect chain`);
  }
  const kf = kettenFehler(a);
  if (kf) return ab('argument_ungueltig', `${kf.wo}: ${kf.text}`);
  const alt = (liste ?? []).find((e) => e.id === def.id);
  const rest = (liste ?? []).filter((e) => e.id !== def.id);
  if (a.graph === null) {
    if (!alt) return ab('argument_ungueltig', `graph: nothing saved for ${def.kanal}`);
    return { liste: rest };
  }
  if (typeof a.graph !== 'string' || !BK_GRAPH_NAME.test(a.graph)) return ab('argument_ungueltig', 'graph: graph name (a-z 0-9 _ -, 1..32) or null expected');
  if (a.regler !== undefined) { const f = reglerFehler(a.regler, 'regler'); if (f) return ab('argument_ungueltig', f); }
  if (a.sha256 !== undefined && (typeof a.sha256 !== 'string' || !SHA.test(a.sha256))) {
    return ab('argument_ungueltig', 'sha256: 64 lower-case hex characters expected');
  }
  if (a.anfang !== undefined && !anfangGueltig(a.anfang)) return ab('argument_ungueltig', `anfang: ${ANFANG_TEXT}`);
  // omitted `regler`: the old values were cut against the OLD graph's list, so on a graph change they are filled with that list, not the new one
  // (a new graph without a list does not cut, so the stored array stays as it is)
  const neueListe = vorgabenQuelle(a.graph);
  const altRegler = !alt ? [] : alt.graph === a.graph || neueListe === null ? alt.regler : bkReglerAuffuellen(alt.regler, vorgabenQuelle(alt.graph));
  const neu: BkKanal = {
    id: def.id, graph: a.graph,
    regler: bkReglerKanonisch(a.regler !== undefined ? (a.regler as number[]) : altRegler, neueListe),
  };
  const sha = a.sha256 !== undefined ? (a.sha256 as string) : alt && alt.graph === a.graph ? alt.sha256 : undefined;
  if (sha !== undefined) neu.sha256 = sha;
  const anfang = a.anfang !== undefined ? (a.anfang as number[]) : alt && alt.graph === a.graph ? alt.anfang : undefined;
  if (anfang !== undefined) neu.anfang = [...anfang];
  Object.assign(neu, bkKettenFelder({ on: a.on ?? alt?.on, mix: a.mix ?? alt?.mix, order: a.order ?? alt?.order }));
  const aus = [...rest, neu];
  aus.sort((x, y) => BK_KANAELE.findIndex((d) => d.id === x.id) - BK_KANAELE.findIndex((d) => d.id === y.id));   // table order, stable files
  return { liste: aus };
}
