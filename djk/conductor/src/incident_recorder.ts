// Incident recorder: decides once per second whether the core counter of frame gaps rose, joins the gap events
// (/e/luecke) to it, and writes one line per incident second with the load picture around it. Pure: no fs, no timers,
// no /proc; everything goes through RecorderDeps, so the leitstand wires the real sources and the tests fake them.

export const INCIDENT_FIELDS = ['kind', 'time', 'mono_ns', 'boot_id', 'instance', 'generation', 'sample', 'cycle',
  'counter_delta', 'gaps', 'driver_jumps', 'unmatched', 'events_lost', 'gaps_total', 'skipped_periods', 'cb_max_us',
  'cb_p99_us', 'wake_max_us', 'load_avg', 'top_studio_cpu', 'picture_age_s', 'hand_log_tail', 'playing', 'context'] as const;

export interface TopProcess { pid: number; comm: string; cpu_pct: number }   // share of one CPU over the sample, summed over its threads on studio CPUs
export interface LoadPicture { load_avg: [number, number, number]; top_studio_cpu: TopProcess[]; picture_error?: string }
export type IncidentContext = 'normal' | 'startup';
export interface IncidentLine {
  kind: 'gap'; time: string /* ISO 8601 local with offset */; mono_ns: number; boot_id: string;
  instance: string; generation: number; sample: number; cycle: number;
  counter_delta: number;   // increase of frame_luecken covered by this line
  gaps: number;            // /e/luecke with zyklen > 0 covered by this line
  driver_jumps: number;    // /e/luecke with zyklen == 0 covered by this line
  unmatched: number;       // counter_delta - gaps - driver_jumps
  events_lost: number;     // increase of ereignisse_verloren covered by this line
  gaps_total: number; skipped_periods: number; cb_max_us: number; cb_p99_us: number; wake_max_us: number;
  load_avg: [number, number, number]; top_studio_cpu: TopProcess[]; picture_age_s: number; hand_log_tail: unknown[];
  playing: boolean; context: IncidentContext; picture_error?: string;
}
export type RecordLine = IncidentLine
  | { kind: 'recorder_start' | 'recorder_stop' | 'core_gone' | 'core_back'; time: string; mono_ns: number; boot_id: string; instance: string; generation: number | null }
  | { kind: 'baseline'; time: string; mono_ns: number; boot_id: string; instance: string; generation: number; gaps_total: number }
  | { kind: 'tally'; time: string; mono_ns: number; boot_id: string; instance: string; run_s: number; play_s: number;
      gaps: number; gaps_playing: number; driver_jumps: number; counter: number; events_lost: number };   // all cumulative since recorder_start

export const RECEIPT_WINDOW_MS = 2000;
const PICTURE_MAX_AGE_MS = 5000;     // the /proc scan runs at most this often, however many incident seconds follow each other
const KERN_STALE_MS = 2000;          // no /zustand/kern for longer than this: the tick decides nothing
const STARTUP_MS = 5000;             // gaps this soon after the first /zustand/kern of a new generation are "startup"
const TALLY_EVERY_TICKS = 60;

