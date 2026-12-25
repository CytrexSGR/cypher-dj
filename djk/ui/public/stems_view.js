// The generic group view of a `stems` place (container core, lane U, U4): one row per track of the place's group with a fader and a mute, nothing else.
// There is no LOAD here: the tracks come with the group. The four nodes section.stemsplatz[data-stems="N"] are built once; slots_view.js shows the
// node of the place that holds a stems group and hides the others. Writes go through POST /proj/aendern (spur_aendern), the rows follow the live project.
// A place that holds a live module also carries its controls (stems_steuerung.js): KEY, FADE OUT with its bars, SAVE AS MODULE, at an error status SEPARATE AGAIN,
// and a BLEND slider per stem that has a new instrument path.
import { $, $$, el, melde, zustand } from './page_state.js';
import { live, holeJson, pruefeLiveSpaeter, leseModulStand } from './live_view.js';
import { gruppeVon } from './slots.js';
import { pultPlaceNumbers } from './pult.js';
import { SEITE, platzKoerperFarbe } from './page_layout.js';
import { chipGruppe } from './bedien/chip.js';
import { stemsSteuerung, passeTonartAn, blendeAus, sichereModul, trenneNeu, setzeBlend, FADE_TAKTE, FADE_VORGABE, BLEND_TAKTE } from './stems_steuerung.js';
import { inHand } from './slider_hand.js';

const PLAETZE = pultPlaceNumbers;
const FARBE = Object.fromEntries(pultPlaceNumbers.map((n) => [n, platzKoerperFarbe(SEITE, n)]));   // the colour of the body of each place (the pult table)
const FADER_MIN = -60, FADER_MAX = 6;
const knoten = new Map();
const fadeTakte = new Map();   // place -> the bars the FADE OUT chips are on
const blendTakte = new Map();   // place -> the bars the BLEND chips are on (0: at once)
const dbText = (db) => (db <= FADER_MIN ? '−∞' : `${db > 0 ? '+' : ''}${db.toFixed(1)}`.replace('-', '−'));

/** The tracks of the group `id` in track order: the tracks that play into it. */
export const stemsSpuren = (projekt, id) => (id ? (projekt?.spuren ?? []).filter((s) => s?.ausgang?.id === id) : []);

async function schreibe(spur, feld, wert) {
  const p = live.projekt;
  if (!p) return;
  const label = `Stems ${spur.name}: ${feld === 'mute' ? (wert ? 'mute' : 'unmute') : 'volume'}`;
  const r = await holeJson('/proj/aendern', { rev: p.rev ?? live.rev, label, befehle: [{ befehl: 'spur_aendern', spur_id: spur.id, [feld]: wert }] });
  if (r.status !== 200) melde(`${label} refused: ${r.j?.text ?? r.j?.fehler ?? r.status}`, true);
  pruefeLiveSpaeter(0);   // the rows follow the project, not the answer
}

function baueZeile(spur) {
  const z = el('div', 'st-zeile');
  z.dataset.spur = spur.id;
  const name = el('span', 'st-name', spur.name);
  const fader = el('input', 'st-fader');
  fader.type = 'range'; fader.min = String(FADER_MIN); fader.max = String(FADER_MAX); fader.step = '0.5';
  fader.setAttribute('aria-label', `Volume ${spur.name}`);
  const wert = el('output', 'st-wert');
  const mute = el('button', 'st-mute tb tb-mute tb-klein', 'M');
  mute.setAttribute('aria-label', `Mute ${spur.name}`);
  fader.addEventListener('input', () => { wert.textContent = dbText(Number(fader.value)); });
  fader.addEventListener('change', () => schreibe(z._spur, 'fader_db', Number(fader.value)));
  mute.addEventListener('click', () => schreibe(z._spur, 'mute', !z._spur.mute));
  z.append(name, fader, wert, mute);
  return z;
}
function zeigeZeile(z, spur) {
  z._spur = spur;
  $('.st-name', z).textContent = spur.name;
  const fader = $('.st-fader', z);
  if (!inHand(fader)) fader.value = String(Math.max(FADER_MIN, Math.min(FADER_MAX, spur.fader_db ?? 0)));
  $('.st-wert', z).textContent = dbText(spur.fader_db ?? 0);
  const m = $('.st-mute', z);
  m.classList.toggle('an', spur.mute === true);
  m.setAttribute('aria-pressed', String(spur.mute === true));
}

