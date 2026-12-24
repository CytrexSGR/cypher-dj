// Listening bench, effect presets: which material an effect is judged on, and how its two sides get into one file.
//
// The bench preview of an effect is one WAV: [dry loop | guard | wet loop | guard]. Both sides are the second turn of the same material, so a reverb
// or delay tail of the first turn is in the loop. Both are played at the same loudness (wet is matched to dry; the level the preset makes on its own
// is reported, not played), and where peaks need room both go down together: no limiter touches the sound that is judged.
// An effect does not repeat with the loop (tails, shimmer, echoes, slow modulation): turn two does not end where it began. The renderer therefore runs
// one beat into a third turn, and the start of each loop is blended from those frames (closeSeam), so the wrap goes into what really comes next.
// The guard behind each loop is a copy of that start, so the previewer's fades read the same continuation. The renderer (prelisten.ts) keeps the
// inserts sample aligned with the dry path, so the two sides run in step and the switch is a plain crossfade.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Messe } from './hoerbank_loudness.ts';
import type { Preset } from './model.ts';

export const EFFECT_BPM = 128;
export const EFFECT_BEATS = 16;
export const LOOP_FRAMES = (EFFECT_BEATS * 60 * 48000) / EFFECT_BPM;
/** longer than the previewer's longest fade (djk/previewer SWITCH_BLEND) */
export const GUARD_FRAMES = 2048;
/** over this many frames the start of a loop returns from the continuation to its own turn */
export const SEAM_FRAMES = 2048;
/** beats rendered past the second turn, for that continuation (a beat is far longer than SEAM_FRAMES) */
export const SEAM_BEATS = 1;
/** bump to render every effect preview of the bench again (material rules, level rule, file layout) */
export const EFFECT_VERSION = 2;
const FRAME = 8;            // bytes: 32-bit float stereo
const GAIN_APART_DB = 40;   // the wet side is never lifted more than this above the dry one
const HEADROOM_DB = 0.02;

export interface Material { title: string; starter?: string; preset?: string; lufs?: number; notes?: [number, number, number][]; instead?: string }
const TABLE = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'effect_material.json'), 'utf8')) as Record<string, unknown>;
export const MATERIALS: Readonly<Record<string, Material>> = Object.fromEntries(Object.entries(TABLE).filter(([k]) => !k.startsWith('_'))) as Record<string, Material>;

// ---- which material -------------------------------------------------------------------------------------------------------------

const BY_KIND: Record<string, string> = { reverb: 'lead', delay: 'lead', compressor: 'groove', eq: 'groove', saturation: 'groove', filter: 'groove', modulation: 'pad', utility: 'groove' };
const BY_SUBKIND: Record<string, string> = { shimmer: 'pad', stereo: 'pad', phase: 'kick' };
// words of a preset name that say what it is made for; the first that matches wins
const WORDS: [string, RegExp][] = [
  ['kick', /\bkick\b/i], ['sub', /\bsub\b/i], ['groove', /\b(drums?|snare|break|percussion|clap|hats?)\b/i],
  ['bass', /\b(bass|acid|808|low end)\b/i], ['lead', /\b(vocal|voices?|vox|lead)\b/i], ['pad', /\b(pad|chords?|keys)\b/i],
];
const LOW = ['kick', 'sub', 'bass'];   // a reverb or a delay is not judged on a low line, whatever its name says

/** The material an effect preset runs through: from its kind, and from its own name (the part after the graph's title, "Graph / name"). */
export function materialFor(p: Pick<Preset, 'name' | 'beschreibung'>): string {
  const { art, unterart } = p.beschreibung;
  const own = p.name.slice(p.name.lastIndexOf('/') + 1);
  const time = art === 'reverb' || art === 'delay';
  const word = WORDS.find(([m, re]) => !(time && LOW.includes(m)) && re.test(own));
  return word?.[0] ?? BY_SUBKIND[unterart] ?? BY_KIND[art] ?? 'groove';
}

// ---- the two sides --------------------------------------------------------------------------------------------------------------

/** What the bench knows about an effect preview: the material, where the two loops lie in the file, the level of the preset against dry. */
export interface EffectInfo { material: string; title: string; loop_s: number; wet_s: number; vs_dry_lu: number; vs_dry_peak_db: number }

/** The loop of one side inside the file, in the seconds the previewer takes. */
export function regionOf(e: Pick<EffectInfo, 'loop_s' | 'wet_s'>, dry: boolean): { from_s: number; to_s: number } {
  const from = dry ? 0 : e.wet_s;
  return { from_s: from, to_s: from + e.loop_s };
}

/** `frames` frames of the raw stereo float audio, repeating it from its start as often as needed. */
export function tile(raw: Buffer, frames: number): Buffer {
  const out = Buffer.alloc(frames * FRAME), n = raw.length - (raw.length % FRAME);
  for (let at = 0; n > 0 && at < out.length; at += n) raw.copy(out, at, 0, Math.min(n, out.length - at));
  return out;
}

