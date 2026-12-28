// The set watch: what an AI player cannot feel after an hour of playing, counted. One sample per bar (what sounds, where its hits are, which notes,
// where the filters stand) goes in; out come: things sounding at once, hits per bar and empty steps, how often the same trick, figure, shout, roll or
// break form came back, minutes since the last rest and in the same key, and which element has never stood alone. It only counts and says; nothing is
// refused or blocked. Pure: no I/O, no clock of its own (set_watch_run.ts reads the studio).

/** The lines. A count above its line is said, with the one thing to do next (always: take out, never add). */
export const LIMITS = {
  things: 5,            // things sounding at once
  things_bars: 4,       // ... for this many bars in a row
  hits: 56,             // hits per bar over all voices
  trick: 2,             // the same trick, figure, shout, roll or break form per set
  lead_bars: 32,        // a melody is an event: bars in a row
  breaks: 3,            // breaks within BREAK_WINDOW bars
  rest_minutes: 12,     // minutes without a rest
  key_minutes: 20,      // minutes in the same key
  alone_bars: 64,       // bars an element has played without ever standing alone
} as const;

/** The lines of the sound check (set_watch_sound.ts judges). Over a line: one sentence of advice, nothing is refused. */
export const SOUND_LINES = {
  low_end_db: 12,       // kick minus bass in the sub band, either way: past this one of the two is not heard under the other (measured 23.12.: FM bass 18 dB under the kick)
  mono_above: 0.97,     // stereo correlation of the whole: above this it is almost mono (measured 23.12.: 0.99 an hour into a set)
  apart_below: 0.2,     // ... below this much of it cancels when a club system sums to mono
  mono_bars: 16,        // "almost mono" is said of a whole phrase: a kick and bass section alone is rightly mono for a while
  min_bars: 4,          // bars before a low end or a falls-apart verdict: one bar can be a fill
  stale_bars: 32,       // values that could not be measured again are kept this long (the longest break), then they are not measured
  dead_side_db: 40,     // one side of the output this far under the other is a dead channel, not a stereo picture: no correlation is said
} as const;

export const STEPS = 16;                  // grid of one 4/4 bar
export const REST_BARS = 8;               // a rest: at most REST_THINGS things for this many bars
export const REST_THINGS = 2;
export const BREAK_WINDOW = 128;          // bars
export const SAY_EVERY_BARS = 16;         // one rule is said at most once per this many bars
export const SAY_GAP_BARS = 8;            // and two lines of the watch are at least this far apart
export const RECENT_BARS = 16;            // a repeated trick is said while its last time is this close
export const NEW_SET_SILENCE_MS = 10 * 60_000;
const FIGURE_AWAY_BARS = 16;              // a figure that was gone this long and returns has "come back"
const SHOUT_GAP_BARS = 2;
const ROLL_HITS = 8;
const FILTER_ARMED = 0.1, FILTER_RIDE = 0.25;
const KEY_WINDOW = 16, KEY_FIT = 0.85, KEY_MIN_NOTES = 8;
const NOTELESS_LINE_BARS = 4, NOTELESS_BARS = 16;   // bars without a note: the key line goes quiet, then the key clock is dropped

export type VoiceRole = 'kick' | 'drum' | 'shout' | 'bass' | 'lead' | 'figure' | 'pad' | 'whole';   // whole: a deck track, a loop or a module
export interface Voice {
  id: string;
  name: string;
  role: VoiceRole;
  count: number;             // things it stands for (a groove machine: its running tracks)
  kick?: boolean;            // it carries the kick frame
  lowKick?: boolean;         // a groove machine: one of its running tracks plays a kick (the sound check measures no other machine as kick)
  steps: number[] | null;    // onsets on the 16-step grid of this bar; null: not known
  tones: number[];           // MIDI notes in this bar
  figure?: string;           // fingerprint of its whole material
}
export interface BarSample { bar: number; ms: number; voices: Voice[]; filters: Record<string, { value: number; drums: boolean }> }

