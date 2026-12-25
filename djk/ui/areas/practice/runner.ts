// Practice room, the run: it takes two empty places, puts two factory machines on them, sets the rows the exercise needs, waits for the one,
// judges what the player's keys did and resets for the next round. Everything it reaches goes through the Studio interface, so the tests run it on
// a made-up studio. Two rules: the way back is on the disk before the first write, and nothing is written at a place that is no longer ours.
import { pultPlaceIds } from '../../../contract/pult.ts';
import { expectedLow, judge, nextLevel, REACH, TOO_EARLY, type Exercise, type LevelState, type Low, type LowChange, type Side } from './judge.ts';
import type { Card } from './cards.ts';

export interface Row { pfad: string; wert: number }
export interface Studio {
  ready(): boolean;                      // core, project and table are there
  beat(): number | null; bpm(): number; barBeats(): number;
  latencyBeats(): number;                // what he hears is this much behind the core beat
  refusal(): string | null;              // why practice does not start now, as one sentence
  stoppedByUser(): boolean;              // Stop Cypher
  busy(): 'recording' | 'broadcasting' | null;
  freePlaces(): number[];                // empty places with their fader down, lowest first
  heard(place: number, faderDb: number): boolean;   // would this strip reach the master
  strip(place: number): string; channel(place: number): number;
  value(pfad: string): number;
  write(rows: Row[]): Promise<void>;
  setTempo(bpm: number): void;
  load(place: number, werk: string): Promise<{ ok: true; group: string } | { ok: false; text: string }>;
  start(place: number, fromBeat: number): Promise<boolean>;
  stop(place: number): Promise<void>;
  unload(place: number): Promise<boolean>;
  group(place: number): string | null;   // which machine sits there
  playing(place: number): boolean;
  trackOn(place: number): boolean;       // the deck of that place holds a track of his
  otherSounds(own: number[]): boolean;   // anything audible that is not ours
}
export interface WayBack { tempo: number; places: { place: number; group: string | null }[]; rows: Record<string, number> }
export interface Store { read(): WayBack | null; write(w: WayBack): void; clear(): void }
export interface Entry { card: string; level: number; clean: boolean; sentence: string }
export type Lamp = 'off' | 'green' | 'red' | 'yellow';
export interface View {
  active: boolean; card: string; name: string; how: string; channels: number[];
  sentence: string; clean: boolean | null; lamp: Lamp; count: number; level: number; one: number | null;
}
export interface Deps { studio: Studio; cards: Card[]; store: Store; log: (e: Entry) => void; show: () => void; now: () => number }

const ROUND_BEATS = 32;       // one try every eight bars
const RESET_AFTER = 16;       // beats after the one before the rows go back for the next try
const COUNT_BEATS = 4;
const HOLD_MS = 1000;         // the key held this long leaves
const ZEILEN = ['fader', 'kill/tief', 'eq/tief', 'filter', 'trim'];   // fader first: it closes before anything else goes back
const LATE = 'Too late for that one. The next one counts.';
const TAKEN = 'A practice place is yours now: practice left.';

export class Runner {
  private cards: Card[]; private studio: Studio; private store: Store; private log: (e: Entry) => void; private show: () => void; private now: () => number;
  private at = 0;                                  // which card
  private on = false;
  private places: [number, number] = [0, 0];
  private groups: string[] = [];                   // the machines this run put there
  private one: number | null = null;               // the beat this round is about
  private lastBeat = 0;                            // a beat that goes back is a clock that began again
  private old: Side = 'a';
  private changes: LowChange[] = []; private low: Low = { a: false, b: false }; private startLow: Low = { a: false, b: false };
  private judged = false; private reset = false;
  private sentence = ''; private clean: boolean | null = null; private hint = false;
  private levels = new Map<string, LevelState>();
  private queue: Promise<unknown> = Promise.resolve();   // every act in order: two keys in one breath never write over each other
  private pending = 0;                                   // acts not done yet: a start that still loads has its way back on the disk already
  private pressedAt: number | null = null; private pressStarted = false;
  private sent = '';

  constructor(d: Deps) { this.studio = d.studio; this.cards = d.cards; this.store = d.store; this.log = d.log; this.show = d.show; this.now = d.now; }

  get card(): Card { return this.cards[this.at]; }
  get active(): boolean { return this.on; }
  ownPlaces(): number[] { return this.on ? [...this.places] : []; }
  idle(): Promise<unknown> { return this.queue; }

