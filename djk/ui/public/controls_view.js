// Control handles (neuerRegler), their display from the core state, and the send queue (sende, pumpe).
import { art, GRIFF, vorgabe, griffZuMidi, formatiere, STROM_FADER } from './curves.js';
import { veredleKnopf, zeichneKnopf } from './bedien/button.js';   // master knob
import { zeichneFader } from './bedien/fader.js';   // master fader
import { $, $$, melde, zeigePruefmodus, zustand } from './page_state.js';
import { zeigePlaetzeSpaeter } from './slots_view.js';

// ---------- Senden: nacheinander, damit die Reihenfolge Stellung → Wert am Kern gilt ----------
const schlange = [];
let unterwegs = false;
window.djkGesendet = [];   // jede Antwort des Servers (Prüfung)
function sende(pfad, u, stellung = false) {
  const letzte = schlange.at(-1);
  if (!stellung && letzte && letzte.pfad === pfad && !letzte.stellung) letzte.u = u; // Bewegung zusammenfassen
  else schlange.push({ pfad, u, stellung });
  pumpe();
}
async function pumpe() {
  if (unterwegs) return;
  unterwegs = true;
  while (schlange.length) {
    const g = schlange.shift();
    try {
      // stellung goes along: the server hands it to the core as a position only, so a click never moves a control that somebody else moved last
      const r = await fetch('/griff', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pfad: g.pfad, u: g.u, stellung: g.stellung || undefined }) });
      const j = await r.json();
      window.djkGesendet.push({ ...g, code: r.status, antwort: j });
      if (r.status === 409 && j.fehler === 'pruefmodus_aus') zeigePruefmodus('aus');
      else if (!r.ok) melde(`Rejected: ${g.pfad} (${j.fehler})`, true);
    } catch (e) { melde(`Page server unreachable: ${e.message}`, true); }
  }
  unterwegs = false;
}

// Senders for hosts outside the handles (the dock): x is the handle position 0..1 as in neuerRegler, converted by griffZuMidi like every mixer knob.
// The first move of a gesture (erster) names the current position before it, as a handle does at pointerdown.
export function sendeGriff(pfad, x, erster = false) {
  if (erster) sende(pfad, griffZuMidi(pfad, griffStellung(pfad)), true);
  sende(pfad, griffZuMidi(pfad, x));
}
export function griffStellung(pfad) { return GRIFF[art(pfad)].stellung(zustand.regler[pfad] ?? vorgabe(pfad)); }

// ---------- Regler: Knopf (senkrecht ziehen), Fader (senkrecht), Crossfader (waagrecht) ----------
const BIPOLAR = new Set(['filter', 'pan']);
const regler = new Map(); // pfad → { el, x, gegriffen, zeige() }
window.djkRegler = regler; // für die Prüfung (lesen)

function neuerRegler(el) {
  const pfad = el.dataset.pfad;
  const a = art(pfad);
  const r = { el, pfad, a, x: GRIFF[a].stellung(vorgabe(pfad)), gegriffen: false, mitte: BIPOLAR.has(a) ? GRIFF[a].stellung(0) : null };   // bipolar knobs draw the arc from the centre
  r.zeige = () => zeichne(r);
  regler.set(regler.has(pfad) ? `${pfad}#${regler.size}` : pfad, r);   // a second handle on one path (the glue knob of the MASTER tab): both follow the one state, the first stays under the path
  const weg = () => (el.classList.contains('knopf') ? 220 : el.classList.contains('waagrecht') ? $('.bahn', el).clientWidth : $('.bahn', el).clientHeight);
  let start = null;
  const setze = (x) => {
    r.ueberholt = false;
    r.x = Math.max(0, Math.min(1, x));
    r.zeige();
    sende(pfad, griffZuMidi(pfad, r.x));
  };
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    el.setPointerCapture(e.pointerId);
    r.gegriffen = true;
    el.classList.add('gegriffen');
    start = { x: r.x, px: e.clientX, py: e.clientY };
    sende(pfad, griffZuMidi(pfad, r.x), true); // Stellung zuerst (§7.3 Punkt 2)
    e.preventDefault();
  });
  el.addEventListener('pointermove', (e) => {
    if (!start || !el.hasPointerCapture(e.pointerId)) return;
    const d = el.classList.contains('waagrecht') ? (e.clientX - start.px) : (start.py - e.clientY);
    const fein = e.shiftKey ? 0.2 : 1;
    setze(start.x + (d / weg()) * fein);
  });
  const los = (e) => {
    if (!start) return;
    start = null;
    r.gegriffen = false;
    el.classList.remove('gegriffen');
    if (el.hasPointerCapture?.(e.pointerId)) el.releasePointerCapture(e.pointerId);
    r.x = GRIFF[a].stellung(zustand.regler[pfad] ?? (r.ueberholt ? vorgabe(pfad) : GRIFF[a].wert(r.x))); // Stellung auf den Kern-Wert
    r.ueberholt = false;
    r.zeige();
  };
  el.addEventListener('pointerup', los);
  el.addEventListener('pointercancel', los);
  el.addEventListener('wheel', (e) => {
    e.preventDefault();
    sende(pfad, griffZuMidi(pfad, r.x), true);
    setze(r.x + (e.deltaY < 0 ? 0.02 : -0.02));
  }, { passive: false });
  el.addEventListener('dblclick', () => {               // zurück auf die Vorgabe (Fader und Pegel bleiben: kein Ruck nach oben)
    if (a === 'fader' || a === 'pegel' || STROM_FADER.test(pfad)) return;
    sende(pfad, griffZuMidi(pfad, r.x), true);
    setze(GRIFF[a].stellung(vorgabe(pfad)));
  });
  r.zeige();
}


