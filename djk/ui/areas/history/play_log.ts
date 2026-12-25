// The play history: one line per thing that was audible for at least 30 seconds, the REC MIX recordings it ran beside, and the title list with time
// marks. One JSON file, capped (oldest lines go first), written atomically.
import fs from 'node:fs';
import { schreibeAtomar } from '../../atomar.ts';
import type { Item, ItemKind } from './audible.ts';

export const HEARD_AFTER_MS = 30_000;
export const GAP_MS = 60_000;          // a break shorter than this belongs to the same play (breakdown, cut, a moment on the other fader)
export const MAX_LINES = 3000, MAX_RECORDINGS = 200;
const TICK_MAX_MS = 2000;               // a stalled server does not count the stall as heard
const SAVE_EVERY_MS = 15_000;
const EVENING_STARTS_H = 6;             // what runs before 6 in the morning still belongs to the evening before
const NAMES_MAX = 6;

export interface Line {
  id: number; at: number; until: number; kind: ItemKind; name: string; place: string;
  artist?: string; bpm?: number; camelot?: string; material_id?: string; basis_bpm?: number; fassung?: number;
  key?: string; names?: string[];   // what a restarted page server needs to go on with a line that is still running
}
export interface Recording { name: string; start: number; end: number }
export interface LineMeta { name?: string; artist?: string; bpm?: number; camelot?: string }
export interface Evening { date: string; lines: Line[]; exports: { recording: string | null; start: number | null; end: number | null; text: string }[] }
interface Play { first: number; last: number; heard: number; line: Line | null; names: string[] }

const two = (n: number): string => String(n).padStart(2, '0');
export function eveningOf(ms: number): string {
  const d = new Date(ms - EVENING_STARTS_H * 3_600_000);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}
