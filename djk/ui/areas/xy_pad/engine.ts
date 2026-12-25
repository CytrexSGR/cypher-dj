// The gesture of the XY pad: one touch at a time, on one target. Touching remembers where the effect stood and glides to the finger; letting go glides
// back, or, for an effect that was off, switches it off at once, lets its tail ring with the values of the gesture and puts them back once it is silent
// (nobody hears that). HOLD keeps the point. A value or switch that somebody else moves while the gesture lasts is theirs from then on: the pad neither
// glides it nor puts it back. Every value here is a position 0..1; what it means is the target's business (targets.ts). No I/O, no timers: the caller
// ticks (area.ts).

/** What the pad may move: one effect. `id` names it, `power` is its on/off switch (null: it has none). */
export interface PadTarget {
  id: string;
  read(key: string): number;
  power(): boolean | null;
  /** Writes positions, and the switch unless `on` is null. */
  write(values: Record<string, number>, on: boolean | null): void;
  /** Values the gesture needs besides the two axes (WET of a unit that stands dry), put back afterwards. */
  extra?(x: string, y: string): Record<string, number>;
  /** The position read() gives once a write of `v` has come back (a note value snaps, a knob is rounded); without it: `v`. */
  settles?(key: string, v: number): number;
  /** How long the effect rings after OFF with the gesture at these positions, in ms. */
  tailMs(values: Record<string, number>): number;
  /** false once the effect is gone (another graph on the channel): the gesture is dropped, nothing is written back. */
  alive?(): boolean;
}

export type PadPhase = 'idle' | 'on' | 'back' | 'tail';
export interface PadState { target: string | null; x: number; y: number; phase: PadPhase; held: boolean; touching: boolean }

export const GLIDE_TAU_MS = 45;    // towards the finger: soft, and there within a tenth of a second
export const GLIDE_BACK_MS = 350;  // back to the stand of before
export const ECHO_MS = 250;        // a write shows in read() and power() within this (the core's echo)
const NEAR = 0.002;
const SWITCH = 'switch';           // the key of the on/off switch among what was written

interface Session {
  target: PadTarget; x: string; y: string; phase: PadPhase;
  saved: Record<string, number>; savedOn: boolean | null;
  cur: { x: number; y: number }; goal: { x: number; y: number }; from: { x: number; y: number };
  since: number; last: number;
  sent: Map<string, { v: number; at: number }[]>;   // what was written lately, to tell the pad's own values from somebody else's
  odd: Set<string>;    // read something else once; twice in a row it is theirs (after a stall the echo is read one tick late)
  hand: Set<string>;   // moved by somebody else since the pad wrote it
}

export class PadGesture {
  private s: Session | null = null;
  private held = false;
  private touching = false;
  private readonly now: () => number;

  constructor(o: { now: () => number }) { this.now = o.now; }

  active(): boolean { return this.s !== null; }

  state(): PadState {
    const s = this.s;
    return { target: s?.target.id ?? null, x: s?.cur.x ?? 0, y: s?.cur.y ?? 0, phase: s?.phase ?? 'idle', held: this.held, touching: this.touching };
  }

  /** A finger, the mouse or a controller knob at (px, py); a null axis stays where it is. The same point again (a resting finger) changes nothing. */
  touch(target: PadTarget, x: string, y: string, px: number | null, py: number | null): void {
    const s = this.s;
    if (s && (s.target.id !== target.id || s.x !== x || s.y !== y)) this.stop();
    this.touching = true;
    if (!this.s) this.start(target, x, y);
    const n = this.s!, again = n.phase !== 'on';
    if (again) for (const k of [...n.hand]) this.adopt(n, k);
    if (px !== null) this.aim(n, 'x', clamp(px), again);
    if (py !== null) this.aim(n, 'y', clamp(py), again);
    if (again) { n.phase = 'on'; n.last = this.now(); this.write(n, { [n.x]: n.cur.x, [n.y]: n.cur.y }, n.savedOn === null ? null : true); }
  }

  release(): void {
    this.touching = false;
    if (!this.held) this.leave();
  }

  hold(on: boolean): void {
    this.held = on;
    if (!on && !this.touching) this.leave();
  }

  /** Puts back at once what is still the pad's (another target or axis is chosen, the server closes). */
  stop(): void {
    const s = this.s;
    if (!s) return;
    this.s = null;
    if (s.target.alive?.() === false) return;
    const values = own(s, s.saved), on = s.hand.has(SWITCH) ? null : s.savedOn;
    if (on !== null || Object.keys(values).length) s.target.write(values, on);
  }

