// The printed value of a learned Baukasten knob (ADR 048): `text` of an assignment in GET /lernen, e.g. "450 ms", "4.3 kHz", "+12 st", "1/8.", "Saw". The text comes from ONE
// formatter, public/value_text.js (the readout of the housings), applied to the panel control that binds the knob: the panel describes the element (format, unit, scale
// labels, steps, readout), the graph gives its range. A knob without panel control, without range or without value has no text, and a display then shows the number.
import fs from 'node:fs';
import path from 'node:path';
import { GRAPH_NAME, ladePanel, panelOrdner, graphenOrdner, type PanelAntwort } from '../../graphs.ts';
import type { BereichKontext } from '../../http/router.ts';
import { wertAlsText } from '../../public/value_text.js';
import { graphUndKnopf } from './beschriftung.ts';
import { pluginStelle, pluginText } from './plugin_stellen.ts';
import { autoPanel, parameterTabelle } from '../../devices_parameter.ts';

type Steuerung = Record<string, unknown>;
type Eintrag = { stand: string; antwort: PanelAntwort | null; steuerungen: Map<string, Steuerung> };
const zwischen = new Map<string, Eintrag>();
const mtime = (datei: string): number => { try { return fs.statSync(datei).mtimeMs; } catch { return -1; } };
const istObjekt = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/** {param: control} of the knob-like controls of a panel (the first control that binds a parameter wins). Pure. */
export function steuerungenVon(panel: unknown): Map<string, Steuerung> {
  const aus = new Map<string, Steuerung>();
  if (!istObjekt(panel)) return aus;
  for (const s of Array.isArray(panel.sections) ? panel.sections : []) {
    if (!istObjekt(s)) continue;
    for (const c of Array.isArray(s.controls) ? s.controls : []) {
      if (!istObjekt(c) || !istObjekt(c.bind) || typeof c.bind.param !== 'string') continue;
      if (!aus.has(c.bind.param)) aus.set(c.bind.param, c);
    }
  }
  return aus;
}

/** The panel answer of graph `name` with its controls, cached by the mtimes of the graph and panel files. A TAKT sample graph (`tk-<cutid>`) without panel of its own reads the `takt-stimme` panel. */
export function panelVonGraph(name: string, ordner: string): Eintrag {
  const panelDatei = (n: string) => path.join(panelOrdner(ordner), `${n}.json`);
  // a `tk-*` graph without panel of its own reads `takt-stimme`: that file belongs to the cache key too, or a changed panel would stay unseen until a restart
  const stand = `${mtime(path.join(ordner, `${name}.json`))}:${mtime(panelDatei(name))}${name.startsWith('tk-') ? `:${mtime(panelDatei('takt-stimme'))}` : ''}`;
  const schluessel = `${ordner}\0${name}`;
  const alt = zwischen.get(schluessel);
  if (alt && alt.stand === stand) return alt;
  let antwort = ladePanel(name, ordner);
  if (antwort && !antwort.panel && name.startsWith('tk-')) {
    const vorlage = ladePanel('takt-stimme', ordner);
    if (vorlage?.panel) antwort = { ...antwort, panel: vorlage.panel };
  }
  if (antwort && !antwort.panel) {   // no panel file at all (a graph of the user): the automatic panel, the one GET /graphen/panel serves and the page draws
    try {
      const geraet = { art: 'bk' as const, graph: name };
      const parameter = parameterTabelle(geraet, ordner);
      if (parameter.length) antwort = { ...antwort, panel: autoPanel(geraet, parameter, name) };
    } catch { /* no automatic panel: no text, the display shows the number */ }
  }
  const neu = { stand, antwort, steuerungen: steuerungenVon(antwort?.panel) };
  zwischen.set(schluessel, neu);
  return neu;
}

/** The text of knob `knopf` (a number as text) of graph `graph` at position `wert` (0..1), or undefined when the panel, its control or the range of the knob is unknown. */
export function knopfText(graph: string, knopf: string, wert: number | undefined, ordner: string = graphenOrdner(), nachbar: ((param: string) => number | undefined) | null = null): string | undefined {
  if (wert === undefined || !Number.isFinite(wert) || !GRAPH_NAME.test(graph) || !/^[1-9][0-9]*$/.test(knopf)) return undefined;
  const e = panelVonGraph(graph, ordner);
  const c = e.steuerungen.get(`k${knopf}`);
  if (!e.antwort || !c || !e.antwort.regler[knopf]) return undefined;
  try {
    const t = wertAlsText(c, `k${knopf}`, wert, e.antwort.regler, nachbar);
    return typeof t === 'string' && t !== '' ? t : undefined;
  } catch { return undefined; }
}

/** `text` of one assignment of GET /lernen: the value `wert` (0..1, value.ts) of the Baukasten knob `pfad` (erz/5/bk/3, spur/2/bk/3) printed as the housing prints it; undefined for any other target.
 *  `wertVon(pfad)` gives the value of another knob of the same device (a path of the same shape): the LFO rate prints a division name while its sync switch is on, as the STACK page does. */
export function zuordnungsText(ctx: Pick<BereichKontext, 'baukasten' | 'projekt'>, pfad: string, wert: number | undefined, ordner?: string, wertVon?: (pfad: string) => number | undefined): string | undefined {
  if (wert === undefined) return undefined;
  const ps = pluginStelle(pfad);   // a knob row of a plugin stage: the position as the plugin's parameter prints it (ADR 049)
  if (ps) return ps.lesung ? pluginText(ps.lesung, wert) : undefined;
  const gk = graphUndKnopf(ctx, pfad);
  const nachbar = wertVon ? (param: string) => wertVon(pfad.replace(/\/bk\/\d+$/, `/bk/${param.slice(1)}`)) : null;
  return gk ? knopfText(gk.graph, gk.knopf, wert, ordner, nachbar) : undefined;
}
