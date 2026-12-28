// The rules of the data rave. Pure: events, a piece and a journey number in, the hits of every bar out. No clock, no network, no studio.
// A journey is `intro` bars of the bare groove, then the last 24 hours spread over `dayBars` bars. One generation is 4 bars and stands for
// one window of the day. The day's strongest quake sets the form: the drop is the bar line right after it, the break leads up to it.
import { DAY_MS, random } from './feeds/replay.ts';
import type { QuakeEvent } from './feeds/quakes.ts';

export const STEPS = 16;                 // sixteenths per bar
export const GEN_BARS = 4;
export const LIFE_BARS = 16;             // a sound stays this long ...
export const GHOST_BARS = 4;             // ... then fades as a ghost and goes
export const CHANGES_PER_VOICE = 2;      // per generation
export const BREAK_BARS = 32;            // break and build together
export const BUILD_BARS = 8;
export const BIG_QUAKE = 5.5;            // a live one of this size may cause one more break
export const DROP_SPACING = 64;          // at most one break per 64 bars
export const OPEN_QUAKE = 4.5;           // from here on the filter opens

export const VOICES = ['kick', 'bass', 'hat', 'perc', 'stab'] as const;   // at most five things at once: these are all there is
export type Voice = typeof VOICES[number];
export type DataVoice = 'perc' | 'stab' | 'low';
export type Section = 'intro' | 'groove' | 'valley' | 'break' | 'build' | 'drop';

/** One note or drum hit on the grid. `sound` for a kit voice, `note` (MIDI) for a pitched one; `len` in steps. */
export type Hit = { step: number; gain: number; len: number; sound?: string; note?: number; cutoff?: number; echo?: number; pan?: number;
  begin?: number; end?: number; answer?: boolean };   // a slice of a break; a bass hit that answers in a gap of the line
export type Written = [step: number, semitones: number, len: number, gain: number];
export type Drum = [step: number, sound: string, gain: number];

export type Instrument = { graph: string; knobs: Record<number, number> };
/** One more stream that sounds a voice: `answer` takes the answering hits, else the line itself, `up` semitones higher. */
export type Part = { name: string; of: Voice; stream: number; instrument?: Instrument; fader: number; up?: number; answer?: boolean };

/** A piece holds only the music: tempo, key, voices, instruments and material. */
export type Piece = {
  name: string; bpm: number;
  bassRoot: number; stabRoot: number; keyShifts: number[];       // MIDI roots; one key shift per journey
  scale: number[];                                                // every pitch class of the piece, in semitones above the root
  stabDegrees: number[]; lowDegrees: number[];                    // closed sets the data picks from
  dayBars: number; introBars: number;
  streams: Record<Voice, number>;
  instruments: Partial<Record<Voice, { graph: string; knobs: Record<number, number> }>>;
  faders: Record<Voice, number>;                                  // dB
  steps: { perc: number[]; stab: number[]; low: number[] };       // steps a data voice may use
  percSounds: string[]; lowSounds: string[];
  kick: Drum[]; kickFill: Drum[];
  hat: Drum[]; hatBusy: Drum[]; hatFill: Drum[]; roll: Drum[];
  bass: Written[]; bassFill: Written[];
  stabCutoff: { dark: number; bright: number; open: number };
  hatDrop: Drum[]; crash: Drum[];                                 // the 32 bars after a drop, and its first beat
  pan: Record<string, number>;                                    // per drum sound, 0 left .. 1 right
  dataGain: { perc: number; stab: number; low: number };
  // all optional: what a piece may ask for beyond the bare five voices
  parts?: Part[];
  kits?: Record<number, string>;                                  // kit per kit stream
  bassOnKick?: boolean;                                           // the sub may sit with the kick (drum and bass), else never
  snares?: string[];                                              // sounds of the kick voice that are no kick
  echoMin?: number;                                               // a stab is thrown into the echo at least this often
  bassLines?: Written[][][];                                      // figures of several bars, a new one every 32 bars
  answers?: Written[][][];                                        // phrases of two bars that answer in the gaps of the bass, a new one every 8 bars
  breaks?: { sounds: string[]; slices: number; gain: number };    // two bar breaks, cut anew every 8 bars; part of the hat voice
  valley?: { every: number; from: number; bars: number; kick: Drum[]; bass: Written[][]; breakGain: number };
  window?: number;                                                // bars per written pattern (a power of two): a slow write then moves nothing
  breakBars?: number;                                             // break and build of the day's drop, default BREAK_BARS
  breakBass?: Written[][];                                        // the low end that goes on under the break; without it the break has no bass
  hatAfter?: Drum[];                                              // the hats once the 32 lifted bars after a drop are over: the highs do not fall back
};

