// Replay of the playing rule over a set journal: feeds /zustand/arr, /erz/quittung and /e/luecke lines into the recorder's
// PlayingTracker and prints the play intervals it finds, so the rule can be held against what really played before
// `gaps_playing` is trusted. The set journal has no /zustand/deck lines and (mode "schlank") only the receipts with a loss
// field, so the result is a lower bound of what the rule sees on the studio.
//
// Time base is `mono_ns` of the journal line (never the sample counter), relative to the first usable line. `playing` is
// sampled once per journal second, at the end of that second, like the recorder's tick; an interval is a run of playing
// seconds, `start_s` the first, `end_s` one past the last. A gap line counts as playing when the rule says so at its own time.
// `lines` counts the journal lines that were fed (the three typs above with a usable `mono_ns`); torn lines and other typs
// are skipped. A journal never read whole: it is streamed line by line (journals reach 400 MB).
//
// Usage: incident_replay.ts [--json] <journal.jsonl>
// Return: 0 printed, 1 journal not readable, 2 usage.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { parseArgs } from 'node:util';
import { PlayingTracker, RECEIPT_WINDOW_MS } from './incident_recorder.ts';

export interface PlayInterval { start_s: number; end_s: number; length_s: number; source: 'arr' | 'quittung' }
export interface ReplayResult {
  intervals: PlayInterval[]; play_s: number; gaps: number; gaps_playing: number; driver_jumps: number; lines: number;
  first_mono_ns: number | null;
}

const FED_TYPS = ['/zustand/arr', '/erz/quittung', '/e/luecke'];
const CLOCK_BACK_MS = 1000;       // a line this much earlier than the one before it means the clock restarted (new boot)
const TAIL_SECONDS = Math.ceil(RECEIPT_WINDOW_MS / 1000) + 1;   // after the last line a receipt window may still run out

class Replay {
  private tracker = new PlayingTracker();
  private arrOn = false;                  // label only: the interval source
  private t0: number | null = null;       // virtual ms of the first usable line
  private shift = 0;                      // added to a line's ms: carries the clock over a restart
  private lastV = 0;
  private cur = 0;                        // the second the latest line fell into; every earlier second is sampled
  private open: { start: number; last: number; arr: boolean } | null = null;
  private result: ReplayResult = { intervals: [], play_s: 0, gaps: 0, gaps_playing: 0, driver_jumps: 0, lines: 0, first_mono_ns: null };

  feed(typ: string, daten: Record<string, unknown>, monoNs: number): void {
    let v = monoNs / 1e6 + this.shift;
    if (this.t0 === null) {
      this.t0 = v;
      this.result.first_mono_ns = monoNs;
    } else if (v < this.lastV - CLOCK_BACK_MS) {
      // the clock restarted: end the running second and interval, forget the rule's state, continue in the next second
      this.advanceTo(this.cur + 1);
      this.closeOpen();
      this.tracker = new PlayingTracker();
      this.arrOn = false;
      const next = this.t0 + this.cur * 1000;
      this.shift += next - v;
      v = next;
    } else if (v < this.lastV) {
      v = this.lastV;                     // small reordering between the sources of the journal
    }
    this.lastV = v;
    this.advanceTo(Math.floor((v - this.t0) / 1000));
    this.result.lines++;
    this.tracker.observe(typ, daten, v);
    if (typ === '/zustand/arr') this.arrOn = Number(daten.status) === 2;
    if (typ === '/e/luecke') {
      const playing = this.tracker.playing(v);
      if (Number(daten.zyklen) > 0) { this.result.gaps++; if (playing) this.result.gaps_playing++; }
      else this.result.driver_jumps++;
    }
  }

  finish(): ReplayResult {
    if (this.t0 !== null) {
      this.advanceTo(this.cur + 1);
      // a receipt window can run past the last line; an arrangement still on at the end is not extended
      for (let i = 0; i < TAIL_SECONDS && this.open !== null && !this.arrOn; i++) this.advanceTo(this.cur + 1);
      this.closeOpen();
    }
    return this.result;
  }

  private advanceTo(second: number): void {
    while (this.cur < second) { this.sample(this.cur); this.cur++; }
  }

  private sample(second: number): void {
    const t0 = this.t0 as number;
    if (this.tracker.playing(t0 + (second + 1) * 1000)) {
      this.result.play_s++;
      if (this.open === null) this.open = { start: second, last: second, arr: false };
      this.open.last = second;
      if (this.arrOn) this.open.arr = true;
    } else {
      this.closeOpen();
    }
  }

  private closeOpen(): void {
    const o = this.open;
    if (o === null) return;
    this.open = null;
    this.result.intervals.push({ start_s: o.start, end_s: o.last + 1, length_s: o.last + 1 - o.start, source: o.arr ? 'arr' : 'quittung' });
  }
}

// Streams the journal and returns the intervals and counts. Lines are pre-filtered by their typ text before parsing.
export async function replayFile(file: string): Promise<ReplayResult> {
  const replay = new Replay();
  const rl = readline.createInterface({ input: fs.createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const text of rl) {
    if (!FED_TYPS.some((t) => text.includes(t))) continue;
    let rec: unknown;
    try { rec = JSON.parse(text); } catch { continue; }          // torn line
    if (rec === null || typeof rec !== 'object') continue;
    const o = rec as Record<string, unknown>;
    if (typeof o.typ !== 'string' || !FED_TYPS.includes(o.typ)) continue;
    if (typeof o.mono_ns !== 'number' || !Number.isFinite(o.mono_ns)) continue;
    const daten = o.daten !== null && typeof o.daten === 'object' ? (o.daten as Record<string, unknown>) : {};
    replay.feed(o.typ, daten, o.mono_ns);
  }
  return replay.finish();
}

const usage = (msg: string): never => { process.stderr.write(`incident_replay: ${msg}\n`); process.exit(2); };

export async function main(argv: string[]): Promise<void> {
  let values: { json?: boolean }; let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({ args: argv, options: { json: { type: 'boolean' } }, allowPositionals: true }));
  } catch (e) { return usage(e instanceof Error ? e.message : String(e)); }
  if (positionals.length !== 1) return usage('usage: incident_replay.ts [--json] <journal.jsonl>');
  const file = positionals[0];
  if (!fs.existsSync(file)) { process.stderr.write(`incident_replay: no journal at ${file}\n`); process.exit(1); }
  const r = await replayFile(file);
  const out: string[] = [];
  if (values.json) {
    for (const i of r.intervals) out.push(JSON.stringify({ kind: 'interval', ...i }));
    out.push(JSON.stringify({ kind: 'summary', play_s: r.play_s, gaps: r.gaps, gaps_playing: r.gaps_playing, driver_jumps: r.driver_jumps, lines: r.lines, first_mono_ns: r.first_mono_ns }));
  } else {
    for (const i of r.intervals) out.push(`${i.start_s} ${i.end_s} ${i.length_s} ${i.source}`);
    out.push(`play_s=${r.play_s} gaps=${r.gaps} gaps_playing=${r.gaps_playing} driver_jumps=${r.driver_jumps} lines=${r.lines}`);
  }
  process.stdout.write(`${out.join('\n')}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) await main(process.argv.slice(2));
