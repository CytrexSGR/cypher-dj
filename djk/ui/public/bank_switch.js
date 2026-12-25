// Which place each field of the DJ view shows (plan U2, free fields: screens wish 2026-12-23): one place per field, so the left and the right hand can sit
// in different banks. The bank keys set all four, the swap key of a head takes the partner, a chip brings its place, and it can be dragged onto any field.
// A view preference of this browser, not a place layout: kept in the browser storage, switches without a write to the studio, starts as the first bank.
// page_build.js lays the strips and heads out; the page hook (set by slots_view.js) places the bodies afterwards.
import { SEITE, gewaehlteFelder, zielFeld, belege, partnerVon, bankVon } from './page_layout.js';
import { legeAn } from './page_build.js';
import { pultContainerPfad } from './pult.js';
import { platzFensterZiel } from './platz_target.js';

const SCHLUESSEL = 'djk-place-fields';
const ALTE_BANK = 'djk-place-bank';   // what this browser stored before the fields were free
const ZIEHEN = 'application/x-djk-place';
let gezeigt = [...SEITE.banks[0]];
let fest = false;
let haken = null;
export const gezeigteFelder = () => gezeigt;
export function setzeBankHaken(f) { haken = typeof f === 'function' ? f : null; }

export function ladeFelder(speicher, fenster = platzFensterZiel) {
  if (fenster) {   // a window of one place: its place in its own field, the other fields empty; nothing moves them
    const feld = SEITE.banks[bankVon(SEITE, fenster.platz)]?.indexOf(fenster.platz) ?? -1;
    gezeigt = SEITE.fields.map((_f, i) => (i === feld ? fenster.platz : null));
    fest = true;
    return gezeigt;
  }
  let neu = null, alt = null;
  try { const s = speicher ?? localStorage; neu = s.getItem(SCHLUESSEL); alt = s.getItem(ALTE_BANK); } catch { /* no storage: the first bank */ }
  gezeigt = gewaehlteFelder(SEITE, neu, alt);
  return gezeigt;
}
function merke(speicher) { try { (speicher ?? localStorage).setItem(SCHLUESSEL, JSON.stringify(gezeigt)); } catch { /* private window: lives until reload */ } }

export function zeigeFelder(doc, neu, speicher) {
  if (fest || (neu.length === gezeigt.length && neu.every((p, i) => p === gezeigt[i]))) return;
  gezeigt = [...neu];
  merke(speicher);
  legeAn(doc, SEITE, gezeigt);
  haken?.();
}
// Shows a whole bank (a key of the bank row).
export function zeigeBank(doc, n, speicher) {
  if (Number.isInteger(n) && n >= 0 && n < SEITE.banks.length) zeigeFelder(doc, SEITE.banks[n], speicher);
}
// Brings `platz` into the field `feld`, without one into the field it belongs to (page_layout.js zielFeld).
export function holePlatz(doc, platz, feld = undefined, speicher = undefined) {
  const i = feld ?? zielFeld(SEITE, gezeigt, platz);
  if (i >= 0 && i < SEITE.fields.length) zeigeFelder(doc, belege(gezeigt, i, platz), speicher);
}
// The swap key of a head: the partner of `platz` takes its field.
export function tausche(doc, platz, speicher) {
  const feld = gezeigt.indexOf(platz), partner = partnerVon(SEITE, platz);
  if (feld >= 0 && partner !== null) holePlatz(doc, partner, feld, speicher);
}

// The place a dragged chip is held over: the head, the body or the strip of a shown place.
function zielUnter(e) {
  const k = e.target?.closest?.('.platzkopf[data-platz-kopf], .seitenspalte > [data-platz], .zug[data-kanalzug]');
  if (!k) return null;
  const platz = Number(k.dataset.platzKopf ?? k.dataset.platz) || pultContainerPfad.indexOf(k.dataset.kanalzug) + 1;
  const feld = gezeigt.indexOf(platz);
  return feld < 0 ? null : { knoten: k, feld };
}
const gezogen = (e) => [...(e.dataTransfer?.types ?? [])].includes(ZIEHEN);

export function bindeBank(doc = document) {
  doc.addEventListener('click', (e) => {
    const t = e.target?.closest?.('[data-bank-taste], [data-bank-chip], [data-platz-tausch]');
    if (!t) return;
    if (t.dataset.bankTaste !== undefined) zeigeBank(doc, Number(t.dataset.bankTaste));
    else if (t.dataset.platzTausch !== undefined) tausche(doc, Number(t.dataset.platzTausch));
    else holePlatz(doc, Number(t.dataset.bankChip));
  });
  let markiert = null;
  const markiere = (k) => { if (markiert === k) return; markiert?.classList.remove('feld-ziel'); k?.classList.add('feld-ziel'); markiert = k; };
  doc.addEventListener('dragstart', (e) => {
    const chip = e.target?.closest?.('[data-bank-chip]');
    if (!chip || !e.dataTransfer) return;
    e.dataTransfer.setData(ZIEHEN, chip.dataset.bankChip);
    e.dataTransfer.effectAllowed = 'move';
  });
  doc.addEventListener('dragover', (e) => {
    if (!gezogen(e)) return;
    const z = zielUnter(e);
    markiere(z?.knoten ?? null);
    if (z) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; }
  });
  doc.addEventListener('drop', (e) => {
    if (!gezogen(e)) return;
    const z = zielUnter(e), platz = Number(e.dataTransfer.getData(ZIEHEN));
    markiere(null);
    if (!z || !platz) return;
    e.preventDefault();
    holePlatz(doc, platz, z.feld);
  });
  doc.addEventListener('dragend', () => markiere(null));
}
