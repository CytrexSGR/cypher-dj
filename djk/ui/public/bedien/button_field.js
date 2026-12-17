// MASTER KNOB OVER A RANGE INPUT: a parameter that the page reads and sends through an <input type="range"> gets the master knob (button.js) instead of a slider.
// The range input stays the value carrier (hidden, class .knopf-traeger): every caller that listens to its `input` / `change` / `pointerdown` / `pointerup` /
// `dblclick`, reads `.value`, sets `.value` or `.disabled` keeps working unchanged. The knob only stands in front of it.
//   knob -> input : a drag or a key sets `input.value` and dispatches `input` (bubbles, like the browser); a release dispatches `change` (only when the value moved)
//                   and `pointerup`; the grip dispatches `pointerdown`; a double click dispatches `dblclick` (the caller's own reset runs), and with `neutral` also sets it
//   input -> knob : `input.value = x` and `valueAsNumber` (automation, SSE, project refresh) redraw the knob; `disabled` greys it (a macro-driven parameter)
// Without a real DOM (the page stand-in of the tests has no events on elements) nothing changes: the input stays a slider and the function returns null.
// Keys: a focused knob owns the keys like the slider did (arrows one step, PageUp / PageDown a tenth, Home / End the ends); the keydown does not climb to the page
//   (r = record, L / G / S / Space / arrows = library: the page listeners skip INPUT, and the knob is a DIV), except Escape, Tab and keys with Ctrl / Meta / Alt.
// A move that leaves the rounded value where it was sends nothing (a slider fires only when the value changes).
// Not done on purpose: the mouse wheel (a popover with many knobs must keep scrolling under the pointer).
import { neuerKnopf } from './button.js';

let beobachter = null;
const zeichner = new WeakMap();
function beobachte(input, aenderung) {
  if (typeof MutationObserver === 'undefined') return;
  beobachter ??= new MutationObserver((liste) => { for (const m of liste) zeichner.get(m.target)?.(); });
  zeichner.set(input, aenderung);
  beobachter.observe(input, { attributes: true, attributeFilter: ['disabled', 'title', 'aria-label'] });
}

/** Number of the attribute, or `vorgabe` when it is missing or not a number. */
const zahl = (text, vorgabe) => { const n = parseFloat(text); return Number.isFinite(n) ? n : vorgabe; };

/** Puts the master knob in front of a range input. `opt`: { klasse: extra class names of the knob, neutral: value of a double click when the caller has no own
 *  reset, titel: text of the tooltip (default: the title of the input) }. min / max / step are read once. Returns { knoten, zeichne } or null. */
export function knopfAnRange(input, opt = {}) {
  if (!input || input.type !== 'range') return null;
  if (input.__knopfFeld) return input.__knopfFeld;
  if (typeof input.after !== 'function' || typeof input.dispatchEvent !== 'function' || typeof document === 'undefined' || !document.createElementNS) return null;
  const min = zahl(input.min, 0), max = zahl(input.max, 100), schritt = zahl(input.step, 1);
  if (!(max > min)) return null;
  const rund = schritt > 0 ? Math.max(1, Math.round(1 / schritt)) : 1000;
  const sende = (art, blasen) => input.dispatchEvent(new Event(art, { bubbles: blasen }));
  let bewegt = false;
  const lies = () => { const v = Number(input.value); return Number.isFinite(v) ? v : min; };
  const knopf = neuerKnopf(lies(), (v) => {
    if (v === lies()) return;   // the same rounded value: no event
    input.value = String(v);   // the instance setter below redraws the knob
    bewegt = true; sende('input', true);
    if (!knopf.gegriffen()) { sende('change', true); bewegt = false; }   // a key press is a gesture of its own
  }, {
    klasse: `knopf knopf-feld${opt.klasse ? ` ${opt.klasse}` : ''}`, label: input.getAttribute?.('aria-label') || 'Parameter', titel: opt.titel ?? input.title ?? '',
    min, max, neutral: opt.neutral ?? min, schritt: schritt > 0 ? schritt : (max - min) / 100, rund, volleTasten: true,
    beiGriff: () => { bewegt = false; input.dataset.gegriffen = '1'; sende('pointerdown', false); },   // data-gegriffen: a refresh from the project leaves the value alone
    beiLos: () => { if (bewegt) sende('change', true); bewegt = false; delete input.dataset.gegriffen; sende('pointerup', false); },
    beiDoppelklick: () => {
      sende('dblclick', false);
      if (opt.neutral !== undefined) { input.value = String(opt.neutral); sende('input', true); sende('change', true); }
    },
    gesperrt: () => input.disabled === true,
  });
  const k = knopf.knoten;
  k.addEventListener('keydown', (e) => { if (e.key !== 'Escape' && e.key !== 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) e.stopPropagation(); });   // after the knob's own handler (same target)
  const zeichne = () => {
    knopf.setze(lies());
    const aus = input.disabled === true;
    k.classList.toggle('gesperrt', aus); k.setAttribute('aria-disabled', String(aus)); k.tabIndex = aus ? -1 : 0;
    const label = input.getAttribute?.('aria-label'); if (label) k.setAttribute('aria-label', label);
    if (opt.titel === undefined && input.title) k.title = input.title;
  };
  // code that sets the value (`el.value = x`, `valueAsNumber`) redraws the knob: a setter on the instance, in front of the one of the prototype (which fuellung.js has wrapped)
  if (typeof HTMLInputElement !== 'undefined') {
    for (const name of ['value', 'valueAsNumber']) {
      const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, name);
      if (d?.get && d.set) Object.defineProperty(input, name, { configurable: true, enumerable: d.enumerable, get() { return d.get.call(this); }, set(v) { d.set.call(this, v); zeichne(); } });
    }
  }
  input.dataset.knopf = '1';
  input.hidden = true; input.classList.add('knopf-traeger'); input.tabIndex = -1;
  input.after(k);
  beobachte(input, zeichne);
  zeichne();
  return (input.__knopfFeld = { knoten: k, zeichne });
}

/** Every range input below `wurzel` that has no knob yet gets one (`waehle`: a selector that narrows it). Returns the number of knobs made. */
export function knopfAnBereich(wurzel, opt = {}) {
  if (!wurzel || typeof wurzel.querySelectorAll !== 'function') return 0;
  let n = 0;
  for (const r of wurzel.querySelectorAll(opt.waehle ?? 'input[type="range"]')) if (!r.dataset?.knopf && knopfAnRange(r, opt)) n++;
  return n;
}
