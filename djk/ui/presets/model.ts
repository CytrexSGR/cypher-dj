// Presets (package 1.16 "Browser"): data model, names, validation. No file access here (store.ts), no HTTP (area.ts).
// Every product decision behind these rules is written down in DECISIONS.md; change both together.
import { modulationFehler, type ModSlot } from '../modulation_slots.ts';
import { GERAETE, geraetVon, paramVon, type GeraetDef, type GeraetTyp } from './devices.ts';
import { stiftFehler, type Stift } from '../steckfeld.ts';
import { ZUSTAND_SHA, type Zustand } from './surge_state.ts';
import { FELDER, pruefeBeschreibung, fehlerText, type Beschreibung, type BeschreibungsFehler, type Familie, type Vokabular } from './vocabulary.ts';
export { PRESET_ID } from './preset_id.ts';

export const SCHEMA = 1;
export type Herkunft = 'werk' | 'nutzer';   // werk: factory, shipped read-only with the repository; nutzer: saved by the user
export const HERKUENFTE: readonly Herkunft[] = ['werk', 'nutzer'];
export type Wert = number | boolean | string;

// One preset file (<ordner>/<geraet>/<slug>.preset.json). Herkunft and slug are not stored: they follow from where the file lives.
// beschreibung is required and checked against the closed vocabulary (vokabular.json, DECISIONS.md P-V1..P-V6).
export const ENDUNG = '.preset.json';
export const DATEINAME = /^([a-z0-9][a-z0-9-]{0,47})\.preset\.json$/;
export interface Preset {
  schema: 1;
  name: string;
  geraet_typ: GeraetTyp;
  geraet: string;
  graph?: string;          // 1.16 F2: the Baukasten graph name; required for baukasten, forbidden otherwise
  werte: Record<string, Wert>;
  modulation?: ModSlot[];  // modulation matrix slots (baukasten/3 `modulation`); baukasten only; absent = a track keeps its own list when the preset is applied
  stifte?: Stift[];        // Kraken patch field: the pins [satz, zeile, spalte, wert] (steckfeld.ts normal form); baukasten only; absent = the graph's default pins
  zustand?: Zustand;       // D30: the Surge state file (surge_state.ts); required for surge (whose werte are empty), forbidden otherwise. Part of the sound.
  beschreibung: Beschreibung;
  tags: string[];
  notiz: string;
  autor?: 'cypher';        // 1.16 F4/F13: saved by Cypher; absent = Andreas. Not part of klang.
  angelegt: string;
  geaendert: string;
}
export interface Eintrag {
  herkunft: Herkunft; geraet: string; geraet_typ: GeraetTyp | null; slug: string; name: string; tags: string[]; geaendert: string | null;
  beschreibung: Beschreibung | null; familie: Familie | null;   // null only for a damaged file (fehler set)
  fehler?: string;
  graph?: string;   // a voice preset (baukasten): the graph it belongs to
  autor?: 'cypher';
  verworfen_bank?: true;   // only in a list asked with verworfene: this preset is discarded on the listening bench
}

// Limits (DECISIONS.md "Naming rules")
export const SLUG = /^[a-z0-9][a-z0-9-]{0,47}$/;
export const NAME_MAX = 64;
export const TAG = /^[a-z0-9][a-z0-9 -]{0,23}$/;
export const TAGS_MAX = 16;
export const NOTIZ_MAX = 500;
export const DATEI_MAX = 256 * 1024;   // a preset of the biggest device (EQ, 58 parameters) is about 3 KB
// Graph name of a Baukasten preset: a copy of BK_GRAPH_NAME in project/model.ts (not imported: that module pulls in the project
// model); tests/presets_store.test.mjs pins both equal.
export const GRAPH_NAME = /^[a-z0-9_-]{1,32}$/;
const STEUER = /[\u0000-\u001f\u007f-\u009f]/;
export const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

