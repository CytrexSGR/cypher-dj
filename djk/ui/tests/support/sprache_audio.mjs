// Synthetic speech-like audio for the pause and word cut tests: "words" are tones (220..660 Hz) times a slowly moving noise envelope with 5 ms ramps, between gaps
// of silence that only hold a -50 dBFS noise floor. Every word and gap is placed at a known frame, so a test can say where a cut has to land.
import fs from 'node:fs';
import path from 'node:path';

export const SR = 48000;
export const ms = (x) => Math.round(x * SR / 1000);

const zufall = (start) => { let s = start >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; };

/** `woerter`: [{ms, hz?, huelle?: 'rauschen' | 'konstant', tal?: {bei, breite, db}}]; `luecken`: the gap in ms after each word but the last; `vorn`, `hinten`:
 *  silence before and after in ms; `boden`: noise floor in dBFS; `klick`: [frame] of a 5 ms click; `pegel`: peak of a word. Returns the stereo audio and where
 *  each word starts and ends (frames). */
export function sprache({ woerter, luecken, vorn = 200, hinten = 200, boden = -50, klick = [], pegel = 0.25, seed = 7 }) {
  const lang = woerter.map((w) => ms(w.ms));
  const onsets = [], enden = [];
  let pos = ms(vorn);
  woerter.forEach((_, i) => { onsets.push(pos); enden.push(pos + lang[i]); pos += lang[i] + (i < luecken.length ? ms(luecken[i]) : 0); });
  const frames = pos + ms(hinten);
  const daten = new Float32Array(frames * 2);
  const r = zufall(seed);
  const a = Math.pow(10, boden / 20) * Math.sqrt(3);   // uniform noise of this RMS
  for (let i = 0; i < frames * 2; i++) daten[i] = (r() * 2 - 1) * a;
  woerter.forEach((w, i) => {
    const hz = w.hz ?? 220 + 110 * (i % 5);
    const n = lang[i], rampe = ms(5), stuetz = ms(20);
    const punkte = Array.from({ length: Math.ceil(n / stuetz) + 2 }, () => 0.6 + 0.4 * r());
    for (let k = 0; k < n; k++) {
      let h = 1;
      if (w.huelle !== 'konstant') {
        const u = k / stuetz, j = Math.floor(u), f = (1 - Math.cos(Math.PI * (u - j))) / 2;
        h = punkte[j] * (1 - f) + punkte[j + 1] * f;
      }
      if (w.tal) {
        const t = (k * 1000 / SR - (w.tal.bei - w.tal.breite / 2)) / w.tal.breite;
        if (t > 0 && t < 1) h *= 1 - (1 - Math.pow(10, -w.tal.db / 20)) * 0.5 * (1 - Math.cos(2 * Math.PI * t));
      }
      const ramp = Math.min(1, k / rampe, (n - 1 - k) / rampe);
      const v = Math.sin(2 * Math.PI * hz * k / SR) * pegel * h * ramp;
      const at = onsets[i] + k;
      daten[2 * at] += v; daten[2 * at + 1] += v * 0.9;
    }
  });
  for (const k of klick) for (let i = 0; i < ms(5); i++) { daten[2 * (k + i)] += (r() * 2 - 1) * 0.5; daten[2 * (k + i) + 1] += (r() * 2 - 1) * 0.5; }
  return { daten, frames, onsets, enden };
}

/** Six words at the gaps of the plan: 300, 180, 130, 60 and 250 ms, a click in the middle of the 250 ms gap. */
export function sechsWoerter() {
  const woerter = [400, 250, 600, 150, 300, 500].map((m) => ({ ms: m }));
  const luecken = [300, 180, 130, 60, 250];
  const vorn = 200;
  // the click sits in the middle of the last gap: start of that gap = vorn + sum of words 0..4 + gaps 0..3
  const beginn = ms(vorn) + woerter.slice(0, 5).reduce((s, w) => s + ms(w.ms), 0) + luecken.slice(0, 4).reduce((s, g) => s + ms(g), 0);
  const klick = beginn + ms(125) - ms(2.5);
  return { ...sprache({ woerter, luecken, vorn, klick: [klick] }), klick, woerter, luecken };
}

/** 71 words of 100 ms with 70 gaps of 130, 134, ... 406 ms: gap i is the one before word i + 1. */
export function vieleWoerter() {
  const woerter = Array.from({ length: 71 }, () => ({ ms: 100 }));
  const luecken = Array.from({ length: 70 }, (_, i) => 130 + 4 * i);
  return { ...sprache({ woerter, luecken }), woerter, luecken };
}

/** A 16 bit stereo WAV at 48 kHz with `nullen` frames of digital silence in front. */
export function schreibeWav(pfad, daten, nullen = 0) {
  const frames = daten.length / 2 + nullen, bytes = frames * 4;
  const b = Buffer.alloc(44 + bytes);
  b.write('RIFF', 0); b.writeUInt32LE(36 + bytes, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22); b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(bytes, 40);
  for (let i = 0; i < daten.length; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(daten[i] * 32767))), 44 + (nullen * 2 + i) * 2);
  fs.mkdirSync(path.dirname(pfad), { recursive: true });
  fs.writeFileSync(pfad, b);
}
