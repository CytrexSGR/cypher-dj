// The set watch in the studio (set_watch.ts counts): once a bar, late in the bar, it looks at what is audible on the master (history/audible.ts), takes the
// onsets of the sounding stream patterns from the check child (evaluated once per pattern) and the filter rows, and feeds one sample. `plan` runs the same
// count over planned parts (scenes, patterns, machine tracks) before a set. It reads only; nothing in the studio is changed.
// Each bar it also takes the sound measurement (set_watch_sound.ts). While nothing is audible on the master (a set checked behind a closed master or on
// headphones) the sound check takes the running streams and machines instead.
import { ALLE_STROEME } from '../../../contract/streams.ts';
import { pultPlaceIds, pultContainerPfad, pultFaderDefault } from '../../../contract/pult.ts';
import { audibleItems, type Item, type StudioView } from '../history/audible.ts';
import { SetWatch, streamVoices, namedVoice, LIMITS, type Hit, type Over, type Report, type StreamFacts, type Voice, type BarSample } from './set_watch.ts';
import { SoundBook, soundSources, type SoundBar, type SoundBlock, type Source } from './set_watch_sound.ts';
import type { TaktEin } from '../../../hand/mischung.ts';

export const PROFILE_BARS = 16;       // bars of a pattern that are evaluated; a longer cycle is seen only in its first 16
export const PLAN_BARS_MAX = 4000;    // about two hours
const PLAN_PARTS_MAX = 64;
const SAMPLE_FROM = 0.6;              // share of the bar after which it is taken: the meters then speak of this bar
const TICK_MS = 150;
const CACHE_MAX = 64;
const CLOSED_DB = -60;                // a fader at or below this is closed
const RUNNING_DB = -60;               // a stream above this on its own meter plays
const NOT_SEEN = 'onsets and notes of decks, loops, SEQ and groove machines; mutes inside a machine; what a module plays';

export interface Entry { strom: number; text: string; zyklus: number; takte: number; anker: number; versatz: number; lane: unknown[]; midi: boolean }
export type Evaluated = Record<string, { takte: { zyklus: number; ereignisse: Hit[] }[] } | { fehler: string }> | { fehler: string };
export interface StreamNow { text: string; label: string | null; kit: boolean; graph: string | null; role: string; anker: number; versatz: number; lane: unknown[] }
export interface PlanScene {
  muster: Record<string, string>; bezeichnung?: Record<string, string>; graphen?: Record<string, string>;
  machines?: Record<string, { units?: { muster: number | null }[] } | null>;
}

export interface SetWatchStudio {
  clock(): { beat: number; bpm: number } | null;          // the core clock; null: no core
  proTakt(): number;
  view(): StudioView;                                      // its streamLabel has to give the stream number
  stream(strom: number): StreamNow;
  machineTracks(place: number): number;
  machineKick(place: number): boolean;                    // a running track of the machine plays a kick
  filterRow(strom: number): string | null;                 // the core row of the stream's filter
  evaluate(entries: Entry[], proTakt: number): Promise<Evaluated>;
  scene(name: string): PlanScene | null;                   // a scene of the open live project
  roleOf(strom: number, graph: string | null, kit: boolean): string;
  ringBar(channel: string): { take: TaktEin } | { why: string };      // the newest whole bar of a ring channel
  correlation(): { correlation: number; on: 'master' | 'cue' } | { why: string; dead?: boolean };
  trackRows(strom: number): { fader: number; trim: number; mute: boolean };   // the stream's own track: fader and trim in dB
  stripOfStream(strom: number): string | null;                       // the place strip the stream sounds through
}

interface Profile { zyklus: number; bars: Hit[][] | null }   // bars null: the pattern did not evaluate

export interface PlanPart { name?: string; bars: number; scene?: string; patterns?: Record<string, string>; machine_tracks?: number; tricks?: string[] }
export class PlanError extends Error {}

const silent = (text: string): boolean => text.trim() === '' || text.trim() === 'silence';

export class SetWatchRun {
  readonly watch = new SetWatch();
  private readonly sound = new SoundBook();
  private readonly studio: SetWatchStudio;
  private readonly now: () => number;
  private readonly profiles = new Map<string, Profile>();
  private readonly pending = new Set<string>();
  private readonly latest = new Map<number, Profile>();   // per stream, the profile last used
  private failed = false;
  private lastBar = 0;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(studio: SetWatchStudio, now: () => number = Date.now) {
    this.studio = studio;
    this.now = now;
  }

