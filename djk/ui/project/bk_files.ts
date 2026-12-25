// What the offline render of a Baukasten project cannot play, found before a round starts instead of after a failed render (FIND SOUND).
// Both come back from the renderer only as "the render could not load or play the arrangement" (rc 4); the real cause is in its stderr:
//  - a graph node that reads a file (`datei`: an impulse response, a sample table) needs it in <graph folder>/samples/, the sample root of the
//    graph loader (core arr_audio_cache.cpp bk_hole). A test instance has its own graph folder and may lack the file.
//  - a workbench module that holds a machine is translated with `maschine` and `mzellen` members in a playback below cypherdj-arr/4, which the
//    renderer refuses (zellen_ungueltig). Since the machine offline render a module with an RB-338 or TAKT-16 is a /4 playback and renders
//    (nichtRenderbareMaschinen); only a machine track on another device is still refused.
import fs from 'node:fs';
import path from 'node:path';
import type { Projekt } from './model_types.ts';
import { startKette } from './machine_render.ts';
import { graphTitel } from '../graphs.ts';

const istObjekt = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/** The names of the Baukasten graphs a project plays: instrument tracks (`geraet`) and insert stages (`art` bk), anywhere in the project. */
export function bkGraphen(p: Projekt): string[] {
  const aus = new Set<string>();
  const geh = (x: unknown): void => {
    if (Array.isArray(x)) { for (const v of x) geh(v); return; }
    if (!istObjekt(x)) return;
    if (typeof x.graph === 'string' && (x.art === 'bk' || (x.art === 'intern' && x.name === 'bk'))) aus.add(x.graph);
    for (const v of Object.values(x)) geh(v);
  };
  geh(p);
  return [...aus];
}

function dateiNamen(x: unknown, aus: Set<string>): void {
  if (Array.isArray(x)) { for (const v of x) dateiNamen(v, aus); return; }
  if (!istObjekt(x)) return;
  for (const [k, v] of Object.entries(x)) if (k === 'datei' && typeof v === 'string' && v !== '') aus.add(v); else dateiNamen(v, aus);
}

/** The files of the graphs of `p` that the graph loader would read from `<ordner>/samples` and does not find; empty when all are there. A graph file
 *  that cannot be read is left to the loader (its message is a different one). */
export function fehlendeProben(p: Projekt, ordner: string): { graph: string; datei: string }[] {
  const fehlt: { graph: string; datei: string }[] = [];
  for (const graph of bkGraphen(p)) {
    let g: unknown;
    try { g = JSON.parse(fs.readFileSync(path.join(ordner, `${graph}.json`), 'utf8')); } catch { continue; }
    const dateien = new Set<string>();
    dateiNamen(g, dateien);
    for (const datei of dateien) if (!fs.existsSync(path.join(ordner, 'samples', datei))) fehlt.push({ graph, datei });
  }
  return fehlt;
}

/** The sentence for the detail of `probe_datei_fehlt`: which files are missing, for which graph, and where they are looked for. */
export function probenSatz(fehlt: readonly { graph: string; datei: string }[], ordner: string): string {
  const liste = fehlt.slice(0, 3).map((f) => `${f.datei} (graph ${graphTitel(f.graph, ordner)})`).join(', ');
  return `${fehlt.length > 3 ? `${liste} and ${fehlt.length - 3} more` : liste} not found in ${path.join(ordner, 'samples')}`;
}

/** The tracks of a workbench module that belong to a machine; the offline render cannot play them. Empty for a project that is no module. */
export function maschinenSpuren(p: Projekt): string[] {
  if (p.werkbank === undefined || p.live === true) return [];
  const maschinen = new Set((p.gruppen ?? []).filter((g) => g.maschine !== undefined).map((g) => g.id));
  return p.spuren.filter((s) => s.mzellen !== undefined && s.ausgang !== undefined && maschinen.has(s.ausgang.id)).map((s) => s.name);
}

/**
 * The machine tracks of a module that the offline render still cannot play (machine offline render, spec R2): `maschinenSpuren(p)` when the module has machine
 * tracks but no launch data (`startKette` is null), or a machine track runs a device other than rb338 / bk; otherwise empty.
 */
export function nichtRenderbareMaschinen(p: Projekt): string[] {
  const alle = maschinenSpuren(p);
  if (alle.length === 0) return [];
  if (startKette(p) === null) return alle;
  const maschinen = new Set((p.gruppen ?? []).filter((g) => g.maschine !== undefined).map((g) => g.id));
  const fremd = p.spuren.some((s) => s.mzellen !== undefined && s.ausgang !== undefined && maschinen.has(s.ausgang.id)
    && !['rb338', 'bk'].includes((s.geraet as { name?: string } | undefined)?.name ?? ''));
  return fremd ? alle : [];
}
