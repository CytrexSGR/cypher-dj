// Page frame: tabs, drawer, view switch, tablet mode, pattern field.
import { ordneMitte } from './mischer_mitte.js';   // mixer middle column, knob look
import { $, $$, zustand } from './page_state.js';
import { ladeLoops, loopListeTaste } from './loop_rec_view.js';
import { inSet, stoebernLaden, stz } from './browse_table.js';
import { ladeBaum, zeigeDetail } from './browse_detail.js';
import { ladeSetListe } from './library_view.js';
import { istGeraeteseite, setzeBereich, setzeGeraeteseite } from './effects_gemeinsam.js';
import { lernen } from './learn_view.js';
import { hoerId, vorhoeren, vorhoerenSpringe, vorhoerenStopp } from './prelisten_view.js';
import { instanzen } from './instanzen.js';
import { zaehlText } from './format_text.js';
import { taktSichtbar } from './sichtbar_bar.js';
import { bindeStromZeilen } from './strudel_module.js';
import { platzFensterAn } from './platz_target.js';
import { loadHistory } from './history_view.js';
// Tablet view (#tablet, task 10): the device page is the whole page and has no way out; bindeTablet() sets it, setzeGeraeteseite keeps the layer open.
export let tabletModus = false;

export function zeigeReiterInfo() {
  if ($('[data-tabelle="history"]')?.hidden === false) { $('#bestand-info').textContent = 'What played: a line after 30 seconds on the master'; return; }
  if (!$('[data-tabelle="sets"]').hidden) { $('#bestand-info').textContent = 'Sets: a free collection, prepared ahead'; return; }
  if (!$('[data-tabelle="library"]').hidden) { $('#bestand-info').textContent = zustand.libraryInfo ?? 'Browse the whole library'; return; }
  const loops = !$('[data-tabelle="loops"]').hidden;
  $('#bestand-info').textContent = loops ? `${zaehlText(zustand.loopliste.length, 'loop')}, stored at 128 BPM, played at master tempo`
    : `${zaehlText(zustand.bestand.length, 'version')}, all rendered at 128 BPM`;
}

export function bindeReiter() {
  for (const b of $$('[data-reiter]')) b.addEventListener('click', () => {
    if (document.body.classList.contains('lib-zu')) schublade(true);   // Reiter bei eingeklappter Schublade: aufklappen statt still nichts zeigen
    for (const x of $$('[data-reiter]')) x.classList.toggle('an', x === b);
    for (const t of $$('[data-tabelle]')) t.hidden = t.dataset.tabelle !== b.dataset.reiter;
    if (b.dataset.reiter === 'loops') ladeLoops(); else if (b.dataset.reiter === 'library') { if (!stz.treffer.length) { stoebernLaden(); ladeBaum(); } zeigeReiterInfo(); $('#lib-suche').focus({ preventScroll: true }); } else if (b.dataset.reiter === 'sets') { ladeSetListe(); zeigeReiterInfo(); } else if (b.dataset.reiter === 'history') { loadHistory(); zeigeReiterInfo(); } else zeigeReiterInfo();
  });
}