  start(): void {
    if (this.timer !== null) return;
    this.timer = setInterval(() => { try { this.tick(); } catch (e) { if (!this.failed) console.error('set watch:', e); this.failed = true; } }, TICK_MS);
    this.timer.unref();
  }

  schliesse(): void { if (this.timer !== null) clearInterval(this.timer); this.timer = null; }

  private keep(key: string, p: Profile): void {
    this.profiles.set(key, p);
    if (this.profiles.size > CACHE_MAX) this.profiles.delete(this.profiles.keys().next().value!);
  }

  private ask(key: string, entry: Entry, proTakt: number): void {
    if (this.pending.has(key)) return;
    this.pending.add(key);
    void this.studio.evaluate([entry], proTakt).then((r) => {
      const one = 'fehler' in r ? null : (r as Exclude<Evaluated, { fehler: string }>)[entry.strom];
      this.keep(key, { zyklus: entry.zyklus, bars: one && 'takte' in one ? one.takte.map((t) => t.ereignisse) : null });
    }).catch(() => this.keep(key, { zyklus: entry.zyklus, bars: null })).finally(() => this.pending.delete(key));
  }

  /** The voices of the sounding streams; null while a pattern is still being evaluated (a half picture would read as a break). */
  private streams(strips: readonly number[], cycle: number, proTakt: number): Voice[] | null {
    const out: Voice[] = [];
    let waiting = false;
    for (const n of strips) {
      const s = this.studio.stream(n);
      if (silent(s.text)) continue;   // a tail of a stopped pattern
      const key = `${n}|${s.anker}|${s.versatz}|${s.kit}|${s.text}|${JSON.stringify(s.lane)}`;
      let p = this.profiles.get(key);
      if (p) this.latest.set(n, p);
      else {
        this.ask(key, { strom: n, text: s.text, zyklus: cycle, takte: PROFILE_BARS, anker: s.anker, versatz: s.versatz, lane: s.lane, midi: !s.kit }, proTakt);
        p = this.latest.get(n);   // a write in the running set: the last known profile stands in, so no bar is lost and no run restarts
      }
      if (!p) waiting = true;
      else if (p.bars === null) out.push(namedVoice(`stream ${n}`, `${s.label || s.graph || 'stream'} (stream ${n})`));
      else out.push(...streamVoices({ strom: n, kit: s.kit, label: s.label, graph: s.graph, role: s.role }, p.bars, cycle - p.zyklus));
    }
    return waiting ? null : out;
  }

  private machine(place: number, count: number): Voice {
    return { id: `machine ${place}`, name: place > 0 ? `the machine on place ${place}` : 'the groove machine', role: 'drum', count: Math.max(1, count), kick: true, steps: null, tones: [],
      ...(place > 0 && this.studio.machineKick(place) ? { lowKick: true } : {}) };
  }

  private other(i: Item): Voice {
    if (i.kind === 'track') return { id: i.key, name: `the track on place ${i.place}`, role: 'whole', count: 1, kick: true, steps: null, tones: [] };
    if (i.kind === 'machine') { const p = (pultPlaceIds as readonly string[]).indexOf(i.place) + 1; return this.machine(p, this.studio.machineTracks(p)); }
    return namedVoice(i.key, i.name || i.kind);
  }

  private filters(view: StudioView, voices: readonly Voice[]): BarSample['filters'] {
    const out: BarSample['filters'] = {};
    const drum = (v: Voice): boolean => v.role === 'kick' || v.role === 'drum';
    const streams = new Set<string>();
    for (const v of voices) {
      const n = /^stream (\d+)/.exec(v.id)?.[1];
      if (!n || streams.has(n)) continue;
      streams.add(n);
      const row = this.studio.filterRow(Number(n));
      const value = row === null ? undefined : view.regler[row];
      out[`stream ${n}`] = { value: value ?? 0, drums: voices.some((x) => (x.id === `stream ${n}` || x.id.startsWith(`stream ${n}/`)) && drum(x)) };
    }
    pultContainerPfad.forEach((strip, i) => {
      const value = view.regler[`${strip}/filter`];
      if (value !== undefined) out[strip] = { value, drums: voices.some((v) => v.id === `machine ${i + 1}`) };
    });
    out.master = { value: view.regler['master/filter'] ?? 0, drums: voices.some(drum) };
    return out;
  }

