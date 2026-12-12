// Wave edit core, extended: the spectrogram (STFT) of a buffer for the spectral view (design docs/wave-editor-design.md §6.2).
//
// Wire format `DJKS v1`, little endian:
//   offset 0   "DJKS"            magic
//   offset 4   uint16 version    1
//   offset 6   uint16 reserved   0
//   offset 8   uint32 spalten    columns (time, left to right)
//   offset 12  uint32 zeilen     rows (frequency, row 0 = fmin = lowest, the page draws it at the bottom)
//   offset 16  uint32 hop        frames between two columns (the STFT hop; a column k is centred on frame von + k * hop + hop / 2)
//   offset 20  uint32 von        first frame of the range
//   offset 24  uint32 bis        end frame (exclusive) of the range
//   offset 28  float32 fmin      Hz, 20
//   offset 32  float32 fmax      Hz, 20000
//   offset 36  uint32 fenster    FFT size (2048)
//   offset 40  uint8[spalten * zeilen], column after column (column k, row r at 40 + k * zeilen + r): 0 = -100 dBFS or less, 255 = 0 dBFS
// Rows are log-spaced between fmin and fmax. A full-scale sine is 0 dB at its row (the window gain is divided out). The mono mix (L + R) / 2 is analysed.
import { fft, hann } from './fft.ts';
import { SR, WaveFehler, type Bereich } from './model.ts';

export const SPEKTRUM_FENSTER = 2048;
export const SPEKTRUM_KOPF = 40;
export const SPEKTRUM_FMIN = 20;
export const SPEKTRUM_FMAX = 20000;
export const SPEKTRUM_DB_MIN = -100;
export const SPEKTRUM_SPALTEN_MAX = 4096;
export const SPEKTRUM_ZEILEN_MAX = 1024;

export type Spektrum = { spalten: number; zeilen: number; hop: number; von: number; bis: number; zellen: Uint8Array };

/** The STFT over [von, bis) of `d`, `spalten` columns of `zeilen` log-frequency rows. */
export function spektrum(d: Float32Array, b: Bereich, spalten: number, zeilen: number): Spektrum {
  const frames = d.length / 2;
  if (!Number.isInteger(spalten) || spalten < 1 || spalten > SPEKTRUM_SPALTEN_MAX) throw new WaveFehler(400, 'argument_ungueltig', `breite: 1..${SPEKTRUM_SPALTEN_MAX} columns expected`);
  if (!Number.isInteger(zeilen) || zeilen < 2 || zeilen > SPEKTRUM_ZEILEN_MAX) throw new WaveFehler(400, 'argument_ungueltig', `hoehe: 2..${SPEKTRUM_ZEILEN_MAX} rows expected`);
  if (!Number.isInteger(b.von) || !Number.isInteger(b.bis) || b.von < 0 || b.bis > frames || b.bis <= b.von) throw new WaveFehler(422, 'bereich_ausserhalb', `range ${b.von}..${b.bis} is not inside 0..${frames}`);
  const n = SPEKTRUM_FENSTER, bins = n / 2, df = SR / n, laenge = b.bis - b.von;
  const hop = Math.max(1, laenge / spalten);                           // fractional hop: the columns fill the range exactly
  const fenster = hann(n), re = new Float64Array(n), im = new Float64Array(n);
  const skala = 4 / n;                                                 // |X| of a full-scale sine under a Hann window is n / 4
  // the bins of every row: [lo, hi) in bin units; a row narrower than a bin interpolates at its centre
  const lo = new Float64Array(zeilen), hi = new Float64Array(zeilen), mitte = new Float64Array(zeilen);
  const q = SPEKTRUM_FMAX / SPEKTRUM_FMIN;
  for (let r = 0; r < zeilen; r++) {
    lo[r] = SPEKTRUM_FMIN * q ** (r / zeilen) / df; hi[r] = SPEKTRUM_FMIN * q ** ((r + 1) / zeilen) / df; mitte[r] = SPEKTRUM_FMIN * q ** ((r + 0.5) / zeilen) / df;
  }
  const zellen = new Uint8Array(spalten * zeilen), mag = new Float64Array(bins + 1);
  for (let k = 0; k < spalten; k++) {
    const mittelFrame = b.von + (k + 0.5) * hop, start = Math.round(mittelFrame - n / 2);
    for (let i = 0; i < n; i++) {
      const f = start + i;
      const m = f >= 0 && f < frames ? (d[2 * f] + d[2 * f + 1]) / 2 : 0;
      re[i] = m * fenster[i]; im[i] = 0;
    }
    fft(re, im);
    for (let i = 0; i <= bins; i++) mag[i] = Math.hypot(re[i], im[i]) * skala;
    for (let r = 0; r < zeilen; r++) {
      let m: number;
      if (hi[r] - lo[r] < 1) {                                         // narrower than a bin: linear interpolation at the centre
        const p = mitte[r], i0 = Math.min(bins - 1, Math.floor(p)), t = p - i0;
        m = mag[i0] * (1 - t) + mag[i0 + 1] * t;
      } else {
        m = 0;
        for (let i = Math.max(0, Math.ceil(lo[r])), e = Math.min(bins, Math.ceil(hi[r])); i < e; i++) if (mag[i] > m) m = mag[i];
        if (m === 0) m = mag[Math.min(bins, Math.round(mitte[r]))];
      }
      const db = m > 0 ? 20 * Math.log10(m) : SPEKTRUM_DB_MIN;
      zellen[k * zeilen + r] = Math.max(0, Math.min(255, Math.round((db - SPEKTRUM_DB_MIN) / -SPEKTRUM_DB_MIN * 255)));
    }
  }
  return { spalten, zeilen, hop: Math.round(hop), von: b.von, bis: b.bis, zellen };
}

