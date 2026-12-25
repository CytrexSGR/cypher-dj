// Machine places (DOM): the four nodes `section.maschplatz[data-maschine=N]`, the stand of GET /maschine/stand, the events of the machines,
// and the MACHINE choice menu of a place head. The faces read cells from the live project; this file reads only the stand.
import { $, $$, el, melde, zustand } from '../page_state.js';
import { live, pruefeLiveSpaeter } from '../live_view.js';
import { zeigePlaetze } from '../slots_view.js';   // the head text follows the stand (import cycle: used at run time only)
import { containerName, pfadVonPlatz } from '../kanaele.js';
import { neueUhr, uhrMelde, beatJetzt } from '../loopdeck/model.js';
import { maschineAnsicht, laufEreignis, werteEreignis, aufnahmeEreignis, einspielEreignis, schrittTastenEreignis, ketteEreignis, TYP_WORT } from './model.js';
import { baueRahmen } from './frame.js';
import { bindeKlangAblage } from './bar_sound.js';
import { meldeNote } from './notes_tasten.js';
import { neuerSchreiber, neuerLiveSender } from './write.js';
import { fokus } from '../controller_fokus.js';
import { pultPlaceNumbers } from '../pult.js';
import { platzWort } from '../slots.js';
import { maschinenFokus, spurDesPlatzes, meldeMaschine, registriereMaschinenQuelle, merkeSpurNr } from './fokus_source.js';

const PLAETZE = pultPlaceNumbers;
const knoten = new Map();   // platz -> {wurzel, rahmen, schreiber, seite}
const stand = {};           // "1".."4" -> machine entry | null
const uhr = neueUhr();
let geladen = false, ladend = false, nochmal = false, veraltet = false;
const zahl = (x) => (x === null || x === undefined || x === '' ? NaN : Number(x));
export const maschinenBeat = (ms = performance.now()) => beatJetzt(uhr, ms);
export const maschinenBpm = () => (uhr.da ? uhr.bpm : null);
export const maschinenStand = () => stand;
let liveHaken = null, liveSender = null;
/** The live knob sender of the compact unit rows, `f(platz, spur, key, wert)`. Default: an own sender (POST /maschine/live); tests replace it. */
export function setzeMaschineLive(f) { liveHaken = typeof f === 'function' ? f : null; }
const sendeLive = (p, spur, key, wert) => {
  if (liveHaken) return liveHaken(p, spur, key, wert);
  liveSender ??= neuerLiveSender({ melde: (t, f) => melde(t, f) });
  return liveSender.sende(p, spur, key, wert);
};

// ---------- reading ----------
export async function ladeMaschinen() {
  if (ladend) { nochmal = true; return; }
  ladend = true;
  try {
    do {
      nochmal = false; veraltet = false;
      try {
        const r = await fetch('/maschine/stand');
        if (r.ok) {
          const j = await r.json();
          // a workbench module answers `modul: true` (S6.5): its machine is the one of the studio view (place 1 there), not a machine of a DJ place
          for (const n of PLAETZE) stand[String(n)] = j?.modul === true ? null : j?.[String(n)] ?? null;
          geladen = true;
        }
      } catch { /* the next event or redraw reads again */ }
      zeichneMaschinen();
      zeigePlaetze();
    } while (nochmal);
  } finally { ladend = false; }
}

// ---------- the pop-up ----------
// The pop-up (gross.js) registers `{ereignis(a, f), zeichne(platz)}`: every event and every redraw of a place is forwarded to it. It shares the page
// state of a place (edit pattern, track) and its write chain with the compact frame.
let grossPlatz = null;
export function setzeMaschineGrossPlatz(g) { grossPlatz = g && typeof g === 'object' ? g : null; }
/** Page state `{gewaehlt, spur}` of a place (not stored). */
export function maschinenSeite(platz) { baueMaschinenPlaetze(); return knoten.get(platz).seite; }
/** The write chain of a place: `(pfad, daten) -> Promise<{ok, j}>`. */
export function maschinenSende(platz) { baueMaschinenPlaetze(); return (pfad, daten) => knoten.get(platz).schreiber.sende(pfad, daten); }
/** A key of a frame changed the page state of a place: redraw the compact frame and the pop-up. */
export function maschinenAenderung(platz) { zeichnePlatz(platz); try { grossPlatz?.zeichne(platz); } catch (e) { console.error('Machine pop-up:', e); } }

