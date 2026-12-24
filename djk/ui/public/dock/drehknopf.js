// The dock cards' knob and LEVEL fader, with the send taper helpers and the fader readout. Both are thin shells around the masters of bedien/ (button.js, and the
// range input with the master fader look): the shell adds the readout, the name, the wheel and the refresh, never a look of its own.
// Shared by the views (STUDIO, PRODUCTION): no view state, nothing from the view folders.
import { posVonDb, dbVonPos, REGLER_MAX, REGLER_SCHRITT, reglerVonDb, tasteMerke, tasteWert } from '../production/fader_curve.js';
import { neuerKnopf, bogenPfad, GEO } from '../bedien/button.js';
import { neueSchleife } from '../mod_display.js';

// A send knob travels 0..1 on the fader taper; the lowest twentieth is off (the page treats -60 dB and below as off everywhere).
export const sendPos = (db) => posVonDb(db);
export const sendDb = (pos) => { const db = dbVonPos(Math.min(1, Math.max(0, pos))); return db <= -60 ? -200 : db; };
export const sendText = (db) => (db <= -60 ? 'off' : `${db > 0 ? '+' : ''}${db.toFixed(1)}`);

export const FADER_MIN = -60;   // the same threshold as the PRODUCTION track head
export const faderText = (db) => (db <= FADER_MIN ? '-inf' : `${db > 0 ? '+' : ''}${db.toFixed(1)} dB`);

// ---- the knob ---------------------------------------------------------------------------------------------------------------------------------
const mk = (tag, klasse, w, text) => {
  const e = document.createElement(tag);
  if (klasse) e.className = klasse;
  if (w) e.setAttribute('data-w', w);
  if (text !== undefined) e.textContent = text;
  return e;
};
export const WHEEL_MS = 300;   // a wheel gesture ends when the wheel has been quiet this long (the same as panel.js RAD_MS)
export const FEIN_PX = 600;   // Shift drag of LEVEL: pixels for the whole travel (the old knob: 1/600 per pixel)
const PFEILE = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];

/** A knob of the dock: the MASTER knob (bedien/button.js: drawing, drag, Shift = fine, arrow keys, double click = the default) plus the readout and the name under it and the wheel.
 *  The element IS the master knob (class `knopf w-dreh`), so the page styles it like every other knob; it carries `frisch()`, which pulls the value again (not while it is
 *  dragged or was just moved). opt: { w, name, titel, farbe, lies() -> 0..1 | null, setze(k), ende?() (end of a gesture: pointer up after a drag, wheel idle, key, double click),
 *  text(k), vorgabe (0..1, double click), mitte? (fraction where the arc starts, 0.5 for a pan), klein? (a small knob with `nummer` inside, no readout), nummer? }. */
export function neuerDrehknopf({ w, name, titel, farbe, lies, setze, ende, text, vorgabe = 0, klein = false, nummer = '', mitte = null }) {
  let k = 0, bewegt = false, zuletzt = 0, radUhr = null;
  const master = neuerKnopf(0, (v) => { if (master.gegriffen()) bewegt = true; stelle(v); },
    { klasse: `knopf w-dreh${klein ? ' klein' : ''}`, label: titel, titel, min: 0, max: 1, neutral: vorgabe, schritt: 0.02, feinSchritt: 0.005, rund: 10000, mitte });
  const e = master.knoten, wert = mk('span', 'w-dreh-wert');
  if (w) e.setAttribute('data-w', w);
  if (farbe) e.style.setProperty('--farbe', farbe);
  if (klein) e.append(mk('span', 'w-dreh-rad', null, String(nummer)));   // the number of the send inside the cap
  else e.append(wert, mk('span', 'w-dreh-name', null, name ?? ''));
  const zeige = () => {
    master.setze(k);
    wert.textContent = text(k); e.setAttribute('aria-valuetext', text(k)); e.classList.toggle('aus', k <= 0);
    if (klein) e.title = `${titel}: ${text(k)}`;
  };
  const fertig = () => { if (radUhr !== null) { clearTimeout(radUhr); radUhr = null; } ende?.(); };
  function stelle(neu) { k = Math.min(1, Math.max(0, neu)); zuletzt = Date.now(); zeige(); setze(k); }
  e.addEventListener('pointerdown', (ev) => { bewegt = false; ev.preventDefault?.(); });
  for (const a of ['pointerup', 'pointercancel']) e.addEventListener(a, () => { const war = bewegt; bewegt = false; if (war) fertig(); });
  e.addEventListener('wheel', (ev) => {
    ev.preventDefault?.(); stelle(k + (ev.deltaY < 0 ? 1 : -1) * (ev.shiftKey ? 0.005 : 0.02));
    if (ende) { if (radUhr !== null) clearTimeout(radUhr); radUhr = setTimeout(() => { radUhr = null; ende(); }, WHEEL_MS); radUhr?.unref?.(); }
  }, { passive: false });
  e.addEventListener('dblclick', fertig);   // the master has set the default; the gesture ends here
  e.addEventListener('keydown', (ev) => { if (PFEILE.includes(ev.key)) { ev.stopPropagation?.(); fertig(); } });   // after the master has moved the value
  e.addEventListener('click', (ev) => ev.stopPropagation?.());
  e.frisch = () => { if (master.gegriffen() || radUhr !== null || Date.now() - zuletzt < 400) return; const v = lies(); if (v === null || v === undefined) return; k = Math.min(1, Math.max(0, v)); zeige(); };
  // The arc from the set value to the modulated one (0..1), outside the value arc; null or undefined: none. The knob keeps showing the set value.
  let ring = null, ringD = '';
  e.modRing = (m) => {
    const d = typeof m === 'number' ? bogenPfad(Math.min(k, m), Math.max(k, m), MOD_GEO) : '';
    if (d === ringD) return;
    ringD = d;
    if (!ring) {
      ring = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      ring.setAttribute('class', 'w-mod');
      e.querySelector('svg').append(ring);
    }
    ring.setAttribute('d', d);
  };
  return e;
}