const position = (ms: number): string => {
  const s = Math.floor(Math.max(0, ms) / 1000), h = Math.floor(s / 3600);
  return `${h ? `${h}:` : ''}${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
};
const clock = (ms: number): string => { const d = new Date(ms); return `${two(d.getHours())}:${two(d.getMinutes())}`; };
const KIND_WORD: Record<ItemKind, string> = { track: '', loop: 'Loop: ', strudel: 'Strudel: ', machine: 'Machine: ', seq: 'SEQ: ', module: 'Module: ' };
export const title = (l: Line): string => (l.kind === 'track' && l.artist ? `${l.artist} - ${l.name}` : `${KIND_WORD[l.kind]}${l.name}`);

/** One line per entry. With a recording: its own lines, marked with the position in the mix; without: clock times. */
export function tracklist(lines: readonly Line[], recording: Recording | null): string {
  const inMix = recording ? lines.filter((l) => l.until >= recording.start && l.at <= recording.end) : lines;
  return inMix.map((l) => `${recording ? position(l.at - recording.start) : clock(l.at)} ${title(l)}\n`).join('');
}

export class PlayLog {
  lines: Line[] = [];
  private recordings: Recording[] = [];
  private readonly plays = new Map<string, Play>();
  private readonly o: { file: string; log?: (z: Record<string, unknown>) => void };
  private lastTick = 0;
  private lastSave = 0;
  private dirty = false;
  private nextId = 1;

  constructor(o: { file: string; log?: (z: Record<string, unknown>) => void }) {
    this.o = o;
    try {
      const j = JSON.parse(fs.readFileSync(o.file, 'utf8')) as { lines?: Line[]; recordings?: Recording[] };
      this.lines = (Array.isArray(j.lines) ? j.lines : []).filter((l) => l && Number.isFinite(l.at) && typeof l.name === 'string');
      this.recordings = (Array.isArray(j.recordings) ? j.recordings : []).filter((r) => r && Number.isFinite(r.start));
      this.nextId = this.lines.reduce((m, l) => Math.max(m, Number(l.id) || 0), 0) + 1;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') o.log?.({ typ: 'play_history_unreadable', text: (e as Error).message });
    }
  }

  /** One look at the studio; `true` when a line appeared. */
  tick(now: number, items: readonly Item[], meta: (i: Item) => LineMeta, recording: { datei: string; start_ms: number } | null): boolean {
    const dt = this.lastTick ? Math.max(0, Math.min(TICK_MAX_MS, now - this.lastTick)) : 0;
    this.lastTick = now;
    if (recording) this.seeRecording(recording, now);
    let added = false;
    const seen = new Set<string>();   // the same thing on two places is heard once
    for (const item of items) {
      if (seen.has(item.key)) continue;
      seen.add(item.key);
      let p = this.plays.get(item.key);
      if (!p || now - p.last > GAP_MS) this.plays.set(item.key, p = this.stillRunning(item.key, now) ?? { first: now, last: now, heard: 0, line: null, names: [] });
      else p.heard += dt;
      p.last = now;
      for (const n of item.names ?? []) if (!p.names.includes(n) && p.names.length < NAMES_MAX) p.names.push(n);
      if (!p.line && p.heard >= HEARD_AFTER_MS) {
        const m = meta(item);
        p.line = { id: this.nextId++, at: p.first, until: now, kind: item.kind, place: item.place, name: m.name || item.name || p.names.join(', ') || item.material_id || item.kind,
          key: item.key, ...(item.names ? { names: p.names } : {}),
          ...(m.artist ? { artist: m.artist } : {}), ...(m.bpm ? { bpm: m.bpm } : {}), ...(m.camelot ? { camelot: m.camelot } : {}),
          ...(item.material_id ? { material_id: item.material_id, basis_bpm: item.basis_bpm, fassung: item.fassung } : {}) };
        this.lines.push(p.line);
        if (this.lines.length > MAX_LINES) this.lines.splice(0, this.lines.length - MAX_LINES);
        added = this.dirty = true;
      } else if (p.line) {
        p.line.until = now;
        if (item.names) p.line.name = p.names.join(', ');
        this.dirty = true;
      }
    }
    for (const [key, p] of this.plays) if (now - p.last > GAP_MS) this.plays.delete(key);
    if (added || (this.dirty && now - this.lastSave >= SAVE_EVERY_MS)) { this.save(); this.lastSave = now; }
    return added;
  }

  // What was running when the page server stopped: a line of this key that ended less than a break ago goes on.
  private stillRunning(key: string, now: number): Play | null {
    for (let i = this.lines.length - 1; i >= 0; i--) {
      const line = this.lines[i]!;
      if (line.key !== key) continue;
      return now - line.until <= GAP_MS ? { first: line.at, last: now, heard: HEARD_AFTER_MS, line, names: line.names ?? [] } : null;
    }
    return null;
  }

  private seeRecording(r: { datei: string; start_ms: number }, now: number): void {
    const known = this.recordings.find((x) => x.start === r.start_ms);
    if (known) { known.end = now; this.dirty = true; return; }
    this.recordings.push({ name: r.datei.split('/').pop()!.replace(/\.wav$/, ''), start: r.start_ms, end: now });
    if (this.recordings.length > MAX_RECORDINGS) this.recordings.splice(0, this.recordings.length - MAX_RECORDINGS);
    this.dirty = true;
  }

  /** The newest `count` evenings, newest first; the lines of an evening in the order they ran. */
  view(count: number): Evening[] {
    const byDate = new Map<string, Line[]>();
    for (const l of [...this.lines].sort((a, b) => a.at - b.at)) {
      const d = eveningOf(l.at);
      (byDate.get(d) ?? byDate.set(d, []).get(d)!).push(l);
    }
    return [...byDate].sort(([a], [b]) => b.localeCompare(a)).slice(0, count).map(([date, lines]) => {
      const mixes = this.recordings.filter((r) => lines.some((l) => l.until >= r.start && l.at <= r.end)).sort((a, b) => b.start - a.start);
      return { date, lines, exports: mixes.length ? mixes.map((r) => ({ recording: r.name, start: r.start, end: r.end, text: tracklist(lines, r) }))
        : [{ recording: null, start: null, end: null, text: tracklist(lines, null) }] };
    });
  }

  save(): void {
    if (!this.dirty) return;
    try {
      schreibeAtomar(this.o.file, JSON.stringify({ version: 1, lines: this.lines, recordings: this.recordings }), { endung: 'neu' });
      this.dirty = false;
    } catch (e) { this.o.log?.({ typ: 'play_history_not_saved', text: (e as Error).message }); }
  }
}
