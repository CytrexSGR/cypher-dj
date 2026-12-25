// TWEAK AND SNAP BACK. While a key of a place is held, everything turned on that place is noted with the value it had; on release it glides back there
// on the next beat. What was not turned is not written. A second press shortly after the release keeps the new state instead.
//
//   GET  /snap-back   {ok, held: [{place, by, touched}]}
//   POST /snap-back   {place, action: 'hold'|'alive'|'release'|'keep', hand?, beats?}
//        his (page, controller): a page hand says `alive` while it holds; 2 s of silence let go (a closed page leaves nothing held).
//        cypher: `hold` for `beats` (1..64, default 8), goes back by itself; `release` earlier, `keep` to leave it. Stop Cypher lets go at once.
//   Learned keys (`modul/snap/<place>`) arrive over learned(): held while down; the controller unplugged lets go.
//
// His hold notes only what HE turns, the agent's hold only what the agent turns. A row somebody else has moved since (the other one, a scene, a
// track) stays where it is: what a scene writes is dropped from the note, what it does not write still goes back. Noted: control rows of the place (strip, effect chain, graph knobs, streams of the strudel module), machine knobs, the
// two beat FX units and their assignment, project inserts behind erz/<n> knobs. A loaded graph, another project or a restarted core forget the note.
import type http from 'node:http';
import { AsyncLocalStorage } from 'node:async_hooks';
import { pultContainerPfad } from '../../../contract/pult.ts';
import type { Bereich, BereichKontext, Route } from '../../http/router.ts';
import { json } from '../../http/transport.ts';
import { leseKoerper } from '../proj/area.ts';
import { reglerInfo } from '../../../conductor/src/controls_info.ts';
import { startwerteVon } from '../../graph_startwerte.ts';
import { LAGE_ABWEICHEND } from '../../server_kopf.ts';
import type { Projekt } from '../../project/model.ts';
import { KernLeben } from '../live/core_leben.ts';
import { placeOfRow, SNAP_PLACES, snapTarget } from './targets.ts';

export const KEEP_MS = 450;      // a press this soon after a release keeps the new state
export const LOST_MS = 2000;     // a page hand that says nothing this long has let go
export const GLIDE_BEATS = 0.25;
export const AI_BEATS = 8, AI_MAX_BEATS = 64;
const REPORT_MS = 600;           // the core reports a write late: until then what was written counts as standing there
const HOME_MS = 2000;            // a row on its way back is still "at home" for a new hold
const LEAD_MS = 40, WATCH_MS = 100, STEPS = 6;
const AFTER = 1 / 64;            // beats: the way back starts this long after a write that was still waiting for its beat has landed

export type Source = 'andreas' | 'cypher';
export interface FxState { art: number; beats: number; wet: number; param1: number; param2: number; param3: number; an: number }
export interface SnapMachine {
  stand(): { j: unknown };
  live(d: Record<string, unknown>, quelle: 'andreas'): Promise<unknown>;
}
export interface SnapDeps {
  value(path: string): number | undefined;          // what the page server last heard of a row
  replayed(): boolean;                              // the core has said its remembered rows: an unheard row stands at its default
  graphs(): Readonly<Record<string, string>>;       // channel -> loaded graph
  steps(graph: string): ReadonlySet<number>;        // knobs of a graph that are switches or selectors
  project(): Projekt | null;
  projectKey(): string;
  machine?(): SnapMachine | undefined;
  fx(unit: number): Partial<FxState> | null;
  fxSend(unit: number, state: FxState, by: Source): void;   // `by` is who the unit belongs to afterwards
  fxOwner(unit: number): Source | null;             // who set the unit last
  agentMayWrite(key: string): boolean;              // AUTO of what the note's key drives: off = he has taken it
  assigned(unit: number, channel: string): boolean;
  assign(unit: number, channel: string, on: boolean): void;
  insertValue(trackId: string, insert: string, param: string): number | undefined;
  insertWrite(trackId: string, insert: string, param: string, value: number): Promise<unknown>;
  now?(): number;
  later?(f: () => void, ms: number): unknown;
  cancel?(t: unknown): void;
}

