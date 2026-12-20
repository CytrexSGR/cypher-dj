// The fixed LED colour of a box (ADR 047): every box of a panel is an instance of a box schema, every schema belongs to a family, every family has ONE
// colour (instruments/modular_dsp/schemas/index.json, generated from the schema files by schema_library.py --index). GET /lernen gives each assignment on a
// Baukasten knob `familie` and `farbe` (RGB 0..127, the scale of the Launch Control LEDs). Two boxes of one family stay distinguishable by a shade, and the
// shade belongs to the BOX, not to what else a controller place drives: it is the rank of the box among the boxes of the same family in its panel (RAWLINE
// Mod 1 is always the family colour, Mod 2 always 0.5 of it, the third 0.25; the shade factors of the index, schema_bibliothek.SHADES). A place that drives
// boxes of one family from different graphs bumps a clash to the next free shade (boxFarben). Without a panel position the shade is the rank at the place.
import fs from 'node:fs';
import { GRAPH_NAME, ladePanel, normalisierePanel, panelOrdner, graphenOrdner } from '../../graphs.ts';
import path from 'node:path';
import type { BereichKontext } from '../../http/router.ts';
import { graphUndKnopf, stufeGraphUndKnopf } from './beschriftung.ts';
import { pluginStelle } from './plugin_stellen.ts';
import { streifenStelle } from './streifen_box.ts';
import { einfuegeStelle } from './einfuege_box.ts';

export type SchemaIndex = { shades: number[]; families: Record<string, { colour: number[]; title: string }>; schemas: Record<string, string> };

const istObjekt = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
let index: SchemaIndex | null = null;
const INDEX_DATEI = new URL('../../../instruments/modular_dsp/schemas/index.json', import.meta.url);

/** schemas/index.json (read once); null when the file is missing or damaged (the controllers then fall back to the rank of the box, as before ADR 047). */
export function schemaIndex(): SchemaIndex | null {
  if (index) return index;
  try {
    const d = JSON.parse(fs.readFileSync(INDEX_DATEI, 'utf8')) as SchemaIndex;
    if (Array.isArray(d.shades) && d.shades.length > 0 && istObjekt(d.families) && istObjekt(d.schemas)) index = d;
  } catch { /* no index */ }
  return index;
}

/** The colour of the `variante`-th box of a family: the family colour times the shade factor, rounded half up (schema_bibliothek.farbe_schattiert does the same). Pure. */
export function schattiert(rgb: number[], variante: number, shades: number[]): number[] {
  const f = shades[Math.min(variante, shades.length - 1)] ?? 1;
  return rgb.map((c) => Math.floor(c * f + 0.5));
}

/** {knob number: schema id} of a panel: the `schema` of the section whose control binds knob k<number> (the first section wins, like boxIndexe). Pure. */
export function schemaIndexe(panelRoh: unknown): Record<string, string> {
  const aus: Record<string, string> = {};
  const panel = normalisierePanel(panelRoh);
  if (!istObjekt(panel)) return aus;
  const binde = (b: unknown, schema: string): void => {
    const param = istObjekt(b) ? b.param : undefined;
    const m = typeof param === 'string' ? /^k([1-9][0-9]*)$/.exec(param) : null;
    if (m && !(m[1] in aus)) aus[m[1]] = schema;
  };
  for (const s of Array.isArray(panel.sections) ? panel.sections : []) {
    if (!istObjekt(s) || typeof s.schema !== 'string') continue;
    for (const c of Array.isArray(s.controls) ? s.controls : []) {
      if (!istObjekt(c) || !istObjekt(c.bind)) continue;
      if (c.type === 'xy') { binde(c.bind.x, s.schema); binde(c.bind.y, s.schema); } else binde(c.bind, s.schema);
    }
  }
  return aus;
}

/** The shade of every knob's box: {knob number: variant}, the rank of its section among the sections of the same FAMILY in the panel (0 = the first, in panel order). Pure. */
export function variantenIndexe(panelRoh: unknown, idx: SchemaIndex | null = schemaIndex()): Record<string, number> {
  const aus: Record<string, number> = {};
  const panel = normalisierePanel(panelRoh);
  if (!idx || !istObjekt(panel)) return aus;
  const gezaehlt = new Map<string, number>();
  for (const s of Array.isArray(panel.sections) ? panel.sections : []) {
    if (!istObjekt(s) || typeof s.schema !== 'string') continue;
    const fam = familieVon(s.schema, idx);
    if (fam === undefined) continue;
    const v = gezaehlt.get(fam) ?? 0;
    gezaehlt.set(fam, v + 1);
    for (const nr of Object.keys(schemaIndexe({ sections: [s] }))) if (!(nr in aus)) aus[nr] = v;
  }
  return aus;   // a knob bound in two sections keeps the variant of the first, as schemaIndexe keeps its schema
}

