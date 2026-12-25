// The box (panel section) a Baukasten knob sits in, so a controller shows the same colour as the device window (public/device_window.js CTL_FARBEN).
// boxIndexe is the pure part (panel -> {knob number: section index}); boxVon reads the panel file of the graph behind a knob path, cached by file mtime.
import fs from 'node:fs';
import path from 'node:path';
import { graphenOrdner, ladePanel, normalisierePanel, panelOrdner, GRAPH_NAME } from '../../graphs.ts';
import type { BereichKontext } from '../../http/router.ts';
import { graphUndKnopf, stufeGraphUndKnopf } from './beschriftung.ts';
import { pluginStelle } from './plugin_stellen.ts';
import { streifenStelle } from './streifen_box.ts';
import { einfuegeStelle } from './einfuege_box.ts';
import { rackLernziel } from '../rack/lernziel.ts';
import { GRUPPEN } from '../../public/rack/rack_model.js';

const istObjekt = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/** The section ids in the order the page builds them (public/panel.js): the flattened layout.rows, then the sections no row names in file order; without rows the order of `sections`. */
function sektionsFolge(panel: Record<string, unknown>): Record<string, unknown>[] {
  const sek = (Array.isArray(panel.sections) ? panel.sections : []).filter(istObjekt);
  const rows = istObjekt(panel.layout) && Array.isArray(panel.layout.rows) ? panel.layout.rows : null;
  if (!rows) return sek;
  const nachId = new Map(sek.map((s) => [s.id, s]));
  const benannt = new Set<unknown>(rows.flatMap((r) => (Array.isArray(r) ? r : [])));
  const folge = rows.flatMap((r) => (Array.isArray(r) ? r : [])).map((id) => nachId.get(id)).filter((s): s is Record<string, unknown> => !!s);
  return [...folge, ...sek.filter((s) => !benannt.has(s.id))];
}

/** {knob number: 0-based index of the section whose control binds knob k<number>} (bind.param, or bind.x.param / bind.y.param of an xy control); the first section wins. Pure. */
export function boxIndexe(panelRoh: unknown): Record<string, number> {
  const aus: Record<string, number> = {};
  const panel = normalisierePanel(panelRoh);
  if (!istObjekt(panel)) return aus;
  const binde = (b: unknown, i: number): void => {
    const param = istObjekt(b) ? b.param : undefined;
    const m = typeof param === 'string' ? /^k([1-9][0-9]*)$/.exec(param) : null;
    if (m && !(m[1] in aus)) aus[m[1]] = i;
  };
  sektionsFolge(panel).forEach((s, i) => {
    for (const c of Array.isArray(s.controls) ? s.controls : []) {
      if (!istObjekt(c) || !istObjekt(c.bind)) continue;
      if (c.type === 'xy') { binde(c.bind.x, i); binde(c.bind.y, i); } else binde(c.bind, i);
    }
  });
  return aus;
}

const zwischen = new Map<string, { stand: string; boxen: Record<string, number> }>();
const mtime = (datei: string): number => { try { return fs.statSync(datei).mtimeMs; } catch { return -1; } };

/** boxIndexe of the panel of graph `name`, cached by the mtimes of the graph and panel files (GET /lernen is polled every two seconds). {} without a valid panel. */
export function panelBoxen(name: string, ordner: string = graphenOrdner()): Record<string, number> {
  if (!GRAPH_NAME.test(name)) return {};
  const stand = `${mtime(path.join(ordner, `${name}.json`))}:${mtime(path.join(panelOrdner(ordner), `${name}.json`))}`;
  const schluessel = `${ordner}\0${name}`;
  const alt = zwischen.get(schluessel);
  if (alt && alt.stand === stand) return alt.boxen;
  const boxen = boxIndexe(ladePanel(name, ordner)?.panel);
  zwischen.set(schluessel, { stand, boxen });
  return boxen;
}

const haltende = new Map<string, { stand: string; knoepfe: Set<string> }>();

/** The bind params (k<number>) of the held switches of the panel of graph `name`, cached like panelBoxen (the target list asks once per knob). */
function haltKnoepfe(name: string, ordner: string): Set<string> {
  const stand = `${mtime(path.join(ordner, `${name}.json`))}:${mtime(path.join(panelOrdner(ordner), `${name}.json`))}`;
  const schluessel = `${ordner}\0${name}`;
  const alt = haltende.get(schluessel);
  if (alt && alt.stand === stand) return alt.knoepfe;
  const panel = normalisierePanel(ladePanel(name, ordner)?.panel);
  const sektionen = istObjekt(panel) && Array.isArray(panel.sections) ? panel.sections.filter(istObjekt) : [];
  const knoepfe = new Set(sektionen.flatMap((s) => (Array.isArray(s.controls) ? s.controls : []).flatMap((c) =>
    istObjekt(c) && c.type === 'switch' && c.hold === true && istObjekt(c.bind) && typeof c.bind.param === 'string' ? [c.bind.param] : [])));
  haltende.set(schluessel, { stand, knoepfe });
  return knoepfe;
}

/** True when the knob behind a path is a held switch of its panel (`type: switch`, `hold: true`): a pad or button learned to it is on while it is down. */
export function holdKnob(ctx: Pick<BereichKontext, 'baukasten' | 'projekt'>, pfad: string, ordner: string = graphenOrdner()): boolean {
  const g = graphUndKnopf(ctx, pfad) ?? stufeGraphUndKnopf(ctx, pfad);
  if (!g || !GRAPH_NAME.test(g.graph)) return false;
  return haltKnoepfe(g.graph, ordner).has(`k${g.knopf}`);
}

/** The box index of the knob a path like erz/5/bk/3, spur/2/bk/3, ins/bk/3/k2, grp/1/fader or strom/1/rack/cutoff drives, or undefined (not a graph knob, no panel, knob on no control). */
export function boxVon(ctx: Pick<BereichKontext, 'baukasten' | 'projekt'>, pfad: string, ordner?: string): number | undefined {
  const rz = rackLernziel(pfad);   // a knob of the drum rack: the index of its group (GRUPPEN order: source, filter, drive, amp ...); the pad select has none
  if (rz) { const i = (GRUPPEN as { knoepfe: { schluessel: string }[] }[]).findIndex((g) => g.knoepfe.some((k) => k.schluessel === rz.schluessel)); return i < 0 ? undefined : i; }
  const ps = pluginStelle(pfad);   // a knob row of a plugin stage: the box of the parameter the page in front puts on it
  if (ps) return ps.box;
  const sz = streifenStelle(pfad);   // a row of a mixer strip (ADR 050): the position of its box in the machine `strip` (sends 0, hall 1, level 2)
  if (sz) return sz.box;
  const ez = einfuegeStelle(pfad);   // a row of a built-in insert stage (ADR 051): the position of its box in the machine `ins-<kind>`
  if (ez) return ez.box;
  const g = graphUndKnopf(ctx, pfad) ?? stufeGraphUndKnopf(ctx, pfad);
  return g ? panelBoxen(g.graph, ordner)[g.knopf] : undefined;
}
