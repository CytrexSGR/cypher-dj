// Baukasten S12: the graph folder of the kern ($HOME/.config/cypherdj/baukasten, one folder for all instances) seen from the page
// server. Pure functions: list the graphs with their art and knob names, check a name. The kern checks again; this only keeps
// obviously wrong requests off the wire and tells the page what exists.
import { liesWavetable } from './sampler/wavetable.ts';
import crypto from 'node:crypto';
import { ALLE_STROEME, INSTRUMENT_STROEME, kanalVonStrom } from '../contract/streams.ts';
import { pultChainExtraSlots, pultContainerPfad, pultStreamSendTargets } from '../contract/pult.ts';
import fs from 'node:fs';
import { ablageOrdner } from './paths.ts';
import path from 'node:path';
import { liesSchnitt, type Ordner } from './sampler/schnitt.ts';
import { breakText, istBreakSchnitt } from './sampler/schnitt_kind.ts';
import { instrumentKategorieText } from './sampler/instrument.ts';
import { TROMMEL_KARTEN } from './project/trommel_map.ts';
import { tonKategorieText } from './sampler/tone.ts';
import { geraetFx, type FxRollen } from './devices_parameter.ts';
import { beschreibePanel } from './panel_schemata.ts';
import { normaleStifte, stiftEinzelFehler, STIFT_SPALTEN, STIFT_ZEILEN, type Steckfeld, type Stift } from './steckfeld.ts';
import { assignTitles, panelName } from './graph_titles.ts';
import { shortTitle } from './public/device_names.js';

export type GraphArt = 'instrument' | 'effekt';
/** `latenz`: samples the graph delays its signal at 48 kHz (0 = none), see graphLatenz. */
export type GraphEintrag = { name: string; art: GraphArt; regler_namen: Record<string, string>; latenz: number; kategorie?: string; prinzip?: string; text?: string;
  /** Picker tier (kategorien.json `stufe`): 'flagship' = listed first in the group Flagship; absent = simple. */ stufe?: 'flagship';
  /** true: a duplicate the instrument pickers do not offer (kategorien.json `verborgen`); the graph stays loadable by name. Absent = not hidden. */ verborgen?: boolean;
  /** true: a sampled sound (a generated smp-/tk-/ton-/ins- device or a sample library such as vcsl-*); the pickers file it under the closed group "Samples". */ sample?: true;
  /** Readable name for the pickers (1..40 characters); the file name stays as tooltip and search hit. Absent = the file name. */ anzeige?: string;
  /** Extra search words of the pickers (kategorien.json `tags`). */ tags?: string[];
  /** Tracker (D16), from the device register: the device runs its effect commands as jumps per tick; absent = smooth. */ fx_stufig?: true;
  /** Tracker (D16), from the device register: knob numbers of the roles slot, start and reverse (latched knobs); absent = no roles. */ rollen?: FxRollen;
  /** The name a person reads, unique in the list (graph_titles.ts); every entry of listeGraphen has one. */ titel?: string };
/** Instrument categories (ids of kategorien.json). `host` is the Surge/plugin entry the page adds itself, so no graph carries it by default, but it is valid. */
export const KATEGORIE_IDS = ['drums', 'bass', 'lead', 'pad', 'keys', 'textur', 'host', 'sampler'];
export const KATEGORIE_TEXT_MAX = 90;
/** Synthesis types of the instruments (`prinzip` of kategorien.json): the picker's second grouping axis next to the role (`kategorie`). The page adds the
 *  groups `host` and `sonst` (Other) itself; no graph carries them. */
export const PRINZIP_IDS = ['analog', 'wavetable', 'fm', 'physik', 'granular', 'sampler', 'drums', 'feedback'] as const;
export const ANZEIGE_MAX = 40;
export type KategorieEintrag = { kategorie: string; prinzip?: string; stufe?: 'flagship'; text: string; verborgen?: true; sample?: true; anzeige?: string; tags?: string[] };
export type GraphListe = { graphen: GraphEintrag[]; uebersprungen: string[] };

// Same rule as the kern (net_erz.cpp kit_name_ok): [a-z0-9_-], 1..32 characters. The graph name is the FILE name.
export const GRAPH_NAME = /^[a-z0-9_-]{1,32}$/;
/** Hidden candidate graphs of a station round: `kr-<12 hex>`; the lists skip them (project/sound_graphs.ts writes and deletes them). */
export const KR_NAME = /^kr-[0-9a-f]{12}$/;

// The kern always reads $HOME/.config/cypherdj/baukasten, whatever the instance. CYPHERDJ_BK_ORDNER is for tests.
export function graphenOrdner(): string {
  return ablageOrdner('geraete');
}

// Effect graphs have a node with art "eingang" (they sit as an insert on a channel), instruments do not.
function eintrag(name: string, text: string): GraphEintrag | null {
  let g: unknown;
  try { g = JSON.parse(text); } catch { return null; }
  if (typeof g !== 'object' || g === null || Array.isArray(g)) return null;
  const knoten = (g as { knoten?: unknown }).knoten;
  if (!Array.isArray(knoten)) return null;
  const effekt = knoten.some((k) => typeof k === 'object' && k !== null && (k as { art?: unknown }).art === 'eingang');
  const roh = (g as { regler_namen?: unknown }).regler_namen;
  const regler_namen: Record<string, string> = {};
  if (typeof roh === 'object' && roh !== null && !Array.isArray(roh)) {
    for (const [n, v] of Object.entries(roh)) if (/^([1-9]|[1-5][0-9]|6[0-4])$/.test(n) && typeof v === 'string' && v.length > 0) regler_namen[n] = v.slice(0, 40);
  }
  return { name, art: effekt ? 'effekt' : 'instrument', regler_namen, latenz: graphLatenz(g) };
}

// Latency of a graph in samples at 48 kHz, 0 when it adds none. The engine knows this only after translating the graph (instruments/modular_dsp
// uebersetzen.rs, Programm::latenz, D4); the page server does not link the engine, so this repeats the rule on the file: a limiter delays by
// round(vorlauf * 48) - 1 (vorlauf in ms, default 2), a falter or a labor with ueber = 1 (their default) by the half-band filter, 69 samples (eq_dsp
// ueberabtastung MITTE), and a node's latency is its own plus the largest latency of its inputs; edges with a delay (verzoegerung 1, or into a
// leitung's x) do not count; the graph's latency is the largest at an `ausgang`. Macros are expanded first, as the engine does (makro.rs aufloesen: inner nodes
// `<instance>/<node>`, inner edges, outer edges through the macro's `ein` and `aus`), so parallel latency blocks inside a macro count once, like in the engine. Keep in step with the engine.
export const LATENZ_SR = 48000;   // the engine runs its graphs at 48 kHz (cypher_bk_neu)
const LATENZ_HALBBAND = 69;
const LATENZ_FREI: Record<string, Record<string, number>> = { limiter: { vorlauf: 2 }, falter: { ueber: 1 }, labor: { ueber: 1 } };
type RohKnoten = { art?: unknown; [w: string]: unknown };
function knotenLatenz(k: RohKnoten): number {
  const art = typeof k.art === 'string' ? k.art : '';
  const w = (n: string): number => (typeof k[n] === 'number' ? (k[n] as number) : (LATENZ_FREI[art]?.[n] ?? 0));
  if (art === 'limiter') return Math.max(Math.round(Math.fround(w('vorlauf') * LATENZ_SR / 1000)), 1) - 1;
  if (art === 'falter') return w('ueber') === 1 ? LATENZ_HALBBAND : 0;
  if (art === 'labor') return Math.trunc(w('ueber')) === 0 || Math.trunc(w('ueber')) === 2 ? 0 : LATENZ_HALBBAND;
  return 0;
}
type RohKante = { von?: unknown; nach?: unknown; verzoegerung?: unknown };
const liste = (z: unknown): string[] => (typeof z === 'string' ? [z] : Array.isArray(z) ? z.filter((x): x is string => typeof x === 'string') : []);
/** The graph with every `makro:<name>` node replaced by the nodes and edges of the macro, like the engine's makro::aufloesen (no checks: the engine refuses what is malformed). */
function makrosAufloesen(knotenRoh: unknown[], kantenRoh: unknown[], makros: unknown): { knoten: RohKnoten[]; kanten: RohKante[] } {
  const defs = (typeof makros === 'object' && makros !== null ? makros : {}) as Record<string, { knoten?: unknown; kanten?: unknown; ein?: Record<string, unknown>; aus?: Record<string, unknown> }>;
  const instanz = new Map<string, (typeof defs)[string]>();
  const knoten: RohKnoten[] = [];
  const kanten: RohKante[] = [];
  for (const k of knotenRoh) {
    if (typeof k !== 'object' || k === null) continue;
    const kn = k as RohKnoten, art = typeof kn.art === 'string' ? kn.art : '';
    const m = art.startsWith('makro:') && typeof kn.id === 'string' ? defs[art.slice(6)] : undefined;
    if (!m || !Array.isArray(m.knoten)) { knoten.push(kn); continue; }
    instanz.set(kn.id as string, m);
    for (const ik of m.knoten) if (typeof ik === 'object' && ik !== null) knoten.push({ ...(ik as RohKnoten), id: `${kn.id}/${(ik as RohKnoten).id}` });
    for (const e of Array.isArray(m.kanten) ? m.kanten : []) {
      const { von, nach, verzoegerung } = (e ?? {}) as RohKante;
      if (typeof von === 'string' && typeof nach === 'string') kanten.push({ von: `${kn.id}/${von}`, nach: `${kn.id}/${nach}`, verzoegerung });
    }
  }
  for (const e of kantenRoh) {
    const { von, nach, verzoegerung } = (e ?? {}) as RohKante;
    if (typeof von !== 'string' || typeof nach !== 'string') continue;
    const [vk, vp] = von.split('.'), [nk, np] = nach.split('.');
    const vm = instanz.get(vk), nm = instanz.get(nk);
    const v = vm ? (typeof vm.aus?.[vp] === 'string' ? `${vk}/${vm.aus[vp]}` : null) : von;
    if (v === null) continue;
    if (nm) for (const z of liste(nm.ein?.[np])) kanten.push({ von: v, nach: `${nk}/${z}`, verzoegerung });
    else kanten.push({ von: v, nach, verzoegerung });
  }
  return { knoten, kanten };
}
export function graphLatenz(graph: unknown): number {
  const g = graph as { knoten?: unknown; kanten?: unknown; makros?: unknown } | null;
  if (typeof g !== 'object' || g === null || !Array.isArray(g.knoten)) return 0;
  const flach = makrosAufloesen(g.knoten, Array.isArray(g.kanten) ? g.kanten : [], g.makros);
  const knoten = new Map<string, RohKnoten>();
  for (const k of flach.knoten) if (typeof k.id === 'string') knoten.set(k.id, k);
  const ein = new Map<string, string[]>();   // node -> sources over edges without delay
  for (const e of flach.kanten) {
    const { von, nach, verzoegerung } = e;
    if (typeof von !== 'string' || typeof nach !== 'string') continue;
    const [vk] = von.split('.'), [nk, np] = nach.split('.');
    if (!knoten.has(vk) || !knoten.has(nk) || verzoegerung === 1 || (knoten.get(nk)?.art === 'leitung' && np === 'x')) continue;
    (ein.get(nk) ?? ein.set(nk, []).get(nk)!).push(vk);
  }
  const memo = new Map<string, number>(), offen = new Set<string>();
  const lat = (id: string): number => {
    const m = memo.get(id);
    if (m !== undefined) return m;
    if (offen.has(id)) return 0;   // a loop without delay: the engine refuses the graph
    offen.add(id);
    const k = knoten.get(id)!;
    const eigen = knotenLatenz(k);
    const r = eigen + Math.max(0, ...(ein.get(id) ?? []).map(lat));
    offen.delete(id);
    memo.set(id, r);
    return r;
  };
  let aus = 0;
  for (const [id, k] of knoten) if (k.art === 'ausgang') aus = Math.max(aus, lat(id));
  return aus;
}