// ---------- drawing ----------
const sichtbar = (k) => !k.wurzel.hidden;
// the name of the machine's group beside its type; an automatic one ('MACHINE A', older 'MACHINE 1') only repeats the place and is left out
const gruppenName = (n) => (live.projekt?.gruppen?.find((g) => g.id === stand[String(n)]?.gruppe_id)?.name ?? '').replace(/^(MACHINE|MASCHINE) [1-9A-Z]$/, '');
function zeichnePlatz(n) {
  const k = knoten.get(n);
  if (k) k.rahmen.zeichne(maschineAnsicht(stand[String(n)] ?? null, n), { buchstabe: containerName(pfadVonPlatz(n)) ?? '', gruppe: gruppenName(n) });
}
export function zeichneMaschinen() {
  for (const n of PLAETZE) zeichnePlatz(n);
  try { grossPlatz?.zeichne(null); } catch (e) { console.error('Machine pop-up:', e); }
}

/** What the machine of a place is called in one word or name: its box, else its type; '' while no machine is known. */
export function maschinenName(platz) {
  const a = maschineAnsicht(stand[String(platz)] ?? null, platz);
  return a.da ? gruppenName(platz) || a.wort : '';
}
/** Head text of a machine place: `RB-338 2 · pattern 3 playing`, `· stopped`, `· empty`, with the name of the box when it has one (`Low Room 2 · stopped`);
 *  `MACHINE 2` while no machine is known. */
export function maschinenKopf(platz) {
  const a = maschineAnsicht(stand[String(platz)] ?? null, platz);
  if (!a.da) return `MACHINE ${platzWort(platz)}`;
  const voll = a.muster.some((m) => m.zustand !== 'leer');
  return `${maschinenName(platz)} ${platzWort(platz)} · ${a.spielt ? `pattern ${a.spielt} playing` : voll ? 'stopped' : 'empty'}`;
}

// ---------- building ----------
function baue(n) {
  const wurzel = el('section', 'maschplatz deckflaeche');
  wurzel.dataset.maschine = String(n);
  wurzel.dataset.platzBody = 'maschine';
  wurzel.hidden = true;
  wurzel.setAttribute('aria-label', `Machine ${platzWort(n)}`);
  const schreiber = neuerSchreiber({ melde, nachher: async (ok) => { if (!ok) pruefeLiveSpaeter(0); await ladeMaschinen(); } });
  const seite = { gewaehlt: null, spur: 1 };
  // touching the machine makes the chosen track of the place the controller focus; a unit row of an RB-338 and a row of the sequence window report their
  // own track (frame.js, sequenz_window.js) and make it the chosen one (seite.spur), so the next touch elsewhere stays on it; the capture below leaves them alone
  // (else two focus posts would race)
  const meldeSpur = (einheit = null) => { merkeSpurNr(seite, stand, n, einheit); return meldeMaschine(fokus, n, spurDesPlatzes(stand, n, seite, einheit)); };
  maschinenFokus.anmelden(n, { stand: () => stand[String(n)] ?? null, sichtbar: () => !wurzel.hidden });
  wurzel.addEventListener('pointerdown', (e) => { if (e?.target?.closest?.('.ma-einheit, .sz-zeile')) return; meldeSpur(); }, true);
  const rahmen = baueRahmen(wurzel, n, { sende: (pfad, daten) => schreiber.sende(pfad, daten), seite, beiAenderung: () => maschinenAenderung(n),
    live: sendeLive, stand: () => stand[String(n)] ?? null, melde, fokus: meldeSpur, scopeChannel: pfadVonPlatz(n),
    projekt: () => live.projekt ?? null, beat: () => maschinenBeat() });
  // here the browser, the drum rack and the cuts are beside the machine: a sound dropped on a row of its window loads that track
  bindeKlangAblage(wurzel, { gewaehlt: () => seite.spur, gilt: () => ['takt16', 'frei'].includes(stand[String(n)]?.typ),
    laden: (spur, felder) => schreiber.sende('/maschine/klang', { platz: n, spur, ...felder }) });
  $('#pult').append(wurzel);
  knoten.set(n, { wurzel, rahmen, schreiber, seite });
}
/** Builds the four nodes once; called from app.js next to baueStemsPlaetze(). */
export function baueMaschinenPlaetze() {
  registriereMaschinenQuelle(fokus);   // the window focus sends the machine touched last (once, for the places, the pop-up and the workbench)
  for (const n of PLAETZE) if (!knoten.has(n)) baue(n);
}

