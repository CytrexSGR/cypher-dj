// The text of one knob value, ONE formatter for everything that prints a value outside the housing it belongs to (the Launch Control 3 and Launchkey display via
// GET /lernen `text`, ADR 048). It reads the description of the element on the panel (`format`, `unit`, options, scale labels, steps, and the optional `readout`).
//
// Without `readout` the text is panel.js `wertText`, the readout of the LOWLINE and TAKT housings and of every front panel (selector and scale labels as names,
// switch ON/OFF, the range of the graph through `format` and `unit`). With `readout` it is the style of the RAWLINE page that shows the knob (value_einheiten.js, the ONE
// definition that rawline_knoepfe.js and rawline_controls.js print with too). The builder of a voice writes `readout` (build_rawline.py); a test compares the strings of the
// formatter with the housing function of the page of every knob.
// A stepped knob with a `readout` snaps to its stages first, as the housing does (its value is an integer stage). Pure; the only import is the panel readout.
import { wertText as panelWertText, bereichVon } from './panel.js';
import { skaliere } from './panel_skala.js';
import { EINHEIT_ARTEN, einheitText, teilerName } from './value_einheiten.js';

export const READOUTS = EINHEIT_ARTEN;

/** The plain value of a knob at position k: linear or log over the range of the graph; a stepped element (`steps`) is the integer value of its stage. */
function wertVon(c, b, k) {
  const p = Number.isFinite(k) ? Math.min(1, Math.max(0, k)) : 0;
  const n = Number.isInteger(c.steps) && c.steps > 1 ? c.steps : 0;
  if (n) return Math.round(b.min + Math.round(p * (n - 1)) / (n - 1) * (b.max - b.min));
  return skaliere(p, b);
}

/**
 * The text of the value at position k (0..1) of control `c` (the panel control that binds `param`), `regler` = {"<knob nr>": {min, max, log}} of the graph.
 * `nachbar(param)` -> position 0..1 of another knob of the same device, or undefined: a rate knob (`readout: "rate"`, `sync` names its switch) shows a division name while
 * that switch is on, as the STACK page does; without a neighbour value it shows Hz.
 */
export function wertAlsText(c, param, k, regler, nachbar = null) {
  const b = bereichVon(regler, param);
  if (c?.type === 'knob' && READOUTS.includes(c.readout) && !c.scale?.labels?.length && b) {
    if (c.readout === 'rate' && typeof c.sync === 'string') {
      const s = nachbar?.(c.sync);
      if (Number.isFinite(s) && s >= 0.5) return teilerName(k);
    }
    return einheitText(c.readout, wertVon(c, b, k), b.min);
  }
  return panelWertText(c, param, k, regler, null);
}
