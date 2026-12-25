// Note repeat on a groove machine: POST /maschine/note with `repeat` (the spacing in beats). The core plays the hits sample-exactly (/k/arr/roll); this file
// gives it the grid beat of the first hit from the project clock, the swing of the machine, and writes the hits into an armed take, computed from the same
// grid, so a late timer of the server never moves a note. A roll that is not repeated within ROLL_LEASE_MS ends here and, on its own, in the core.
import type { MaschinenAufnahme } from './machine_recording.ts';
import type { PlatzNr } from './machine_notes.ts';

/** The spacings a roll may have, in beats: 1/4, 1/8, 1/8 triplet, 1/16, 1/16 triplet, 1/32, 1/32 triplet, 1/64. */
export const ROLL_LENGTHS: readonly number[] = [1, 1 / 2, 1 / 3, 1 / 4, 1 / 6, 1 / 8, 1 / 12, 1 / 16];
export const ROLL_LEASE_MS = 2000;       // the core's lease (roll_table.h)
export const ROLL_EARLY_BEATS = 0.12;    // a press this little behind a grid beat still sounds as that beat
const EARLY_SHARE = 0.3;                 // and never more than this share of the spacing
const SWUNG = 0.25;                      // the swing moves every second sixteenth and nothing else
const TICK_MS = 40;
const EPS = 1e-6;

/** The exact spacing for a requested value (rounded forms like 0.3333 count), 0 for "end", null for anything else. */
export function rollLength(x: unknown): number | null {
  if (x === 0) return 0;
  if (typeof x !== 'number' || !Number.isFinite(x)) return null;
  return ROLL_LENGTHS.find((v) => Math.abs(v - x) < 5e-4) ?? null;
}

/** The grid beat of the first hit of a roll pressed at `now`: the one just behind when the press is only a little late, else the next one. */
export function firstGridBeat(now: number, len: number): number {
  const behind = Math.floor(now / len + EPS) * len;
  return now - behind <= Math.min(len * EARLY_SHARE, ROLL_EARLY_BEATS) ? behind : behind + len;
}

/** The beat hit k of a roll sounds at (swing 0.5..0.8), as the core computes it. */
export function hitBeat(k: number, len: number, swing: number): number {
  return k * len + (Math.abs(len - SWUNG) < EPS && Math.abs(k % 2) === 1 ? len * (2 * swing - 1) : 0);
}

/** The first grid point of a running roll after its spacing changed: after `now`, and not on top of the hit that sounded last (as the core does it). */
export function nextGridBeat(now: number, len: number, swing: number, last: number | null): number {
  const from = last !== null && last <= now + EPS ? last + len / 2 : now;
  let k = Math.floor(now / len) - 1;
  while (hitBeat(k, len, swing) <= now + EPS || hitBeat(k, len, swing) < from - EPS) k++;
  return k * len;
}

// last: the beat of the hit that passed last; once: ended before its first hit, which the core still plays
interface Roll { platz: PlatzNr; spur_id: string; ton: number; vel: number; len: number; swing: number; k: number; seen: number; last: number | null; once: boolean }
export interface RollClock { beatJetzt(): number | null; aufnahme: MaschinenAufnahme; now?(): number }

export class MaschinenRollen {
  private readonly rolls = new Map<string, Roll>();
  private timer: ReturnType<typeof setInterval> | null = null;
  clock: RollClock;
  constructor(clock: RollClock) { this.clock = clock; }

  private now(): number { return this.clock.now?.() ?? Date.now(); }
  private key(platz: PlatzNr, spur_id: string, ton: number): string { return `${platz}/${spur_id}/${ton}`; }

  /** Starts a roll or repeats it (new velocity, lease renewed; the grid moves only with a new spacing). Returns the grid beat of its next hit. */
  set(platz: PlatzNr, spur_id: string, ton: number, vel: number, len: number, swing: number, beat: number): number {
    const key = this.key(platz, spur_id, ton);
    const running = this.rolls.get(key);
    if (running && Math.abs(running.len - len) >= EPS) this.tick();   // what has passed on the old grid is recorded before it is left
    const alt = this.rolls.get(key);
    const gleich = alt !== undefined && Math.abs(alt.len - len) < EPS;
    const last = alt?.last ?? null;
    const k = gleich ? alt.k : Math.round((alt ? nextGridBeat(beat, len, swing, last) : firstGridBeat(beat, len)) / len);
    this.rolls.set(key, { platz, spur_id, ton, vel, len, swing, k, seen: this.now(), last, once: false });
    if (!this.timer) { this.timer = setInterval(() => this.tick(), TICK_MS); this.timer.unref?.(); }
    return k * len;
  }

  /** Ends the roll of that note; false when none ran. The hits up to now are recorded first. A roll that has not sounded keeps its first hit, as in the core. */
  end(platz: PlatzNr, spur_id: string, ton: number): boolean {
    const key = this.key(platz, spur_id, ton);
    if (!this.rolls.has(key)) return false;
    this.tick();
    const r = this.rolls.get(key);
    if (!r) return false;
    if (r.last === null && this.clock.beatJetzt() !== null) r.once = true;
    else this.rolls.delete(key);
    this.halte();
    return true;
  }

  has(platz: PlatzNr, spur_id: string, ton: number): boolean { return this.rolls.has(this.key(platz, spur_id, ton)); }

  private halte(): void {
    if (this.rolls.size === 0 && this.timer) { clearInterval(this.timer); this.timer = null; }
  }

  /** Records every hit whose beat has passed; drops the rolls nobody repeated. */
  tick(): void {
    const beat = this.clock.beatJetzt(), now = this.now();
    for (const [key, r] of this.rolls) {
      if (now - r.seen > ROLL_LEASE_MS) { this.rolls.delete(key); continue; }
      if (beat === null) continue;
      if (Math.abs(beat - r.k * r.len) > 8) r.k = Math.ceil(beat / r.len - EPS);   // the beat axis jumped
      for (let i = 0; i < 64; i++) {
        const b = hitBeat(r.k, r.len, r.swing);
        if (b > beat + EPS) break;
        this.clock.aufnahme.rollHit(r.spur_id, r.ton, r.vel, b, r.len);
        r.last = b;
        r.k++;
        if (r.once) { this.rolls.delete(key); break; }
      }
    }
    this.halte();
  }
}

const VON = new WeakMap<MaschinenAufnahme, MaschinenRollen>();
/** The rolls that belong to one recorder (one per machine area). */
export function rollenVon(clock: RollClock): MaschinenRollen {
  let r = VON.get(clock.aufnahme);
  if (!r) { r = new MaschinenRollen(clock); VON.set(clock.aufnahme, r); }
  return r;
}
