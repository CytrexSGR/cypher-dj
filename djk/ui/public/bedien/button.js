// MASTER KNOB: the one rotary knob of the page (structure + behaviour). The look comes only from CSS tokens (bedien.css: --knopf-*, colour --farbe),
// so another style is another theme file or a theme class on a container, never a JS switch.
// Parts (SVG): .spur (dark track), .bogen (value arc, glow), .ring (cap), .zeiger (short pointer). A bipolar knob draws the arc from the centre.
// Users: session/strip.js (strips, machines, loop player), mischer_mitte.js + controls_view.js (mixer markup), strudel_*.js, panel_bauer.js (device panels).

const SVG = 'http://www.w3.org/2000/svg';
export const GEO = {
  // viewBox, centre, arc radius, cap radius, pointer from/to (units of the viewBox); the sweep is 270 degrees from the bottom left
  mischer: { vb: 60, m: 30, rBogen: 24, rKappe: 18, z0: 8, z1: 16 },
  panel: { vb: 64, m: 32, rBogen: 26, rKappe: 19, z0: 9, z1: 17 },
};
const winkel = (f) => (-135 + 270 * f) * Math.PI / 180;

/** SVG path of the arc between the fractions f0 <= f1 (0..1) of the range; '' for an empty arc. */
export function bogenPfad(f0, f1, geo = GEO.mischer) {
  if (!(f1 - f0 > 0.002)) return '';
  const p = (f) => [(geo.m + geo.rBogen * Math.sin(winkel(f))).toFixed(2), (geo.m - geo.rBogen * Math.cos(winkel(f))).toFixed(2)];
  const [xa, ya] = p(f0), [xb, yb] = p(f1);
  return `M ${xa} ${ya} A ${geo.rBogen} ${geo.rBogen} 0 ${(f1 - f0) * 270 > 180 ? 1 : 0} 1 ${xb} ${yb}`;
}

// `erzeuge(tag, klasse)` lets a host that has its own element factory (the panel renderer) build the parts; the default is the DOM
const svgEl = (tag, klasse) => { const e = document.createElementNS(SVG, tag); e.setAttribute('class', klasse); return e; };

/** Builds the SVG of a knob (`vorn`: a node drawn under the track, e.g. a scale). `extra` adds legacy class names per part (e.g. { spur: 'fp-spur' }) for hosts that still look them up. */
export function knopfTeile(geo = GEO.mischer, extra = {}, erzeuge = svgEl, vorn = null) {
  const svg = erzeuge('svg', ''); svg.setAttribute('viewBox', `0 0 ${geo.vb} ${geo.vb}`);
  const spur = erzeuge('path', `spur${extra.spur ? ` ${extra.spur}` : ''}`), bogen = erzeuge('path', `bogen${extra.bogen ? ` ${extra.bogen}` : ''}`);
  const ring = erzeuge('circle', `ring${extra.ring ? ` ${extra.ring}` : ''}`), zeiger = erzeuge('line', `zeiger${extra.zeiger ? ` ${extra.zeiger}` : ''}`);
  spur.setAttribute('d', bogenPfad(0, 1, geo));
  ring.setAttribute('cx', String(geo.m)); ring.setAttribute('cy', String(geo.m)); ring.setAttribute('r', String(geo.rKappe));
  if (vorn) svg.append(vorn);   // something that lies under the track (a scale)
  svg.append(spur, bogen, ring, zeiger);
  return { svg, spur, bogen, ring, zeiger };
}