  private act(what: () => Promise<void>): Promise<void> {
    this.pending++;
    const next = this.queue.then(what).catch(async (e: unknown) => {
      await this.back(`Practice stopped: ${e instanceof Error ? e.message : String(e)}`).catch(() => {});
    }).then(() => { this.pending--; this.publish(); });
    this.queue = next;
    return next;
  }

  start(): Promise<void> { return this.act(() => this.begin()); }
  next(): Promise<void> { return this.act(() => (this.on ? this.step() : this.begin())); }
  leave(sentence?: string): Promise<void> { return this.act(async () => { if (this.on || this.store.read()) await this.back(sentence); }); }

  // The one key: a press starts; while practising a short press steps on, held for a second it leaves.
  press(): Promise<void> {
    this.pressedAt = this.now();
    if (this.on) return Promise.resolve();
    this.pressStarted = true;
    return this.start();
  }
  release(): Promise<void> {
    const short = this.pressedAt !== null && this.now() - this.pressedAt < HOLD_MS, started = this.pressStarted;
    this.pressedAt = null; this.pressStarted = false;
    return short && !started && this.on ? this.next() : Promise.resolve();
  }

  // ---- start and end -----------------------------------------------------------------------------------------------------------------------
  private refuse(text: string): void { this.sentence = text; this.clean = null; }

  // Asked before every write of a running practice: is each of both places still the one this run filled?
  private lost(): boolean { return this.places.some((p, i) => this.studio.group(p) !== this.groups[i] || this.studio.trackOn(p)); }

  private async begin(): Promise<void> {
    if (this.on) return;
    const s = this.studio;
    if (!s.ready() || s.beat() === null) return this.refuse('The studio is not ready yet. Try again in a moment.');
    if (this.store.read()) await this.back();   // a way back from before comes first
    const why = s.refusal();
    if (why) return this.refuse(why);
    const free = s.freePlaces();
    if (free.length < 2) return this.refuse('Practice needs two empty places with their faders down.');
    const card = this.card, places: [number, number] = [free[0], free[1]];
    if (places.some((p) => !s.heard(p, card.fader_db))) return this.refuse('You would not hear it. Bring the master and the crossfader to where those channels sound.');
    const rows: Record<string, number> = {};
    for (const p of places) for (const z of ZEILEN) rows[`${s.strip(p)}/${z}`] = s.value(`${s.strip(p)}/${z}`);
    const way: WayBack = { tempo: s.bpm(), places: places.map((place) => ({ place, group: null })), rows };
    this.store.write(way);
    this.places = places; this.groups = [];
    for (let i = 0; i < 2; i++) {
      if (!s.freePlaces().includes(places[i])) {   // he used it while the other one loaded: it is not part of the way back any more
        way.places.length = i;
        this.store.write(way);
        return this.back(TAKEN);
      }
      const r = await s.load(places[i], card.places[i].werk);
      if ('text' in r) return this.back(`Practice could not load its machines: ${r.text}`);
      way.places[i].group = r.group;
      this.groups[i] = r.group;
      this.store.write(way);
    }
    s.setTempo(card.bpm);
    this.on = true; this.old = 'a';
    await this.setUp();
  }

  // the rows of the card and which machines run; the one is at least a full bar and the count ahead
  private async setUp(): Promise<void> {
    const s = this.studio, card = this.card, one = card.kind === 'one';
    const open: Low = { a: !one, b: false };
    const rows: Row[] = [];
    for (const [i, side] of (['a', 'b'] as const).entries()) {
      const strip = s.strip(this.places[i]);
      rows.push({ pfad: `${strip}/fader`, wert: card.fader_db }, { pfad: `${strip}/kill/tief`, wert: open[side] ? 0 : 1 },
        { pfad: `${strip}/eq/tief`, wert: 0 }, { pfad: `${strip}/filter`, wert: 0 });
    }
    if (this.lost()) return this.back(TAKEN);
    await s.write(rows);
    const bar = s.barBeats(), now = s.beat() as number, from = (Math.floor(now / bar) + 2) * bar;
    this.lastBeat = now;
    if (this.lost()) return this.back(TAKEN);
    if (one && s.playing(this.places[1])) await s.stop(this.places[1]);
    for (const p of one ? [this.places[0]] : this.places) {
      if (this.lost()) return this.back(TAKEN);
      if (!s.playing(p) && !(await s.start(p, from))) return this.back('Practice could not start its machines.');
    }
    this.low = { ...open }; this.old = 'a';
    this.sentence = ''; this.clean = null; this.hint = false;
    this.newRound(from + ROUND_BEATS);
  }

