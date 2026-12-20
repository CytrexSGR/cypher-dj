// The controller pages of a plugin (ADR 049): the Launch Control 3 programs of a plugin's panel, generated in memory by the same rules as the factory
// presets of the Baukasten synths (werk/build_pages.py, which stays the reference: tools/tests/daten/baue_seiten_fx-echo.json pins both). Whole boxes
// fill a program until the next box would not fit; a box never straddles encoders 8 and 9; a select (display select, a switch) goes to a button with
// `stufen` = its steps, a knob to an encoder, both in reading order. What differs from a Baukasten synth: the 16 rows `plug/<h>/k1..16` of a host stage
// are shared by every place and every program, so a program gets at most 16 rows for encoders and buttons together, and the row n of a program drives the
// plugin parameter `belegung[n-1]` (the volatile page assignment, plugins/seitenbelegung.ts). The first program is PLAY: the controls with role play by
// prio. The Launchkey takes the programs of the Launch Control 3 (preset_aufloesen.ts `leihe`: Knob n is encoder n), so its eight knobs are the play
// knobs on program 1 and follow the boxes with the Launch Control 3 on the others.
import type { InstrumentEintrag, InstrumentPreset, Programm } from './preset_store.ts';
import { leihe } from './preset_aufloesen.ts';
import { KATALOG } from './catalog.ts';
import { familieVon, schemaIndex } from '../learn/box_farbe.ts';
import type { PluginStelle, PluginLesung } from '../learn/plugin_stellen.ts';

type Obj = Record<string, unknown>;
const istObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);

export const DREH_MAX = 16, TASTEN_MAX = 8, REIHE = 8, ZEILEN_PLUG = 16, SPIEL_MAX = 8;

/** the parameter key of a control (its bind.param), or null */
const schluesselVon = (c: Obj): string | null => (istObj(c.bind) && typeof c.bind.param === 'string' ? c.bind.param : null);

/** how a hand drives a control: an encoder, a button with `positions` stages, or nothing (ADR 046 rule of build_pages.py art_von) */
export function artVon(c: Obj): { art: 'dreh' } | { art: 'wahl'; stufen: number } | null {
  const t = c.type;
  const n = (x: unknown): number | undefined => (typeof x === 'number' ? x : undefined);
  if (t === 'knob' || t === 'fader') {
    if (c.display === 'select') {
      const labels = istObj(c.scale) && Array.isArray(c.scale.labels) ? c.scale.labels.length : 0;
      return { art: 'wahl', stufen: Math.max(2, Math.min(16, n(c.steps) || labels || 2)) };
    }
    return { art: 'dreh' };
  }
  if (t === 'selector' || t === 'switch' || t === 'lever') {
    const steps = t === 'lever' ? undefined : n(c.steps);
    return { art: 'wahl', stufen: Math.max(2, Math.min(16, steps || (Array.isArray(c.options) ? c.options.length : 0) || 2)) };
  }
  return null;
}

type Box = { seite: string; titel: string; schema?: string; dreh: string[]; wahl: { k: string; n: number }[] };

/** the boxes of the panel in reading order (page by page): [{seite, titel, dreh: [key], wahl: [{key, stufen}]}], boxes without controls left out */
export function boxenVon(panel: Obj): Box[] {
  const sektionen = (Array.isArray(panel.sections) ? panel.sections : []).filter(istObj);
  const seiten = (Array.isArray(panel.pages) ? panel.pages : []).filter(istObj).map((p) => String(p.id));
  if (seiten.length === 0) seiten.push('main');
  const reihen = istObj(panel.layout) && Array.isArray(panel.layout.rows) ? panel.layout.rows : null;
  const folge: string[] = reihen ? reihen.flatMap((r) => (Array.isArray(r) ? r.map(String) : [])) : [];
  for (const s of sektionen) if (!folge.includes(String(s.id))) folge.push(String(s.id));
  const nach = new Map(sektionen.map((s) => [String(s.id), s]));
  const aus: Box[] = [], gesehen = new Set<string>();
  for (const seite of seiten) {
    for (const sid of folge) {
      const s = nach.get(sid);
      if (!s || String(s.page ?? seiten[0]) !== seite) continue;
      const dreh: string[] = [], wahl: { k: string; n: number }[] = [];
      for (const c of Array.isArray(s.controls) ? s.controls.filter(istObj) : []) {
        if (c.type === 'xy') {
          for (const a of ['x', 'y']) {
            const k = istObj(c.bind) && typeof c.bind[a] === 'string' ? (c.bind[a] as string) : null;
            if (k !== null && !gesehen.has(k)) { gesehen.add(k); dreh.push(k); }
          }
          continue;
        }
        const k = schluesselVon(c);
        if (k === null || gesehen.has(k)) continue;
        const art = artVon(c);
        if (art?.art === 'dreh') { gesehen.add(k); dreh.push(k); } else if (art) { gesehen.add(k); wahl.push({ k, n: art.stufen }); }
      }
      if (dreh.length || wahl.length) aus.push({ seite, titel: String(s.title ?? sid), ...(typeof s.schema === 'string' ? { schema: s.schema } : {}), dreh, wahl });
    }
  }
  return aus;
}

