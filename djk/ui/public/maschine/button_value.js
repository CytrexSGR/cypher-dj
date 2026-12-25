// Readout texts of the knobs of the machine housings that carry real units (the mixer strip of channel.js, the TRIG knobs of bar.js), in the texts of the
// master readout (panel_skala.js formatiereWert: "40 %", "800 Hz", "12.0 kHz", "-12.0 dB"), so the TAKT-16 knobs read like the LOWLINE and RAWLINE ones.
import { formatiereWert } from '../panel_skala.js';

const AUS_DB = -199;   // a send at the floor of the fader law (-200 dB) is off

/** The text under a strip knob: `key` is the control key of channel.js (pan, dist, pcf-freq, pcf-reso, komp, delay, delay_fb, rev, rev_decay,
 *  rev_lowcut, rev_highcut, duck, duck_release), `v` the value it writes (pan -1..1, dist / reso / comp / feedback / duck 0..1, freq and cuts in Hz,
 *  sends in dB, decay in s, release in ms; a release below 20 ms is SYNC, the tempo). A value that is not a number reads "-". */
export function kanalWertText(key, v) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '-';
  switch (key) {
    case 'pan': { const p = Math.round(Math.abs(v) * 100); return p === 0 ? 'C' : `${v < 0 ? 'L' : 'R'} ${p}`; }
    case 'pcf-freq': case 'rev_lowcut': case 'rev_highcut': return formatiereWert(v, 'hz');
    case 'delay': case 'rev': return v <= AUS_DB ? 'off' : formatiereWert(v, 'db');
    case 'dist': case 'komp': case 'pcf-reso': case 'delay_fb': case 'duck': return formatiereWert(v, 'percent');
    case 'rev_decay': return `${v.toFixed(1)} s`;
    case 'duck_release': return v < 20 ? 'SYNC' : `${Math.round(v)} ms`;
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
