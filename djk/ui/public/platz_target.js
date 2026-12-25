// The address of a window of one place (screens wish 2026-12-23): `#platz=E` shows only place E, the letter of the loop player only the loop player.
// Such a window is a full instance of the page that shows one place; it reads the view preferences of the main page but never writes them.
// No DOM. Read once at load: a window does not turn into another mode by itself.
import { pultPlaceIds, pultFixedPlaces } from './pult.js';
import { typVon } from './slots.js';

/** {key: the place letter, platz: its number} for a window address, else null. Pure. */
export function platzAusHash(hash) {
  const m = /^#platz=([A-Z])$/.exec(hash ?? '');
  const platz = m ? pultPlaceIds.indexOf(m[1]) + 1 : 0;
  return platz ? { key: m[1], platz } : null;
}
export const platzFensterZiel = platzAusHash(globalThis.location?.hash);
export const platzFensterAn = platzFensterZiel !== null;

/** The type the window of `ziel` shows for the places of /lage; null while they are not known. A place of a fixed kind is the loop player. */
export function fensterTyp(ziel, plaetze) {
  if (pultFixedPlaces.includes(ziel.platz)) return 'loops';
  return plaetze ? typVon(plaetze, ziel.platz) : null;
}
// The focus sources a window of a place may speak with: what its own view shows. The rest of the page is built but not seen.
export const FOKUS_QUELLEN = Object.freeze(['platz', 'maschine', 'seq', 'strudel', 'session']);

// The keys of the browser storage that are the view of the main page: a window of a place leaves them alone.
export const NICHT_SCHREIBEN = Object.freeze(['djk-place-fields', 'djk-place-bank', 'djk-lib', 'djk-ansicht', 'djk-bereich', 'djk-strudel-gross',
  'djk-seq-gross', 'djk-platz-mini', 'djk-session-tab', 'djk-strudel-tab']);
/** Makes every write of the keys above a no-op, for all writers of the page at once. `proto`: Storage.prototype (tests pass their own). */
export function schuetzeSpeicher(proto = globalThis.Storage?.prototype) {
  if (!proto) return;
  const schreibe = proto.setItem;
  proto.setItem = function setItem(k, v) { if (!NICHT_SCHREIBEN.includes(k)) schreibe.call(this, k, v); };
}
