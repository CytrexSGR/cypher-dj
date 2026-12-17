// The GRID choice of the machine faces (S-FEIN, plan 2026-12-16 live-einspielen): a select `1/16 | 1/32` that sets the step of ONE cell (`schritt`) with the TIME fixed.
// Pure parts (testable without a DOM) and the select itself. The rules of the conversion live in schritt_grid.js (verfeinere, vergroebere, gridSperre);
// this file only turns them into the options of the select and into the cell a choice writes.
//   gridOptionen(zelle, swing)       [{ wert (beats), text, gesperrt, titel?, fremd? }]: the two choices, a locked one with the reason as title; a cell with
//                                    another step (text, import) shows it as one more locked option (like length_choice.js shows a foreign length)
//   gridWechsel(zelle, sb, swing, vorgabe)  the cell after choosing step `sb`: { zelle } | { grund } | { gleich: true }; a missing cell becomes an empty cell
//                                    of 4 beats at that step (`vorgabe` = { name, farbe })
//   baueGridWahl(klasse, titel), zeigeGrid(select, zelle, swing, aus?), gewaehltesGrid(select)   the select
import { el } from '../page_state.js';
import { GRID_WAHL, SCHRITT_VORGABE, schrittBeats, gridSperre, verfeinere, vergroebere } from './schritt_grid.js';

export const GRID_TITEL = 'Step grid of the pattern, 1/16 or 1/32. The time stays: the steps double or halve (1/32 holds at most 4 beats)';
const gleich = (a, b) => Math.abs(a - b) < 1e-9;
const NAMEN = [[0.5, '1/8'], [1 / 6, '1/16T']];
const stepName = (sb) => GRID_WAHL.find(([, b]) => gleich(b, sb))?.[0] ?? NAMEN.find(([b]) => gleich(b, sb))?.[1] ?? String(Math.round(sb * 1e4) / 1e4);

export function gridOptionen(zelle, swing = 50) {
  const jetzt = schrittBeats(zelle);
  const aus = GRID_WAHL.map(([text, wert]) => {
    const sperre = gleich(wert, jetzt) ? null : gridSperre(zelle, wert, swing);
    return { wert, text, gesperrt: sperre !== null, ...(sperre !== null ? { titel: sperre } : {}) };
  });
  if (!GRID_WAHL.some(([, b]) => gleich(b, jetzt))) {
    aus.push({ wert: jetzt, text: stepName(jetzt), gesperrt: true, fremd: true, titel: 'Not a step to choose: the pattern has it from before' });
    aus.sort((a, b) => b.wert - a.wert);
  }
  return aus;
}

export function gridWechsel(zelle, sb, swing = 50, vorgabe = {}) {
  if (gleich(schrittBeats(zelle), sb)) return { gleich: true };
  if (!zelle) {
    return { zelle: { name: vorgabe.name, farbe: vorgabe.farbe, art: 'midi', laenge_beats: 4, noten: [], ...(gleich(sb, SCHRITT_VORGABE) ? {} : { schritt: sb }) } };
  }
  const r = gleich(sb, SCHRITT_VORGABE) ? vergroebere(zelle, swing) : gleich(sb, 0.125) ? verfeinere(zelle, swing) : { grund: 'schritt' };
  return r.zelle ? { zelle: r.zelle } : { grund: r.grund };
}

const option = (o) => {
  const e = el('option', '', o.text); e.setAttribute('value', String(o.wert));
  if (o.gesperrt) { e.setAttribute('disabled', 'disabled'); e.disabled = true; }
  if (o.titel) e.title = o.titel;
  return e;
};

/** The select of the step grid (the options are set by zeigeGrid). */
export function baueGridWahl(klasse, titel = GRID_TITEL) {
  const s = el('select', klasse); if (titel) s.title = titel;
  s.dataset.zeigt = '';
  return s;
}

/** Shows the grid of `zelle` in the select: the options with their locks, the current one chosen. `aus` disables the whole select (REC). */
export function zeigeGrid(s, zelle, swing = 50, aus = false) {
  const opt = gridOptionen(zelle, swing);
  const schluessel = opt.map((o) => `${o.wert}${o.gesperrt ? 'x' : ''}:${o.titel ?? ''}`).join('|');
  if (s.dataset.zeigt !== schluessel) { s.replaceChildren(...opt.map(option)); s.dataset.zeigt = schluessel; }
  const jetzt = String(schrittBeats(zelle));
  if (s.value !== jetzt) s.value = jetzt;
  s.disabled = aus;
}

/** The step (beats) a change event of the select asks for: 0.25 or 0.125, else null (the caller then redraws and writes nothing). */
export function gewaehltesGrid(s) {
  const n = Number(s.value);
  return s.value !== '' && GRID_WAHL.some(([, b]) => gleich(b, n)) ? n : null;
}