export type Sound = { id: string; voice: DataVoice; born: number; step: number; gain: number; len: number;
  sound?: string; degree?: number; octave: number; repeats: number; mag: number; place: string; time: number };

export type BarPlan = { bar: number; section: Section; hits: Record<Voice, Hit[]>; announce: string | null; brightness: number };

export type JourneyOptions = { piece: Piece; events: readonly QuakeEvent[]; endMs: number; index?: number };

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const hash = (s: string) => [...s].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7);

export const voiceOfDepth = (depthKm: number): DataVoice => depthKm < 10 ? 'perc' : depthKm <= 70 ? 'stab' : 'low';
export const velocityOf = (mag: number) => clamp(0.4 + (mag / 6) * 0.6, 0.4, 1);

/** The feed says "190 km SSE of Baubau, Indonesia": on the line only the place. */
export const shortPlace = (place: string) => place.replace(/^\d+(\.\d+)? km [NSEW]{1,3} of /, '');

export function announceText(e: { mag: number; place: string; time: number }): string {
  return `M ${e.mag.toFixed(1)}, ${shortPlace(e.place)}, ${new Date(e.time).toISOString().slice(11, 16)} UTC`;
}

/** One event as a sound, born at bar `born`; `frac` is its place inside its window, 0..1. */
export function soundOf(piece: Piece, e: QuakeEvent, born: number, frac: number): Sound {
  const voice = voiceOfDepth(e.depth_km);
  const allowed = piece.steps[voice];
  const slot = Math.min(allowed.length - 1, Math.floor(clamp(frac, 0, 1) * allowed.length));
  const east = ((e.lon + 180) % 360 + 360) % 360 / 360;
  const degrees = voice === 'stab' ? piece.stabDegrees : piece.lowDegrees;
  const sounds = voice === 'perc' ? piece.percSounds : piece.lowSounds;
  const strength = clamp(e.mag, 0, 7);
  return { id: e.id, voice, born, step: allowed[slot % allowed.length], gain: velocityOf(strength),
    len: voice === 'perc' ? 1 : strength < 2.5 ? 1 : strength < 4.5 ? 2 : 3,
    ...(voice === 'perc' ? { sound: sounds[hash(e.id) % sounds.length] }
      : { degree: degrees[Math.min(degrees.length - 1, Math.floor(east * degrees.length))] }),
    ...(voice === 'low' && sounds.length ? { sound: sounds[Math.floor(east * sounds.length) % sounds.length] } : {}),
    octave: e.lat >= 30 ? 12 : 0, repeats: strength < 2.5 ? 0 : strength < 4.5 ? 1 : 2, mag: e.mag, place: e.place, time: e.time };
}

const CHUNKS = [0, 2, 6, 8, 10, 16, 18, 24, 26];
/** One bar of a cut break: 16 slices of a two bar loop. Even bars run straight, odd bars are cut; `wild` adds a stutter. */
export function cutBar(piece: Piece, seed: number, bar: number, wild: boolean, gain: number): Hit[] {
  const b = piece.breaks!, phrase = Math.floor(bar / 8), half = b.slices / 2;
  const sound = b.sounds[(phrase + seed) % b.sounds.length];
  const order = Array.from({ length: half }, (_, i) => (bar % 2) * half + i);
  if (bar % 2 === 1) {
    const r = random(seed * 100_003 + bar);
    const pick = <T>(list: readonly T[]) => list[Math.floor(r() * list.length)];
    for (let n = 0; n < (wild ? 3 : 2); n++) { const at = pick([2, 6, 8, 10, 14]), from = pick(CHUNKS); order[at] = from; order[at + 1] = from + 1; }
    if (wild || bar % 8 === 7) { const at = pick([8, 12]), x = order[at]; order.splice(at, 4, x, x, x, x); }
  }
  return order.map((slice, step) => ({ step, sound, len: 1, gain: Math.round(b.gain * gain * (step % 4 === 0 ? 1 : step % 2 === 0 ? 0.9 : 0.75) * 100) / 100,
    begin: slice / b.slices, end: (slice + 1) / b.slices }));
}

