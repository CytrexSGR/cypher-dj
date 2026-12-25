// The running of the run (run_model.ts): GET /run and POST /run. One part after the other; each part is handed to the automation track machinery
// (areas/spur) about a bar before its first bar, anchored there: groove machine launches, stream patterns and knob moves all land on the one, with the
// rules of a track (AUTO, ramps, Stop Cypher). Repeats of a part start nothing again, so a pattern a hand starts on a box stays until the next part.
// The plan is saved beside the live project (run.json); where the run stands lives beside the running tracks and survives a restart of the page server.
import fs from 'node:fs';
import path from 'node:path';
import type { Bereich, BereichKontext, Route } from '../../http/router.ts';
import { json, koerper } from '../../http/transport.ts';
import { schreibeAtomar } from '../../atomar.ts';
import type { Fahrt } from '../../track.ts';
import {
  checkPart, DEFAULT_BARS, emptyPlan, formatLine, isNumbered, isPartName, MAX_PARTS, movesOf, parseLine, partWords, type RunPart, type RunPlan,
} from './run_model.ts';

export type RunSource = 'andreas' | 'cypher';
type Reply = { code: number; j: Record<string, unknown> };
export interface MachineSeen { filled: Map<number, number>; playing: number | null }   // filled: pattern -> beats of one pass

export interface RunHost {
  beat(): number | null;
  beatsPerBar(): number;
  nextBar(): number;                    // the earliest bar line a write can still reach
  nextPhrase(): number;
  liveFolder(): string | null;          // the folder of the open project when it is the live set, else null
  machines(): Map<number, MachineSeen>;
  patterns(): number[];                 // the pattern numbers some machine has, for the page's shelf (cheap: asked on every tick)
  streamPatterns(): Record<string, string>;
  autoOff(stream: number): boolean;     // the human holds this stream
  check(moves: Fahrt[], source: RunSource): Promise<Record<string, unknown> | null>;   // the refusal a track of these moves would get
  start(name: string, moves: Fahrt[], anchorBar: number, source: RunSource): Promise<Reply>;
  cancel(name: string, source: RunSource): Promise<void>;
  stateFile(): string;
}

/** A part that plays or waits for its bar; index -1 = the end of the run (`stop`: its track stops what the run started). */
interface Slot {
  index: number; name: string; start: number; end: number; pass: number; times: number; track: string | null; left_out?: string[];
  agent?: boolean;   // handed over with the agent's rights
}
/** `source` started the run; `agent`: the agent had a hand in it since the human's last key. */
interface State {
  source: RunSource; agent?: boolean; current: Slot | null; queued: Slot | null; goto: number | null; turn: number;
  places: number[]; streams: number[];
}

/** Whose rights a hand-over has: the agent's as soon as the agent started the run or steers it, so a held stream and Stop Cypher count. */
const rights = (s: State): RunSource => (s.source === 'cypher' || s.agent ? 'cypher' : 'andreas');
const STEERS = ['set', 'keep', 'next', 'again', 'jump'];

const TICK_MS = 100, EPS = 1e-6;
/** A part is handed over this many beats beyond one bar before its first bar (the track needs the bar line before it). */
const LEAD_EXTRA_BEATS = 1;

export class RunArea implements Bereich {
  readonly name = 'run';
  private readonly ctx: BereichKontext;
  private readonly host: RunHost;
  private plan: RunPlan = emptyPlan();
  private folder: string | null = null;
  private state: State | null = null;
  private error: string | null = null;
  private said = '';
  private seenOpen = false;   // after a restart the live set opens a moment later than the server
  private timer: NodeJS.Timeout | null = null;
  private line: Promise<unknown> = Promise.resolve();
  private restored = false;
  private lastBeat: number | null = null;   // a beat that goes back is a clock that began again

  constructor(ctx: BereichKontext, host: RunHost) { this.ctx = ctx; this.host = host; }

