// Group fields of a stream folder (plan 2026-12-04-strudel-common-bar, task 1). Strudel-free: the page server and the stream
// processes share this format. strom1.von.json gains `ziel_beat` + `gruppe` (start exactly at this beat; they come together)
// and `bleibt_nr` (restore after a miss; never together with the pair). The optional `schreiber` ("verhalten") marks a write by the behaviour layer. A file without them reads as null: today's path.
import fs from 'node:fs';
import path from 'node:path';
import { atomar } from './pattern_state.mjs';

export const GRUPPE_MUSTER = /^[a-z0-9-]{1,40}$/;

const gueltigerZiel = (z) => typeof z === 'number' && Number.isFinite(z) && z >= 0;
const gueltigeGruppe = (g) => typeof g === 'string' && GRUPPE_MUSTER.test(g);

/** The fade start a shifted rewrite carried over (`anker`, a beat), or null. */
export function leseAnker(ordner) {
  try {
    const a = JSON.parse(fs.readFileSync(path.join(ordner, 'strom1.von.json'), 'utf8'))?.anker;
    return gueltigerZiel(a) ? a : null;
  } catch { return null; }
}

/** The beat .rein(n)/.raus(n)/ANKER count from: the carried fade start, else the switch bar. Not on the first read after a start, and never a
 * start later than the switch bar (the core may count from zero again): both mean the stored beat is stale. */
export function blendBeginn(ordner, wechsel, erstes) {
  const a = erstes ? null : leseAnker(ordner);
  return a !== null && a < wechsel ? a : wechsel;
}

/** Writes strom1.von.json (with the landing beat), then strom1.js: the same two writes and order as schreibeMuster. */
export function legeGruppeAb(ordner, { text, von, zeit, bezeichnung = null, versatz = 0, ziel_beat, gruppe, schreiber = null, anker = null }) {
  if (!gueltigerZiel(ziel_beat)) throw new Error(`ziel_beat must be a finite number >= 0, got ${ziel_beat}`);
  if (!gueltigeGruppe(gruppe)) throw new Error(`gruppe must match ${GRUPPE_MUSTER}, got ${gruppe}`);
  const von_json = { von, zeit, ...(versatz ? { versatz } : {}), ...(bezeichnung !== null && bezeichnung !== undefined ? { bezeichnung } : {}),
    ziel_beat, gruppe, ...(typeof schreiber === 'string' && schreiber !== '' ? { schreiber } : {}), ...(gueltigerZiel(anker) ? { anker } : {}) };
  atomar(path.join(ordner, 'strom1.von.json'), JSON.stringify(von_json));
  atomar(path.join(ordner, 'strom1.js'), `${text.trim()}\n`);
}

/** `{ziel_beat, gruppe}` | `{bleibt_nr}` | null (no group fields, partial, mistyped or unreadable: today's path). */
export function leseLandung(ordner) {
  let j;
  try { j = JSON.parse(fs.readFileSync(path.join(ordner, 'strom1.von.json'), 'utf8')); } catch { return null; }
  if (!j || typeof j !== 'object') return null;
  const hatZiel = 'ziel_beat' in j, hatGruppe = 'gruppe' in j, hatBleibt = 'bleibt_nr' in j;
  if (hatBleibt) {
    return !hatZiel && !hatGruppe && Number.isInteger(j.bleibt_nr) && j.bleibt_nr >= 0 ? { bleibt_nr: j.bleibt_nr } : null;
  }
  return gueltigerZiel(j.ziel_beat) && gueltigeGruppe(j.gruppe) ? { ziel_beat: j.ziel_beat, gruppe: j.gruppe } : null;
}

/** Writes the previous pattern back, marked `bleibt_nr`. `text === null`: removes both files (von.json first, the text last). */
export function stellWiederHer(ordner, { text, von, zeit, bezeichnung = null, versatz = 0, bleibt_nr, schreiber = null, anker = null }) {
  const von_datei = path.join(ordner, 'strom1.von.json'), text_datei = path.join(ordner, 'strom1.js');
  if (text === null) {
    fs.rmSync(von_datei, { force: true });
    fs.rmSync(text_datei, { force: true });
    return;
  }
  atomar(von_datei, JSON.stringify({ von, zeit, ...(versatz ? { versatz } : {}), ...(bezeichnung !== null && bezeichnung !== undefined ? { bezeichnung } : {}), bleibt_nr,
    ...(typeof schreiber === 'string' && schreiber !== '' ? { schreiber } : {}), ...(gueltigerZiel(anker) ? { anker } : {}) }));
  atomar(text_datei, text);
}
