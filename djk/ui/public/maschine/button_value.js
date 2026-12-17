// Readout texts of the knobs of the machine housings that carry real units (the mixer strip of channel.js, the TRIG knobs of bar.js), in the texts of the
// master readout (panel_skala.js formatiereWert: "40 %", "800 Hz", "12.0 kHz", "-12.0 dB"), so the TAKT-16 knobs read like the LOWLINE and RAWLINE ones.
import { formatiereWert } from '../panel_skala.js';

const AUS_DB = -199;   // a send at the floor of the fader law (-200 dB) is off

/** The text under a strip knob: `key` is the control key of channel.js (pan, dist, pcf-freq, pcf-reso, komp, delay, delay_fb), `v` the value it writes
 *  (pan -1..1, dist / reso / comp / feedback 0..1, freq in Hz, delay in dB). A value that is not a number reads "-". */
export function kanalWertText(key, v) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '-';
  switch (key) {
    case 'pan': { const p = Math.round(Math.abs(v) * 100); return p === 0 ? 'C' : `${v < 0 ? 'L' : 'R'} ${p}`; }
    case 'pcf-freq': return formatiereWert(v, 'hz');
    case 'delay': return v <= AUS_DB ? 'off' : formatiereWert(v, 'db');
    case 'dist': case 'komp': case 'pcf-reso': case 'delay_fb': return formatiereWert(v, 'percent');
    default: return String(Math.round(v * 100) / 100);
  }
}

/** The text under a TRIG knob of the TAKT face: VEL 1..127, PROB 1..100 percent, VFAD -64..64 (signed). */
export function trigWertText(key, v) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '-';
  const n = Math.round(v);
  switch (key) {
    case 'prob': return `${n} %`;
    case 'vfad': return n > 0 ? `+${n}` : String(n);
    default: return String(n);
  }
}
