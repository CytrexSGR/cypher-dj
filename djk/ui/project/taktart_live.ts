// The live studio counts bars of the open project's time signature n/4 (plan studio-taktart, phase 1).
// With no project open, or an invalid meter, the studio counts 4.
import { taktartOk } from './model.ts';

export const TAKT_STANDARD = 4;

// Beats per bar of a project meter value (`taktart` of the project): n of a valid [n, 4], else 4.
export function takteProLive(taktart: unknown): number {
  return taktartOk(taktart) ? (taktart as [number, number])[0] : TAKT_STANDARD;
}

// Region of new live content (SEQ pattern clips, live loop): 16 bars, so the region end is a bar line (4/4: 64 beats).
export function liveBeats(proTakt: number): number {
  return 16 * proTakt;
}

// Loop REC lengths the core takes (beats; `loop_beats_ok` of the core, /k/loop/rec): every length up to 12,
// the doubled bars up to 32 and the 8-beat steps up to the 64-beat buffer (16 bars of 4/4).
export const LOOP_BEATS_KERN: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 16, 18, 20, 22, 24, 28, 32, 40, 48, 56, 64];
// The lengths offered per meter (time signature phase 2): 4/4 keeps {1, 2, 4, 8, 16, 32};
// any other n gets one beat and whole bars of 1, 2, 4 and 8 bars up to 32 beats.
const LOOP_REC_BEATS_MAX = 32;   // the REC buffer of the core, in beats (not a knob limit)
export function loopRecBeats(proTakt: number): number[] {
  if (proTakt === TAKT_STANDARD) return [1, 2, 4, 8, 16, LOOP_REC_BEATS_MAX];
  return [...new Set([1, proTakt, 2 * proTakt, 4 * proTakt, 8 * proTakt])].filter((b) => b <= LOOP_REC_BEATS_MAX);
}

// What the server takes for /loop rec: the lengths the page offers plus the classic ones, which the core takes at every meter (4/4 takes only its own list).
export function loopRecErlaubt(proTakt: number): number[] {
  const alt = loopRecBeats(TAKT_STANDARD);
  const lang = LOOP_BEATS_KERN.includes(16 * proTakt) ? [16 * proTakt] : [];   // 16 bars, where the core takes that many beats (the page offers none yet)
  return [...new Set([...alt, ...(proTakt === TAKT_STANDARD ? [] : loopRecBeats(proTakt)), ...lang])].sort((a, b) => a - b);
}

// Beat FX lengths the core takes (contract `fx_beats`): every n and 2n up to 16 beats, whatever the meter.
// The page offers per meter, the server takes them all.
export const FX_BEATS_KERN: readonly number[] = [0.25, 0.5, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 16];
export function fxBeatsFuer(proTakt: number): number[] {
  const alt = [0.25, 0.5, 1, 2, 4, 8, 16];
  return proTakt === TAKT_STANDARD ? alt : [...new Set([...alt, proTakt, 2 * proTakt].filter((b) => b <= 16))].sort((a, b) => a - b);
}
