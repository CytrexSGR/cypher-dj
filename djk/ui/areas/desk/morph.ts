// The morph fader: two remembered states of the knobs he touched, A and B, and one position 0..1 between them.
//
// A state is every knob value the studio knows at the moment the key is pressed. Only a knob that differs between A and B AND that HE moved after
// the earlier of the two presses takes part: what the agent or an automation changes meanwhile stays out. Faders, switches and the headphone rows
// never take part (a fader is a level he rides with his own hand). A knob that anybody else has moved (his mouse or controller, the agent, a track, a
// scene) stands somewhere the morph did not put it: it leaves the morph until the next press instead of jumping.
// An absolute fader takes over softly: it does nothing until it meets the position the sound stands at (0 after A, 1 after B), as the other faders of
// the studio do; an endless knob moves from there at once.
//
// Keys are control rows ("deck/1/filter") or machine knobs ("m/<place>/<track>/<param>"). Nothing is stored in a pattern kit or in the project: rows
// are written like a throw, machine knobs as live values (POST /maschine/live). Pure apart from what the source reads.
export interface Stored { seq: number; values: ReadonlyMap<string, number> }
export interface Change { key: string; value: number }
export interface MorphState { a: boolean; b: boolean; x: number; knobs: number }

const EPS = 1e-4;
const DB_FLOOR = -60;   // the bottom of the way between "off" (-200 dB) and a level
const CATCH = 0.03;     // an absolute fader this close to the position has met it
/** The core reports a write late: a value the morph put on a knob this recently still counts as its own. */
export const REPORT_MS = 1500;
const SAME = 0.01, SAME_DB = 0.1;   // a knob this close to what was put there has not been moved

export interface MorphSource {
  values(): Map<string, number>;                     // every knob value known now
  current(): (key: string) => number | undefined;    // the same, asked knob by knob
  fallback(key: string): number | undefined;         // the value of a knob nobody has reported yet
  isDb(key: string): boolean;
  held(key: string): boolean;                        // a grip of the desk has the knob, or has just let it go: neither written nor judged
  now(): number;
}

export class Morph {
  private readonly source: MorphSource;
  private a: Stored | null = null;
  private b: Stored | null = null;
  private x = 0;
  private engaged = false;
  private lastFader: number | null = null;
  private seq = 0;
  private readonly touched = new Map<string, number>();   // key -> order of his last touch
  private readonly left = new Set<string>();              // moved by somebody else since the last store
  private written = new Map<string, number>();            // what the morph wrote last
  private readonly trail = new Map<string, { v: number; at: number }[]>();   // what stood on a knob and what the morph wrote there lately
  private stands: 'a' | 'b' = 'a';                        // the state the sound stood at when the last one was stored

  constructor(source: MorphSource) { this.source = source; }

  /** His hand moved this knob (a controller grip or the page). */
  touch(key: string): void { this.touched.set(key, ++this.seq); }

  /** A hardware grip on a knob that takes part: it leaves until the next store (a mere touch at the value the morph wrote does not). */
  grip(key: string, value: number): void {
    const w = this.written.get(key);
    if (w !== undefined && Math.abs(w - value) > 0.01) { this.left.add(key); this.written.delete(key); }
  }

  store(slot: 'a' | 'b'): void {
    const s: Stored = { seq: ++this.seq, values: this.source.values() };
    if (slot === 'a') this.a = s; else this.b = s;
    this.x = slot === 'a' ? 0 : 1;
    this.stands = slot;
    this.engaged = false;
    this.forget();
  }

  private forget(): void { this.left.clear(); this.written.clear(); this.trail.clear(); }

  /** The state of the core is gone (restart): nothing is known to differ any more. */
  reset(): void { this.a = null; this.b = null; this.x = 0; this.engaged = false; this.forget(); this.touched.clear(); }

  private plan(): { key: string; a: number; b: number }[] {
    if (!this.a || !this.b) return [];
    const since = Math.min(this.a.seq, this.b.seq);
    const out: { key: string; a: number; b: number }[] = [];
    for (const [key, at] of this.touched) {
      if (at < since || this.left.has(key)) continue;
      const a = this.a.values.get(key) ?? this.source.fallback(key), b = this.b.values.get(key) ?? this.source.fallback(key);
      if (a !== undefined && b !== undefined && Math.abs(a - b) > EPS) out.push({ key, a, b });
    }
    return out;
  }

  private at(key: string, a: number, b: number, x: number): number {
    if (x <= 0) return a;
    if (x >= 1) return b;
    const [u, v] = this.source.isDb(key) ? [Math.max(a, DB_FLOOR), Math.max(b, DB_FLOOR)] : [a, b];
    return Math.round((u + (v - u) * x) * 1e5) / 1e5;
  }

  // Whether the knob stands outside everything the morph has lately put there (nothing written yet: the stored state the sound stood at).
  private moved(key: string, current: number | undefined, standing: number, now: number): boolean {
    if (current === undefined) return false;
    const t = this.trail.get(key);
    while (t && t.length > 1 && t[1].at <= now - REPORT_MS) t.shift();   // keep what stood when the window began
    const seen = t ? t.map((e) => e.v) : [standing];
    const slack = this.source.isDb(key) ? SAME_DB : SAME;
    return current < Math.min(...seen) - slack || current > Math.max(...seen) + slack;
  }

  /** Move to position `x`: the knobs to write (only those whose value changes). A knob somebody else has moved drops out instead. */
  set(x: number): Change[] {
    this.x = Math.min(1, Math.max(0, x));
    const out: Change[] = [];
    const plan = this.plan(), current = this.source.current(), now = this.source.now();
    for (const { key, a, b } of plan) {
      if (this.source.held(key)) continue;
      const standing = this.stands === 'a' ? a : b;
      if (this.moved(key, current(key), standing, now)) { this.left.add(key); this.written.delete(key); continue; }
      const value = this.at(key, a, b, this.x), was = this.written.get(key);
      if (was !== undefined && Math.abs(was - value) <= EPS) continue;
      this.written.set(key, value);
      const t = this.trail.get(key) ?? [{ v: standing, at: now }];
      t.push({ v: value, at: now });
      this.trail.set(key, t);
      out.push({ key, value });
    }
    return out;
  }

  /** An absolute fader at `pos` (0..1): soft takeover, then like set(). */
  fader(pos: number): Change[] {
    const last = this.lastFader;
    this.lastFader = pos;
    if (!this.a || !this.b) return [];
    if (!this.engaged) {
      if (Math.abs(pos - this.x) > CATCH && !(last !== null && (last - this.x) * (pos - this.x) <= 0)) return [];
      this.engaged = true;
    }
    return this.set(pos);
  }

  /** An endless knob: `delta` of the way. */
  step(delta: number): Change[] {
    if (!this.a || !this.b) return [];
    this.engaged = false;
    return this.set(this.x + delta);
  }

  state(): MorphState { return { a: this.a !== null, b: this.b !== null, x: Math.round(this.x * 1000) / 1000, knobs: this.plan().length }; }
}
