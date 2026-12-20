// The box of a row of a built-in insert stage (ADR 051): ins/komp/<n>/schwelle, ins/eq/<n>/b3/freq, ins/mb/<n>/u2/ratio ... Every row sits in a box with
// a schema, so a controller shows the fixed colour of its family and the page the same one (ADR 047, 048), as for the strip rows of ADR 050. The grammar
// hangs on the kind, not on the slot: every stage of a kind gives its rows to the same boxes of the machine `ins-<kind>` (schemas/ins-<kind>.json), and
// the element of a row is the one whose knob id is the row field (b3/freq, dyn_attack, an). `box` is the position of the box in the machine file;
// `variante` is the rank of the box among the boxes of its family in that machine (the eight EQ bands and the three multiband bands get three shades).
// The Baukasten stage (ins/bk) is described by the panels of its graph, the rack by its groups.
import { elementTafel, type Elementtafel } from '../../panel_schemata.ts';
import { schemaIndex } from './box_farbe.ts';

export type EinfuegeStelle = { schema: string; variante: number; box: number; graph: string };

const ZEILE = /^ins\/([a-z]+)\/([1-9][0-9]*)\/(.+)$/;
const SCHATTEN_MAX = 2;   // the third shade: more boxes of one family in a stage repeat it

type Zeile = { schema: string; variante: number; box: number };
const nachArt = new WeakMap<Elementtafel, Map<string, Map<string, Zeile>>>();

function zeilen(t: Elementtafel, art: string): Map<string, Zeile> {
  let alle = nachArt.get(t);
  if (!alle) { alle = new Map(); nachArt.set(t, alle); }
  let m = alle.get(art);
  if (m) return m;
  m = new Map();
  const maschine = Object.hasOwn(t.machines, `ins-${art}`) ? Object.values(t.machines[`ins-${art}`]) : [];
  const idx = schemaIndex();
  const rang = new Map<string, number>();   // family -> boxes seen so far
  maschine.forEach((b, box) => {
    const fam = idx?.schemas[b.schema] ?? b.schema;
    const n = rang.get(fam) ?? 0;
    rang.set(fam, n + 1);
    for (const e of b.elements) if (!m!.has(e.id)) m!.set(e.id, { schema: b.schema, variante: Math.min(n, SCHATTEN_MAX), box });
  });
  alle.set(art, m);
  return m;
}

/** The box schema, shade, box index and graph (`ins-<kind>`) of an insert row, or undefined (no insert row, no machine, no element for the field). */
export function einfuegeStelle(pfad: string, tafel: Elementtafel | null = elementTafel()): EinfuegeStelle | undefined {
  const m = ZEILE.exec(pfad);
  if (!m || !tafel) return undefined;
  const z = zeilen(tafel, m[1]).get(m[3]);
  return z ? { ...z, graph: `ins-${m[1]}` } : undefined;
}