  // one thing at a time: a request and the clock never plan the same bar twice
  private queue<T>(f: () => Promise<T> | T): Promise<T> {
    const r = this.line.then(f, f);
    this.line = r.catch(() => undefined);
    return r;
  }

  // --- files --------------------------------------------------------------------------------------------------------------------------------

  private readPlan(folder = this.host.liveFolder()): void {
    if (folder === null || folder === this.folder) return;
    this.folder = folder;
    this.plan = emptyPlan();
    try {
      const x = JSON.parse(fs.readFileSync(path.join(folder, 'run.json'), 'utf8')) as RunPlan;
      if (x?.v === 1 && Array.isArray(x.entries) && x.parts && typeof x.parts === 'object') this.plan = { ...emptyPlan(), ...x };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') this.ctx.log({ ereignis: 'run_read_failed', text: (e as Error).message });
    }
  }

  private savePlan(): void {
    if (this.folder === null) return;
    schreibeAtomar(path.join(this.folder, 'run.json'), JSON.stringify(this.plan, null, 1), { endung: 'neu' });
  }

  private saveState(): void {
    try { schreibeAtomar(this.host.stateFile(), JSON.stringify(this.state ? { folder: this.folder, state: this.state } : null), { endung: 'neu' }); }
    catch (e) { this.ctx.log({ ereignis: 'run_state_failed', text: (e as Error).message }); }
  }

  /** After a restart of the page server: the run goes on where the clock stands (its queued track is restored by the track machinery). */
  restore(): void {
    if (this.restored) return;
    this.restored = true;
    try {
      const x = JSON.parse(fs.readFileSync(this.host.stateFile(), 'utf8')) as { folder: string; state: State } | null;
      if (!x?.state || (!x.state.current && !x.state.queued)) return;
      this.readPlan(x.folder);
      this.state = x.state;
      this.watch();
    } catch { /* no run was running */ }
  }

  private watch(): void {
    if (this.timer) return;
    this.timer = setInterval(() => { void this.queue(() => this.tick()).catch((e) => this.ctx.log({ ereignis: 'run_tick_failed', text: (e as Error).message })); }, TICK_MS);
    this.timer.unref();
  }

  private drop(reason: string | null): void {
    this.state = null;
    this.lastBeat = null;
    this.error = reason;
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    this.saveState();
    this.tell();
  }

  // --- the parts ----------------------------------------------------------------------------------------------------------------------------

  /** Pattern N of every machine that has it, or the stored part; null: there is no such part. */
  private partOf(name: string, seen: Map<number, MachineSeen>): RunPart | null {
    if (!isNumbered(name)) return this.plan.parts[name] ?? null;
    const n = Number(name);
    const places = [...seen].filter(([, m]) => m.filled.has(n)).map(([place]) => [String(place), n]);
    return places.length ? { machines: Object.fromEntries(places) } : null;
  }

  // beats of one time of an entry
  private passOf(entryBars: number | undefined, name: string, part: RunPart, seen: Map<number, MachineSeen>): number {
    const bar = this.host.beatsPerBar();
    if (entryBars ?? part.bars) return (entryBars ?? part.bars)! * bar;
    const passes = Object.entries(part.machines ?? {}).map(([place, n]) => seen.get(Number(place))?.filled.get(n) ?? 0);
    const longest = Math.max(0, ...passes);
    if (isNumbered(name)) return Math.max(1, Math.ceil(longest / bar - EPS)) * bar;
    return Math.max(DEFAULT_BARS, Math.ceil(longest / bar - EPS)) * bar;
  }

  private missing(entries: RunPlan['entries']): string | null {
    const seen = this.host.machines();
    const e = entries.find((x) => this.partOf(x.part, seen) === null);
    if (!e) return null;
    return isNumbered(e.part) ? `no groove machine has pattern ${e.part}` : `there is no part ${e.part}: keep what plays under that name first`;
  }

  // --- planning one slot --------------------------------------------------------------------------------------------------------------------