// ---- the modulation arcs of a dock ------------------------------------------------------------------------------------------------------------
const MOD_GEO = { ...GEO.mischer, rBogen: 28 };
const BILD_MS = 1000 / 30 - 1;   // -1: two frames of a 60 Hz screen are a picture
/** One frame loop for the modulated knobs of a dock. nimm(knob, lies) takes a knob, lies() = the modulated position 0..1, null while the modulator is silent,
 *  undefined when none targets it; an() starts the loop if some knob is targeted (it stops by itself); leere() forgets every knob (the cards are rebuilt).
 *  opt as neueSchleife (mod_display.js). */
export function neueRingSchleife(opt = {}) {
  let knoepfe = [], letzt = -Infinity, offen = false;   // offen: the last pass had a target, so arcs may still stand
  const ziel =() => knoepfe.some((x) => x.lies() !== undefined);
  const schleife = neueSchleife((t) => {
    if (t - letzt < BILD_MS) return true;
    letzt = t;
    let ziele = false;
    for (const { knopf, lies } of knoepfe) {
      const m = lies();
      if (m !== undefined) ziele = true;
      if (knopf.offsetParent === null && m !== undefined) continue;   // not shown: nothing is drawn (clearing always is)
      knopf.modRing(m === null ? null : m);
    }
    offen = ziele;
    return ziele;
  }, opt);
  return {
    nimm: (knopf, lies) => { knoepfe.push({ knopf, lies }); },
    an: () => { if (!schleife.laeuft() && (offen || ziel())) schleife.an(); },
    leere: () => { knoepfe = []; },
  };
}

// ---- the LEVEL fader ---------------------------------------------------------------------------------------------------------------------------
/** The LEVEL of a card: a range input on the fader taper, with the master fader look (bedien.css gives every range input groove, fill and cap) like the volume of the track
 *  heads (werkbank/tracks.js). Drag, arrow keys (tasteMerke/tasteWert) and double click (0 dB) are those of the track head; the wheel is the one of the old knob.
 *  The element carries `frisch()` like a knob. opt: { w, name, titel, farbe, lies() -> dB | null, schreibe(dB) (-200 = off) }. */
export function neuerLevelFader({ w, name, titel, farbe, lies, schreibe }) {
  const e = mk('div', 'w-level', w), r = document.createElement('input'), wert = mk('output', 'w-level-wert');
  e.title = titel;
  r.type = 'range'; r.className = 'w-level-regler';
  r.setAttribute('min', '0'); r.setAttribute('max', String(REGLER_MAX)); r.setAttribute('step', String(REGLER_SCHRITT)); r.setAttribute('aria-label', titel);
  if (farbe) e.style.setProperty('--farbe', farbe);
  e.append(r, wert, mk('span', 'w-level-name', null, name ?? ''));
  let zieht = false, zuletzt = 0;
  const zeige = (db) => { wert.textContent = faderText(db); r.setAttribute('aria-valuetext', wert.textContent); };
  const sende = () => {
    const d = tasteWert(r), db = d <= FADER_MIN ? -200 : d;   // the page treats -60 dB and below as off
    zuletzt = Date.now(); zeige(db); schreibe(db);
  };
  // Shift = fine drag like the old knob: the cap follows the pointer at 1/600 of the travel per pixel (the 56 px wide input alone would give about 18 steps per pixel).
  // The shell takes the drag over (the browser would move the cap by itself, coarsely); without Shift the native drag is untouched.
  let fein = null;
  r.addEventListener('mousedown', (ev) => { if (ev.shiftKey) ev.preventDefault?.(); });
  r.addEventListener('pointerdown', (ev) => {
    zieht = true;
    if (!ev.shiftKey) return;
    ev.preventDefault?.(); r.focus?.(); r.setPointerCapture?.(ev.pointerId);
    fein = { x: ev.clientX ?? 0, pos: Number(r.value) / REGLER_MAX };
  });
  r.addEventListener('pointermove', (ev) => {
    if (!fein) return;
    const pos = Math.min(1, Math.max(0, fein.pos + ((ev.clientX ?? 0) - fein.x) / FEIN_PX));
    r.value = String(Math.round(pos * REGLER_MAX / REGLER_SCHRITT) * REGLER_SCHRITT); sende();
  });
  for (const a of ['pointerup', 'pointercancel', 'change']) r.addEventListener(a, () => { zieht = false; fein = null; });
  r.addEventListener('keydown', (ev) => { tasteMerke(r, ev.key); if (PFEILE.includes(ev.key)) ev.stopPropagation?.(); });
  r.addEventListener('input', sende);
  r.addEventListener('dblclick', () => { r.value = String(reglerVonDb(0)); sende(); });
  e.addEventListener('wheel', (ev) => {
    ev.preventDefault?.();
    const pos = Number(r.value) / REGLER_MAX + (ev.deltaY < 0 ? 1 : -1) * (ev.shiftKey ? 0.005 : 0.02);
    r.value = String(Math.round(Math.min(1, Math.max(0, pos)) * REGLER_MAX / REGLER_SCHRITT) * REGLER_SCHRITT); sende();
  }, { passive: false });
  e.addEventListener('click', (ev) => ev.stopPropagation?.());
  e.frisch = () => { if (zieht || Date.now() - zuletzt < 400) return; const db = lies(); if (db === null || db === undefined) return; r.value = String(reglerVonDb(db)); zeige(db); };
  return e;
}