/** kategorien.json ({graph: {kategorie, prinzip?, text}}) as installed next to the panels (<graph folder>/panels/kategorien.json, copied by djk-start). Entries that are not
 *  valid (unknown category, empty or over-long text) are left out; a missing or unreadable file gives {}. */
export function ladeKategorien(ordner: string = graphenOrdner()): Record<string, KategorieEintrag> {
  let roh: unknown;
  try { roh = JSON.parse(fs.readFileSync(path.join(ordner, 'panels', 'kategorien.json'), 'utf8')); } catch { return {}; }
  return pruefeKategorien(roh).gueltig;
}
let katKnown: { file: string; mtime: number; kat: Record<string, KategorieEintrag> } | null = null;
/** The category of one instrument, or undefined; the file is read again only when it changed (LIFE and the track labels ask per track). */
export function categoryOf(name: string, ordner: string = graphenOrdner()): string | undefined {
  return knownCategories(ordner)[name]?.kategorie;
}
function knownCategories(ordner: string): Record<string, KategorieEintrag> {
  const file = path.join(ordner, 'panels', 'kategorien.json');
  let mtime: number;
  try { mtime = fs.statSync(file).mtimeMs; } catch { return {}; }
  if (katKnown?.file !== file || katKnown.mtime !== mtime) katKnown = { file, mtime, kat: ladeKategorien(ordner) };
  return katKnown.kat;
}
export function pruefeKategorien(roh: unknown): { gueltig: Record<string, KategorieEintrag>; fehler: string[] } {
  const gueltig: Record<string, KategorieEintrag> = {}, fehler: string[] = [];
  if (typeof roh !== 'object' || roh === null || Array.isArray(roh)) return { gueltig, fehler: ['kategorien.json is not an object'] };
  for (const [n, v] of Object.entries(roh)) {
    const e = v as { kategorie?: unknown; text?: unknown };
    if (typeof e?.kategorie !== 'string' || !KATEGORIE_IDS.includes(e.kategorie)) { fehler.push(`${n}: kategorie must be one of ${KATEGORIE_IDS.join(', ')}`); continue; }
    if (typeof e.text !== 'string' || !e.text.trim() || e.text.length > KATEGORIE_TEXT_MAX) { fehler.push(`${n}: text must be 1..${KATEGORIE_TEXT_MAX} characters`); continue; }
    // prinzip is optional on read (an older install has none); a wrong one is reported but the entry stays, without it
    const p = (v as { prinzip?: unknown }).prinzip;
    const prinzipOk = typeof p === 'string' && (PRINZIP_IDS as readonly string[]).includes(p);
    if (p !== undefined && !prinzipOk) fehler.push(`${n}: prinzip must be one of ${PRINZIP_IDS.join(', ')}`);
    // verborgen is optional on read (an older install has none); only `true` hides, a non-boolean is reported and the entry stays without it
    const vb = (v as { verborgen?: unknown }).verborgen;
    if (vb !== undefined && typeof vb !== 'boolean') fehler.push(`${n}: verborgen must be true or false`);
    // stufe is optional: only "flagship" counts, absent means simple; any other value is reported and the entry stays without it
    const st = (v as { stufe?: unknown }).stufe;
    if (st !== undefined && st !== 'flagship') fehler.push(`${n}: stufe must be "flagship" or absent`);
    // sample (boolean), anzeige (1..ANZEIGE_MAX characters) and tags (a list of short words) are optional; a wrong one is reported and the entry stays without it
    const sa = (v as { sample?: unknown }).sample;
    if (sa !== undefined && typeof sa !== 'boolean') fehler.push(`${n}: sample must be true or false`);
    const an = (v as { anzeige?: unknown }).anzeige;
    const anzeigeOk = typeof an === 'string' && an.trim() !== '' && an.length <= ANZEIGE_MAX;
    if (an !== undefined && !anzeigeOk) fehler.push(`${n}: anzeige must be 1..${ANZEIGE_MAX} characters`);
    const tg = (v as { tags?: unknown }).tags;
    const tagsOk = Array.isArray(tg) && tg.length > 0 && tg.every((t) => typeof t === 'string' && t.trim() !== '' && t.length <= 20);
    if (tg !== undefined && !tagsOk) fehler.push(`${n}: tags must be a list of words of 1..20 characters`);
    gueltig[n] = { kategorie: e.kategorie, ...(prinzipOk ? { prinzip: p } : {}), ...(st === 'flagship' ? { stufe: 'flagship' as const } : {}), text: e.text, ...(vb === true ? { verborgen: true as const } : {}),
      ...(sa === true ? { sample: true as const } : {}), ...(anzeigeOk ? { anzeige: an } : {}), ...(tagsOk ? { tags: tg as string[] } : {}) };
  }
  return { gueltig, fehler };
}

const gekuerzt = (t: string): string => (t.length <= ANZEIGE_MAX ? t : `${t.slice(0, ANZEIGE_MAX - 1).trimEnd()}\u2026`);
const quellNameVon = (ref: string): string => (ref.split('/').pop() ?? ref).replace(/\.[a-z0-9]{2,5}$/i, '');
/** The picker name of a cut: `<cut name> · <source name>`. A loop, module, file or path source has a readable name; a catalog source is a hash, resolved through
 *  `o.katalogName` (row name, else title and artist). With no such name (no catalog, unknown row) the time the cut was made tells two cuts of one name apart.
 *  When the source name is the cut name, it is not repeated. */
function anzeigeSchnitt(s: { name: string; quelle: { art: string; ref: string }; erstellt?: string }, o: Ordner = {}): string {
  let q: string;
  if (s.quelle.art !== 'katalog') q = quellNameVon(s.quelle.ref);
  else {
    let k: string | null = null;
    try { k = o.katalogName?.(s.quelle.ref) ?? null; } catch { /* an unreadable catalog: the fallback below */ }
    const m = /^(\d{4})-(\d{2}-\d{2})T(\d{2}:\d{2})/.exec(s.erstellt ?? '');
    q = k !== null && k.trim() !== '' ? k.trim() : m ? `${m[2]} ${m[3]}` : '';
  }
  const n = s.name.trim();
  return gekuerzt(q === '' || q.toLowerCase() === n.toLowerCase() ? n : `${n} \u00b7 ${q}`);
}
/** Two devices never share a picker name. Equal names are told apart by the time their cut was made (`stempel`, `MM-DD HH:MM`, both get it);
 *  only what is still equal after that gets ` (2)`, ` (3)` in file name order. */
function eindeutigeAnzeigen(graphen: GraphEintrag[], stempel: Map<string, string> = new Map()): void {
  const zaehl = new Map<string, number>();
  for (const g of graphen) if (g.anzeige !== undefined) zaehl.set(g.anzeige, (zaehl.get(g.anzeige) ?? 0) + 1);
  for (const g of graphen) {
    const st = stempel.get(g.name);
    if (g.anzeige === undefined || (zaehl.get(g.anzeige) ?? 0) < 2 || st === undefined) continue;
    const m = ` \u00b7 ${st}`;
    if (g.anzeige.endsWith(m)) continue;
    g.anzeige = `${g.anzeige.slice(0, ANZEIGE_MAX - m.length).trimEnd()}${m}`;
  }
  const gesehen = new Map<string, number>();
  for (const g of graphen) {
    if (g.anzeige === undefined) continue;
    const n = (gesehen.get(g.anzeige) ?? 0) + 1;
    gesehen.set(g.anzeige, n);
    if (n > 1) g.anzeige = `${g.anzeige.slice(0, ANZEIGE_MAX - String(n).length - 3).trimEnd()} (${n})`;
  }
}

