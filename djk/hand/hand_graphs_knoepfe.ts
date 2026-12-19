// graphen {name}: the knob table of one graph. The catalogue entry only names the knobs (regler_namen); the server's parameter table
// (GET /geraete/panel?art=bk&graph=<name>) holds ranges and defaults read from the graph file, and the panel its units. This turns
// both into one row per knob. Display values go through the page's own maths (anzeigeWert), not a copy of it.
import { type Json } from './hand_core.ts';
import { anzeigeWert, type Parameter } from '../ui/devices_parameter.ts';

type Antwort = { code: number; j: Json };
type Zeile = Record<string, unknown>;
const istZeile = (x: unknown): x is Zeile => x !== null && typeof x === 'object' && !Array.isArray(x);
const r6 = (x: number): number => Number(x.toPrecision(6));

// unit, format and musical note (`note`, from the box schema, ADR 047; the row calls it `hinweis`) of the panel control bound to a parameter (the hand reads them, the server writes them)
function steuerung(panel: unknown, name: string): { einheit?: string; format?: string; hinweis?: string } {
  const abschnitte = istZeile(panel) && Array.isArray(panel.sections) ? panel.sections : [];
  for (const a of abschnitte) {
    const regler = istZeile(a) && Array.isArray(a.controls) ? a.controls : [];
    for (const c of regler) {
      if (!istZeile(c) || !istZeile(c.bind) || c.bind.param !== name) continue;
      return { ...(typeof c.unit === 'string' ? { einheit: c.unit } : {}), ...(typeof c.format === 'string' ? { format: c.format } : {}), ...(typeof c.note === 'string' ? { hinweis: c.note } : {}) };
    }
  }
  return {};
}

/** `panel` undefined: the call asked for no single graph, the answer stays as it is. */
export function knoepfeForm(r: Antwort, panel: Antwort | undefined): Antwort {
  if (panel === undefined || r.code !== 200 || !istZeile(r.j) || !Array.isArray(r.j.graphen) || r.j.graphen.length !== 1 || !istZeile(r.j.graphen[0])) return r;
  const g = r.j.graphen[0];
  const mitFehler = (): Antwort => ({ code: 200, j: { ...r.j, graphen: [{ ...g, knoepfe: null,
    knoepfe_fehler: { code: panel.code, fehler: istZeile(panel.j) && typeof panel.j.fehler === 'string' ? panel.j.fehler : 'unbekannt' } }] } as Json });
  if (panel.code !== 200 || !istZeile(panel.j) || !Array.isArray(panel.j.parameter)) return mitFehler();
  const namen = istZeile(g.regler_namen) ? g.regler_namen : {};
  const tabelle = new Map<number, Parameter>();
  for (const q of panel.j.parameter as Parameter[]) {
    const n = /^k([1-9][0-9]?)$/.exec(String(q?.name));
    if (n) tabelle.set(Number(n[1]), q);
  }
  const nummern = [...new Set([...tabelle.keys(), ...Object.keys(namen).map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 64)])].sort((a, b) => a - b);
  const knoepfe = nummern.map((nr) => {
    const q = tabelle.get(nr);
    const name = typeof namen[String(nr)] === 'string' ? (namen[String(nr)] as string) : (q?.label ?? `Knob ${nr}`);
    if (q === undefined) return { k: `k${nr}`, nr, name, min: null, max: null };
    return { k: `k${nr}`, nr, name, min: q.min, max: q.max, log: q.log, ...(q.mitte !== undefined ? { mitte: q.mitte } : {}),
      vorgabe_norm: q.vorgabe, vorgabe: r6(anzeigeWert(q, q.vorgabe)), ...steuerung((panel.j as Zeile).panel, q.name) };
  });
  // what the graph brings with it (server side, from the graph file): built-in delays, reverbs and free modulators, a slow default attack, one pitch only; present only when there is something
  const mit: [string, unknown][] = (['eingebaut', 'leise_vorgaben'] as const).filter((f) => Array.isArray((panel.j as Zeile)[f])).map((f) => [f, (panel.j as Zeile)[f]]);
  if (istZeile((panel.j as Zeile).tonhoehe)) mit.push(['tonhoehe', (panel.j as Zeile).tonhoehe]);   // wave 28 G2: the graph plays one pitch until a knob is opened
  if (Array.isArray((panel.j as Zeile).tief_regler)) mit.push(['tief_regler', (panel.j as Zeile).tief_regler]);   // wave 31 G5: knobs that add a sub of their own
  return { code: 200, j: { ...r.j, graphen: [{ ...g, knoepfe, ...Object.fromEntries(mit) }] } as Json };
}
