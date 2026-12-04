// Find sound part 2 task 1: pure graph operations on baukasten/2 JSON. Edges are addressed by their target port ("<node id>.<port>",
// split at the first dot, one edge per input). Checks are reference checks only; the translator stays the only full validator.
import { createHash } from 'node:crypto';

export type BkKnoten = { id: string; art: string; [feld: string]: unknown };
export type BkKante = { von: string; nach: string; verzoegerung?: 0 | 1 };
export type BkGraph = {
  format: string; name: string; stimmen?: number; knoten: BkKnoten[]; kanten: BkKante[]; makros?: object;
  regler_namen?: Record<string, string>;
};

export type GraphOp =
  | { op: 'knoten_neu'; knoten: BkKnoten }
  | { op: 'kante_neu'; von: string; nach: string }
  | { op: 'quelle_umlegen'; alt: string; neu: string }
  | { op: 'block_einfuegen'; vor: string; knoten: BkKnoten; ein: string; aus: string }
  | { op: 'knoten_wert'; id: string; feld: string; wert: unknown }
  | { op: 'regler_bereich'; nr: number; min?: number; max?: number; log?: 0 | 1; vorgabe?: number }
  | { op: 'knopf_neu'; id: string; name: string; min: number; max: number; log?: 0 | 1; vorgabe?: number; nach: string };

type Form = { pflicht: Record<string, string>; frei: Record<string, string> };
const FORMEN: Record<GraphOp['op'], Form> = {
  knoten_neu: { pflicht: { knoten: 'knoten' }, frei: {} },
  kante_neu: { pflicht: { von: 'string', nach: 'string' }, frei: {} },
  quelle_umlegen: { pflicht: { alt: 'string', neu: 'string' }, frei: {} },
  block_einfuegen: { pflicht: { vor: 'string', knoten: 'knoten', ein: 'string', aus: 'string' }, frei: {} },
  knoten_wert: { pflicht: { id: 'string', feld: 'string', wert: 'any' }, frei: {} },
  regler_bereich: { pflicht: { nr: 'number' }, frei: { min: 'number', max: 'number', log: 'number', vorgabe: 'number' } },
  knopf_neu: {
    pflicht: { id: 'string', name: 'string', min: 'number', max: 'number', nach: 'string' },
    frei: { log: 'number', vorgabe: 'number' },
  },
};

const istObjekt = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
function passt(art: string, w: unknown): boolean {
  if (art === 'any') return true;
  if (art === 'knoten') return istObjekt(w) && typeof w.id === 'string' && w.id !== '' && typeof w.art === 'string' && w.art !== '';
  if (art === 'number') return typeof w === 'number' && Number.isFinite(w);
  return typeof w === 'string' && w !== '';
}

/** Shape check of one op object, closed fields; null means fine, else an English sentence. */
export function pruefeOp(x: unknown): string | null {
  if (!istObjekt(x)) return 'An operation must be an object.';
  const op = x.op;
  if (typeof op !== 'string' || !Object.hasOwn(FORMEN, op)) return `Unknown operation ${JSON.stringify(op)}.`;
  const f = FORMEN[op as GraphOp['op']];
  for (const k of Object.keys(x)) if (k !== 'op' && !(k in f.pflicht) && !(k in f.frei)) return `Operation ${op} has an unknown field ${k}.`;
  for (const [k, art] of Object.entries(f.pflicht)) {
    if (!(k in x) || (art !== 'any' && !passt(art, x[k]))) return `Operation ${op} needs a valid field ${k}.`;
  }
  for (const [k, art] of Object.entries(f.frei)) if (k in x && !passt(art, x[k])) return `Operation ${op} has an invalid field ${k}.`;
  return null;
}

class Abbruch extends Error {}
const nein = (text: string): never => { throw new Abbruch(text); };
const teile = (port: string): [string, string] => {
  const i = port.indexOf('.');
  return i < 1 || i === port.length - 1 ? ['', ''] : [port.slice(0, i), port.slice(i + 1)];
};

