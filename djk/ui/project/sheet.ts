// The production sheet (project field `sheet`, command sheet_set): the model check. It is the memory of a track that is built in passes, so that another
// player can take over: genre, pass, reference, a table of the parts (who leads, who supports, what lies under it, wanted energy), open points and the
// owner's sentences. No part of the playback. Imports only the pass names of the page module, so the model check can use it without a cycle.
import { SHEET_PASSES } from '../public/production/sheet.js';

export const SHEET_PARTS_MAX = 32;
export const SHEET_VOICES_MAX = 16;    // support or bed tracks of one part
export const SHEET_OPEN_MAX = 16;
export const SHEET_WORDS_MAX = 64;
export const SHEET_DB_MIN = -60;       // level_db and bright_db are relative to the loudest part: -60..0

export interface SheetPart { name: string; lead: string; support?: string[]; bed?: string[]; level_db?: number; bright_db?: number }
export interface Sheet { genre: string; pass: number; reference?: string; parts?: SheetPart[]; open?: string[]; words?: string[] }

const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/** Error text for a one line text of 1..max characters, or null. */
export function lineError(x: unknown, max: number): string | null {
  if (typeof x !== 'string' || x.trim() === '' || Array.from(x).length > max) return `text of 1 to ${max} characters expected`;
  return CONTROL.test(x) ? 'no control characters (line breaks included) allowed' : null;
}

function listError(x: unknown, wo: string, count: number, max: number): string | null {
  if (!Array.isArray(x) || x.length < 1 || x.length > count) return `${wo}: list of 1 to ${count} texts expected (absent when empty)`;
  for (let i = 0; i < x.length; i += 1) {
    const f = lineError(x[i], max);
    if (f) return `${wo}[${i}]: ${f}`;
  }
  return null;
}

function partError(x: unknown, wo: string): string | null {
  if (!isObject(x)) return `${wo}: object expected`;
  for (const k of Object.keys(x)) if (!['name', 'lead', 'support', 'bed', 'level_db', 'bright_db'].includes(k)) return `${wo}.${k}: unknown field`;
  for (const k of ['name', 'lead']) {
    const f = lineError(x[k], k === 'name' ? 40 : 80);
    if (f) return `${wo}.${k}: ${f}`;
  }
  const seen = new Set<unknown>([x.lead]);
  for (const k of ['support', 'bed']) {
    if (!(k in x)) continue;
    const f = listError(x[k], `${wo}.${k}`, SHEET_VOICES_MAX, 80);
    if (f) return f;
    for (const t of x[k] as string[]) {
      if (seen.has(t)) return `${wo}.${k}: ${t} has a role in this part already (one role per track and part)`;
      seen.add(t);
    }
  }
  for (const k of ['level_db', 'bright_db']) {
    const v = x[k];
    if (k in x && !(typeof v === 'number' && v >= SHEET_DB_MIN && v <= 0)) return `${wo}.${k}: number ${SHEET_DB_MIN} to 0 expected (0 = the loudest part)`;
  }
  return null;
}

/** Error text for a whole `sheet` value, or null. */
export function sheetError(x: unknown): string | null {
  if (!isObject(x)) return 'sheet: object expected';
  for (const k of Object.keys(x)) if (!['genre', 'pass', 'reference', 'parts', 'open', 'words'].includes(k)) return `sheet.${k}: unknown field`;
  const g = lineError(x.genre, 40);
  if (g) return `sheet.genre: ${g}`;
  if (!Number.isInteger(x.pass) || (x.pass as number) < 1 || (x.pass as number) > SHEET_PASSES.length) {
    return `sheet.pass: whole number 1 to ${SHEET_PASSES.length} expected`;
  }
  if ('reference' in x) {
    const f = lineError(x.reference, 120);
    if (f) return `sheet.reference: ${f}`;
  }
  if ('parts' in x) {
    const p = x.parts;
    if (!Array.isArray(p) || p.length < 1 || p.length > SHEET_PARTS_MAX) return `sheet.parts: 1 to ${SHEET_PARTS_MAX} parts expected (absent when empty)`;
    for (let i = 0; i < p.length; i += 1) {
      const f = partError(p[i], `sheet.parts[${i}]`);
      if (f) return f;
    }
  }
  return ('open' in x ? listError(x.open, 'sheet.open', SHEET_OPEN_MAX, 200) : null)
    ?? ('words' in x ? listError(x.words, 'sheet.words', SHEET_WORDS_MAX, 280) : null);
}