  /** One step of the glide; true while there is something left to do. */
  tick(): boolean {
    const s = this.s;
    if (!s) return false;
    if (s.target.alive?.() === false) { this.s = null; return false; }
    const t = this.now(), dt = Math.max(0, t - s.last);
    s.last = t;
    this.look(s);
    if (s.phase === 'on') {
      const k = 1 - Math.exp(-dt / GLIDE_TAU_MS);
      const step = (c: number, g: number) => (Math.abs(g - c) <= NEAR ? g : c + (g - c) * k);
      const x = step(s.cur.x, s.goal.x), y = step(s.cur.y, s.goal.y);
      if (x !== s.cur.x || y !== s.cur.y) { s.cur = { x, y }; this.write(s, own(s, { [s.x]: x, [s.y]: y }), s.savedOn === null || s.hand.has(SWITCH) ? null : true); }
    } else if (s.phase === 'back') {
      const p = Math.min(1, (t - s.since) / GLIDE_BACK_MS), e = p * p * (3 - 2 * p);
      s.cur = { x: s.from.x + (s.saved[s.x]! - s.from.x) * e, y: s.from.y + (s.saved[s.y]! - s.from.y) * e };
      if (p < 1) this.write(s, own(s, { [s.x]: s.cur.x, [s.y]: s.cur.y }), s.hand.has(SWITCH) ? null : s.savedOn);
      else this.stop();
    } else if (s.phase === 'tail' && (t >= s.since || (s.hand.has(SWITCH) && s.target.power()))) this.stop();   // silent, or taken back into use
    return this.s !== null;
  }

  private start(target: PadTarget, x: string, y: string): void {
    const extra = target.extra?.(x, y) ?? {};
    const saved: Record<string, number> = { [x]: target.read(x), [y]: target.read(y) };
    for (const k of Object.keys(extra)) saved[k] = target.read(k);
    const savedOn = target.power(), cur = { x: saved[x]!, y: saved[y]! }, t = this.now();
    const s: Session = { target, x, y, phase: 'on', saved, savedOn, cur, goal: { ...cur }, from: { ...cur }, since: t, last: t, sent: new Map(), odd: new Set(), hand: new Set() };
    this.s = s;
    for (const [k, v] of Object.entries(saved)) this.note(s, k, v);   // the stand of before is what is read until the echo of the first write
    if (savedOn !== null) this.note(s, SWITCH, Number(savedOn));
    this.write(s, { ...extra, [x]: cur.x, [y]: cur.y }, savedOn === null ? null : true);
  }

  private leave(): void {
    const s = this.s;
    if (!s || s.phase !== 'on') return;
    const t = this.now();
    s.last = t;
    if (s.savedOn === false) {   // off at once: the core closes the input only, what is in the lines rings out
      if (s.hand.has(SWITCH) && s.target.power()) { this.stop(); return; }   // somebody else switched it on meanwhile: theirs
      const values = own(s, { [s.x]: s.cur.x, [s.y]: s.cur.y });
      s.phase = 'tail';
      s.since = t + s.target.tailMs(values);
      this.write(s, values, s.hand.has(SWITCH) ? null : false);
    } else {
      s.phase = 'back';
      s.since = t;
      s.from = { ...s.cur };
    }
  }

  /** The finger on one axis. A new point takes the axis back from a hand, whose value is then the one to return to. */
  private aim(s: Session, axis: 'x' | 'y', p: number, again: boolean): void {
    if (!again && p === s.goal[axis]) return;
    const key = axis === 'x' ? s.x : s.y;
    if (s.hand.has(key)) this.adopt(s, key);
    s.goal[axis] = p;
  }

  private adopt(s: Session, k: string): void {
    s.hand.delete(k);
    s.sent.delete(k);
    if (k === SWITCH) { s.savedOn = s.target.power(); this.note(s, k, Number(s.savedOn)); return; }
    const v = s.target.read(k);
    s.saved[k] = v;
    this.note(s, k, v);
    if (k === s.x) s.cur.x = s.goal.x = v;
    if (k === s.y) s.cur.y = s.goal.y = v;
  }

  private write(s: Session, values: Record<string, number>, on: boolean | null): void {
    if (on === null && !Object.keys(values).length) return;
    for (const [k, v] of Object.entries(values)) this.note(s, k, s.target.settles?.(k, v) ?? v);
    if (on !== null) this.note(s, SWITCH, Number(on));
    s.target.write(values, on);
  }

  private note(s: Session, k: string, v: number): void {
    const at = this.now(), list = s.sent.get(k) ?? [];
    list.push({ v, at });
    forget(list, at);
    s.sent.set(k, list);
    s.odd.delete(k);
  }

  /** Marks what reads differently from everything the pad wrote lately: somebody else has it now. */
  private look(s: Session): void {
    const t = this.now();
    for (const [k, list] of s.sent) {
      forget(list, t);
      if (s.hand.has(k)) continue;
      const v = k === SWITCH ? Number(s.target.power()) : s.target.read(k);
      if (list.some((e) => Math.abs(e.v - v) <= NEAR)) s.odd.delete(k);
      else if (s.odd.has(k)) s.hand.add(k);
      else s.odd.add(k);
    }
  }
}

/** Keeps the writes of the last ECHO_MS and the one before them: anything older cannot be an echo any more. */
const forget = (list: { at: number }[], t: number) => { while (list.length > 1 && list[1]!.at <= t - ECHO_MS) list.shift(); };
const own = (s: { hand: Set<string> }, values: Record<string, number>): Record<string, number> => Object.fromEntries(Object.entries(values).filter(([k]) => !s.hand.has(k)));
const clamp = (v: number) => Math.min(1, Math.max(0, v));