// details: for beschreibung_ungueltig and anfrage_ungueltig every single error with the admissible words (erlaubt), so the page
// and an agent can show or correct them (DECISIONS.md P-V3)
export class PresetFehler extends Error {
  readonly code: number; readonly fehler: string; readonly text: string; readonly details?: BeschreibungsFehler[]; readonly zusatz?: Record<string, unknown>;
  // zusatz: extra fields of the refusal answer (graph_anders / kein_graph name the preset's graph, so the page can ask to load it)
  constructor(code: number, fehler: string, text?: string, details?: BeschreibungsFehler[], zusatz?: Record<string, unknown>) {
    super(fehler); this.code = code; this.fehler = fehler; this.text = text ?? PRESET_TEXT[fehler] ?? `request refused (${fehler})`;
    if (details) this.details = details;
    if (zusatz) this.zusatz = zusatz;
  }
}
// graph_fehlt on APPLY (the save path answers 400 with the PRESET_TEXT text: the preset names no graph; here the name is there but the folder lacks the instrument)
export const GRAPH_FEHLT_ANWENDEN = 'the instrument of this preset is not installed';
// English texts for the page (http/reasons.ts is not ours to extend; the reasons stay local to this module)
export const PRESET_TEXT: Readonly<Record<string, string>> = {
  name_ungueltig: `the name needs 1 to ${NAME_MAX} characters with at least one letter or digit, no control characters`,
  name_vergeben: 'a preset with this name already exists for this device',
  slug_ungueltig: 'not a valid preset name in the address',
  herkunft_ungueltig: 'the origin must be werk (factory) or nutzer (user)',
  geraet_unbekannt: 'unknown device',
  geraet_typ_falsch: 'the device type does not match the device',
  werte_ungueltig: 'werte must be an object with at least one parameter',
  parameter_unbekannt: 'the device has no parameter of this name',
  wert_ungueltig: 'a parameter value has the wrong type or is out of range',
  stifte_ungueltig: 'the pins must be a sorted list of [satz 0..1, zeile 0..15, spalte 0..15, wert -1..1 but not 0], at most 512, no position twice',
  stifte_verboten: 'only a Cypher Modular preset carries pins',
  modulation_ungueltig: 'the modulation must be a list of at most 64 valid slots',
  modulation_verboten: 'only a Cypher Modular preset carries a modulation',
  zustand_fehlt: 'a Surge preset needs its state (a .fxp patch); this one has none or its file is missing',
  zustand_ungueltig: 'the Surge state is not a Surge patch file or does not match its hash',
  zustand_verboten: 'only a Surge preset carries a state',
  surge_kanal: 'a Surge preset goes on the bass or melody instrument (erz/2, erz/3) or on a Surge track',
  kein_surge: 'this target does not play Surge right now (another instrument or graph is loaded on it)',
  wirt: 'the Surge host did not answer; is the instrument running?',
  tags_ungueltig: `up to ${TAGS_MAX} tags, each 1 to 24 characters a-z, 0-9, space or dash`,
  notiz_ungueltig: `the note may have up to ${NOTIZ_MAX} characters`,
  beschreibung_ungueltig: 'the description is not valid: kind, sub-kind, character, genre, use, energy and one sentence, with words from the vocabulary',
  anfrage_ungueltig: 'the search uses a field or word that is not in the vocabulary',
  unbekannt: 'no such preset',
  json_kaputt: 'the preset file is not readable JSON; it was left untouched',
  schema_unbekannt: 'the preset file has a schema version this page does not know',
  preset_ungueltig: 'the preset file is damaged; it was left untouched',
  zu_gross: 'the preset file is too large',
  werk_schreibgeschuetzt: 'factory presets cannot be changed; save a copy under a new name',
  veraltet: 'the preset was changed elsewhere in the meantime; reload and try again',
  preset_busy: 'another program is writing this device\'s presets right now; try again',
  koerper_ungueltig: 'the request body must be a JSON object',
  nicht_gefunden: 'no such preset route',
  // package 1.16 rest
  graph_fehlt: 'a Cypher Modular preset needs the name of its graph (graph)',
  graph_verboten: 'only a Cypher Modular preset carries a graph name',
  graph_ungueltig: 'the graph name needs 1 to 32 characters a-z, 0-9, _ or -',
  nur_andreas_preset: 'Cypher may change only presets she saved herself; this one is the human\'s',
  kein_ziel: 'this device has no running instance in PRODUCTION to apply the preset to (the return hall is the kern\'s own hall)',
  art_nicht_aktiv: 'this insert kind is not active yet (slice 4b); the preset cannot be applied to an insert stage',
  geraet_passt_nicht: 'the preset belongs to another device than the target',
  graph_anders: 'the Cypher Modular preset belongs to another graph than the one loaded on the track or channel',
  kein_graph: 'no graph is loaded on this channel',
  graph_latenz: 'the instrument of this preset delays its signal and cannot play a SEQ pattern; load it on a track outside the sequencer',
  kein_projekt: 'no project is open',
  ziel_unbekannt: 'no such target (track, insert stage, strip or channel)',
  kanal_art: 'this channel kind does not carry the device',
  preset_id_ungueltig: 'not a preset id <werk|nutzer>:<geraet>/<slug>',
};