const steuerung = (n) => stemsSteuerung(live.projekt, live.stand, live.stems, n);
// One action of the controls: the key waits while the call runs, the answer is reported, the module stand is read again (the key distance, the fade, the separation).
async function fuehreAus(taste, aufruf) {
  if (taste.disabled) return;
  taste.disabled = true;
  try {
    const r = await aufruf();
    melde(r.text, !r.ok);
  } finally {
    taste.disabled = false;
    await leseModulStand();
    pruefeLiveSpaeter(0);
  }
}
function baueSteuerung(n) {
  const w = el('div', 'st-steuer');
  w.hidden = true;
  const taste = (name, text) => { const b = el('button', 'tb tb-klein', text); b.type = 'button'; b.dataset.st = name; return b; };
  const key = taste('key', 'KEY'), aus = taste('ausblenden', 'FADE OUT'), sichern = taste('speichern', 'SAVE AS MODULE'), neu = taste('neu-trennen', 'SEPARATE AGAIN');
  key.addEventListener('click', () => { const s = steuerung(n); if (s) fuehreAus(key, () => passeTonartAn(holeJson, s.slot)); });
  const takte = chipGruppe(FADE_TAKTE.map((t) => ({ wert: t, text: String(t), titel: t === 0 ? 'Clear the module at once' : `Fade out over ${t} bar${t === 1 ? '' : 's'}` })),
    { wert: FADE_VORGABE, klein: true, datenName: 'stTakte', beschriftung: 'Fade-out length in bars', beiWahl: (t) => fadeTakte.set(n, t) });
  const einheit = el('span', 'st-einheit', 'BARS');
  aus.addEventListener('click', () => { const s = steuerung(n); if (s) fuehreAus(aus, () => blendeAus(holeJson, s.slot, fadeTakte.get(n) ?? FADE_VORGABE)); });
  sichern.title = 'Put this module into the module store';
  sichern.addEventListener('click', () => { const s = steuerung(n); if (s) fuehreAus(sichern, () => sichereModul(holeJson, s.gruppeId)); });
  neu.title = 'Run the stem separation of this module again';
  neu.hidden = true;
  neu.addEventListener('click', () => { const s = steuerung(n); if (s) fuehreAus(neu, () => trenneNeu(holeJson, s.slot)); });
  const fade = el('span', 'st-gruppe');
  fade.append(takte.knoten, einheit, aus);
  w.append(key, fade, sichern, neu);
  return w;
}
// BLEND: the section under the keys, one slider per stem that has a new instrument path (the left end is the original, the right end the new path).
function baueBlend(n) {
  const w = el('div', 'st-blend');
  w.hidden = true;
  const takte = chipGruppe(BLEND_TAKTE.map((t) => ({ wert: t, text: String(t), titel: t === 0 ? 'Blend at once' : `Ramp the blend over ${t} bar${t === 1 ? '' : 's'}` })),
    { wert: 0, klein: true, datenName: 'stBlendTakte', beschriftung: 'Blend ramp length in bars', beiWahl: (t) => blendTakte.set(n, t) });
  const kopf = el('div', 'st-blend-kopf');
  kopf.append(el('span', 'st-einheit', 'BLEND'), takte.knoten, el('span', 'st-einheit', 'BARS'));
  w.append(kopf, el('div', 'st-blend-liste'));
  return w;
}
function baueBlendZeile(n, b) {
  const z = el('div', 'st-blend-zeile');
  z.dataset.stem = b.stem;
  const regler = el('input', 'st-blend-regler');
  regler.type = 'range'; regler.min = '0'; regler.max = '100'; regler.step = '1';
  regler.dataset.st = 'blend'; regler.dataset.stem = b.stem;
  regler.setAttribute('aria-label', `Blend ${b.name}: original to new instrument`);
  regler.title = 'Left: the original stem. Right: the new instrument path';
  const wert = el('output', 'st-blend-wert');
  regler.addEventListener('input', () => { wert.textContent = `${regler.value}%`; });
  regler.addEventListener('change', () => {
    const s = steuerung(n);
    if (s) fuehreAus(regler, () => setzeBlend(holeJson, s.slot, b.stem, Number(regler.value) / 100, blendTakte.get(n) ?? 0));
  });
  z.append(el('span', 'st-name', b.name), el('span', 'st-einheit', 'ORIG'), regler, el('span', 'st-einheit', 'NEW'), wert);
  return z;
}
function zeichneBlend(k, n, s) {
  const w = $('.st-blend', k), liste = $('.st-blend-liste', w), zeilen = s?.blend ?? [];
  w.hidden = zeilen.length === 0;
  const da = $$('.st-blend-zeile', liste);
  if (da.length !== zeilen.length || da.some((z, i) => z.dataset.stem !== zeilen[i].stem)) {
    liste.textContent = '';
    for (const b of zeilen) liste.append(baueBlendZeile(n, b));
  }
  $$('.st-blend-zeile', liste).forEach((z, i) => {
    const b = zeilen[i], regler = $('.st-blend-regler', z);
    if (!inHand(regler)) regler.value = String(Math.round(b.wert * 100));
    $('.st-blend-wert', z).textContent = `${regler.value}%`;
    regler.disabled = b.laeuft;
    regler.title = b.laeuft ? 'A blend ramp is running' : 'Left: the original stem. Right: the new instrument path';
  });
}
function zeichneSteuerung(k, s) {
  const w = $('.st-steuer', k);
  w.hidden = !s;
  $('.st-status', k).hidden = !s;
  if (!s) return;
  const key = $('[data-st="key"]', w), aus = $('[data-st="ausblenden"]', w), neu = $('[data-st="neu-trennen"]', w);
  key.textContent = s.key.text; key.title = s.key.titel; key.disabled = s.key.aus;
  aus.disabled = s.leeren.laeuft;
  aus.title = s.leeren.laeuft ? 'A fade-out is running' : 'Fade the module out over the chosen bars and clear the place (the module is saved first)';
  neu.hidden = !s.neuTrennen.sichtbar;
  const st = $('.st-status', k);
  st.textContent = s.status.text; st.dataset.art = s.status.art;
}

