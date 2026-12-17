// Large views of the machines, pure part (no DOM): which steps are visible, how a window of steps wraps into rows of bars, and the state of one step cell
// the master design (bedien/schritt.css) draws. The DOM side is gross_gitter.js; the range choice itself is area_choice.js.
import { schrittFenster, sichtSchritte } from './area_choice.js';
import { schritteProTakt } from './schritt_grid.js';

// A page of the step keys holds 16 steps whatever the step rate is (SCHRITTE_PRO_SEITE); a bar holds 4 / sb steps (schritteProTakt, 32 at 1/32).
export const SCHRITTE_PRO_SEITE = 16;
export const SCHRITTE_PRO_TAKT = SCHRITTE_PRO_SEITE;   // the old name: a bar of 1/16 steps; new code asks schritteProTakt(sb)
export { schritteProTakt };
const EPS = 1e-6;
const ganz = (x, vorgabe) => (Number.isFinite(Number(x)) ? Math.round(Number(x)) : vorgabe);

/**
 * The window of steps shown: `{ ab, n }`. `fest` (an absolute step, or null) pins the window that holds it (the hand chose a page or edits there);
 * without it the window follows the playhead page by page (area_choice.js). 'all' or a pattern that is not longer than the range shows all of it.
 * `sb` = the step in beats (default 0.25): the bars chips count bars of 4 / sb steps.
 */
export function fensterVon({ bereich, laenge, lauf = null, fest = null, sb = 0.25 }) {
  const L = Math.max(1, ganz(laenge, schritteProTakt(sb)));
  const n = sichtSchritte(bereich, L, sb);
  if (n >= L) return { ab: 0, n: L };
  if (Number.isInteger(fest) && fest >= 0) { const ab = Math.floor(Math.min(fest, L - 1) / n) * n; return { ab, n: Math.min(n, L - ab) }; }
  return schrittFenster(bereich, L, lauf, sb);
}

/** The first step of the window that holds page `seite` (0-based, 16 steps a page): what a page key pins. */
export function seiteZuSchritt(seite) { return Math.max(0, ganz(seite, 0)) * SCHRITTE_PRO_SEITE; }

/** The page key (0-based) that is lit for a window: every 16-step page inside it. */
export function seitenImFenster(fenster) {
  const von = Math.floor(fenster.ab / SCHRITTE_PRO_SEITE), bis = Math.floor((fenster.ab + fenster.n - 1) / SCHRITTE_PRO_SEITE);
  return Array.from({ length: bis - von + 1 }, (_, i) => von + i);
}

/**
 * Wrapping: how many steps a row holds so that no cell gets thinner than `minZelle` px. A window that fits stays one row; otherwise rows of 2 bars,
 * otherwise of 1 bar, otherwise of half a bar (never fewer than 16 cells a row: below that the cells just shrink). A bar is 4 / sb steps (`sb`, default 0.25):
 * 16 at 1/16, so rows of 32 or 16 as ever; 32 at 1/32, so one row of 32 on a wide screen and two rows of 16 (2 beats each) on a phone. `kopf` = width of the row label.
 */
export function spaltenFuer({ n, breite, kopf = 0, minZelle = 14, luecke = 2, sb = 0.25 }) {
  const passt = (c) => kopf + c * minZelle + (c - 1) * luecke <= breite;
  const takt = schritteProTakt(sb);
  if (n <= SCHRITTE_PRO_SEITE || !(breite > 0) || passt(n)) return n;
  if (n > 2 * takt && passt(2 * takt)) return 2 * takt;
  if (takt > SCHRITTE_PRO_SEITE && n > takt && passt(takt)) return takt;
  return Math.max(SCHRITTE_PRO_SEITE, takt > SCHRITTE_PRO_SEITE ? takt / 2 : takt);
}

/** The rows of a window: `[{ ab, n }]`, each at most `spalten` steps. */
export function zeilenVon(fenster, spalten) {
  const c = Math.max(1, ganz(spalten, fenster.n)), aus = [];
  for (let s = 0; s < fenster.n; s += c) aus.push({ ab: fenster.ab + s, n: Math.min(c, fenster.n - s) });
  return aus;
}

/** Cell state of a trig of a TAKT track (`trigsAusZelle`): lit with its velocity; null = no trig. */
export function trigZelle(trig) {
  if (!trig) return { an: false };
  const vel = Number.isFinite(trig.vel) ? Math.min(1, Math.max(0.05, trig.vel / 127)) : 1;
  return { an: true, vel: Math.round(vel * 100) / 100 };
}

/** Cell state of a step of the RB-338 reader (rb_schritte.js): note name, accent, slide, tie. `tonName(midi)` names a pitch. */
export function rbZelle(st, tonName, basis = 36) {
  if (!st) return { an: false };
  if (st.gate === 'halten') return { an: false, halten: true, text: '—' };
  if (st.gate !== 'note') return { an: false, text: '·' };
  return { an: true, akzent: !!st.akzent, slide: !!st.slide, text: tonName(basis + 12 * st.oktave + st.taste), vel: st.akzent ? 1 : 0.75 };
}

/** A stable text of a cell state: the DOM side redraws a cell only when it changed. */
export function zellSchluessel(z) {
  return [z.aus ? 'a' : '', z.an ? 'n' : '', z.halten ? 'h' : '', z.akzent ? 'k' : '', z.slide ? 's' : '', z.gewaehlt ? 'g' : '', z.geist ? 'o' : '', z.vel ?? '', z.text ?? ''].join('|');
}

/** The cell index (0-based, absolute) the playhead is at inside a pattern of `laenge` steps, or null when it is not inside `fenster`. */
export function laufImFenster(schritt, fenster) {
  if (!Number.isInteger(schritt) || schritt < fenster.ab || schritt >= fenster.ab + fenster.n) return null;
  return schritt;
}

/** The longest cell of a set (steps), at least one bar (`sb` = the step, default 1/16: 16 steps): the length a range choice of an overview refers to. */
export function laengeMax(laengen, sb = 0.25) {
  return Math.max(schritteProTakt(sb), ...laengen.filter((l) => Number.isFinite(l)).map((l) => Math.round(l + EPS)));
}