export type Rule = 'too_much' | 'two_leads' | 'long_lead' | 'dense' | 'trick' | 'breaks' | 'no_rest' | 'same_key' | 'never_alone';
export interface Over { rule: Rule; text: string; next: string }
export interface Report {
  since_minutes: number; bars: number;
  now: { things: number; playing: string[]; hits: number; empty_steps: number | null };
  most: { things: number; hits: number };
  rest_minutes: number;
  key: { minutes: number } | null;
  repeats: { what: string; times: number }[];
  breaks: { count: number; stop_bars: number; forms: { form: string; times: number }[] };
  never_alone: { element: string; bars: number }[];
  over: Over[];
  line: string | null;
  limits: typeof LIMITS;
}

const NOTE_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const inScale = (pc: number, root: number): boolean => MAJOR.includes((pc - root + 12) % 12);

const thingsOf = (voices: readonly Voice[]): number => voices.reduce((n, v) => n + v.count, 0);
const hitsOf = (voices: readonly Voice[]): number => voices.reduce((n, v) => n + (v.steps?.length ?? 0), 0);
/** Empty steps of the bar; null while nothing is known about the onsets of any voice (loops, decks, machines). */
function emptyOf(voices: readonly Voice[]): number | null {
  if (voices.length === 0 || voices.some((v) => v.steps === null)) return null;
  return STEPS - new Set(voices.flatMap((v) => v.steps!)).size;
}

interface Element { name: string; kick: boolean; bars: number; alone: number; run: number; lastBar: number }
interface Trick { what: string; times: number; last: number }

export class SetWatch {
  private startMs: number | null = null;
  private lastSoundMs = 0;
  private nowMs = 0;
  private bar = 0;
  private bars = 0;
  private voices: Voice[] = [];
  private most = { things: 0, hits: 0 };
  private overThings = 0;
  private overHits = 0;
  private twoLeads = 0;
  private quietBars = 0;
  private restMs: number | null = null;
  private elements = new Map<string, Element>();
  private tricks = new Map<string, Trick>();
  private shouts = new Map<string, number>();
  private figures = new Map<string, number>();    // element and figure -> the bar it was last heard
  private rollBase = new Map<string, { bar: number; hits: number }>();
  private filterArmed = new Map<string, boolean>();
  private kickBar: number | null = null;          // the last bar with a kick frame
  private breakFrom: number | null = null;
  private breakKeeps = '';
  private breakList: { from: number; length: number; form: string }[] = [];
  private tonal: number[][] = [];
  private keyRoot: number | null = null;
  private keyMs: number | null = null;
  private noteless = 0;
  private said = new Map<Rule, number>();
  private lastSaid: number | null = null;

  reset(): void { Object.assign(this, new SetWatch()); }

  /** A trick named from outside (a planned one the bars cannot show), counted at the bar that is on. */
  mark(what: string): void { this.trick(what); }

  private trick(what: string, key: string = what): void {
    const t = this.tricks.get(key);
    this.tricks.set(key, { what, times: (t?.times ?? 0) + 1, last: this.bar });
  }

  /** One bar of the studio. A bar is taken once; a clock that went back keeps the counts and starts the runs again. */
  add(s: BarSample): void {
    const sound = s.voices.length > 0;
    if (this.startMs === null && !sound) return;
    if (sound && this.startMs !== null && s.ms - this.lastSoundMs >= NEW_SET_SILENCE_MS) this.reset();
    if (this.startMs !== null && s.bar === this.bar) return;
    if (this.startMs !== null && s.bar < this.bar) this.restartRuns();
    const next = this.startMs !== null && s.bar === this.bar + 1;
    if (this.startMs === null) { this.startMs = s.ms; this.keyMs = s.ms; }
    this.bar = s.bar;
    this.nowMs = s.ms;
    if (sound) { this.lastSoundMs = s.ms; this.bars++; }
    this.voices = s.voices;
    const things = thingsOf(s.voices), hits = hitsOf(s.voices);
    this.most = { things: Math.max(this.most.things, things), hits: Math.max(this.most.hits, hits) };
    this.overThings = things > LIMITS.things ? this.overThings + 1 : 0;
    this.overHits = hits > LIMITS.hits ? this.overHits + 1 : 0;
    this.twoLeads = s.voices.filter((v) => v.role === 'lead').length > 1 ? this.twoLeads + 1 : 0;
    this.quietBars = things <= REST_THINGS ? (next ? this.quietBars + 1 : 1) : 0;
    if (this.quietBars >= REST_BARS) this.restMs = s.ms;
    this.countElements(s.voices, next);
    this.countTricks(s);
    this.countBreaks(s.voices);
    this.countKey(s.voices, s.ms);
  }