  private async startTrack(s: State, moves: Fahrt[], start: number): Promise<{ track: string | null; start: number; error?: string }> {
    const bar = this.host.beatsPerBar();
    s.turn += 1;
    const name = `run-${s.turn % 2 === 0 ? 'a' : 'b'}`;
    let at = start;
    for (let attempt = 0; attempt < 3; attempt++) {
      const r = await this.host.start(name, moves, Math.round(at / bar) + 1, rights(s));
      if (r.code === 200) return { track: name, start: at };
      if (r.j.fehler === 'laeuft') { await this.host.cancel(name, rights(s)); continue; }
      if (r.j.fehler === 'anker_vorbei') { at = this.host.nextBar(); continue; }
      return { track: null, start: at, error: String(r.j.text ?? r.j.fehler ?? 'refused') };
    }
    return { track: null, start: at, error: 'the part could not be handed over' };
  }

  /** Hands entry `index` over for the bar line `start`. A move the studio cannot do now (machine gone, stream held) is left out and named. */
  private async prepare(s: State, index: number, start: number): Promise<Slot> {
    const entry = this.plan.entries[index], seen = this.host.machines(), bar = this.host.beatsPerBar();
    const part = this.partOf(entry.part, seen) ?? {};
    const pass = this.passOf(entry.bars, entry.part, part, seen);
    const bars = (pass / bar) * entry.times;
    const left: string[] = [];
    const moves = movesOf(part).filter((m) => {
      const place = /^maschine\/(\d+)\/muster$/.exec(m.ziel);
      if (place) {
        const machine = seen.get(Number(place[1])), n = m.nach as number;
        if (!machine || (n > 0 && !machine.filled.has(n))) { left.push(`place ${place[1]}: ${machine ? `pattern ${n} is empty` : 'no machine'}`); return false; }
        if (!s.places.includes(Number(place[1]))) s.places.push(Number(place[1]));
      }
      const stream = /^strom:(\d+)$/.exec(m.ziel);
      if (stream) {
        if (rights(s) === 'cypher' && this.host.autoOff(Number(stream[1]))) { left.push(`stream ${stream[1]} is held by hand`); return false; }
        if (!s.streams.includes(Number(stream[1]))) s.streams.push(Number(stream[1]));
      }
      return m.ab_takt <= bars;
    });
    const slot: Slot = { index, name: entry.part, start, end: start + pass * entry.times, pass, times: entry.times, track: null,
      ...(rights(s) === 'cypher' ? { agent: true } : {}) };
    if (moves.length) {
      const r = await this.startTrack(s, moves, start);
      slot.track = r.track;
      if (r.error) left.push(r.error);
      slot.end += r.start - slot.start; slot.start = r.start;
    }
    if (left.length) slot.left_out = left;
    return slot;
  }

  private async prepareEnd(s: State, start: number): Promise<Slot> {
    const slot: Slot = { index: -1, name: '', start, end: start, pass: 0, times: 0, track: null, ...(rights(s) === 'cypher' ? { agent: true } : {}) };
    if (this.plan.end !== 'stop') return slot;
    const seen = this.host.machines();
    const moves: Fahrt[] = [
      ...s.places.filter((p) => seen.has(p)).map((p): Fahrt => ({ ziel: `maschine/${p}/muster`, ab_takt: 1, nach: 0 })),
      ...s.streams.filter((n) => !(rights(s) === 'cypher' && this.host.autoOff(n))).map((n): Fahrt => ({ ziel: `strom:${n}`, ab_takt: 1, muster: 'silence' })),
    ];
    if (moves.length) {
      const r = await this.startTrack(s, moves, start);
      slot.track = r.track; slot.start = slot.end = r.start;
      if (r.error) slot.left_out = [r.error];
    }
    return slot;
  }

  private following(s: State): number {
    if (s.goto !== null) return s.goto < this.plan.entries.length ? s.goto : -1;
    const next = (s.current?.index ?? -1) + 1;
    if (next < this.plan.entries.length) return next;
    return this.plan.end === 'first' && this.plan.entries.length ? 0 : -1;
  }