/** The hits one stream plays: the main stream of a voice, or one of the parts of a piece. */
export function partHits(plan: BarPlan, voice: Voice, part?: Part): Hit[] {
  const hits = plan.hits[voice].filter((h) => !!h.answer === !!part?.answer);
  return part?.up ? hits.map((h) => h.note === undefined ? h : { ...h, note: h.note + part.up! }) : hits;
}

const CAP: Record<DataVoice, number> = { perc: 5, stab: 3, low: 2 };

export class Journey {
  readonly piece: Piece;
  readonly index: number;
  readonly startMs: number;
  bars: number;
  readonly drop: number | null;          // the bar of the day's drop
  readonly strongest: QuakeEvent | null;
  readonly keyShift: number;
  private day: QuakeEvent[];
  private live: { e: QuakeEvent; bar: number }[] = [];
  private extra: number[] = [];          // drops caused by live quakes
  private cache: { sounds: Sound[]; bright: number; counts: number[] }[] = [];
  private peak: number;

  constructor(opt: JourneyOptions) {
    const { piece, events, endMs } = opt;
    this.piece = piece;
    this.index = opt.index ?? 0;
    this.startMs = endMs - DAY_MS;
    this.keyShift = piece.keyShifts[this.index % piece.keyShifts.length];
    this.day = events.filter((e) => e.time > this.startMs && e.time <= endMs).sort((a, b) => a.time - b.time);
    this.strongest = this.day.reduce<QuakeEvent | null>((s, e) => (s === null || e.mag > s.mag ? e : s), null);
    this.drop = this.strongest ? Math.floor(this.barOfTime(this.strongest.time)) + 1 : null;
    this.bars = Math.max(piece.introBars + piece.dayBars, this.drop === null ? 0 : this.drop + LIFE_BARS);
    const counts = Array.from({ length: this.generations() }, (_, g) => this.window(g).length);
    this.peak = Math.max(1, ...counts.map((_, g) => this.average(counts, g)));
  }

  /** The place of a moment of the day in bars of the journey. */
  barOfTime(ms: number): number { return this.piece.introBars + ((ms - this.startMs) / DAY_MS) * this.piece.dayBars; }
  private generations(): number { return Math.ceil((this.piece.introBars + this.piece.dayBars) / GEN_BARS); }
  private average(counts: number[], g: number): number {
    const last = counts.slice(Math.max(0, g - 3), g + 1);
    return last.reduce((a, b) => a + b, 0) / 4;
  }
  private window(g: number): { e: QuakeEvent; frac: number }[] {
    const lo = g * GEN_BARS, hi = lo + GEN_BARS;
    return this.day.map((e) => ({ e, at: this.barOfTime(e.time) })).filter((x) => x.at >= lo && x.at < hi).map((x) => ({ e: x.e, frac: (x.at - lo) / GEN_BARS }));
  }

  /** Events that arrived while the music plays: they come in at bar `bar` (the next bar line). */
  add(events: readonly QuakeEvent[], bar: number): void {
    for (const e of events) {
      this.live.push({ e, bar });
      if (e.mag < BIG_QUAKE) continue;
      const start = (Math.floor(bar / 16) + 1) * 16, drop = start + 16;
      if (this.drops().every((d) => Math.abs(d - drop) >= DROP_SPACING)) { this.extra.push(drop); this.bars = Math.max(this.bars, drop + LIFE_BARS); }
    }
    this.cache.length = Math.min(this.cache.length, Math.floor(bar / GEN_BARS));
  }

  private breakBars(): number { return this.piece.breakBars ?? BREAK_BARS; }

  drops(): number[] { return [...(this.drop === null ? [] : [this.drop]), ...this.extra].sort((a, b) => a - b); }

  sectionOf(bar: number): { section: Section; left: number } {
    for (const drop of this.drops()) {
      const length = drop === this.drop ? this.breakBars() : LIFE_BARS;
      const start = Math.max(Math.min(8, drop - BUILD_BARS), drop - length);
      if (bar === drop) return { section: 'drop', left: 0 };
      if (bar >= start && bar < drop) return { section: bar >= drop - BUILD_BARS ? 'build' : 'break', left: drop - bar };
    }
    if (bar < this.piece.introBars) return { section: 'intro', left: 0 };
    return { section: this.inValley(bar) ? 'valley' : 'groove', left: 0 };
  }