/** Called with every redraw of the places: builds missing nodes, reads the stand when a machine shows and the stand is old. */
export function zeigeMaschinen() {
  baueMaschinenPlaetze();
  const zeigt = [...knoten.values()].some(sichtbar);
  if (zeigt && (!geladen || veraltet)) ladeMaschinen(); else zeichneMaschinen();
}

// ---------- events ----------
function zeichneAlles(platz) {
  zeichnePlatz(platz);
  try { grossPlatz?.zeichne(platz); } catch (e) { console.error('Machine pop-up:', e); }
}
export function maschineEreignis(a, f) {
  try { grossPlatz?.ereignis(a, f); } catch (e) { console.error('Machine pop-up:', e); }
  if (a === '/e/note') { meldeNote(f); return; }   // a key on a keyboard: a held step of the step face takes it as a chord
  if (a === '/uhr') { uhrMelde(uhr, zahl(f?.beat), zahl(f?.bpm), performance.now()); return; }
  const zeigt = [...knoten.values()].some(sichtbar);
  if (a === 'maschine') {
    if (f?.meldung) { melde(String(f.meldung), !!f.fehler); return; }   // a learned LIFE key that wrote nothing: {platz, meldung, fehler?}
    if (f?.werte !== undefined) {   // a knob read-back: {platz, spur, werte}
      if (werteEreignis(stand, f)) zeichneAlles(Number(f.platz));
      return;
    }
    if (f?.aufnahme !== undefined) {   // a recording take: {platz, spur, aufnahme}
      if (aufnahmeEreignis(stand, f)) zeichneAlles(Number(f.platz));
      return;
    }
    if (f?.einspiel !== undefined) {   // a play-in setting: {platz, spur, einspiel}
      if (einspielEreignis(stand, f)) zeichneAlles(Number(f.platz));
      return;
    }
    if (f?.schritt_tasten !== undefined) {   // the STEP KEYS switch: {schritt_tasten}
      if (schrittTastenEreignis(stand, f)) for (const n of PLAETZE) zeichneAlles(n);
      return;
    }
    if (f?.kette !== undefined) {   // a chain state: {platz, kette: {maschine, spuren}, fehler?, text?}
      if (ketteEreignis(stand, f)) zeichneAlles(Number(f.platz));
      if (f.fehler && f.text) melde(String(f.text), true);
      return;
    }
    if (f?.lauf !== undefined) {
      if (laufEreignis(stand, f)) { zeichneAlles(Number(f.platz)); zeigePlaetze(); }
      if (f.lauf === null) { if (zeigt) ladeMaschinen(); else veraltet = true; }   // a new core generation: the live values are gone, read the stand
      return;
    }
    if (f?.rev !== undefined) { if (zeigt) ladeMaschinen(); else veraltet = true; }
    return;
  }
  if (a === 'proj' || a === 'stand') { if (zeigt) ladeMaschinen(); else veraltet = true; }
}

// ---------- the MACHINE choice ----------
let offen = null;   // {wurzel, anker, taste, aussen}
export function schliesseWahl() {
  if (!offen) return;
  const o = offen; offen = null;
  o.wurzel.remove();
  document.removeEventListener('keydown', o.taste);
  document.removeEventListener('click', o.aussen);
}
/** Parked machine groups of the live project: groups with `maschine` that no place holds. */
export function geparkteMaschinen() {
  return (live.projekt?.gruppen ?? []).filter((g) => g.maschine && !(zustand.plaetze ?? []).some((p) => p?.gruppe === g.id));
}
async function boxenLaden() {
  try {
    const r = await fetch('/maschine/boxen');
    const j = r.ok ? await r.json() : null;
    return (Array.isArray(j?.boxen) ? j.boxen : []).filter((b) => typeof b?.slug === 'string' && typeof b?.name === 'string');
  } catch { return []; }
}
/** The factory boxes this computer can load, slow to fast: [{id, name, genre, bpm}]. */
export async function ladeWerkboxen(holen = (pfad) => fetch(pfad)) {
  try {
    const r = await holen('/maschine/werkboxen');
    const j = r.ok ? await r.json() : null;
    return [...(j?.boxes ?? [])].sort((a, b) => (a.bpm ?? 0) - (b.bpm ?? 0) || String(a.name).localeCompare(String(b.name)));
  } catch { return []; }
}
/** Opens (or closes, when already open for this key) the menu under `anker` for `platz`. `nachher()` re-reads the places after a successful write.
 *  `freimachen()` (optional) parks what the place holds before a new machine or a box is created there, since both need an EMPTY or TRACK place;
 *  it resolves `{ ok, zurueck, ersetzen? }`: `zurueck()` puts the parked content back when the server refuses the machine, `ersetzen` has the write take over
 *  the machine that sits there (one undo step, nothing is parked). */
