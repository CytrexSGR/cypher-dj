// What the modulation view of a Baukasten track may pick from, for one graph: the possible sources, the modulatable targets (the engine's table, ZIELE of
// modular_dsp/src/modmatrix.rs, kept as data in instruments/modular_dsp/modulation_katalog.json and pinned to the Rust source by a test) and which knob of the
// graph feeds which target port (so the page can show "Cutoff" instead of "f_lp.cutoff"). Pure but for the one JSON read; the engine stays the last word.
import fs from 'node:fs';
import path from 'node:path';
import { GRAPH_NAME, graphenOrdner } from './graphs.ts';
import type { ModAntwort } from './modulation.ts';

export interface ZielDef { art: string; port: string; einheit: 'Halbton' | 'Oktave' | 'Linear' | 'Db'; bereich: number; lo: number; hi: number; audio: boolean; szene: boolean }
interface Tabelle { bipolar: string[]; takt_quelle: TaktQuelle; quellen_arten: Record<string, string[]>; ziele: ZielDef[] }
/** The bar-locked source `takt:<beats>[:form]`: no block, the phase comes from the host beat; the picker builds the id from beats and a form. */
export interface TaktQuelle { formen: string[]; beats_max: number; bipolar: boolean }
export interface KatalogQuelle { id: string; gruppe: 'note' | 'knopf' | 'block'; knoten?: string; art?: string; nr?: number; bipolar: boolean }
export interface KatalogZiel extends ZielDef { id: string; knoten: string; knopf: number | null }
export interface Katalog { name: string; quellen: KatalogQuelle[]; takt_quelle: TaktQuelle; ziele: KatalogZiel[]; knoepfe: Record<string, { name: string; knoten: string }> }

let tabelle: Tabelle | null = null;
const lade = (): Tabelle => (tabelle ??= JSON.parse(fs.readFileSync(new URL('../instruments/modular_dsp/modulation_katalog.json', import.meta.url), 'utf8')) as Tabelle);

interface Knoten { id?: unknown; art?: unknown; nr?: unknown }
interface Kante { von?: unknown; nach?: unknown }

/** The catalog of a parsed graph (pure). A target is a block input the engine can modulate; `knopf` is the number of the knob (regler block `nr`) whose output feeds it
 *  by an edge, else null. A source is note.velocity/gate/hz, every knob of the graph as regler:k<nr>, and the outputs of the control blocks (lfo, adsr, chaos, ...). */
export function katalogVon(name: string, g: { knoten?: unknown; kanten?: unknown; regler_namen?: unknown }): Katalog {
  const t = lade();
  const knoten = (Array.isArray(g.knoten) ? g.knoten : []).filter((k): k is Knoten => typeof k === 'object' && k !== null);
  const kanten = (Array.isArray(g.kanten) ? g.kanten : []).filter((k): k is Kante => typeof k === 'object' && k !== null);
  const namen = (typeof g.regler_namen === 'object' && g.regler_namen !== null ? g.regler_namen : {}) as Record<string, unknown>;
  const reglerNr = new Map<string, number>();   // node id -> knob number
  for (const k of knoten) if (k.art === 'regler' && typeof k.id === 'string' && typeof k.nr === 'number' && Number.isInteger(k.nr)) reglerNr.set(k.id, k.nr);
  const knoepfe: Katalog['knoepfe'] = {};
  for (const [id, nr] of reglerNr) if (!knoepfe[nr]) knoepfe[nr] = { name: typeof namen[nr] === 'string' && namen[nr] !== '' ? String(namen[nr]) : id, knoten: id };
  const speist = new Map<string, number>();   // 'block.port' -> knob number
  for (const e of kanten) {
    if (typeof e.von !== 'string' || typeof e.nach !== 'string') continue;
    const [vk, vp] = e.von.split('.');
    const nr = reglerNr.get(vk);
    if (nr !== undefined && vp === 'aus' && !speist.has(e.nach)) speist.set(e.nach, nr);
  }
  const ziele: KatalogZiel[] = [];
  for (const k of knoten) {
    if (typeof k.id !== 'string' || typeof k.art !== 'string') continue;
    for (const d of t.ziele) if (d.art === k.art) { const id = `${k.id}.${d.port}`; ziele.push({ ...d, id, knoten: k.id, knopf: speist.get(id) ?? null }); }
  }
  const quellen: KatalogQuelle[] = ['note.velocity', 'note.gate', 'note.hz'].map((id) => ({ id, gruppe: 'note' as const, bipolar: id === 'note.hz' }));
  for (const nr of [...new Set(reglerNr.values())].sort((a, b) => a - b)) quellen.push({ id: `regler:k${nr}`, gruppe: 'knopf', nr, bipolar: false });
  for (const k of knoten) {
    if (typeof k.id !== 'string' || typeof k.art !== 'string') continue;
    for (const p of t.quellen_arten[k.art] ?? []) quellen.push({ id: `${k.id}.${p}`, gruppe: 'block', knoten: k.id, art: k.art, bipolar: t.bipolar.includes(k.art) });
  }
  return { name, quellen, takt_quelle: t.takt_quelle, ziele, knoepfe };
}

/** GET /graphen/modulation_katalog?name=<graph>: the catalog of a graph file in the graph folder. */
export function liesKatalog(name: string, ordner: string = graphenOrdner()): ModAntwort {
  if (!GRAPH_NAME.test(name)) return { code: 400, j: { fehler: 'argument_ungueltig', text: 'name must match [a-z0-9_-]{1,32}' } };
  let g: unknown;
  try { g = JSON.parse(fs.readFileSync(path.join(ordner, `${name}.json`), 'utf8')); } catch { return { code: 404, j: { fehler: 'unbekannt', text: `no usable graph "${name}" in the graph folder` } }; }
  if (typeof g !== 'object' || g === null || !Array.isArray((g as { knoten?: unknown }).knoten)) return { code: 404, j: { fehler: 'unbekannt', text: `no usable graph "${name}" in the graph folder` } };
  return { code: 200, j: { ...katalogVon(name, g as Record<string, unknown>) } };
}
