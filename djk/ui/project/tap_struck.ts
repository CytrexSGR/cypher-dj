// Struck sounds of a tapped point (kick, snare, hat): where they start and whether they die away, so the oscilloscope can hold the hit over the
// whole beat instead of showing its fading tail (project/tap_analysis.ts). Pure, on the mono samples of the point at 48 kHz.
export const CHUNK = 960;                    // 20 ms: holds at least half a period of the lowest pitch, so its peak is the level
const RISE = 2;                              // twice the level of a moment ago (within 40 ms) is an attack
const STRIKE = 0.5;                          // an attack counts from half of the loudest
const EARLY = 4, EARLY_LEVEL = 0.8;          // 80 ms after its start a struck sound has lost 2 dB; a held note has not
const LAST = 8, LATE_LEVEL = 0.4;            // and by 180 ms it was 8 dB down at least once; a long bass note was not
export const JUDGE_FRAMES = (LAST + 1) * CHUNK;
const CLIFF = 0.05;                          // gone within 80 ms: a gate closing, not a sound dying away
const STEADY = 0.5;                          // a level that nowhere in the view drops below half is a steady sound

export function peakOf(x: Float32Array, from: number, to: number): number {
  let m = 0;
  for (let i = Math.max(0, from), end = Math.min(x.length, to); i < end; i++) { const a = Math.abs(x[i]); if (a > m) m = a; }
  return m;
}

/** The levels of the whole chunks of x, oldest first, the newest ending at the newest sample. */
export function levelsOf(x: Float32Array): { base: number; levels: number[] } {
  const k = Math.floor(x.length / CHUNK), base = x.length - k * CHUNK;
  return { base, levels: Array.from({ length: k }, (_, i) => peakOf(x, base + i * CHUNK, base + (i + 1) * CHUNK)) };
}

/** The samples where the attacks in x start, newest first. `loudest`: what an attack is measured against (at least the loudest of x). */
export function attacksOf(x: Float32Array, loudest: number): number[] {
  const { base, levels: e } = levelsOf(x);
  const rises = (k: number): boolean => k >= 2 && e[k] >= STRIKE * loudest && e[k] >= RISE * Math.min(e[k - 1], e[k - 2]);
  const out: number[] = [];
  for (let k = e.length - 1; k >= 2; k--) {
    if (!rises(k)) continue;
    while (rises(k - 1)) k--;
    const threshold = Math.max(0.25 * Math.max(e[k], e[k + 1] ?? 0), 1.5 * Math.min(e[k - 1], e[k - 2]));
    let i = base + (k - 2) * CHUNK;
    while (i < x.length - 1 && Math.abs(x[i]) < threshold) i++;
    out.push(i);
    k -= 1;
  }
  return out;
}

/** Whether the sound starting at `from` dies away like a drum (x holds JUDGE_FRAMES from there). */
export function diesAway(x: Float32Array, from: number): boolean {
  const at = (j: number): number => peakOf(x, from + j * CHUNK, from + (j + 1) * CHUNK);
  const start = at(0);
  if (start <= 0 || at(EARLY) > EARLY_LEVEL * start) return false;
  for (let j = EARLY; j <= LAST; j++) if (at(j) <= LATE_LEVEL * start) return true;
  return false;
}

/** A view without an attack that is the tail of a struck sound: it dies away from its loudest part, gradually. Returns where that part starts, or null. */
export function tailOf(x: Float32Array): number | null {
  const { base, levels: e } = levelsOf(x);
  const top = Math.max(...e);
  const from = base + Math.max(0, e.findIndex((v) => v >= 0.9 * top)) * CHUNK;
  if (from + JUDGE_FRAMES > x.length || peakOf(x, from + EARLY * CHUNK, from + (EARLY + 1) * CHUNK) < CLIFF * top) return null;
  return diesAway(x, from) ? from : null;
}

export function isSteady(x: Float32Array): boolean {
  const { levels } = levelsOf(x);
  return Math.min(...levels) >= STEADY * Math.max(...levels);
}