/** `o` is the sampler store (cuts, tones, instruments) the generated devices are named from; absent = the default folders. */
export function listeGraphen(ordner: string = graphenOrdner(), o: Ordner = {}, fxVon: (graph: string) => { stufig: boolean; rollen: FxRollen } = geraetFx): GraphListe {
  const graphen: GraphEintrag[] = [], uebersprungen: string[] = [];
  let dateien: string[] = [];
  try { dateien = fs.readdirSync(ordner).filter((d) => d.endsWith('.json')); } catch { /* no folder: empty list */ }
  for (const d of dateien.sort()) {
    const name = d.slice(0, -5);
    if (KR_NAME.test(name)) continue;   // a candidate graph of a station round (find sound part 2): hidden
    if (!GRAPH_NAME.test(name)) { uebersprungen.push(name); continue; }
    let text: string;
    try { text = fs.readFileSync(path.join(ordner, d), 'utf8'); } catch { uebersprungen.push(name); continue; }
    const e = eintrag(name, text);
    if (e) graphen.push(e); else uebersprungen.push(name);
  }
  graphen.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const kat = ladeKategorien(ordner);   // instruments only; entries without one carry no fields (the page files them under "Other")
  for (const g of graphen) if (g.art === 'instrument' && kat[g.name]) { g.kategorie = kat[g.name].kategorie; if (kat[g.name].prinzip) g.prinzip = kat[g.name].prinzip; if (kat[g.name].stufe) g.stufe = kat[g.name].stufe; g.text = kat[g.name].text; if (kat[g.name].verborgen) g.verborgen = true;
    if (kat[g.name].sample) g.sample = true; if (kat[g.name].anzeige) g.anzeige = kat[g.name].anzeige; if (kat[g.name].tags) g.tags = kat[g.name].tags; }
  // Sampler A1 D10: the generated devices of the cut store (smp-<id>) belong to the category `sampler`, named after their cut; no entry of kategorien.json.
  // A cut that reads as a chopped break (schnitt_kind.ts) is filed under the role `drums` with its own text.
  const stempel = new Map<string, string>();
  for (const g of graphen) {
    if (g.art !== 'instrument' || !g.name.startsWith('smp-')) continue;
    g.kategorie = 'sampler';
    g.prinzip = 'sampler';
    const schnitt = liesSchnitt(g.name.slice(4), o);
    const zeit = /^\d{4}-(\d{2}-\d{2})T(\d{2}:\d{2})/.exec(schnitt?.erstellt ?? ''); if (zeit) stempel.set(g.name, `${zeit[1]} ${zeit[2]}`);
    g.sample = true;
    g.anzeige = schnitt ? anzeigeSchnitt(schnitt, o) : `Sliced sample \u00b7 ${g.name.slice(4)}`.slice(0, ANZEIGE_MAX);
    g.text = schnitt ? `Slices of ${schnitt.name}`.slice(0, KATEGORIE_TEXT_MAX) : 'Sliced sample';
    // a chopped break plays as drums: the role axis of the pickers files it under Drums, the type axis keeps it under Sampler
    if (schnitt && istBreakSchnitt(schnitt)) { g.kategorie = 'drums'; g.text = breakText(schnitt); }
  }
  // TAKT voice: the derived graphs of a library sample (tk-<cut id>) are filed under `sampler`, named after their cut
  for (const g of graphen) {
    if (g.art !== 'instrument' || !g.name.startsWith('tk-')) continue;
    g.kategorie = 'sampler';
    g.prinzip = 'sampler';
    // a drum machine sound has its cut in `<cut store>/takt/` (sampler/bar_sound.ts), a cut of the TAKT demo tool in the store itself
    const schnitt = liesSchnitt(g.name.slice(3), o) ?? liesSchnitt(g.name.slice(3), { ...o, ordner: path.join(o.ordner ?? ablageOrdner('sampler'), 'takt') });
    g.text = schnitt ? `TAKT voice · ${schnitt.name}`.slice(0, KATEGORIE_TEXT_MAX) : 'TAKT voice';
    // the same cut as the smp- device with the same id, as a one-voice TAKT voice: a duplicate the pickers do not offer (the TAKT demo keeps it through `behalte`)
    g.sample = true; g.verborgen = true;
    g.anzeige = schnitt ? gekuerzt(`${anzeigeSchnitt(schnitt, o)} (TAKT)`) : `TAKT voice \u00b7 ${g.name.slice(3)}`.slice(0, ANZEIGE_MAX);
  }
  // Sampler C: the generated tones (ton-<cut>-<n>) are filed under `sampler` as well; the text names the tone and its root
  for (const g of graphen) {
    if (g.art !== 'instrument' || !g.name.startsWith('ton-')) continue;
    g.kategorie = 'sampler';
    g.prinzip = 'sampler';
    g.text = tonKategorieText(g.name, o);
    g.sample = true; g.anzeige = gekuerzt(g.text.startsWith('Tone from') ? `Tone \u00b7 ${g.name.slice(4)}` : g.text);
  }
  // Sample player stage 2: the generated instruments (ins-<id>) are filed under `sampler` too
  for (const g of graphen) {
    if (g.art !== 'instrument' || !g.name.startsWith('ins-')) continue;
    g.kategorie = 'sampler';
    g.prinzip = 'sampler';
    g.text = instrumentKategorieText(g.name, o);
    g.sample = true; g.anzeige = gekuerzt(g.text.startsWith('Instrument \u00b7 ') ? g.text.slice('Instrument \u00b7 '.length) : `Instrument \u00b7 ${g.name.slice(4)}`);
  }
  // WAVETABLE from a recording (wt-<id>): a synth sound, not a sample device; named after its source
  for (const g of graphen) {
    if (g.art !== 'instrument' || !g.name.startsWith('wt-')) continue;
    const w = liesWavetable(g.name, o);
    g.kategorie = 'lead';
    g.prinzip = 'wavetable';
    g.text = w ? `Wavetable of ${w.name}`.slice(0, KATEGORIE_TEXT_MAX) : 'Wavetable of a recording';
    g.anzeige = gekuerzt(`Wavetable \u00b7 ${w?.name ?? g.name.slice(3)}`);
  }
  eindeutigeAnzeigen(graphen, stempel);
  assignTitles(graphen, ordner);
  // tracker D16: the register's description of a device (a graph `amiga-<id>` takes the entry of `amiga`); an entry without the fields stays as it was
  for (const g of graphen) {
    if (g.art !== 'instrument') continue;
    const fx = fxVon(g.name);
    if (fx.stufig) g.fx_stufig = true;
    if (Object.keys(fx.rollen).length > 0) g.rollen = fx.rollen;
  }
  return { graphen, uebersprungen };
}

/** The sample files a graph names (`datei` of its nodes: a convolution impulse, a sampler pack, a granular source), in file order without duplicates.
 *  Unknown or unreadable graph: none. The core reads them from <graph folder>/samples and refuses the WHOLE playback when one is not readable. */
export function graphDateien(name: string, ordner: string = graphenOrdner()): string[] {
  if (!GRAPH_NAME.test(name)) return [];
  let g: unknown;
  try { g = JSON.parse(fs.readFileSync(path.join(ordner, `${name}.json`), 'utf8')); } catch { return []; }
  const knoten = (g as { knoten?: unknown } | null)?.knoten;
  if (!Array.isArray(knoten)) return [];
  const aus: string[] = [];
  for (const k of knoten) {
    const d = (k as { datei?: unknown } | null)?.datei;
    if (typeof d === 'string' && d !== '' && !aus.includes(d)) aus.push(d);
  }
  return aus;
}

/** Does the graph take a note number as a slot and not as a pitch: a sampler node in note-select mode (`noten_wahl` 1)? Unknown or unreadable graph: no. */
export function graphPlaysSlots(name: string, ordner: string = graphenOrdner()): boolean {
  if (!GRAPH_NAME.test(name)) return false;
  let g: unknown;
  try { g = JSON.parse(fs.readFileSync(path.join(ordner, `${name}.json`), 'utf8')); } catch { return false; }
  const knoten = (g as { knoten?: unknown } | null)?.knoten;
  return Array.isArray(knoten) && knoten.some((k) => (k as { art?: unknown } | null)?.art === 'sampler' && (k as { noten_wahl?: unknown }).noten_wahl === 1);
}

/** The sample files of a graph that are not (readable) in <graph folder>/samples. */
export function graphDateiFehlt(name: string, ordner: string = graphenOrdner()): string[] {
  return graphDateien(name, ordner).filter((d) => {
    try { return !fs.statSync(path.join(ordner, 'samples', d)).isFile(); } catch { return true; }
  });
}

/** The title of one graph for a text of the server, without reading the whole folder; the name itself for an unknown graph. A generated sample
 *  device reads its panel title here (the list names it from the sample store). Kept for two seconds: the displays ask several times a second. */
