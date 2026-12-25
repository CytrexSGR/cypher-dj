// Front panels: renderer for the panel description "cypherdj-panel/2" (see graphs.ts, ladePanel; v1 files arrive normalised).
// The panel binds controls to parameter names (a bk device: k<n> = the graph's knob n); range and scaling come from the graph's `regler`
// nodes (panel_skala.js). The place the device sits on is reached through an adapter:
// { get(param) -> 0..1 | undefined, set(param, k), lernPfad?(param) -> control path }.
// Pure helpers first (tested without a browser in tests/panel.test.mjs), then the DOM renderer baueFrontplatte.
import { AKZENTE } from './panel_kopf.js';
import { knownTitle, deviceTip } from './device_names.js';
import { spektrumFlaeche } from './spectrum.js';
import { anzeigeText, anzeigeWert, zeitInSekunden } from './panel_display.js';
import { huellPunkte, lfoPunkte, filterPunkte, cutoffX, nullDbY, wtRahmen, wtGewarpt, wtLage, wtLinie, wtNull, wtTiefe } from './panel_curves.js';
import { GLYPHEN_PFAD } from './panel_glyphen.js';
import { stepGrid } from './panel_steps.js';
import { skaliere, diskretWert, diskretIndex, formatiereWert, klemme01, bereichTexte } from './panel_skala.js';
import { ruhendeSteuerungen } from './panel_wirkung.js';
import { markenWinkel, neueSchleife } from './mod_display.js';
import { bauer as bauerBauen } from './panel_bauer.js';
import { passtOffen, seitenPlan, ordneSektionen, baueSprungmarken, stelleSeite, sprungZiel } from './panel_pages.js';
import { strokeGroups } from './panel_draw.js';

const WIE_BEI_REGLERN = 0.5;   // the control table starts every knob at 0.5 (core/signalbox/src/controls.cpp)

/** Every control of the panel in reading order, with the section it sits in: [{...control, sektion}]. */
export function steuerungen(panel) {
  return (panel?.sections ?? []).flatMap((s) => (s.controls ?? []).map((c) => ({ ...c, sektion: s.id })));
}

/** The parameter names a control writes: knob/fader/switch/selector one, xy two (x, y), the rest none (a `matrix` writes pins through the adapter, no parameter). */
export function parameterVon(c) {
  const ok = (p) => typeof p === 'string' && p !== '';
  if (c.type === 'xy') return [c.bind?.x?.param, c.bind?.y?.param].filter(ok);
  if (c.type === 'touchpad') return [c.bind?.x?.param, c.bind?.touch?.param].filter(ok);
  return ['knob', 'fader', 'switch', 'selector', 'lever'].includes(c.type) && ok(c.bind?.param) ? [c.bind.param] : [];
}

/** Whether a switch reads on at knob position k. A switch is on from 0.5 up; one with `mitte_aus` is on only above 0.5, for engines that read the 0.5 fill
 *  of a fresh insert stage as off. */
export function schalterAn(c, k) { return c.mitte_aus ? k > 0.5 : k >= 0.5; }

/** Range {min, max, log} of a parameter from the graph's `regler` answer ({"<knob nr>": range}): bk parameter k<n> looks up "<n>". */
export function bereichVon(regler, param) {
  const m = /^k(\d+)$/.exec(param ?? '');
  return m ? regler?.[m[1]] : undefined;
}

/** Normalised start value of a control (its own `default`, else the table's 0.5). Selector defaults are option indices. */
export function vorgabeK(c) {
  if (c.type === 'selector') return diskretWert(typeof c.default === 'number' ? c.default : 0, (c.options ?? []).length);
  if (c.type === 'lever') return WIE_BEI_REGLERN;   // the spring returns it to the middle
  if (c.type === 'switch') return c.default === 1 ? 1 : typeof c.default === 'number' ? 0 : WIE_BEI_REGLERN;
  return typeof c.default === 'number' ? klemme01(c.default) : WIE_BEI_REGLERN;
}
function vorgabeXY(c) {
  const d = typeof c.default === 'object' && c.default ? c.default : {};
  return { x: typeof d.x === 'number' ? klemme01(d.x) : WIE_BEI_REGLERN, y: typeof d.y === 'number' ? klemme01(d.y) : WIE_BEI_REGLERN };
}

function vorgabeX(c) { return typeof c.default?.x === 'number' ? klemme01(c.default.x) : WIE_BEI_REGLERN; }   // touchpad: x start; touch always starts at 0

// Lever geometry: the travel from rest (k 0.5) to fully pulled (k 1) has three sections; the sound core reads them with these limits
// (below 5 % of the travel: rest, then section 1, 2, 3).
export const HEBEL_GRENZEN = [0.05, 0.37, 0.68];
/** Travel 0..1 of a lever at k. */
export const hebelWeg = (k) => klemme01((k - WIE_BEI_REGLERN) / (1 - WIE_BEI_REGLERN));
/** Section of a travel: -1 at rest, else 0, 1 or 2. */
export function hebelBereich(w) { return w < HEBEL_GRENZEN[0] ? -1 : w < HEBEL_GRENZEN[1] ? 0 : w < HEBEL_GRENZEN[2] ? 1 : 2; }
/** Zone index (0..n-1) of a touchpad position x; n zones of equal width. */
export const feldZone = (x, n) => Math.min(n - 1, Math.max(0, Math.floor(klemme01(x) * n)));