  private restartRuns(): void {
    this.overThings = this.overHits = this.twoLeads = this.quietBars = 0;
    this.kickBar = this.breakFrom = this.lastSaid = null;
    this.said.clear(); this.rollBase.clear(); this.shouts.clear(); this.figures.clear(); this.breakList = [];
    for (const e of this.elements.values()) e.run = e.lastBar = 0;
    for (const t of this.tricks.values()) t.last = -RECENT_BARS;   // counted, but not "just now"
  }

  private countElements(voices: readonly Voice[], next: boolean): void {
    const others = thingsOf(voices.filter((v) => !v.kick));
    for (const v of voices) {
      const e = this.elements.get(v.id) ?? { name: v.name, kick: false, bars: 0, alone: 0, run: 0, lastBar: 0 };
      e.name = v.name; e.kick = v.kick === true;
      e.run = next && e.lastBar === this.bar - 1 ? e.run + 1 : 1;
      e.lastBar = this.bar;
      e.bars++;
      if (others <= v.count) e.alone++;   // nothing but the kick frame beside it
      this.elements.set(v.id, e);
    }
  }

  private countTricks(s: BarSample): void {
    for (const v of s.voices) {
      if (v.role === 'shout') {
        const last = this.shouts.get(v.id);
        if (last === undefined || this.bar - last > SHOUT_GAP_BARS) this.trick(`one-shot ${v.name}`);
        this.shouts.set(v.id, this.bar);
      }
      if ((v.role === 'kick' || v.role === 'drum') && v.steps !== null) {
        const before = this.rollBase.get(v.id);
        if (v.steps.length >= ROLL_HITS && before && before.hits > 0 && before.hits < ROLL_HITS && v.steps.length >= 2 * before.hits) this.trick(v.role === 'kick' ? 'kick roll' : `roll on ${v.name}`);
        this.rollBase.set(v.id, { bar: this.bar, hits: v.steps.length });
      }
      // a figure is played: its first time and every return after it was away (the bass under a drop returns by design)
      if (v.figure !== undefined && (v.role === 'lead' || v.role === 'figure' || v.role === 'pad')) {
        const key = `figure ${v.id} ${v.figure}`;
        const last = this.figures.get(key);
        if (last === undefined || this.bar - last > FIGURE_AWAY_BARS) this.trick(`the same figure on ${v.name}`, key);
        this.figures.set(key, this.bar);
      }
    }
    for (const [path, f] of Object.entries(s.filters)) {
      const off = Math.abs(f.value);
      const armed = this.filterArmed.get(path);
      if (off < FILTER_ARMED) this.filterArmed.set(path, true);
      else if (off >= FILTER_RIDE && armed === true) {
        this.filterArmed.set(path, false);
        if (f.drums) this.trick('filter rise on the drums');   // a ride on one figure is its story, not a trick
      }
    }
  }

  private countBreaks(voices: readonly Voice[]): void {
    if (voices.some((v) => v.kick || v.role === 'whole')) {   // a deck or a loop may carry the kick: no break is assumed
      if (this.breakFrom !== null) {
        const length = this.bar - this.breakFrom;
        const size = length <= 1 ? '1 bar' : length <= 4 ? '2 to 4 bars' : length <= 8 ? '5 to 8 bars' : 'over 8 bars';
        const form = `${size} without kick, ${this.breakKeeps}`;
        this.breakList.push({ from: this.breakFrom, length, form });
        const same = this.breakList.filter((b) => b.form === form).length;
        const what = `break of one form (${form})`;
        if (same > 1) this.tricks.set(what, { what, times: same, last: this.bar });
        this.breakFrom = null;
      }
      this.kickBar = this.bar;
    } else if (this.kickBar !== null) {
      if (this.breakFrom === null) this.breakFrom = this.bar;
      const roles = [...new Set(voices.map((v) => v.role))].sort();
      this.breakKeeps = roles.length > 0 ? `with ${roles.join(' and ')}` : 'with nothing';
    }
  }

