// TAKT voice S1 T3: the derived graph `tk-<cut id>` per library sample. A copy of the base graph `takt-stimme` (note, 45 regler, ONE `takt` node, ausgang)
// whose `takt` node reads the cut audio `smp-<cut id>.f32` (written by legeSchnitt into `<graph folder>/samples/`) and carries the slice table of the cut
// (`grenzen`). The panel is the base panel with the graph and title replaced. Note 60 plays the sample at its original rate (`grund` stays as it is).
// The base is always the repo's light graph (P.beispiele), never a copy in the graph folder: the live folder may still hold the old 321-node graph.
// `erneuereTaktGraphen` rewrites old-shape graphs (five sampler nodes) onto that base; it is run by the deploy step, see tool/takt_erneuern.ts.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { graphenOrdner } from '../graphs.ts';
import { pfadeVon } from '../devices_parameter.ts';
import { pruefeBkSchreiben } from './bk_schutz.ts';
import { geraetName } from './device.ts';
import { SchnittFehler } from './schnitt.ts';
import type { Ordner, Schnitt } from './schnitt.ts';

export const TAKT_BASIS = 'takt-stimme';
export const taktName = (cutId: string): string => `tk-${cutId}`;
/** Five sampler nodes read the same file: longer than 30 s is refused. */
export const TAKT_FRAMES_MAX = 1_440_000;
const TITEL_MAX = 40;

type Knoten = Record<string, unknown> & { id?: string; art?: string };

/** Sets sample file and slice table on the `takt` node of a copy of the base. Throws SchnittFehler 422 `format_falsch` when the base has no `takt` node. */
function takteBasis(basis: Record<string, unknown>, datei: string, grenzen: number[]): Record<string, unknown> & { knoten: Knoten[] } {
  const g = JSON.parse(JSON.stringify(basis)) as Record<string, unknown> & { knoten?: Knoten[] };
  const takt = (Array.isArray(g.knoten) ? g.knoten : []).find((k) => k?.art === 'takt');
  if (!takt) throw new SchnittFehler(422, 'format_falsch', `the base graph ${TAKT_BASIS} has no node of art takt`);
  takt.datei = datei;
  takt.grenzen = [...grenzen];
  return g as Record<string, unknown> & { knoten: Knoten[] };
}

/** Pure. The graph `tk-<id>` from the base graph (deep copy). Throws SchnittFehler 422 `format_falsch` without a `takt` node, or for a cut over 30 s. */
export function taktGraph(basis: Record<string, unknown>, s: Schnitt): Record<string, unknown> {
  if (s.frames > TAKT_FRAMES_MAX) throw new SchnittFehler(422, 'format_falsch', `cut ${s.id} has ${s.frames} frames, the TAKT voice takes at most ${TAKT_FRAMES_MAX} (30 s)`);
  const g = takteBasis(basis, `${geraetName(s.id)}.f32`, s.grenzen);
  g.name = taktName(s.id);
  return g;
}

/** Pure. The panel `tk-<id>`: the base panel with `geraet.graph` replaced and the title "TAKT · <cut name>" (at most 40 characters, cut with an ellipsis). */
export function taktPanel(basisPanel: Record<string, unknown>, s: Schnitt): Record<string, unknown> {
  const p = JSON.parse(JSON.stringify(basisPanel)) as Record<string, unknown>;
  const kopf = 'TAKT · ';
  const voll = `${kopf}${s.name}`;
  p.title = voll.length <= TITEL_MAX ? voll : `${kopf}${s.name.slice(0, TITEL_MAX - kopf.length - 1).trimEnd()}…`;
  p.geraet = { ...((p.geraet as Record<string, unknown> | undefined) ?? { art: 'bk' }), graph: taktName(s.id) };
  return p;
}

const lies = (kandidaten: string[]): Record<string, unknown> | null => {
  for (const f of kandidaten) { try { return JSON.parse(fs.readFileSync(f, 'utf8')) as Record<string, unknown>; } catch { /* next */ } }
  return null;
};
const jsonText = (v: unknown): string => `${JSON.stringify(v, null, 2)}\n`;

/** Atomic write (temp file + rename), only when the content differs. */
function schreibeWennAnders(ziel: string, text: string): void {
  try { if (fs.readFileSync(ziel, 'utf8') === text) return; } catch { /* missing: write */ }
  pruefeBkSchreiben(ziel);
  fs.mkdirSync(path.dirname(ziel), { recursive: true });
  const tmp = `${ziel}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`;
  try { fs.writeFileSync(tmp, text); fs.renameSync(tmp, ziel); } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
}

