// Waveform sections of the ANLZ files from the 3-band frames of the model (spec 4.5.2). The .DAT previews PWAV (400 columns, 5-bit height plus
// 3-bit whiteness) and PWV2 (100 columns, 4-bit height); the .EXT sections PWV3 (detail, 150 per second), PWV5 (color detail), PWV4 (color
// preview, 1200 columns); the .2EX sections PWV7 (3-band detail), PWV6 (3-band preview, 1200 columns) and PWVC (the gain triple).
// Pure functions: peaks and RMS per band in, section bytes out.
import type { TrackSatz } from '../model.ts';
import { abschnitt } from './kopf.ts';

type Welle = NonNullable<TrackSatz['welle']>;

const KANAELE = 3;                             // low, mid, high
const PWAV_SPALTEN = 400;
const PWV2_SPALTEN = 100;
const HOEHE5 = 31;
const HOEHE4 = 15;
const WEISS_MAX = 7;
const FRAMES_JE_S = 100;
const DETAIL_JE_S = 150;
const VORSCHAU_SPALTEN = 1200;
const BAND_MAX = 127;                          // PWV7 and PWV6 use 7 bits per band; the reference never reaches 128
const FARBE_MAX = 7;                           // 3 bits per colour channel of PWV5
// Largest value per byte position of PWV4 (b0..b5) over the reference: the scale of its columns. // from reference, unverified at device
export const PWV4_MAX: readonly number[] = [255, 255, 127, 127, 127, 127];
// The three gains of PWVC, the most frequent triple of the reference. // from reference, unverified at device
export const PWVC_TRIPEL: readonly number[] = [80, 100, 100];
// The decoded length of a track can exceed its whole-second duration by half a second (rounding) plus decoder padding; frames after that carry
// no music and would squeeze the preview, so they are left out. A duration of 0 (unknown) keeps all frames.
const ABSCHNEIDEN_NACH_S = 1;

/**
 * Column `i` of `spalten` is the maximum, per channel, over the source frames that overlap `[i * n / spalten, (i + 1) * n / spalten)`,
 * where `n` is the number of frames (`werte.length / kanaele`). Interleaved in and out; no frames give zeros.
 */
export function maxSpalten(werte: Float32Array, kanaele: number, spalten: number): Float32Array {
  const aus = new Float32Array(spalten * kanaele);
  const n = Math.floor(werte.length / kanaele);
  if (n === 0) return aus;
  for (let i = 0; i < spalten; i++) {
    const von = Math.floor((i * n) / spalten);
    const bis = Math.max(von + 1, Math.ceil(((i + 1) * n) / spalten));
    for (let k = 0; k < kanaele; k++) {
      let m = -Infinity;
      for (let j = von; j < bis; j++) if (werte[j * kanaele + k] > m) m = werte[j * kanaele + k];
      aus[i * kanaele + k] = m;
    }
  }
  return aus;
}

const klemme = (x: number): number => (x > 0 ? (x < 1 ? x : 1) : 0);

/** The frames that carry the track, as an interleaved array: `quelle` is `welle.werte` (peaks) or `welle.rms`, cut to the same window. */
function nutzFrames(welle: Welle, quelle: Float32Array, dauerS: number): Float32Array {
  let n = Math.min(welle.rahmen, Math.floor(welle.werte.length / KANAELE), Math.floor(quelle.length / KANAELE));
  if (dauerS > 0) n = Math.min(n, Math.ceil((dauerS + ABSCHNEIDEN_NACH_S) * FRAMES_JE_S));
  return quelle.subarray(0, n * KANAELE);
}

function kopf(laenge: number): Buffer {
  const k = Buffer.alloc(8);
  k.writeUInt32BE(laenge, 0);
  k.writeUInt32BE(0x00010000, 4);              // from reference, unverified at device
  return k;
}

/**
 * PWAV: 400 bytes. The low 5 bits are the height (the largest band peak of the column, 0..31); the high 3 bits are the whiteness,
 * round(7 * rmsMax / peakMax) over the column's window (plan rule): rmsMax is the largest band RMS, peakMax the largest band peak. A column
 * whose peak is 0 is 0. // from reference, unverified at device (the packing is measured; the reference peaks at heights 20 to 25 and whiteness up to 5)
 */
export function pwav(welle: Welle, dauerS: number): Buffer {
  const spalten = maxSpalten(nutzFrames(welle, welle.werte, dauerS), KANAELE, PWAV_SPALTEN);
  const rmsSpalten = maxSpalten(nutzFrames(welle, welle.rms, dauerS), KANAELE, PWAV_SPALTEN);
  const daten = Buffer.alloc(PWAV_SPALTEN);
  for (let i = 0; i < PWAV_SPALTEN; i++) daten[i] = saeule(spalten, rmsSpalten, i);
  return abschnitt('PWAV', kopf(PWAV_SPALTEN), daten);
}

