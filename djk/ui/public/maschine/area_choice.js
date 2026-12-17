// Visible range of a machine sequence: the "bars 1 2 4 all" chips of the SEQ deck head (seq_view.js, SICHT_BREITEN), shared by the DJ place
// (sequence window) and the large view of every machine face. The choice lives in the page state of the place (`seite.bereich`), so the compact
// frame and the large view of one place show the same range. Not stored in the project.
//
// baueBereichWahl(slot, { seite, beiAenderung() }) -> { knoten, zeichne(), schliesse() }
// sichtSchritte(wahl, laengeSchritte, sb?) -> number of steps shown; schrittFenster(wahl, laengeSchritte, laufSchritt, sb?) -> { ab, n } (follows the playhead)
// `sb` = the step in beats (default 1/16 = 0.25): a bar is 4 / sb steps (16 at 1/16, 32 at 1/32), see schritt_grid.js.
import { el } from '../page_state.js';
import { SICHT_BREITEN } from '../seq_field.js';
import { schritteProTakt } from './schritt_grid.js';
import { chipGruppe } from '../bedien/chip.js';

export const BEREICH_VORGABE = 'all';
const gueltig = (w) => SICHT_BREITEN.includes(w);

/** The range choice of a place: 1, 2, 4 (bars) or 'all'; anything else reads as the default. */
export const bereichVon = (seite) => (gueltig(seite?.bereich) ? seite.bereich : BEREICH_VORGABE);

/** Steps shown for a pattern of `laenge` steps: the chosen bars, never more than the pattern, at least one step. */
export function sichtSchritte(wahl, laenge, sb = 0.25) {
  const takt = schritteProTakt(sb);
  const L = Math.max(1, Math.round(Number(laenge) || takt));
  return wahl === 'all' || !gueltig(wahl) ? L : Math.min(L, wahl * takt);
}

/** The window of steps shown: the page of `n` steps that holds the playhead (`lauf` 0-based or null = first page). */
export function schrittFenster(wahl, laenge, lauf, sb = 0.25) {
  const L = Math.max(1, Math.round(Number(laenge) || schritteProTakt(sb)));
  const n = sichtSchritte(wahl, L, sb);
  const ab = Number.isInteger(lauf) && lauf >= 0 ? Math.floor((lauf % L) / n) * n : 0;
  return { ab, n: Math.min(n, L - ab) };
}

export function baueBereichWahl(slot, opt = {}) {
  const seite = opt.seite ?? {};
  const wurzel = el('span', 'ma-bereich');
  wurzel.setAttribute('role', 'group'); wurzel.setAttribute('aria-label', 'Visible width in bars');
  const wort = el('span', 'sq-breite-wort', 'bars');
  wort.title = 'Visible width in bars';
  // the chips are the master chip (bedien/chip.js, chip.css): one active, filled in the colour of the place (--farbe)
  const gruppe = chipGruppe(
    SICHT_BREITEN.map((w) => ({ wert: w, titel: w === 'all' ? 'Show the whole pattern' : `Show ${w} bar${w === 1 ? '' : 's'}` })),
    { wert: bereichVon(seite), datenName: 'maBereich', beiWahl: (w) => { seite.bereich = w; opt.beiAenderung?.(); } });
  wurzel.append(wort, gruppe.knoten);
  slot?.append?.(wurzel);
  function zeichne() { gruppe.setze(bereichVon(seite)); }
  return { knoten: wurzel, zeichne, schliesse() { wurzel.remove(); } };
}
