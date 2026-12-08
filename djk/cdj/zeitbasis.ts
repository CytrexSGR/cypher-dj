// Time base (spec 4.4): the players decode MP3 later than the studio's decode, so every time written to a stick for a track of the
// measured kind is shifted by a sample count converted with the file's own rate. Other kinds are written without correction and flagged.
import type { Probe } from './formate.ts';

/**
 * The offset of the measured kind (MP3, constant bit rate, LAME info header, encoder delay 576), in samples at the file's own rate.
 * Measured by werkzeuge/zeitbasis_measure.py on the 72 tracks of that kind that both the reference export and the catalog hold (all
 * 44.1 kHz): median 47.82 ms = 2109 samples, median absolute deviation 5.95 ms. The earlier hand measurement gave 50.3 ms and the figure
 * 2 x 1105 = 2210 samples (1105 is 576 plus 529, encoder plus decoder delay); the two differ by 101 samples (2.3 ms), more than rounding but
 * within the spread of single tracks, so the device check (Task 26) decides between them. Only the 44.1 kHz rate has measurements.
 */
export const VERSATZ_SAMPLES = 2109;

const halbauf = (x: number): number => Math.floor(x + 0.5);

/** The one kind the offset was measured on; nothing else gets a correction. */
function gemessen(p: Probe): boolean {
  return p.dateityp === 'mp3' && p.cbr && p.lame && p.encoder_delay === 576;
}

/** Seconds in the studio's time base to whole milliseconds in the player's, and whether that kind of file was measured. */
export function zeitbasis(sekunden: number, p: Probe, versatzSamples: number = VERSATZ_SAMPLES): { ms: number; geprueft: boolean } {
  if (!gemessen(p) || !(p.rate_hz > 0)) return { ms: halbauf(sekunden * 1000), geprueft: false };
  return { ms: halbauf(sekunden * 1000 + versatzSamples / p.rate_hz * 1000), geprueft: true };
}