// Plan Oberfläche T7: Library klappbar (L, Esc, Knopf), Suche nach Titel und Key; Zustand je Betrachter im localStorage
export function filtere() {
  const s = ($('#suche')?.value ?? '').trim().toLowerCase();
  for (const tr of $$('#liste tr, #loopliste tr')) {        // nur Titel (1. Zelle) und Key (2. Zelle, Tracks), Spec E2
    const text = `${tr.cells[0]?.textContent ?? ''} ${tr.closest('#liste') ? tr.cells[1]?.textContent ?? '' : ''}`.toLowerCase();
    tr.hidden = s !== '' && !text.includes(s);
  }
}
// Großer Modus (Plan 2.4): gilt nur jetzt, kein localStorage
function gross(an) {
  document.body.classList.toggle('lib-gross', an);
  if (an) schublade(true);                                  // groß heißt offen
  $('#gross').setAttribute('aria-pressed', String(an));
}
function schublade(auf, merken = location.hash !== '#controller') {
  if (merken) libStandardZu = false;   // a choice of the viewer replaces the compact default
  if (!auf) { document.body.classList.remove('lib-gross'); $('#gross').setAttribute('aria-pressed', 'false'); }   // zu heißt nicht mehr groß
  document.body.classList.toggle('lib-zu', !auf);
  $('#schublade').textContent = auf ? '▾' : '▸';
  if (merken) try { localStorage.setItem('djk-lib', auf ? 'auf' : 'zu'); } catch { /* ohne Speicher: nur jetzt */ }
}
/** Close the front device window of the live dock, if one is on screen. */
function schliesseGeraetFenster() {
  if (document.body.classList.contains('lib-zu')) return false;   // the drawer clips them away
  const offen = [...document.querySelectorAll('#live-fenster [data-w="fenster"]')].filter((f) => f.getClientRects().length && f.querySelector('[data-w="fenster-zu"]'));
  offen.sort((a, b) => Number(b.style.zIndex) - Number(a.style.zIndex))[0]?.querySelector('[data-w="fenster-zu"]').click();
  return offen.length > 0;
}
export function bindeSchublade() {
  $('#schublade').addEventListener('click', () => schublade(document.body.classList.contains('lib-zu')));
  $('#gross').addEventListener('click', () => gross(!document.body.classList.contains('lib-gross')));
  document.addEventListener('keydown', (e) => {
    if (grossOffen) return;   // the loop deck pop-up owns the keys while it is open (its Esc handler is in loopdeck/gross.js)
    if (e.target.closest('input, textarea, [contenteditable]')) { if (e.key === 'Escape') e.target.blur(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;          // Review: Strg+L u. a. bleiben beim Browser
    if (document.body.classList.contains('graph')) return;   // GRAPH has no library drawer either: L, G, S and Space would act on a hidden library
    if (document.body.classList.contains('tracker')) return;   // TRACKER has no library drawer; its grid owns L, G, S, Space, Escape and the arrows (tracker/grid_view.js)
    if (e.key === 'Escape' && istGeraeteseite()) { if (!lernen.wartet) { e.preventDefault(); setzeGeraeteseite(false); } return; }   // an armed learn: Escape only cancels that (listener in bindeEffekte); the production selection skips an Escape the page used   // the device page first, then the library branches below
    if (document.body.classList.contains('werkbank')) return;   // STUDIO hides the drawer: its note grid keys would load, preview or add in the hidden library
    // LIBRARY > LOOPS: the arrow keys move the row, Enter loads the selected row (the same LOAD as the button)
    if (['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key) && !document.body.classList.contains('lib-zu') && !e.target.closest('select') && loopListeTaste(e)) { e.preventDefault(); return; }
    if (e.key === 'l' || e.key === 'L') schublade(document.body.classList.contains('lib-zu'));
    if (e.key === 'g' || e.key === 'G') gross(!document.body.classList.contains('lib-gross'));
    // Detail-Spalte (S5): ↑/↓ wählen die Zeile, S legt sie ins aktive Set. Nur bei sichtbarer Library (Reiter LIBRARY, oder PRODUCTION: dort zeigt sie
    // production.css, das hidden-Attribut bleibt vom DJ-Reiter bestimmt) und offener Schublade.
    if ((!$('[data-tabelle="library"]').hidden || document.body.classList.contains('produktion')) && !document.body.classList.contains('lib-zu') && $('#listen-menue').hidden && stz.treffer.length && !e.target.closest('select')) {
      if (e.key === 'ArrowDown') { e.preventDefault(); zeigeDetail(Math.min(stz.treffer.length - 1, stz.wahl + 1)); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); zeigeDetail(Math.max(0, stz.wahl - 1)); return; }
      if (e.key === 'Enter' && stz.wahl >= 0 && !e.target.closest('button, a')) { const b = $$('#libliste tr')[stz.wahl]?.querySelector('button.in-box'); if (b) { e.preventDefault(); b.click(); return; } }   // Enter = LOAD of the selected loop row
      if ((e.key === 's' || e.key === 'S') && stz.wahl >= 0) { inSet(stz.treffer[stz.wahl]); return; }
      if (e.key === ' ' && stz.wahl >= 0) { e.preventDefault(); const t = stz.treffer[stz.wahl]; if (t.typ === 'strudel') return; stz.hoert === hoerId(t) ? vorhoerenStopp() : vorhoeren(t); return; }
      if (e.key === 'ArrowRight' && stz.hoert) { e.preventDefault(); vorhoerenSpringe(1); return; }
      if (e.key === 'ArrowLeft' && stz.hoert) { e.preventDefault(); vorhoerenSpringe(-1); return; }
    }
    if (e.key === 'Escape' && schliesseGeraetFenster()) return;   // an open device window first; the drawer with its chips stays
    if (e.key === 'Escape') { if (document.body.classList.contains('lib-gross')) gross(false); else schublade(false); }
  });
  $('#suche').addEventListener('input', filtere);
  // The Controllers window (#controller) shows its register in the drawer: it always starts open and leaves the main window's remembered state alone (found
  // 2026-11-18: a drawer folded in the main window folded the Controllers window to a 40 px strip, both share localStorage).
  if (location.hash === '#controller') { schublade(true, false); return; }
  let gespeichert = null;
  try { gespeichert = localStorage.getItem('djk-lib'); } catch { /* empty: the default below */ }
  const offen = bibliothekStartOffen(window.innerHeight, gespeichert, gemerkteAnsicht());
  libStandardZu = !offen && gespeichert === null;   // closed by the compact-height default, not by a choice: it only holds for the DJ view
  schublade(offen, gespeichert !== null);   // the default is never written down, so a window that grows later opens the dock again
}
/** Whether the library dock starts open. A stored choice always wins; without one the dock starts closed only on a compact height (820 px or less)
 *  and only in the DJ view, so the desk gets the height. PRODUCTION and the other views never take that default. */
export function bibliothekStartOffen(hoch, gespeichert, ansicht) {
  if (gespeichert === 'auf') return true;
  if (gespeichert === 'zu') return false;
  return ansicht !== 'dj' || !(hoch <= 820);
}
let libStandardZu = false;
function gemerkteAnsicht() {
  if ((globalThis.location?.hash ?? '') === '#remix') return 'dj';
  try { const g = localStorage.getItem('djk-ansicht'); return ANSICHTEN.includes(g) ? g : 'dj'; } catch { return 'dj'; }
}
// Studio S1: Ansicht DJ | PRODUCTION | STUDIO | TRACKER; wechselt nur die Sicht, nie den Klang. Gemerkt pro Browser (nur Bequemlichkeit).
// D1 V1: dritter Wert PRODUCTION (Modul production/production.js, gekapselt wie die Spurbänder)
const ANSICHTEN = ['dj', 'produktion', 'werkbank', 'tracker', 'graph'];   // a remembered 'studio' (the removed SESSION view) is not in the list: it reads as DJ
export let produktion = null;
export let graph = null;      // the graph view (graph/graph_view.js), the sixth value: label GRAPH
export let tracker = null;    // the tracker view (tracker/tracker.js), the fifth value: label TRACKER
export let werkbank = null;   // the workbench view (werkbank/werkbank.js), the fourth value: label STUDIO, value werkbank
// The main window tells the page server which view it shows: the APC20 is the project mixer while it is PRODUCTION (areas/controller/pult_production.ts,
// djk/hand_bruecke/apc_production.py). Only the main window (no address); the Remix, Controllers and device windows have one of their own.
const istHauptfenster = () => (globalThis.location?.hash ?? '') === '';
let gemeldeteAnsicht = null, gezeigteAnsicht = null, grossOffen = false, loopFenster = false;
// While the loop deck pop-up is open the main window reports `studio` (the contract value the APC20 session mode follows: the grid launches cells);
// on close it reports the view that shows again. A re-report (focus, 20 s interval) keeps saying `studio` while the pop-up is open.
// A loop player window of its own (platz_window.js) does the same while it lives, only PRODUCTION goes first there.
export const istGrossOffen = () => grossOffen;   // the browser's key B stays quiet while the pop-up is open
export function setzeGrossOffen(offen) { grossOffen = !!offen; meldeAnsicht(); }
export const loopFensterLebt = () => loopFenster;
export function setzeLoopFenster(an) { if (loopFenster !== !!an) { loopFenster = !!an; if (zuletztVorn()) meldeAnsicht(); } }
// Several main windows: only the one that has the focus repeats its view. While a loop player window lives the focus is in that window, which reports
// nothing; then the main window that had it last repeats, and no other (two views repeating made the APC20 flip between DJ and PRODUCTION).
const FENSTER_ID = `${Date.now()}-${Math.random()}`, VORN = 'djk-hauptfenster-vorn';
const zuletztVorn = () => { try { const g = localStorage.getItem(VORN); return g === null || g === FENSTER_ID; } catch { return true; } };
const merkeVorn = () => { if (istHauptfenster()) try { localStorage.setItem(VORN, FENSTER_ID); } catch { /* without storage every window counts */ } };
export function bindeHauptfenster() {
  merkeVorn();
  window.addEventListener('focus', () => { merkeVorn(); meldeAnsicht(undefined, true); });
  window.addEventListener('pagehide', () => { try { if (localStorage.getItem(VORN) === FENSTER_ID) localStorage.removeItem(VORN); } catch { /* nothing stored */ } });
  setInterval(() => { if (document.hasFocus() || (loopFenster && zuletztVorn())) meldeAnsicht(undefined, true); }, 20000);
}
export function meldeAnsicht(a = gezeigteAnsicht, erneut = false) {
  if (a && (grossOffen || (loopFenster && a !== 'produktion'))) a = 'studio';
  if (!a || !istHauptfenster() || (a === gemeldeteAnsicht && !erneut)) return;
  gemeldeteAnsicht = a;
  try { void fetch('/controller/ansicht', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ansicht: a }) }).catch(() => { gemeldeteAnsicht = null; }); } catch { gemeldeteAnsicht = null; }
}
export function setzeAnsicht(a, merken = true) {
  if (platzFensterAn) a = 'dj';   // a window of one place never turns into another view
  setzeGeraeteseite(false);   // the layer sits on the page of one view; another view never keeps it
  for (const k of ['produktion', 'werkbank', 'tracker', 'graph']) document.body.classList.toggle(k, a === k);
  for (const b of $$('[data-ansicht]')) { const an = b.dataset.ansicht === a; b.classList.toggle('an', an); b.setAttribute('aria-pressed', String(an)); }
  if (merken) try { localStorage.setItem('djk-ansicht', a); } catch { /* ohne Speicher: DJ */ }
  gezeigteAnsicht = a;
  if (libStandardZu) document.body.classList.toggle('lib-zu', a === 'dj');   // the compact default closes the dock in the DJ view only
  meldeAnsicht(a);
  if (a === 'produktion') produktion?.zeige(); else produktion?.verberge();
  if (a === 'werkbank') werkbank?.zeige(); else werkbank?.verberge();
  if (a === 'tracker') tracker?.zeige(); else tracker?.verberge();
  if (a === 'graph') graph?.zeige(); else graph?.verberge();
  ordneMitte(a);
}
export function bindeTablet() {
  const pruefe = () => {
    const an = location.hash === '#tablet';
    if (an === tabletModus) return;
    tabletModus = an;
    document.body.classList.toggle('tablet', an);
    if (an) { setzeBereich('instrumente'); setzeGeraeteseite(true); } else setzeGeraeteseite(false);
  };
  window.addEventListener('hashchange', pruefe);
  pruefe();
}
// Studio, Tracker and Production views: the DJ effect strip of the head is folded away; this button (shown only in those views) brings it back. Remembered per browser.
function bindeDjFx() {
  const b = document.createElement('button');
  b.setAttribute('id', 'djfx-auf'); b.setAttribute('type', 'button'); b.setAttribute('data-w', 'djfx-auf'); b.textContent = 'DJ FX';
  b.title = 'Show or hide the DJ effects of the head (ROUTING, FX1, FX2, COLOR, FX3)';
  const setze = (an, merken = true) => {
    document.body.classList.toggle('djfx-auf', an); b.setAttribute('aria-pressed', String(an)); b.classList.toggle('an', an);
    if (merken) try { localStorage.setItem('djk-wb-djfx', an ? '1' : '0'); } catch { /* without storage: only now */ }
  };
  let an = false;
  try { an = localStorage.getItem('djk-wb-djfx') === '1'; } catch { /* default: folded */ }
  b.addEventListener('click', () => setze(!document.body.classList.contains('djfx-auf')));
  $('#kopf')?.append(b);
  setze(an, false);
}
export function bindeAnsicht() {
  bindeDjFx();
  for (const b of $$('[data-ansicht]')) b.addEventListener('click', () => setzeAnsicht(b.dataset.ansicht));
  // The Remix window (#remix) is a page instance of its own that shows only the Remix plate of the DJ page. It shares localStorage with the main
  // window: with STUDIO or PRODUCTION remembered there it showed that whole view instead of the plate (found 2026-11-16). It always takes the DJ view
  // and never writes the remembered one.
  if (location.hash === '#remix' || platzFensterAn) { setzeAnsicht('dj', false); return; }
  let a = 'dj';
  try { const g = localStorage.getItem('djk-ansicht'); a = ANSICHTEN.includes(g) ? g : 'dj'; } catch { /* Vorgabe */ }
  setzeAnsicht(a);
}
export function bindeMusterFeld() {
  bindeStromZeilen();   // the rows of the Strudel module (streams 1..3 as defaults), before the graph list arrives (zeigeGraphWahl fills their pickers)
  const alle = () => { for (const i of instanzen.values()) i.hole(); };
  taktSichtbar(alle, 1000);   // no request while the tab is hidden
  alle();
}
export function setzeProduktion(p) { produktion = p; }
export function setzeWerkbank(w) { werkbank = w; }
export function setzeTracker(t) { tracker = t; }
export function setzeGraph(g) { graph = g; }
