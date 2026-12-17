// MASTER FADER FILL: gives EVERY <input type="range"> of the page the coloured fill of its groove (bedien.css reads --k and --k0).
// Why: CSS cannot read the value of a range input. Only Firefox has a fill of its own (::-moz-range-progress); Chrome and Safari have none.
// So this loaded-once helper writes the position of the cap as custom properties on the input itself:
//   --k   position of the value, 0..1
//   --k0  where the fill starts: 0 (from the minimum), or 0.5 for a symmetric range (-1..1 pan, -100..100): the fill runs from the centre
// Nobody has to call it. It follows every way a value changes:
//   - the user (input / change event, captured on the document)
//   - code: `el.value = x` and `el.valueAsNumber = x` (the setters of HTMLInputElement are wrapped once; automation, SSE, MIDI take this way), stepUp / stepDown
//   - markup: new inputs (MutationObserver on the added nodes) and changed min / max / step / value / type attributes, form reset
// No timer, no polling: the work happens only when a range input appears or changes.

const KLEMME = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

/** The fill of a range input from its number values: { k, k0 }. A missing or invalid min / max falls back to the browser defaults 0 and 100. */
export function fuellung(wert, min, max) {
  const lo = Number.isFinite(min) ? min : 0, hi = Number.isFinite(max) ? max : 100;
  const w = Number.isFinite(wert) ? wert : lo;
  const k = hi > lo ? KLEMME((w - lo) / (hi - lo)) : 0;
  const k0 = lo < 0 && hi === -lo ? 0.5 : 0;
  return { k, k0 };
}

const ALS_TEXT = (x) => (Math.round(x * 10000) / 10000).toString();
/** Writes --k and --k0 into the input (only when they changed). */
export function zeichneFuellung(el) {
  if (!el || el.type !== 'range') return;
  const f = fuellung(Number(el.value), parseFloat(el.min), parseFloat(el.max));
  const stil = el.style;
  const k = ALS_TEXT(f.k), k0 = ALS_TEXT(f.k0);
  if (stil.getPropertyValue('--k') !== k) stil.setProperty('--k', k);
  if (stil.getPropertyValue('--k0') !== k0) stil.setProperty('--k0', k0);
}

function zeichneBaum(knoten) {
  if (knoten.nodeType !== 1) return;
  if (knoten.matches('input[type="range"]')) zeichneFuellung(knoten);
  for (const e of knoten.querySelectorAll?.('input[type="range"]') ?? []) zeichneFuellung(e);
}

/** Starts the helper on a document (once). */
export function starteFuellung(doc = document, fenster = window) {
  if (doc.__faderFuellung) return;
  doc.__faderFuellung = true;
  const Eingabe = fenster.HTMLInputElement?.prototype;
  if (Eingabe) {
    for (const name of ['value', 'valueAsNumber']) {
      const d = Object.getOwnPropertyDescriptor(Eingabe, name);
      if (!d?.set) continue;
      Object.defineProperty(Eingabe, name, { ...d, set(v) { d.set.call(this, v); if (this.type === 'range') zeichneFuellung(this); } });
    }
    for (const name of ['stepUp', 'stepDown']) {
      const f = Eingabe[name];
      if (typeof f === 'function') Eingabe[name] = function (...a) { const r = f.apply(this, a); if (this.type === 'range') zeichneFuellung(this); return r; };
    }
  }
  const vomNutzer = (e) => zeichneFuellung(e.target);
  doc.addEventListener('input', vomNutzer, true);
  doc.addEventListener('change', vomNutzer, true);
  doc.addEventListener('reset', (e) => setTimeout(() => zeichneBaum(e.target), 0), true);   // the form sets its values after the event
  if (fenster.MutationObserver) {
    new fenster.MutationObserver((eintraege) => {
      for (const m of eintraege) {
        if (m.type === 'attributes') zeichneFuellung(m.target);
        else for (const n of m.addedNodes) zeichneBaum(n);
      }
    }).observe(doc.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['min', 'max', 'step', 'value', 'type'] });
  }
  zeichneBaum(doc.documentElement);
}

if (typeof document !== 'undefined' && typeof window !== 'undefined' && typeof HTMLInputElement !== 'undefined') starteFuellung();