// Search text and slug: lower case, umlauts spelled out, accents dropped (same rule as slugVon in collection.ts)
export function falte(s: string): string {
  return s.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '');
}
export function slugVon(name: string): string {
  return falte(name).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48).replace(/-+$/, '');
}

export function pruefeName(roh: unknown): string {
  if (typeof roh !== 'string') throw new PresetFehler(400, 'name_ungueltig');
  const n = roh.trim().replace(/\s+/g, ' ');
  if (n.length < 1 || n.length > NAME_MAX || STEUER.test(roh) || slugVon(n) === '') throw new PresetFehler(400, 'name_ungueltig');
  return n;
}
export function pruefeSlug(s: unknown): string {
  if (typeof s !== 'string' || !SLUG.test(s)) throw new PresetFehler(400, 'slug_ungueltig');
  return s;
}
export function pruefeHerkunft(h: unknown): Herkunft {
  if (typeof h !== 'string' || !(HERKUENFTE as readonly string[]).includes(h)) throw new PresetFehler(400, 'herkunft_ungueltig');
  return h as Herkunft;
}
export function pruefeGeraet(id: unknown): GeraetDef {
  const g = typeof id === 'string' ? geraetVon(id) : undefined;
  if (!g) throw new PresetFehler(400, 'geraet_unbekannt');
  return g;
}
export function pruefeTags(roh: unknown): string[] {
  if (roh === undefined || roh === null) return [];
  if (!Array.isArray(roh) || roh.length > TAGS_MAX) throw new PresetFehler(400, 'tags_ungueltig');
  const aus: string[] = [];
  for (const t of roh) {
    if (typeof t !== 'string') throw new PresetFehler(400, 'tags_ungueltig');
    const k = falte(t.trim()).replace(/\s+/g, ' ');
    if (!TAG.test(k)) throw new PresetFehler(400, 'tags_ungueltig');
    if (!aus.includes(k)) aus.push(k);
  }
  return aus;
}
export function pruefeNotiz(roh: unknown): string {
  if (roh === undefined || roh === null) return '';
  if (typeof roh !== 'string' || roh.length > NOTIZ_MAX) throw new PresetFehler(400, 'notiz_ungueltig');
  return roh;
}

// Parameter values by stable name. streng (writing): an unknown name is refused. Not streng (reading a file): unknown names are
// dropped and reported in `verworfen`, so a preset survives a plugin version that removed a parameter (DECISIONS.md D6).
export function pruefeWerte(g: GeraetDef, roh: unknown, streng: boolean): { werte: Record<string, Wert>; verworfen: string[] } {
  if (roh === null || typeof roh !== 'object' || Array.isArray(roh)) throw new PresetFehler(400, 'werte_ungueltig');
  if (g.herkunft === 'wirt') {   // D30: the sound is the state, there are no values beside it
    if (Object.keys(roh).length > 0) throw new PresetFehler(400, 'werte_ungueltig', `${g.titel} has no values: its sound is the state (zustand)`);
    return { werte: {}, verworfen: [] };
  }
  const eintraege = Object.entries(roh as Record<string, unknown>);
  if (eintraege.length < 1 || eintraege.length > g.parameter.length + 64) throw new PresetFehler(400, 'werte_ungueltig');
  const werte: Record<string, Wert> = {}, verworfen: string[] = [];
  for (const [name, w] of eintraege) {
    const p = paramVon(g, name);
    if (!p) {
      if (streng) throw new PresetFehler(400, 'parameter_unbekannt', `${g.titel} has no parameter "${name.slice(0, 40)}"`);
      verworfen.push(name);
      continue;
    }
    const d = p.def;
    const gut = d.art === 'zahl' ? typeof w === 'number' && Number.isFinite(w) && w >= d.min && w <= d.max
      : d.art === 'schalter' ? typeof w === 'boolean'
        : typeof w === 'string' && d.werte.includes(w);
    if (!gut) {
      const soll = d.art === 'zahl' ? `a number from ${d.min} to ${d.max}` : d.art === 'schalter' ? 'true or false' : `one of ${d.werte.join(', ')}`;
      throw new PresetFehler(400, 'wert_ungueltig', `${p.titel} (${name}) must be ${soll}`);
    }
    werte[name] = w as Wert;
  }
  if (Object.keys(werte).length === 0) throw new PresetFehler(400, 'werte_ungueltig');
  return { werte, verworfen };
}

