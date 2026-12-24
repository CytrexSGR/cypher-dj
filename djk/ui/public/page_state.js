// Shared page state and helpers (zustand, deckAnsicht, $, $$, melde, postJson, el, the check-mode banner). One instance for every view module.
import { HAND_PRUEFMODUS_TEXT } from './messages.js';
import { pultPlaceIds, pultPlaceNumbers, pultPlayerNumbers, pultContainerPlayer } from './pult.js';
import { placeNames } from './place_names.js';
import { SEITE, platzFarbe } from './page_layout.js';

export const $ = (s, w = document) => w.querySelector(s);
export const $$ = (s, w = document) => [...w.querySelectorAll(s)];
// The badge of a place: its letter.
export const BUCHSTABE = Object.fromEntries(pultPlaceNumbers.map((n) => [n, pultPlaceIds[n - 1]]));
// The decks the page shows today (places plan, slice 1): the sections and strips of all DECKS exist, decks 3 and 4 stay hidden until slice 4 places them.
// LADE_DECKS get a LOAD button in the library (places plan task 16: the deck 3 bar is gone, every deck is a Track place).
export const LADE_DECKS = [...pultPlayerNumbers];
// the place colour of the LOAD key of deck n: the colour of the place that holds player n in the pult table (set inline as --farbe)
export const klasseLaden = (n) => pultPlaceIds[pultContainerPlayer.indexOf(n)]?.toLowerCase();
export const ladeFarbe = (n) => platzFarbe(SEITE, pultContainerPlayer.indexOf(n) + 1);
/** The letter of the place that holds player n: what a LOAD key names (a pad place is named by its letter too). */
export const ladeWort = (n) => pultPlaceIds[pultContainerPlayer.indexOf(n)] ?? String(n);
// Studio S1: Zustand je Instanz in `instanzen` (unten)
export const jsonPost = (pfad, daten) => fetch(pfad, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(daten) });

export const zustand = {
  regler: {},             // pfad → Wert laut Kern (/e/regler)
  decks: {},              // deck → letzte /zustand/deck
  bestand: [],            // aus /bestand
  geladen: {},            // deck → material_id
  eigeneLaden: new Map(), // id → deck (für /q)
  loopliste: [],          // aus /loops
  plaetze: null,          // the four places of the live project (GET /lage), null without one
  container: null,        // GET /lage container: [{art}] x4 (leer|player|modul|input), null until the first answer
  inputs: [],             // GET /lage inputs: [{platz, device, pair}] of the input places
  einMaske: null,         // /zustand/ein verbunden: which input pairs the core has linked (bit k - 1); null until it said
};
if (typeof window !== 'undefined') window.djk = zustand;      // für die Prüfung (lesen); guarded: pure tests import page modules without a window
export const deckAnsicht = {};    // deck → { lauf, ueber, kopf, id, raster } (Plan Oberfläche T5)
if (typeof window !== 'undefined') window.djkAnsicht = deckAnsicht;  // für die Prüfung (lesen)

let meldungZeit = 0, wegZeit = 0;
export const ALARM_WEG_MS = 10000;   // a standing alarm hides itself this long after its text first showed (the header indicators stay)
export function melde(text, fehler = false, dauerhaft = false) {
  // #meldung is the one message line of the page: a fixed overlay at the bottom of every view (style.css), so a text shows in DJ, STUDIO, PRODUCTION, TRACKER and GRAPH
  // alike and never moves the layout. The class stays 'fehler' or 'ok'; the fade (6 s, like the text's lifetime) is a CSS animation that data-dauer switches off.
  const m = $('#meldung');
  text = placeNames(text ?? '');   // server texts count places; the person reads letters
  // A standing alarm (dauerhaft) would cover the bar at the bottom until the cause is gone, so it hides itself after ALARM_WEG_MS and a click hides it at once; the indicators in the header stay. A new text shows again.
  if (!m.dataset?.klick && m.addEventListener) { if (m.dataset) m.dataset.klick = '1'; m.addEventListener('click', () => m.setAttribute?.('data-weg', '')); }
  const neuerText = m.textContent !== text;
  if (neuerText) m.removeAttribute?.('data-weg');
  // only a NEW standing text starts the countdown: a poll that repeats the same alarm must not postpone it
  // dauerhaft 'stays': the end of a long job (BREED), which nobody may be watching when it comes; it stands until a click or the next message
  if (neuerText || !dauerhaft) { clearTimeout(wegZeit); wegZeit = dauerhaft && dauerhaft !== 'stays' && text ? setTimeout(() => m.setAttribute?.('data-weg', ''), ALARM_WEG_MS) : 0; }
  m.textContent = text;
  m.className = fehler ? 'fehler' : 'ok';
  if (dauerhaft) m.setAttribute?.('data-dauer', ''); else m.removeAttribute?.('data-dauer');
  m.style.animation = 'none'; void m.offsetWidth; m.style.animation = '';   // a new text starts the fade again
  clearTimeout(meldungZeit);
  if (!dauerhaft) meldungZeit = setTimeout(() => { m.textContent = ''; }, 6000);
}

// Kern ohne Prüfmodus: die Hand der Seite (/test/hand) kommt nicht an, bis 35 hand_osc bringt. Sichtbar, nicht still.
export let pruefmodusAus = false;
export function zeigePruefmodus(stand) {
  const aus = stand === 'aus';
  $('#v-kern').classList.toggle('ohne-hand', aus);
  $('#v-kern').title = aus ? `Audio core (via page server): ${HAND_PRUEFMODUS_TEXT}` : 'Audio core (via page server)';
  if (aus) melde(HAND_PRUEFMODUS_TEXT, true, true);
  else if (pruefmodusAus) melde('');
  pruefmodusAus = aus;
}
export const el = (tag, klasse, text) => { const e = document.createElement(tag); if (klasse) e.className = klasse; if (text !== undefined) e.textContent = text; return e; };
export async function postJson(pfad, daten) {
  const r = await fetch(pfad, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(daten ?? {}) });
  return { ok: r.ok, code: r.status, j: await r.json() };
}