/** How one noted control is read and written. `write` glides there, `delay` ms from now (the beat). */
interface Control {
  before: unknown;
  channel?: string;                                  // the graph channel of a graph knob
  now(): unknown;
  same(a: unknown, b: unknown): boolean;
  write(from: unknown, to: unknown, beat: number, delay: number, glide: number): void;
}
interface Note extends Control { key: string; source: Source; holders: Set<string>; last: unknown; settled: number; lands: number }
interface Holder { place: string; source: Source; hands: Map<string, { seen: number; until?: number }> }
interface Release { notes: Map<string, Note>; at: number; timer: unknown; written: boolean }

const near = (tol: number) => (a: unknown, b: unknown): boolean => Math.abs((a as number) - (b as number)) <= tol;
const FX_STEP = ['art', 'beats', 'an'] as const, FX_GLIDE = ['wet', 'param1', 'param2', 'param3'] as const;
const fxSame = (a: unknown, b: unknown): boolean => FX_STEP.every((k) => (a as FxState)[k] === (b as FxState)[k])
  && FX_GLIDE.every((k) => Math.abs((a as FxState)[k] - (b as FxState)[k]) <= 0.011);
const full = (s: Partial<FxState> | null): FxState | null => (s && [...FX_STEP, ...FX_GLIDE].every((k) => typeof s[k] === 'number')
  ? Object.fromEntries([...FX_STEP, ...FX_GLIDE].map((k) => [k, s[k]])) as unknown as FxState : null);

export class SnapArea implements Bereich {
  readonly name = 'snap_back';
  private readonly ctx: BereichKontext;
  private readonly d: SnapDeps;
  private readonly holders = new Map<string, Holder>();   // "source place"
  private readonly notes = new Map<string, Note>();
  private readonly releases = new Map<string, Release>();   // the last release of a holder, for a second press
  private readonly home = new Map<string, { before: unknown; until: number }>();
  private readonly seen = new Map<string, number>();        // rows as the core reports them (for a grip: the value before it)
  private readonly byHand = new Set<string>();              // rows a hardware grip holds
  private readonly graphSeen = new Map<string, string>();
  private readonly life = new KernLeben();
  private generation: number | null = null;
  private clock: { beat: number; bpm: number; at: number } | null = null;
  private inputs = 0;
  private parts = 0;
  private project = '';
  private watch: unknown = null;

  constructor(ctx: BereichKontext, deps: SnapDeps) {
    this.ctx = ctx;
    this.d = deps;
  }

  private now(): number { return this.d.now?.() ?? Date.now(); }
  private later(f: () => void, ms: number): unknown {
    if (this.d.later) return this.d.later(f, ms);
    const t = setTimeout(f, ms);
    t.unref?.();
    return t;
  }
  private cancel(t: unknown): void { if (this.d.cancel) this.d.cancel(t); else clearTimeout(t as NodeJS.Timeout); }
  private beatNow(): number | null {
    const c = this.clock, now = this.now();
    return c && c.bpm > 0 && now - c.at < LOST_MS ? c.beat + (now - c.at) * c.bpm / 60000 : null;
  }

  // --- holding -------------------------------------------------------------------------------------------------------------------------

  /** A press. Returns true when it was the second press of a double tap: the new state is kept and nothing is held. */
  press(place: string, source: Source, hand: string, until?: number): boolean {
    this.checkProject();
    const id = `${source} ${place}`;
    const r = this.releases.get(id);
    if (r && source === 'andreas' && !this.holders.has(id) && this.now() - r.at < KEEP_MS) {
      this.releases.delete(id);
      if (!r.written) this.cancel(r.timer);
      for (const n of r.notes.values()) {
        this.home.delete(n.key);
        if (r.written) this.put(n, n.before, n.last, true);
      }
      this.publish(place);
      return true;
    }
    const h = this.holders.get(id) ?? { place, source, hands: new Map<string, { seen: number; until?: number }>() };
    h.hands.set(hand, { seen: this.now(), ...(until === undefined ? {} : { until }) });
    this.holders.set(id, h);
    this.publish();
    this.watchHolds();
    return false;
  }

