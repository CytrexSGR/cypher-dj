// RAWLINE housing, shared knob helpers of the STACK and BANDS pages: the object view of the knob table of rawline_knoepfe.js (the ONE table, compared with
// rawline_vorgaben.py by machine_rawline_page.test.mjs), position <-> value laws, readout texts and the knob widget.
// A knob position is what the graph reads: 0..1; a stepped knob of n stages sits at i/(n-1). Values are in the unit of the row (Hz, s, dB, ...).
// Page context (what a page needs from the housing shell, all positions 0..1):
//   { wert(nr) -> position | null   the value that sounds (or null: the default shows),
//     live(nr, pos)                  while a knob is turned (the sound follows, nothing is written),
//     schreibe({ [nr]: pos }) -> Promise<{ok}>   one write for the gesture (one cell write),
//     baenderPegel?() -> [p1, p2, p3] | null    linear band levels 0..1 of the `dreiband` outputs, when a route delivers them }
import { el } from '../page_state.js';
import { knopf } from '../session/strip.js';
import { gesteEnde } from './write.js';
import * as K from './rawline_knoepfe.js';

// ONE knob table for the whole housing: rawline_knoepfe.js (RW_KNOEPFE, compared with rawline_vorgaben.py by a test). This page view keeps the object
// form of a row ({ nr, id, name, lo, hi, log, vorgabe, stufen }) and the maths by knob number; knob 31 stays unused.
export const RAWLINE_KNOEPFE = K.RW_KNOEPFE.map(([nr, id, name, lo, hi, log, vorgabe, , stufen]) =>
  ({ nr, id, name, lo, hi, log: log === 1, vorgabe, stufen }));
export const RAWLINE_K = Object.fromEntries(RAWLINE_KNOEPFE.map((k) => [k.nr, k]));

// names of the stages of the stepped knobs (the table of rawline_knoepfe.js)
export const RAWLINE_OPTIONEN = K.RW_OPTIONEN;
export const LFO_ZIELE = [K.RW_OPTIONEN[44], K.RW_OPTIONEN[51]];
// sync periods of the LFO rate knob in beats, 1/32 .. 4 bars (the same knob position runs through them)
export const LFO_SYNC_BEATS = [0.125, 0.25, 0.5, 1, 2, 4, 8, 16];
const SYNC_NAMEN = ['1/32', '1/16', '1/8', '1/4', '1/2', '1 bar', '2 bars', '4 bars'];

const klemme = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
export const klemme01 = (x) => (Number.isFinite(x) ? klemme(x, 0, 1) : 0);

/** The position 0..1 of a value of knob `nr` (a stepped knob: the stage index of the value). */
export const positionVon = (nr, wert) => K.positionVon(K.zeile(nr), wert);
/** The value of knob `nr` at position `pos` (a stepped knob: an integer stage). */
export const wertVon = (nr, pos) => K.wertVon(K.zeile(nr), pos);
export const vorgabePos = (nr) => K.vorgabePos(K.zeile(nr));
/** The stage index of a stepped knob at position `pos`, the position of stage `i`. */
export const stufeVon = (pos, n) => Math.round(klemme01(pos) * (n - 1));
export const stufenPos = (i, n) => (n <= 1 ? 0 : klemme(i, 0, n - 1) / (n - 1));

const hzText = (hz) => (hz >= 1000 ? `${(hz / 1000).toFixed(hz >= 10000 ? 1 : 2)} kHz` : `${Math.round(hz)} Hz`);
const sText = (s) => (s < 0.1 ? `${(s * 1000).toFixed(s < 0.001 ? 2 : 1)} ms` : s < 1 ? `${Math.round(s * 1000)} ms` : `${s.toFixed(2)} s`);
const dbText = (db) => `${db >= 0 ? '+' : ''}${db.toFixed(1)} dB`;

/** The readout of knob `nr` at `pos`; `sync` = the LFO sync switch of that LFO is on (the rate shows a division then). */
export function wertText(nr, pos, sync = false) {
  const k = RAWLINE_K[nr], opt = RAWLINE_OPTIONEN[nr], w = wertVon(nr, pos);
  if (opt) return opt[stufeVon(pos, opt.length)];
  if ((nr === 38 || nr === 45) && sync) return SYNC_NAMEN[Math.round(klemme01(pos) * (SYNC_NAMEN.length - 1))];
  switch (k.id) {
    case 'transpose': case 'layer_tune': return `${w >= 0 ? '+' : ''}${Math.round(w)} st`;
    case 'layer_detune': return `${w >= 0 ? '+' : ''}${Math.round(w)} ct`;
    case 'unison_voices': return String(Math.round(w));
    case 'echo_low_cut': case 'echo_high_cut': case 'split_low': case 'split_high': case 'mod1_rate': case 'mod2_rate':
      return k.id.endsWith('rate') ? `${w.toFixed(2)} Hz` : hzText(w);
    case 'amp_attack': case 'amp_decay': case 'amp_release': return sText(w);
    case 'band_input': case 'low_drive': case 'mid_drive': case 'high_drive': case 'low_gain': case 'mid_gain': case 'high_gain': return dbText(w);
    case 'mod1_phase': case 'mod2_phase': return `${Math.round(w * 360)}°`;
    default: return w.toFixed(2);
  }
}

