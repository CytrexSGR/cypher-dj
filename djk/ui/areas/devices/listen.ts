// The level of the capture inputs while a device is being set up (spec 2026-12-23 3.1): one `pw-record` per source node, all its channels, raw floats on
// its stdout. It is a recording of its own, never a link into the core, so nothing that is only listened to can be heard or fed back. It runs only while
// somebody asks: a source that is not asked for any more is stopped, and all of them after `idleMs` without a question.
import { spawn as spawnProcess } from 'node:child_process';

export interface ListenSource { node: string; channels: number; positions?: readonly string[] }
export interface ChannelLevel { now_db: number; max_db: number }
export interface Recorder {
  stdout: { on(event: 'data', f: (b: Buffer) => void): unknown };
  on(event: 'exit' | 'error', f: (x: unknown) => void): unknown;
  kill(): unknown;
}
export interface ListenerOptions { spawn?: (args: string[]) => Recorder; clock?: () => number; idleMs?: number; log?: (line: Record<string, unknown>) => void }

const NOW_MS = 300, MAX_MS = 4000, RETRY_MS = 2000, FLOOR_DB = -200;
const db = (peak: number): number => (peak > 0 ? Math.max(FLOOR_DB, 20 * Math.log10(peak)) : FLOOR_DB);

export function recordArgs(s: ListenSource): string[] {
  const map = s.positions?.length === s.channels && s.positions.every((p) => /^[A-Za-z0-9]+$/.test(p)) ? ['--channel-map', s.positions.join(',')] : [];
  return ['--target', s.node, '--raw', '--format', 'f32', '--rate', '48000', '--channels', String(s.channels), ...map, '--latency', '50ms',
    '-P', '{ node.name = "cypherdj-listen", node.dont-reconnect = true, node.dont-fallback = true, state.restore-props = false }', '-'];
}
const pwRecord = (args: string[]): Recorder => spawnProcess('pw-record', args, { stdio: ['ignore', 'pipe', 'ignore'] }) as unknown as Recorder;

interface Running { child: Recorder | null; endedAt: number; channels: number; rest: Buffer; blocks: { at: number; peaks: number[] }[] }

export class Listener {
  private readonly m = new Map<string, Running>();
  private timer: NodeJS.Timeout | null = null;
  private readonly opt: ListenerOptions;
  private readonly clock: () => number;
  constructor(opt: ListenerOptions = {}) {
    this.opt = opt;
    this.clock = opt.clock ?? Date.now;
    process.once('exit', () => this.stop());
  }

  running(): string[] { return [...this.m].filter(([, r]) => r.child).map(([node]) => node); }

  /** The level per channel of every asked source, and keeps their recordings alive. */
  levels(sources: readonly ListenSource[]): Map<string, ChannelLevel[]> {
    const wanted = new Set(sources.map((s) => s.node));
    for (const [node, r] of this.m) if (!wanted.has(node)) { r.child?.kill(); this.m.delete(node); }
    const now = this.clock(), out = new Map<string, ChannelLevel[]>();
    for (const s of sources) {
      let r = this.m.get(s.node);
      if (!r || r.channels !== s.channels || (!r.child && now - r.endedAt >= RETRY_MS)) {
        r?.child?.kill();
        r = this.start(s);
      }
      r.blocks = r.blocks.filter((b) => now - b.at < MAX_MS);
      const peak = (c: number, ms: number): number => r.blocks.reduce((p, b) => (now - b.at < ms ? Math.max(p, b.peaks[c]) : p), 0);
      out.set(s.node, Array.from({ length: s.channels }, (_, c) => ({ now_db: db(peak(c, NOW_MS)), max_db: db(peak(c, MAX_MS)) })));
    }
    if (this.timer) clearTimeout(this.timer);
    this.timer = sources.length ? setTimeout(() => this.stop(), this.opt.idleMs ?? 3000) : null;
    return out;
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    for (const r of this.m.values()) r.child?.kill();
    this.m.clear();
  }

  private start(s: ListenSource): Running {
    const r: Running = { child: null, endedAt: this.clock(), channels: s.channels, rest: Buffer.alloc(0), blocks: [] };
    this.m.set(s.node, r);
    const failed = (e: unknown): void => { this.opt.log?.({ typ: 'geraete_lauschen_fehler', knoten: s.node, fehler: e instanceof Error ? e.message : `exit ${String(e)}` }); };
    try { r.child = (this.opt.spawn ?? pwRecord)(recordArgs(s)); } catch (e) { failed(e); return r; }
    const child = r.child;
    const ended = (e: unknown): void => {
      if (this.m.get(s.node)?.child !== child) return;
      r.child = null;
      r.endedAt = this.clock();
      failed(e);
    };
    child.on('error', ended);
    child.on('exit', ended);
    child.stdout.on('data', (b) => this.take(r, b));
    return r;
  }

  private take(r: Running, chunk: Buffer): void {
    const data = r.rest.length ? Buffer.concat([r.rest, chunk]) : chunk;
    const frame = 4 * r.channels, whole = data.length - (data.length % frame);
    r.rest = data.subarray(whole);
    if (whole === 0) return;
    const peaks = new Array<number>(r.channels).fill(0);
    for (let at = 0; at < whole; at += 4) {
      const v = Math.abs(data.readFloatLE(at)), c = (at / 4) % r.channels;
      if (v > peaks[c]) peaks[c] = v;   // a number that is none compares false
    }
    const now = this.clock();
    r.blocks.push({ at: now, peaks });
    if (r.blocks.length > 512) r.blocks = r.blocks.filter((b) => now - b.at < MAX_MS);
  }
}