// Patch field (control `matrix`, Kraken): a pin is [satz, zeile, spalte, wert] (satz 0 = A, 1 = B, wert -1..1, 0 = no pin; steckfeld.ts holds the rules).
export const STIFT_N = 16;
export const STIFT_KLICK = 0.5;     // a click on an empty cell sets this amount
export const STIFT_ZIEH_PX = 90;    // vertical drag: pixels for an amount of 1 (five times as many with shift or a resting finger)
export const STIFT_RAD = 0.05;      // one wheel notch (0.01 with shift)
/** Amount of the pin at (satz, zeile, spalte) in a list of pins; 0 when there is none. */
export function stiftWert(liste, satz, zeile, spalte) {
  for (const e of liste ?? []) if (e[0] === satz && e[1] === zeile && e[2] === spalte) return e[3];
  return 0;
}
/** An amount as a pin takes it: clamped to -1..1 and rounded to 0.01 (so a drag back to the middle lands on exactly 0 = no pin). */
export function stiftRunde(v) {
  if (!Number.isFinite(v)) return 0;
  const r = Math.round(Math.max(-1, Math.min(1, v)) * 100) / 100;
  return r === 0 ? 0 : r;   // no -0
}
/** Size of a pin dot as a share of the cell: 0.3 for a hair of amount up to 1 at full amount. */
export const stiftGroesse = (w) => (w === 0 ? 0 : 0.3 + 0.7 * Math.min(1, Math.abs(w)));
/** The plain sentence of a pin: `Func 1 moves Cutoff: +0.50 (up to +20 st)`. `bereich` = {wert, einheit}: the value of the destination at pin amount 1 (of.bereiche).
 *  The unit `gain` marks an audio destination (`feeds`), every other unit a control (`moves`). Without a range the short form of stiftText. */
export function stiftSatz(quelle, ziel, w, bereich) {
  if (!bereich || !Number.isFinite(bereich.wert)) return stiftText(quelle, ziel, w);
  const audio = bereich.einheit === 'gain';
  if (w === 0) return `${quelle} ${audio ? 'does not feed' : 'does not move'} ${ziel}`;
  const grenze = w * bereich.wert;
  return `${quelle} ${audio ? 'feeds' : 'moves'} ${ziel}: ${w > 0 ? '+' : '-'}${Math.abs(w).toFixed(2)} (${w > 0 ? 'up' : 'down'} to ${grenze < 0 ? '-' : '+'}${Math.abs(grenze).toFixed(1)} ${bereich.einheit})`;
}
/** One colour per source row of the patch field (16, distinguishable on the dark plate): jack and cable. */
export const KABEL_FARBEN = ['#ff5d5d', '#ff8f3d', '#ffc933', '#d4e157', '#7ddc5a', '#3ddc97', '#2fd6c3', '#4fc3f7', '#5b9bff', '#8c7bff', '#b48cff', '#e08cff', '#ff6fb5', '#c9a27a', '#e8e8e8', '#9aa4b5'];
/** Readout of one cell: "<row> > <column> <amount>", the amount signed with two decimals, "off" without a pin. */
export function stiftText(zeile, spalte, w) { return `${zeile} > ${spalte} ${w === 0 ? 'off' : `${w > 0 ? '+' : '-'}${Math.abs(w).toFixed(2)}`}`; }

/** {param: k} of the controls that state a default: what the page pushes after it loads the graph (knobs first, then the graph). */
export function vorgaben(panel) {
  const aus = {};
  for (const c of steuerungen(panel)) {
    if (c.type === 'xy') {
      if (c.default === undefined) continue;
      const v = vorgabeXY(c);
      const [px, py] = [c.bind?.x?.param, c.bind?.y?.param];
      if (px) aus[px] = v.x;
      if (py) aus[py] = v.y;
    } else if (c.type === 'touchpad') {
      const [px, pt] = parameterVon(c);
      if (px !== undefined) aus[px] = vorgabeX(c);
      if (pt !== undefined) aus[pt] = 0;
    } else if (c.default !== undefined && parameterVon(c).length) aus[parameterVon(c)[0]] = vorgabeK(c);
  }
  return aus;
}

/** Readout of one parameter value k (0..1) for a control; `regler` = {"<knob nr>": {min, max, log}} from the graph. Without a range: percent of travel. */
export function wertText(c, param, k, regler, parameter) {
  if (c.type === 'selector') return c.options?.[diskretIndex(k, c.options.length)] ?? '-';
  if (c.type === 'switch') return schalterAn(c, k) ? 'ON' : 'OFF';
  if (c.scale?.labels?.length) return String(c.scale.labels[diskretIndex(k, c.scale.labels.length)]);   // a discrete knob reads its step name
  const p = parameter?.[param];   // a device parameter (RB-338, Surge): the units come from its table entry
  if (p) return anzeigeText(p, k);
  const b = bereichVon(regler, param);
  if (!b) return formatiereWert(k, 'percent');
  return formatiereWert(skaliere(k, b), c.format, c.unit);
}

/** Keyboard step of a focused control: arrows 0.01, shift 0.001, page keys ten times as much; Home/End jump. null: not a step key. */
export function tastenSchritt(taste, shift) {
  const fein = shift ? 0.001 : 0.01;
  switch (taste) {
    case 'ArrowUp': case 'ArrowRight': return { schritt: fein };
    case 'ArrowDown': case 'ArrowLeft': return { schritt: -fein };
    case 'PageUp': return { schritt: fein * 10 };
    case 'PageDown': return { schritt: -fein * 10 };
    case 'Home': return { auf: 0 };
    case 'End': return { auf: 1 };
    default: return null;
  }
}