function zeichnePlatz(n) {
  const k = knoten.get(n);
  if (!k) return;
  const liste = $('.st-liste', k), spuren = stemsSpuren(live.projekt, gruppeVon(zustand.plaetze, n));
  const vorhanden = $$('.st-zeile', liste);
  if (vorhanden.length !== spuren.length || vorhanden.some((z, i) => z.dataset.spur !== spuren[i].id)) {   // another set of tracks: rebuild the rows
    liste.textContent = '';
    for (const s of spuren) liste.append(baueZeile(s));
  }
  $$('.st-zeile', liste).forEach((z, i) => zeigeZeile(z, spuren[i]));
  const s = steuerung(n);
  zeichneSteuerung(k, s);
  zeichneBlend(k, n, s);
  $('.st-leer', k).hidden = spuren.length > 0 || !!s;
}

/** Draws the rows of every stems place from the live project. */
export function zeichneStems() { for (const n of PLAETZE) zeichnePlatz(n); }

function bauePlatz(n) {
  const k = el('section', 'stemsplatz deckflaeche');
  k.dataset.stems = String(n);
  k.dataset.platzBody = 'stems';
  k.hidden = true;
  k.style.setProperty('--farbe', FARBE[n]);
  k.setAttribute('aria-label', `Stems ${n}`);
  const kopf = el('div', 'deckkopf');
  kopf.append(el('span', 'decktitel', 'STEMS'));
  const leer = el('div', 'st-leer', 'This group has no tracks');
  leer.hidden = true;
  const status = el('div', 'st-status');
  status.hidden = true;
  k.append(kopf, baueSteuerung(n), status, baueBlend(n), el('div', 'st-liste'), leer);
  $('#pult').append(k);
  knoten.set(n, k);
}

/** Builds the four nodes once; called from app.js before the places are applied. */
export function baueStemsPlaetze() { for (const n of PLAETZE) bauePlatz(n); }
