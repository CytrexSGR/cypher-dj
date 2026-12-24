// The bank of places shown in the fields (plan U2): which group of the table the page shows. A view preference of this browser, not a place layout:
// it is kept in the browser storage, switches without a write to the studio, and defaults to the first bank. page_build.js lays the strips and heads out;
// the page hook (set by slots_view.js) places the bodies afterwards.
import { SEITE, gewaehlteBank } from './page_layout.js';
import { legeAn } from './page_build.js';

const SCHLUESSEL = 'djk-place-bank';
let bank = 0;
let haken = null;
export const aktuelleBank = () => bank;
export function setzeBankHaken(f) { haken = typeof f === 'function' ? f : null; }

export function ladeBank(speicher) {
  let roh = null;
  try { roh = (speicher ?? localStorage).getItem(SCHLUESSEL); } catch { /* no storage: the first bank */ }
  bank = gewaehlteBank(SEITE, roh);
  return bank;
}
function merke(speicher, n) { try { (speicher ?? localStorage).setItem(SCHLUESSEL, String(n)); } catch { /* private window: lives until reload */ } }

// Shows another bank (a key of the bank row or a chip of a place that is not shown).
export function zeigeBank(doc, n, speicher) {
  if (!Number.isInteger(n) || n < 0 || n >= SEITE.banks.length || n === bank) return;
  bank = n;
  merke(speicher, n);
  legeAn(doc, SEITE, bank);
  haken?.();
}

export function bindeBank(doc = document) {
  doc.addEventListener('click', (e) => {
    const t = e.target?.closest?.('[data-bank-taste], [data-bank-chip]');
    if (!t) return;
    zeigeBank(doc, Number(t.dataset.bankTaste ?? t.dataset.bankVon));
  });
}
