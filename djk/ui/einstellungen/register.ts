// Settings registry loader (settings plan task 6, spec section 3): reads djk/config/einstellungen.json and refuses anything the gate would
// refuse that matters to the service (shape, vocabulary, duplicate ids). Cross-tree rules (names against code) stay in the Python gate.
import fs from 'node:fs';

export type Typ = 'ordner' | 'datei' | 'programm' | 'ganzzahl' | 'zahl' | 'schalter' | 'auswahl' | 'text' | 'geheim' | 'senke' | 'headphones';
export type Speicher =
  | { art: 'env'; name: string }
  | { art: 'env_muster'; muster: string }
  | { art: 'toml'; datei: 'kern.toml' | 'leitstand.toml' | 'werkstatt.toml'; schluessel: string }
  | { art: 'editor'; route: string }
  | { art: 'abgeleitet'; von: string }
  | { art: 'bau'; name: string }
  | { art: 'systemd_enable'; unit: string };
export interface Grenzen { min?: number; max?: number; werte?: string[]; muss_existieren?: boolean; beschreibbar?: boolean }
export interface Eintrag {
  id: string;
  gruppe: string;
  titel: string;
  hilfe: string;
  typ: Typ;
  vorgabe: string | number | boolean | null;
  speicher: Speicher;
  leser: Array<'seite' | 'start' | 'kern' | 'werkzeug'>;
  wirkung: 'sofort' | 'neustart_seite' | 'neustart_studio';
  sicht: 'nutzer' | 'experte' | 'intern';
  grenzen?: Grenzen;
  neu?: boolean;
  wirkung_grund?: string;
}

const GRUPPEN = ['orte', 'bibliothek', 'audio', 'leistung', 'programme', 'controller', 'sendung', 'zugriff', 'bausteine', 'entwicklung'];
const TYPEN = ['ordner', 'datei', 'programm', 'ganzzahl', 'zahl', 'schalter', 'auswahl', 'text', 'geheim', 'senke', 'headphones'];
const LESER = ['seite', 'start', 'kern', 'werkzeug'];
const WIRKUNG = ['sofort', 'neustart_seite', 'neustart_studio'];
const SICHT = ['nutzer', 'experte', 'intern'];

const istText = (v: unknown): v is string => typeof v === 'string' && v !== '';

const ENVNAME = /^[A-Z][A-Z0-9_]*$/;
const SPEICHER_FELDER: Record<string, string[]> = {
  env: ['name'], env_muster: ['muster'], toml: ['datei', 'schluessel'], editor: ['route'], abgeleitet: ['von'], bau: ['name'], systemd_enable: ['unit'],
};

function pruefeSpeicher(id: string, s: unknown): void {
  const o = s as Record<string, unknown> | null;
  if (!o || typeof o !== 'object' || Array.isArray(o)) throw new Error(`${id}: speicher must be an object`);
  const felder = SPEICHER_FELDER[o.art as string];
  if (!felder) throw new Error(`${id}: unknown speicher.art ${JSON.stringify(o.art)}`);
  for (const f of felder) if (!istText(o[f])) throw new Error(`${id}: speicher.${f} missing for art ${String(o.art)}`);
  for (const k of Object.keys(o)) if (k !== 'art' && !felder.includes(k)) throw new Error(`${id}: unknown field speicher.${k}`);
  if ((o.art === 'env' || o.art === 'bau') && !ENVNAME.test(o.name as string)) throw new Error(`${id}: speicher.name must match ${ENVNAME}`);
  if (o.art === 'toml' && o.datei !== 'kern.toml' && o.datei !== 'leitstand.toml' && o.datei !== 'werkstatt.toml') throw new Error(`${id}: speicher.datei must be kern.toml, leitstand.toml or werkstatt.toml`);
  if (o.art === 'editor' && !(o.route as string).startsWith('/')) throw new Error(`${id}: speicher.route must start with /`);
}