  // takes back what waits for a bar that has not come
  private async takeBack(s: State): Promise<void> {
    const q = s.queued, beat = this.host.beat();
    if (!q || (beat !== null && beat >= q.start - EPS)) return;
    // the next hand-over takes the name that is free again, never the one of the part that plays (its long moves would stop)
    if (q.track) { await this.host.cancel(q.track, rights(s)); s.turn -= 1; }
    s.queued = null;
  }

  // the waiting part whose bar has come is the playing one; false: it was the end of the run
  private promote(s: State, beat: number): boolean {
    if (!s.queued || beat < s.queued.start - EPS) return true;
    if (s.queued.index < 0) { this.drop(s.queued.left_out ? `the stop at the end did not happen: ${s.queued.left_out.join('; ')}` : null); return false; }
    s.current = s.queued; s.queued = null; s.goto = null;
    this.saveState();
    return true;
  }

  private async tick(): Promise<void> {
    const s = this.state, beat = this.host.beat();
    if (!s || beat === null) return;
    const folder = this.host.liveFolder();
    if (folder === this.folder) this.seenOpen = true;
    else if (folder !== null || this.seenOpen) return this.drop('another project was opened');
    else return;
    // back by more than a bar since the last look, or (after a restart of the page server) far before the part that played
    const back = this.lastBeat !== null && beat < this.lastBeat - this.host.beatsPerBar();
    const before = s.current?.start ?? s.queued?.start;
    if (back || (before !== undefined && beat < before - 4 * this.host.beatsPerBar())) {
      // the tracks this run handed over still wait for beats of the old clock and would fire when the new one gets there
      for (const track of [s.queued?.track, s.current?.track]) if (track) await this.host.cancel(track, rights(s));
      return this.drop('the clock began again');
    }
    this.lastBeat = beat;
    if (rights(s) === 'cypher' && this.ctx.kiGestoppt()) return this.drop(null);
    if (!this.promote(s, beat)) return;
    const due = s.current?.end;
    if (!s.queued && s.current && due !== undefined && beat >= due - this.host.beatsPerBar() - LEAD_EXTRA_BEATS) {
      // a boundary that has passed (the server was away) moves to the next bar line
      const start = beat >= due - EPS ? this.host.nextBar() : due;
      s.current.end = start;
      const index = this.following(s);
      s.queued = index < 0 ? await this.prepareEnd(s, start) : await this.prepare(s, index, start);
      s.current.end = s.queued.start;
      this.saveState();
    }
    this.tell();
  }

  // --- the view -----------------------------------------------------------------------------------------------------------------------------

  view(): Record<string, unknown> {
    this.readPlan();
    const s = this.state, beat = this.host.beat() ?? 0, bar = this.host.beatsPerBar();
    // a first part that waits for its bar has no name in `current` (a far start) or is only in `queued`
    const started = !!s?.current?.name;
    const shown = s ? (started ? s.current : s.queued ?? s.current) : null;
    let running: Record<string, unknown> | null = null;
    if (s && shown) {
      const index = shown.name ? shown.index : s.goto ?? 0;
      const after = s.queued && started ? (s.queued.index < 0 ? null : s.queued.index) : this.following(s);
      running = {
        state: started ? 'playing' : 'waiting', source: s.source, index, part: shown.name || this.plan.entries[index]?.part,
        times: shown.name ? shown.times : this.plan.entries[index]?.times ?? 1,
        time: started ? Math.min(shown.times, Math.floor((beat - shown.start) / shown.pass + EPS) + 1) : 1,
        bars: shown.name ? Math.round((shown.end - shown.start) / bar) : 0,
        bars_left: Math.max(0, Math.ceil(((started ? shown.end : shown.name ? shown.start : shown.end) - beat) / bar - 1e-3)),
        next: !started ? null : after === null || after < 0 ? { end: this.plan.end } : { index: after, part: this.plan.entries[after]?.part },
        ...(shown.left_out ? { left_out: shown.left_out } : {}),
      };
    }
    return {
      line: formatLine(this.plan), end: this.plan.end, entries: this.plan.entries,
      parts: Object.fromEntries(Object.entries(this.plan.parts).map(([n, p]) => [n, partWords(p)])),
      patterns: this.host.patterns(), running, ...(this.error ? { error: this.error } : {}),
    };
  }

