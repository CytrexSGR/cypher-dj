// The visible plan: the steps the AI has laid, their states and the file they live in (pure; the runner is runner.ts, the routes area.ts).
// A step is one block of whole phrases with one plain sentence, the automation moves that make it, and optionally a spare that NOT moves in.
import type { Fahrt } from '../../track.ts';

export const TAKTE_PHRASE = 8;            // blocks start on bar 1 mod 8 and last whole phrases
export const MAX_TAKTE = 64;
export const MAX_TEXT = 60;               // one row of the page
export const MAX_AKT = 40;
export const MAX_OFFEN = 400;             // waiting steps: about four hours of 16-bar blocks
export const MAX_JE_AUFRUF = 16;
export const NAH_TAKTE = 16;              // an AI cannot take out what starts sooner than this
export const TROCKEN_TAKTE = 32;          // a running plan with nothing left is over this long after its last block

export type Stand = 'geplant' | 'scharf' | 'laeuft' | 'gespielt' | 'nein' | 'ausgelassen';
export type Zustand = 'bereit' | 'laeuft' | 'gehalten';
export type HaltGrund = 'stopp_cypher' | 'abbruch' | 'stille' | 'uhr' | 'neustart' | 'halt';
export interface Ersatz { text: string; fahrten: Fahrt[] }
export interface Neu { akt: string; takte: number; energie: number; text: string; fahrten: Fahrt[]; statt: Ersatz | null }
export interface Schritt extends Neu { nr: number; stand: Stand; getauscht: boolean; start_takt: number | null; grund: string | null }
export interface Ereignis { n: number; art: 'not' | 'refused' | 'spare' | 'partly' | 'halt' | 'empty'; nr: number | null; text: string; takt: number | null; grund?: string }
export interface Plan {
  version: 1; zustand: Zustand; halt_grund: HaltGrund | null; naechster_takt: number | null; naechste_nr: number;
  ereignis_nr: number; ereignisse: Ereignis[]; eintraege: Schritt[];
}

export const leerPlan = (): Plan => ({ version: 1, zustand: 'bereit', halt_grund: null, naechster_takt: null, naechste_nr: 1, ereignis_nr: 0, ereignisse: [], eintraege: [] });
export const offen = (p: Plan): Schritt[] => p.eintraege.filter((e) => e.stand === 'geplant' || e.stand === 'scharf');
// the run name of a step's automation track; the spare has its own, so it never meets the run it replaces
export const laufName = (e: Pick<Schritt, 'nr' | 'getauscht'>): string => `fp-${e.nr}${e.getauscht ? '-s' : ''}`;
// the first phrase bar (bar 1 mod 8) at or after a bar
export const phraseAb = (takt: number): number => Math.ceil((Math.max(1, takt) - 1) / TAKTE_PHRASE) * TAKTE_PHRASE + 1;

// The file after a restart: a plan never runs on by itself, an armed step is planned again. Anything unreadable is an empty plan.
export function ausDatei(text: string): Plan {
  let p: Plan;
  try { p = JSON.parse(text) as Plan; } catch { return leerPlan(); }
  if (p?.version !== 1 || !Array.isArray(p.eintraege) || !Array.isArray(p.ereignisse)) return leerPlan();
  for (const e of p.eintraege) {
    if (e.stand === 'scharf') { e.stand = 'geplant'; e.start_takt = null; }
    if (e.stand === 'laeuft') e.stand = 'gespielt';
  }
  const wartet = offen(p).length > 0;
  return { ...p, zustand: wartet ? 'gehalten' : 'bereit', halt_grund: wartet ? 'neustart' : null, naechster_takt: null };
}

const satz = (x: unknown, max: number): x is string => typeof x === 'string' && x.trim() !== '' && x.length <= max && !/[\u0000-\u001f\u007f]/.test(x);

// The plain fields of one step of a `dazu` call; the moves are checked by the track route afterwards.
export function pruefeSchritt(roh: unknown): { fehler: string } | { akt: string; takte: number; energie: number; text: string } {
  if (!roh || typeof roh !== 'object') return { fehler: 'a step is an object {text, takte, energie?, akt?, fahrten or spur, statt?}' };
  const d = roh as Record<string, unknown>;
  if (!satz(d.text, MAX_TEXT)) return { fehler: `text: one plain sentence of 1 to ${MAX_TEXT} characters` };
  const takte = d.takte ?? 16, energie = d.energie ?? 3, akt = d.akt ?? '';
  if (typeof takte !== 'number' || !Number.isInteger(takte) || takte < TAKTE_PHRASE || takte > MAX_TAKTE || takte % TAKTE_PHRASE !== 0) return { fehler: `takte: a multiple of ${TAKTE_PHRASE} from ${TAKTE_PHRASE} to ${MAX_TAKTE}` };
  if (typeof energie !== 'number' || !Number.isInteger(energie) || energie < 1 || energie > 5) return { fehler: 'energie: an integer from 1 to 5' };
  if (akt !== '' && !satz(akt, MAX_AKT)) return { fehler: `akt: the name of the part of the set, at most ${MAX_AKT} characters` };
  return { akt: akt as string, takte, energie, text: d.text };
}

// What the page and the AI read: the waiting steps with their estimated start bar, the running one, the last three that are over.
export function sicht(p: Plan, takt: number | null, opt: { seit?: number; max?: number } = {}): Record<string, unknown> {
  const wartend = offen(p), max = opt.max ?? 8, lauf = p.eintraege.find((e) => e.stand === 'laeuft');
  let start = p.zustand === 'laeuft' ? p.naechster_takt : null;
  const voraus = wartend.slice(0, max).map((e) => {
    const z = { nr: e.nr, akt: e.akt, text: e.text, takte: e.takte, energie: e.energie, stand: e.stand, start_takt: start,
      in_takten: start !== null && takt !== null ? start - takt : null, statt: e.statt && !e.getauscht ? e.statt.text : null };
    if (start !== null) start += e.takte;
    return z;
  });
  return {
    zustand: p.zustand, halt_grund: p.halt_grund, takt, naechster_takt: p.zustand === 'laeuft' ? p.naechster_takt : null,
    laeuft: lauf && lauf.start_takt !== null ? { nr: lauf.nr, akt: lauf.akt, text: lauf.text, energie: lauf.energie, bis_takt: lauf.start_takt + lauf.takte } : null,
    offen: wartend.length, offen_takte: wartend.reduce((s, e) => s + e.takte, 0), voraus,
    gespielt: p.eintraege.filter((e) => e.stand === 'gespielt' || e.stand === 'nein' || e.stand === 'ausgelassen').slice(-3).map((e) => ({ nr: e.nr, text: e.text, stand: e.stand, ...(e.grund ? { grund: e.grund } : {}) })),
    ereignis_nr: p.ereignis_nr, ereignisse: opt.seit === undefined ? [] : p.ereignisse.filter((e) => e.n > (opt.seit as number)),
  };
}