export function graphTitel(name: string, ordner: string = graphenOrdner()): string {
  if (!GRAPH_NAME.test(name)) return name;
  const key = `${ordner}/${name}`, kept = titleMemo.get(key), now = Date.now();
  if (kept && now - kept.read < 2000) return kept.title;
  const title = knownCategories(ordner)[name]?.anzeige ?? panelName(name, ordner) ?? name;
  titleMemo.set(key, { read: now, title });
  return title;
}
const titleMemo = new Map<string, { read: number; title: string }>();
/** An answer with `graph_titel` beside every `graph` field that names a graph with a title of its own (for the places and chains the agent reads). */
export function withGraphTitles<T>(value: T): T {
  if (Array.isArray(value)) return value.map(withGraphTitles) as T;
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).flatMap(([k, v]) => {
    const title = k === 'graph' && typeof v === 'string' && v ? graphTitel(v) : null;
    return title !== null && title !== v ? [[k, v], ['graph_titel', title]] : [[k, withGraphTitles(v)]];
  })) as T;
}
/** The short title as an extra field of an answer that names a graph (`klang_titel` beside `klang`); nothing without a title of its own. */
export function klangTitle(graph: string | null | undefined): { klang_titel?: string } {
  const title = graph ? shortTitle(graphTitel(graph)) : '';
  return title && title !== graph ? { klang_titel: title } : {};
}

export function findeGraph(name: string, ordner: string = graphenOrdner()): GraphEintrag | null {
  if (!GRAPH_NAME.test(name)) return null;
  try { return eintrag(name, fs.readFileSync(path.join(ordner, `${name}.json`), 'utf8')); } catch { return null; }
}

// S17: sha256 (hex) of the graph file bytes, the fingerprint a project snapshot stores. null for a bad name, a missing or unreadable file.
export function graphHash(name: string, ordner: string = graphenOrdner()): string | null {
  if (!GRAPH_NAME.test(name)) return null;
  try { return crypto.createHash('sha256').update(fs.readFileSync(path.join(ordner, `${name}.json`))).digest('hex'); } catch { return null; }
}

// Where a graph can go (container core M9, D2). Instruments: the stream channels `erz/<n>` of the instrument streams of the shared table
// (djk/contract/streams.ts: erz/2, erz/3, erz/5..7, erz/9, erz/10), served by the Erzeuger; stream 1 runs in kit mode, its notes are kit indices.
// Effects: the container strips deck/1, deck/2, pad/1, pad/2 (/k/kanal/graph), the send returns fx/3, fx/4, the DJ master sum (`master`) and every stream
// channel erz/<n>, where the effect becomes a bk insert on the strom track of the strudel module (a project edit).
// A stream channel holds one graph: an instrument graph or the bk insert of its strom track, not both (POST /graph says `belegt`).
export const INSTRUMENT_KANAELE: string[] = INSTRUMENT_STROEME.map((s) => kanalVonStrom(s) as string);
export const EFFEKT_KANAELE = [...pultContainerPfad, ...pultStreamSendTargets, 'master', ...ALLE_STROEME.map((s) => kanalVonStrom(s) as string), ...pultChainExtraSlots];
export const GRAPH_KANAELE = [...new Set([...INSTRUMENT_KANAELE, ...EFFEKT_KANAELE])];

// Kern restart (Kanban t_e998388c): the kern keeps no graph over a restart, the page server loads again what was loaded. `vorher` is the server's map
// before it clears it, `besitzer` the source of the last load per channel (unknown counts as andreas: a graph that was sounding comes back), and
// `projektKanaele` the channels of the open project's sound snapshot, which the project restore (session.ts nachNeustart) loads itself.
export function graphenNachNeustart(vorher: Record<string, string>, besitzer: Record<string, string>, projektKanaele: readonly string[]): { kanal: string; name: string; besitzer: string }[] {
  return Object.entries(vorher)
    .filter(([kanal, name]) => name !== '' && GRAPH_KANAELE.includes(kanal) && !projektKanaele.includes(kanal))
    .map(([kanal, name]) => ({ kanal, name, besitzer: besitzer[kanal] === 'cypher' ? 'cypher' : 'andreas' }));
}

// ---- Front panels (sidecar files) -----------------------------------------------------------------------------------------------
// A panel is a separate description of how a graph's knobs are laid out on the page: <graph folder>/panels/<graph>.json, format
// "cypherdj-panel/2" (v1 "baukasten-panel/1" files are read as v2). The graph file stays untouched (the core rejects unknown keys and its sha256 is a project fingerprint). The
// folder scan above reads only top-level *.json, so the subfolder is inert for it. Range and scaling come from the graph's `regler`
// nodes, never from the panel; the scaling itself lives in public/panel_skala.js (shared with the page).
import { FORMATE } from './public/panel_skala.js';
import { GLYPHEN } from './public/panel_glyphen.js';
import { BK_REGLER_ZAHL } from './project/modular.ts';

/** `mitte`: value at knob position 0.5 (absent: the plain range). `vorgabe`: the knob position the graph starts at (0.5 where the node has none). */
export type ReglerBereich = { min: number; max: number; log: boolean; mitte?: number; vorgabe: number; rastet?: 1 };
export type ReglerBereiche = Record<string, ReglerBereich>;
export type PanelAntwort = { name: string; art: GraphArt; regler: ReglerBereiche; panel: Record<string, unknown> | null; fehler: string[] };

export const AKZENTE = ['rot', 'orange', 'gelb', 'gruen', 'tuerkis', 'blau', 'violett'];
export const GERAET_ARTEN = ['bk', 'rb338', 'surge', 'plugin'];
export const PANEL_FORMATE = ['baukasten-panel/1', 'cypherdj-panel/2'];
const PANEL_V1 = 'baukasten-panel/1', PANEL_V2 = 'cypherdj-panel/2';
const PANEL_ID = /^[a-z0-9_-]{1,24}$/;
const TYPEN = ['knob', 'fader', 'switch', 'selector', 'xy', 'value', 'label', 'spacer', 'huelle', 'lfoform', 'filterkurve', 'wavetable', 'spektrum', 'lever', 'touchpad', 'matrix'];
const ANZEIGEN = ['huelle', 'lfoform', 'filterkurve', 'wavetable', 'spektrum'];   // displays: bind nothing, never sent to the engine
const MIT_BIND = ['knob', 'fader', 'switch', 'selector', 'lever'];
// Optional element description fields (ADR 046): `steps` (stage count of a stepped element), `display` (how it is drawn), `role`, `prio`, `short` and `note` (one factual musical sentence of the box schema, for agents and tooltips) on a control, `readout` (ADR 048: how a value of the element is printed where it is not the housing's own readout, one of READOUTS in public/value_text.js) and `sync` (ADR 048: the param of the switch that turns a `rate` knob into a note division);
// `role`, `with` and `schema` (ADR 047: the id of the box schema the section is an instance of) on a section. Absent fields read as the fallback rule: a selector
// is a select, everything else a knob, role setup, no schema. Never written into a graph.
export const STEUER_FELDER = ['steps', 'display', 'role', 'prio', 'short', 'note', 'readout', 'sync'];
export const READOUT_ARTEN = ['percent', 'time', 'hz', 'db', 'st', 'ct', 'count', 'pan', 'plain2', 'st_int', 'ct_int', 'hz_khz2', 'time_ms1', 'db_1dp', 'degrees', 'rate'];   // READOUTS of public/value_text.js (a test compares them)
export const SEKTION_FELDER = ['role', 'with', 'schema'];
export const SCHEMA_ID = /^[a-z0-9_-]{1,24}(\.[a-z0-9_-]{1,24}){0,2}$/;   // `filter`, `rawline.filter`, `fx-echo.time` (a machine named like its graph)
export const ANZEIGEARTEN = ['knob', 'select'];
export const ROLLEN = ['play', 'setup'];
export const STEPS_MAX = 128, SELECT_STEPS_MAX = 16;   // a detented knob may have many stages; a select is a button of the controllers (`stufen` 2..16)
const MIT_ZONEN = ['lever', 'touchpad'];   // `zones`: 1..8 short texts beside the sections of the travel / the field

export function panelOrdner(ordner: string = graphenOrdner()): string { return path.join(ordner, 'panels'); }

/** {nr: {min, max, log, mitte?, vorgabe}} of the graph's `regler` nodes (first node per number wins). Entries the engine would refuse are left out. */
export function reglerBereiche(graph: unknown): ReglerBereiche {
  const aus: ReglerBereiche = {};
  const knoten = (graph as { knoten?: unknown } | null)?.knoten;
  if (!Array.isArray(knoten)) return aus;
  for (const k of knoten) {
    if (typeof k !== 'object' || k === null || (k as { art?: unknown }).art !== 'regler') continue;
    const { nr, min, max, log, mitte, vorgabe, rastet } = k as { rastet?: unknown; nr?: unknown; min?: unknown; max?: unknown; log?: unknown; mitte?: unknown; vorgabe?: unknown };
    if (typeof nr !== 'number' || !Number.isInteger(nr) || nr < 1 || nr > BK_REGLER_ZAHL || String(nr) in aus) continue;
    if (typeof min !== 'number' || typeof max !== 'number' || !Number.isFinite(min) || !Number.isFinite(max)) continue;
    const l = log === 1 || log === true;
    if (l && !(min > 0 && max > 0)) continue;   // the engine refuses this node (uebersetzen.rs)
    let v = 0.5;
    if (vorgabe !== undefined) {
      if (typeof vorgabe !== 'number' || !(vorgabe >= 0 && vorgabe <= 1)) continue;   // the engine refuses this node
      v = vorgabe;
    }
    const r: { rastet?: 1 } = rastet === 1 ? { rastet: 1 } : {};   // latched knob, INTERFACES 4.8; absent otherwise
    if (mitte === undefined) { aus[String(nr)] = { min, max, log: l, vorgabe: v, ...r }; continue; }
    // the engine refuses a mitte that is not strictly between min and max, one with a vorgabe other than 0.5, and (log) one with min <= 0
    if (typeof mitte !== 'number' || v !== 0.5 || !((min < mitte && mitte < max) || (max < mitte && mitte < min)) || (l && !(min > 0))) continue;
    aus[String(nr)] = { min, max, log: l, mitte, vorgabe: v, ...r };
  }
  return aus;
}