  /** One look: at most one sample per bar, taken late in the bar. */
  tick(): void {
    const clock = this.studio.clock();
    if (clock === null) return;
    const proTakt = this.studio.proTakt();
    const cycle = Math.floor(clock.beat / proTakt), bar = cycle + 1;
    if (bar === this.lastBar || clock.beat / proTakt - cycle < SAMPLE_FROM) return;
    const view = this.studio.view();
    const items = audibleItems(view);
    const sounding = [...new Set(items.filter((i) => i.kind === 'strudel').flatMap((i) => (i.names ?? []).map(Number)))].filter(Number.isInteger);
    const streams = this.streams(sounding, cycle, proTakt);
    if (streams === null) return;
    const voices = [...streams, ...items.filter((i) => i.kind !== 'strudel').map((i) => this.other(i))];
    const heard = voices.length > 0 ? voices : this.running(view, cycle, proTakt);
    if (heard === null) return;
    this.lastBar = bar;
    const ms = this.now();
    this.watch.add({ bar, ms, voices, filters: this.filters(view, voices) });
    this.sound.add({ bar, ms, low: this.lowBar(view, heard), width: this.studio.correlation() });
  }

  /** What runs although the master does not carry it: the streams whose pattern plays, and the machines on the places. Null while a pattern is evaluated. */
  private running(view: StudioView, cycle: number, proTakt: number): Voice[] | null {
    const playing = ALLE_STROEME.filter((n) => (view.levels[`strom/${n}`]?.max_db ?? -200) > RUNNING_DB);
    const streams = this.streams(playing, cycle, proTakt);
    if (streams === null) return null;
    const machines = (view.project?.plaetze ?? []).flatMap((p, i) => (p.typ === 'maschine' ? [this.machine(i + 1, this.studio.machineTracks(i + 1))] : []));
    return [...streams, ...machines];
  }

  /** Kick and bass of this bar from the ring, with the faders that lie behind the tap. */
  private lowBar(view: StudioView, voices: readonly Voice[]): SoundBar['low'] {
    const found = soundSources(voices);
    if ('why' in found) return found;
    const channel = (s: Source): string => ('strom' in s ? `erz/${s.strom}` : pultContainerPfad[s.place - 1]!);
    if (channel(found.kick) === channel(found.bass)) return { why: `${found.kick.name} and ${found.bass.name} share one channel` };
    const strip = (s: Source): string | null => ('strom' in s ? this.studio.stripOfStream(s.strom) : channel(s));
    const stripDb = (s: Source): number => { const p = strip(s); return p === null ? -200 : view.regler[`${p}/fader`] ?? pultFaderDefault(p); };
    const strips = stripDb(found.kick) > CLOSED_DB && stripDb(found.bass) > CLOSED_DB;   // closed strips (pre-listening) say nothing about the balance
    // a machine is tapped on its place strip, behind the trim; a stream is tapped before its own track and before the place strip
    const side = (s: Source): { name: string; take: TaktEin } | { why: string } => {
      const rows = 'strom' in s ? this.studio.trackRows(s.strom) : { fader: 0, trim: 0, mute: false };
      if (rows.mute) return { why: `${s.name} is muted` };
      if (rows.fader <= CLOSED_DB) return { why: `the fader of ${s.name} is closed` };
      const place = 'strom' in s ? strip(s) : null;
      const got = this.studio.ringBar(channel(s));
      if ('why' in got) return { why: `${s.name}: ${got.why}` };
      const gain = rows.fader + rows.trim + (place === null ? 0 : view.regler[`${place}/trim`] ?? 0) + (strips ? stripDb(s) : 0);
      return { name: s.name, take: { ...got.take, baender_db: got.take.baender_db.map((d) => d + gain) } };
    };
    const kick = side(found.kick), bass = side(found.bass);
    if ('why' in kick) return kick;
    if ('why' in bass) return bass;
    return { kick, bass, faders: strips ? 'stream and strip faders' : 'stream faders only (a place strip is closed or unknown)' };
  }

  line(): string | null { return this.watch.line(); }
  nudge(): string | null { return this.watch.nudge(); }
  report(): Report & { not_seen: string; sound: SoundBlock } { return { ...this.watch.report(), not_seen: NOT_SEEN, sound: this.soundReport() }; }
  soundReport(): SoundBlock { return this.sound.report(); }

