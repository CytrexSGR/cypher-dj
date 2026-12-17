// Kit target file of a kit stream (plan 2026-12-16 W1-B): `kit_ziel` beside strom1.js names the kit that stream plays, `kit:<a>` or
// `kit:<a>+<b>` (base kit and extra kit, the same spelling as /erz/strom). The page server writes it (atomically); the generator reads it
// like felder.json. Kit names follow the kern rule (net_erz.cpp kit_name_ok): [a-z0-9_-], 1..32 characters. A missing file means "no
// change"; a file that does not parse is an error that keeps the current kit. Pure: no logging, no state.
import fs from 'node:fs';
import path from 'node:path';

export const KIT_ZIEL_DATEI = 'kit_ziel';
const NAME = /^[a-z0-9_-]{1,32}$/;

/** `kit:a` or `kit:a+b` (surrounding whitespace allowed) as {basis, zusatz} ('' without an extra kit), else null. */
export function parseKitZiel(text) {
  if (typeof text !== 'string') return null;
  const m = /^kit:([^+]*)(?:\+([^+]*))?$/.exec(text.trim());
  if (!m) return null;
  const basis = m[1];
  const zusatz = m[2] ?? '';
  if (!NAME.test(basis)) return null;
  if (m[2] !== undefined && !NAME.test(zusatz)) return null;
  if (zusatz === basis) return null;
  return { basis, zusatz };
}

export const kitZielText = ({ basis, zusatz }) => (zusatz ? `kit:${basis}+${zusatz}` : `kit:${basis}`);

/** The target of a stream folder: {ziel, fehler}. No file: {ziel: null, fehler: null}. A file that does not parse: {ziel: null, fehler: <text>}. */
export function leseKitZiel(ordner) {
  let text;
  try {
    text = fs.readFileSync(path.join(ordner, KIT_ZIEL_DATEI), 'utf8');
  } catch (e) {
    return { ziel: null, fehler: e.code === 'ENOENT' ? null : `${KIT_ZIEL_DATEI}: ${e.code ?? e.message}` };
  }
  const ziel = parseKitZiel(text);
  return ziel ? { ziel, fehler: null } : { ziel: null, fehler: `${KIT_ZIEL_DATEI}: not a kit target: ${JSON.stringify(text.trim().slice(0, 80))}` };
}

/** Change marker of the kit.json files a target reads (mtime of the base and of the extra kit; 0 where a file is missing). */
export function kitStand(kitOrdner, { basis, zusatz }) {
  const mt = (n) => { try { return n ? fs.statSync(`${kitOrdner}/${n}/kit.json`).mtimeMs : 0; } catch { return 0; } };
  return `${mt(basis)}/${mt(zusatz)}`;
}