// Knob geometry: a 270 degree sweep, 0 at the lower left (135 degrees on a clockwise screen circle), 1 at the lower right.
export const KNOB_START = 135, KNOB_BOGEN = 270;
export const knobWinkel = (k) => KNOB_START + KNOB_BOGEN * klemme01(k);
const punkt = (cx, cy, r, grad) => [cx + r * Math.cos((grad * Math.PI) / 180), cy + r * Math.sin((grad * Math.PI) / 180)];
/** SVG path of the arc between two angles (clockwise); '' for an empty arc. */
export function bogenPfad(cx, cy, r, a0, a1) {
  if (!(a1 - a0 > 0.01)) return '';
  const [x0, y0] = punkt(cx, cy, r, a0), [x1, y1] = punkt(cx, cy, r, a1);
  return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

const SVG = 'http://www.w3.org/2000/svg';
const SKALA_STRICHE = 11;   // default ticks of a knob on the device page
const REGLER_FEIN = 5;   // shift or a resting finger: five times finer
const TIPP_MS = 300, TIPP_PX = 10, TIPP_ZWEI_MS = 350;   // a tap, and the gap of a double tap (touch)
const RUHEND_MS = 30000;   // a resting finger nobody has heard from for this long is gone (its pointerup may have been lost)
const STEHEN_MS = 3000;   // a gesture that has not moved or ended for this long is stuck (a lost pointerup)
const RAD_MS = 300;      // the wheel has no end event: after this idle time the gesture counts as over (adapter.ende)
const SPERRE_MS = 400;   // after the last own movement incoming values wait this long (the echo of our own value arrives late)

/** Build the panel into `host`. opt: { panel, regler, adapter, dokument?, umschalter?: {text, beiKlick}, kopf?: (element, {lernen}) => void,
 *  breit?: boolean: the device page. Modules sit side by side in their rows and every knob without `scale` gets 11 ticks; without it the
 *  modules of a layout stack in one column and a scale is drawn only where the file asks for one.
 *  lernen?: {an, wartet, gelernt: Set<path>}, beiLernen?(pfad), beiVergessen?(pfad), beiSeite?(id): the page that is chosen, told at build and at every switch,
 *  beobachter?: ResizeObserver (tests) }. A host at least OFFEN_AB wide shows every page at once (panel_pages.js), its pages being jump marks; narrower, they are tabs.
 *  MIDI learn: with `lernen.an` (and an adapter that has lernPfad) a click on a control calls beiLernen(adapter.lernPfad(param)) instead of moving it,
 *  a right click calls beiVergessen(pfad). A control addresses ONE path: for xy that is the x parameter. Cells carry `fp-gelernt` (path assigned) and
 *  `fp-wartet` (path armed). `kopf` hears {lernen: bool}: whether the header should offer a LEARN toggle.
 *  adapter.gesperrt?.(param) === true greys the control (class fp-gesperrt, aria-disabled) and blocks input; the shown value is adapter.get(param), refreshed by aktualisiere().
 *  adapter.ende?.() is called at the end of a gesture (pointer up, key up, wheel idle after `radMs` = 300, click, double click): one place to send what the gesture set.
 *  steckfeld?: {zeilen, spalten, stifte} (GET /geraete/panel): the labels and default pins for a `matrix` control. The pins themselves come from the adapter:
 *  stifte() -> [[satz, zeile, spalte, wert]], stiftSetzen(satz, zeile, spalte, wert) (live, per move), stiftEnde() (end of the gesture), stifteSetzen(satz, liste) (a whole set).
 *  An adapter without them shows the defaults greyed.
 *  A page with `all: true` (pages of the panel file) shows every section at once, but only in a `breit` host (a narrow host keeps the other pages). With it the
 *  `matrix` control (`of.quellen`: the section of each of the 16 rows, `of.ziele`: the control or section of each of the 16 columns, `of.bereiche`: {wert, einheit}
 *  of each column at pin amount 1) gets jacks on the sections and an SVG overlay of cables next to the faceplate (class fp-kabelsvg, a sibling in `host`, host-relative
 *  geometry); the CABLES button in the tool row hides it. The readout of the field is a sentence where `bereiche` knows the column (stiftSatz).
 *  Returns { aktualisiere(), werte(), setzeLernen(stand), zeigeSeite(id), zerstoere() }: aktualisiere() pulls the adapter's values (skipping controls that are dragged or were
 *  just moved); werte() returns {param: k} as shown. */
export function baueFrontplatte(host, opt) {
  const d = opt.dokument ?? globalThis.document;
  const { panel, regler, adapter } = opt;
  const parameter = opt.parameter;   // { param: Parameter entry } of GET /geraete/panel (panel_display.js): readouts in real units for non-bk devices
  const k = {};                 // param -> 0..1 as shown
  const gesperrt = {};          // param -> timestamp until which incoming values are ignored (Infinity while dragged)
  const zeiger = [];            // redraw callbacks
  const el = (tag, klasse, text, ns) => {
    const e = ns ? d.createElementNS(SVG, tag) : d.createElement(tag);
    if (klasse) e.setAttribute('class', klasse);
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const jetzt = () => Date.now();
  const kannLernen = typeof adapter.lernPfad === 'function' && typeof opt.beiLernen === 'function';
  let lern = { an: !!opt.lernen?.an, wartet: opt.lernen?.wartet ?? null, gelernt: opt.lernen?.gelernt ?? new Set() };
  const lernAn = () => kannLernen && lern.an;
  const markiert = [];          // [{ zelle, nr }]: the cells that carry learn markers
  const alle = steuerungen(panel);
  for (const c of alle) for (const n of parameterVon(c)) k[n] = adapter.get(n) ?? (c.type === 'xy' ? vorgabeXY(c)[n === c.bind.x.param ? 'x' : 'y'] : c.type === 'touchpad' ? (n === c.bind.x.param ? vorgabeX(c) : 0) : vorgabeK(c));
  for (const n of Object.keys(k)) k[n] = klemme01(k[n]);

  const mitWirkung = alle.some((c) => c.wirkt);
  const wirkZellen = new Map();   // control id -> cell, for the controls with `wirkt` (panel_wirkung.js)
  const zeigeWirkung = () => {
    if (!mitWirkung) return;
    const ruht = ruhendeSteuerungen(alle, k);
    for (const [id, zelle] of wirkZellen) {
      const text = ruht[id] ?? null;
      zelle.classList.toggle('fp-ruht', text !== null);
      if (text !== null) zelle.setAttribute('title', text); else zelle.removeAttribute('title');
    }
  };
  // strand 6 task 2.2: `opt.modKnopf(nr)` returns the modulated position 0..1 of a parameter, null while the modulator is silent, undefined when none targets it.
  // Knob arcs (fp-mod), fader markers (fp-mod-marke) and the second curve of the drawn displays (fp-kurve-mod) come from one frame loop. It runs only while some
  // parameter is targeted (and the tab is visible), draws at most 30 pictures a second, only while the plate is shown, and only what changed.
  const modKnoepfe = [];        // [{ nr, pfad, d }]
  const modMarken = [];         // [{ nr, marke, m }]: the faders
  const modBilder = [];         // [{ nrs, zeichne(werte | null), stand }]: the drawn displays (panel_bauer.js)
  const MOD_BILD_MS = 1000 / 30 - 1;   // -1: two frames of a 60 Hz screen are a picture
  let modGezeichnet = -Infinity, platte = null;
  const modZiele = () => Object.keys(k).some((n) => opt.modKnopf(n) !== undefined);
  const modSchritt = (t) => {
    if (t - modGezeichnet < MOD_BILD_MS) return true;
    const live = {};
    let ziele = false;
    for (const n of Object.keys(k)) {
      const v = opt.modKnopf(n);
      if (v === undefined) continue;
      ziele = true;
      if (v !== null) live[n] = klemme01(v);
    }
    if (ziele && platte?.offsetParent === null) return true;   // not shown: nothing is drawn (the last pass without a target always clears)
    modGezeichnet = t;
    for (const m of modKnoepfe) {
      const d = live[m.nr] === undefined ? '' : bogenPfad(32, 32, 29, ...markenWinkel(k[m.nr], live[m.nr]));
      if (d !== m.d) { m.d = d; m.pfad.setAttribute('d', d); }
    }
    for (const m of modMarken) {
      const w = live[m.nr] === undefined ? '' : live[m.nr].toFixed(3);
      if (w === m.m) continue;
      m.m = w; m.marke.hidden = w === '';
      if (w !== '') m.marke.style.setProperty('--m', w);
    }
    const werte = { ...k, ...live };
    for (const b of modBilder) {
      const stand = b.nrs.some((n) => live[n] !== undefined) ? b.nrs.map((n) => werte[n]?.toFixed(3)).join() : '';
      if (stand === b.stand) continue;
      b.stand = stand;
      b.zeichne(stand === '' ? null : werte);
    }
    return ziele;
  };
  const modSchleife = opt.modKnopf ? neueSchleife(modSchritt, { rahmen: opt.rahmen, abbrechen: opt.rahmenAbbrechen, sichtbar: opt.sichtbar, jetzt: opt.jetzt }) : null;
  const zeige = () => {
    if (modSchleife && modZiele()) modSchleife.an();
    for (const f of zeiger) f();
    zeigeWirkung();
    for (const z of sperrZellen) { const an = z.nrs.some(gesperrtP); z.zelle.classList.toggle('fp-gesperrt', an); z.zelle.setAttribute('aria-disabled', String(an)); }
  };
  // a parameter the adapter blocks (a macro drives it): its control is greyed, shows adapter.get() (the macro value) and sends nothing
  const gesperrtP = (nr) => adapter.gesperrt?.(nr) === true;
  const sperrZellen = [];       // [{ zelle, nrs }]: the cells that show the blocked state
  const setze = (nr, v, how) => {
    if (lernAn() || gesperrtP(nr)) return;   // learn mode and blocked parameters: controls do not move
    const w = klemme01(v);
    gesperrt[nr] = Math.max(gesperrt[nr] ?? 0, jetzt() + SPERRE_MS);
    if (w === k[nr]) return;
    k[nr] = w;
    adapter.set(nr, w, how);
    zeige();
  };
  // End of a gesture (pointer up, key up, wheel idle, click, double click): an adapter with `ende` gets one call and may send what the gesture collected.
  const fertig = () => { try { adapter.ende?.(); } catch (e) { globalThis.console?.error?.('panel adapter ende:', e); } };
  let radTimer = null;
  const radFertig = () => { if (radTimer !== null) clearTimeout(radTimer); radTimer = setTimeout(() => { radTimer = null; fertig(); }, opt.radMs ?? RAD_MS); };
  const halte = (nr, an) => { gesperrt[nr] = an ? Infinity : jetzt() + SPERRE_MS; };

  // Touch: one gesture per pointer id. A control owns the pointer that went down on it (`besetzt`); a touch that lands anywhere else on the plate and stays down is a
  // resting finger (`ruhend`), and while one rests every moving finger is five times finer (the touch form of Shift). Double tap = the default (TIPP_*).
  const besetzt = new Set(), ruhend = new Map();   // ruhend: pointer id -> last time anything was heard from it
  const fein = () => { const t = jetzt(); for (const [id, z] of ruhend) if (t - z > RUHEND_MS) ruhend.delete(id); return ruhend.size > 0; };
  const hostRunter = (e) => { if (e.pointerType === 'touch' && !besetzt.has(e.pointerId)) ruhend.set(e.pointerId, jetzt()); };
  const hostBewegt = (e) => { if (ruhend.has(e.pointerId)) ruhend.set(e.pointerId, jetzt()); };   // a finger that still moves is alive
  const hostHoch = (e) => { ruhend.delete(e.pointerId); };   // up, cancel, lost capture
  const alleVergessen = () => { ruhend.clear(); };            // tab hidden, window blurred: the ends of these touches may never arrive
  const fensterAus = () => { if (d.hidden) ruhend.clear(); else if (modSchleife && modZiele()) modSchleife.an(); };   // the loop stopped with the hidden tab
  const fenster = d.defaultView ?? d;
  host.addEventListener?.('pointerdown', hostRunter);
  host.addEventListener?.('pointermove', hostBewegt);
  host.addEventListener?.('pointerup', hostHoch);
  host.addEventListener?.('pointercancel', hostHoch);
  host.addEventListener?.('lostpointercapture', hostHoch);
  d.addEventListener?.('visibilitychange', fensterAus);
  fenster.addEventListener?.('blur', alleVergessen);
  const fremder = (st, e) => st !== null && e?.pointerId !== undefined && st.id !== undefined && e.pointerId !== st.id;
  // a tap: short, hardly moved; two within TIPP_ZWEI_MS are a double tap
  const tippErkennung = () => {
    let letzter = 0;
    return (st, e) => {
      if (e?.pointerType !== 'touch' || jetzt() - st.t0 > TIPP_MS || Math.hypot((e.clientX ?? st.sx) - st.sx, (e.clientY ?? st.sy) - st.sy) > TIPP_PX) { letzter = 0; return false; }
      const doppelt = letzter > 0 && jetzt() - letzter <= TIPP_ZWEI_MS;
      letzter = doppelt ? 0 : jetzt();
      return doppelt;
    };
  };

  // One drag gesture for knob and fader: relative, so a grab does not jump; shift or a resting finger turns finer. `px` = pixels for the full range.
  function ziehbar(e0, o) {
    e0.style.touchAction = 'none';
    let st = null, roh = 0;
    const doppelterTipp = tippErkennung();
    e0.addEventListener('pointerdown', (e) => {
      if (lernAn() || gesperrtP(o.nr)) return;
      if (e.button !== undefined && e.button !== 0) return;
      if (st && jetzt() - st.t < STEHEN_MS) { e.preventDefault(); return; }   // a second finger on a control that is in use: no second gesture (a stuck one is dropped after STEHEN_MS)
      e.preventDefault();
      e0.focus?.();
      try { e0.setPointerCapture(e.pointerId); } catch { /* synthetic or lost pointer: the drag still works inside the element */ }
      besetzt.add(e.pointerId);
      st = { x: e.clientX, y: e.clientY, id: e.pointerId, t0: jetzt(), t: jetzt(), sx: e.clientX, sy: e.clientY };
      o.beiStart?.(e);
      roh = k[o.nr];
      halte(o.nr, true);
    });
    e0.addEventListener('pointermove', (e) => {
      if (!st || fremder(st, e)) return;
      if (o.zeichne && !e.shiftKey && !fein()) {   // a drawn row: the pointer's place is the value (shift drags the grabbed one finely)
        o.zeichne(e);
        st = { ...st, x: e.clientX, y: e.clientY, t: jetzt() };
        roh = k[o.nr];
        return;
      }
      const dz = o.achse === 'y' ? st.y - e.clientY : e.clientX - st.x;
      st = { ...st, x: e.clientX, y: e.clientY, t: jetzt() };
      roh += dz / (o.px() * (e.shiftKey || fein() ? REGLER_FEIN : 1));
      setze(o.nr, roh);
    });
    const ende = (e, hoch) => {
      if (!st || fremder(st, e)) return;
      const hin = st;
      st = null; besetzt.delete(hin.id); halte(o.nr, false);
      if (hoch && doppelterTipp(hin, e)) setze(o.nr, o.vorgabe());
      fertig();
    };
    e0.addEventListener('pointerup', (e) => ende(e, true));
    e0.addEventListener('pointercancel', (e) => ende(e, false));
    e0.addEventListener('lostpointercapture', (e) => ende(e, false));
    e0.addEventListener('dblclick', () => { setze(o.nr, o.vorgabe()); fertig(); });
    e0.addEventListener('keyup', (e) => { if (tastenSchritt(e.key, false)) fertig(); });   // only a key the panel handles ends a key gesture
    e0.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = -Math.sign(e.deltaY || e.deltaX);
      if (r) { setze(o.nr, k[o.nr] + r * (e.shiftKey ? 0.001 : 0.01)); radFertig(); }
    }, { passive: false });
    e0.addEventListener('keydown', (e) => {
      const t = tastenSchritt(e.key, e.shiftKey);
      if (!t) return;
      e.preventDefault();
      setze(o.nr, t.auf ?? k[o.nr] + t.schritt);
    });
  }
  const beschrifte = (zelle, c) => { if (c.label) { const n = el('span', 'fp-name', c.label); n.setAttribute('title', c.label); namenVon.set(zelle, n); zelle.append(n); } };
  const glyphe = (id, text) => {   // a waveform or filter glyph: stroke-only path in the 24 x 12 box of panel_glyphen.js
    const g = el('svg', 'fp-glyphe', undefined, true), p = el('path', null, undefined, true);
    g.setAttribute('viewBox', '0 0 24 12');
    g.setAttribute('role', 'img');
    g.setAttribute('aria-label', text);
    p.setAttribute('d', GLYPHEN_PFAD[id]);
    g.append(p);
    return g;
  };
  const aria = (e0, c, nr) => {
    e0.setAttribute('aria-label', c.label ?? c.id);
    e0.setAttribute('aria-valuemin', '0');
    e0.setAttribute('aria-valuemax', '1');
    zeiger.push(() => {
      e0.setAttribute('aria-valuenow', k[nr].toFixed(3));
      e0.setAttribute('aria-valuetext', wertText(c, nr, k[nr], regler, parameter));
    });
  };

  // Learn mode on one control: a click (no movement) arms learning for the control's path, a right click forgets the assignment.
  const lernHaken = (e0, c) => {   // e0 is the whole cell (.fp-zelle): its label and gaps are targets too; events of the control bubble up to it
    const nr = parameterVon(c)[0];
    if (nr === undefined) return;
    const pfad = () => adapter.lernPfad?.(nr);
    let st = null;
    e0.addEventListener('pointerdown', (e) => { st = lernAn() && (e.button === undefined || e.button === 0) ? { x: e.clientX, y: e.clientY } : null; });
    e0.addEventListener('pointermove', (e) => { if (st && Math.hypot(e.clientX - st.x, e.clientY - st.y) > 3) st = null; });
    e0.addEventListener('pointercancel', () => { st = null; });
    e0.addEventListener('pointerup', () => {
      if (!st) return;
      st = null;
      const p = lernAn() ? pfad() : null;
      if (p) opt.beiLernen(p);
    });
    e0.addEventListener('contextmenu', (e) => {
      if (!lernAn()) return;
      e.preventDefault();
      const p = pfad();
      if (p) opt.beiVergessen?.(p);
    });
  };

  // Scale of a knob, drawn outside the arc: `ticks` evenly spaced marks with the formatted range ends below the two end marks,
  // or `labels` (discrete knob): one mark and one text per step.
  const skala = (c, nr, sc) => {
    const g = el('g', 'fp-skala', undefined, true);
    const n = sc.labels ? sc.labels.length : sc.ticks;
    const marke = (i) => {
      const w = knobWinkel(n <= 1 ? 0 : i / (n - 1));
      const t = el('line', i === 0 || i === n - 1 ? 'fp-tick fp-tick-ende' : 'fp-tick', undefined, true);
      const [x0, y0] = punkt(32, 32, 29.5, w), [x1, y1] = punkt(32, 32, i === 0 || i === n - 1 ? 34.5 : 33, w);
      t.setAttribute('x1', x0.toFixed(2)); t.setAttribute('y1', y0.toFixed(2)); t.setAttribute('x2', x1.toFixed(2)); t.setAttribute('y2', y1.toFixed(2));
      g.append(t);
      return w;
    };
    const text = (w, s, r, anker, xFest, dy = 0) => {
      const t = el('text', 'fp-skalatext', s, true), [x0, y] = punkt(32, 32, r, w), x = xFest ?? x0, unten = y > 48 ? 2.5 : 0;   // a text under the lower end marks hangs below them, the mark does not cross its first letters
      t.setAttribute('x', x.toFixed(2)); t.setAttribute('y', (y + 2.5 + unten + dy).toFixed(2)); t.setAttribute('text-anchor', anker ?? (Math.abs(x - 32) < 4 ? 'middle' : x < 32 ? 'end' : 'start'));
      g.append(t);
    };
    for (let i = 0; i < n; i++) {
      const w = marke(i);
      if (sc.labels) text(w, sc.labels[i], 38);
    }
    if (!sc.labels) {   // range ends under the lower end marks of the sweep
      // The two ends hang INWARD from the edges of the knob drawing (viewBox x -14 to 78, drawn 1:1): the left one starts at x -6, the right one ends at x 70. A label never
      // reaches into the neighbouring cell (the columns are at least 84 wide), and the shared unit is written once (bereichTexte), so the pair fits under one knob.
      const [lo, hi] = bereichTexte(wertText(c, nr, 0, regler, parameter), wertText(c, nr, 1, regler, parameter));
      const zwei = lo.length + hi.length > 15;   // a pair wider than the 76 units between the anchors (about 4.4 units a character) goes on two rows
      text(knobWinkel(0), lo, 40, 'start', -6);
      text(knobWinkel(1), hi, 40, 'end', 70, zwei ? 9 : 0);
    }
    return g;
  };

  // ---- drawn displays (huelle, lfoform, filterkurve): geometry in panel_curves.js, values read like the knob readouts ----
  const K_B = 160, K_H = 56, K_RAND = 3;   // viewBox of a drawing and the padding around its curve
  const pfadVon = (p) => p.map(([x, y], i) => `${i ? 'L' : 'M'}${(x + K_RAND).toFixed(1)} ${(y + K_RAND).toFixed(1)}`).join('');
  /** Real value of a display input: a number is a fixed stage; a control id is read like its knob readout (device parameter table, else the graph's range). */
  const nrVon = (ref) => { const q = alle.find((x) => x.id === ref); return q ? parameterVon(q)[0] : undefined; };
  const echterWert = (ref, rolle, werte = k) => {
    if (typeof ref === 'number') return ref;
    const q = alle.find((x) => x.id === ref), nr = nrVon(ref), kk = nr === undefined ? 0.5 : werte[nr];
    const b = bereichVon(regler, nr);
    let w;
    if (parameter?.[nr]) w = anzeigeWert(parameter[nr], kk);
    else if (b) w = skaliere(kk, b);
    else w = rolle === 'zeit' ? 0.01 * 1000 ** kk : rolle === 'hz' ? 20 * 1000 ** kk : kk;   // no range known: a plausible span over the travel
    if (rolle === 'zeit' && (q?.unit === 'ms' || q?.format === 'ms')) w /= 1000;
    if (rolle === 'zeit') w = zeitInSekunden(w, q?.unit ?? parameter?.[nr]?.einheit);   // Surge's EG times are log2 seconds
    return w;
  };
  const kurve = (zelle, titel, label, hoehe = K_H) => {
    zelle.append(el('span', 'fp-name fp-kurventitel', label ?? titel));
    const svg = el('svg', hoehe === K_H ? 'fp-kurve' : 'fp-kurve fp-kurve-hoch', undefined, true);
    svg.setAttribute('viewBox', `0 0 ${K_B} ${hoehe}`);
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', titel);
    const flaeche = el('path', 'fp-kurve-flaeche', undefined, true), linie = el('path', 'fp-kurve-linie', undefined, true);
    svg.append(flaeche, linie);
    zelle.append(svg);
    return { svg, linie, flaeche };
  };
  // The second curve of a display, over the set one: `refs` = the control ids it is drawn from, pfad(werte) = the path data for those positions.
  const modKurve = (svg, refs, pfad) => {
    if (!modSchleife) return;
    const linie = el('path', 'fp-kurve-mod', undefined, true);
    svg.append(linie);
    modBilder.push({ nrs: refs.map(nrVon).filter((n) => n !== undefined), stand: '', zeichne: (w) => linie.setAttribute('d', w ? pfad(w) : '') });
  };
  const aufraeumen = [];       // what zerstoere() lets go of (a running wheel gesture of the patch field)
  let offen = passtOffen(host, opt.breit);   // every page lies open (a wide host), else the pages are tabs
  const breit = !!opt.breit || (offen && (panel.pages ?? []).length > 1);   // modules side by side
  const alleSeiteId = (panel.pages ?? []).find((p) => p.all === true && breit)?.id ?? null;   // the page that shows every section (only in a wide host)
  let seite;                   // the page in front (id)
  const zellenVonId = new Map(), titelVon = new Map(), namenVon = new Map();   // control id -> cell, section id -> title element, cell -> its label element (jacks go there)
  let matrixKabel = null;      // set by the matrix control: (aufbau) => void, called once the plate stands; kabelSeite() follows the page
  let kabelSeite = () => {};
  let beobachter = null;
  const bauer = bauerBauen({   // the control builders live in panel_bauer.js; what they assign here goes through the setters
    d, opt, host, regler, adapter, parameter, k, alle, zeiger, el, jetzt, lernAn, modKnoepfe, modMarken, modKurve, modSchleife, zeige, gesperrtP, setze, fertig, halte, besetzt, fein, fremder, tippErkennung, ziehbar, beschrifte, glyphe, aria, lernHaken, skala, K_B, K_H, K_RAND, pfadVon, echterWert, kurve, aufraeumen, alleSeiteId, zellenVonId, titelVon, namenVon, parameterVon, SKALA_STRICHE, bogenPfad, KNOB_START, KNOB_BOGEN, knobWinkel, punkt, wertText, vorgabeK, schalterAn, STEHEN_MS, REGLER_FEIN, TIPP_PX, vorgabeXY, tastenSchritt, HEBEL_GRENZEN, hebelWeg, hebelBereich, WIE_BEI_REGLERN, feldZone, STIFT_N, stiftWert, stiftSatz, stiftGroesse, STIFT_ZIEH_PX, stiftRunde, STIFT_KLICK, STIFT_RAD, RAD_MS, KABEL_FARBEN,
    seite: () => seite, setzeMatrixKabel: (f) => { matrixKabel = f; }, setzeKabelSeite: (f) => { kabelSeite = f; }, kabelSeite: () => kabelSeite(), strokes: strokeGroups(setze),
    kabelSchluessel: `cdj.panel.kabel.${panel.geraet?.graph ?? panel.title ?? ''}`,   // localStorage key of the CABLES toggle, one per device
  });

  host.replaceChildren();
  platte = el('div', 'frontplatte');
  if (AKZENTE.includes(panel.akzent)) platte.dataset.akzent = panel.akzent;   // whitelist: the colour comes from panel.css tokens, never from the file
  const kopf = el('div', 'fp-kopf');
  const graph = panel.geraet?.graph, titel = el('b', 'fp-titel', knownTitle(graph) ?? panel.title ?? graph ?? '');
  if (graph) titel.title = deviceTip(graph);
  kopf.append(titel);
  if (opt.umschalter) {
    const u = el('button', 'fp-umschalter tb tb-klein', opt.umschalter.text);
    u.type = 'button';
    u.addEventListener('click', opt.umschalter.beiKlick);
    kopf.append(u);
  }
  platte.append(kopf);
  if (opt.kopf) { const kz = el('div', 'fp-kopfpresets'); platte.append(kz); opt.kopf(kz, { lernen: kannLernen }); }   // the preset header (public/panel_kopf.js) above the sections
  const koerper = el('div', 'fp-koerper');
  const modulMode = !!panel.layout?.rows;
  const holdNotes = [];   // [{ note, cells }]: learning a held switch says where a pad that sends notes goes
  const baueSektion = (s) => {
    const sek = el('section', modulMode ? 'fp-sektion fp-modul' : 'fp-sektion');
    sek.dataset.sektion = s.id;
    if (s.title) { const t = el('h4', modulMode ? 'fp-sektionstitel fp-modultitel' : 'fp-sektionstitel', s.title); titelVon.set(s.id, t); sek.append(t); }
    const gitter = el('div', 'fp-gitter');
    gitter.style.setProperty('--spalten', String(s.cols ?? Math.min(4, s.controls.length)));
    if (modulMode) sek.style.setProperty('--spalten', String(s.cols ?? Math.min(4, s.controls.length)));   // the row sizes its modules by this
    const grid = s.stepgrid ? stepGrid({ d, opt, el, k, zeiger, setze, fertig, lernAn, lernHaken, parameterVon, alle, aufraeumen }, s, gitter) : null;   // panel_steps.js
    if (grid) sek.classList.add('fp-stepsektion');
    for (const c of s.controls) {
      const zelle = el('div', 'fp-zelle');
      zelle.dataset.typ = c.type;
      zelle.dataset.id = c.id;
      zellenVonId.set(c.id, zelle);
      if (parameterVon(c)[0] !== undefined) zelle.dataset.param = parameterVon(c)[0];   // the device window marks the cell of a knob a controller drives (device_window.js)
      if (c.span) zelle.style.gridColumn = `span ${c.span}`;
      if (c.type === 'matrix') sek.classList.add('fp-matrixsektion');   // the section takes the room of the field (panel.css)
      if (c.draw) sek.classList.add('fp-drawsektion');   // a row of bars stands side by side in narrow columns (panel.css)
      (grid ?? bauer)[c.type]?.(c, zelle);
      const lernNr = parameterVon(c)[0];
      if (kannLernen && lernNr !== undefined) markiert.push({ zelle, nr: lernNr });
      if (parameterVon(c).length) sperrZellen.push({ zelle, nrs: parameterVon(c) });
      if (c.wirkt) wirkZellen.set(c.id, zelle);
      gitter.append(zelle);
    }
    sek.append(gitter);
    grid?.finish(sek);
    if (kannLernen && s.controls.some((c) => c.hold)) {
      const note = el('p', 'fp-holdnote', 'Move a button now. A pad that sends notes is not caught here: assign it in CONTROLLERS (click the pad, pick this hold).');
      note.hidden = true;
      sek.append(note);
      holdNotes.push({ note, cells: s.controls.filter((c) => c.hold).map((c) => zellenVonId.get(c.id)) });
    }
    return sek;
  };
  const sektionen = new Map(panel.sections.map((s) => [s.id, baueSektion(s)]));   // built once; rows only place them
  const seiten = (panel.pages ?? []).filter((p) => !p.all || breit);   // the page that shows everything only where there is room for it
  const plan = seitenPlan(panel, seiten);
  const { reihen, gruppen } = ordneSektionen({ panel, plan, sektionen, koerper, el, beiKopf: (id) => zeigeSeite(id, true) });
  const marken = baueSprungmarken({ seiten, el, beiKlick: (id) => zeigeSeite(id, true) });
  seite = seiten[0]?.id;
  const stelle = () => {
    platte.classList.toggle('fp-offen', offen && seiten.length > 1);
    platte.classList.toggle('fp-eng', offen && seiten.length > 1);
    stelleSeite({ id: seite, offen, seiten, alleSeiteId, plan, sektionen, reihen, gruppen, tabs: marken.tabs, platte });
    kabelSeite();
  };
  /** Chooses page `id`; `springen`: bring its group into sight (a jump mark or a controller, not the build). */
  function zeigeSeite(id, springen = true) {
    if (!seiten.some((p) => p.id === id)) return;
    seite = id;
    stelle();
    try { opt.beiSeite?.(id); } catch { /* the listener's business */ }   // the page in front, also the first one (a controller that follows takes the mapping of the page)
    if (offen && springen) sprungZiel(id, { gruppen, sektionen, plan })?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }
  if (marken.el) { platte.append(marken.el); zeigeSeite(seite, false); }
  if (breit) platte.classList.add('fp-breit');
  if (seiten.length > 1) platte.classList.add('fp-mit-seiten');   // a floating window gives such a plate the width of the screen (dock/dock.css)
  if (modulMode) platte.classList.add('fp-mit-reihen');
  platte.append(koerper);
  host.append(platte);
  matrixKabel?.({ platte, sektionen });   // jacks and the cable overlay of the patch field, now that every section and control stands
  kabelSeite();
  const neuMessen = () => {
    if (!seiten.length || !(host.clientWidth > 0) || passtOffen(host, opt.breit) === offen) return;
    offen = !offen;
    stelle();
  };
  neuMessen();   // a host that takes its width from the plate (a floating window) knows it only now
  const Beobachter = opt.beobachter ?? d.defaultView?.ResizeObserver;
  if (Beobachter && seiten.length) {
    beobachter = new Beobachter(neuMessen);
    beobachter.observe(host);
  }
  const markiere = () => {
    platte.classList.toggle('fp-lernmodus', lernAn());
    for (const m of markiert) {
      const p = adapter.lernPfad(m.nr);
      m.zelle.classList.toggle('fp-gelernt', lern.gelernt.has(p));
      m.zelle.classList.toggle('fp-wartet', lern.wartet !== null && lern.wartet === p);
    }
    for (const h of holdNotes) h.note.hidden = !h.cells.some((z) => z.classList.contains('fp-wartet'));
  };
  markiere();
  zeige();

  return {
    /** erzwingen: also takes the value of a control that was moved a moment ago (a refused write must not leave a stale display); a control under the hand keeps its place. */
    aktualisiere(erzwingen = false) {
      const t = jetzt();
      for (const n of Object.keys(k)) {
        const lock = gesperrt[n] ?? 0;
        if (lock === Infinity || (!erzwingen && !gesperrtP(n) && lock > t)) continue;   // a blocked parameter shows the adapter's value at once (the macro moves it)
        const v = adapter.get(n);
        if (typeof v === 'number' && Number.isFinite(v)) k[n] = klemme01(v);
      }
      zeige();
    },
    werte() { return { ...k }; },
    /** Chooses page `id` (pages of the panel file): open, its group is marked and brought into sight; narrow, only its modules show. An unknown id changes nothing. */
    zeigeSeite,
    /** Whether a controller program of another page must leave the panel alone: a narrow view on the page with `all` (the Cabinet) would hide modules. Open, the program moves the mark. */
    zeigtAlles: () => !offen && alleSeiteId !== null && seite === alleSeiteId,
    /** stand = {an?, wartet, gelernt}: re-marks the controls without rebuilding; an absent `an` keeps the mode. */
    setzeLernen(stand) {
      lern = { an: stand?.an ?? lern.an, wartet: stand?.wartet ?? null, gelernt: stand?.gelernt ?? new Set() };
      markiere();
    },
    zerstoere() {
      beobachter?.disconnect?.();
      modSchleife?.aus();
      for (const f of aufraeumen.splice(0)) f();
      if (radTimer !== null) { clearTimeout(radTimer); radTimer = null; fertig(); }
      for (const [t, f] of [['pointerdown', hostRunter], ['pointermove', hostBewegt], ['pointerup', hostHoch], ['pointercancel', hostHoch], ['lostpointercapture', hostHoch]]) host.removeEventListener?.(t, f);
      d.removeEventListener?.('visibilitychange', fensterAus); fenster.removeEventListener?.('blur', alleVergessen); ruhend.clear();
      host.replaceChildren();
    },
  };
}