const TAKT_PANEL = new URL('../../../instruments/modular_dsp/paneele/takt-stimme.json', import.meta.url);
export type Stelle = { schema: string; variante: number };
const zwischen = new Map<string, { stand: string; stellen: Record<string, Stelle> }>();
const mtime = (datei: string): number => { try { return fs.statSync(datei).mtimeMs; } catch { return -1; } };
const stellenAus = (panelRoh: unknown): Record<string, Stelle> => {
  const schemata = schemaIndexe(panelRoh), varianten = variantenIndexe(panelRoh);
  return Object.fromEntries(Object.entries(schemata).map(([nr, schema]) => [nr, { schema, variante: varianten[nr] ?? 0 }]));
};
let taktStellen: Record<string, Stelle> | null = null;
/** The box schemas of the shipped TAKT voice panel (a TAKT track on a sample graph tk-<cutid> has a frozen copy of it that was made before the panel had schemas). */
function taktStimmeStellen(): Record<string, Stelle> {
  if (taktStellen) return taktStellen;
  try { taktStellen = stellenAus(JSON.parse(fs.readFileSync(TAKT_PANEL, 'utf8'))); } catch { taktStellen = {}; }
  return taktStellen;
}

/** {knob number: {schema, variante}} of the panel of graph `name`, cached by the mtimes of the graph and panel files. {} without a valid panel. A TAKT sample
 *  graph (`tk-<cutid>`) whose own panel carries no schema reads like the `takt-stimme` panel it was copied from (preset_aufloesen.ts and bar.js do the same). */
export function panelStellen(name: string, ordner: string = graphenOrdner()): Record<string, Stelle> {
  if (!GRAPH_NAME.test(name)) return {};
  const stand = `${mtime(path.join(ordner, `${name}.json`))}:${mtime(path.join(panelOrdner(ordner), `${name}.json`))}`;
  const schluessel = `${ordner}\0${name}`;
  const alt = zwischen.get(schluessel);
  if (alt && alt.stand === stand) return alt.stellen;
  let stellen = stellenAus(ladePanel(name, ordner)?.panel);
  if (Object.keys(stellen).length === 0 && name.startsWith('tk-')) stellen = taktStimmeStellen();
  zwischen.set(schluessel, { stand, stellen });
  return stellen;
}

/**
 * The fixed colour of every knob of the panel of graph `name` that sits in a box with a schema: {knob number: {familie, farbe}} (RGB 0..127; the family colour
 * times the shade of the box, see schattiert). It is what GET /graphen/panel gives as `farben` and what the housings of RAWLINE, LOWLINE and TAKT paint on their
 * box titles and knob arcs when no controller drives the box (ADR 048): the same index, the same shade rule as GET /lernen, no palette on the page. {} without an index or a schema.
 */
export function panelFarben(name: string, ordner: string = graphenOrdner(), idx: SchemaIndex | null = schemaIndex()): Record<string, { familie: string; farbe: number[] }> {
  const aus: Record<string, { familie: string; farbe: number[] }> = {};
  if (!idx) return aus;
  for (const [nr, st] of Object.entries(panelStellen(name, ordner))) {
    const fam = familieVon(st.schema, idx);
    if (fam !== undefined && idx.families[fam]) aus[nr] = { familie: fam, farbe: schattiert(idx.families[fam].colour, st.variante, idx.shades) };
  }
  return aus;
}

/** schemaIndexe of the panel of graph `name` (see panelStellen). */
export function panelSchemata(name: string, ordner: string = graphenOrdner()): Record<string, string> {
  return Object.fromEntries(Object.entries(panelStellen(name, ordner)).map(([nr, s]) => [nr, s.schema]));
}

/** The family of a schema id, or undefined (no index, unknown schema). */
export function familieVon(schema: string | undefined, idx: SchemaIndex | null = schemaIndex()): string | undefined {
  return schema !== undefined && idx ? idx.schemas[schema] : undefined;
}

export type FarbEingabe = { platz: number; box?: number; schema?: string; variante?: number; graph?: string };
export type Farbe = { familie: string; farbe: number[] };

/**
 * The fixed colour of every assignment whose box has a schema: `familie` and `farbe` (RGB 0..127). The shade (0 = the family colour, 1 and 2 darker) of a box is
 * its `variante`, the rank of its section among the sections of the same family in its panel, so one box has one colour whatever else the place drives.
 * When one place drives two different boxes (graph and box index) of a family that have the same variante (two graphs), the later one takes the next shade that
 * is free; from the fourth box of a family on the darkest shade is shared. An entry without `variante` is shaded by its rank among the boxes of the family at
 * the place (ascending box index). Two assignments of one box share the shade. An entry without `schema` or `box`, or with a schema the index does not know, gets none
 * (the bridge and the page then use the rank rule of the box). Pure; returns one answer per input.
 */
