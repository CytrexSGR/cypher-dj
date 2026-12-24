// An audio input on a place (spec 2026-12-23): the body of the place (device name, "not connected", the level in front of the strip) and the choice the
// INPUT key of a place head opens: the devices that are set up, by name. The strip of the place is the normal strip; nothing here touches it.
// The level is the /pegel report of the input pair (ein/<k>), drawn by the page's own meter loop; which pair a place has comes from GET /lage (`inputs`),
// whether the core has it linked from /zustand/ein (bit k - 1 of `verbunden`).
import { $, $$, el, melde, zustand } from './page_state.js';
import { pultPlaceIds, pultPlaceNumbers } from './pult.js';
import { SEITE, platzKoerperFarbe } from './page_layout.js';
import { openInputSetup } from './input_setup.js';
import { zeichneInstrument } from './instrument_view.js';

const PLAETZE = pultPlaceNumbers;
export const NOT_CONNECTED = 'not connected';
export const NO_DEVICE_TEXT = 'No device is set up yet.';
export const UNALIGNED_TEXT = 'Recorded loops of this input may sit a few milliseconds late.';

/** What the place `platz` shows: the device, its pair (null: no such device set up) and whether the core has it linked (null: not known yet). */
export function inputStand(plaetze, inputs, maske, platz) {
  const e = plaetze?.[platz - 1];
  if (e?.typ !== 'input') return null;
  const pair = (inputs ?? []).find((x) => x.platz === platz)?.pair ?? null;
  const linked = pair === null ? false : typeof maske === 'number' ? (maske & (1 << (pair - 1))) !== 0 : null;
  return { device: e.device, pair, linked };
}

/** The devices of GET /geraete a person can choose: those assigned to a capture pair, each with whether it is there now. */
export function inputChoices(geraete) {
  return (geraete?.eingaenge ?? []).filter((e) => e.audio).map((e) => ({ device: e.name, pair: e.k, linked: e.verbunden ?? e.da }));
}

const knoten = new Map();
function bauePlatz(n) {
  const k = el('section', 'inputplatz deckflaeche');
  k.dataset.input = String(n);
  k.dataset.platzBody = 'input';
  k.hidden = true;
  k.style.setProperty('--farbe', platzKoerperFarbe(SEITE, n));
  k.setAttribute('aria-label', `Input on place ${pultPlaceIds[n - 1]}`);
  const kopf = el('div', 'deckkopf');
  kopf.append(el('span', 'decktitel', 'INPUT'));
  const status = el('div', 'in-status');
  status.setAttribute('role', 'status');
  const meter = el('div', 'meter waagrecht einfarbig in-meter');
  meter.setAttribute('aria-label', `Level of the input on place ${pultPlaceIds[n - 1]}`);
  meter.append(el('i'));
  const note = el('p', 'in-note', UNALIGNED_TEXT);
  note.hidden = true;
  k.append(kopf, el('div', 'in-name'), status, meter, note);
  $('#pult').append(k);
  knoten.set(n, k);
}

/** Builds the nodes once; called from app.js before the places are applied. */
export function baueInputPlaetze() { for (const n of PLAETZE) bauePlatz(n); }

function zeichnePlatz(n) {
  const k = knoten.get(n);
  if (!k) return;
  const s = inputStand(zustand.plaetze, zustand.inputs, zustand.einMaske, n);
  if (!s) return;
  $('.in-name', k).textContent = s.device;
  $('.in-name', k).title = s.device;
  const status = $('.in-status', k);
  status.textContent = s.linked === false ? NOT_CONNECTED : '';
  status.hidden = s.linked !== false;
  $('.in-note', k).hidden = (zustand.inputs ?? []).find((x) => x.platz === n)?.unaligned !== true;
  const meter = $('.in-meter', k), kanal = s.pair === null ? '' : `ein/${s.pair}`;
  if ((meter.dataset.kanal ?? '') !== kanal) {   // another pair: no level of the old one stays on the bar
    if (kanal) meter.dataset.kanal = kanal; else delete meter.dataset.kanal;
    $('i', meter).style.width = '0%';
  }
  zeichneInstrument(k, n);   // RUN, the lead, ALIGN or the missing MIDI cable
}

/** Draws every input place from /lage and the last connection mask. */
export function zeichneInputs() { for (const n of PLAETZE) zeichnePlatz(n); }

// ---------- the choice under the INPUT key ----------
let offen = null;
export function schliesseEingangsWahl() {
  if (!offen) return;
  document.removeEventListener('keydown', offen.taste);
  document.removeEventListener('click', offen.aussen);
  offen.wurzel.remove();
  offen = null;
}

async function holeGeraete() {
  const r = await fetch('/geraete');
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

/** Opens the devices under `anker` (the INPUT key of place `platz`); a pick calls `waehle({device, pair})`. A second press closes it. */
export async function oeffneEingangsWahl(anker, platz, waehle) {
  const war = offen?.anker === anker;
  schliesseEingangsWahl();
  if (war) return;
  const menue = el('div', 'in-wahl');
  menue.setAttribute('role', 'menu');
  menue.setAttribute('aria-label', `Device for place ${pultPlaceIds[platz - 1]}`);
  const taste = (e) => { if (e.key === 'Escape') schliesseEingangsWahl(); };
  const aussen = (e) => { if (menue.contains(e.target) || anker.contains(e.target)) return; schliesseEingangsWahl(); };
  document.addEventListener('keydown', taste);
  document.addEventListener('click', aussen);
  offen = { wurzel: menue, anker, taste, aussen };
  (anker.parentElement ?? anker).append(menue);
  let liste;
  try { liste = inputChoices(await holeGeraete()); }
  catch (e) { schliesseEingangsWahl(); melde(`The devices could not be read: ${e.message}`, true); return; }
  if (offen?.wurzel !== menue) return;   // closed while it was read
  const aktuell = zustand.plaetze?.[platz - 1];
  for (const g of liste) {
    const b = el('button', 'in-wahl-eintrag', g.linked === false ? `${g.device} (${NOT_CONNECTED})` : g.device);
    b.setAttribute('type', 'button');
    b.setAttribute('role', 'menuitem');
    b.dataset.inputDevice = g.device;
    if (aktuell?.typ === 'input' && aktuell.device === g.device) b.setAttribute('aria-current', 'true');
    b.addEventListener('click', () => { schliesseEingangsWahl(); waehle({ device: g.device, pair: g.pair }); });
    menue.append(b);
  }
  if (liste.length === 0) menue.append(el('p', 'in-wahl-leer', NO_DEVICE_TEXT));
  const neu = el('button', 'in-wahl-neu', 'New device …');
  neu.setAttribute('type', 'button');
  neu.setAttribute('role', 'menuitem');
  neu.addEventListener('click', () => { schliesseEingangsWahl(); openInputSetup({ place: pultPlaceIds[platz - 1], onDone: waehle }); });
  menue.append(neu);
  menue.querySelector('button')?.focus();
}

/** /zustand/ein: the connection mask of the core; redraws only when it changed. */
export function nimmEinMaske(maske) {
  if (typeof maske !== 'number' || maske === zustand.einMaske) return;
  zustand.einMaske = maske;
  if ($$('.inputplatz:not([hidden])').length) zeichneInputs();
}