  private newRound(one: number): void {
    this.one = one; this.startLow = { ...this.low }; this.changes = []; this.judged = false; this.reset = false;
  }

  private async step(): Promise<void> {
    this.at = (this.at + 1) % this.cards.length;
    await this.setUp();
  }

  // Everything back: rows first (that closes the faders), then our machines, then the tempo. A place that holds something else by now is left alone.
  private async back(sentence?: string): Promise<void> {
    const s = this.studio, way = this.store.read();
    this.on = false; this.one = null; this.hint = false; this.clean = null;
    if (!way) { if (sentence) this.sentence = sentence; return; }
    if (!s.ready()) {   // the live project is closed: nobody can say what sits where. Close our faders, keep the way back for the next tick that can
      await s.write(Object.entries(way.rows).filter(([pfad]) => pfad.endsWith('/fader')).map(([pfad, wert]) => ({ pfad, wert })));
      this.sentence = 'Practice left. Open the live project and your places come back as before.';
      return;
    }
    const ours = way.places.filter((p) => p.group === null || s.group(p.place) === p.group);
    const strips = ours.filter((p) => !s.trackOn(p.place)).map((p) => `${s.strip(p.place)}/`);   // a track of his keeps its channel as it is
    const rows = Object.entries(way.rows).filter(([pfad]) => strips.some((strip) => pfad.startsWith(strip)));
    if (rows.length) await s.write(rows.map(([pfad, wert]) => ({ pfad, wert })));
    const stuck: number[] = [];
    for (const p of ours) {
      if (p.group === null) continue;   // never confirmed as ours: leave what is there
      if (s.playing(p.place)) await s.stop(p.place);
      if (s.group(p.place) !== p.group) continue;   // he filled it while it stopped
      if (!(await s.unload(p.place))) stuck.push(s.channel(p.place));
    }
    let text = 'Practice left. Everything is as before.';
    if (s.bpm() !== way.tempo || this.card.bpm !== way.tempo) {   // a ramp to the card's tempo may still be on its way
      if (s.otherSounds(ours.filter((p) => !s.trackOn(p.place)).map((p) => p.place))) text = 'Practice left. Something else plays now: the tempo stays.';
      else s.setTempo(way.tempo);
    }
    this.store.clear();
    this.sentence = stuck.length ? `Practice left. A practice machine is still on channel ${stuck.join(' and ')}: take it off there yourself.` : sentence ?? text;
  }

  // ---- the rounds --------------------------------------------------------------------------------------------------------------------------
  private heardBeat(beat: number): number { return beat - this.studio.latencyBeats(); }
  private level(): number { return (this.levels.get(this.card.id) ?? { level: 1 }).level; }
  private kind(): Exercise { return this.card.kind; }

  // A row of one of our strips changed (key, page button or EQ knob): is the low end of that place open now?
  row(pfad: string, _wert: number, beat: number): void {
    if (!this.on || this.one === null) return;
    const s = this.studio;
    const i = this.places.findIndex((p) => pfad === `${s.strip(p)}/kill/tief` || pfad === `${s.strip(p)}/eq/tief`);
    if (i < 0) return;
    const side: Side = i === 0 ? 'a' : 'b', strip = s.strip(this.places[i]);
    const open = s.value(`${strip}/kill/tief`) < 0.5 && s.value(`${strip}/eq/tief`) > -18;
    if (open === this.low[side]) return;
    this.low[side] = open;
    const at = this.heardBeat(beat);
    this.changes.push({ beat: at, who: side, open });
    if (this.judged) return;
    const early = at < this.one - REACH;
    if (early) {
      const want = expectedLow(this.kind(), this.old);
      const away = (['a', 'b'] as const).some((k) => this.low[k] !== want[k]);
      this.hint = away;
      this.sentence = away ? TOO_EARLY[this.kind()] : '';
      this.clean = away ? false : null;
      if (!away) this.changes = [];
    }
    this.publish();
  }