  /** The same count over planned parts, before a set. Throws PlanError for a plan that cannot be read. */
  async plan(d: { parts?: unknown; bpm?: unknown }): Promise<Record<string, unknown>> {
    const parts = d.parts;
    if (!Array.isArray(parts) || parts.length === 0 || parts.length > PLAN_PARTS_MAX) throw new PlanError(`parts: a list of 1 to ${PLAN_PARTS_MAX} parts`);
    const bpm = typeof d.bpm === 'number' && d.bpm >= 40 && d.bpm <= 250 ? d.bpm : this.studio.clock()?.bpm || 130;
    const proTakt = this.studio.proTakt();
    const entries: Entry[] = [];
    const known = new Map<string, number>();    // text and kind -> the key it is evaluated under
    let total = 0;
    const built = (parts as PlanPart[]).map((part, i) => {
      const at = `part ${i + 1}`;
      if (!part || !Number.isInteger(part.bars) || part.bars < 1) throw new PlanError(`${at}: bars is a whole number from 1`);
      total += part.bars;
      if (total > PLAN_BARS_MAX) throw new PlanError(`a plan holds at most ${PLAN_BARS_MAX} bars`);
      let scene: PlanScene | null = null;
      if (part.scene !== undefined) {
        scene = this.studio.scene(String(part.scene));
        if (!scene) throw new PlanError(`${at}: no scene ${String(part.scene)} in the live project`);
      }
      const texts = new Map(Object.entries({ ...(scene?.muster ?? {}), ...(part.patterns ?? {}) }).map(([n, t]) => [Number(n), String(t)] as const));
      const streams: { facts: StreamFacts; key: number }[] = [];
      for (const [n, text] of texts) {
        if (!Number.isInteger(n) || silent(text)) continue;
        const now = this.studio.stream(n);
        const graph = scene?.graphen?.[`erz/${n}`] ?? now.graph;
        const kit = !/\b(note|n)\s*\(/.test(text) && /\bs\s*\(/.test(text) && (!graph || n === 1);
        const same = `${kit}|${n}|${text}`;
        let key = known.get(same);
        if (key === undefined) {
          key = entries.length + 1;
          known.set(same, key);
          entries.push({ strom: key, text, zyklus: 0, takte: PROFILE_BARS, anker: 0, versatz: 0, lane: now.lane, midi: !kit });
        }
        streams.push({ facts: { strom: n, kit, label: scene?.bezeichnung?.[String(n)] ?? now.label, graph, role: this.studio.roleOf(n, graph, kit) }, key });
      }
      const machines = Object.entries(scene?.machines ?? {}).flatMap(([place, m]) => {
        const count = m?.units?.filter((u) => u.muster !== null).length ?? 0;
        return count > 0 ? [this.machine(Number(place), count)] : [];
      });
      if (typeof part.machine_tracks === 'number' && part.machine_tracks > 0) machines.splice(0, machines.length, this.machine(0, part.machine_tracks));
      return { name: String(part.name ?? part.scene ?? at), bars: part.bars, streams, machines, tricks: Array.isArray(part.tricks) ? part.tricks.map(String) : [] };
    });
    const results = entries.length === 0 ? {} : await this.studio.evaluate(entries, proTakt);
    if (typeof (results as { fehler?: unknown }).fehler === 'string') throw new PlanError((results as { fehler: string }).fehler);
    const found = results as Exclude<Evaluated, { fehler: string }>;
    const w = new SetWatch();
    let bar = 0;
    const barMs = (proTakt * 60_000) / bpm;
    const unread: string[] = [];
    const out = built.map((part) => {
      const profiles = part.streams.map(({ facts, key }) => {
        const r = found[key];
        if (r && 'takte' in r) return { facts, bars: r.takte.map((t) => t.ereignisse) };
        unread.push(`${part.name}, stream ${facts.strom}: ${r && 'fehler' in r ? r.fehler : 'no answer'}`);
        return null;
      }).filter((p) => p !== null);
      let things = 0, hits = 0;
      const over = new Map<string, Over>();
      for (let k = 0; k < part.bars; k++) {
        const voices = [...profiles.flatMap((p) => streamVoices(p.facts, p.bars, k)), ...part.machines];
        w.add({ bar: ++bar, ms: bar * barMs, voices, filters: {} });
        if (k === 0) for (const t of part.tricks) w.mark(t);
        const r = w.report().now;
        things = Math.max(things, r.things);
        hits = Math.max(hits, r.hits);
        for (const o of w.over()) over.set(o.rule, o);
      }
      return { name: part.name, bars: part.bars, things, hits, over: [...over.values()].map((o) => `${o.text}. Next: ${o.next}.`) };
    });
    const r = w.report();
    return {
      planned: true, bpm, bars: bar, minutes: Math.round((bar * barMs) / 60_000), parts: out,
      repeats: r.repeats, breaks: r.breaks, never_alone: r.never_alone, key: r.key, limits: LIMITS, ...(unread.length ? { unread } : {}), not_seen: NOT_SEEN,
    };
  }
}