export function oeffneWahl(anker, platz, nachher, freimachen) {
  const war = offen?.anker === anker;
  schliesseWahl();
  if (war) return;
  const menue = el('div', 'ma-wahl');
  menue.setAttribute('role', 'menu');
  baueMaschinenPlaetze();
  const sende = (pfad, daten) => knoten.get(platz).schreiber.sende(pfad, daten);
  const eintrag = (text, attr, wert, pfad, daten, frei = false, wohin = menue) => {
    const b = el('button', 'ma-wahl-eintrag', text);
    b.setAttribute('type', 'button'); b.setAttribute('role', 'menuitem'); b.setAttribute(attr, wert);
    b.addEventListener('click', async () => {
      schliesseWahl();
      const f = frei && freimachen ? await freimachen() : { ok: true, zurueck: null };
      if (!f.ok) return;   // the place could not be parked; freimachen said why
      const r = await sende(pfad, f.ersetzen ? { ...daten, ersetzen: true } : daten);   // ersetzen: the server swaps the machine of the place in one undo step
      if (!r.ok && f.zurueck) await f.zurueck();
      const fehlt = r.ok ? r.j?.bericht?.missing_sounds : null;   // a box whose drum sounds are not on this computer
      if (fehlt?.length) melde(`Sound not found for ${fehlt.join(', ')}: the placeholder noise plays there`, true);
      if (r.ok || f.zurueck) await nachher?.();
    });
    wohin.append(b);
    return b;
  };
  for (const typ of ['rb338', 'takt16', 'lowline', 'rawline', 'frei']) eintrag(TYP_WORT[typ], 'data-ma-typ', typ, '/maschine/neu', { platz, typ }, true);
  for (const g of geparkteMaschinen()) {
    eintrag(`${TYP_WORT[g.maschine.typ] ?? g.maschine.typ} (parked: ${g.name ?? g.id})`, 'data-ma-gruppe', g.id, '/plaetze',
      { platz, typ: 'maschine', gruppe_id: g.id });
  }
  // the factory boxes right below the types, slow to fast, read when the key is pressed: the key leaves and its list takes the place
  const werk = el('button', 'ma-wahl-eintrag ma-wahl-werk', 'FACTORY BOXES…'), werkListe = el('div', 'ma-wahl-liste');
  werk.setAttribute('type', 'button'); werk.setAttribute('role', 'menuitem');
  werkListe.setAttribute('role', 'group'); werkListe.setAttribute('aria-label', 'Factory boxes');
  werkListe.append(werk);
  werk.addEventListener('click', async (e) => {
    e.stopPropagation?.();   // the menu stays open
    const boxen = await ladeWerkboxen();
    if (offen?.wurzel !== menue) return;
    werk.remove();
    werkListe.classList.add('offen');
    for (const b of boxen) {
      eintrag('', 'data-ma-werkbox', b.id, '/maschine/modul', { werk: b.id, platz }, true, werkListe)
        .append(el('span', 'ma-wahl-bpm', b.bpm ? String(b.bpm) : ''), el('span', 'ma-wahl-name', b.name), el('span', 'ma-wahl-genre', b.genre ?? ''));
    }
  });
  menue.append(werkListe);
  // the own boxes (saved modules with a machine) below them, the copies of removed machines last under their heading; they arrive after the menu is
  // open, a menu closed by then gets nothing
  boxenLaden().then((boxen) => {
    if (offen?.wurzel !== menue) return;
    let kopien = false;
    for (const b of boxen) {
      if (b.removed && !kopien) { kopien = true; menue.append(el('span', 'ma-wahl-titel', 'copies of removed machines')); }
      eintrag(`${b.name} (box)`, 'data-ma-box', b.slug, '/maschine/modul', { slug: b.slug, platz }, true);
    }
  });
  const taste = (e) => { if (e.key === 'Escape') schliesseWahl(); };
  const aussen = (e) => { if (menue.contains(e.target) || anker.contains(e.target)) return; schliesseWahl(); };
  menue.addEventListener('keydown', taste);
  document.addEventListener('keydown', taste);
  document.addEventListener('click', aussen);
  (anker.parentElement ?? anker).append(menue);
  offen = { wurzel: menue, anker, taste, aussen };
}