/** The ten LFO form stages and the wave of a form at phase `phi` (0..1) -> -1..1 (display only; S&H draws a fixed pattern). */
export const FORM_STUFEN = [0, 1, 2, 3, 4, 10, 11, 12, 13, 14];
const ZUFALL8 = [0.6, -0.4, 0.9, -0.8, 0.2, -0.1, 0.7, -0.6];
export function formWert(stufe, phi, spiegel = false) {
  const t = spiegel ? 1 - phi : phi, f = FORM_STUFEN[klemme(Math.round(stufe), 0, 9)], fr = (x) => x - Math.floor(x);
  switch (f) {
    case 0: return Math.sin(2 * Math.PI * t);
    case 1: return 1 - 4 * Math.abs(t - 0.5);
    case 2: return 2 * t - 1;
    case 3: return t < 0.5 ? 1 : -1;
    case 4: return ZUFALL8[Math.min(7, Math.floor(t * 8))];
    case 10: return t < 0.5 ? -1 + 2 * (1 - (1 - 2 * t) ** 2) : 1;
    case 11: {   // like duck, the onset is a half cosine over the first 2 % from +1 (no click) to the duck curve
      const d = t < 0.5 ? -1 + 2 * (1 - (1 - 2 * t) ** 2) : 1;
      return t < 0.02 ? d + (1 - d) * 0.5 * (1 + Math.cos(Math.PI * t / 0.02)) : d;
    }
    case 12: return fr(4 * t) < 0.5 ? 1 : -1;
    case 13: return 1 - 2 * fr(4 * t);
    default: return -1 + 2 * t * t;
  }
}

/**
 * One knob or selector of a page: `{ box, nr, zeichne() }`. `opt.klasse` is the box class. A selector of n stages writes i/(n-1); a stepped knob snaps to its
 * stages. While the knob is in the hand (or a write is in flight) the hand value stays; otherwise it follows `kontext.wert(nr)`.
 */
export function baueRegler(nr, kontext, opt = {}) {
  const k = RAWLINE_K[nr], optionen = RAWLINE_OPTIONEN[nr];
  const box = el('div', `rl-regler ${opt.klasse ?? ''}`.trim()); box.dataset.regler = `k${nr}`;
  const name = el('span', 'rl-name', opt.name ?? k.name), wert = el('span', 'rl-wert', '');
  const ring = el('span', 'rl-ring'); ring.hidden = true; ring.dataset.ring = '';
  let hand = null, flug = 0, syncJetzt = false;
  const aktuell = () => hand ?? kontext.wert(nr) ?? vorgabePos(nr);
  const schreibe = (pos) => { hand = pos; flug++; return Promise.resolve(kontext.schreibe({ [nr]: pos })).finally(() => { flug--; if (flug === 0) hand = null;
    e.zeichne(); }); };
  const e = { box, nr, ring, wert, zeichne: () => {}, setzeSync(an) { syncJetzt = an; e.zeichne(); } };
  if (optionen) {
    const n = optionen.length, wahl = el('select', 'rl-wahl'); wahl.title = k.name;
    optionen.forEach((o, i) => { const op = el('option', '', o); op.setAttribute('value', String(i)); wahl.append(op); });
    wahl.addEventListener('change', () => {
      const i = Number(wahl.value);
      if (!Number.isInteger(i) || i < 0 || i >= n) { e.zeichne(); return; }
      const p = stufenPos(i, n);
      hand = p; kontext.live?.(nr, p); schreibe(p);
    });
    box.append(wahl, name);
    e.wahl = wahl;
    e.zeichne = () => { const i = String(stufeVon(aktuell(), n)); if (wahl.value !== i) wahl.value = i; };
  } else {
    const n = k.stufen > 1 ? k.stufen : 0, neutral = vorgabePos(nr);
    const zeige = (v) => { const t = wertText(nr, v, syncJetzt); wert.textContent = t; kn?.knoten.setAttribute('aria-valuetext', t); };
    const beiKnopf = (v) => { hand = v; zeige(v); kontext.live?.(nr, v); };
    let kn = null;
    kn = knopf(aktuell(), beiKnopf, { klasse: 'knopf rl-knopf', label: opt.name ?? k.name, titel: opt.name ?? k.name, min: 0, max: 1, neutral,
      rund: n ? 1e9 : 1000, schritt: n ? 1 / (n - 1) : 0.02, vonX: n ? (x) => stufenPos(stufeVon(x, n), n) : undefined,
      ...K.bogenOpt(K.zeile(nr)) });
    kn.knoten.setAttribute('aria-valuemin', '0'); kn.knoten.setAttribute('aria-valuemax', '1');   // strip.js sets aria-valuenow as the position 0..1
    gesteEnde(kn.knoten, () => { if (hand !== null && flug === 0) schreibe(hand); });
    kn.knoten.addEventListener('dblclick', () => schreibe(neutral));   // strip.js already ran beiKnopf(neutral)
    box.append(kn.knoten, wert, name, ring);
    e.knopf = kn;
    e.zeichne = () => { const p = aktuell(); if (!kn.gegriffen()) kn.setze(p); zeige(p); };
  }
  return e;
}
