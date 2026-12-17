// The length choice of the live machines: the pattern length is one of 4, 8, 16 or 32 steps and nothing else (a select, no free typing: an odd
// length breaks the pages, the bar grid and the chain). A pattern that has another length (old data, an import, a write by Cypher) shows it as one more
// option that is disabled: it is displayed, never offered, and the next choice sets one of the four values.
import { el } from '../page_state.js';

export const LAENGEN_WAHL = [4, 8, 16, 32];

const option = (n, gesperrt) => {
  const o = el('option', '', String(n)); o.setAttribute('value', String(n));
  if (gesperrt) { o.setAttribute('disabled', 'disabled'); o.disabled = true; o.title = 'Not a length to choose: the pattern has it from before'; }
  return o;
};

/** The select of the lengths `werte` (default 4, 8, 16, 32). */
export function baueLaengenWahl(klasse, titel, werte = LAENGEN_WAHL) {
  const s = el('select', klasse); if (titel) s.title = titel;
  s.dataset.zeigt = werte.join(',');
  s.append(...werte.map((n) => option(n, false)));
  return s;
}

/** Shows `n` steps in the select: a value outside `werte` becomes a disabled extra option (placed in order); the choices change to `werte` when they differ. */
export function zeigeLaenge(s, n, werte = LAENGEN_WAHL) {
  const fremd = Number.isFinite(n) && !werte.includes(n);
  const schluessel = `${werte.join(',')}${fremd ? `+${n}` : ''}`;
  if (s.dataset.zeigt !== schluessel) {
    const alle = fremd ? [...werte, n].sort((a, b) => a - b) : werte;
    s.replaceChildren(...alle.map((x) => option(x, !werte.includes(x))));
    s.dataset.zeigt = schluessel;
  }
  if (s.value !== String(n)) s.value = String(n);
}

/** The value a change event of the select asks for: one of `werte` as a number, else null (the caller then redraws and writes nothing). */
export function gewaehlteLaenge(s, werte = LAENGEN_WAHL) {
  const n = Number(s.value);
  return s.value !== '' && werte.includes(n) ? n : null;
}