  /** `hand` lets go of a place; the last hand gives everything noted back on the next beat. */
  lift(place: string, source: Source, hand: string): void {
    const id = `${source} ${place}`, h = this.holders.get(id);
    if (!h || !h.hands.delete(hand) || h.hands.size > 0) return;
    this.checkProject();
    if (!this.holders.delete(id)) return;
    const due = this.leave(id);
    if (due.size) this.schedule(id, due); else this.releases.delete(id);
    this.publish();
  }

  /** Let go and leave everything as it is. */
  keep(place: string, source: Source): void {
    const id = `${source} ${place}`;
    if (!this.holders.delete(id)) return;
    this.leave(id);
    this.releases.delete(id);
    this.publish(place);
  }

  private leave(id: string): Map<string, Note> {
    const due = new Map<string, Note>();
    for (const [key, n] of this.notes) {
      if (!n.holders.delete(id) || n.holders.size > 0) continue;
      this.notes.delete(key);
      due.set(key, n);
    }
    return due;
  }

  private schedule(id: string, notes: Map<string, Note>): void {
    const r: Release = { notes, at: this.now(), timer: null, written: false };
    this.releases.set(id, r);
    const beat = this.beatNow(), next = beat === null ? 0 : Math.ceil(beat - 0.02);
    const ms = beat === null ? 0 : Math.max(0, (next - beat) * 60000 / this.clock!.bpm);
    const fire = (): void => {
      r.written = true;
      for (const [key, n] of [...r.notes]) {
        if (!this.unmoved(n)) { r.notes.delete(key); continue; }   // somebody else has it now
        if (n.source === 'cypher' && !this.d.agentMayWrite(key)) { r.notes.delete(key); continue; }   // AUTO off: he has it now
        this.home.set(key, { before: n.before, until: this.now() + HOME_MS });
        this.put(n, n.last, n.before, false, next, Math.min(ms, LEAD_MS));
      }
    };
    if (ms <= LEAD_MS) fire(); else r.timer = this.later(fire, ms - LEAD_MS);
  }

  private put(n: Note, from: unknown, to: unknown, again: boolean, beat?: number, delay = 0): void {
    if (!again && n.same(from, to)) return;
    const at = beat ?? Math.ceil((this.beatNow() ?? 0) - 0.02), bpm = this.clock?.bpm ?? 128;
    const b = n.lands > 0 && at <= n.lands ? n.lands + AFTER : at;   // never before the write it takes back has landed
    this.parts = this.parts % 100_000 + 1;
    try { n.write(from, to, again ? b + this.parts * 1e-9 : b, delay, GLIDE_BEATS * 60000 / bpm); } catch (e) {
      this.ctx.log({ typ: 'snap_write_failed', key: n.key, fehler: (e as Error).message });
    }
  }

  private unmoved(n: Note): boolean {
    if (this.now() < n.settled) return true;
    const cur = n.now();
    return cur !== undefined && cur !== null && n.same(cur, n.last);
  }

  // --- noting a move -------------------------------------------------------------------------------------------------------------------

  private readonly asideStore = new AsyncLocalStorage<true>();
  isAside(): boolean { return this.asideStore.getStore() === true; }
  /** A scene or setup is loaded: what it writes is its own, not his turning, and no longer goes back. The rest of the note stays, keys stay held. */
  aside<T>(f: () => T): T {
    return this.asideStore.run(true, f);
  }

  private drop(key: string): void {
    this.notes.delete(key);
    this.home.delete(key);
    for (const r of this.releases.values()) r.notes.delete(key);
  }