  /** A valley comes whole or not at all: never into the 32 bars after a drop or the 8 bars before a break. */
  private inValley(bar: number): boolean {
    const v = this.piece.valley;
    if (!v || bar % v.every < v.from || bar % v.every >= v.from + v.bars) return false;
    const lo = bar - (bar % v.every) + v.from, hi = lo + v.bars;
    return this.drops().every((d) => lo >= d + BREAK_BARS || hi <= d - (d === this.drop ? this.breakBars() : LIFE_BARS) - 8);
  }

  private generation(g: number): { sounds: Sound[]; bright: number; counts: number[] } {
    while (this.cache.length <= g) {
      const k = this.cache.length, first = k * GEN_BARS;
      const before = this.cache[k - 1] ?? { sounds: [] as Sound[], bright: 0.3, counts: [] as number[] };
      const found = this.window(k);
      const counts = [...before.counts, found.length];
      const wanted = clamp(this.average(counts, k) / this.peak, 0, 1) * 0.7 + 0.2;
      const bright = before.bright + clamp(wanted - before.bright, -0.1, 0.1);
      let sounds = before.sounds.filter((s) => first < s.born + LIFE_BARS + GHOST_BARS);
      const fresh = [...found.map((x) => soundOf(this.piece, x.e, first, x.frac)),
        ...this.live.filter((l) => Math.floor(l.bar / GEN_BARS) === k).map((l) => soundOf(this.piece, l.e, l.bar, (l.bar % GEN_BARS) / GEN_BARS + 0.01))];
      for (const voice of ['perc', 'stab', 'low'] as const) {
        const best = fresh.filter((s) => s.voice === voice).sort((a, b) => b.mag - a.mag || a.time - b.time).slice(0, CHANGES_PER_VOICE);
        for (const s of best) {
          sounds = sounds.filter((o) => !(o.voice === voice && o.step === s.step));
          const same = sounds.filter((o) => o.voice === voice);
          if (same.length >= CAP[voice]) { const oldest = [...same].sort((a, b) => a.born - b.born)[0]; sounds = sounds.filter((o) => o !== oldest); }
          sounds = [...sounds, s];
        }
      }
      this.cache.push({ sounds, bright, counts });
    }
    return this.cache[g];
  }

  /** The data sounds heard in a bar (ghosts included). */
  soundsAt(bar: number): Sound[] {
    return this.generation(Math.floor(bar / GEN_BARS)).sounds.filter((s) => s.born <= bar && bar < s.born + LIFE_BARS + GHOST_BARS);
  }

  /** At most one line per 8 bars: the break says which quake is coming, the drop names it, else the strongest sound that has just come in. */
  announcement(bar: number): string | null {
    const marks: number[] = [...this.drops()];
    if (this.strongest && this.drop !== null) {
      const start = Math.max(Math.min(8, this.drop - BUILD_BARS), this.drop - this.breakBars());
      if (bar === this.drop) return `Drop: ${announceText(this.strongest)}`;
      if (start >= 0 && this.drop - start >= 8) {
        if (bar === start) return `Coming in ${this.drop - start} bars: ${announceText(this.strongest)}`;
        if (bar > start && bar < this.drop) return null;           // the countdown stays on the line until the drop
        marks.push(start);
      }
    }
    if (bar % 8 !== 0 || marks.some((d) => Math.abs(d - bar) < 8)) return null;
    const born = this.soundsAt(bar).filter((s) => s.born > bar - 8).sort((a, b) => b.mag - a.mag);
    return born.length ? announceText(born[0]) : null;
  }