// The description against the vocabulary, plus one rule the vocabulary alone cannot know: the kind's family must be the device
// type (a compressor preset cannot be described as a bass). Rejects, never repairs (P-V3). code: 400 for input, 409 for a file.
export function pruefeBeschreibungFuer(g: GeraetDef, roh: unknown, vok: Vokabular, code: number): Beschreibung {
  const f = pruefeBeschreibung(roh, vok);
  const o = roh as Record<string, unknown>;
  // The Baukasten device carries instrument graphs and effect graphs under one device id (typ instrument), so its description may name a kind of
  // either family; every other device keeps the family of its type.
  const familien = g.id === 'baukasten' ? (['instrument', 'effekt'] as const) : ([g.typ] as const);
  if (!f.length && !familien.some((fam) => vok.familieVon.get(o.art as string) === fam)) {
    f.push({ feld: 'art', code: 'familie', wert: o.art, erlaubt: familien.flatMap((fam) => Object.keys(vok.inhalt.familien[fam])) });
  }
  if (f.length) throw new PresetFehler(code, 'beschreibung_ungueltig', `${PRESET_TEXT.beschreibung_ungueltig}; ${f.map(fehlerText).join('; ')}`, f);
  // stored in the fixed field order of FELDER, lists copied
  return Object.fromEntries(FELDER.map((k) => [k, Array.isArray(o[k]) ? [...(o[k] as string[])] : o[k]])) as unknown as Beschreibung;
}

// 1.16 F2: graph is required for baukasten and refused for every other device (code 400; a file turns it into 409 preset_ungueltig)
export function pruefeGraph(g: GeraetDef, roh: unknown): { graph?: string } {
  if (g.id !== 'baukasten') {
    if (roh !== undefined) throw new PresetFehler(400, 'graph_verboten');
    return {};
  }
  if (roh === undefined) throw new PresetFehler(400, 'graph_fehlt');
  if (typeof roh !== 'string' || !GRAPH_NAME.test(roh)) throw new PresetFehler(400, 'graph_ungueltig');
  return { graph: roh };
}

// Patch field pins: absent is fine for every device, present only for baukasten and then a good stored list (steckfeld.ts stiftFehler).
// Absent in the preset means "the graph's default pins" when it is applied; an empty list means "no pin at all".
export function pruefeStifte(g: GeraetDef, roh: unknown): { stifte?: Stift[] } {
  if (roh === undefined) return {};
  if (g.id !== 'baukasten') throw new PresetFehler(400, 'stifte_verboten');
  const f = stiftFehler(roh);
  if (f !== null) throw new PresetFehler(400, 'stifte_ungueltig', `${PRESET_TEXT.stifte_ungueltig} (${f})`);
  return { stifte: (roh as Stift[]).map((e) => [e[0], e[1], e[2], e[3]] as Stift) };
}

// Modulation slots: absent is fine for every device, present only for baukasten and then a slot list of the shared rules (modulation_slots.ts; the blocks are not
// checked here, a preset knows its graph only by name). Absent in the preset means "leave the track's list as it is" when it is applied.
export function pruefeModulation(g: GeraetDef, roh: unknown): { modulation?: ModSlot[] } {
  if (roh === undefined) return {};
  if (g.id !== 'baukasten') throw new PresetFehler(400, 'modulation_verboten');
  const f = modulationFehler(roh, null);
  if (f !== null) throw new PresetFehler(400, 'modulation_ungueltig', `${PRESET_TEXT.modulation_ungueltig} (${f})`);
  return { modulation: structuredClone(roh) as ModSlot[] };
}

