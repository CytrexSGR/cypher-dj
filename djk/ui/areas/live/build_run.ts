// Follows every effect-chain slot that plays fx-build-up and says when the build starts and when it drops. Pure (no I/O, no clock of its own): it is fed
// with the graph of each slot, the control events of the core (with the BEAT each was applied on) and the beat clock. The rules are those of the block
// (instruments/modular_dsp/src/buildup.rs); the table instruments/modular_dsp/tests/daten/buildup-timing.json holds both to one another.
// What the block hears is the core's business (core/src/chain.cpp): a slot that is switched off, also by the overload protection
// (/e/chain_overload), closes a Build Up with its input and does not compute it: the run is over, no knob reaches the block, and it is reset before it
// is computed again.
import { chainSlotOf } from '../../chain.ts';

export const BUILD_GRAPH = 'fx-build-up';

/** A build as the pages and the agent see it, in beats of the studio clock. `next`: another one is armed and starts on the drop of this one. */
export interface BuildRun { state: 'waiting' | 'building'; start_beat: number; drop_beat: number; gap_beats: number; next?: true }
/** `fired`: this run is new (Fire was pressed, or the build armed behind another one has begun); `dropped_at`: a run ended because it dropped, not
 *  because the graph went or the press was taken back. */
export interface BuildChange { slot: string; run: BuildRun | null; fired?: true; dropped_at?: number }

// The numbers of buildup.rs
const BAR = 4;
const LATE = 0.25;                   // a press or a release this far after its line still counts for it (a sixteenth)
const TAP = 1;                       // let go sooner than this after the press or the start of the build: a tap; a press this close to the end arms the next one
const FADE_SAMPLES = 96;             // the way back to the dry signal (2 ms)
const BARS = [1, 2, 4, 8, 16, 32];
const GAPS = [0, 0.25, 0.5, 1, 4];
const SR = 48000;
/** the knobs of the graph (k<n> = <slot>/bk/<n>) */
const FIRE = 1, BARS_KNOB = 2, GAP_KNOB = 7;
/** a control row the core never reported stands here (signalbox/src/controls.cpp) */
const ROW_DEFAULT = 0.5;
/** the clock reports may differ from the computed beat by rounding, not by this much without having jumped */
const JUMP_BEATS = 0.05;
/** the rows that come with the load of a graph are applied within this many beats of it: they are no press */
const LOAD_BEATS = 0.1;

interface Run { start: number; len: number; gap: number; early: number | null; held: boolean }
interface Slot {
  knobs: Record<number, number>;
  down: boolean;
  pressAt: number;
  since: number;
  run: Run | null;
  /** the build armed in the last beat of the running one, starting where that one ends */
  queued: Run | null;
  said: string;
  /** the <slot>/on row; off: the block is not computed, a knob only changes the row */
  on: boolean;
}

const position = (k: number, top: number): number => Math.min(top, Math.floor(Math.max(0, k * top) + 0.5));
const lengthOf = (k: number): number => BARS[position(k, BARS.length - 1)] * BAR;
const gapOf = (k: number, len: number): number => Math.min(len / 2, GAPS[position(k, GAPS.length - 1)]);
const endOf = (r: Run): number => Math.min(r.early ?? Infinity, r.start + r.len);
const round = (x: number): number => Math.round(x * 1e4) / 1e4;

function barLine(beat: number, eps: number): number {
  const line = Math.floor((beat + eps) / BAR) * BAR;
  return beat - line <= LATE + eps ? line : line + BAR;
}
function earlyDrop(beat: number, bps: number): number {
  const eps = bps * 0.5;
  let line = Math.floor(beat + eps);
  if (beat - line > LATE + eps) line += 1;
  return Math.max(line, beat + FADE_SAMPLES * bps);
}

/** Bars of four beats still to come, as the device counts them; a build that waits has all of them left. */
export function barsLeft(run: BuildRun, beat: number): number {
  return Math.max(0, Math.ceil((run.drop_beat - Math.max(beat, run.start_beat)) / BAR - 1e-3));
}

export class BuildRuns {
  private readonly slots = new Map<string, Slot>();
  private beat: number | null = null;
  private sample = 0;
  private bpm = 128;
  private perS = 0;

  private get bps(): number { return (this.bpm > 0 ? this.bpm : 128) / 60 / SR; }

  private view(s: Slot, now: number): BuildRun | null {
    const r = s.run;
    if (!r) return null;
    return { state: now + this.bps * 0.5 >= r.start ? 'building' : 'waiting', start_beat: round(r.start), drop_beat: round(endOf(r)), gap_beats: r.gap,
      ...(s.queued ? { next: true as const } : {}) };
  }

