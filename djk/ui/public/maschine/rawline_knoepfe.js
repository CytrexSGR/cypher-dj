// RAWLINE housing, the knobs: the knob table of the voice (rawline_table.js, compared with KNOEPFE in rawline_vorgaben.py by a test that runs the Python
// file), the
// maths between a knob position 0..1 and its value, the text a knob shows, and the knob field (`baueKnopfFeld`) that draws groups of knobs and selectors
// and writes them. Every page of the housing (VOICE, and STACK/BANDS of the later task) takes its knobs from here.
// A knob position is what the voice reads from `regler` (0..1): linear over lo..hi, or logarithmic where the row says so; a stepped row of n stages sits on
// the positions i/(n-1) and the stage value is lo + i. The panel names are our own English names (spec 2.7), the cell kit `regler` holds positions.
import { el } from '../page_state.js';
import { knopf } from '../session/strip.js';
import { gesteEnde } from './write.js';
import { RW_KNOEPFE } from './rawline_table.js';

/** The knob table of the voice: [nr, id, panel name, lo, hi, log, default, latched, stages]; the data lives in rawline_table.js. Knob 31 stays free. */
export { RW_KNOEPFE };

/** The names of the stages of the stepped knobs, by knob number. */
export const RW_OPTIONEN = {
  1: ['Saw', 'Pulse', 'Saw drift', 'Pulse drift'],
  11: ['Diode', 'Ladder'],
  25: ['Off', 'On'],
  26: ['Off', 'On'],
  27: ['Free', 'Retrig'],
  28: ['1/32', '1/16T', '1/16', '1/8T', '1/16.', '1/8', '1/4T', '1/8.', '1/4', '1/4.', '1/2', '1/1'],
  41: ['Sine', 'Tri', 'Saw', 'Square', 'S&H', 'Duck', 'Duck soft', 'Chop 4', 'Chop 4 fall', 'Curve'],
  42: ['Off', 'On'],
  43: ['Free', 'Retrig', 'Free mirror', 'Retrig mirror'],
  44: ['Off', 'Cutoff', 'Pitch', 'Wave', 'Resonance', 'Volume', 'Band drive', 'Echo mix'],
  48: ['Sine', 'Tri', 'Saw', 'Square', 'S&H', 'Duck', 'Duck soft', 'Chop 4', 'Chop 4 fall', 'Curve'],
  49: ['Off', 'On'],
  50: ['Free', 'Retrig', 'Free mirror', 'Retrig mirror'],
  51: ['Off', 'Cutoff', 'Pitch', 'Wave', 'Resonance', 'Volume', 'Band drive', 'Mod 1 depth'],
  64: ['Off', 'Low', 'Mid', 'High'],
};

const ZEILEN = new Map(RW_KNOEPFE.map((r) => [r[0], r]));
/** The row of knob `nr`, or null (knob 31 and unknown numbers). */
export const zeile = (nr) => ZEILEN.get(nr) ?? null;
const klemme = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

// units of the knob values by id; every other knob shows a percentage of its value
const SEKUNDEN = new Set(['decay', 'env_attack', 'accent_decay', 'slide_time', 'amp_attack', 'amp_decay', 'amp_release']);
const HERTZ = new Set(['echo_low_cut', 'echo_high_cut', 'split_low', 'split_high', 'mod1_rate', 'mod2_rate']);
const DEZIBEL = new Set(['treble', 'band_input', 'low_drive', 'mid_drive', 'high_drive', 'low_gain', 'mid_gain', 'high_gain']);
const HALBTON = new Set(['transpose', 'layer_tune']);

/** Number of stages of a stepped row (0 = continuous). */
export const stufenZahl = (z) => z[8];
/** A knob of `n` stages sits on the positions i / (n - 1). */
export const stufeVon = (pos, n) => Math.round(klemme(Number.isFinite(pos) ? pos : 0, 0, 1) * (n - 1));
export const stufenPos = (i, n) => (n <= 1 ? 0 : klemme(i, 0, n - 1) / (n - 1));

/** The knob options of the value arc: bipolar rows (range across zero: Transpose, Pan, Treble, ...) draw it from the middle, the others from the minimum. */
export const bogenOpt = (z) => ({ bogen: true, mitte: z[3] < 0 && z[4] > 0 ? positionVon(z, 0) : null });

/** The value (in the unit of the knob) at a knob position. */
export function wertVon(z, pos) {
  const [, , , lo, hi, log, , , n] = z, p = klemme(Number.isFinite(pos) ? pos : 0, 0, 1);
  if (n > 0) return Math.round(lo + stufeVon(p, n) / (n - 1) * (hi - lo));
  return log ? lo * (hi / lo) ** p : lo + p * (hi - lo);
}
/** The knob position of a value (clamped into the range). */
export function positionVon(z, wert) {
  const [, , , lo, hi, log] = z, w = klemme(Number(wert), lo, hi);
  return klemme(log ? Math.log(w / lo) / Math.log(hi / lo) : (w - lo) / (hi - lo), 0, 1);
}
/** The knob position of the default of a row. */
export const vorgabePos = (z) => positionVon(z, z[6]);