/** Draws value fraction f (0..1) into the parts; `mitte` (fraction, or null) makes the arc start at the centre (bipolar knob). */
export function zeichneKnopf(t, f, mitte = null, geo = GEO.mischer) {
  const x = Math.max(0, Math.min(1, f)), f0 = mitte ?? 0, a = winkel(x);
  t.zeiger.setAttribute('x1', (geo.m + geo.z0 * Math.sin(a)).toFixed(2)); t.zeiger.setAttribute('y1', (geo.m - geo.z0 * Math.cos(a)).toFixed(2));
  t.zeiger.setAttribute('x2', (geo.m + geo.z1 * Math.sin(a)).toFixed(2)); t.zeiger.setAttribute('y2', (geo.m - geo.z1 * Math.cos(a)).toFixed(2));
  t.bogen.setAttribute('d', bogenPfad(Math.min(x, f0), Math.max(x, f0), geo));
}

/** Upgrades the static markup of a knob (<svg><circle.ring/><path.bogen/><line.zeiger/>) to the master parts once; returns the parts for zeichneKnopf. */
export function veredleKnopf(el, geo = GEO.mischer) {
  if (el.__teile) return el.__teile;
  const svg = el.querySelector('svg'), ring = el.querySelector('.ring'), bogen = el.querySelector('.bogen'), zeiger = el.querySelector('.zeiger');
  if (!svg || !ring || !bogen || !zeiger) return null;
  const spur = svgEl('path', 'spur'); spur.setAttribute('d', bogenPfad(0, 1, geo));
  svg.insertBefore(spur, bogen);
  svg.append(ring, zeiger);   // the cap lies over the arcs, the pointer over the cap
  ring.setAttribute('r', String(geo.rKappe));
  el.dataset.fp = '1';
  return (el.__teile = { svg, spur, bogen, ring, zeiger });
}

/** The knob with behaviour. Signature and return value are those of session/strip.js knopf: { knoten, setze, gegriffen }.
 *  Without opt it is the filter knob (-1..+1, double click 0). The knob works on x = nachX(value) between nachX(min) and nachX(max); drag and keys move x,
 *  `beiWert` gets vonX(x) rounded to 1/rund; a double click sets `neutral`. `mitte` (fraction of the range) draws the arc from there (bipolar).
 *  Keys: arrows move by `schritt`; with `tastenVoll` also PageUp/PageDown (ten steps) and Home/End (min/max), as the slider it replaces had them. There is no mouse wheel (the slider had none either). */
