// The knob grid of the plain knob field (INSTRUMENTS without a plate, "Knobs" view, send returns, the host's INSTRUMENT KNOBS): one master knob (bedien/button.js)
// per knob, its real name above, its value below, and where the page learns MIDI the learn controls under it. All knobs of a sound are visible at once (rule 4 of
// bedien/README.md), side by side, wrapping to the room. No look of its own: the knob is the master, the keys are `.tb`, the badge is a `.chip-fest` (button_list.css only sets the cell).
import { neuerKnopf } from './bedien/button.js';
import { skaliere, formatiereWert, klemme01 } from './panel_skala.js';

/** Where the arc of a knob starts: from the middle for a range across zero (pan, tune), else from the minimum (null). `bereich` = {min, max, mitte?} of the graph's regler node. */
export function bogenMitte(bereich) {
  if (!bereich || !(bereich.min < 0 && bereich.max > 0)) return null;
  if (bereich.mitte === 0) return 0.5;
  return bereich.mitte === undefined ? -bereich.min / (bereich.max - bereich.min) : null;
}
/** Readout of knob position k (0..1): the real value when the graph's range is known, else the percent of travel. */
export function knopfWertText(k, bereich) {
  if (bereich && Number.isFinite(bereich.min) && Number.isFinite(bereich.max)) return formatiereWert(skaliere(k, bereich), 'raw');
  return formatiereWert(klemme01(k), 'percent');
}

/** The sender of a knob grid: at most one send per knob and `ms`, the last value wins (a drag makes many changes, the page server hears few). `senden(knob, wert)` does the POST (a promise or not);
 *  the knob object carries the pending value and the timer. Returns `beiWert(knob, k)` for baueKnopfGitter. `timer` is setTimeout (a test passes its own). */
export function drosselProKnopf(senden, ms = 40, timer = globalThis.setTimeout) {
  return (x, v) => {
    x.neu = v;
    if (x.warte) return;
    x.warte = timer(() => { x.warte = null; senden(x, x.neu); }, ms);
  };
}
/** How long after the last change of a cell the page keeps its own value against the control state (40 ms throttle + the answer of the page server + the poll). */
export const BELEGT_MS = 1200;
/** One cell: { zelle, setze(k), gegriffen(), belegt() }. belegt() = in the hand or changed within BELEGT_MS (by mouse, keys or double click). o: { name, wert (0..1), bereich?, vorgabe? (double click), beiWert(k), titel?, pfad? (data-pfad), lernPlatz? (the learn controls go here) }.
 *  The cell is a div.kl with span.kl-name, the master knob (div.knopf.kl-knopf), output.kl-wert and, with `lernPlatz`, span.kl-lern[data-lern-platz]. */
export function neueKnopfZelle(o) {
  const dok = globalThis.document;
  const zelle = dok.createElement('div');
  zelle.className = 'kl';
  if (o.pfad) zelle.setAttribute('data-pfad', o.pfad);
  const name = dok.createElement('span');
  name.className = 'kl-name'; name.textContent = o.name; name.setAttribute('title', o.titel ?? o.name);
  const anzeige = dok.createElement('output');
  anzeige.className = 'kl-wert';
  const vorgabe = typeof o.vorgabe === 'number' ? klemme01(o.vorgabe) : 0.5;
  let zuletzt = -Infinity;
  const knopf = neuerKnopf(klemme01(o.wert), (v) => { zuletzt = Date.now(); anzeige.textContent = knopfWertText(v, o.bereich); o.beiWert(v); },
    { klasse: 'knopf kl-knopf', gesperrt: o.gesperrt, label: o.name, titel: `${o.titel ?? o.name}: drag up or down, arrow keys, double click resets`, min: 0, max: 1, neutral: vorgabe, schritt: 0.01, rund: 1000, mitte: bogenMitte(o.bereich), tastenVoll: true });
  anzeige.textContent = knopfWertText(klemme01(o.wert), o.bereich);
  zelle.append(name, knopf.knoten, anzeige);
  if (o.lernPlatz) {
    const platz = dok.createElement('span');
    platz.className = 'kl-lern'; platz.setAttribute('data-lern-platz', o.lernPlatz);
    zelle.append(platz);
  }
  return {
    zelle, gegriffen: knopf.gegriffen, belegt: () => knopf.gegriffen() || Date.now() - zuletzt < BELEGT_MS,
    setze: (v) => { knopf.setze(klemme01(v)); anzeige.textContent = knopfWertText(klemme01(v), o.bereich); },
  };
}

/** Builds the grid of `knobs` ([{nr, pfad, name, wert, bereich?}]) into `liste` and returns the cells by path. `beiWert(knob, k)` hears every change. `lern`: true gives each cell its learn place. */
export function baueKnopfGitter(liste, knobs, { beiWert, lern = false } = {}) {
  const gitter = globalThis.document.createElement('div');
  gitter.className = 'kl-gitter';
  const zellen = new Map();
  for (const x of knobs) {
    const z = neueKnopfZelle({ name: x.name, wert: x.wert, bereich: x.bereich, vorgabe: x.bereich?.vorgabe, gesperrt: x.gesperrt, pfad: x.pfad, lernPlatz: lern ? x.pfad : null, beiWert: (v) => beiWert?.(x, v) });
    zellen.set(x.pfad, z);
    gitter.append(z.zelle);
  }
  liste.append(gitter);
  liste._knopfZellen = zellen;
  return zellen;
}