  /** `source` puts `value` on the control `key` of one of `places` (null: any held place). `make` says how it stands now; null: it cannot go back. */
  private note(key: string, source: Source, places: readonly string[] | null, make: () => Control | null, value: unknown, extraMs = 0, lands = 0): void {
    if (!this.holders.size && !this.releases.size && !this.notes.size) return;
    if (this.isAside()) { this.drop(key); return; }
    this.checkProject();
    for (const r of this.releases.values()) {   // turned again before the way back was written: the new hand wins
      const n = r.written ? undefined : r.notes.get(key);
      if (n) { this.home.set(key, { before: n.before, until: this.now() + HOME_MS }); r.notes.delete(key); }
    }
    let n = this.notes.get(key);
    if (n && n.source !== source) { this.notes.delete(key); n = undefined; }
    const ids = [...this.holders].filter(([, h]) => h.source === source && (places === null || places.includes(h.place))).map(([id]) => id);
    if (!ids.length) return;
    const fresh = !n;
    if (!n) {
      const c = make();
      if (!c) return;
      const home = this.home.get(key);
      n = { ...c, before: home && this.now() < home.until ? home.before : c.before, key, source, holders: new Set<string>(), last: c.before, settled: 0, lands: 0 };
      this.notes.set(key, n);
    }
    for (const id of ids) n.holders.add(id);
    n.last = value;
    n.lands = Math.max(n.lands, lands);
    n.settled = Math.max(n.settled, this.now() + REPORT_MS + extraMs);
    if (fresh) this.publish();
  }

  /** A write of a control row through the page server (POST /regler), the XY pad, the morph fader or a hardware grip. It starts on `atBeat`
   *  (absent: at once) and gets there over `rampBeats`. */
  row(path: string, value: number, source: Source, rampBeats = 0, atBeat?: number): void {
    const place = placeOfRow(path, this.d.project());
    const info = reglerInfo(path);
    const clamped = info ? Math.min(info.max, Math.max(info.min, value)) : value;
    const beat = this.beatNow(), lands = atBeat === undefined ? 0 : atBeat + rampBeats;
    const wait = lands && beat !== null ? Math.max(rampBeats, lands - beat) : rampBeats;   // beats until it stands there
    this.note(path, source, place === null ? [] : [place], () => this.rowControl(path), clamped, wait * 60000 / (this.clock?.bpm || 128), lands);
  }

  private current(path: string): number | undefined {
    return this.seen.get(path) ?? this.d.value(path) ?? this.unreported(path);
  }

