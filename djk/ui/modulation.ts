// Modulation matrix of a Baukasten graph (format baukasten/3), seen from the page server: read the `modulation` slots of a graph
// file in the graph folder and write a new list back. The engine (instruments/modular_dsp, modmatrix.rs) checks a graph completely
// when the kern loads it (ports, scene rules, audio-rate targets); this repeats only what a file needs to be a sane slot list, so a
// wrong request is refused here with the slot number and the field instead of failing at the next `graph` load.
import fs from 'node:fs';
import path from 'node:path';
import { schreibeAtomar } from './atomar.ts';
import { REPO } from './paths.ts';
import { GRAPH_NAME, graphenOrdner } from './graphs.ts';
import { MOD_MAX_SLOTS, MOD_REGLER, MOD_FORMAT, modulationFehler, type ModSlot } from './modulation_slots.ts';
export { MOD_MAX_SLOTS, MOD_REGLER, MOD_FORMAT, modulationFehler, type ModSlot };

export interface ModSicht { name: string; format: string; slots: (ModSlot & { mod_id: number })[] }
export type ModAntwort = { code: number; j: Record<string, unknown> };

const nein = (code: number, fehler: string, text: string): ModAntwort => ({ code, j: { fehler, text } });

function lies(name: string, ordner: string): { g: Record<string, unknown> } | ModAntwort {
  if (!GRAPH_NAME.test(name)) return nein(400, 'argument_ungueltig', 'name must match [a-z0-9_-]{1,32}');
  let g: unknown;
  try { g = JSON.parse(fs.readFileSync(path.join(ordner, `${name}.json`), 'utf8')); } catch { return nein(404, 'unbekannt', `no usable graph "${name}" in the graph folder`); }
  if (typeof g !== 'object' || g === null || Array.isArray(g) || !Array.isArray((g as { knoten?: unknown }).knoten)) return nein(404, 'unbekannt', `no usable graph "${name}" in the graph folder`);
  return { g: g as Record<string, unknown> };
}

/** The node ids of the graph `name` (the blocks a slot may name), or null when the graph is not in the folder / not readable. */
export function graphKnotenIds(name: string, ordner: string = graphenOrdner()): ReadonlySet<string> | null {
  const r = lies(name, ordner);
  if ('code' in r) return null;
  return new Set((r.g.knoten as unknown[]).map((k) => (typeof k === 'object' && k !== null ? String((k as { id?: unknown }).id) : '')));
}

/** The slots of the graph `name`, each with `mod_id` (1-based position in the list, the handle of the hand tool). */
export function liesModulation(name: string, ordner: string = graphenOrdner()): ModAntwort {
  const r = lies(name, ordner);
  if ('code' in r) return r;
  const roh = r.g.modulation;
  const slots = (Array.isArray(roh) ? roh : []) as ModSlot[];
  const sicht: ModSicht = { name, format: String(r.g.format ?? ''), slots: slots.map((s, i) => ({ mod_id: i + 1, ...s })) };
  return { code: 200, j: { ...sicht } };
}

/** True for the graphs a studio start installs over the graph folder (start/djk-start 2b2 the device register, 2b3 the recipes): a change to such a
 *  file is gone at the next start, without a backup. */
export function istWerksGraph(name: string): boolean {
  const dsp = path.join(REPO, 'djk', 'instruments', 'modular_dsp');
  const json = (datei: string): unknown => { try { return JSON.parse(fs.readFileSync(path.join(dsp, datei), 'utf8')); } catch { return null; } };
  const register = json('geraete.json') as { name?: string; art?: string }[] | null;
  if (register?.some((e) => e.art === 'bk' && e.name === name) && fs.existsSync(path.join(dsp, 'demos', `${name}.json`))) return true;
  const rezepte = json(path.join('demos', 'recipes', 'MANIFEST.json')) as { patches?: { datei?: string }[] } | null;
  return rezepte?.patches?.some((p) => p.datei === `${name}.json`) === true;
}

/**
 * Replace the `modulation` list of the graph `name` with `slots` (an empty list removes it and, when the graph is baukasten/3, leaves the
 * format as it is). `als` writes the result as a new graph of that name and never touches the original (refused when it exists); without
 * `als` the file of `name` is replaced. A non-empty list makes the graph format baukasten/3. The write is atomic (temporary file, rename).
 * A shipped graph (istWerksGraph) is never the target: 409 werks_graph.
 */
export function schreibeModulation(name: string, slots: unknown, als: string | undefined, ordner: string = graphenOrdner()): ModAntwort {
  const r = lies(name, ordner);
  if ('code' in r) return r;
  const g = r.g;
  const ids = new Set((g.knoten as unknown[]).map((k) => (typeof k === 'object' && k !== null ? String((k as { id?: unknown }).id) : '')));
  const f = modulationFehler(slots, ids);
  if (f !== null) return nein(400, 'argument_ungueltig', f);
  const ziel = als ?? name;
  if (!GRAPH_NAME.test(ziel)) return nein(400, 'argument_ungueltig', 'als must match [a-z0-9_-]{1,32}');
  if (istWerksGraph(ziel)) return nein(409, 'werks_graph', `${ziel} ships with the studio: the next start would put the shipped file back. Give als = <a new name> to save a copy, then load the copy with graph`);
  const datei = path.join(ordner, `${ziel}.json`);
  if (als !== undefined && fs.existsSync(datei)) return nein(409, 'existiert', `a graph "${als}" exists already; pick another name or leave als out to replace "${name}"`);
  const liste = slots as ModSlot[];
  const neu: Record<string, unknown> = { ...g };
  if (als !== undefined) neu.name = als;
  if (liste.length > 0) { neu.format = MOD_FORMAT; neu.modulation = liste; } else delete neu.modulation;
  try { schreibeAtomar(datei, `${JSON.stringify(neu, null, 1)}\n`, { endung: 'tmp', schema: 'endung-pid', mkdir: false, aufraeumen: true }); } catch (e) {
    return nein(500, 'schreiben_gescheitert', e instanceof Error ? e.message : String(e));
  }
  return { code: 200, j: { name: ziel, format: String(neu.format ?? ''), anzahl: liste.length, ...(als !== undefined ? { kopie_von: name } : {}) } };
}
