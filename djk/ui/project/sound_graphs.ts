// Find sound part 2: graph files of a station round and of a pick, in the graph folder.
//   kr-<12 hex>.json         a candidate graph of a running round (hidden from the lists, deleted when the round ends)
//   <name>.json + panels/    a picked device: the candidate graph under a device name, with a panel (written first, the graph last)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { KR_NAME, graphenOrdner, reglerBereiche } from '../graphs.ts';
import { pickedTitle } from '../graph_titles.ts';
import { graphHash, type BkGraph } from './graph_umbau.ts';
import { autoPanel, parameterTabelle, type Geraet } from '../devices_parameter.ts';
import { einsFile, json } from '../sampler/instrument.ts';

export { KR_NAME };
const strukturHash = (g: object): string => graphHash(g as BkGraph);

/** Writes `kr-<first 12 hex of the structure hash>.json` (atomic, `name` set to that name) and answers the name. Same content twice: second write skipped. */
export function schreibeRundenGraph(g: object, ordner: string = graphenOrdner()): string {
  const name = `kr-${strukturHash(g).slice(0, 12)}`;
  const datei = path.join(ordner, `${name}.json`);
  if (!fs.existsSync(datei)) einsFile(datei, json({ ...g, name }));
  return name;
}

/** Deletes round graphs by name. Only names matching `kr-<12 hex>` are touched; anything else is ignored, a missing file is no error. */
export function loescheRundenGraphen(namen: readonly string[], ordner: string = graphenOrdner()): void {
  for (const n of namen) {
    if (typeof n !== 'string' || !KR_NAME.test(n)) continue;
    try { fs.rmSync(path.join(ordner, `${n}.json`), { force: true }); } catch { /* best effort: the idle sweep catches leftovers */ }
  }
}

/** `<basis without a trailing -<6 hex>, cut to 25>-<first 6 hex of the structure hash>`: at most 32 characters. */
export function geraetName(basis: string, g: object): string {
  return `${basis.replace(/-[0-9a-f]{6}$/, '').slice(0, 25)}-${strukturHash(g).slice(0, 6)}`;
}

/** The knob table of graph `g` under `name`, read through `parameterTabelle` from a scratch copy that is removed again. */
function tabelleVon(g: object, name: string): ReturnType<typeof parameterTabelle> {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'kg-tabelle-'));
  try {
    fs.writeFileSync(path.join(scratch, `${name}.json`), json({ ...g, name }));
    return parameterTabelle({ art: 'bk', graph: name }, scratch);
  } finally { fs.rmSync(scratch, { recursive: true, force: true }); }
}

const reglerNummern = (x: unknown, aus: Set<number> = new Set()): Set<number> => {
  if (typeof x === 'string') { const m = /^k(\d+)$/.exec(x); if (m) aus.add(Number(m[1])); }
  else if (Array.isArray(x)) for (const v of x) reglerNummern(v, aus);
  else if (x && typeof x === 'object') for (const v of Object.values(x)) reglerNummern(v, aus);
  return aus;
};

/** Writes the picked graph `g` as device `geraetName(basis, g)` with its panel and answers the name. The panel of `basis` is reused (with the new graph name
 *  and title) when it exists and covers every knob of the graph, else an automatic panel is built.
 *  Panel first, graph last; an existing graph is kept. */
export function schreibeGeraet(g: object, basis: string, ordner: string = graphenOrdner()): string {
  const name = geraetName(basis, g);
  const graphDatei = path.join(ordner, `${name}.json`);
  const panelDatei = path.join(ordner, 'panels', `${name}.json`);
  if (!fs.existsSync(panelDatei)) {
    const geraet: Geraet = { art: 'bk', graph: name };
    let panel: Record<string, unknown> | null = null;
    try {
      const alt = JSON.parse(fs.readFileSync(path.join(ordner, 'panels', `${basis}.json`), 'utf8')) as Record<string, unknown>;
      const gebunden = reglerNummern(alt.sections);
      if (alt.format === 'cypherdj-panel/2' && Object.keys(reglerBereiche(g)).every((n) => gebunden.has(Number(n))))
        panel = { ...alt, geraet, title: pickedTitle(name, ordner) ?? name };
    } catch { /* no panel of the base: automatic panel */ }
    if (panel === null) {
      // the knob table is read from a graph file: give it a scratch folder with the graph, so the real graph file is still written last
      panel = autoPanel(geraet, tabelleVon(g, name), pickedTitle(name, ordner) ?? name);
    }
    einsFile(panelDatei, json(panel));
  }
  if (!fs.existsSync(graphDatei)) einsFile(graphDatei, json({ ...g, name }));
  return name;
}