function wende(g: BkGraph, o: GraphOp): void {
  const knoten = (id: string) => g.knoten.find((k) => k.id === id);
  const port = (p: string): string => {
    const [id] = teile(p);
    if (!id) nein(`Port "${p}" must look like "<node>.<port>".`);
    if (!knoten(id)) nein(`Node "${id}" of port "${p}" does not exist.`);
    return p;
  };
  const eingang = (nach: string) => g.kanten.find((e) => e.nach === nach);
  const neuerKnoten = (k: BkKnoten) => {
    if (knoten(k.id)) nein(`Node "${k.id}" already exists.`);
    g.knoten.push({ ...k });
  };
  switch (o.op) {
    case 'knoten_neu': neuerKnoten(o.knoten); break;
    case 'kante_neu':
      port(o.von); port(o.nach);
      if (eingang(o.nach)) nein(`Input "${o.nach}" already has an edge.`);
      g.kanten.push({ von: o.von, nach: o.nach });
      break;
    case 'quelle_umlegen': {
      port(o.neu);
      const treffer = g.kanten.filter((e) => e.von === o.alt);
      if (!treffer.length) nein(`No edge starts at "${o.alt}".`);
      for (const e of treffer) e.von = o.neu;
      break;
    }
    case 'block_einfuegen': {
      port(o.vor);
      const e = eingang(o.vor);
      if (!e) nein(`Input "${o.vor}" has no edge to insert before.`);
      neuerKnoten(o.knoten);
      e!.nach = `${o.knoten.id}.${o.ein}`;
      g.kanten.push({ von: `${o.knoten.id}.${o.aus}`, nach: o.vor });
      break;
    }
    case 'knoten_wert': {
      const k = knoten(o.id);
      if (!k) nein(`Node "${o.id}" does not exist.`);
      if (o.feld === 'id' || o.feld === 'art') nein(`Field "${o.feld}" cannot be set.`);
      k![o.feld] = o.wert;
      break;
    }
    case 'regler_bereich': {
      const k = g.knoten.filter((n) => n.art === 'regler' && n.nr === o.nr);
      if (!k.length) nein(`No knob with number ${o.nr}.`);
      for (const n of k) {
        if (o.min !== undefined) n.min = o.min;
        if (o.max !== undefined) n.max = o.max;
        if (o.log !== undefined) n.log = o.log;
        if (o.vorgabe !== undefined) n.vorgabe = o.vorgabe;
      }
      break;
    }
    case 'knopf_neu': {
      port(o.nach);
      if (eingang(o.nach)) nein(`Input "${o.nach}" already has an edge.`);
      const belegt = new Set(g.knoten.filter((n) => n.art === 'regler').map((n) => n.nr));
      let nr = 1;
      while (nr <= 64 && belegt.has(nr)) nr++;
      if (nr > 64) nein('All 64 knob numbers are taken.');
      const k: BkKnoten = { id: o.id, art: 'regler', nr, min: o.min, max: o.max };
      if (o.log) k.log = 1;
      if (o.vorgabe !== undefined) k.vorgabe = o.vorgabe;
      neuerKnoten(k);
      g.regler_namen = { ...(g.regler_namen ?? {}), [String(nr)]: o.name };
      g.kanten.push({ von: `${o.id}.aus`, nach: o.nach });
      break;
    }
  }
}

/** Applies the ops to a clone; the first failing op answers its index and a sentence, nothing is half-applied. */
export function wendeAn(g: BkGraph, ops: readonly GraphOp[]): { graph: BkGraph } | { fehler: string; op: number } {
  const kopie = structuredClone(g);
  for (let i = 0; i < ops.length; i++) {
    const form = pruefeOp(ops[i]);
    if (form) return { fehler: form, op: i };
    try { wende(kopie, ops[i]); } catch (e) {
      if (e instanceof Abbruch) return { fehler: e.message, op: i };
      throw e;
    }
  }
  return { graph: kopie };
}

/** Hex SHA-256 of the graph without its name; node keys in a fixed order (id, art, rest sorted). */
export function graphHash(g: BkGraph): string {
  const { name: _name, ...rest } = g;
  const knoten = (g.knoten ?? []).map((k) => {
    const { id, art, ...r } = k;
    const aus: Record<string, unknown> = { id, art };
    for (const key of Object.keys(r).sort()) aus[key] = r[key];
    return aus;
  });
  const sortiert = Object.fromEntries(Object.entries({ ...rest, knoten }).sort(([a], [b]) => (a < b ? -1 : 1)));
  return createHash('sha256').update(JSON.stringify(sortiert)).digest('hex');
}