export function neuerKnopf(wert, beiWert, opt = {}) {
  const { klasse = 'knopf ld-filter', label = 'Filter', titel = 'Filter: low-pass left, high-pass right (double click: off)', min = -1, max = 1, neutral = 0,
    nachX = (v) => v, vonX = (x) => x, schritt = 0.05, feinSchritt = schritt, rund = 100, tastenVoll = false,   // feinSchritt: the key step with Shift (default: the same step)
    beiGriff = null, beiLos = null, beiDoppelklick = null, gesperrt = null, volleTasten = false } = opt;
  // Optional hooks for hosts that mirror another control (bedien/button_field.js: a range input as value carrier): beiGriff(e) at the grip, beiLos() at the release,
  // beiDoppelklick() instead of the reset to `neutral`, gesperrt() true = the knob ignores grip, keys and double click (a disabled control),
  // volleTasten: Home / End jump to the ends, PageUp / PageDown move a tenth of the range (the keys of a slider; the DJ knobs keep the arrows only).
  // tastenVoll is the same family (button_list.js): PageUp / PageDown move ten steps.
  // symmetric range around 0 (FILTER, PAN, COLOR): the arc starts at the centre unless the caller says otherwise (mitte: null = from the minimum)
  const mitte = opt.mitte !== undefined ? opt.mitte : (min < 0 && max > 0 && Math.abs(min + max) < 1e-9 ? 0.5 : null);
  const x0 = nachX(min), x1 = nachX(max), spanne = x1 - x0;
  const k = document.createElement('div'); k.className = klasse; k.classList.add('knopf-bogen'); k.setAttribute('role', 'slider'); k.tabIndex = 0; k.setAttribute('tabindex', '0');
  k.setAttribute('aria-label', label); k.title = titel;
  k.setAttribute('aria-valuemin', String(min)); k.setAttribute('aria-valuemax', String(max));
  const t = knopfTeile(); k.append(t.svg);
  const xVon = (v) => Math.max(x0, Math.min(x1, nachX(Math.max(min, Math.min(max, v)))));
  const runde = (v) => Math.round(v * rund) / rund;
  let akt = wert;
  const setze = (v) => {
    const w = Math.max(min, Math.min(max, v)); akt = w;
    zeichneKnopf(t, (xVon(w) - x0) / spanne, mitte);
    k.setAttribute('aria-valuenow', w.toFixed(2));
  };
  const ausX = (x) => runde(Math.max(min, Math.min(max, vonX(Math.max(x0, Math.min(x1, x))))));
  let start = null;
  k.addEventListener('pointerdown', (e) => {
    if (gesperrt?.()) return;
    start = { y: e.clientY ?? 0, x: xVon(akt) }; k.classList.add('gegriffen'); k.setPointerCapture?.(e.pointerId); beiGriff?.(e);
  });
  k.addEventListener('pointermove', (e) => {
    if (!start) return;
    const v = ausX(start.x + (start.y - (e.clientY ?? 0)) / (e.shiftKey ? 600 : 150) * spanne);
    setze(v); beiWert(v);
  });
  const ende = () => { const war = start !== null; start = null; k.classList.remove('gegriffen'); if (war) beiLos?.(); };
  k.addEventListener('pointerup', ende); k.addEventListener('pointercancel', ende);
  k.addEventListener('dblclick', () => {
    if (gesperrt?.()) return;
    if (beiDoppelklick) { beiDoppelklick(); return; }
    setze(neutral); beiWert(neutral);
  });
  k.addEventListener('keydown', (e) => {
    const st = e.shiftKey ? feinSchritt : schritt;
    const vollTasten = tastenVoll || volleTasten;
    const seite = tastenVoll ? 10 * schritt : Math.max(schritt, spanne / 10);
    let d = e.key === 'ArrowUp' || e.key === 'ArrowRight' ? st : e.key === 'ArrowDown' || e.key === 'ArrowLeft' ? -st : null;
    if (vollTasten && d === null) d = e.key === 'PageUp' ? seite : e.key === 'PageDown' ? -seite : null;
    const ende = vollTasten && (e.key === 'Home' || e.key === 'End');
    if ((d === null && !ende) || gesperrt?.()) return;
    e.preventDefault?.();
    const v = ende ? ausX(e.key === 'Home' ? x0 : x1) : ausX(xVon(akt) + d);
    setze(v); beiWert(v);
  });
  setze(wert);
  return { knoten: k, setze, gegriffen: () => start !== null };
}

/** The master knob as SVG markup for hosts that build SVG strings (the graph view): a read-only knob at (x, y) of `groesse` units for fraction f.
 *  Pure (no DOM), so a test can build it. */
export function knopfSvgText(f, { x = 0, y = 0, groesse = 24, mitte = null, geo = GEO.mischer } = {}) {
  const v = Math.max(0, Math.min(1, Number.isFinite(f) ? f : 0)), f0 = mitte ?? 0, ar = winkel(v);
  const p = (r) => [(geo.m + r * Math.sin(ar)).toFixed(2), (geo.m - r * Math.cos(ar)).toFixed(2)];
  const [x1, y1] = p(geo.z0), [x2, y2] = p(geo.z1);
  return `<g class="knopf knopf-statisch" transform="translate(${x} ${y}) scale(${(groesse / geo.vb).toFixed(4)})"><path class="spur" d="${bogenPfad(0, 1, geo)}"/>`
    + `<path class="bogen" d="${bogenPfad(Math.min(v, f0), Math.max(v, f0), geo)}"/><circle class="ring" cx="${geo.m}" cy="${geo.m}" r="${geo.rKappe}"/>`
    + `<line class="zeiger" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/></g>`;
}