  bar(bar: number): BarPlan {
    const p = this.piece;
    const gen = this.generation(Math.floor(bar / GEN_BARS));
    const { section, left } = this.sectionOf(bar);
    const bright = gen.bright;
    const drum = (list: Drum[]): Hit[] => list.map(([step, sound, gain]) => ({ step, sound, gain, len: 1 }));
    const line = (list: Written[]): Hit[] => list.map(([step, semi, len, gain]) => ({ step, note: p.bassRoot + this.keyShift + semi, len, gain }));
    const small = bar % 8 === 7;                       // every 8 bars something small
    const big = bar % 32 === 31;                       // every 32 something big: the floor drops out for a bar

    let kick = drum(small ? p.kickFill : p.kick);
    let bass = line(small ? p.bassFill : p.bass);
    let hat = drum(small ? p.hatFill : bright > 0.55 ? p.hatBusy : p.hat);
    const lifted = section === 'drop' || (section === 'groove' && this.drops().some((d) => bar > d && bar < d + BREAK_BARS));
    if (lifted) hat = drum(p.hatDrop);
    else if (p.hatAfter && section === 'groove' && !small && this.drops().some((d) => bar >= d + BREAK_BARS)) hat = drum(p.hatAfter);
    let answer: Hit[] = [];
    if (p.bassLines) {
      const figure = p.bassLines[(this.index + Math.floor(bar / 32)) % p.bassLines.length];
      bass = line(small ? p.bassFill : figure[bar % figure.length]);
    }
    if (p.answers && section !== 'intro' && bar % 2 === 1) { const phrase = p.answers[(this.index + Math.floor(bar / 8)) % p.answers.length]; answer = line(phrase[(bar >> 1) % phrase.length]); }
    if (section === 'valley') {
      const v = p.valley!;
      kick = drum(v.kick);
      bass = line(v.bass[bar % v.bass.length]);
      hat = small ? drum(p.hatFill) : [];
      answer = [];
    }
    if (big && section === 'groove') { bass = []; answer = []; kick = kick.filter((h) => h.step < 12); }

    const data: Hit[] = [], stab: Hit[] = [];
    const opened = gen.sounds.some((s) => s.mag >= OPEN_QUAKE && s.born <= bar && s.born >= bar - (bar % GEN_BARS));
    const top = opened ? p.stabCutoff.open : Math.round(p.stabCutoff.dark * (p.stabCutoff.bright / p.stabCutoff.dark) ** bright);
    for (const s of this.soundsAt(bar)) {
      // a sound repeats every bar it lives: dub works by repetition, and a bar that alternates would change all the time
      const ghost = bar >= s.born + LIFE_BARS;
      const gain = s.gain * p.dataGain[s.voice] * (ghost ? 0.4 : 1);
      // played echoes: the same sound again three steps later, softer each time, never off the voice's steps
      const repeats = s.voice === 'stab' ? Math.max(s.repeats, p.echoMin ?? 0) : s.repeats;
      for (let n = 0; n <= (ghost ? 0 : repeats); n++) {
        const step = s.step + n * 3;
        if (step >= STEPS || (n > 0 && !p.steps[s.voice].includes(step))) continue;
        const hit: Hit = { step, gain: Math.round(gain * 0.55 ** n * 100) / 100, len: s.len };
        if (s.voice === 'stab') {
          stab.push({ ...hit, note: p.stabRoot + this.keyShift + s.degree! + s.octave, cutoff: top, echo: Math.min(0.6, 0.2 + repeats * 0.18) });
        } else data.push({ ...hit, sound: s.sound });
      }
    }

    if (section === 'break') {
      // take out before you add: the floor goes with the first bar of the break, and the low end too unless the piece carries one through
      bass = p.breakBass ? line(p.breakBass[bar % p.breakBass.length]) : [];
      answer = []; kick = [];
      hat = left > 16 ? hat : p.breaks ? [] : hat.filter((h) => h.step % 4 === 2);
    } else if (section === 'build') {
      bass = []; answer = [];
      kick = left > 4 || left <= 2 ? [] : drum(p.kick);
      const roll = left > 4 ? p.roll.filter((d) => d[0] % 2 === 0) : p.roll;
      hat = drum(roll).map((h, i, all) => ({ ...h, gain: Math.round(h.gain * (1 - (Math.max(left, 2) - i / all.length) / (BUILD_BARS + 1) * 0.7) * 100) / 100 }));
      // the last two bars are the same: nothing is written at the last one, so the drop can be sent early and lands on its bar
      if (left <= 2) { data.length = 0; stab.length = 0; }
      else for (const h of stab) h.cutoff = Math.round(p.stabCutoff.dark * (p.stabCutoff.open / p.stabCutoff.dark) ** ((BUILD_BARS - left) / BUILD_BARS));
    } else if (section === 'drop') {
      for (const h of stab) h.cutoff = p.stabCutoff.open;
      hat = [...hat, ...drum(p.crash)];
    }
    // the cut break belongs to the hat voice; the build has its roll instead
    if (p.breaks && section !== 'build') {
      const gain = section === 'valley' ? p.valley!.breakGain : section === 'intro' ? 0.6 : section === 'break' ? 0.75 : 1;
      hat = [...hat, ...cutBar(p, this.index, bar, lifted, gain)];
    }
    const kicked = new Set(kick.filter((h) => !p.snares?.includes(h.sound!)).map((h) => h.step));
    if (!p.bassOnKick) bass = bass.filter((h) => !kicked.has(h.step));    // the low end never sits on the kick
    const taken = new Set(bass.flatMap((h) => Array.from({ length: h.len }, (_, i) => h.step + i)));
    bass = [...bass, ...answer.filter((h) => !Array.from({ length: h.len }, (_, i) => h.step + i).some((x) => taken.has(x))).map((h) => ({ ...h, answer: true }))];
    const perc = data.filter((h) => !(p.lowSounds.includes(h.sound!) && kicked.has(h.step)));
    for (const h of [...hat, ...perc]) if (h.begin === undefined && p.pan[h.sound!] !== undefined) h.pan = p.pan[h.sound!];
    const sorted = (h: Hit[]) => h.sort((a, b) => a.step - b.step || String(a.sound ?? a.note).localeCompare(String(b.sound ?? b.note)));
    return { bar, section, hits: { kick: sorted(kick), bass: sorted(bass), hat: sorted(hat), perc: sorted(perc), stab: sorted(stab) },
      announce: this.announcement(bar), brightness: bright };
  }
}