/** The `DJKS v1` bytes of a spectrogram. */
export function spektrumBytes(s: Spektrum): Buffer {
  const k = Buffer.alloc(SPEKTRUM_KOPF);
  k.write('DJKS', 0, 'latin1'); k.writeUInt16LE(1, 4); k.writeUInt16LE(0, 6);
  k.writeUInt32LE(s.spalten, 8); k.writeUInt32LE(s.zeilen, 12); k.writeUInt32LE(s.hop, 16); k.writeUInt32LE(s.von, 20); k.writeUInt32LE(s.bis, 24);
  k.writeFloatLE(SPEKTRUM_FMIN, 28); k.writeFloatLE(SPEKTRUM_FMAX, 32); k.writeUInt32LE(SPEKTRUM_FENSTER, 36);
  return Buffer.concat([k, Buffer.from(s.zellen.buffer, s.zellen.byteOffset, s.zellen.byteLength)]);
}

/** The reverse: the header and the cells of `DJKS v1` bytes (used by the tests; the page has its own reader). */
export function leseSpektrum(roh: Buffer): { spalten: number; zeilen: number; hop: number; von: number; bis: number; fmin: number; fmax: number; fenster: number; zellen: Uint8Array } {
  if (roh.length < SPEKTRUM_KOPF || roh.toString('latin1', 0, 4) !== 'DJKS' || roh.readUInt16LE(4) !== 1) throw new Error('not a DJKS v1 file');
  const spalten = roh.readUInt32LE(8), zeilen = roh.readUInt32LE(12);
  if (roh.length !== SPEKTRUM_KOPF + spalten * zeilen) throw new Error('DJKS: size does not match the header');
  return { spalten, zeilen, hop: roh.readUInt32LE(16), von: roh.readUInt32LE(20), bis: roh.readUInt32LE(24), fmin: roh.readFloatLE(28), fmax: roh.readFloatLE(32),
    fenster: roh.readUInt32LE(36), zellen: new Uint8Array(roh.buffer.slice(roh.byteOffset + SPEKTRUM_KOPF, roh.byteOffset + roh.length)) };
}
