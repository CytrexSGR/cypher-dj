// The pure part of the stem keys of a deck: what a press writes to the four controls deck/<n>/stem/* (dB, OFF = silent), the slider law and the
// level a key shows. No document, no network.
export const STEMS = ['drums', 'bass', 'vocals', 'other'];
export const OFF = -200;
const SILENT = -120;     // the core treats this and below as silent

export const isMuted = (db) => db <= SILENT;
/** A key: mute, or open again at the level the stem had (`memory` keeps it). `values`: {stem: dB}; the answer names only what changes. */
export function toggle(values, stem, memory) {
  if (!isMuted(values[stem])) { memory[stem] = values[stem]; return { [stem]: OFF }; }
  return { [stem]: memory[stem] ?? 0 };
}
export const isSolo = (values, stem) => STEMS.every((s) => isMuted(values[s]) === (s !== stem));
/** SOLO: only this stem open. On the stem that already is the only one open: all open again, each at its level. */
export function solo(values, stem, memory) {
  const out = {};
  const back = isSolo(values, stem);
  for (const s of STEMS) {
    if (back ? isMuted(values[s]) : (s === stem && isMuted(values[s]))) out[s] = memory[s] ?? 0;
    else if (!back && s !== stem && !isMuted(values[s])) { memory[s] = values[s]; out[s] = OFF; }
  }
  return out;
}
// Square law: the top is unity, half way is -12 dB, the bottom is off. The keys never boost.
export const dbOfSlider = (x) => (x <= 0 ? OFF : Math.min(0, 40 * Math.log10(x)));
export const sliderOfDb = (db) => (isMuted(db) ? 0 : Math.min(1, 10 ** (db / 40)));
/** 0..1 for the bar of a key: the peak of the stem file at `seconds` (byte 0..255 = -48..0 dBFS) with the control level on top. */
export function levelAt(levels, stem, seconds, db) {
  const b = levels?.bytes?.[stem];
  if (!b || isMuted(db)) return 0;
  const i = Math.floor(seconds * levels.rate);
  if (i < 0 || i >= b.length || !b[i]) return 0;
  return Math.max(0, Math.min(1, b[i] / 255 + db / 48));
}