export interface ProgrammBau { name: string; seite: string; dreh: (string | null)[]; wahl: { k: string; n: number }[] }

/** whole boxes per program, a new program at every page. `zeilenMax`: encoders (with free places) and buttons together may not exceed it (Infinity: the factory rule). */
export function programmeVon(panel: Obj, zeilenMax = Infinity): ProgrammBau[] {
  const aus: ProgrammBau[] = [];
  let lauf: { seite: string; titel: string[]; dreh: (string | null)[]; wahl: { k: string; n: number }[] } | null = null;
  const schluss = (): void => {
    if (lauf && (lauf.dreh.length || lauf.wahl.length)) aus.push({ name: lauf.titel.join(' · ').slice(0, 60), seite: lauf.seite, dreh: lauf.dreh, wahl: lauf.wahl.slice(0, TASTEN_MAX) });
    lauf = null;
  };
  for (const b of boxenVon(panel)) {
    const stuecke: string[][] = [];
    const stueckMax = Math.max(1, Math.min(DREH_MAX, zeilenMax - Math.min(b.wahl.length, TASTEN_MAX)));   // a box that alone has more rows than the device shares is cut
    for (let i = 0; i < b.dreh.length; i += stueckMax) stuecke.push(b.dreh.slice(i, i + stueckMax));
    if (stuecke.length === 0) stuecke.push([]);
    stuecke.forEach((stueck, n) => {
      const w = n === 0 ? b.wahl : [];
      const startVon = (belegt: number): number => (belegt < REIHE && belegt + stueck.length > REIHE && stueck.length <= REIHE ? REIHE : belegt);
      if (lauf && (lauf.seite !== b.seite || startVon(lauf.dreh.length) + stueck.length > DREH_MAX || lauf.wahl.length + w.length > TASTEN_MAX
        || startVon(lauf.dreh.length) + stueck.length + lauf.wahl.length + w.length > zeilenMax)) schluss();
      if (lauf === null) lauf = { seite: b.seite, titel: [], dreh: [], wahl: [] };
      if (!lauf.titel.includes(b.titel)) lauf.titel.push(b.titel);
      const frei = startVon(lauf.dreh.length) - lauf.dreh.length;
      lauf.dreh.push(...Array<null>(frei).fill(null), ...stueck);
      lauf.wahl.push(...w);
    });
  }
  schluss();
  return aus;
}

/** the play encoders of a panel, by prio (equal prio: reading order, no prio: last), the first `SPIEL_MAX`; [{key}] */
export function spielKnoepfe(panel: Obj): string[] {
  const kand: { prio: number; lauf: number; k: string }[] = [];
  const gesehen = new Set<string>();
  let lauf = 0;
  for (const s of (Array.isArray(panel.sections) ? panel.sections : []).filter(istObj)) {
    for (const c of Array.isArray(s.controls) ? s.controls.filter(istObj) : []) {
      lauf++;
      const k = schluesselVon(c), art = artVon(c);
      if (k === null || gesehen.has(k) || c.role !== 'play' || art?.art !== 'dreh') continue;
      gesehen.add(k);
      kand.push({ prio: typeof c.prio === 'number' ? c.prio : Infinity, lauf, k });
    }
  }
  return kand.sort((a, b) => a.prio - b.prio || a.lauf - b.lauf).slice(0, SPIEL_MAX).map((x) => x.k);
}