  // Ten times a second.
  tick(): void {
    const s = this.studio;
    if (this.pressedAt !== null && !this.pressStarted && this.on && this.now() - this.pressedAt >= HOLD_MS) { this.pressedAt = null; void this.leave(); return; }
    if (!this.on) {
      if (this.pending === 0 && s.ready() && s.beat() !== null && this.store.read()) void this.leave();   // left over from a server that stopped
      return;
    }
    if (!s.ready()) { void this.leave(); return; }
    if (this.lost()) { void this.leave(TAKEN); return; }
    if (s.stoppedByUser()) { void this.leave('Stop Cypher: practice left. Everything is as before.'); return; }
    const busy = s.busy();
    if (busy) { void this.leave(busy === 'recording' ? 'A recording started: practice left.' : 'A broadcast started: practice left.'); return; }
    const beat = s.beat();
    if (beat === null || this.one === null) return;
    // a core that starts without a state counts from 0 again and sends no /e/neustart: the round would wait for the old beat
    if (beat < this.lastBeat - s.barBeats()) { this.one = null; void this.leave('The clock started again: practice left.'); return; }
    this.lastBeat = beat;
    const heard = this.heardBeat(beat), one = this.one;
    if (beat >= one - ROUND_BEATS + 1 && !s.playing(this.places[0])) { void this.leave('The machines stopped: practice left.'); return; }
    if (!this.judged && heard >= one - COUNT_BEATS && heard < one && !this.hint) { this.sentence = ''; this.clean = null; }
    if (!this.judged && heard >= one + REACH) this.judgeRound();
    if (!this.reset && heard >= one + RESET_AFTER) { this.reset = true; void this.act(() => this.prepare()); return; }
    this.publish();
  }

  private judgeRound(): void {
    const card = this.card, level = this.level();
    this.judged = true;
    const want = expectedLow(this.kind(), this.old);
    const late = this.changes.length > 0 && this.changes.every((c) => c.beat > (this.one as number) + REACH);
    const v = late ? { clean: null, sentence: LATE } : judge({ kind: this.kind(), one: this.one as number, old: this.old, tol: card.levels[level - 1].tol,
      latency: 0, bpm: this.studio.bpm() }, this.startLow, this.changes);
    const nothing = v.clean === null && !late && (['a', 'b'] as const).every((k) => this.low[k] === this.startLow[k]) && want !== null;
    this.sentence = nothing ? '' : v.sentence;
    this.clean = v.clean;
    this.hint = false;
    this.levels.set(card.id, nextLevel(this.levels.get(card.id) ?? { level: 1, ok: 0, bad: 0 }, v.clean));
    if (v.clean !== null) this.log({ card: card.id, level, clean: v.clean, sentence: v.sentence });
  }

  // back to the starting position for the next try
  private async prepare(): Promise<void> {
    if (!this.on || this.one === null) return;
    const s = this.studio, rows: Row[] = [];
    let open: Low;
    if (this.kind() === 'one') open = { a: false, b: false };
    else {
      // the place whose bass is in gives it away next time; with neither or both in, the first one does
      this.old = this.low.b && !this.low.a ? 'b' : 'a';
      open = { a: this.old === 'a', b: this.old === 'b' };
    }
    for (const [i, side] of (['a', 'b'] as const).entries()) {
      const strip = s.strip(this.places[i]);
      this.low[side] = open[side];
      rows.push({ pfad: `${strip}/kill/tief`, wert: open[side] ? 0 : 1 }, { pfad: `${strip}/eq/tief`, wert: 0 });
    }
    if (this.lost()) return this.back(TAKEN);
    await s.write(rows);
    let next = this.one + ROUND_BEATS;
    while (next - COUNT_BEATS <= this.heardBeat(s.beat() as number)) next += ROUND_BEATS;
    this.newRound(next);
  }

  // ---- what the page and the lamp show -----------------------------------------------------------------------------------------------------
  view(): View {
    const card = this.card, s = this.studio, level = this.level(), help = card.levels[level - 1];
    let count = 0, lamp: Lamp = 'off';
    const beat = this.on ? s.beat() : null;
    if (beat !== null && this.one !== null) {
      const left = this.one - this.heardBeat(beat);
      if (!this.judged && left > 0 && left <= COUNT_BEATS) { if (help.count) count = Math.ceil(left); if (help.lamp) lamp = 'yellow'; }
      if (this.judged && !this.reset && this.clean !== null) lamp = this.clean ? 'green' : 'red';
    }
    const channels = this.on ? this.places.map((p) => s.channel(p)) : [];
    // the number is the strip on his controller, the letter is what the page calls the place (E to H are not on screen in the A to D view)
    const named = (i: number): string => `${channels[i]} (${pultPlaceIds[this.places[i] - 1]})`;
    const how = this.on ? card.how.replace('{a}', named(0)).replace('{b}', named(1)) : '';
    return { active: this.on, card: card.id, name: card.name, how, channels, sentence: this.sentence, clean: this.clean, lamp, count, level,
      one: this.on ? this.one : null };
  }

  private publish(): void {
    const now = JSON.stringify(this.view());
    if (now === this.sent) return;
    this.sent = now;
    this.show();
  }
}