function pruefeGrenzen(id: string, g: unknown): void {
  if (typeof g !== 'object' || g === null || Array.isArray(g)) throw new Error(`${id}: grenzen must be an object`);
  const o = g as Record<string, unknown>;
  for (const k of Object.keys(o)) if (!['min', 'max', 'werte', 'muss_existieren', 'beschreibbar'].includes(k)) throw new Error(`${id}: unknown field grenzen.${k}`);
  for (const k of ['min', 'max']) if (k in o && !(typeof o[k] === 'number' && Number.isFinite(o[k]))) throw new Error(`${id}: grenzen.${k} must be a number`);
  for (const k of ['muss_existieren', 'beschreibbar']) if (k in o && typeof o[k] !== 'boolean') throw new Error(`${id}: grenzen.${k} must be a boolean`);
  if ('werte' in o && !(Array.isArray(o.werte) && o.werte.length > 0 && o.werte.every((w) => typeof w === 'string'))) throw new Error(`${id}: grenzen.werte must be a non-empty list of strings`);
}

const FELDER = ['id', 'gruppe', 'titel', 'hilfe', 'typ', 'vorgabe', 'speicher', 'leser', 'wirkung', 'wirkung_grund', 'sicht', 'grenzen', 'neu'];

function pruefeEintrag(roh: unknown, nr: number): Eintrag {
  const e = roh as Record<string, unknown> | null;
  if (!e || typeof e !== 'object' || Array.isArray(e)) throw new Error(`entry ${nr}: not an object`);
  const id = typeof e.id === 'string' ? e.id : `#${nr}`;
  if (!istText(e.id) || !/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(e.id)) throw new Error(`${id}: bad or missing id`);
  for (const k of Object.keys(e)) if (!FELDER.includes(k)) throw new Error(`${id}: unknown field ${k}`);
  for (const f of ['titel', 'hilfe']) if (!istText(e[f])) throw new Error(`${id}: missing ${f}`);
  if (!GRUPPEN.includes(e.gruppe as string)) throw new Error(`${id}: unknown gruppe ${JSON.stringify(e.gruppe)}`);
  if (!TYPEN.includes(e.typ as string)) throw new Error(`${id}: unknown typ ${JSON.stringify(e.typ)}`);
  if (!WIRKUNG.includes(e.wirkung as string)) throw new Error(`${id}: unknown wirkung ${JSON.stringify(e.wirkung)}`);
  if (!SICHT.includes(e.sicht as string)) throw new Error(`${id}: unknown sicht ${JSON.stringify(e.sicht)}`);
  if (!Array.isArray(e.leser) || e.leser.length === 0 || !e.leser.every((l) => LESER.includes(l)) || new Set(e.leser).size !== e.leser.length) throw new Error(`${id}: leser must be a non-empty list of distinct ${LESER.join(', ')}`);
  if (!('vorgabe' in e) || !(e.vorgabe === null || ['string', 'number', 'boolean'].includes(typeof e.vorgabe))) throw new Error(`${id}: vorgabe must be a string, number, boolean or null`);
  pruefeSpeicher(id, e.speicher);
  if (e.grenzen !== undefined) pruefeGrenzen(id, e.grenzen);
  if (e.neu !== undefined && typeof e.neu !== 'boolean') throw new Error(`${id}: neu must be a boolean`);
  if (e.wirkung_grund !== undefined && !istText(e.wirkung_grund)) throw new Error(`${id}: wirkung_grund must be a non-empty text`);
  const g = (e.grenzen ?? {}) as Record<string, unknown>;
  if (e.typ === 'auswahl' && !(Array.isArray(g.werte) && g.werte.length > 0)) throw new Error(`${id}: auswahl needs grenzen.werte`);
  return e as unknown as Eintrag;
}

export function ladeRegister(pfad: string): Eintrag[] {
  let roh: unknown;
  try { roh = JSON.parse(fs.readFileSync(pfad, 'utf8')); } catch (err) { throw new Error(`registry ${pfad}: not valid JSON or unreadable (${(err as Error).message})`); }
  const liste = Array.isArray(roh) ? roh : (roh && typeof roh === 'object' ? (roh as Record<string, unknown>).einstellungen : undefined);
  if (!Array.isArray(liste)) throw new Error(`registry ${pfad}: expected a list of entries`);
  const ids = new Set<string>();
  return liste.map((x, i) => {
    const e = pruefeEintrag(x, i);
    if (ids.has(e.id)) throw new Error(`duplicate id ${e.id}`);
    ids.add(e.id);
    return e;
  });
}

export function eintragVon(reg: Eintrag[], id: string): Eintrag | undefined {
  return reg.find((e) => e.id === id);
}