const vorzeichen = (z, v, text) => (z[3] < 0 && v > 0 ? `+${text}` : text);
function sekundenText(v) {
  if (v < 0.01) return `${(v * 1000).toFixed(1)} ms`;
  return v < 1 ? `${Math.round(v * 1000)} ms` : `${v.toFixed(2)} s`;
}
function hertzText(v) {
  if (v >= 1000) return `${(v / 1000).toFixed(1)} kHz`;
  return v >= 10 ? `${Math.round(v)} Hz` : `${v.toFixed(2)} Hz`;
}
/** What a knob shows at a position: the stage name, or the value with its unit. */
export function wertText(z, pos) {
  const v = wertVon(z, pos), id = z[1], n = stufenZahl(z);
  const optionen = RW_OPTIONEN[z[0]];
  if (n > 0 && optionen) return String(optionen[stufeVon(pos, n)] ?? v);
  if (SEKUNDEN.has(id)) return sekundenText(v);
  if (HERTZ.has(id)) return hertzText(v);
  if (DEZIBEL.has(id)) return vorzeichen(z, v, `${Math.round(v * 10) / 10} dB`);
  if (HALBTON.has(id)) return vorzeichen(z, v, `${Math.round(v * 10) / 10} st`);
  if (id === 'layer_detune') return vorzeichen(z, v, `${Math.round(v)} ct`);
  if (id === 'unison_voices') return String(v);
  if (id === 'pan') return Math.abs(v) < 0.005 ? 'C' : `${v < 0 ? 'L' : 'R'}${Math.round(Math.abs(v) * 100)}`;
  return `${Math.round(v * 100)} %`;
}

const zahl = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * The knob field of a housing. `o`: { ctx, w (the cell writer of lowline.js), spur0() -> the track stand, sperren(nr) -> number of lock points of the
 * knob in the cell }. Returns { gruppe(nummern, opt?) -> element, zeichne(), schreibe(nr, pos) -> Promise,
 * schreibeMehrere({ nr: pos }) -> Promise (one write), wert(nr) -> position | null, hand(nr, pos) }.
 * `gruppe` builds one row of knob boxes (`.rw-knopf-box[data-regler=k<nr>]`: name, knob or selector, value text); a knob goes live while it is turned
 * (`ctx.live('k<nr>', position, 1)`) and the cell kit is written once when the gesture ends; a selector writes its position i/(n-1) at once.
 * The value shown is the hand's, then the sounding one (stand `werte`), then the cell kit, then the default.
 */