  /** The change of a slot since the last time it was told, if there is one. */
  private told(slot: string, s: Slot, now: number, extra: { fired?: true; dropped_at?: number } = {}): BuildChange[] {
    const run = this.view(s, now), text = run ? JSON.stringify(run) : '';
    if (text === s.said && !extra.fired) return [];
    s.said = text;
    return [{ slot, run, ...extra }];
  }

  /** A run whose end has passed at `beat` is over: the block let it go on the sample of its end, and a build armed behind it began there. */
  private finish(slot: string, s: Slot, beat: number): BuildChange[] {
    if (!s.run || beat + this.bps * 0.5 < endOf(s.run)) return [];
    const at = round(endOf(s.run));
    s.run = s.queued;
    s.queued = null;
    if (!s.run) return this.told(slot, s, beat, { dropped_at: at });
    // its gap is what the knob says when it begins
    s.run.gap = gapOf(s.knobs[GAP_KNOB], s.run.len);
    return [...this.told(slot, s, beat, { dropped_at: at, fired: true }), ...this.finish(slot, s, beat)];
  }

  /** A build fired now with the knobs as they stand, starting on the bar line `start`. */
  private armed(s: Slot, start: number): Run {
    const len = lengthOf(s.knobs[BARS_KNOB]);
    return { start, len, gap: gapOf(s.knobs[GAP_KNOB], len), early: null, held: true };
  }

  /** The graphs of the slots as they are now: new build-up slots are followed, slots that no longer hold one are dropped. */
  sync(graphs: Record<string, string>, row: (path: string) => number | undefined): BuildChange[] {
    const changes: BuildChange[] = [];
    for (const slot of [...this.slots.keys()]) if (graphs[slot] !== BUILD_GRAPH) changes.push(...this.drop(slot));
    for (const [slot, name] of Object.entries(graphs)) if (name === BUILD_GRAPH && !this.slots.has(slot)) this.follow(slot, row);
    return changes;
  }

  /** A graph was put into the slot (also the same one again): what ran there is gone with the old instance. */
  loaded(slot: string, name: string, row: (path: string) => number | undefined): BuildChange[] {
    const changes = this.drop(slot);
    if (name === BUILD_GRAPH) this.follow(slot, row);
    return changes;
  }

  private drop(slot: string): BuildChange[] {
    const s = this.slots.get(slot);
    this.slots.delete(slot);
    return s?.said ? [{ slot, run: null }] : [];
  }

  private follow(slot: string, row: (path: string) => number | undefined): void {
    if (!chainSlotOf(slot)) return;
    const knobs: Record<number, number> = {};
    for (const n of [FIRE, BARS_KNOB, GAP_KNOB]) knobs[n] = row(`${slot}/bk/${n}`) ?? ROW_DEFAULT;
    // a switch that is on when the device loads is no press: it has to be let go first
    this.slots.set(slot, { knobs, down: knobs[FIRE] > 0.5, pressAt: 0, since: this.beat ?? -Infinity, run: null, queued: null, said: '',
      on: (row(`${slot}/on`) ?? 1) >= 0.5 });
  }

  /** The switch as the block sees it at `at` (`switch` of buildup.rs); true when that fired a new run. */
  private turn(s: Slot, on: boolean, at: number): true | undefined {
    if (on === s.down) return;
    s.down = on;
    if (at <= s.since + LOAD_BEATS) return;
    const bps = this.bps, eps = bps * 0.5, run = s.run;
    if (!on) {
      // the hold counts from the start of the build: let go earlier and it was a tap
      const newest = s.queued ?? run;
      if (!newest) return;
      const held = newest.held && at - Math.max(s.pressAt, newest.start) >= TAP - eps;
      newest.held = false;
      if (held) newest.early ??= earlyDrop(at, bps);
      return;
    }
    s.pressAt = at;
    if (s.queued) s.queued = null;   // a second press takes the build that waits behind the running one back
    else if (!run) {
      s.run = this.armed(s, barLine(at, eps));
      return true;
    } else if (at + eps < run.start) s.run = null;
    else if (run.early === null && endOf(run) - at <= TAP + eps) s.queued = this.armed(s, barLine(endOf(run), eps));
    else {
      run.early ??= earlyDrop(at, bps);
      run.held = false;
    }
  }

  /** The slot goes off at `at`: what ran there is gone, also a build armed behind it. */
  private off(slot: string, s: Slot, at: number): BuildChange[] {
    const changes = this.finish(slot, s, at - this.bps);
    s.on = false;
    s.run = s.queued = null;
    return [...changes, ...this.told(slot, s, at)];
  }

