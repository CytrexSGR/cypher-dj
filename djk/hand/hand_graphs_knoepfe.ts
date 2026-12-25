// graphen {name}: the knob table of one graph. The catalogue entry only names the knobs (regler_namen); the server's parameter table
// (GET /geraete/panel?art=bk&graph=<name>) holds ranges and defaults read from the graph file, and the panel its units. This turns
// both into one row per knob. Display values go through the page's own maths (anzeigeWert), not a copy of it.
import { type Json } from './hand_core.ts';
import { anzeigeWert, type Parameter } from '../ui/devices_parameter.ts';
import { resolveName, withTitles, type GraphName } from './hand_graph_names.ts';
import { deviceCards } from '../ui/device_cards.ts';

type Antwort = { code: number; j: Json };
type Zeile = Record<string, unknown>;
const istZeile = (x: unknown): x is Zeile => x !== null && typeof x === 'object' && !Array.isArray(x);
const r6 = (x: number): number => Number(x.toPrecision(6));

// unit, format and musical note (`note`, from the box schema, ADR 047; the row calls it `hinweis`) of the panel control bound to a parameter (the hand reads them, the server writes them)
function steuerung(panel: unknown, name: string): { einheit?: string; format?: string; hinweis?: string; choices?: string[]; marks?: string[] } {
  const abschnitte = istZeile(panel) && Array.isArray(panel.sections) ? panel.sections : [];
  for (const a of abschnitte) {
    const regler = istZeile(a) && Array.isArray(a.controls) ? a.controls : [];
    for (const c of regler) {
      if (!istZeile(c) || !istZeile(c.bind) || c.bind.param !== name) continue;
      // a selector, or a knob that clicks into named steps: `choices`, position = index / (number of names - 1). The words around any other knob are only
      // `marks` of its scale (LP, off, HP): it takes every value between them, and read as a switch it would jump to its ends.
      const namen = Array.isArray(c.options) ? c.options : istZeile(c.scale) && Array.isArray(c.scale.labels) ? c.scale.labels : null;
      const stuft = Array.isArray(c.options) || typeof c.steps === 'number';
      return { ...(namen !== null && namen.length > 1 ? { [stuft ? 'choices' : 'marks']: namen.map(String) } : {}), ...(typeof c.unit === 'string' ? { einheit: c.unit } : {}), ...(typeof c.format === 'string' ? { format: c.format } : {}), ...(typeof c.note === 'string' ? { hinweis: c.note } : {}) };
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
    const start = q.start ?? q.vorgabe;
    return { k: `k${nr}`, nr, name, min: q.min, max: q.max, log: q.log, ...(q.mitte !== undefined ? { mitte: q.mitte } : {}),
      vorgabe_norm: start, vorgabe: r6(anzeigeWert(q, start)), ...steuerung((panel.j as Zeile).panel, q.name) };
  });
  // what the graph brings with it (server side, from the graph file): built-in delays, reverbs and free modulators, a slow default attack, one pitch only; present only when there is something
  const mit: [string, unknown][] = (['eingebaut', 'leise_vorgaben'] as const).filter((f) => Array.isArray((panel.j as Zeile)[f])).map((f) => [f, (panel.j as Zeile)[f]]);
  if (istZeile((panel.j as Zeile).tonhoehe)) mit.push(['tonhoehe', (panel.j as Zeile).tonhoehe]);   // wave 28 G2: the graph plays one pitch until a knob is opened
  if (Array.isArray((panel.j as Zeile).tief_regler)) mit.push(['tief_regler', (panel.j as Zeile).tief_regler]);   // wave 31 G5: knobs that add a sub of their own
  return { code: 200, j: { ...r.j, graphen: [{ ...g, knoepfe, ...Object.fromEntries(mit) }] } as Json };
}

// graphen: the catalogue answers every graph with its knob names (about 50 KB for 165 graphs), more than an agent can read in one answer.
// The hand shortens it; name and voll give the full entries. A device with a card (ui/device_cards.ts) is listed with its line and roles, so the
// whole stock can be scanned in one answer; asked for one device by name, the whole card comes with it.
type GraphEintrag = { name?: unknown; titel?: unknown; art?: unknown; kategorie?: unknown; text?: unknown; card_line?: unknown };
const cardOf = (g: GraphEintrag) => (typeof g.name === 'string' ? deviceCards().get(g.name) : undefined);
// "tech_house", "Tech-House" and "tech house" are one genre
const plain = (s: string): string => s.toLowerCase().replace(/[_-]+/g, ' ').trim();
const asked = (x: unknown): string | null => (typeof x === 'string' && x.trim() ? plain(x) : null);
export function graphenForm(r: { code: number; j: Json }, p: Json): { code: number; j: Json } {
  if (r.code !== 200 || r.j === null || typeof r.j !== 'object' || !Array.isArray((r.j as Json).graphen)) return r;
  const alle = (r.j as Json).graphen as GraphEintrag[];
  const rest = withTitles('graphen', r.j as Json, alle as GraphName[]);   // belegt names graphs too
  if (typeof p.name === 'string') {
    const found = resolveName(alle as GraphName[], p.name);   // the id, or the title a person reads
    if (found.refusal) return { code: 404, j: { ...found.refusal } };
    const g = alle.find((x) => x.name === found.name);
    if (!g) return { code: 404, j: { fehler: 'graph_unbekannt', text: `no graph named ${p.name}; call graphen with text to search` } };
    const { card_line: _doppelt, ...eintrag } = g;   // the card carries the line
    const card = cardOf(g);
    return { code: 200, j: { ...rest, graphen: [card ? { ...eintrag, card } : eintrag] } };
  }
  if (p.voll === true) return r;
  const worte = typeof p.text === 'string' ? p.text.toLowerCase().split(/\s+/).filter(Boolean) : [];
  const role = asked(p.role), genre = asked(p.genre);
  const passt = (g: GraphEintrag) => {
    const card = cardOf(g);
    if (p.art !== undefined && g.art !== p.art) return false;
    if (role !== null && !card?.roles.some((x) => plain(x) === role)) return false;
    if (genre !== null && !card?.genres.some((x) => plain(x) === genre || x === 'any')) return false;
    const felder = [g.name, g.titel, g.kategorie, g.text, card?.line, card?.roles.join(' '), card?.genres.join(' ')];
    return worte.every((w) => felder.some((f) => typeof f === 'string' && f.toLowerCase().includes(w)));
  };
  const mitText = p.art !== undefined || worte.length > 0;
  const graphen = alle.filter(passt).map((g) => {
    const card = cardOf(g);
    return { name: g.name, ...(typeof g.titel === 'string' && g.titel !== g.name ? { titel: g.titel } : {}), art: g.art, kategorie: g.kategorie ?? null,
      ...(card ? { line: card.line, roles: card.roles } : mitText ? { text: g.text ?? null } : {}) };
  });
  return { code: 200, j: { ...rest, graphen, zahl: graphen.length, gesamt: alle.length } };
}
