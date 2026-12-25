// The core refuses a whole playback (load receipt 6, e.g. `format`) when one thing in it cannot be built, and its receipt carries no reason text (the
// reason is only in the core's journal). This file turns such a receipt into what the answers of proj_aendern, proj_lage and proj_transport carry:
// the revision that was not loaded, the receipt, and, where the page server can tell, the likely cause: a sample file a graph names that is gone from
// the graph folder (the same check the commands do, graphDateiFehlt), a kit whose folder has no readable kit.json any more, or a sound file of a kit
// that is gone.
import fs from 'node:fs';
import path from 'node:path';
import { alleInserts, glieder, type Projekt } from '../../project/model.ts';
import { graphDateiFehlt, graphTitel } from '../../graphs.ts';
import { kitsOrdnerVorgabe } from '../../paths.ts';
import { leseKit } from './kits.ts';

export type Ursache = { spur_id: string; spur: string; graph: string; datei: string } | { spur_id: string; spur: string; kit: string; datei?: string };
/** `silent`: the core was given an empty playback, because what it held belongs to another project. */
export interface LadeAblehnung { nr: number; slug?: string; status: number; grund: string; ursachen: Ursache[]; silent?: true }

/** The remembered refusal, but only while it still holds: same project, same revision as the project's playback, and the core does not report that
 *  very revision as loaded (any load path, a restart or a corrected file that the core accepted since, makes the note stale). */
export function geltendeAblehnung(
  a: LadeAblehnung | null, slug: string | undefined, wiedergabeRev: number, geladenNr: number | null | undefined,
): LadeAblehnung | null {
  if (!a || a.nr !== wiedergabeRev || (a.slug !== undefined && a.slug !== slug) || geladenNr === a.nr) return null;
  return a;
}
// Reasons the core's load receipt itself names (net_arr.cpp); every other refusal has its reason only in the core journal.
const BENANNT = new Set(['ki_gestoppt', 'datei_fehlt', 'ausserhalb_bereich']);

/** What keeps the core from reading a kit (kit.cpp): true = no readable kit.json; a name = that sound file is gone or not as long as kit.json says. */
export function kitFault(kit: string, dir = path.join(kitsOrdnerVorgabe(), kit)): string | boolean {
  if (leseKit(dir) === null) return true;
  const { klaenge } = JSON.parse(fs.readFileSync(path.join(dir, 'kit.json'), 'utf8')) as { klaenge: { datei?: unknown; frames?: unknown }[] };
  for (const { datei, frames } of klaenge) {
    if (typeof datei !== 'string' || typeof frames !== 'number') continue;
    try { if (fs.statSync(path.join(dir, datei)).size === frames * 8) continue; } catch { /* gone */ }
    return datei;
  }
  return false;
}

/** The tracks and inserts of the project whose Baukasten graph names a sample file that is not in the graph folder (`fehlt` = the lookup), and the
 *  tracks whose kit the core cannot read (`kaputt` = the lookup). */
export function ursachenVon(p: Projekt, fehlt: (graph: string) => string[] = (g) => graphDateiFehlt(g),
  kaputt: (kit: string) => string | boolean = kitFault): Ursache[] {
  const aus: Ursache[] = [];
  const merke = (id: string, name: string, graph: string): void => { for (const datei of fehlt(graph)) aus.push({ spur_id: id, spur: name, graph, datei }); };
  for (const s of p.spuren) if (s.geraet?.art === 'intern' && s.geraet.name === 'bk') merke(s.id, s.name, s.geraet.graph);
  for (const s of p.spuren) {
    for (const g of s.geraet?.art === 'rack' ? glieder(s).map((m) => m.geraet) : [s.geraet]) {
      const fault = g?.art === 'intern' && g.name === 'kit' && kaputt(g.kit);
      if (fault) aus.push({ spur_id: s.id, spur: s.name, kit: (g as { kit: string }).kit, ...(typeof fault === 'string' ? { datei: fault } : {}) });
    }
  }
  for (const x of alleInserts(p)) if (x.insert.art === 'bk' && x.insert.graph) merke(x.strangId, `insert ${x.insert.id}`, x.insert.graph);
  return aus;
}

export function ladeAblehnungText(a: LadeAblehnung): string {
  const kopf = `the core did not load revision ${a.nr} (receipt ${a.status} ${a.grund}): ${a.silent ? 'it plays silence'
    : 'it plays the last revision it loaded, or nothing'}`;
  if (a.ursachen.length === 0) return BENANNT.has(a.grund) ? kopf : `${kopf}; the reason is only in the core journal`;
  const wer = a.ursachen.map((u) => 'kit' in u
    ? `track ${u.spur_id} (${u.spur}) plays kit ${u.kit}, whose ${u.datei ? `sound file ${u.datei} is missing or damaged` : 'folder has no readable kit.json'}`
    : `track ${u.spur_id} (${u.spur}) plays graph ${graphTitel(u.graph)} whose sample file ${u.datei} is not in the graph folder (samples/)`);
  return `${kopf}; likely cause: ${wer.join('; ')}`;
}

/** The fields the answers carry (proj_lage kern.nicht_geladen, the transport answer, the hint of proj_aendern). */
export function ladeAblehnungFelder(a: LadeAblehnung): Record<string, unknown> {
  return { rev_nicht_geladen: a.nr, status: a.status, kern_grund: a.grund, ...(a.ursachen.length ? { ursachen: a.ursachen } : {}),
    ...(a.silent ? { silent: true } : {}), text: ladeAblehnungText(a) };
}