/** The one-byte column of PWAV and PWV3: `(whiteness << 5) | height`; 0 for a column whose peak is 0. */
function saeule(spalten: Float32Array, rmsSpalten: Float32Array, i: number): number {
  const spitze = spitzeVon(spalten, i);
  const hoehe = Math.round(HOEHE5 * spitze);
  if (hoehe === 0) return 0;
  const rmsMax = spitzeVon(rmsSpalten, i);
  const weiss = Math.min(WEISS_MAX, Math.round((WEISS_MAX * rmsMax) / spitze));
  return (weiss << 5) | hoehe;
}

/** The largest clamped band value of column `i` of an interleaved 3-band array. */
const spitzeVon = (spalten: Float32Array, i: number): number =>
  Math.max(klemme(spalten[i * KANAELE]), klemme(spalten[i * KANAELE + 1]), klemme(spalten[i * KANAELE + 2]));

/** PWV2: 100 bytes, a 4-bit height (the largest band peak of the column, 0..15), colour bits 0 as on the reference. */
export function pwv2(welle: Welle, dauerS: number): Buffer {
  const spalten = maxSpalten(nutzFrames(welle, welle.werte, dauerS), KANAELE, PWV2_SPALTEN);
  const daten = Buffer.alloc(PWV2_SPALTEN);
  for (let i = 0; i < PWV2_SPALTEN; i++) {
    daten[i] = Math.round(HOEHE4 * spitzeVon(spalten, i));
  }
  return abschnitt('PWV2', kopf(PWV2_SPALTEN), daten);
}

// ---------------------------------------------------------------- detail and color encoders

/**
 * Resamples interleaved 3-band frames at 100 per second to `n` columns at `zielProS` per second. Column `i` covers the source interval
 * `[i * 100 / r, (i + 1) * 100 / r)` frames and takes the maximum, per band, over every source frame that overlaps it: no interpolation, so
 * upsampling repeats the covering frame and a peak is never lost. Columns without a source frame are 0.
 */
function abtasten(quelle: Float32Array, zielProS: number, n: number): Float32Array {
  const aus = new Float32Array(n * KANAELE);
  const frames = Math.floor(quelle.length / KANAELE);
  for (let i = 0; i < n; i++) {
    const von = Math.floor((i * FRAMES_JE_S) / zielProS);
    const bis = Math.min(frames, Math.max(von + 1, Math.ceil(((i + 1) * FRAMES_JE_S) / zielProS)));
    for (let k = 0; k < KANAELE; k++) {
      let m = von < bis ? -Infinity : 0;
      for (let j = von; j < bis; j++) if (quelle[j * KANAELE + k] > m) m = quelle[j * KANAELE + k];
      aus[i * KANAELE + k] = m;
    }
  }
  return aus;
}

/** Columns of a detail section: `ceil(duration * rate)`; with an unknown duration (0) the frames decide. */
const detailSpalten = (frames: number, dauerS: number, zielProS: number): number =>
  dauerS > 0 ? Math.ceil(dauerS * zielProS) : Math.ceil((frames * zielProS) / FRAMES_JE_S);

/**
 * Peak per band at `zielProS` columns per second (interleaved low, mid, high), by the maximum rule of `abtasten`. `dauerS` (optional) limits the
 * frames to the track as the encoders do and fixes the column count at `ceil(dauerS * zielProS)`; without it every frame counts.
 */
export function neuAbtasten(w: Welle, zielProS: number, dauerS = 0): Float32Array {
  const quelle = nutzFrames(w, w.werte, dauerS);
  return abtasten(quelle, zielProS, detailSpalten(quelle.length / KANAELE, dauerS, zielProS));
}

/** Peaks and RMS of the same window at the detail rate. */
function detail(w: Welle, dauerS: number): { n: number; spitzen: Float32Array; rms: Float32Array } {
  const werte = nutzFrames(w, w.werte, dauerS);
  const n = detailSpalten(werte.length / KANAELE, dauerS, DETAIL_JE_S);
  return { n, spitzen: abtasten(werte, DETAIL_JE_S, n), rms: abtasten(nutzFrames(w, w.rms, dauerS), DETAIL_JE_S, n) };
}

function detailKopf(eintragBytes: number, n: number, unbekannt: number): Buffer {
  const k = Buffer.alloc(12);
  k.writeUInt32BE(eintragBytes, 0);
  k.writeUInt32BE(n, 4);
  k.writeUInt32BE(unbekannt, 8);
  return k;
}

/** PWV3: the PWAV column byte at 150 per second, `ceil(duration * 150)` entries. */
export function pwv3(w: Welle, dauerS: number): Buffer {
  const d = detail(w, dauerS);
  const daten = Buffer.alloc(d.n);
  for (let i = 0; i < d.n; i++) daten[i] = saeule(d.spitzen, d.rms, i);
  return abschnitt('PWV3', detailKopf(1, d.n, 0x00960000), daten);   // header word from reference, unverified at device
}

