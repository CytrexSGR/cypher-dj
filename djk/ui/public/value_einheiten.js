// The unit styles of a printed knob value (ADR 048): ONE definition of how a value of a RAWLINE knob is written, for the voice page of the housing
// (rawline_knoepfe.js wertText), the STACK and BANDS pages (rawline_controls.js wertText) and for every place that prints a value outside the housing (value_text.js: the
// Launch Control 3 and Launchkey displays through GET /lernen `text`). Pure, no imports. `art` is the `readout` of a panel control.
//
// The voice page and the STACK/BANDS pages grew different styles (two decimals against one, "+12 st" against "12 st", degrees for a phase); the housing keeps both,
// so the panel names the style per knob: the first eight arts are the voice page, the last eight are the STACK/BANDS pages.
export const EINHEIT_ARTEN = ['percent', 'time', 'hz', 'db', 'st', 'ct', 'count', 'pan',
  'plain2', 'st_int', 'ct_int', 'hz_khz2', 'time_ms1', 'db_1dp', 'degrees', 'rate'];

/** The names of the sync divisions of an LFO rate knob, 1/32 .. 4 bars (the same knob position runs through them). */
export const SYNC_NAMEN = ['1/32', '1/16', '1/8', '1/4', '1/2', '1 bar', '2 bars', '4 bars'];
/** The division a rate knob at position `pos` (0..1) shows while its sync switch is on: eight equal zones, as the graph switches them. */
export const teilerName = (pos) => SYNC_NAMEN[Math.min(SYNC_NAMEN.length - 1, Math.floor(Math.min(1, Math.max(0, Number.isFinite(pos) ? pos : 0)) * SYNC_NAMEN.length))];

const vorzeichen = (min, v, text) => (min < 0 && v > 0 ? `+${text}` : text);
const plus = (v, text) => `${v >= 0 ? '+' : ''}${text}`;

export function sekundenText(v) {
  if (v < 0.01) return `${(v * 1000).toFixed(1)} ms`;
  return v < 1 ? `${Math.round(v * 1000)} ms` : `${v.toFixed(2)} s`;
}
export function hertzText(v) {
  if (v >= 1000) return `${(v / 1000).toFixed(1)} kHz`;
  return v >= 10 ? `${Math.round(v)} Hz` : `${v.toFixed(2)} Hz`;
}

/** The value `v` (in the unit of the knob) written in style `art`; `min` = the lower end of the range (the voice page signs only a knob that crosses zero). */
export function einheitText(art, v, min = 0) {
  switch (art) {
    case 'time': return sekundenText(v);
    case 'hz': return hertzText(v);
    case 'db': return vorzeichen(min, v, `${Math.round(v * 10) / 10} dB`);
    case 'st': return vorzeichen(min, v, `${Math.round(v * 10) / 10} st`);
    case 'ct': return vorzeichen(min, v, `${Math.round(v)} ct`);
    case 'count': return String(Math.round(v));
    case 'pan': return Math.abs(v) < 0.005 ? 'C' : `${v < 0 ? 'L' : 'R'}${Math.round(Math.abs(v) * 100)}`;
    case 'plain2': return v.toFixed(2);
    case 'st_int': return plus(v, `${Math.round(v)} st`);
    case 'ct_int': return plus(v, `${Math.round(v)} ct`);
    case 'hz_khz2': return v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 1 : 2)} kHz` : `${Math.round(v)} Hz`;
    case 'time_ms1': return v < 0.1 ? `${(v * 1000).toFixed(v < 0.001 ? 2 : 1)} ms` : v < 1 ? `${Math.round(v * 1000)} ms` : `${v.toFixed(2)} s`;
    case 'db_1dp': return plus(v, `${v.toFixed(1)} dB`);
    case 'degrees': return `${Math.round(v * 360)}°`;
    case 'rate': return `${v.toFixed(2)} Hz`;
    default: return `${Math.round(v * 100)} %`;   // 'percent'
  }
}