  /** The overload protection switched the slot off (/e/chain_overload). */
  cut(slot: string): BuildChange[] {
    const s = this.slots.get(slot);
    return s ? this.off(slot, s, this.now) : [];
  }

  /** A control event of the core: `path` was set to `value` on `beat`. */
  control(path: string, value: number, beat: number): BuildChange[] {
    if (path.endsWith('/on')) {
      const slot = path.slice(0, -'/on'.length), s = this.slots.get(slot);
      if (!s) return [];
      if (!(value >= 0.5)) return this.off(slot, s, Number.isFinite(beat) ? beat : this.now);
      if (!s.on) {   // the reset block wants the switch let go before a press
        s.on = true;
        s.down = s.knobs[FIRE] > 0.5;
      }
      return [];
    }
    const m = /^(.+)\/bk\/(\d+)$/.exec(path);
    const slot = m?.[1] ?? '', knob = Number(m?.[2]);
    const s = this.slots.get(slot);
    if (!s || (knob !== FIRE && knob !== BARS_KNOB && knob !== GAP_KNOB) || !Number.isFinite(value)) return [];
    const at = Number.isFinite(beat) ? beat : this.beat ?? 0;
    const bps = this.bps, eps = bps * 0.5;
    s.knobs[knob] = value;
    const changes = this.finish(slot, s, at - bps);
    if (!s.on) return changes;
    const run = s.run, newest = s.queued ?? run;
    if (knob === BARS_KNOB && newest && Math.abs(at - s.pressAt) < eps) {   // turned on the sample of the press
      newest.len = lengthOf(value);
      newest.gap = gapOf(s.knobs[GAP_KNOB], newest.len);
    }
    if (knob === GAP_KNOB && run && (at + eps < run.start || at + eps < run.start + run.len - BAR)) run.gap = gapOf(value, run.len);
    const fired = knob === FIRE ? this.turn(s, value > 0.5, at) : undefined;
    return [...changes, ...this.told(slot, s, at, fired ? { fired } : {})];
  }

  /** The beat clock: `beat` at `sample` of the core. A step the tempo does not explain is a jump of the clock. */
  clock(beat: number, sample: number, bpm: number, bpmPerS = 0): BuildChange[] {
    if (!Number.isFinite(beat) || !Number.isFinite(sample)) return [];
    const changes: BuildChange[] = [];
    if (this.beat !== null) {
      const t = Math.max(0, sample - this.sample) / SR;   // the sample count starts again with a new set
      const expected = this.beat + (this.bpm * t + 0.5 * this.perS * t * t) / 60;
      if (Math.abs(beat - expected) > JUMP_BEATS) changes.push(...this.jumped(beat - expected, expected, beat));
    }
    this.beat = beat;
    this.sample = sample;
    if (bpm > 0) this.bpm = bpm;
    this.perS = Number.isFinite(bpmPerS) ? bpmPerS : 0;
    for (const [slot, s] of this.slots) {
      if (beat > s.since + LOAD_BEATS) s.since = -Infinity;
      changes.push(...this.finish(slot, s, beat));
      if (s.run) changes.push(...this.told(slot, s, beat));
    }
    return changes;
  }

  /** The beat stepped by `by`: a running build keeps what it has done and ends on a bar line of the new clock. */
  private jumped(by: number, expected: number, beat: number): BuildChange[] {
    const changes: BuildChange[] = [];
    const bps = this.bps;
    for (const [slot, s] of this.slots) {
      changes.push(...this.finish(slot, s, expected - bps));
      s.since = -Infinity;
      s.pressAt += by;
      const run = s.run;
      if (!run) continue;
      const done = expected - run.start;
      run.start = done >= 0 ? Math.ceil((beat - done) / BAR - 0.01) * BAR : barLine(beat, bps * 0.5);
      if (run.early !== null) run.early = earlyDrop(beat, bps);
      if (s.queued) s.queued.start = barLine(endOf(run), bps * 0.5);
    }
    return changes;
  }

  /** The beat of the last clock report, 0 before the first. */
  get now(): number { return this.beat ?? 0; }

  run(slot: string): BuildRun | null {
    const s = this.slots.get(slot);
    return s ? this.view(s, this.now) : null;
  }

  runs(): Record<string, BuildRun> {
    const out: Record<string, BuildRun> = {};
    for (const [slot, s] of this.slots) { const r = this.view(s, this.now); if (r) out[slot] = r; }
    return out;
  }
}