/** Patterns of consecutive bars as one: `texts[i]` sounds in bar `firstTakt + i` (bars of the studio count from 1, cycle 0 is bar 1). */
export function windowPattern(texts: readonly string[], firstTakt: number): string {
  if (texts.every((t) => t === texts[0])) return texts[0];
  const n = texts.length, turned = Array<string>(n);
  texts.forEach((t, i) => { turned[(((firstTakt - 1 + i) % n) + n) % n] = t; });
  return `cat(${turned.join(', ')})`;
}

const note2 = (x: number) => String(Math.round(x * 100) / 100);

// the slice positions of one lane, step by step; a rest gets the neutral value, it plays nothing
const slices = (hits: readonly Hit[], cells: string[], key: 'begin' | 'end', rest: number) =>
  `.${key}("${cells.map((c, step) => c === '~' ? rest : Number(hits.find((h) => h.step === step && h.sound === c && h.begin !== undefined)![key]!.toFixed(5))).join(' ')}")`;

/** The hits of one voice as a Strudel pattern of one bar; hits that share everything but the step share a lane. */
export function toPattern(hits: readonly Hit[]): string {
  if (hits.length === 0) return 'silence';
  const lanes: { key: string; hit: Hit; cells: string[] }[] = [];
  for (const h of hits) {
    const key = [h.note !== undefined ? 'n' : h.begin !== undefined ? 'c' : 's', note2(h.gain), h.len, h.cutoff ?? '', h.echo ?? '', h.pan ?? ''].join('|');
    let lane = lanes.find((l) => l.key === key && l.cells[h.step] === '~');
    if (!lane) lanes.push(lane = { key, hit: h, cells: Array<string>(STEPS).fill('~') });
    lane.cells[h.step] = h.note === undefined ? h.sound! : String(h.note);
  }
  const text = lanes.map(({ hit, cells }) => hit.note === undefined
    ? `s("${cells.join(' ')}")` + (hit.begin === undefined ? '' : slices(hits, cells, 'begin', 0) + slices(hits, cells, 'end', 1))
      + `.gain(${note2(hit.gain)})` + (hit.pan === undefined ? '' : `.pan(${hit.pan})`)
    : `note("${cells.join(' ')}").velocity(${note2(hit.gain)}).legato(${hit.len})`
      + (hit.cutoff === undefined ? '' : `.cutoff(${hit.cutoff})`) + (hit.echo === undefined ? '' : `.k6(${note2(hit.echo)})`));
  return text.length === 1 ? text[0] : `stack(${text.join(', ')})`;
}