/** `belegungen[program][row-1]`: the plugin parameter the row drives. `stellen[program][row-1]`: the box of that parameter (GET /lernen colour and box index, learn/plugin_stellen.ts). */
export interface PluginSeiten { preset: InstrumentPreset; belegungen: (number | null)[][]; stellen: (PluginStelle | undefined)[][] }

/** key (bind.param) -> {box: position of its box in reading order, schema, variante: rank among the boxes of the same family}; the family colour is the schema's (ADR 047) */
function stellenVon(panel: Obj, schluessel: string, lesungen: Map<string, PluginLesung>): Map<string, PluginStelle> {
  const idx = schemaIndex(), rang = new Map<string, number>(), aus = new Map<string, PluginStelle>();
  boxenVon(panel).forEach((b, nr) => {
    const fam = b.schema !== undefined ? familieVon(b.schema, idx) : undefined;
    const variante = fam === undefined ? 0 : rang.get(fam) ?? 0;
    if (fam !== undefined) rang.set(fam, variante + 1);
    for (const k of [...b.dreh, ...b.wahl.map((w) => w.k)]) if (!aus.has(k)) aus.set(k, { box: nr, ...(fam !== undefined && b.schema !== undefined ? { schema: b.schema } : {}), variante, graph: schluessel, ...(lesungen.has(k) ? { lesung: lesungen.get(k) } : {}) });
  });
  return aus;
}

/** {index as text: reading} of the parameter rows (what the host's description says about each); rows without `art` or range have none */
function lesungenVon(zeilen: readonly Obj[] | null | undefined): Map<string, PluginLesung> {
  const aus = new Map<string, PluginLesung>();
  for (const z of zeilen ?? []) {
    if (!Number.isInteger(z.index) || typeof z.art !== 'string') continue;
    aus.set(String(z.index), { art: z.art, min: Number(z.min), max: Number(z.max), einheit: typeof z.einheit === 'string' ? z.einheit : '',
      ...(typeof z.kurve === 'string' ? { kurve: z.kurve } : {}), ...(Array.isArray(z.stufen) ? { stufen: z.stufen.map(String) } : {}), ...(Array.isArray(z.punkte) ? { punkte: z.punkte.map(Number) } : {}) });
  }
  return aus;
}

const alsIndex = (k: string | null): number | null => (k !== null && /^\d{1,5}$/.test(k) ? Number(k) : null);

/** The Launch Control 3 preset of a plugin panel and, per program, the plugin parameter each row drives. `schluessel` names the plugin (the preset's `graph`). Null: nothing to drive. */
export function pluginSeiten(panel: Obj, schluessel: string, name: string, zeilenMax = ZEILEN_PLUG, zeilen?: readonly Obj[] | null): PluginSeiten | null {
  const bau: ProgrammBau[] = [];
  const spiel = spielKnoepfe(panel);
  if (spiel.length > 0) {   // PLAY: the knobs that play, by prio, plus the play buttons
    const tasten: { k: string; n: number }[] = [];
    for (const s of (Array.isArray(panel.sections) ? panel.sections : []).filter(istObj)) {
      for (const c of Array.isArray(s.controls) ? s.controls.filter(istObj) : []) {
        const k = schluesselVon(c), art = artVon(c);
        if (k !== null && c.role === 'play' && art?.art === 'wahl' && tasten.length < TASTEN_MAX) tasten.push({ k, n: art.stufen });
      }
    }
    bau.push({ name: 'PLAY', seite: 'main', dreh: spiel, wahl: tasten });
  }
  bau.push(...programmeVon(panel, zeilenMax));
  if (bau.length === 0) return null;
  const programme: Programm[] = [], belegungen: (number | null)[][] = [], stellen: (PluginStelle | undefined)[][] = [];
  const stelle = stellenVon(panel, schluessel, lesungenVon(zeilen));
  for (const p of bau) {
    const eintraege: InstrumentEintrag[] = [], beleg: (number | null)[] = [], st: (PluginStelle | undefined)[] = [];
    p.dreh.forEach((k, i) => { if (k !== null) { eintraege.push({ regler: `Enc ${i + 1}`, knopf: i + 1 }); beleg[i] = alsIndex(k); st[i] = stelle.get(k); } });
    p.wahl.forEach(({ k, n }, j) => {
      const zeile = p.dreh.length + j + 1;
      if (zeile > zeilenMax) return;
      eintraege.push({ regler: `Btn ${j + 1}`, knopf: zeile, stufen: n }); beleg[zeile - 1] = alsIndex(k); st[zeile - 1] = stelle.get(k);
    });
    for (let i = 0; i < beleg.length; i++) if (beleg[i] === undefined) beleg[i] = null;
    programme.push({ name: p.name, seite: p.seite, eintraege });
    belegungen.push(beleg);
    stellen.push(st);
  }
  const seiten: Record<string, InstrumentEintrag[]> = {};
  for (const p of programme) if (p.seite && !(p.seite in seiten)) seiten[p.seite] = p.eintraege;
  return { preset: { schema: 1, name, modell: 'lc3', art: 'instrument', graph: schluessel, eintraege: programme[0].eintraege, seiten, programme }, belegungen, stellen };
}

