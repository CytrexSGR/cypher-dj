// Value validation and the atomic write of the settings service (settings plan task 6, D9). Pure apart from the file system probes of
// `ordner`, `datei` and `programm`; nothing here writes except `schreibeAtomar`.
import fs from 'node:fs';
import path from 'node:path';
import { schreibeAtomar as atomar } from '../atomar.ts';
import type { Eintrag } from './register.ts';

export interface Umwelt { home: string; heim: string; konfig: string; senken?: string[]; headphones?: string[] }
export type Ergebnis = { ok: true; wert: string } | { ok: false; grund: 'ungueltig' | 'ordner_fehlt' | 'nicht_beschreibbar'; detail: string };

const nein = (grund: 'ungueltig' | 'ordner_fehlt' | 'nicht_beschreibbar', detail: string): Ergebnis => ({ ok: false, grund, detail });
const ja = (wert: string): Ergebnis => ({ ok: true, wert });

/** Placeholders {HOME} {HEIM} {KONFIG}, then a leading ~ or ~/ ; result must be absolute. Null when it is not. */
function aufloesen(s: string, u: Umwelt): string | null {
  let r = s.replaceAll('{HOME}', u.home).replaceAll('{HEIM}', u.heim).replaceAll('{KONFIG}', u.konfig);
  if (r === '~') r = u.home;
  else if (r.startsWith('~/')) r = path.join(u.home, r.slice(2));
  return path.isAbsolute(r) ? path.resolve(r) : null;
}

function statOrNull(p: string): fs.Stats | null {
  try { return fs.statSync(p); } catch { return null; }
}

function zugriff(p: string, modus: number): boolean {
  try { fs.accessSync(p, modus); return true; } catch { return false; }
}

function pruefeOrdner(g: NonNullable<Eintrag['grenzen']>, p: string): Ergebnis {
  const st = statOrNull(p);
  if (st) {
    if (!st.isDirectory()) return nein('ungueltig', `${p} exists and is not a folder`);
    if (g.beschreibbar && !zugriff(p, fs.constants.W_OK | fs.constants.X_OK)) return nein('nicht_beschreibbar', `${p} is not writable`);
    return ja(p);
  }
  if (g.muss_existieren) return nein('ordner_fehlt', `${p} does not exist`);
  if (g.beschreibbar) {
    let a = path.dirname(p);
    while (!statOrNull(a) && a !== path.dirname(a)) a = path.dirname(a);
    const sa = statOrNull(a);
    if (!sa?.isDirectory() || !zugriff(a, fs.constants.W_OK | fs.constants.X_OK)) return nein('nicht_beschreibbar', `${p} cannot be created: ${a} is not a writable folder`);
  }
  return ja(p);
}

function programmPfad(s: string): string | null {
  if (s.includes('/')) return s;
  for (const d of (process.env.PATH ?? '').split(':')) {
    if (!d) continue;
    const c = path.join(d, s);
    if (statOrNull(c)?.isFile() && zugriff(c, fs.constants.X_OK)) return c;
  }
  return null;
}

function zahlVon(roh: unknown): number | null {
  if (typeof roh === 'number') return roh;
  if (typeof roh === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(roh)) return Number(roh);
  return null;
}