/** The `regler` ranges of the graph file `<name>.json` in the graph folder (first node per number wins); null when the file is unknown or unreadable. */
export function reglerVonGraph(graphName: string, ordner: string = graphenOrdner()): ReglerBereiche | null {
  if (!GRAPH_NAME.test(graphName)) return null;
  let g: unknown;
  try { g = JSON.parse(fs.readFileSync(path.join(ordner, `${graphName}.json`), 'utf8')); } catch { return null; }
  return reglerBereiche(g);
}

const klingtCache = new Map<string, { mtimeMs: number; klingt: boolean }>();
/** True when a note on this graph rings for its own length on a machine track: a polyphonic instrument (several voices, no drum kit of
 *  trommel_map.ts). False for an unknown graph, which keeps the machine rule (a hit ends at the next start of the track). */
export function klingtAus(graphName: string, ordner: string = graphenOrdner()): boolean {
  if (!GRAPH_NAME.test(graphName) || Object.hasOwn(TROMMEL_KARTEN, graphName)) return false;
  const datei = path.join(ordner, `${graphName}.json`);
  let mtimeMs: number;
  try { mtimeMs = fs.statSync(datei).mtimeMs; } catch { klingtCache.delete(datei); return false; }
  const da = klingtCache.get(datei);
  if (da && da.mtimeMs === mtimeMs) return da.klingt;
  let klingt = false;
  try {
    const g = JSON.parse(fs.readFileSync(datei, 'utf8')) as { stimmen?: unknown; knoten?: { art?: unknown }[] };
    klingt = typeof g.stimmen === 'number' && g.stimmen > 1 && !(g.knoten ?? []).some((k) => k.art === 'eingang');
  } catch { return false; }
  klingtCache.set(datei, { mtimeMs, klingt });
  return klingt;
}

const rastCache = new Map<string, { mtimeMs: number; knoepfe: Set<number> }>();
/** The latched knobs of the graph file `<name>.json` in the graph folder: the knob indices (0..63 = k1..k64) whose `regler` nodes all carry `rastet: 1`
 *  (a number with one unlatched node is not latched; numbers the engine would refuse are left out, see `reglerBereiche`). Read synchronously and cached by
 *  the file's mtime. null when the file is unknown or unreadable: callers must not read null as "no knob is latched". The one lookup of the page server
 *  (command context `rastend` and the playback translator). */
export function rastendeKnoepfe(graphName: string, ordner: string = graphenOrdner()): Set<number> | null {
  if (!GRAPH_NAME.test(graphName)) return null;
  const datei = path.join(ordner, `${graphName}.json`);
  let mtimeMs: number;
  try { mtimeMs = fs.statSync(datei).mtimeMs; } catch { rastCache.delete(datei); return null; }
  const da = rastCache.get(datei);
  if (da && da.mtimeMs === mtimeMs) return da.knoepfe;
  let g: unknown;
  try { g = JSON.parse(fs.readFileSync(datei, 'utf8')); } catch { return null; }
  const gueltig = reglerBereiche(g);
  const knoten = ((g as { knoten?: unknown } | null)?.knoten ?? []) as unknown[];
  const regler = knoten.filter((k): k is { nr: number; rastet?: unknown } => typeof k === 'object' && k !== null && (k as { art?: unknown }).art === 'regler'
    && typeof (k as { nr?: unknown }).nr === 'number');
  const knoepfe = new Set<number>();
  for (const nr of Object.keys(gueltig)) {
    const da2 = regler.filter((k) => String(k.nr) === nr);
    if (da2.length > 0 && da2.every((k) => k.rastet === 1)) knoepfe.add(Number(nr) - 1);
  }
  rastCache.set(datei, { mtimeMs, knoepfe });
  return knoepfe;
}

/** The graph's start position per knob, index 0 = knob 1, `BK_REGLER_ZAHL` entries (0.5 where the graph defines none), from the graph file `<name>.json` in the
 *  graph folder; null when the file is unknown or unreadable. Same rule as the engine (`Programm::regler_vorgaben`): the first node of a number wins. */
export function vorgabenVon(graphName: string, ordner: string = graphenOrdner()): number[] | null {
  const b = reglerVonGraph(graphName, ordner);
  if (!b) return null;
  return Array.from({ length: BK_REGLER_ZAHL }, (_, i) => b[String(i + 1)]?.vorgabe ?? 0.5);
}

/** Kraken patch field: the labels and default pins of the graph's `matrix` node (the first one; a graph holds at most one). `zeilen` and `spalten` are the 16
 *  labels each, `stifte` the default pins in normal form (entries the engine would refuse are left out, an absent list is empty). null when the graph has no
 *  matrix node or its labels are not 16 texts (the engine refuses such a node). */
export function steckfeldAusGraph(graph: unknown): Steckfeld | null {
  const knoten = (graph as { knoten?: unknown } | null)?.knoten;
  if (!Array.isArray(knoten)) return null;
  const k = knoten.find((x) => typeof x === 'object' && x !== null && (x as { art?: unknown }).art === 'matrix') as Record<string, unknown> | undefined;
  if (!k) return null;
  const namen = (x: unknown, n: number): string[] | null => (Array.isArray(x) && x.length === n && x.every((e) => typeof e === 'string') ? [...x] as string[] : null);
  const zeilen = namen(k.zeilen, STIFT_ZEILEN), spalten = namen(k.spalten, STIFT_SPALTEN);
  if (!zeilen || !spalten) return null;
  const roh = Array.isArray(k.stifte) ? k.stifte : [];
  const stifte = normaleStifte(roh.filter((e) => stiftEinzelFehler(e) === null) as Stift[]);
  return { zeilen, spalten, stifte };
}

/** The patch field of the graph file `<name>.json` in the graph folder; null when the file is unknown or unreadable or the graph has no matrix node. */
export function steckfeldVon(graphName: string, ordner: string = graphenOrdner()): Steckfeld | null {
  if (!GRAPH_NAME.test(graphName)) return null;
  let g: unknown;
  try { g = JSON.parse(fs.readFileSync(path.join(ordner, `${graphName}.json`), 'utf8')); } catch { return null; }
  return steckfeldAusGraph(g);
}

const istObjekt = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const text = (x: unknown, max: number): x is string => typeof x === 'string' && x.length > 0 && x.length <= max;

/** Read a panel as cypherdj-panel/2. A v1 panel (top-level `graph`, binds `{regler: n}`) becomes `geraet: {art: 'bk', graph}` with binds
 *  `{param: 'k<n>'}`; a v2 panel and anything of an unknown format pass unchanged (pruefePanel reports what is wrong). Pure, never throws. */
export function normalisierePanel(p: unknown): Record<string, unknown> {
  if (!istObjekt(p) || p.format !== PANEL_V1) return p as Record<string, unknown>;
  const { format: _f, graph, ...rest } = p;
  const bind = (b: unknown): unknown => {
    if (!istObjekt(b)) return b;
    if (typeof b.regler === 'number' && Number.isInteger(b.regler)) { const { regler, ...r } = b; return { param: `k${regler}`, ...r }; }
    return b;
  };
  const steuer = (c: unknown): unknown => {
    if (!istObjekt(c) || !istObjekt(c.bind)) return c;
    const b = c.bind;
    return { ...c, bind: c.type === 'xy' ? { ...b, x: bind(b.x), y: bind(b.y) } : c.type === 'touchpad' ? { ...b, x: bind(b.x), touch: bind(b.touch) } : bind(b) };
  };
  const sektion = (s: unknown): unknown => (istObjekt(s) && Array.isArray(s.controls) ? { ...s, controls: s.controls.map(steuer) } : s);
  return { format: PANEL_V2, geraet: { art: 'bk', graph }, ...rest, ...(Array.isArray(rest.sections) ? { sections: rest.sections.map(sektion) } : {}) };
}

/** A section with `stepgrid` is drawn as a click matrix (public/panel_steps.js): its controls are knobs with one and the same list of scale labels (the first
 *  is the empty step); `play` = {of, at}: the grid plays while control `of` stands at stage `at`; `rate` = {of, beats}: one step lasts beats[stage of `of`]. */
function pruefeStepgrid(sektionen: unknown[], f: string[]): void {
  const alle = sektionen.filter(istObjekt).flatMap((s) => (Array.isArray(s.controls) ? s.controls.filter(istObjekt) : []));
  const namen = (c: Record<string, unknown> | undefined): unknown[] | null => {
    const l = c?.type === 'selector' ? c.options : istObjekt(c?.scale) ? c.scale.labels : null;
    return Array.isArray(l) ? l : null;
  };
  for (const s of sektionen) {
    if (!istObjekt(s) || s.stepgrid === undefined) continue;
    const sw = `section "${String(s.id)}"`, g = s.stepgrid;
    if (!istObjekt(g)) { f.push(`${sw}: stepgrid must be an object {play?, rate?}`); continue; }
    const cs = Array.isArray(s.controls) ? s.controls.filter(istObjekt) : [];
    const listen = cs.map((c) => (c.type === 'knob' ? JSON.stringify(namen(c)) : 'null'));
    const zahl = namen(cs[0])?.length ?? 0;
    if (!(zahl >= 2 && zahl <= 8 && listen.every((l) => l === listen[0] && l !== 'null'))) f.push(`${sw}: stepgrid needs knobs with the same scale labels (2..8, the first is the empty step)`);
    const stufen = (id: unknown): number => namen(alle.find((c) => c.id === id))?.length ?? 0;
    const p = g.play;
    if (p !== undefined && !(istObjekt(p) && Number.isInteger(p.at) && (p.at as number) >= 0 && (p.at as number) < stufen(p.of))) f.push(`${sw}: stepgrid.play must be {of: a stepped control, at: one of its stages}`);
    const r = g.rate;
    if (r !== undefined && !(istObjekt(r) && Array.isArray(r.beats) && stufen(r.of) > 0 && r.beats.length === stufen(r.of) && r.beats.every((x) => typeof x === 'number' && x > 0))) {
      f.push(`${sw}: stepgrid.rate must be {of: a stepped control, beats: the length of a step for each of its stages}`);
    }
  }
}