/**
 * PWV5: one u16 per column at 150 per second: red (bits 15..13, low band), green (12..10, mid), blue (9..7, high), height (6..2); bits 1..0 stay 0.
 * Height is the 5-bit peak of the three bands; the colour is the band mix normalised per frame (the loudest band is 7).
 */
export function pwv5(w: Welle, dauerS: number): Buffer {
  const d = detail(w, dauerS);
  const daten = Buffer.alloc(d.n * 2);
  for (let i = 0; i < d.n; i++) {
    const spitze = spitzeVon(d.spitzen, i);
    if (spitze === 0) continue;
    const farbe = (k: number): number => Math.round((FARBE_MAX * klemme(d.spitzen[i * KANAELE + k])) / spitze);
    const wort = (farbe(0) << 13) | (farbe(1) << 10) | (farbe(2) << 7) | (Math.round(HOEHE5 * spitze) << 2);
    daten.writeUInt16BE(wort, i * 2);
  }
  return abschnitt('PWV5', detailKopf(2, d.n, 0x00960305), daten);   // header word from reference, unverified at device
}

/** Three band bytes per column, `round(127 * peak)` in the order low, mid, high (the measurement; the public text names another order). */
function baender3(spitzen: Float32Array, n: number): Buffer {
  const daten = Buffer.alloc(n * KANAELE);
  for (let i = 0; i < n * KANAELE; i++) daten[i] = Math.round(BAND_MAX * klemme(spitzen[i]));
  return daten;
}

/** PWV7: the 3-band detail, `ceil(duration * 150)` entries of 3 bytes (low, mid, high), 7 bits each. */
export function pwv7(w: Welle, dauerS: number): Buffer {
  const d = detail(w, dauerS);
  return abschnitt('PWV7', detailKopf(3, d.n, 0x00960000), baender3(d.spitzen, d.n));   // header word from reference, unverified at device
}

/**
 * PWV6: the 3-band preview, 1200 entries of 3 bytes over the whole track. The reference uses a different, non-linear scale (maxima 88, 106, 118)
 * that is not reproduced; the bytes are the PWV7 scale. Open for the device check.
 */
export function pwv6(w: Welle, dauerS: number): Buffer {
  const spalten = maxSpalten(nutzFrames(w, w.werte, dauerS), KANAELE, VORSCHAU_SPALTEN);
  const kopfBytes = Buffer.alloc(8);
  kopfBytes.writeUInt32BE(3, 0);
  kopfBytes.writeUInt32BE(VORSCHAU_SPALTEN, 4);
  return abschnitt('PWV6', kopfBytes, baender3(spalten, VORSCHAU_SPALTEN));
}

/**
 * PWV4: the color preview, 1200 columns of 6 bytes over the whole track. b2 is the lower half band (the low band here), b3, b4, b5 are low, mid,
 * high, each `round(max * peak)` with the reference's maximum of that byte. b0 is the mean of the three band peaks on the range of b0 and b1 its
 * complement (an approximation by the measured correlation signs, the formula is not derived). Open for the device check.
 */
export function pwv4(w: Welle, dauerS: number): Buffer {
  const spalten = maxSpalten(nutzFrames(w, w.werte, dauerS), KANAELE, VORSCHAU_SPALTEN);
  const daten = Buffer.alloc(VORSCHAU_SPALTEN * 6);
  for (let i = 0; i < VORSCHAU_SPALTEN; i++) {
    const [low, mid, high] = [0, 1, 2].map((k) => klemme(spalten[i * KANAELE + k]));
    const summe = (low + mid + high) / KANAELE;
    const o = i * 6;
    daten[o] = Math.round(PWV4_MAX[0] * summe);
    daten[o + 1] = Math.round(PWV4_MAX[1] * (1 - summe));
    daten[o + 2] = Math.round(PWV4_MAX[2] * low);
    daten[o + 3] = Math.round(PWV4_MAX[3] * low);
    daten[o + 4] = Math.round(PWV4_MAX[4] * mid);
    daten[o + 5] = Math.round(PWV4_MAX[5] * high);
  }
  const k = Buffer.alloc(12);
  k.writeUInt32BE(6, 0);
  k.writeUInt32BE(VORSCHAU_SPALTEN, 4);
  return abschnitt('PWV4', k, daten);
}

/** PWVC: a reserved u16, then the three gains (most frequent triple of the reference). 20 bytes. */
export function pwvc(): Buffer {
  const nutz = Buffer.alloc(6);
  PWVC_TRIPEL.forEach((v, i) => nutz.writeUInt16BE(v, i * 2));
  return abschnitt('PWVC', Buffer.alloc(2), nutz);
}