/** The preset of `modell` for a generated plugin preset: the Launch Control 3 itself, or a model that borrows from it (Launchkey). Null for any other model. */
export function fuerModell(lc3: InstrumentPreset, modell: string): InstrumentPreset | null {
  if (modell === 'lc3') return lc3;
  return KATALOG.find((k) => k.id === modell)?.leiht_von === 'lc3' ? leihe(lc3, modell) : null;
}

/** What the controller follow asks of the plugin host (the project session, wired in areas/server/areas.ts). */
export interface PluginZugang {
  /** the plugin on host stage `insertId` from the project (synchronous, no host call), or null for a stage that is no host stage */
  kennung(insertId: string): { schluessel: string; slot: number; name: string } | null;
  /** the panel of that plugin from the host's parameter list; null while the host is not ready (nothing is started for it) */
  panel(insertId: string): Promise<Record<string, unknown> | null>;
  /** the parameter rows the panel of that stage was built from, as the last `panel` call read them (they give the printed value of a knob row in GET /lernen); absent or null: no text */
  zeilen?(insertId: string): readonly Record<string, unknown>[] | null;
  /** which plugin parameter each knob row 1..16 of host stage `slot` drives now (null: no pages in front) */
  belegung(slot: number, indizes: readonly (number | null)[] | null, insertId?: string): void;
  // ADR 052: the same four for the plugin INSTRUMENT of a track (`geraet {art: 'wirt', name: 'plugin'}`, rows `plugi/<slot>/k1..16`); absent: such a track has its strip, as before
  kennungSpur?(spurId: string): { schluessel: string; slot: number; name: string } | null;
  panelSpur?(spurId: string): Promise<Record<string, unknown> | null>;
  zeilenSpur?(spurId: string): readonly Record<string, unknown>[] | null;
  /** which plugin parameter each row 1..16 of instrument host `slot` drives now; `indizes` null takes it back (`spurId`: the track it was for) */
  belegungSpur?(slot: number, indizes: readonly (number | null)[] | null, spurId: string): void;
}

/** The generated pages per plugin key (the plugin's format and uid; its panel does not change between two stages with the same plugin). */
export class PluginSeitenSpeicher {
  private readonly nach = new Map<string, PluginSeiten | null>();
  /** stage id -> key of the plugin whose pages are in front on it */
  private readonly stufen = new Map<string, string>();
  hat(schluessel: string): boolean { return this.nach.has(schluessel); }
  setze(schluessel: string, s: PluginSeiten | null): void {
    this.nach.set(schluessel, s);
    if (this.nach.size > 64) { const alt = this.nach.keys().next().value; if (alt !== undefined && alt !== schluessel) this.nach.delete(alt); }
  }
  vorn(stufe: string, schluessel: string): void { this.stufen.set(stufe, schluessel); }
  schluesselVon(stufe: string): string | null { return this.stufen.get(stufe) ?? null; }
  lies(schluessel: string): PluginSeiten | null { return this.nach.get(schluessel) ?? null; }
  /** the preset of a model for a key, or null */
  preset(modell: string, schluessel: string): InstrumentPreset | null {
    const s = this.lies(schluessel);
    return s ? fuerModell(s.preset, modell) : null;
  }
  belegung(schluessel: string, programm: number): (number | null)[] | null { return this.lies(schluessel)?.belegungen[programm] ?? null; }
  stellen(schluessel: string, programm: number): (PluginStelle | undefined)[] | null { return this.lies(schluessel)?.stellen[programm] ?? null; }
}