/** Check a parsed panel (v1 is read as v2 first) against the device it belongs to. bk: the graph `graphName` and its `regler` ranges (binds k<n>);
 *  rb338/surge: the binds must be names in `parameterNamen` (the device's parameterTabelle). `steckfeld` (bk): the graph's patch field as steckfeldAusGraph reads it,
 *  null = the graph has none; a `matrix` control needs one (undefined = not known to the caller, not checked). Returns every problem found (empty list: the panel is good). */
export function pruefePanel(roh: unknown, graphName: string, regler: ReglerBereiche, parameterNamen: readonly string[] = [], steckfeld: Steckfeld | null | undefined = undefined): string[] {
  const f: string[] = [];
  const panel = normalisierePanel(roh);
  if (!istObjekt(panel)) return ['the panel is not a JSON object'];
  if (!PANEL_FORMATE.includes(panel.format as string)) f.push(`format must be "${PANEL_V1}" or "${PANEL_V2}"`);
  const geraet = istObjekt(panel.geraet) ? panel.geraet : null;
  if (!geraet) f.push('geraet must be an object {art, graph}');
  else {
    if (!GERAET_ARTEN.includes(geraet.art as string)) f.push('geraet.art must be "bk", "rb338", "surge" or "plugin"');
    else if (geraet.art === 'bk' && geraet.graph !== graphName) f.push(`graph is "${String(geraet.graph)}" but the panel belongs to "${graphName}"`);
  }
  if (panel.akzent !== undefined && !AKZENTE.includes(panel.akzent as string)) f.push(`akzent must be one of ${AKZENTE.join(', ')}`);
  if (panel.title !== undefined && !text(panel.title, 40)) f.push('title must be a text of 1..40 characters');
  if (!Array.isArray(panel.sections) || panel.sections.length === 0) { f.push('sections must be a non-empty list'); return f; }
  const ids = new Set<string>(), gebunden = new Map<string, string>(), eigene = new Map<string, string>();   // eigene: control id -> type
  const eigeneSeite = new Map<string, unknown>();   // control id -> page of its section
  const werte: { id: string; of: string }[] = [];
  const anzeigen: { wo: string; c: Record<string, unknown> }[] = [];
  const matrizen: { wo: string; c: Record<string, unknown>; sektion: unknown }[] = [];
  const seiten = new Set<string>();
  const sektionIds = new Set<string>();
  const sektionSeiten: { sw: string; seite: unknown }[] = [];
  const sektionMit: { sw: string; id: string; mit: string[] }[] = [];   // section.with, checked once every section id is known
  const optionen = new Map<string, number>();   // selector id -> number of options
  const zahlen = new Set<string>();   // selectors whose options are all numbers: `run.length` names one
  const laeufe: { wo: string; run: Record<string, unknown> }[] = [];   // `run` of a big switch, checked once every selector is known
  const binde = (param: unknown, wo: string) => {
    if (typeof param !== 'string' || param === '') { f.push(`${wo}: bind.param must be a parameter name`); return; }
    if (geraet?.art === 'rb338' || geraet?.art === 'surge' || geraet?.art === 'plugin') {   // device with a fixed parameter table
      if (!parameterNamen.includes(param)) { f.push(`${wo}: parameter ${param} is not defined by the device`); return; }
      const schon = gebunden.get(param);
      if (schon) f.push(`${wo}: parameter ${param} is already bound by ${schon}`); else gebunden.set(param, wo);
      return;
    }
    const m = /^k(\d+)$/.exec(param);   // bk device: the parameters are the graph's knobs k1..k64
    if (!m || !(String(Number(m[1])) in regler) || m[1] !== String(Number(m[1]))) { f.push(`${wo}: parameter ${param} is not defined by the device`); return; }
    const schon = gebunden.get(param);
    if (schon) f.push(`${wo}: parameter ${param} is already bound by ${schon}`); else gebunden.set(param, wo);
  };
  if (panel.pages !== undefined) {
    if (!Array.isArray(panel.pages) || panel.pages.length === 0) f.push('pages must be a non-empty list of {id, title}');
    else panel.pages.forEach((p, i) => {
      if (!istObjekt(p) || !(typeof p.id === 'string' && PANEL_ID.test(p.id)) || !text(p.title, 16)) f.push(`pages[${i}]: needs an id [a-z0-9_-]{1,24} and a title of 1..16 characters`);
      else if (seiten.has(p.id)) f.push(`pages: id "${p.id}" used twice`); else seiten.add(p.id);
      if (istObjekt(p) && p.all !== undefined && typeof p.all !== 'boolean') f.push(`pages[${i}]: all must be true or false`);
    });
    const alle = Array.isArray(panel.pages) ? panel.pages.filter((p) => istObjekt(p) && p.all === true).length : 0;
    if (alle > 1) f.push(`pages: at most one page may carry all (${alle} found)`);
  }
  panel.sections.forEach((s, si) => {
    if (!istObjekt(s)) { f.push(`sections[${si}] is not an object`); return; }
    const sw = `section ${typeof s.id === 'string' ? `"${s.id}"` : si}`;
    if (typeof s.id === 'string') sektionIds.add(s.id);
    if (s.page !== undefined) sektionSeiten.push({ sw, seite: s.page });
    if (!(typeof s.id === 'string' && PANEL_ID.test(s.id))) f.push(`${sw}: id must match [a-z0-9_-]{1,24}`);
    if (s.title !== undefined && !text(s.title, 24)) f.push(`${sw}: title must be a text of 1..24 characters`);
    if (s.role !== undefined && !ROLLEN.includes(s.role as string)) f.push(`${sw}: role must be one of ${ROLLEN.join(', ')}`);
    if (s.with !== undefined) {
      if (!(Array.isArray(s.with) && s.with.every((x) => typeof x === 'string' && PANEL_ID.test(x)))) f.push(`${sw}: with must be a list of section ids`);
      else sektionMit.push({ sw, id: typeof s.id === 'string' ? s.id : '', mit: s.with as string[] });
    }
    if (s.schema !== undefined && !(typeof s.schema === 'string' && SCHEMA_ID.test(s.schema))) f.push(`${sw}: schema must be a box schema id like "filter" or "rawline.filter"`);
    if (s.cols !== undefined && !(typeof s.cols === 'number' && Number.isInteger(s.cols) && s.cols >= 1 && s.cols <= 8)) f.push(`${sw}: cols must be an integer 1..8`);
    if (!Array.isArray(s.controls) || s.controls.length === 0) { f.push(`${sw}: controls must be a non-empty list`); return; }
    s.controls.forEach((c, ci) => {
      if (!istObjekt(c)) { f.push(`${sw}: controls[${ci}] is not an object`); return; }
      const id = typeof c.id === 'string' ? c.id : '';
      const wo = `control "${id || `${si}.${ci}`}"`;
      if (!PANEL_ID.test(id)) f.push(`${wo}: id must match [a-z0-9_-]{1,24}`);
      else if (ids.has(id)) f.push(`${wo}: id used twice`); else ids.add(id);
      const typ = c.type;
      if (typeof typ !== 'string' || !TYPEN.includes(typ)) { f.push(`${wo}: type must be one of ${TYPEN.join(', ')}`); return; }
      eigene.set(id, typ);
      eigeneSeite.set(id, s.page);
      if (c.label !== undefined && !text(c.label, 24)) f.push(`${wo}: label must be a text of 1..24 characters`);
      if (c.unit !== undefined && !text(c.unit, 8)) f.push(`${wo}: unit must be a text of 1..8 characters`);
      if (c.format !== undefined && !FORMATE.includes(String(c.format))) f.push(`${wo}: format must be one of ${FORMATE.join(', ')}`);
      for (const a of ['xformat', 'yformat']) if (c[a] !== undefined && (typ !== 'xy' || !FORMATE.includes(String(c[a])))) f.push(`${wo}: ${a} is only for xy and must be one of ${FORMATE.join(', ')}`);
      if (c.span !== undefined && !(typeof c.span === 'number' && Number.isInteger(c.span) && c.span >= 1 && c.span <= 8)) f.push(`${wo}: span must be an integer 1..8`);
      const bind = istObjekt(c.bind) ? c.bind : null;
      if (MIT_BIND.includes(typ)) {
        if (!bind) f.push(`${wo}: bind is missing`); else binde(bind.param, wo);
        if (typ === 'lever') { if (c.default !== undefined) f.push(`${wo}: a lever rests at 0.5 and takes no default`); }
        else if (c.default !== undefined && !(typeof c.default === 'number' && Number.isFinite(c.default))) f.push(`${wo}: default must be a number`);
        if (typ !== 'selector' && typ !== 'lever' && typeof c.default === 'number' && !(c.default >= 0 && c.default <= 1)) f.push(`${wo}: default is normalised and must be within 0..1`);
      }
      if (c.einheitlos !== undefined && c.einheitlos !== true) f.push(`${wo}: einheitlos must be true`);
      // element description (ADR 046): all optional, additive
      const stufbar = ['knob', 'fader', 'switch', 'selector'].includes(typ);
      if (c.steps !== undefined) {
        if (!stufbar) f.push(`${wo}: steps is only for knob, fader, switch and selector`);
        else if (!(typeof c.steps === 'number' && Number.isInteger(c.steps) && c.steps >= 2 && c.steps <= STEPS_MAX)) f.push(`${wo}: steps must be an integer 2..${STEPS_MAX}`);
        else if (typ === 'selector' && Array.isArray(c.options) && c.steps !== c.options.length) f.push(`${wo}: steps ${c.steps} but the selector has ${c.options.length} options`);
        else if (typ === 'switch' && c.steps !== 2) f.push(`${wo}: a switch has steps 2`);
      }
      if (c.display !== undefined) {
        if (!stufbar || typ === 'fader') f.push(`${wo}: display is only for knob, switch and selector`);
        else if (!ANZEIGEARTEN.includes(c.display as string)) f.push(`${wo}: display must be one of ${ANZEIGEARTEN.join(', ')}`);
        else if (typ === 'selector' && c.display !== 'select') f.push(`${wo}: a selector is drawn as select`);
        else if (c.display === 'select' && typ === 'knob') {
          if (!(typeof c.steps === 'number' && Number.isInteger(c.steps) && c.steps >= 2 && c.steps <= SELECT_STEPS_MAX)) f.push(`${wo}: a knob drawn as select needs steps 2..${SELECT_STEPS_MAX}`);
          else if (Array.isArray((c.scale as { labels?: unknown } | undefined)?.labels) && ((c.scale as { labels: unknown[] }).labels.length !== c.steps)) f.push(`${wo}: steps ${c.steps} but scale.labels names ${(c.scale as { labels: unknown[] }).labels.length} stages`);
        }
      }
      if (c.role !== undefined && !ROLLEN.includes(c.role as string)) f.push(`${wo}: role must be one of ${ROLLEN.join(', ')}`);
      if (c.prio !== undefined && !(typeof c.prio === 'number' && Number.isFinite(c.prio) && c.prio >= 0 && c.prio <= 9999)) f.push(`${wo}: prio must be a number 0..9999`);
      if (c.short !== undefined && !text(c.short, 12)) f.push(`${wo}: short must be a text of 1..12 characters`);
      if (c.note !== undefined && !text(c.note, 160)) f.push(`${wo}: note must be a text of 1..160 characters`);
      if (c.readout !== undefined) {
        if (!READOUT_ARTEN.includes(c.readout as string)) f.push(`${wo}: readout must be one of ${READOUT_ARTEN.join(', ')}`);
        else if (typ !== 'knob') f.push(`${wo}: readout is only for a knob`);
      }
      if (c.sync !== undefined) {
        if (c.readout !== 'rate') f.push(`${wo}: sync must go with readout "rate"`);
        else if (typeof c.sync !== 'string' || !/^k[1-9][0-9]*$/.test(c.sync)) f.push(`${wo}: sync must name a knob param (k<nr>)`);
      }
      for (const fld of ['role', 'prio', 'short', 'note', 'readout', 'sync']) if (c[fld] !== undefined && !(MIT_BIND.includes(typ) || typ === 'xy' || typ === 'touchpad')) f.push(`${wo}: ${fld} is only for a control with a bind`);
      if (c.scale !== undefined) {
        const sc = istObjekt(c.scale) ? c.scale : null;
        if (!sc || !(sc.ticks !== undefined || sc.labels !== undefined)) f.push(`${wo}: scale must be {ticks} or {labels}`);
        else {
          if (sc.ticks !== undefined && !(typeof sc.ticks === 'number' && Number.isInteger(sc.ticks) && sc.ticks >= 2 && sc.ticks <= 21)) f.push(`${wo}: scale.ticks must be an integer 2..21`);
          if (sc.labels !== undefined && !(Array.isArray(sc.labels) && sc.labels.length >= 2 && sc.labels.length <= 21 && sc.labels.every((x) => text(x, 6)))) f.push(`${wo}: scale.labels must be 2..21 texts of 1..6 characters`);
        }
      }
      if (typ === 'fader' && c.orientation !== undefined && c.orientation !== 'vertical' && c.orientation !== 'horizontal') f.push(`${wo}: orientation must be vertical or horizontal`);
      if (typ === 'selector') {
        const o = c.options;
        if (!(Array.isArray(o) && o.length >= 2 && o.length <= 8 && o.every((x) => text(x, 32)))) f.push(`${wo}: options must be 2..8 texts of 1..32 characters`);
        else if (c.default !== undefined && !(Number.isInteger(c.default) && (c.default as number) >= 0 && (c.default as number) < o.length)) f.push(`${wo}: default must be an option index 0..${o.length - 1}`);
      }
      if (typ === 'selector' && Array.isArray(c.options)) {
        optionen.set(id, c.options.length);
        if (c.options.every((x) => Number(x) > 0)) zahlen.add(id);
      }
      if (c.mitte_aus !== undefined && (typ !== 'switch' || typeof c.mitte_aus !== 'boolean')) f.push(`${wo}: mitte_aus is only for switch and must be true or false`);
      if (c.hold !== undefined && (typ !== 'switch' || typeof c.hold !== 'boolean')) f.push(`${wo}: hold is only for switch and must be true or false`);
      if (c.big !== undefined && (typ !== 'switch' || typeof c.big !== 'boolean')) f.push(`${wo}: big is only for switch and must be true or false`);
      if (c.run !== undefined) {
        if (c.big !== true) f.push(`${wo}: run is only for a big switch`);
        else if (!istObjekt(c.run)) f.push(`${wo}: run must be an object {length?}`);
        else laeufe.push({ wo, run: c.run });
      }
      if (c.glyphs !== undefined) {
        const n = typ === 'switch' ? 2 : Array.isArray(c.options) ? c.options.length : -1;
        if (typ !== 'selector' && typ !== 'switch') f.push(`${wo}: glyphs is only for selector and switch`);
        else if (!Array.isArray(c.glyphs) || (n >= 0 && c.glyphs.length !== n)) f.push(`${wo}: glyphs needs one entry per option (${n})`);
        else for (const g of c.glyphs) if (g !== null && !GLYPHEN.includes(g as string)) f.push(`${wo}: unknown glyph "${String(g)}"`);
      }
      if (typ === 'switch' && c.default !== undefined && c.default !== 0 && c.default !== 1) f.push(`${wo}: default must be 0 or 1`);
      if (typ === 'xy') {
        const bx = istObjekt(bind?.x) ? bind.x : null, by = istObjekt(bind?.y) ? bind.y : null;
        if (!bx || !by) f.push(`${wo}: bind needs x and y`); else { binde(bx.param, `${wo} x`); binde(by.param, `${wo} y`); }
        if (c.default !== undefined && !istObjekt(c.default)) f.push(`${wo}: default must be {x, y}`);
        else if (istObjekt(c.default)) for (const a of ['x', 'y']) {
          const d = c.default[a];
          if (d !== undefined && !(typeof d === 'number' && d >= 0 && d <= 1)) f.push(`${wo}: default.${a} must be within 0..1`);
        }
      }
      if (typ === 'touchpad') {
        const bx = istObjekt(bind?.x) ? bind.x : null, bt = istObjekt(bind?.touch) ? bind.touch : null;
        if (!bx || !bt) f.push(`${wo}: bind needs x and touch`); else { binde(bx.param, `${wo} x`); binde(bt.param, `${wo} touch`); }
        if (c.default !== undefined && !(istObjekt(c.default) && (c.default.x === undefined || (typeof c.default.x === 'number' && c.default.x >= 0 && c.default.x <= 1)))) f.push(`${wo}: default must be {x} within 0..1`);
      }
      if (c.zones !== undefined) {
        if (!MIT_ZONEN.includes(typ)) f.push(`${wo}: zones is only for lever and touchpad`);
        else if (!(Array.isArray(c.zones) && c.zones.length >= 1 && c.zones.length <= 8 && c.zones.every((x) => text(x, 8)))) f.push(`${wo}: zones must be 1..8 texts of 1..8 characters`);
      }
      if (typ === 'value') {
        if (typeof c.of !== 'string') f.push(`${wo}: of must name another control`); else werte.push({ id: wo, of: c.of });
      }
      if (ANZEIGEN.includes(typ)) anzeigen.push({ wo, c });
      if (typ === 'matrix') matrizen.push({ wo, c, sektion: s });
      if (typ === 'label' && !text(c.text, 140)) f.push(`${wo}: text must be a text of 1..140 characters`);
    });
  });
  pruefeStepgrid(panel.sections, f);
  for (const { wo, run } of laeufe) {
    for (const k of Object.keys(run)) if (k !== 'length') f.push(`${wo}: run.${k} is unknown (only run.length)`);
    if (run.length !== undefined && !(typeof run.length === 'string' && zahlen.has(run.length))) f.push(`${wo}: run.length must name a selector whose options are numbers of bars`);
  }
  const reihen = istObjekt(panel.layout) ? panel.layout.rows : undefined;
  if (panel.layout !== undefined) {
    if (!istObjekt(panel.layout) || !Array.isArray(reihen) || !reihen.every((r) => Array.isArray(r) && r.every((x) => typeof x === 'string'))) f.push('layout.rows must be a list of lists of section ids');
    else {
      const genannt = new Set<string>();
      for (const r of reihen as string[][]) for (const id of r) {
        if (!sektionIds.has(id)) f.push(`layout: unknown section "${id}"`);
        else if (genannt.has(id)) f.push(`layout: section "${id}" named twice`); else genannt.add(id);
      }
    }
  }
  for (const { sw, id, mit } of sektionMit) {
    if (new Set(mit).size !== mit.length) f.push(`${sw}: with names a section twice`);
    for (const m of mit) { if (m === id) f.push(`${sw}: with names the section itself`); else if (!sektionIds.has(m)) f.push(`${sw}: with names the unknown section "${m}"`); }
  }
  for (const { sw, seite } of sektionSeiten) if (!(typeof seite === 'string' && seiten.has(seite))) f.push(`${sw}: page "${String(seite)}" is not in pages`);
  const werkelt = (id: unknown): boolean => typeof id === 'string' && ['knob', 'fader'].includes(eigene.get(id) ?? '');
  // patch field: one `matrix` control at most, no bind, a graph with a matrix node, `of.morph` names a knob or fader that sits on the page `patch` like the matrix
  if (matrizen.length > 1) f.push(`control "matrix": a panel holds at most one matrix control (${matrizen.length} found)`);
  for (const { wo, c, sektion } of matrizen) {
    if (c.bind !== undefined) f.push(`${wo}: a matrix control takes no bind (the pins are not knobs)`);
    if (geraet?.art !== undefined && geraet.art !== 'bk') f.push(`${wo}: a matrix control belongs on a Cypher Modular device`);
    else if (steckfeld === null) f.push(`${wo}: the graph "${graphName}" has no matrix node`);
    const seiteVon = (sek: unknown) => (istObjekt(sek) ? sek.page : undefined);
    if (seiteVon(sektion) !== 'patch') f.push(`${wo}: its section must be on the page "patch"`);
    const of = istObjekt(c.of) ? c.of : null;
    if (c.of !== undefined && !of) f.push(`${wo}: of must be {morph?, quellen?, ziele?, bereiche?}`);
    if (of) {
      for (const k of Object.keys(of)) if (!['morph', 'quellen', 'ziele', 'bereiche'].includes(k)) f.push(`${wo}: of.${k} is unknown (only of.morph, quellen, ziele, bereiche)`);
      // cabinet view (page with all): the section of each source row, the control or section of each destination column, the range of each column (at pin amount 1)
      const sechzehn = (name: string): unknown[] | null => {
        const l = of[name];
        if (l === undefined) return null;
        if (!Array.isArray(l) || l.length !== 16) { f.push(`${wo}: of.${name} must be a list of exactly 16 entries`); return null; }
        return l;
      };
      const q = sechzehn('quellen');
      if (q) q.forEach((x, i) => { if (x !== null && !(typeof x === 'string' && sektionIds.has(x))) f.push(`${wo}: of.quellen[${i}] ${JSON.stringify(x)} does not name a section`); });
      const zl = sechzehn('ziele');
      if (zl) zl.forEach((x, i) => { if (x !== null && !(typeof x === 'string' && (eigene.has(x) || sektionIds.has(x)))) f.push(`${wo}: of.ziele[${i}] ${JSON.stringify(x)} does not name a control or a section`); });
      const br = sechzehn('bereiche');
      if (br) br.forEach((x, i) => {
        if (x === null) return;
        if (!(istObjekt(x) && typeof x.wert === 'number' && Number.isFinite(x.wert) && text(x.einheit, 8))) f.push(`${wo}: of.bereiche[${i}] must be null or {wert: number, einheit: text of 1..8 characters}`);
      });
      const m = of.morph;
      if (m !== undefined) {
        if (typeof m !== 'string' || !werkelt(m)) f.push(`${wo}: of.morph ${JSON.stringify(m)} does not name a knob or fader`);
        else if (eigeneSeite.get(m) !== 'patch') f.push(`${wo}: of.morph "${m}" must sit in a section on the page "patch"`);
      }
    }
  }
  const glyphe = (g: unknown, wo: string) => { if (typeof g !== 'string' || !GLYPHEN.includes(g)) f.push(`${wo}: unknown glyph "${String(g)}"`); };
  for (const { wo, c } of anzeigen) {
    const of = istObjekt(c.of) ? c.of : {};
    const hat = (k: string, brauchtZahl = false) => {
      const v = of[k];
      if (v === undefined) { f.push(`${wo}: of.${k} is missing`); return false; }
      if (brauchtZahl && typeof v === 'number') {   // a fixed stage: seconds (>= 0), but the sustain stage is a level (0..1)
        if (k === 's' ? v >= 0 && v <= 1 : v >= 0) return true;
        f.push(`${wo}: of.${k} ${v} is out of range (${k === 's' ? '0 to 1' : 'seconds, 0 or more'})`); return false;
      }
      if (typeof v === 'string' && !eigene.has(v)) { f.push(`${wo}: of.${k} "${v}" does not name a control`); return false; }
      if (!werkelt(v)) { f.push(`${wo}: of.${k} ${JSON.stringify(v)} does not name a knob or fader`); return false; }
      return true;
    };
    if (c.type === 'huelle') for (const k of ['a', 'd', 's', 'r']) hat(k, true);
    else if (c.type === 'lfoform') {
      const fo = c.formen;
      if (!Array.isArray(fo)) { f.push(`${wo}: formen must be a list of glyph ids`); continue; }
      fo.forEach((g) => glyphe(g, wo));
      if (of.form === undefined) { if (fo.length !== 1) f.push(`${wo}: formen needs one entry without of.form`); }
      else if (typeof of.form !== 'string' || !optionen.has(of.form)) f.push(`${wo}: of.form ${JSON.stringify(of.form)} does not name a selector`);
      else if (fo.length !== optionen.get(of.form)) f.push(`${wo}: formen has ${fo.length} entries but "${of.form}" has ${optionen.get(of.form)} options`);
    } else if (c.type === 'filterkurve') {
      hat('cutoff'); hat('reso');
      const ty = c.typen;
      if (!Array.isArray(ty)) { f.push(`${wo}: typen must be a list of {art, pole}`); continue; }
      ty.forEach((t) => { if (!istObjekt(t) || !['lp', 'bp', 'hp'].includes(t.art as string) || (t.pole !== 2 && t.pole !== 4)) f.push(`${wo}: typen entries need art lp, bp or hp and pole 2 or 4`); });
      if (of.typ === undefined) { if (ty.length !== 1) f.push(`${wo}: typen needs one entry without of.typ`); }
      else if (typeof of.typ !== 'string' || !optionen.has(of.typ)) f.push(`${wo}: of.typ ${JSON.stringify(of.typ)} does not name a selector`);
      else if (ty.length !== optionen.get(of.typ)) f.push(`${wo}: typen has ${ty.length} entries but "${of.typ}" has ${optionen.get(of.typ)} options`);
    }
  }
  for (const w of werte) {
    const [basis, achse] = w.of.split('.');
    const t = eigene.get(basis ?? '');
    if (!t || t === 'value' || t === 'label' || t === 'spacer') f.push(`${w.id}: of "${w.of}" does not name a control with a value`);
    else if (t === 'xy' ? !(achse === 'x' || achse === 'y') : t === 'touchpad' ? !(achse === undefined || achse === 'x') : achse !== undefined) f.push(`${w.id}: of "${w.of}" ${t === 'xy' ? 'needs .x or .y' : t === 'touchpad' ? 'may only name .x' : 'takes no axis'}`);
  }
  return f;
}

