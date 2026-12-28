// The sound check of the set watch: kick against bass in the low band, and the stereo width of the whole. Pure: it gets one measurement per bar (the
// envelope ring of the two channels, the correlation of the output) and says the values of the last bars that sounded. What was not measured is said as
// not measured with the reason, never as fine. It only says; nothing is refused.
import { tiefVergleich, STILL_RMS_DB, type TaktEin } from '../../../hand/mischung.ts';
import { SOUND_LINES, NEW_SET_SILENCE_MS, type Voice } from './set_watch.ts';
import { lifeTracks } from '../../project/machine_life_row.ts';
import type { Maschine, Spur } from '../../project/model_types.ts';

/** Where a voice can be heard in the envelope ring: a stream or a place (machine). */
export type Source = { name: string; strom: number } | { name: string; place: number };

/** Whether a groove machine plays a kick now: a running track (`slots`: the pattern per track, null stopped) that is open and either is a kick voice, or
 *  is a drum kit or a track named kick with notes in its running cell (in a kit only the kick notes 35 and 36). */
export function runningKick(m: Maschine, tracks: readonly Spur[], slots: readonly (number | null)[], regler: Readonly<Record<string, number>>): boolean {
  const facts = lifeTracks(m, [...tracks]);
  return tracks.some((s, i) => {
    const slot = slots[i], notes = slot ? s.mzellen?.[slot - 1]?.noten ?? [] : [];
    if (notes.length === 0) return false;
    if ((regler[`spur/${s.nr}/mute`] ?? (s.mute ? 1 : 0)) >= 0.5 || (regler[`spur/${s.nr}/fader`] ?? s.fader_db) <= -60) return false;
    const f = facts[i]!;
    if (f.kick || f.part === 'kick') return true;
    if (f.part !== undefined) return false;
    return (/kick/i.test(s.name) && f.sort !== 'line') || (f.sort === 'drum' && notes.some((n) => n.ton === 35 || n.ton === 36));
  });
}

/** The side of an interleaved stereo signal that is dead while the other one plays; null when both play or both are silent. */
export function deadSide(daten: Float32Array): 'left' | 'right' | null {
  let l = 0, r = 0;
  for (let i = 0; i + 1 < daten.length; i += 2) { l += daten[i]! * daten[i]!; r += daten[i + 1]! * daten[i + 1]!; }
  const under = 10 ** (-SOUND_LINES.dead_side_db / 10);
  return r < l * under ? 'right' : l < r * under ? 'left' : null;
}

/** The kick and the bass among the voices of a bar; a missing one carries the reason. */
export function soundSources(voices: readonly Voice[]): { kick: Source; bass: Source } | { why: string } {
  const source = (v: Voice): Source | null => {
    const stream = /^stream (\d+)/.exec(v.id), machine = /^machine (\d+)/.exec(v.id);
    if (stream) return { name: v.name, strom: Number(stream[1]) };
    return machine && Number(machine[1]) > 0 ? { name: v.name, place: Number(machine[1]) } : null;
  };
  if (voices.length === 0) return { why: 'nothing is playing' };
  const bassVoice = voices.find((v) => v.role === 'bass');
  const kickVoice = voices.find((v) => v.role === 'kick' && /^stream /.test(v.id)) ?? voices.find((v) => v.id.startsWith('machine ') && v.lowKick) ?? voices.find((v) => v.role === 'kick');
  if (!kickVoice) return { why: 'no kick is playing' };
  if (!bassVoice) return { why: 'no bass part is playing (a bass inside a track, a loop or a machine cannot be told apart)' };
  const kick = source(kickVoice), bass = source(bassVoice);
  if (!kick) return { why: `${kickVoice.name} has no channel of its own to measure` };
  if (!bass) return { why: `${bassVoice.name} has no channel of its own to measure` };
  return { kick, bass };
}

export interface LowBar { kick: { name: string; take: TaktEin }; bass: { name: string; take: TaktEin }; faders: string }
export interface SoundBar {
  bar: number; ms: number;
  low: LowBar | { why: string };
  width: { correlation: number; on: 'master' | 'cue' } | { why: string; dead?: boolean };   // dead: what was measured before no longer holds
}

export type LowEnd =
  | { measured: false; why: string }
  | { measured: true; kick: string; bass: string; bars: number; bars_ago: number; kick_minus_bass_db: number; leads: string; faders: string; advice?: string; not_now?: string };
export type Width =
  | { measured: false; why: string; correlation?: number }
  | { measured: true; bars: number; bars_ago: number; correlation: number; on: 'master' | 'cue'; advice?: string; not_now?: string };
export interface SoundBlock { low_end: LowEnd; width: Width; lines: typeof SOUND_LINES; basis: string }

export const SOUND_BASIS = 'live, over the last up to 16 bars that sounded. low_end: sub band (30-90 Hz) of the kick channel minus the bass channel, each before its fader; '
  + 'the faders named under faders and the trims of stream and place strip are added, EQ, filter, group and insert changes after the tap are not in it. width: correlation of left and right on the master, or on the cue '
  + 'bus while the master is silent, one window of about a third of a second per bar. not_now: why the newest bar was not measured, the values then are from bars_ago. Nothing here has been heard.';