// D30: the state reference, required for surge and refused for every other device
export function pruefeZustand(g: GeraetDef, roh: unknown): { zustand?: Zustand } {
  if (g.herkunft !== 'wirt') {
    if (roh !== undefined) throw new PresetFehler(400, 'zustand_verboten');
    return {};
  }
  const sha = (roh as { sha256?: unknown } | undefined)?.sha256;
  if (roh === undefined) throw new PresetFehler(400, 'zustand_fehlt');
  if (typeof sha !== 'string' || !ZUSTAND_SHA.test(sha)) throw new PresetFehler(400, 'zustand_ungueltig');
  return { zustand: { sha256: sha } };
}

export interface NeuEingabe { name: unknown; geraet: unknown; geraet_typ?: unknown; graph?: unknown; werte: unknown; stifte?: unknown; modulation?: unknown; zustand?: unknown; beschreibung: unknown; tags?: unknown; notiz?: unknown }
// A new or overwritten preset from user input (strict). The timestamps are set by the store.
export function pruefeEingabe(e: NeuEingabe, vok: Vokabular): Omit<Preset, 'angelegt' | 'geaendert'> {
  const g = pruefeGeraet(e.geraet);
  if (e.geraet_typ !== undefined && e.geraet_typ !== g.typ) throw new PresetFehler(400, 'geraet_typ_falsch');
  return { schema: SCHEMA, name: pruefeName(e.name), geraet_typ: g.typ, geraet: g.id, ...pruefeGraph(g, e.graph), werte: pruefeWerte(g, e.werte, true).werte, ...pruefeStifte(g, e.stifte), ...pruefeModulation(g, e.modulation), ...pruefeZustand(g, e.zustand),
    beschreibung: pruefeBeschreibungFuer(g, e.beschreibung, vok, 400), tags: pruefeTags(e.tags), notiz: pruefeNotiz(e.notiz) };
}

// A preset read from disk. Every refusal is 409 (the request was fine, the file is not); the file itself is never changed.
// A description that does not pass the vocabulary is its own reason (beschreibung_ungueltig, with details), so the page can say
// what to fix; the file stays as it is and can be replaced by saving with ueberschreiben.
export function pruefeDatei(j: unknown, geraetOrdner: string, vok: Vokabular): Preset & { verworfen: string[] } {
  if (j === null || typeof j !== 'object' || Array.isArray(j)) throw new PresetFehler(409, 'preset_ungueltig');
  const o = j as Record<string, unknown>;
  if (o.schema !== SCHEMA) throw new PresetFehler(409, 'schema_unbekannt', `schema ${JSON.stringify(o.schema ?? null).slice(0, 20)}; this page reads schema ${SCHEMA}`);
  try {
    const g = pruefeGeraet(o.geraet);
    if (g.id !== geraetOrdner || o.geraet_typ !== g.typ) throw new PresetFehler(409, 'preset_ungueltig');
    if (typeof o.angelegt !== 'string' || !ISO.test(o.angelegt) || typeof o.geaendert !== 'string' || !ISO.test(o.geaendert)) throw new PresetFehler(409, 'preset_ungueltig');
    const { werte, verworfen } = pruefeWerte(g, o.werte, false);
    const name = pruefeName(o.name), tags = pruefeTags(o.tags), notiz = pruefeNotiz(o.notiz);
    const beschreibung = pruefeBeschreibungFuer(g, o.beschreibung, vok, 409);
    const graph = pruefeGraph(g, o.graph);
    const stifte = pruefeStifte(g, o.stifte), modulation = pruefeModulation(g, o.modulation), zustand = pruefeZustand(g, o.zustand);
    if (o.autor !== undefined && o.autor !== 'cypher') throw new PresetFehler(409, 'preset_ungueltig');
    return { schema: SCHEMA, name, geraet_typ: g.typ, geraet: g.id, ...graph, werte, ...stifte, ...modulation, ...zustand, beschreibung, tags, notiz, ...(o.autor === 'cypher' ? { autor: 'cypher' as const } : {}),
      angelegt: o.angelegt, geaendert: o.geaendert, verworfen };
  } catch (e) {
    if (e instanceof PresetFehler && e.code === 400) throw new PresetFehler(409, 'preset_ungueltig', `${PRESET_TEXT.preset_ungueltig} (${e.fehler})`);
    throw e;
  }
}