/** The panel of one graph for GET /graphen/panel: the graph's knob ranges plus the panel when a valid sidecar exists. `fehler` lists why a
 *  sidecar was refused (the page then keeps the slider field). null: no such graph. */
export function ladePanel(name: string, ordner: string = graphenOrdner()): PanelAntwort | null {
  if (!GRAPH_NAME.test(name)) return null;
  let graph: unknown, text0: string;
  try { text0 = fs.readFileSync(path.join(ordner, `${name}.json`), 'utf8'); graph = JSON.parse(text0); } catch { return null; }
  const e = eintrag(name, text0);
  if (!e) return null;
  const regler = reglerBereiche(graph);
  let roh: string;
  try { roh = fs.readFileSync(path.join(panelOrdner(ordner), `${name}.json`), 'utf8'); } catch { return { name, art: e.art, regler, panel: null, fehler: [] }; }
  let panel: unknown;
  try { panel = JSON.parse(roh); } catch { return { name, art: e.art, regler, panel: null, fehler: ['the panel file is not valid JSON'] }; }
  const normal = normalisierePanel(panel);
  const fehler = pruefePanel(normal, name, regler, [], steckfeldAusGraph(graph));
  if (fehler.length) return { name, art: e.art, regler, panel: null, fehler };
  // ADR 047 generic path: a panel that names box schemas gets its element fields from the library; the described panel is served only when it passes as well
  const beschrieben = beschreibePanel(normal, name);
  if (beschrieben === normal) return { name, art: e.art, regler, panel: normal, fehler };
  const fehler2 = pruefePanel(beschrieben, name, regler, [], steckfeldAusGraph(graph));
  // a description the validator refuses makes the sidecar invalid like any other: panel null and the findings, never the plain panel next to errors (callers test `panel` only)
  if (fehler2.length) return { name, art: e.art, regler, panel: null, fehler: fehler2.map((f) => `from the box schemas: ${f}`) };
  return { name, art: e.art, regler, panel: beschrieben, fehler: [] };
}