export function baueKnopfFeld(o) {
  const { ctx, w } = o;
  let flug = 0;   // knob writes in flight: the hand value stays until the write is answered
  const lokalWerte = {}, schmutzig = new Set(), knoepfe = {};   // knoepfe[param] = [{ z, box, wert, k?, wahl?, schalter? }]
  const spur0 = () => o.spur0?.() ?? null;
  const zelleJetzt = () => w.zelle();
  const wert = (nr) => zahl(lokalWerte[`k${nr}`]) ?? zahl(spur0()?.werte?.[`k${nr}`]) ?? zahl(zelleJetzt()?.regler?.[`k${nr}`]);
  /** Writes several knobs at once: `werte` = { nr: position }. ONE cell write, so ONE undo step of the project (GENERATE, INIT, band UNDO and REDO). */
  function schreibeMehrere(werte) {
    const neu = Object.fromEntries(Object.entries(werte).map(([nr, pos]) => [`k${nr}`, pos]));
    const alt = zelleJetzt() ?? w.neueZelle();
    for (const param of Object.keys(neu)) schmutzig.delete(param);
    flug++;
    return w.schreibe({ ...alt, regler: { ...(alt.regler ?? {}), ...neu } }).then((r) => {
      flug--;
      if (!r?.ok) for (const k of Object.keys(lokalWerte)) delete lokalWerte[k];
      zeichne();   // the hand value is dropped here (not while dirty, held or in flight): the knob shows what sounds again
      return r;
    });
  }
  const schreibe = (nr, pos) => schreibeMehrere({ [nr]: pos });
  // the readout under the knob and for assistive technology: the knob position runs 0..1 (aria-valuenow of strip.js), its text is the real value
  const zeigeWert = (e, text) => { e.wert.textContent = text; e.k?.knoten.setAttribute('aria-valuetext', text); };
  function beiKnopf(z, v) {
    const param = `k${z[0]}`;
    lokalWerte[param] = v; schmutzig.add(param);
    for (const e of knoepfe[param] ?? []) zeigeWert(e, wertText(z, v));
    ctx.live?.(param, v, 1);
  }
  function box(z, opt) {
    const nr = z[0], param = `k${nr}`, n = stufenZahl(z), optionen = RW_OPTIONEN[nr];
    const b = el('div', `rw-knopf-box${opt.gross ? ' rw-gross' : ''}`); b.dataset.regler = param;
    const name = el('span', 'rw-knopf-name', opt.name ?? z[2]), anzeige = el('span', 'rw-wert', '');
    const e = { z, box: b, wert: anzeige };
    if (nr === 25 || nr === 26) {
      // the accent and slide switches are led by the steps: a display, not a hand control
      b.classList.add('rw-schalter-box');
      e.schalter = el('span', 'rw-schalter', 'OFF');
      e.schalter.title = 'Set per step in the step grid; this shows what the pattern leads';
      b.append(name, e.schalter);
    } else if (optionen && n > 0) {
      b.classList.add('rw-selector');
      const wahl = el('select', 'rw-wahl'); wahl.title = z[2];
      optionen.forEach((t, i) => { const op = el('option', '', String(t)); op.setAttribute('value', String(i)); wahl.append(op); });
      wahl.addEventListener('change', () => {
        const i = Number(wahl.value);
        if (!Number.isInteger(i) || i < 0 || i >= n) { zeichne(); return; }
        const v = stufenPos(i, n);
        lokalWerte[param] = v;
        ctx.live?.(param, v, 1);
        schreibe(nr, v);
      });
      e.wahl = wahl; b.append(wahl, name);   // the selector stands where the knob stands, its name below
    } else {
      b.classList.add('rw-knob');
      const neutral = vorgabePos(z);
      const k = knopf(wert(nr) ?? neutral, (v) => beiKnopf(z, v), { klasse: 'knopf rw-knopf', label: z[2], titel: z[2], min: 0, max: 1, neutral,
        rund: n ? 1e9 : 1000, schritt: n ? 1 / (n - 1) : 0.02, vonX: n ? (x) => stufenPos(stufeVon(x, n), n) : undefined, ...bogenOpt(z) });
      gesteEnde(k.knoten, () => { if (schmutzig.has(param)) schreibe(nr, lokalWerte[param]); });
      // the knob itself already ran beiKnopf(neutral) on a double click (lokalWerte, ctx.live); this writes the cell
      k.knoten.addEventListener('dblclick', () => schreibe(nr, neutral));
      k.knoten.setAttribute('aria-valuemin', '0'); k.knoten.setAttribute('aria-valuemax', '1');
      e.k = k; b.append(k.knoten, anzeige, name);   // like the strip of the instruments: arc knob, value with unit, name
    }
    (knoepfe[param] ??= []).push(e);
    return b;
  }
  /** One row of knobs: `nummern` are knob numbers, `opt.klasse` an extra class, `opt.namen` { nr: label } overrides panel names. */
  function gruppe(nummern, opt = {}) {
    const reihe = el('div', `rw-reihe-knoepfe${opt.klasse ? ` ${opt.klasse}` : ''}`);
    for (const nr of nummern) {
      const z = zeile(nr);
      if (z) reihe.append(box(z, { name: opt.namen?.[nr], gross: opt.gross?.includes(nr) }));
    }
    return reihe;
  }
  function zeichne() {
    for (const [param, liste] of Object.entries(knoepfe)) {
      const nr = Number(param.slice(1)), sp = o.sperren?.(nr) ?? 0;
      for (const e of liste) {
        const { z } = e;
        if (flug === 0 && !schmutzig.has(param) && !e.k?.gegriffen()) delete lokalWerte[param];
        const v = wert(nr) ?? vorgabePos(z);
        e.box.classList.toggle('lock', sp > 0);
        e.box.title = sp > 0 ? `${z[2]}: lock, the pattern leads this knob on ${sp} step${sp === 1 ? '' : 's'}` : z[2];
        if (e.wahl) { const i = String(stufeVon(v, stufenZahl(z))); if (e.wahl.value !== i) e.wahl.value = i; }
        else if (e.schalter) { const an = sp > 0; e.schalter.textContent = an ? 'ON' : 'OFF'; e.schalter.classList.toggle('an', an); }
        else {
          if (!e.k.gegriffen()) e.k.setze(v);
          zeigeWert(e, wertText(z, v));
        }
      }
    }
  }
  /** Show `pos` as the hand value of knob `nr` until its write is answered (a switch that writes the knob itself, e.g. ECHO). */
  const hand = (nr, pos) => { lokalWerte[`k${nr}`] = pos; };
  return { gruppe, zeichne, schreibe, schreibeMehrere, wert, hand };
}