/** Writes `<bk>/tk-<id>.json` and `<bk>/panels/tk-<id>.json` for the cut; the cut audio `<bk>/samples/smp-<id>.f32` must exist. Returns the graph name. */
export function schreibeTakt(s: Schnitt, o: Ordner = {}): { graph: string } {
  const bk = o.bk ?? graphenOrdner();
  if (!fs.existsSync(path.join(bk, 'samples', `${geraetName(s.id)}.f32`))) throw new SchnittFehler(404, 'quelle_unbekannt', `the audio ${geraetName(s.id)}.f32 of cut ${s.id} is missing in the graph folder`);
  const P = pfadeVon();
  const basis = lies([path.join(P.beispiele, `${TAKT_BASIS}.json`)]);
  if (!basis) throw new SchnittFehler(404, 'quelle_unbekannt', `the base graph ${TAKT_BASIS} cannot be read`);
  const panelBasis = lies([path.join(bk, 'panels', `${TAKT_BASIS}.json`), path.join(P.paneele, `${TAKT_BASIS}.json`)]);
  if (!panelBasis) throw new SchnittFehler(404, 'quelle_unbekannt', `the base panel ${TAKT_BASIS} cannot be read`);
  const name = taktName(s.id);
  const graph = jsonText(taktGraph(basis, s)), panel = jsonText(taktPanel(panelBasis, s));
  schreibeWennAnders(path.join(bk, `${name}.json`), graph);
  schreibeWennAnders(path.join(bk, 'panels', `${name}.json`), panel);
  return { graph: name };
}

type Uebersprungen = { graph: string; grund: string };
const knotenVon = (g: Record<string, unknown>): Knoten[] => (Array.isArray(g.knoten) ? (g.knoten as Knoten[]) : []);
const hatTakt = (g: Record<string, unknown>): boolean => knotenVon(g).some((k) => k?.art === 'takt');

/** Deploy sweep. Base: always `P.beispiele/takt-stimme.json` (the repo's light graph).
 *  (1) `<bk>/takt-stimme.json` without a `takt` node is replaced by the base.
 *  (2) Every `<bk>/tk-*.json` without a `takt` node is rebuilt from the base with its name, sample file (first sampler node)
 *  and slice table (`s_slice`), keeping every other top-level field of the old file (`stimmen` ...). Writes are atomic;
 *  `trocken` writes nothing and only reports. A graph that cannot be parsed, has no sampler or `s_slice`, or whose sample
 *  file is missing is left untouched and listed in `uebersprungen`, as is one that already has a `takt` node. Panels are not touched. */
export function erneuereTaktGraphen(o: Ordner = {}, trocken = false): { erneuert: string[]; uebersprungen: Uebersprungen[] } {
  const bk = o.bk ?? graphenOrdner();
  const P = pfadeVon();
  const basis = lies([path.join(P.beispiele, `${TAKT_BASIS}.json`)]);
  if (!basis || !hatTakt(basis)) throw new SchnittFehler(404, 'quelle_unbekannt', `the base graph ${TAKT_BASIS} cannot be read or has no takt node`);
  const erneuert: string[] = [], uebersprungen: Uebersprungen[] = [];
  const basisText = fs.readFileSync(path.join(P.beispiele, `${TAKT_BASIS}.json`), 'utf8');
  const stimme = path.join(bk, `${TAKT_BASIS}.json`);
  if (fs.existsSync(stimme)) {
    const alt = lies([stimme]);
    if (!alt) uebersprungen.push({ graph: TAKT_BASIS, grund: 'the file is not valid JSON' });
    else if (!hatTakt(alt)) { if (!trocken) schreibeWennAnders(stimme, basisText); erneuert.push(TAKT_BASIS); }
  }
  for (const f of fs.existsSync(bk) ? fs.readdirSync(bk).filter((x) => /^tk-.+\.json$/.test(x)).sort() : []) {
    const graph = f.slice(0, -'.json'.length);
    const alt = lies([path.join(bk, f)]);
    if (!alt || typeof alt !== 'object') { uebersprungen.push({ graph, grund: 'the file is not valid JSON' }); continue; }
    if (hatTakt(alt)) { uebersprungen.push({ graph, grund: 'already swept (it has a takt node)' }); continue; }
    const sampler = knotenVon(alt).find((k) => k?.art === 'sampler');
    const scheibe = knotenVon(alt).find((k) => k?.id === 's_slice');
    const datei = sampler?.datei, grenzen = scheibe?.grenzen;
    if (typeof datei !== 'string' || !Array.isArray(grenzen) || !grenzen.every((x) => Number.isInteger(x))) {
      uebersprungen.push({ graph, grund: 'no sampler node with a file or no s_slice with grenzen' });
      continue;
    }
    if (datei !== path.basename(datei) || !fs.existsSync(path.join(bk, 'samples', datei))) {
      uebersprungen.push({ graph, grund: `the sample file ${datei} is missing in samples/` });
      continue;
    }
    const neu = takteBasis(basis, datei, grenzen as number[]);
    const rest = Object.fromEntries(Object.entries(alt).filter(([k]) => !['knoten', 'kanten', 'regler_namen'].includes(k)));
    if (!trocken) schreibeWennAnders(path.join(bk, f), jsonText({ ...neu, ...rest, name: typeof alt.name === 'string' ? alt.name : graph }));
    erneuert.push(graph);
  }
  return { erneuert, uebersprungen };
}
