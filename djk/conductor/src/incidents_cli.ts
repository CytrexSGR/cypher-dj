// `cypher-dj incidents`: lists the frame gaps the incident recorder wrote, with their load picture, and the summary line
// (playing hours, gaps per playing hour, the counter cross-check). It reads the RecordLine format from disk and does not
// import the recorder or the file helper; the default path rule is repeated here. Sync reads are fine: this is a CLI.
//
// Usage: incidents_cli.ts [--since YYYY-MM-DD|today] [--all] [--json] [--instance a..i] [--file <path>]
// Return: 0 listed (or no file), 2 usage.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

const SHUTDOWN_WINDOW_NS = 5e9;   // a gap this close before recorder_stop, core_gone or the end of a boot run is a shutdown effect
const ROTATED = [3, 2, 1];        // oldest first, then the base file

type Rec = Record<string, unknown>;
type Label = 'gap' | 'startup' | 'shutdown' | 'boot_end' | 'driver_jump';
interface Row { line: Rec; label: Label }
interface Counts { play_s: number; gaps_playing: number; driver_jumps: number }

export function defaultIncidentFile(instance: string): string {
  return instance === '' ? path.join(os.homedir(), '.local', 'state', 'cypherdj', 'incidents.jsonl') : `/dev/shm/cypherdj-${instance}/incidents.jsonl`;
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

// The files in reading order; torn or non-object lines are skipped.
function readRecords(file: string): Rec[] | null {
  const files = [...ROTATED.map((k) => `${file}.${k}`), file].filter((f) => fs.existsSync(f));
  if (files.length === 0) return null;
  const out: Rec[] = [];
  for (const f of files) {
    for (const text of fs.readFileSync(f, 'utf8').split('\n')) {
      if (text === '') continue;
      try {
        const v: unknown = JSON.parse(text);
        if (v !== null && typeof v === 'object' && !Array.isArray(v)) out.push(v as Rec);
      } catch { /* torn line */ }
    }
  }
  return out;
}

// Why a gap row is not a finding: the first class that matches wins.
function classify(recs: Rec[], i: number): Label {
  const g = recs[i];
  if (g.context === 'startup') return 'startup';
  const boot = g.boot_id;
  const t = num(g.mono_ns);
  // lines of the same boot run after the gap: a stop or core_gone within the window makes it a shutdown effect
  let end = i;
  while (end + 1 < recs.length && recs[end + 1].boot_id === boot) {
    end++;
    const k = recs[end].kind;
    if ((k === 'recorder_stop' || k === 'core_gone') && num(recs[end].mono_ns) - t <= SHUTDOWN_WINDOW_NS) return 'shutdown';
  }
  // boot end without a stop: the run ends within the window of this gap and another boot's lines follow
  if (end + 1 < recs.length && num(recs[end].mono_ns) - t <= SHUTDOWN_WINDOW_NS) return 'boot_end';
  if (num(g.gaps) === 0 && num(g.driver_jumps) > 0) return 'driver_jump';
  return 'gap';
}

// Cumulative tally lines to per-run deltas inside the window. A recorder_start (or a run_s that goes down) opens a run; the
// base of a run is its last tally before the window, its end the last tally inside it.
function tallies(recs: Rec[], inWindow: (r: Rec) => boolean): Counts {
  const zero: Counts = { play_s: 0, gaps_playing: 0, driver_jumps: 0 };
  const sum: Counts = { ...zero };
  let before: Counts = zero;
  let end: Counts | null = null;
  let lastRunS = -1;
  const close = (): void => {
    if (end) {
      sum.play_s += end.play_s - before.play_s;
      sum.gaps_playing += end.gaps_playing - before.gaps_playing;
      sum.driver_jumps += end.driver_jumps - before.driver_jumps;
    }
    before = zero; end = null; lastRunS = -1;
  };
  for (const r of recs) {
    if (r.kind === 'recorder_start') { close(); continue; }
    if (r.kind !== 'tally') continue;
    if (num(r.run_s) < lastRunS) close();
    lastRunS = num(r.run_s);
    const c: Counts = { play_s: num(r.play_s), gaps_playing: num(r.gaps_playing), driver_jumps: num(r.driver_jumps) };
    if (inWindow(r)) end = c; else before = c;
  }
  close();
  return sum;
}

function topText(top: unknown): string {
  if (!Array.isArray(top) || top.length === 0) return '-';
  return top.map((p) => `${String((p as Rec)?.comm || '?').replace(/\s+/g, '_')}:${Math.round(num((p as Rec)?.cpu_pct))}`).join(',');
}

function rowCells(r: Row, all: boolean): string[] {
  const l = r.line;
  const load = Array.isArray(l.load_avg) ? num(l.load_avg[0]) : 0;
  const cells = [String(l.time), String(num(l.gaps)), String(num(l.driver_jumps)), String(num(l.cb_max_us)), String(num(l.wake_max_us)),
    load.toFixed(2), topText(l.top_studio_cpu), l.playing === true ? 'yes' : 'no'];
  if (all) cells.push(r.label);
  return cells;
}

function localToday(): string {
  const d = new Date();
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const usage = (msg: string): never => { process.stderr.write(`incidents: ${msg}\n`); process.exit(2); };

export function main(argv: string[]): void {
  let values: { since?: string; all?: boolean; json?: boolean; instance?: string; file?: string };
  try {
    ({ values } = parseArgs({ args: argv, options: {
      since: { type: 'string' }, all: { type: 'boolean' }, json: { type: 'boolean' }, instance: { type: 'string' }, file: { type: 'string' },
    }, allowPositionals: false }));
  } catch (e) { return usage(`${(e as Error).message}; usage: incidents [--since YYYY-MM-DD|today] [--all] [--json] [--instance a..i] [--file <path>]`); }
  const instance = values.instance ?? '';
  if (instance !== '' && !/^[a-i]$/.test(instance)) usage(`--instance must be one letter a..i, got "${instance}"`);
  let since = '';
  if (values.since !== undefined) {
    since = values.since === 'today' ? localToday() : values.since;
    if (!/^\d{4}-\d{2}-\d{2}(T[0-9:.+-]*)?$/.test(since)) usage(`--since must be YYYY-MM-DD or today, got "${values.since}"`);
  }
  const file = values.file ?? defaultIncidentFile(instance);
  let recs: Rec[] | null;
  try { recs = readRecords(file); } catch (e) {
    process.stderr.write(`incidents: cannot read ${file}: ${(e as Error).message}\n`);
    process.exit(1);
  }
  if (recs === null) { console.log(`no incident file at ${file}`); return; }

  const inWindow = (r: Rec): boolean => since === '' || (typeof r.time === 'string' && r.time >= since);
  const rows: Row[] = [];
  for (let i = 0; i < recs.length; i++) {
    if (recs[i].kind === 'gap' && inWindow(recs[i])) rows.push({ line: recs[i], label: classify(recs, i) });
  }
  const hidden = { startup: 0, shutdown: 0, boot_end: 0, driver_jump: 0 };
  let counter = 0; let events = 0; let lost = 0;
  for (const r of rows) {
    counter += num(r.line.counter_delta);
    events += num(r.line.gaps) + num(r.line.driver_jumps);
    lost += num(r.line.events_lost);
    if (r.label !== 'gap') hidden[r.label]++;
  }
  const shown = values.all ? rows : rows.filter((r) => r.label === 'gap');
  const t = tallies(recs, inWindow);
  const playH = t.play_s / 3600;
  const perPlayH = playH > 0 ? t.gaps_playing / playH : null;
  const summary = { kind: 'summary', play_h: Number(playH.toFixed(2)), gaps_playing: t.gaps_playing,
    per_play_h: perPlayH === null ? null : Number(perPlayH.toFixed(2)), driver_jumps: t.driver_jumps, counter, events, lost, hidden };

  if (values.json) {
    for (const r of shown) console.log(JSON.stringify({ ...r.line, label: r.label }));
    console.log(JSON.stringify(summary));
    return;
  }
  const table = [['time', 'gaps', 'driver_jumps', 'cb_max_us', 'wake_max_us', 'load1', 'top', 'playing', ...(values.all ? ['label'] : [])],
    ...shown.map((r) => rowCells(r, values.all === true))];
  if (shown.length > 0) {
    const width = table[0].map((_, c) => Math.max(...table.map((row) => row[c].length)));
    for (const row of table) console.log(row.map((cell, c) => (c === row.length - 1 ? cell : cell.padEnd(width[c]))).join('  '));
  }
  if (!values.all) console.log(`hidden: startup=${hidden.startup} shutdown=${hidden.shutdown} boot_end=${hidden.boot_end} driver_jump=${hidden.driver_jump}`);
  console.log(`play_h=${playH.toFixed(2)} gaps_playing=${t.gaps_playing} per_play_h=${perPlayH === null ? '-' : perPlayH.toFixed(2)} ` +
    `driver_jumps=${t.driver_jumps} check: counter=${counter} events=${events} lost=${lost}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) main(process.argv.slice(2));