function num(v: unknown, fallback = 0): number {
  if (typeof v === 'bigint') return Number(v);
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

// The playing rule, shared by the recorder and the replay: a deck in status 2..5 (as Spiegel.laeuft), the arrangement in
// status 2, or an /erz/quittung with eingefuegt > 0 within the last RECEIPT_WINDOW_MS.
export class PlayingTracker {
  private decks = new Set<number>();
  private arr = false;
  private receiptUntil = -Infinity;

  observe(address: string, fields: Record<string, unknown>, nowMs: number): void {
    switch (address) {
      case '/zustand/deck': {
        const deck = num(fields.deck, -1);
        const status = num(fields.status, 0);
        if (status >= 2 && status <= 5) this.decks.add(deck); else this.decks.delete(deck);
        break;
      }
      case '/zustand/arr':
        this.arr = num(fields.status, 0) === 2;
        break;
      case '/erz/quittung':
        if (num(fields.eingefuegt, 0) > 0) this.receiptUntil = nowMs + RECEIPT_WINDOW_MS;
        break;
    }
  }

  playing(nowMs: number): boolean {
    return this.decks.size > 0 || this.arr || nowMs <= this.receiptUntil;
  }
}

export interface RecorderDeps {
  nowMs(): number; monoNs(): number; bootId: string; instance: string;
  picture(): Promise<LoadPicture>; handTail(): Promise<unknown[]>; write(line: RecordLine): void;
}
// monoNs must be the journal's clock: the leitstand passes `jetztNs` from ./time.ts (process.hrtime.bigint, CLOCK_MONOTONIC),
// the same function that stamps journal `mono_ns`.

interface Bundle { atMs: number; promise: Promise<{ pic: LoadPicture; tail: unknown[] }>; value: { pic: LoadPicture; tail: unknown[] } | null }

interface Pending {
  openedTick: number; context: IncidentContext; bundle: Bundle; pictureAgeS: number; claimed: boolean;
  counter: number; gaps: number; jumps: number; lost: number;
  generation: number; sample: number; quantum: number; gapsTotal: number; skipped: number;
  cbMax: number; cbP99: number; wakeMax: number;
}

function isoLocal(ms: number): string {
  const d = new Date(ms);
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const a = Math.abs(off);
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}${sign}${p(Math.floor(a / 60))}:${p(a % 60)}`;
}

export class IncidentRecorder {
  private deps: RecorderDeps;
  private started = false;
  private stopped = false;
  private ticks = 0;
  private playTicks = 0;
  private tracker = new PlayingTracker();
  private kern: Record<string, unknown> | null = null;
  private lastKernMs = -Infinity;
  private obsGen: number | null = null;       // generation of the latest observed /zustand/kern
  private obsGenFirstMs = 0;                  // when that generation was first observed
  private baselineGen: number | null = null;  // null until the first baseline after start()
  private lastCounter = 0;
  private lastLost = 0;
  private genStartMs: number | null = null;   // start of the startup window; null for a leitstand start into a running generation
  private evGaps = 0;
  private evJumps = 0;
  private pending: Pending | null = null;
  private cache: Bundle | null = null;
  private core: 'back' | 'gone' = 'back';
  private tallies = { gaps: 0, gaps_playing: 0, driver_jumps: 0, counter: 0, events_lost: 0 };
  private writeFailed = false;

  constructor(deps: RecorderDeps) { this.deps = deps; }

  observe(address: string, fields: Record<string, unknown>): void {
    if (this.stopped) return;
    const now = this.deps.nowMs();
    this.tracker.observe(address, fields, now);
    if (address === '/zustand/kern') {
      this.kern = fields;
      this.lastKernMs = now;
      const gen = num(fields.generation, 0);
      if (gen !== this.obsGen) { this.obsGen = gen; this.obsGenFirstMs = now; }
    } else if (address === '/e/luecke') {
      if (num(fields.zyklen, 0) > 0) this.evGaps++; else this.evJumps++;
    }
  }

  coreState(state: 'gone' | 'back'): void {
    if (!this.started || this.stopped || state === this.core) return;
    this.core = state;
    this.emit({ ...this.head(), kind: state === 'gone' ? 'core_gone' : 'core_back', generation: this.baselineGen });
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.emit({ ...this.head(), kind: 'recorder_start', generation: this.obsGen });
  }

  async tick(): Promise<void> {
    if (!this.started || this.stopped) return;
    try {
      const now = this.deps.nowMs();
      this.ticks++;
      if (this.tracker.playing(now)) this.playTicks++;
      const tallyDue = this.ticks % TALLY_EVERY_TICKS === 0;
      if (this.kern && now - this.lastKernMs <= KERN_STALE_MS) await this.decide(this.kern, now, this.ticks);
      if (tallyDue) this.emitTally();
    } catch (e) {
      console.error(`incident recorder: tick failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  stop(_reason: string): void {
    if (!this.started || this.stopped) return;
    const p = this.pending;
    this.pending = null;
    if (p && !p.claimed) {
      p.claimed = true;
      // no await here: use the picture when it is already in, else an empty one
      const v = p.bundle.value ?? { pic: { load_avg: [0, 0, 0] as [number, number, number], top_studio_cpu: [], picture_error: 'stopped before the picture was ready' }, tail: [] };
      this.emitGap(p, v);
    }
    this.emitTally();
    this.emit({ ...this.head(), kind: 'recorder_stop', generation: this.baselineGen });
    this.stopped = true;
  }

  // ---- decisions ----

  private async decide(k: Record<string, unknown>, now: number, tickNo: number): Promise<void> {
    const gen = num(k.generation, 0);
    const cur = num(k.frame_luecken, 0);
    const lostNow = num(k.ereignisse_verloren, 0);
    const first = this.baselineGen === null;
    const newGen = !first && gen !== this.baselineGen;
    const drop = !first && !newGen && cur < this.lastCounter;

    if (first || newGen || drop) {
      const flush = this.pending;
      this.pending = null;
      this.evGaps = 0; this.evJumps = 0;      // open events of this tick go with the baseline
      this.baselineGen = gen; this.lastCounter = cur; this.lastLost = lostNow;
      this.genStartMs = newGen ? this.obsGenFirstMs : drop ? now : null;
      if (flush) await this.finish(flush);
      this.emit({ ...this.head(), kind: 'baseline', generation: gen, gaps_total: cur });
      return;
    }

    const delta = cur - this.lastCounter;
    const lost = Math.max(0, lostNow - this.lastLost);
    this.lastCounter = cur; this.lastLost = lostNow;
    const g = this.evGaps, j = this.evJumps;
    this.evGaps = 0; this.evJumps = 0;

    let p = this.pending;
    if (!p && (delta > 0 || g + j > 0)) p = this.open(now, tickNo);
    if (!p) return;
    p.counter += delta; p.gaps += g; p.jumps += j; p.lost += lost;
    p.generation = gen; p.sample = num(k.sample); p.quantum = num(k.quantum); p.gapsTotal = cur; p.skipped = num(k.ausgelassene_perioden);
    p.cbMax = Math.max(p.cbMax, num(k.cb_max_us)); p.cbP99 = Math.max(p.cbP99, num(k.cb_p99_us)); p.wakeMax = Math.max(p.wakeMax, num(k.aufwach_max_us));

    const matched = p.counter === p.gaps + p.jumps;
    const held = p.openedTick < tickNo;
    if (matched || held) await this.finish(p);
  }

  private open(now: number, tickNo: number): Pending {
    let b = this.cache;
    if (!b || now - b.atMs >= PICTURE_MAX_AGE_MS) b = this.cache = this.fetchBundle(now);
    const p: Pending = {
      openedTick: tickNo,
      context: this.genStartMs !== null && now - this.genStartMs < STARTUP_MS ? 'startup' : 'normal',
      bundle: b, pictureAgeS: Math.floor((now - b.atMs) / 1000), claimed: false,
      counter: 0, gaps: 0, jumps: 0, lost: 0,
      generation: 0, sample: 0, quantum: 0, gapsTotal: 0, skipped: 0, cbMax: 0, cbP99: 0, wakeMax: 0,
    };
    this.pending = p;
    return p;
  }

  private fetchBundle(now: number): Bundle {
    const pic = (async (): Promise<LoadPicture> => {
      try { return await this.deps.picture(); }
      catch (e) { return { load_avg: [0, 0, 0], top_studio_cpu: [], picture_error: e instanceof Error ? e.message : String(e) }; }
    })();
    const tail = (async (): Promise<unknown[]> => {
      try { return await this.deps.handTail(); } catch { return []; }
    })();
    const b: Bundle = { atMs: now, value: null, promise: Promise.all([pic, tail]).then(([pc, tl]) => ({ pic: pc, tail: tl })) };
    void b.promise.then((v) => { b.value = v; });
    return b;
  }

  private async finish(p: Pending): Promise<void> {
    const v = await p.bundle.promise;
    if (p.claimed) return;
    p.claimed = true;
    if (this.pending === p) this.pending = null;
    this.emitGap(p, v);
  }

  // ---- lines ----

  private head(): { time: string; mono_ns: number; boot_id: string; instance: string } {
    return { time: isoLocal(this.deps.nowMs()), mono_ns: this.deps.monoNs(), boot_id: this.deps.bootId, instance: this.deps.instance };
  }

  private emitGap(p: Pending, v: { pic: LoadPicture; tail: unknown[] }): void {
    const now = this.deps.nowMs();
    const playing = this.tracker.playing(now);
    const line: IncidentLine = {
      kind: 'gap', ...this.head(), generation: p.generation, sample: p.sample,
      cycle: p.quantum > 0 ? Math.floor(p.sample / p.quantum) : 0,
      counter_delta: p.counter, gaps: p.gaps, driver_jumps: p.jumps, unmatched: p.counter - p.gaps - p.jumps,
      events_lost: p.lost, gaps_total: p.gapsTotal, skipped_periods: p.skipped,
      cb_max_us: p.cbMax, cb_p99_us: p.cbP99, wake_max_us: p.wakeMax,
      load_avg: v.pic.load_avg, top_studio_cpu: v.pic.top_studio_cpu, picture_age_s: p.pictureAgeS,
      hand_log_tail: v.tail, playing, context: p.context,
    };
    if (v.pic.picture_error !== undefined) line.picture_error = v.pic.picture_error;
    this.tallies.gaps += p.gaps;
    if (playing) this.tallies.gaps_playing += p.gaps;
    this.tallies.driver_jumps += p.jumps;
    this.tallies.counter += p.counter;
    this.tallies.events_lost += p.lost;
    this.emit(line);
  }

  private emitTally(): void {
    this.emit({ ...this.head(), kind: 'tally', run_s: this.ticks, play_s: this.playTicks, ...this.tallies });
  }

  // a failing writer is one stderr line (again after a success), never an exception into the leitstand
  private emit(line: RecordLine): void {
    try {
      this.deps.write(line);
      this.writeFailed = false;
    } catch (e) {
      if (!this.writeFailed) console.error(`incident recorder: write failed: ${e instanceof Error ? e.message : String(e)}`);
      this.writeFailed = true;
    }
  }
}