export function pruefeWert(e: Eintrag, roh: unknown, u: Umwelt): Ergebnis {
  const g = e.grenzen ?? {};
  const geheim = e.typ === 'geheim';
  const zeige = (v: unknown) => (geheim ? '(hidden)' : JSON.stringify(v));
  const text = (): string | Ergebnis => {
    if (typeof roh !== 'string' || roh === '') return nein('ungueltig', 'a non-empty text is required');
    if (/[\n\r\0]/.test(roh)) return nein('ungueltig', 'a value must not contain a line break or NUL');
    return roh;
  };
  switch (e.typ) {
    case 'ordner': case 'datei': case 'programm': {
      const s = text();
      if (typeof s !== 'string') return s;
      if (e.typ === 'programm') {
        const p = programmPfad(s);
        if (p === null) return nein('ungueltig', `${s} was not found on PATH`);
        const a = aufloesen(p, u);
        if (a === null) return nein('ungueltig', `${s} is not an absolute path`);
        const st = statOrNull(a);
        if (!st?.isFile()) return nein('ungueltig', `${a} is not a file`);
        if (!zugriff(a, fs.constants.X_OK)) return nein('ungueltig', `${a} is not executable`);
        return ja(a);
      }
      const a = aufloesen(s, u);
      if (a === null) return nein('ungueltig', `${s} is not an absolute path (use an absolute path, ~ or a placeholder)`);
      if (e.typ === 'ordner') return pruefeOrdner(g, a);
      const st = statOrNull(a);
      if (st && !st.isFile()) return nein('ungueltig', `${a} is not a file`);
      if (!st && g.muss_existieren !== false) return nein('ungueltig', `${a} is not an existing file`);
      return ja(a);
    }
    case 'ganzzahl': case 'zahl': {
      const n = zahlVon(roh);
      if (n === null || !Number.isFinite(n)) return nein('ungueltig', `${zeige(roh)} is not a number`);
      if (e.typ === 'ganzzahl' && !Number.isInteger(n)) return nein('ungueltig', `${zeige(roh)} is not a whole number`);
      if (g.min !== undefined && n < g.min) return nein('ungueltig', `${n} is below the minimum ${g.min}`);
      if (g.max !== undefined && n > g.max) return nein('ungueltig', `${n} is above the maximum ${g.max}`);
      return ja(String(n));
    }
    case 'schalter':
      if (roh === true || roh === 1 || roh === '1' || roh === 'true') return ja('1');
      if (roh === false || roh === 0 || roh === '0' || roh === 'false') return ja('0');
      return nein('ungueltig', `${zeige(roh)} is not on or off`);
    case 'auswahl': {
      const s = typeof roh === 'string' || typeof roh === 'number' ? String(roh) : null;
      const werte = (g.werte ?? []).map(String);
      if (s === null || !werte.includes(s)) return nein('ungueltig', `${zeige(roh)} is not one of ${werte.join(', ')}`);
      return ja(s);
    }
    case 'senke': {
      const s = text();
      if (typeof s !== 'string') return s;
      if (s !== 'cypher_stumm' && !(u.senken ?? []).includes(s)) return nein('ungueltig', `${s} is not a known audio output`);
      return ja(s);
    }
    case 'headphones': {
      const s = text();
      if (typeof s !== 'string') return s;
      if (s !== 'off' && !(u.headphones ?? []).includes(s)) return nein('ungueltig', `${s} is not a known headphone output`);
      return ja(s);
    }
    case 'text': case 'geheim': {
      const s = typeof roh === 'string' ? roh : null;
      if (s === null) return nein('ungueltig', 'a text is required');
      if (/[\n\r\0]/.test(s)) return nein('ungueltig', 'a value must not contain a line break or NUL');
      return ja(s);
    }
  }
}

/** The value as it goes into a TOML file: numbers and switches as their TOML type, everything else as a string. `wert` comes from `pruefeWert`. */
export function tomlWert(e: Eintrag, wert: string): string | number | boolean {
  if (e.typ === 'ganzzahl' || e.typ === 'zahl') return Number(wert);
  if (e.typ === 'schalter') return wert === '1';
  return wert;
}

/** The atomic write of the settings (D9) on the shared writer atomar.ts: temp file next to the real target (a symlink stays a symlink), rename.
 *  An existing file keeps its mode whatever the umask, a new one is 0600 (the umask is closed for the write itself, so the temp file never
 *  exists wider than that). atomar.ts does not fsync: a power cut right after the call can lose the newest write, never leave half a file. */
export async function schreibeAtomar(pfad: string, text: string): Promise<void> {
  let ziel = pfad;
  try { ziel = await fs.promises.realpath(pfad); } catch { /* the file does not exist yet */ }
  let modus = 0o600;
  try { modus = (await fs.promises.stat(ziel)).mode & 0o777; } catch { /* new file */ }
  const maske = process.umask(0o077);
  try { atomar(ziel, text, { schema: 'pid-zufall', endung: 'teil', aufraeumen: true }); } finally { process.umask(maske); }
  await fs.promises.chmod(ziel, modus);
}