  private tell(): void {
    const v = this.view(), text = JSON.stringify(v);
    if (text === this.said) return;
    this.said = text;
    this.ctx.verteile({ a: 'run', f: v });
  }

  /** Stop Cypher and /abbruch end a run the agent started or steered; a scene load and Stop All end any run. Nothing changes its sound. */
  end(why: 'agent' | 'scene'): Promise<void> {
    return this.queue(async () => {
      const s = this.state;
      if (!s || (why === 'agent' && rights(s) !== 'cypher')) return;
      await this.takeBack(s);
      // the moves of a part the human handed over himself go on
      if (s.current?.track && (why === 'scene' || s.current.agent)) await this.host.cancel(s.current.track, rights(s));
      this.drop(null);
    });
  }

  // --- the requests -------------------------------------------------------------------------------------------------------------------------

  private refuse(code: number, fehler: string, text: string): Reply { return { code, j: { ok: false, fehler, text } }; }
  private done(extra: Record<string, unknown> = {}): Reply { this.tell(); return { code: 200, j: { ok: true, ...extra, run: this.view() } }; }

  private async set(d: Record<string, unknown>, source: RunSource): Promise<Reply> {
    const next: RunPlan = { v: 1, entries: this.plan.entries, parts: { ...this.plan.parts }, end: this.plan.end };
    if (d.parts !== undefined) {
      if (!d.parts || typeof d.parts !== 'object' || Array.isArray(d.parts)) return this.refuse(400, 'run_parts', 'parts: {name: part, or null to delete it}');
      for (const [name, x] of Object.entries(d.parts as Record<string, unknown>)) {
        if (x === null) { delete next.parts[name]; continue; }
        const r = checkPart(name, x);
        if ('error' in r) return this.refuse(400, 'run_parts', r.error);
        const moves = movesOf(r.part);
        const bad = moves.length ? await this.host.check(moves, source) : null;
        if (bad) return { code: 409, j: { ...bad, ok: false, part: name } };
        next.parts[name] = r.part;
      }
      if (Object.keys(next.parts).length > MAX_PARTS) return this.refuse(400, 'run_parts', `at most ${MAX_PARTS} parts`);
    }
    if (d.line !== undefined) {
      if (typeof d.line !== 'string') return this.refuse(400, 'run_line', 'line: text expected');
      const r = parseLine(d.line);
      if ('error' in r) return this.refuse(400, 'run_line', r.error);
      next.entries = r.entries;
      next.end = r.end ?? (r.entries.length ? next.end : 'hold');
    }
    if (d.end !== undefined) {
      if (d.end !== 'hold' && d.end !== 'stop' && d.end !== 'first') return this.refuse(400, 'run_end', 'end: hold, stop or first');
      next.end = d.end;
    }
    this.plan = next;
    this.savePlan();
    const s = this.state;
    if (s) await this.replan(s);
    const open = this.missing(this.plan.entries);
    return this.done(open ? { hint: open } : {});
  }

  // the line or a part changed while the run is on: what waits is planned again, and the playing entry is found at its new place in the line
  private async replan(s: State): Promise<void> {
    const q = s.queued, entries = this.plan.entries;
    await this.takeBack(s);
    if (s.current?.name) {
      const at = s.current.index, same = entries.flatMap((e, i) => (e.part === s.current!.name ? [i] : []));
      s.current.index = same.length ? same.reduce((a, b) => (Math.abs(b - at) < Math.abs(a - at) ? b : a)) : Math.min(at, entries.length) - 1;
    }
    if (!s.current && !s.queued && q) {   // the first part had not begun yet: it keeps its bar
      if (!entries.length) return this.drop(null);
      s.goto = Math.max(0, Math.min(q.index, entries.length - 1));
      s.current = { index: s.goto - 1, name: '', start: this.host.beat() ?? q.start, end: q.start, pass: 0, times: 1, track: null };
    }
    this.saveState();
  }