  private countKey(voices: readonly Voice[], ms: number): void {
    const notes = voices.flatMap((v) => v.tones.map((t) => ((t % 12) + 12) % 12));
    if (notes.length === 0) {   // long without any pitched note: the next pitched part starts a fresh key clock
      if (++this.noteless >= NOTELESS_BARS) { this.tonal = []; this.keyRoot = this.keyMs = null; }
      return;
    }
    this.noteless = 0;
    this.tonal.push(notes);
    if (this.tonal.length > KEY_WINDOW) this.tonal.shift();
    const all = this.tonal.flat();
    if (all.length < KEY_MIN_NOTES) return;
    const share = (root: number): number => all.filter((pc) => inScale(pc, root)).length / all.length;
    if (this.keyRoot !== null && share(this.keyRoot) >= KEY_FIT) return;
    let best = 0;
    for (let root = 1; root < 12; root++) if (share(root) > share(best)) best = root;
    if (this.keyRoot !== null) {
      if (share(best) < KEY_FIT) return;   // between two keys: wait until one holds
      this.keyMs = ms;
    }
    this.keyMs ??= ms;
    this.keyRoot = best;
  }

  private minutesSince(ms: number | null): number { return ms === null ? 0 : Math.max(0, Math.floor((this.nowMs - ms) / 60_000)); }

  private breaksLately(): number { return this.breakList.filter((b) => this.bar - b.from < BREAK_WINDOW).length; }

  private neverAlone(atLeast: number): { element: string; bars: number }[] {
    return [...this.elements.values()].filter((e) => !e.kick && e.alone === 0 && e.bars >= atLeast)
      .sort((a, b) => b.bars - a.bars).map((e) => ({ element: e.name, bars: e.bars }));
  }

  /** What is over its line now, the most pressing first. */
  over(): Over[] {
    const out: Over[] = [];
    if (this.voices.length === 0) return out;
    const run = (v: Voice): number => this.elements.get(v.id)?.run ?? 0;
    const things = thingsOf(this.voices);
    if (this.overThings >= LIMITS.things_bars) {
      // the one that has run longest and is neither the kick frame nor the bass nor the lead
      const spare = [...this.voices].filter((v) => !v.kick && v.role !== 'bass' && v.role !== 'lead').sort((a, b) => run(b) - run(a))[0]
        ?? [...this.voices].filter((v) => !v.kick).sort((a, b) => run(b) - run(a))[0];
      out.push({ rule: 'too_much', text: `${things} things sound at once for ${this.overThings} bars (keep it at ${LIMITS.things})`,
        next: spare ? `take ${spare.name} out` : 'take one track out' });
    }
    const leads = this.voices.filter((v) => v.role === 'lead').sort((a, b) => run(b) - run(a));
    if (this.twoLeads >= LIMITS.things_bars && leads.length > 1) {
      out.push({ rule: 'two_leads', text: `${leads.length} leading parts at once (one per section)`, next: `take ${leads[0]!.name} out` });
    }
    if (leads.length > 0 && run(leads[0]!) > LIMITS.lead_bars) {
      out.push({ rule: 'long_lead', text: `the melody ${leads[0]!.name} has run ${run(leads[0]!)} bars (a melody is an event)`, next: `take ${leads[0]!.name} out` });
    }
    if (this.overHits >= LIMITS.things_bars) {
      const busy = [...this.voices].filter((v) => !v.kick).sort((a, b) => (b.steps?.length ?? 0) - (a.steps?.length ?? 0))[0];
      const empty = emptyOf(this.voices);
      out.push({ rule: 'dense', text: `${hitsOf(this.voices)} hits per bar${empty === null ? '' : `, ${empty} of ${STEPS} steps empty`}`,
        next: busy ? `take ${busy.name} out` : 'thin the busiest part' });
    }
    const trick = [...this.tricks.values()].filter((t) => t.times > LIMITS.trick && this.bar - t.last < RECENT_BARS).sort((a, b) => b.last - a.last || b.times - a.times)[0];   // the one just heard first
    if (trick) out.push({ rule: 'trick', text: `${trick.what}: ${trick.times} times this set (${LIMITS.trick} is enough)`, next: 'leave it out from here' });
    if (this.breaksLately() > LIMITS.breaks) {
      out.push({ rule: 'breaks', text: `${this.breaksLately()} breaks in the last ${BREAK_WINDOW} bars`, next: 'leave the next break out and let the groove run' });
    }
    const rest = this.minutesSince(this.restMs ?? this.startMs);
    if (rest >= LIMITS.rest_minutes) out.push({ rule: 'no_rest', text: `${rest} minutes without a rest`, next: `take all but the kick and one part out for ${REST_BARS * 2} bars` });
    const key = this.keyRoot === null ? 0 : this.minutesSince(this.keyMs);
    if (key >= LIMITS.key_minutes && this.noteless < NOTELESS_LINE_BARS) {
      out.push({ rule: 'same_key', text: `${key} minutes in the same key (${NOTE_NAMES[this.keyRoot!]} major or its relatives)`,
        next: 'take the pitched parts out and bring the next one in another key' });
    }
    const never = this.neverAlone(LIMITS.alone_bars).filter((n) => this.voices.some((v) => v.name === n.element))[0];
    if (never) out.push({ rule: 'never_alone', text: `${never.element} has played ${never.bars} bars and never stood alone`, next: 'take the others out for 4 bars; what does not carry then leaves' });
    return out;
  }