export function zeichne(r) {
  const { el, x } = r;
  if (el.classList.contains('knopf')) {
    const teile = veredleKnopf(el);
    if (teile) zeichneKnopf(teile, x, r.mitte ?? null);
  } else zeichneFader(el, x);
  el.setAttribute('aria-valuenow', x.toFixed(3));
}

// A core without continuation stands at its defaults: the handles go there with the numbers. A held one stays in the hand.
export function griffeAufVorgabe() {
  for (const r of regler.values()) {
    if (r.gegriffen) { r.ueberholt = true; continue; }   // let go without a move: it goes to the default then
    r.x = GRIFF[r.a].stellung(vorgabe(r.pfad)); r.zeige();
  }
}

// Ohne Meldung vom Kern steht die Vorgabe aus §1.5 grau da (der Kern schickt beim Abonnieren keinen Stand)
export function zeigeWert(pfad) {
  zeigePlaetzeSpaeter();
  const bestaetigt = pfad in zustand.regler;
  const w = bestaetigt ? zustand.regler[pfad] : vorgabe(pfad);
  for (const o of $$(`[data-wert="${CSS.escape(pfad)}"]`)) {
    o.textContent = formatiere(pfad, w);
    o.classList.toggle('vorgabe', !bestaetigt);
    o.title = bestaetigt ? 'value reported by the core' : 'default, not yet reported by the core';
  }
  if (bestaetigt) for (const r of regler.values()) if (r.pfad === pfad && !r.gegriffen) { r.x = GRIFF[r.a].stellung(w); r.zeige(); }
  for (const b of $$(`.xzuweisung[data-pfad="${CSS.escape(pfad)}"] button`)) {
    b.classList.toggle('an', Number(b.dataset.stufe) === Math.round(w));
    b.classList.toggle('vorgabe', !bestaetigt);
  }
  const k = $(`.schalter[data-pfad="${CSS.escape(pfad)}"]`);
  if (k) k.classList.toggle('an', w >= 0.5);
}

// `wurzel`: only the handles below it (a Strudel row built later); a handle that is bound already is skipped, so the call can be repeated
const neu = (e) => { if (e.dataset.gebunden) return false; e.dataset.gebunden = '1'; return true; };
export function bindeKnoepfe(wurzel = document) {
  for (const el of $$('.regler[data-pfad]', wurzel)) if (neu(el)) neuerRegler(el);
  for (const k of $$('.schalter[data-pfad]', wurzel)) {   // Kill und PFL: Umschalter
    if (!neu(k)) continue;
    k.addEventListener('click', () => {
      const pfad = k.dataset.pfad;
      const ist = (zustand.regler[pfad] ?? 0) >= 0.5 ? 1 : 0;
      sende(pfad, ist, true);          // Stellung = jetziger Schalter
      sende(pfad, 1 - ist);
    });
  }
  for (const g of $$('.xzuweisung[data-pfad]', wurzel)) {   // Crossfader-Zuweisung A/THRU/B (2026-09-27): Stellung = jetzige Seite
    if (!neu(g)) continue;
    for (const b of $$('button', g)) b.addEventListener('click', () => {
      const pfad = g.dataset.pfad;
      sende(pfad, GRIFF.xseite.stellung(zustand.regler[pfad] ?? vorgabe(pfad)), true);
      sende(pfad, GRIFF.xseite.stellung(Number(b.dataset.stufe)));
    });
  }
  for (const t of $$('[data-taste]', wurzel)) {
    if (!neu(t)) continue;
    const pfad = t.dataset.pfad;
    t.addEventListener('pointerdown', (e) => { if (e.button !== 0 || t.disabled) return; t.classList.add('gedrueckt'); sende(pfad, 1); });
    const los = () => { if (!t.classList.contains('gedrueckt')) return; t.classList.remove('gedrueckt'); sende(pfad, 0); };
    t.addEventListener('pointerup', los);
    t.addEventListener('pointerleave', los);
  }
}