  private async go(d: Record<string, unknown>, source: RunSource): Promise<Reply> {
    if (this.state) return this.refuse(409, 'run_running', 'the run is running: next, again, out or jump');
    if (!this.plan.entries.length) return this.refuse(409, 'run_empty', 'the run has no parts yet: write its line');
    const from = d.from === undefined ? 0 : Number(d.from);
    if (!Number.isInteger(from) || from < 0 || from >= this.plan.entries.length) return this.refuse(400, 'run_from', `from: entry 0..${this.plan.entries.length - 1}`);
    const open = this.missing(this.plan.entries);
    if (open) return this.refuse(409, 'run_part_missing', open);
    const beat = this.host.beat();
    if (beat === null) return this.refuse(409, 'keine_uhr', 'no clock yet');
    const bar = this.host.beatsPerBar();
    let start = d.ab === 'phrase' ? this.host.nextPhrase() : this.host.nextBar();
    if (d.at_bar !== undefined) {
      if (!Number.isInteger(d.at_bar) || bar * (Number(d.at_bar) - 1) < start) return this.refuse(409, 'anker_vorbei', `at_bar: a bar from ${Math.round(start / bar) + 1} on`);
      start = bar * (Number(d.at_bar) - 1);
    }
    const s: State = { source, current: null, queued: null, goto: null, turn: 0, places: [], streams: [] };
    this.error = null;
    this.seenOpen = true;
    this.lastBeat = beat;
    // a start far ahead waits here; the clock hands it over one bar before
    if (start - beat > 2 * bar) s.current = { index: from - 1, name: '', start: beat, end: start, pass: start - beat, times: 1, track: null };
    else s.queued = await this.prepare(s, from, start);
    if (s.current) s.goto = from;
    this.state = s;
    this.saveState();
    this.watch();
    return this.done({ ab_takt: Math.round(start / bar) + 1 });
  }

  // leaves what plays on the next bar line for entry `index`
  private async leave(s: State, index: number): Promise<Reply> {
    if (!this.promote(s, this.host.beat() ?? 0)) return this.refuse(409, 'run_stopped', 'the run has just ended');
    await this.takeBack(s);
    const start = this.host.nextBar();
    if (s.current?.track) await this.host.cancel(s.current.track, rights(s));   // its ramps stop where they are
    if (s.current) { s.current.end = start; s.current.track = null; }
    s.goto = index;
    s.queued = await this.prepare(s, index, start);
    if (s.current) s.current.end = s.queued.start;
    this.saveState();
    return this.done({ ab_takt: Math.round(s.queued.start / this.host.beatsPerBar()) + 1 });
  }