  private static say(o: Over): string { return `set watch: ${o.text}. Next: ${o.next}.`; }

  /** The top line, for a read: nothing is marked as said. */
  line(): string | null { const o = this.over()[0]; return o ? SetWatch.say(o) : null; }

  /** The line for an answer the player gets anyway: one rule, not said within SAY_EVERY_BARS, SAY_GAP_BARS after the last line. Marks it as said. */
  nudge(): string | null {
    if (this.lastSaid !== null && this.bar - this.lastSaid < SAY_GAP_BARS) return null;
    const o = this.over().find((x) => { const t = this.said.get(x.rule); return t === undefined || this.bar - t >= SAY_EVERY_BARS; });
    if (!o) return null;
    this.said.set(o.rule, this.bar);
    this.lastSaid = this.bar;
    return SetWatch.say(o);
  }

  report(): Report {
    return {
      since_minutes: this.minutesSince(this.startMs), bars: this.bars,
      now: { things: thingsOf(this.voices), playing: this.voices.map((v) => (v.count > 1 ? `${v.name} (${v.count})` : v.name)), hits: hitsOf(this.voices), empty_steps: emptyOf(this.voices) },
      most: { ...this.most },
      rest_minutes: this.minutesSince(this.restMs ?? this.startMs),
      key: this.keyRoot === null ? null : { minutes: this.minutesSince(this.keyMs) },
      repeats: [...this.tricks.values()].filter((t) => t.times > 1).map((t) => ({ what: t.what, times: t.times })).sort((a, b) => b.times - a.times),
      breaks: { count: this.breakList.length, stop_bars: this.breakList.filter((b) => b.length === 1).length,
        forms: [...new Set(this.breakList.map((b) => b.form))].map((form) => ({ form, times: this.breakList.filter((b) => b.form === form).length })).sort((a, b) => b.times - a.times) },
      never_alone: this.neverAlone(32),
      over: this.over(),
      line: this.line(),
      limits: LIMITS,
    };
  }
}

// ---------- voices of a Strudel stream ----------
/** One evaluated onset: the beat in the bar (0..4), the sound of a kit hit, the note of an instrument. */
export interface Hit { pos: number; s: string | null; ton: number | null; leise?: boolean }
export interface StreamFacts { strom: number; kit: boolean; label: string | null; graph: string | null; role: string }