  /** Where a row stands that the core never reported: the start value of the loaded graph, else the default. */
  private unreported(path: string): number | undefined {
    const bk = /^(.+)\/bk\/(\d+)$/.exec(path);
    if (bk) {
      const graph = this.d.graphs()[bk[1]!.replace(/^strom\//, 'erz/')];
      return (graph ? startwerteVon(graph)?.[Number(bk[2]) - 1] : undefined) ?? undefined;
    }
    return this.d.replayed() ? LAGE_ABWEICHEND[path] ?? reglerInfo(path)?.vorgabe : undefined;
  }

  private rowControl(path: string): Control | null {
    const before = this.current(path);
    if (before === undefined) return null;
    const unit = reglerInfo(path)?.einheit;
    const bk = /^(.+)\/bk\/(\d+)$/.exec(path);
    const channel = bk ? bk[1]!.replace(/^strom\//, 'erz/') : undefined;
    const graph = channel ? this.d.graphs()[channel] : undefined;
    const step = unit === 'schalter' || unit === 'stufe' || (!!bk && !!graph && this.d.steps(graph).has(Number(bk[2])));
    return {
      before, ...(channel ? { channel } : {}),
      now: () => this.current(path), same: near(unit === 'db' ? 0.11 : 0.011),
      write: (_from, to, beat) => {
        if (this.byHand.has(path)) this.ctx.sende('/k/hand/frei', { quelle: 'andreas', pfade: path });
        this.ctx.sende('/k/teil', { quelle: 'andreas', plan: '', teil: 0, pfad: path, ab_beat: beat, dauer_beats: step ? 0 : GLIDE_BEATS, nach: to as number,
          form: 1, politik: 1, gruppe: '', hoerschein: '' });
      },
    };
  }

  /** `steps` of a glide written from the page server: for what the core takes no ramp for. */
  private glide(delay: number, ms: number, step: boolean, send: (t: number) => void): void {
    const n = step ? 1 : STEPS;
    for (let i = 1; i <= n; i++) {
      const at = delay + (step ? 0 : ms * i / n);
      if (at <= 0) send(i / n); else this.later(() => send(i / n), at);
    }
  }

  private machineTrack(platz: number, track: number): { klang?: string | null; werte?: Record<string, number> } | undefined {
    const j = this.d.machine?.()?.stand().j as Record<string, { spuren?: { klang?: string | null; werte?: Record<string, number> }[] } | null> | undefined;
    return j?.[String(platz)]?.spuren?.[track - 1];
  }

  private ownWrite = false;

  /** A live knob of a groove machine (POST /maschine/live). */
  machineKnob(platz: number, track: number, param: string, value: number, source: Source): void {
    if (this.ownWrite) return;
    const key = `m/${platz}/${track}/${param}`, place = SNAP_PLACES[platz - 1];
    this.note(key, source, place ? [place] : [], () => {
      const s = this.machineTrack(platz, track), k = /^k(\d+)$/.exec(param), klang = s?.klang ?? null;
      const before = s?.werte?.[param] ?? (k && klang ? startwerteVon(klang)?.[Number(k[1]) - 1] : undefined);
      if (before === undefined) return null;
      const step = !!k && !!klang && this.d.steps(klang).has(Number(k[1]));
      return {
        before,
        now: () => { const t = this.machineTrack(platz, track); return (t?.klang ?? null) === klang ? t?.werte?.[param] : undefined; },
        same: near(0.011),
        write: (from, to, _beat, delay, ms) => this.glide(delay, ms, step, (t) => {
          const m = this.d.machine?.();
          if (!m) return;
          const fail = (e: unknown): void => this.ctx.log({ typ: 'snap_write_failed', key, fehler: (e as Error)?.message ?? String(e) });
          this.ownWrite = true;
          const wert = t >= 1 ? to as number : (from as number) + ((to as number) - (from as number)) * t;
          try { void m.live({ platz, spur: track, param, wert }, 'andreas').catch(fail); } catch (e) {
            fail(e);
          } finally { this.ownWrite = false; }
        }),
      };
    }, value);
  }

  /** A beat FX unit gets this whole state (POST /fx). The units are no places: any held key takes them. */
  fxUnit(unit: number, state: FxState, source: Source): void {
    const next = full(state);
    if (!next) return;   // the XY pad before the core has said the whole unit
    const held = [...this.holders.values()].filter((h) => h.source === source);
    const mine = held.filter((h) => this.d.assigned(unit, pultContainerPfad[SNAP_PLACES.indexOf(h.place)]!));
    this.note(`fx/${unit}`, source, mine.length ? mine.map((h) => h.place) : null, () => {
      const before = full(this.d.fx(unit)), owner = this.d.fxOwner(unit);
      return before && {
        before, now: () => full(this.d.fx(unit)), same: fxSame,
        write: (from, to, _beat, delay, ms) => {
          const a = from as FxState, b = to as FxState, by = fxSame(b, before) ? owner ?? source : source;   // the way back gives it back to its owner
          this.glide(delay, ms, false, (t) => {
            if (t >= 1) { this.d.fxSend(unit, b, by); return; }
            const at = a.an ? { ...a } : { ...b, wet: 0 };   // an effect that comes on fades in, one that goes off fades out first
            for (const k of FX_GLIDE) { const goal = k === 'wet' && !b.an ? 0 : b[k]; at[k] = at[k] + (goal - at[k]) * t; }
            this.d.fxSend(unit, at, by);
          });
        },
      };
    }, next);
  }

  /** A channel is put on or taken off a beat FX unit (POST /fx/zuweisung). */
  fxAssign(unit: number, channel: string, on: boolean, source: Source): void {
    const place = placeOfRow(`${channel}/x`, this.d.project());
    this.note(`fxa/${unit}/${channel}`, source, place === null ? [] : [place], () => ({
      before: this.d.assigned(unit, channel) ? 1 : 0, now: () => (this.d.assigned(unit, channel) ? 1 : 0), same: near(0),
      write: (_from, to, _beat, delay) => this.glide(delay, 0, true, () => this.d.assign(unit, channel, to === 1)),
    }), on ? 1 : 0);
  }

  /** An erz/<n> knob that lives in a project insert of the stream's track. */
  insert(path: string, trackId: string, insert: string, param: string, value: number, source: Source): void {
    const place = placeOfRow(path, this.d.project());
    this.note(path, source, place === null ? [] : [place], () => {
      const before = this.d.insertValue(trackId, insert, param);
      return before === undefined ? null : {
        before, now: () => this.d.insertValue(trackId, insert, param), same: near(0.011),
        write: (_from, to, _beat, delay) => this.glide(delay, 0, true, () => {
          void this.d.insertWrite(trackId, insert, param, to as number).catch((e) => this.ctx.log({ typ: 'snap_write_failed', key: path, fehler: (e as Error).message }));
        }),
      };
    }, value);
  }

  // --- what forgets and what lets go ---------------------------------------------------------------------------------------------------

  private forget(): void {
    for (const r of this.releases.values()) if (!r.written) this.cancel(r.timer);
    this.releases.clear();
    this.notes.clear();
    this.home.clear();
  }

  private checkProject(): void {
    const key = this.d.projectKey();
    if (key === this.project) return;
    this.project = key;
    this.forget();   // the paths mean other things now; what is held stays held
  }

  /** Stop Cypher: the agent's holds let go. */
  stopAgent(): void {
    for (const h of [...this.holders.values()]) if (h.source === 'cypher') for (const hand of [...h.hands.keys()]) this.lift(h.place, h.source, hand);
  }

  private watchHolds(): void {
    if (this.watch !== null || this.holders.size === 0) return;
    this.watch = this.later(() => {
      this.watch = null;
      this.checkProject();
      const beat = this.beatNow();
      for (const h of [...this.holders.values()]) {
        for (const [hand, s] of [...h.hands]) {
          const over = h.source === 'cypher'
            ? this.ctx.kiGestoppt() || (s.until !== undefined && beat !== null && beat >= s.until - 0.3)
            : !hand.startsWith('seite') && this.now() - s.seen > LOST_MS;
          if (over) this.lift(h.place, h.source, hand);
        }
      }
      this.watchHolds();
    }, WATCH_MS);
  }

  /** A learned key (`/e/seitenziel`): value 1 down, 0 up; `input` 0 = hand_in, 1..8 = midi_ein. */
  learned(path: string, value: number, input: number): boolean {
    const place = snapTarget(path);
    if (place === null) return false;
    const hand = `seite${Math.trunc(input)}`;
    if (value === 1) this.press(place, 'andreas', hand); else this.lift(place, 'andreas', hand);
    return true;
  }

  ereignis(adresse: string, f: Record<string, unknown>): void {
    if (adresse === '/e/regler') {
      const path = String(f.pfad), value = Number(f.wert), holder = String(f.halter);
      if (holder === 'huelle') return;   // the envelope of a launched cell, not the value of the knob
      if (holder === 'mensch') {
        this.byHand.add(path);
        // a hardware grip: noted with what stood there before this report (the page server has stored the new value already)
        const before = this.seen.get(path) ?? this.unreported(path);
        if (before !== undefined && before !== value) {
          this.seen.set(path, before);
          this.row(path, value, 'andreas');
        }
      } else this.byHand.delete(path);
      this.seen.set(path, value);
      return;
    }
    if (adresse === '/uhr') { this.clock = { beat: Number(f.beat), bpm: Number(f.bpm), at: this.now() }; return; }
    if (adresse === '/e/graph') {
      const channel = String(f.kanal).replace(/^strom\//, 'erz/'), name = String(f.name ?? '');
      const before = this.graphSeen.get(channel) ?? this.d.graphs()[channel] ?? '';
      this.graphSeen.set(channel, name);
      if (before === name) return;
      for (const [key, n] of this.notes) if (n.channel === channel) this.notes.delete(key);
      for (const r of this.releases.values()) for (const [key, n] of r.notes) if (n.channel === channel) r.notes.delete(key);
      for (const key of [...this.seen.keys()]) if (key.replace(/^strom\//, 'erz/').startsWith(`${channel}/bk/`)) this.seen.delete(key);
      return;
    }
    if (adresse === '/zustand/ein') {
      const now = Number(f.verbunden);
      for (let input = 1; input <= 8; input++) {
        const bit = 1 << (7 + input);
        if ((this.inputs & bit) === 0 || (now & bit) !== 0) continue;
        for (const h of [...this.holders.values()]) this.lift(h.place, h.source, `seite${input}`);
      }
      this.inputs = now;
      return;
    }
    if (adresse === '/k/willkommen' || adresse === '/e/neustart') {
      const g = Number(f.generation), fallen = adresse === '/k/willkommen' && this.life.willkommen(f);
      const restarted = fallen || (this.generation !== null && g !== this.generation);
      this.generation = g;
      if (!restarted) return;
      this.seen.clear();
      this.byHand.clear();
      this.graphSeen.clear();
      this.holders.clear();
      this.forget();
      this.publish();
    }
  }

  // --- what the page sees --------------------------------------------------------------------------------------------------------------

  state(): { ok: true; held: { place: string; by: Source; touched: number }[] } {
    return { ok: true, held: [...this.holders].map(([id, h]) => ({ place: h.place, by: h.source, touched: [...this.notes.values()].filter((n) => n.holders.has(id)).length })) };
  }

  private publish(kept?: string): void { this.ctx.verteile({ a: 'snap', f: { held: this.state().held, ...(kept ? { kept } : {}) } }); }

  private async post(q: http.IncomingMessage, a: http.ServerResponse): Promise<void> {
    let d: Record<string, unknown>;
    try { d = await leseKoerper(q); } catch { return json(a, 400, { fehler: 'json' }); }
    const source = this.ctx.quelle() as Source;
    const place = String(d.place ?? '').toUpperCase(), action = d.action;
    if (!SNAP_PLACES.includes(place)) return json(a, 400, { fehler: 'place', text: `place: one of ${SNAP_PLACES.join(' ')}` });
    if (action !== 'hold' && action !== 'alive' && action !== 'release' && action !== 'keep') return json(a, 400, { fehler: 'action', text: 'action: hold, alive, release or keep' });
    const hand = source === 'cypher' ? 'ai' : String(d.hand ?? 'page');
    if (!/^[a-z0-9-]{1,24}$/.test(hand) || hand.startsWith('seite')) return json(a, 400, { fehler: 'hand' });
    let kept = false, until: number | undefined;
    if (source === 'cypher' && action === 'hold') {
      if (this.ctx.kiGestoppt()) return json(a, 409, { fehler: 'ki_gestoppt' });
      const beats = d.beats ?? AI_BEATS, beat = this.beatNow();
      if (typeof beats !== 'number' || !(beats >= 1 && beats <= AI_MAX_BEATS)) return json(a, 400, { fehler: 'beats', text: `beats: 1..${AI_MAX_BEATS}` });
      if (beat === null) return json(a, 409, { fehler: 'kein_kern', text: 'no beat clock: a hold could not end' });
      until = Math.ceil(beat) + Math.round(beats);
    }
    if (action === 'hold') kept = this.press(place, source, hand, until);
    else if (action === 'release') this.lift(place, source, hand);
    else if (action === 'keep') { kept = this.holders.has(`${source} ${place}`); this.keep(place, source); }
    else {
      const s = this.holders.get(`${source} ${place}`)?.hands.get(hand);
      if (s) s.seen = this.now();
    }
    json(a, 200, { ...this.state(), kept, holding: this.holders.get(`${source} ${place}`)?.hands.has(hand) === true, ...(until === undefined ? {} : { until }) });
  }

  routen(): Route[] {
    return [
      { methode: 'GET', pfad: '/snap-back', schutz: 'offen', handler: (_q: http.IncomingMessage, a: http.ServerResponse) => json(a, 200, this.state()) },
      { methode: 'POST', pfad: '/snap-back', schutz: 'fremdePost', handler: (q: http.IncomingMessage, a: http.ServerResponse) => this.post(q, a) },
    ];
  }
}