export function boxFarben(eintraege: FarbEingabe[], idx: SchemaIndex | null = schemaIndex()): (Farbe | undefined)[] {
  const aus: (Farbe | undefined)[] = eintraege.map(() => undefined);
  if (!idx) return aus;
  const max = idx.shades.length - 1;
  type Box = { graph: string; box: number; variante: number | undefined };
  const boxen = new Map<string, Map<string, Box>>();   // `${place}\0${family}` -> the boxes seen, by `${graph}\0${box}`
  const gueltig = (e: FarbEingabe): string | undefined => {
    const fam = familieVon(e.schema, idx);
    return fam === undefined || !Number.isInteger(e.box) || (e.box as number) < 0 || !idx.families[fam] ? undefined : fam;
  };
  eintraege.forEach((e) => {
    const fam = gueltig(e);
    if (fam === undefined) return;
    const k = `${e.platz}\0${fam}`;
    if (!boxen.has(k)) boxen.set(k, new Map());
    const v = Number.isInteger(e.variante) && (e.variante as number) >= 0 ? (e.variante as number) : undefined;
    boxen.get(k)!.set(`${e.graph ?? ''}\0${e.box}`, { graph: e.graph ?? '', box: e.box as number, variante: v });
  });
  const schatten = new Map<string, number>();   // `${place}\0${family}\0${graph}\0${box}` -> shade
  for (const [k, m] of boxen) {
    const liste = [...m.values()].sort((a, b) => (a.graph < b.graph ? -1 : a.graph > b.graph ? 1 : a.box - b.box));
    const belegt = new Set<number>();
    liste.filter((b) => b.variante !== undefined).sort((a, b) => (a.variante as number) - (b.variante as number)).forEach((b) => {
      let v = Math.min(b.variante as number, max);
      while (belegt.has(v) && v < max) v++;
      belegt.add(v);
      schatten.set(`${k}\0${b.graph}\0${b.box}`, v);
    });
    const ohne = liste.filter((b) => b.variante === undefined);
    ohne.sort((a, b) => a.box - b.box).forEach((b) => {
      const rang = [...new Set(ohne.map((x) => x.box))].indexOf(b.box);
      schatten.set(`${k}\0${b.graph}\0${b.box}`, Math.min(rang, max));
    });
  }
  eintraege.forEach((e, i) => {
    const fam = gueltig(e);
    if (fam === undefined) return;
    const v = schatten.get(`${e.platz}\0${fam}\0${e.graph ?? ''}\0${e.box}`);
    if (v === undefined) return;
    aus[i] = { familie: fam, farbe: schattiert(idx.families[fam].colour, v, idx.shades) };
  });
  return aus;
}

/** The box schema and shade of the knob a path like erz/5/bk/3 or spur/2/bk/3 drives, with the graph it sits in, or undefined (not a graph knob, no panel, the section has no `schema`). */
export function stelleVon(ctx: Pick<BereichKontext, 'baukasten' | 'projekt'>, pfad: string, ordner?: string): (Stelle & { graph: string }) | undefined {
  const ps = pluginStelle(pfad);   // a knob row of a plugin stage (ADR 049): a curated box has its schema, an unmapped one none (the rank colour of the box then)
  if (ps) return ps.schema === undefined ? undefined : { schema: ps.schema, variante: ps.variante, graph: ps.graph };
  const sz = streifenStelle(pfad);   // a row of a mixer strip (ADR 050): the box of the strip schema the row suffix names
  if (sz) return sz;
  const ez = einfuegeStelle(pfad);   // a row of a built-in insert stage (ADR 051): the box of the machine `ins-<kind>` that holds the row field
  if (ez) return ez;
  const g = graphUndKnopf(ctx, pfad) ?? stufeGraphUndKnopf(ctx, pfad);   // a knob of a track or channel graph, or a knob row of a Baukasten stage (the graph of the stage)
  const st = g ? panelStellen(g.graph, ordner)[g.knopf] : undefined;
  return g && st ? { ...st, graph: g.graph } : undefined;
}

/** The box schema id of the knob a path like erz/5/bk/3 or spur/2/bk/3 drives, or undefined (not a graph knob, no panel, the section has no `schema`). */
export function schemaVon(ctx: Pick<BereichKontext, 'baukasten' | 'projekt'>, pfad: string, ordner?: string): string | undefined {
  return stelleVon(ctx, pfad, ordner)?.schema;
}