  private capture(d: Record<string, unknown>): Promise<Reply> {
    const used = new Set([...Object.keys(this.plan.parts), ...this.plan.entries.map((e) => e.part)]);
    const free = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].find((c) => !used.has(c));
    const name = d.part === undefined ? free : d.part;
    if (typeof name !== 'string' || !isPartName(name)) return Promise.resolve(this.refuse(400, 'run_parts', 'part: a name such as A or break'));
    const machines: Record<string, number> = {};
    for (const [place, m] of this.host.machines()) machines[String(place)] = m.playing ?? 0;
    const streams = this.host.streamPatterns();
    const longest = Math.max(0, ...[...this.host.machines().values()].map((m) => (m.playing ? m.filled.get(m.playing) ?? 0 : 0)));
    const bars = Number.isInteger(d.bars) ? d.bars as number : Math.max(DEFAULT_BARS, Math.ceil(longest / this.host.beatsPerBar() - EPS));
    const part: RunPart = { bars, ...(Object.keys(machines).length ? { machines } : {}), ...(Object.keys(streams).length ? { streams } : {}),
      ...(this.plan.parts[name]?.moves ? { moves: this.plan.parts[name].moves } : {}) };
    const r = checkPart(name, part);
    if ('error' in r) return Promise.resolve(this.refuse(400, 'run_parts', r.error));
    this.plan = { ...this.plan, parts: { ...this.plan.parts, [name]: r.part },
      entries: d.append === true ? [...this.plan.entries, { part: name, times: 1 }] : this.plan.entries };
    this.savePlan();
    return Promise.resolve(this.done({ part: name }));
  }

  /** POST /run {aktion: set | go | next | again | out | jump | keep}. */
  act(d: Record<string, unknown>, source: RunSource): Promise<Reply> {
    return this.queue(async () => {
      if (source === 'cypher' && this.ctx.kiGestoppt()) return this.refuse(409, 'ki_gestoppt', 'Stop Cypher is on');
      this.readPlan();
      if (this.host.liveFolder() === null) return this.refuse(409, 'kein_liveprojekt', 'the run belongs to the live set: open it first');
      const s = this.state;
      if (!s || !STEERS.includes(String(d.aktion))) return this.perform(d, source);
      // whoever steers a running run lends the hand-overs his rights; a refused request changes nothing
      const before = s.agent;
      s.agent = source === 'cypher';
      const r = await this.perform(d, source);
      if (r.code !== 200) s.agent = before;
      if (this.state === s) this.saveState();
      return r;
    });
  }

  private async perform(d: Record<string, unknown>, source: RunSource): Promise<Reply> {
    const s = this.state;
    switch (d.aktion) {
      case 'set': return this.set(d, source);
      case 'go': return this.go(d, source);
      case 'keep': return this.capture(d);
      case 'next': case 'again': case 'jump': case 'out': {
        if (d.aktion === 'jump' && !s) return this.go({ from: d.index }, source);
        if (!s) return this.refuse(409, 'run_stopped', 'the run is not running');
        if (d.aktion === 'out') {
          if (source === 'cypher' && s.source !== 'cypher') return this.refuse(403, 'nur_andreas', 'this run is the human\'s');
          await this.takeBack(s);
          if (s.current?.track) await this.host.cancel(s.current.track, rights(s));
          this.drop(null);
          return this.done();
        }
        if (d.aktion === 'jump') {
          const i = Number(d.index);
          if (!Number.isInteger(i) || i < 0 || i >= this.plan.entries.length) return this.refuse(400, 'run_from', `index: entry 0..${this.plan.entries.length - 1}`);
          return this.leave(s, i);
        }
        if (!s.current || !s.current.name) return this.refuse(409, 'run_waiting', 'the first part has not begun yet');
        if (d.aktion === 'next') {
          const i = s.queued && s.queued.index >= 0 ? s.queued.index : this.following(s);
          if (i < 0) return this.refuse(409, 'run_last', 'this is the last part: out leaves the run');
          return this.leave(s, i);
        }
        await this.takeBack(s);
        if (s.queued) return this.refuse(409, 'run_late', 'the next part has just begun');
        s.goto = null;
        do { s.current.times += 1; s.current.end = s.current.start + s.current.pass * s.current.times; } while (s.current.end < this.host.nextBar() - EPS);
        this.saveState();
        return this.done();
      }
      default: return this.refuse(400, 'aktion', 'aktion: set, go, next, again, out, jump or keep');
    }
  }

  routen(): Route[] {
    return [
      { methode: 'GET', pfad: '/run', schutz: 'offen', handler: async (_q, a) => { this.restore(); json(a, 200, { ok: true, ...this.view() }); } },
      { methode: 'POST', pfad: '/run', schutz: 'fremdePost', handler: async (q, a) => {
        const source = this.ctx.quelle() === 'cypher' ? 'cypher' : 'andreas';   // before the await
        const d = await koerper(q);
        this.restore();
        const r = await this.act(d, source);
        json(a, r.code, r.j);
      } },
    ];
  }
}