const KICK_SOUND = /^(bd|kick|kk)/i;
const DRUM_SOUND = /^(sd|sn|cp|cl|hh|ch|oh|cy|cr|rd|ride|rim|rs|cb|tom|lt|mt|ht|perc|sh|tamb|conga|bongo|clave|snare|clap|hat|shaker|crash)/i;
const ACID = /acid|303/i;
const MELODY = /melod|lead|hook|chord|stab|keys|piano|arp/i;
const MELODY_PITCHES = 4;

const stepsOf = (hits: readonly Hit[]): number[] => hits.map((h) => Math.min(STEPS - 1, Math.floor((h.pos + 1e-6) * 4)));
export const fingerprint = (bars: readonly (readonly Hit[])[]): string => {
  let h = 5381;
  for (const c of JSON.stringify(bars.map((b) => b.map((x) => [x.pos, x.s, x.ton])))) h = ((h * 33) ^ c.charCodeAt(0)) >>> 0;
  return h.toString(36);
};

/** The voices a stream adds to one bar: a kit stream one per sound it plays in this bar, an instrument stream one. `bars`: the evaluated bars of its
 *  pattern, `at`: the bar of them that plays now. */
export function streamVoices(f: StreamFacts, bars: readonly (readonly Hit[])[], at: number): Voice[] {
  const hits = (bars[((at % bars.length) + bars.length) % bars.length] ?? []).filter((h) => !h.leise);
  if (hits.length === 0) return [];
  if (f.kit) {
    const sounds = new Map<string, Hit[]>();
    for (const h of hits) sounds.set(h.s ?? '?', [...(sounds.get(h.s ?? '?') ?? []), h]);
    return [...sounds].map(([s, own]) => {
      const role: VoiceRole = KICK_SOUND.test(s) ? 'kick' : DRUM_SOUND.test(s) ? 'drum' : 'shout';
      return { id: `stream ${f.strom}/${s}`, name: `${s} on stream ${f.strom}`, role, count: 1, ...(role === 'kick' ? { kick: true } : {}), steps: stepsOf(own), tones: [] };
    });
  }
  const tones = hits.flatMap((h) => (h.ton === null ? [] : [h.ton]));
  const named = `${f.label ?? ''} ${f.graph ?? ''}`;
  const pitches = new Set(bars.flatMap((b) => b.flatMap((h) => (h.ton === null ? [] : [h.ton])))).size;
  const kick = f.role === 'geruest' && /kick/i.test(named);
  let role: VoiceRole = kick ? 'kick' : f.role === 'geruest' || f.role === 'perkussion' ? 'drum' : f.role === 'bass' ? 'bass' : f.role === 'textur' ? 'pad' : 'figure';
  // a melody is several pitches that lead; an acid line is one figure whose filter tells the story
  if ((role === 'figure' || role === 'pad') && !ACID.test(named) && (f.role === 'lead' || MELODY.test(named)) && pitches >= MELODY_PITCHES) role = 'lead';
  const pitched = role === 'bass' || role === 'lead' || role === 'figure' || role === 'pad';
  return [{ id: `stream ${f.strom}`, name: `${f.label || f.graph || 'stream'} (stream ${f.strom})`, role, count: 1, ...(kick ? { kick: true } : {}),
    steps: stepsOf(hits), tones: pitched ? tones : [], ...(pitched ? { figure: fingerprint(bars) } : {}) }];
}

/** A loop, SEQ deck or module by its name: what it most likely is. */
export function namedVoice(id: string, name: string): Voice {
  const role: VoiceRole = /vox|voice|word|shout/i.test(name) ? 'shout' : /melod|lead|hook|chord|stab|keys|piano|arp/i.test(name) ? 'lead'
    : /kick|drum|beat/i.test(name) ? 'kick' : /perc|hat|top|clap|snare|rim/i.test(name) ? 'drum' : /bass/i.test(name) ? 'bass' : 'whole';
  return { id, name, role, count: 1, ...(role === 'kick' ? { kick: true } : {}), steps: null, tones: [] };
}