const round = (x: number, digits: number): number => Math.round(x * 10 ** digits) / 10 ** digits;
const WINDOW = SOUND_LINES.mono_bars;

export class SoundBook {
  private lows: (LowBar & { bar: number; ms: number })[] = [];
  private widths: { bar: number; ms: number; correlation: number; on: 'master' | 'cue' }[] = [];
  private lastBar = 0;
  private lowWhy = 'no bar has been measured yet';
  private widthWhy = 'no bar has been measured yet';
  private lowNow: string | null = null;     // why the newest bar was not measured; null: it was
  private widthNow: string | null = null;

  add(s: SoundBar): void {
    if (s.bar < this.lastBar) { this.lows = []; this.widths = []; }   // the clock started over
    this.lastBar = s.bar;
    const fresh = (x: { ms: number }): boolean => s.ms - x.ms < NEW_SET_SILENCE_MS;
    this.lows = this.lows.filter(fresh);
    this.widths = this.widths.filter(fresh);
    this.lowNow = null;
    this.widthNow = null;
    if ('why' in s.low) this.lowWhy = this.lowNow = s.low.why;
    else {
      const silent = [s.low.kick, s.low.bass].filter((x) => !(x.take.rms_db > STILL_RMS_DB));
      if (silent.length > 0) this.lowWhy = this.lowNow = `${silent.map((x) => x.name).join(' and ')} is silent in the ring`;
      else {
        const before = this.lows.at(-1);
        if (before && (before.kick.name !== s.low.kick.name || before.bass.name !== s.low.bass.name)) this.lows = [];
        this.lows = [...this.lows, { ...s.low, bar: s.bar, ms: s.ms }].slice(-WINDOW);
      }
    }
    if ('why' in s.width) {
      this.widthWhy = this.widthNow = s.width.why;
      if (s.width.dead) this.widths = [];
    }
    else {
      const { on } = s.width;
      this.widths = [...this.widths.filter((w) => w.on === on), { ...s.width, bar: s.bar, ms: s.ms }].slice(-WINDOW);
    }
  }

  /** Values older than the longest break, with the newest bar still not measurable, are not the state of the set any more. */
  private stale(bar: number, now: string | null): { measured: false; why: string } | null {
    const ago = this.lastBar - bar;
    return now !== null && ago > SOUND_LINES.stale_bars ? { measured: false, why: `${now} (last measured ${ago} bars ago)` } : null;
  }

  private lowEnd(): LowEnd {
    const last = this.lows.at(-1);
    if (!last) return { measured: false, why: this.lowWhy };
    const stale = this.stale(last.bar, this.lowNow);
    if (stale) return stale;
    if (this.lows.length < SOUND_LINES.min_bars) return { measured: false, why: `only ${this.lows.length} of ${SOUND_LINES.min_bars} bars with kick and bass so far` };
    // the two go in under fixed names: a kick and a bass of one stream label must not collapse into one
    const v = tiefVergleich({ name: 'kick', takte: this.lows.map((x) => x.kick.take) }, { name: 'bass', takte: this.lows.map((x) => x.bass.take) });
    const diff = v.differenz_db!.sub!, line = SOUND_LINES.low_end_db;
    const advice = diff > line ? `the bass sits ${diff.toFixed(1)} dB under the kick below 90 Hz (line ${line}): raise the bass or give it more low end`
      : diff < -line ? `the bass sits ${(-diff).toFixed(1)} dB over the kick below 90 Hz (line ${line}): take the bass down or bring the kick up` : null;
    const leads = v.fuehrt_unter_120_hz === 'kick' ? last.kick.name : v.fuehrt_unter_120_hz === 'bass' ? last.bass.name : 'neither';
    return { measured: true, kick: last.kick.name, bass: last.bass.name, bars: this.lows.length, bars_ago: this.lastBar - last.bar, kick_minus_bass_db: diff, leads,
      faders: last.faders, ...(advice ? { advice } : {}), ...(this.lowNow ? { not_now: this.lowNow } : {}) };
  }

  private width(): Width {
    const last = this.widths.at(-1);
    if (!last) return { measured: false, why: this.widthWhy };
    const stale = this.stale(last.bar, this.widthNow);
    if (stale) return stale;
    const n = this.widths.length, correlation = round(this.widths.reduce((s, w) => s + w.correlation, 0) / n, 2);
    const apart = correlation < SOUND_LINES.apart_below && n >= SOUND_LINES.min_bars;
    if (!apart && n < SOUND_LINES.mono_bars) return { measured: false, why: `only ${n} of ${SOUND_LINES.mono_bars} bars so far`, correlation };
    const advice = apart ? `correlation ${correlation} (line ${SOUND_LINES.apart_below}): it falls apart in mono, narrow the widest part`
      : correlation > SOUND_LINES.mono_above ? `correlation ${correlation} over ${n} bars (line ${SOUND_LINES.mono_above}): almost mono, spread a part above the bass (pan, stereo delay or reverb)` : null;
    return { measured: true, bars: n, bars_ago: this.lastBar - last.bar, correlation, on: last.on, ...(advice ? { advice } : {}), ...(this.widthNow ? { not_now: this.widthNow } : {}) };
  }

  report(): SoundBlock { return { low_end: this.lowEnd(), width: this.width(), lines: SOUND_LINES, basis: SOUND_BASIS }; }
}