// Description filter, one implementation for the list (passt) and the register query (register.ts frage): kind, sub-kind,
// device, origin "any of"; character "all of"; genre and use "any of"; energy one value or a range (DECISIONS.md P-R5).
// The words are checked against the vocabulary before (register.ts pruefeAnfrage); here they are only compared.
export interface BeschreibungsFilter {
  familie?: Familie; art?: string[]; unterart?: string[]; charakter?: string[]; genre?: string[]; einsatz?: string[];
  energie?: number | { min?: number; max?: number };
}
const BESCHREIBUNGS_FILTER = ['familie', 'art', 'unterart', 'charakter', 'genre', 'einsatz', 'energie'] as const;
export const hatBeschreibungsFilter = (f: BeschreibungsFilter): boolean => BESCHREIBUNGS_FILTER.some((k) => f[k] !== undefined);
export function passtBeschreibung(b: Beschreibung | null, familie: Familie | null, f: BeschreibungsFilter): boolean {
  if (!hatBeschreibungsFilter(f)) return true;
  if (!b) return false;
  const emin = typeof f.energie === 'number' ? f.energie : f.energie?.min;
  const emax = typeof f.energie === 'number' ? f.energie : f.energie?.max;
  return (!f.familie || familie === f.familie)
    && (!f.art || f.art.includes(b.art)) && (!f.unterart || f.unterart.includes(b.unterart))
    && (!f.charakter || f.charakter.every((w) => b.charakter.includes(w)))
    && (!f.genre || f.genre.some((w) => b.genre.includes(w)))
    && (!f.einsatz || f.einsatz.some((w) => b.einsatz.includes(w)))
    && (emin === undefined || b.energie >= emin) && (emax === undefined || b.energie <= emax);
}

// Free-text search, one rule for the list, the register query and the page (public/presets.js has its own copy): every word
// must occur in name, tags, note, device id, device title or the description (sentence and words); folded, "_" equals a space.
// A graph preset is also found by the title of its graph and of the graphs its tags name: `titleOf` answers the title, else the word itself.
export function suchWoerter(q: string | undefined): string[] { return falte(q ?? '').replace(/_/g, ' ').split(/\s+/).filter(Boolean); }
export type TitleOf = (graph: string) => string;
export function heuhaufen(e: { name: string; tags?: string[]; notiz?: string; geraet: string; graph?: string; beschreibung?: Beschreibung | null }, titleOf: TitleOf = (g) => g): string {
  const b = e.beschreibung;
  const titles = e.geraet === 'baukasten' ? [e.graph, ...(e.tags ?? [])].filter((g): g is string => !!g).filter((g) => titleOf(g) !== g).map(titleOf) : [];
  const teile = [e.name, ...(e.tags ?? []), ...titles, e.notiz ?? '', e.geraet, GERAETE.find((g) => g.id === e.geraet)?.titel ?? ''];
  if (b) teile.push(b.text, b.art, b.unterart, ...b.charakter, ...b.genre, ...b.einsatz);
  return falte(teile.join(' ')).replace(/_/g, ' ');
}

// Search over a list: q as above; tag, geraet, geraet_typ and herkunft filter exactly; then the description filter.
export interface Filter extends BeschreibungsFilter { q?: string; tag?: string; geraet?: string; geraet_typ?: string; herkunft?: string; verworfene?: boolean; alle?: boolean }
export function passt(e: Eintrag & { notiz?: string }, f: Filter, titleOf?: TitleOf): boolean {
  if (f.geraet && e.geraet !== f.geraet) return false;
  if (f.geraet_typ && e.geraet_typ !== f.geraet_typ) return false;
  if (f.herkunft && e.herkunft !== f.herkunft) return false;
  if (f.tag && !e.tags.includes(falte(f.tag.trim()))) return false;
  if (!passtBeschreibung(e.beschreibung ?? null, e.familie ?? null, f)) return false;
  const woerter = suchWoerter(f.q);
  if (woerter.length === 0) return true;
  const heu = heuhaufen(e, titleOf);
  return woerter.every((w) => heu.includes(w));
}
// User presets first (they are what the user made), then factory; within each by folded name, then slug
export function sortiere<T extends Eintrag>(l: T[]): T[] {
  const rang = (h: Herkunft): number => (h === 'nutzer' ? 0 : 1);
  return l.sort((a, b) => rang(a.herkunft) - rang(b.herkunft) || a.geraet.localeCompare(b.geraet) || falte(a.name).localeCompare(falte(b.name)) || a.slug.localeCompare(b.slug));
}