/** `turn` made to wrap: its first SEAM_FRAMES fade linearly from `next`, the audio the effect gave after the turn, back to the turn itself. */
export function closeSeam(turn: Buffer, next: Buffer): Buffer {
  const out = Buffer.from(turn);
  const frames = Math.min(SEAM_FRAMES, Math.floor(Math.min(turn.length, next.length) / FRAME));
  for (let i = 0; i < frames; i++) {
    const g = i / frames;
    for (let at = i * FRAME; at < (i + 1) * FRAME; at += 4) out.writeFloatLE(next.readFloatLE(at) * (1 - g) + turn.readFloatLE(at) * g, at);
  }
  return out;
}

/** The sample data of a 32-bit float stereo WAV, null for anything else. */
export function floatData(file: string): Buffer | null {
  let b: Buffer;
  try { b = fs.readFileSync(file); } catch { return null; }
  if (b.length < 12 || b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WAVE') return null;
  let ok = false;
  for (let o = 12; o + 8 <= b.length;) {
    const id = b.toString('latin1', o, o + 4), n = b.readUInt32LE(o + 4), k = o + 8;
    if (id === 'fmt ' && k + 16 <= b.length) ok = b.readUInt16LE(k) === 3 && b.readUInt16LE(k + 2) === 2 && b.readUInt16LE(k + 14) === 32;
    else if (id === 'data') return ok ? b.subarray(k, Math.min(b.length, k + n - (n % FRAME))) : null;
    o = k + n + (n % 2);
  }
  return null;
}

export function writeFloatWav(file: string, raw: Buffer): void {
  const head = Buffer.alloc(44);
  head.write('RIFF', 0, 'latin1'); head.writeUInt32LE(36 + raw.length, 4); head.write('WAVEfmt ', 8, 'latin1'); head.writeUInt32LE(16, 16);
  head.writeUInt16LE(3, 20); head.writeUInt16LE(2, 22); head.writeUInt32LE(48000, 24); head.writeUInt32LE(48000 * FRAME, 28); head.writeUInt16LE(FRAME, 32); head.writeUInt16LE(32, 34);
  head.write('data', 36, 'latin1'); head.writeUInt32LE(raw.length, 40);
  fs.writeFileSync(file, Buffer.concat([head, raw]));
}

export function scaled(raw: Buffer, gainDb: number): Buffer {
  const f = 10 ** (gainDb / 20), out = Buffer.alloc(raw.length);
  for (let i = 0; i + 4 <= raw.length; i += 4) out.writeFloatLE(raw.readFloatLE(i) * f, i);
  return out;
}

export interface Level { lufs: number; peak_db: number }
function byRms(raw: Buffer): Level {
  let s = 0, peak = 0;
  const n = Math.floor(raw.length / 4);
  for (let i = 0; i < n; i++) { const x = raw.readFloatLE(i * 4); s += x * x; const a = Math.abs(x); if (a > peak) peak = a; }
  return { lufs: s > 0 ? 10 * Math.log10(s / n) : -200, peak_db: peak > 0 ? 20 * Math.log10(peak) : -200 };
}

/** Loudness and true peak of each buffer. All are measured the same way: where the meter cannot read one of them, RMS and sample peak stand in for all. */
export async function levels(raws: Buffer[], tmpFile: string, messe: Messe): Promise<Level[]> {
  const out: Level[] = [];
  for (const raw of raws) {
    writeFloatWav(tmpFile, raw);
    const m = await messe(tmpFile);
    if (m.lufs_i === null || m.true_peak_dbtp === null || !Number.isFinite(m.lufs_i) || m.lufs_i <= -69) return raws.map(byRms);
    out.push({ lufs: m.lufs_i, peak_db: m.true_peak_dbtp });
  }
  return out;
}

/** The gains that bring both sides to `target` LUFS, both lowered by the same amount where a peak would pass tpMax. */
export function matchGains(dry: Level, wet: Level, target: number, tpMax: number): { dry_db: number; wet_db: number } {
  const d = target - dry.lufs, w = Math.min(target - wet.lufs, d + GAIN_APART_DB);
  const over = Math.max(0, dry.peak_db + d - (tpMax - HEADROOM_DB), wet.peak_db + w - (tpMax - HEADROOM_DB));
  return { dry_db: d - over, wet_db: w - over };
}

/** [dry | guard | wet | guard], see the head of this file. */
export function twoSided(dry: Buffer, wet: Buffer): Buffer {
  const guard = GUARD_FRAMES * FRAME;
  return Buffer.concat([dry, dry.subarray(0, guard), wet, wet.subarray(0, guard)]);
}
