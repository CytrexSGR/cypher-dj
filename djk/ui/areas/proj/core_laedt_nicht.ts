// The core refuses a whole playback (load receipt 6, e.g. `format`) when one thing in it cannot be built, and its receipt carries no reason text (the
// reason is only in the core's journal). This file turns such a receipt into what the answers of proj_aendern, proj_lage and proj_transport carry:
// the revision that was not loaded, the receipt, and, where the page server can tell, the likely cause: a sample file a graph names that is gone from
// the graph folder (the same check the commands do, graphDateiFehlt).
import { alleInserts, type Projekt } from '../../project/model.ts';
import { graphDateiFehlt } from '../../graphs.ts';

export interface Ursache { spur_id: string; spur: string; graph: string; datei: string }
export interface LadeAblehnung { nr: number; slug?: string; status: number; grund: string; ursachen: Ursache[] }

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

/** The tracks and inserts of the project whose Baukasten graph names a sample file that is not in the graph folder (`fehlt` = the lookup). */
export function ursachenVon(p: Projekt, fehlt: (graph: string) => string[] = (g) => graphDateiFehlt(g)): Ursache[] {
  const aus: Ursache[] = [];
  const merke = (id: string, name: string, graph: string): void => { for (const datei of fehlt(graph)) aus.push({ spur_id: id, spur: name, graph, datei }); };
  for (const s of p.spuren) if (s.geraet?.art === 'intern' && s.geraet.name === 'bk') merke(s.id, s.name, s.geraet.graph);
  for (const x of alleInserts(p)) if (x.insert.art === 'bk' && x.insert.graph) merke(x.strangId, `insert ${x.insert.id}`, x.insert.graph);
  return aus;
}

export function ladeAblehnungText(a: LadeAblehnung): string {
  const kopf = `the core did not load revision ${a.nr} (receipt ${a.status} ${a.grund}): it plays the last revision it loaded, or nothing`;
  if (a.ursachen.length === 0) return BENANNT.has(a.grund) ? kopf : `${kopf}; the reason is only in the core journal`;
  const wer = a.ursachen.map((u) => `track ${u.spur_id} (${u.spur}) plays graph ${u.graph} whose sample file ${u.datei} is not in the graph folder (samples/)`);
  return `${kopf}; likely cause: ${wer.join('; ')}`;
}

/** The fields the answers carry (proj_lage kern.nicht_geladen, the transport answer, the hint of proj_aendern). */
export function ladeAblehnungFelder(a: LadeAblehnung): Record<string, unknown> {
  return { rev_nicht_geladen: a.nr, status: a.status, kern_grund: a.grund, ...(a.ursachen.length ? { ursachen: a.ursachen } : {}), text: ladeAblehnungText(a) };
}
