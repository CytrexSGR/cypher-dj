// The counter per voice (wave 26, lane GEWISSEN): how long has each playing stream held the same MATERIAL? The agent that played three live sessions
// kept this by hand; the page server keeps it next to the book of wave 22 (bewegung.ts) and reads the same events.
// Material age (W1): the absolute bar at which the material of a stream last changed. A change of material is
//   muster   a pattern write whose evaluated content differs from what played before (the events of 16 bars, pattern_inhalt.mjs; a rewrite of the same
//            music, in other words or with the very same text, is NOT a change), or, without an evaluation, a normalised text that differs
//   graph    another instrument graph on the channel (the kern reports /e/graph, see BewegungsBuch.hoere)
//   klang    another sound patch (POST /klang aktion lade)
// NOT a change: a fader ride, a send, an EQ move, a scene save or load, a knob nudge. A stream that falls silent leaves the count; when it comes back its
// age starts at 0. A stream whose fader is merely lowered still counts: lowering is not resting. A stream whose fader is closed (at or below -60 dB)
// keeps its count but carries `unhoerbar: true`: nobody hears it, so the hint and the line never name it.
// nie_aus: true while the stream has not been silent for NIE_AUS_TAKTE bars since the piece began. The piece begins when the first stream plays after
// all were silent (stille writes silence to every stream, so it ends the piece the same way).
import type { Bereich, BereichKontext, Route } from '../../http/router.ts';
import { json, koerper } from '../../http/transport.ts';
import { ALLE_STROEME } from '../../../contract/streams.ts';
import { pultStreamKind, pultStreamNumbers } from '../../../contract/pult.ts';
import { STREAM_HOST } from '../../stream_hosts.ts';

export const NIE_AUS_TAKTE = 8;
/** S1 (wave 28): a second change of material by the same writer within this many bars is a correction of the first, not the replacement of a running part. */
export const KORREKTUR_TAKTE = 4;
/** W31 G3 (churn): the third write of one stream by the agent within this many bars gets one hint; it stays quiet for the same span after it spoke. */
export const UMSCHREIB_TAKTE = 8;
export const UMSCHREIB_ANZAHL = 3;

export type MaterialQuelle = 'muster' | 'graph' | 'klang' | 'seit_start' | 'gelobt';
/** `unhoerbar`: the stream's fader is closed (at or below -60 dB): it still counts, but it is marked and never named as the next one to work on. */
export interface GewissenOptionen { takt(): number | null; zaehlt?(strom: number): boolean; unhoerbar?(strom: number): boolean;
  /** W31 G2: the stream has an instrument that can sound (one without holds a pattern and plays nothing); the far overdue line never calls it. */
  klingt?(strom: number): boolean;
  /** The strip of the place that holds the machine is closed: it counts on, and nothing names it. */
  machineClosed?(place: number): boolean }

// The groove machines: one voice per place. Material: the pattern each track plays (an edit of the playing cell included) and where its knobs stand.
type Machine = { slots: (number | null)[]; edited: boolean; knobs: Map<string, number>; seit: number | null; playing: boolean; changed: 'start' | 'pattern' | 'knob' };
/** A knob move under this (0..1) is no move. */
export const KNOB_STEP = 0.01;
/** A machine counts like a bass: weight 1, the thresholds of SCHWELLEN. */
export const MACHINE_WEIGHT = 1.0;
export type MachineRow = { place: number; patterns: number[]; bars: number; counter: number; verdict: 'fresh' | 'due' | 'rest' | 'overdue'; changed_by: 'start' | 'pattern' | 'knob'; closed?: true };
const VERDICT: Record<string, MachineRow['verdict']> = { frisch: 'fresh', faellig: 'due', ruhen: 'rest', ueberfaellig: 'overdue' };
const machineWork = (r: MachineRow): string => `the machine on place ${r.place} has run patterns ${r.patterns.join(', ')} for ${r.bars} bars (${r.counter})`;
const MACHINE_TURN = 'launch another pattern or move a knob; the beat frame is not taken out';
export interface MaterialZeile { strom: number; spielt: boolean; seit_takt: number | null; nie_aus: boolean; quelle: MaterialQuelle }

interface Strom {
  spielt: boolean;
  text: string;                    // normalised text of the pattern last seen
  inhalt: string | null;           // fingerprint of its events, when the evaluation gave one
  seit: number | null;             // bar of the last change of material (null: playing, the clock was not known yet)
  quelle: MaterialQuelle;
  stillSeit: number | null;        // bar since which the stream is silent (null: never seen silent before it played)
  ausGewesen: boolean;             // silent for NIE_AUS_TAKTE bars or more at some point of this piece
  mindestens: number | null;       // a floor of the counter (zu_viel), cleared by the next change of material
  schrift: { takt: number; von: string } | null;   // the last pattern write by a known writer (S1: a correction is no replacement)
  pause: number;                   // bars of this material that were left alone on purpose and are over (S6a): they do not count
  lassen: { ab: number; bis: number } | null;   // S6a: left alone from bar `ab` until bar `bis`: the counter stands still
  schreibt: number[];              // W31 G3: the bars of the agent's writes that started or changed this stream's material (within UMSCHREIB_TAKTE of the newest)
  umschreibGesagt: number | null;  // W31 G3: the bar at which the churn hint was last given for this stream
}
/** S1: the material that a write would replace: how many bars the old material played, and where that count comes from (seit_start: a lower bound). */
export interface Ersetzt { takte_alt: number; quelle: MaterialQuelle }

/** S6a: how long `lassen` leaves a counter alone when no length is given, and the longest it may be. */
export const LASSEN_TAKTE = 32;
export const LASSEN_MAX = 128;

const normal = (t: string): string => t.replace(/\s+/g, ' ').trim();
const istStill = (text: string): boolean => { const n = normal(text); return n === '' || n === 'silence'; };

export class GewissenBuch {
  protected readonly o: GewissenOptionen;
  protected readonly stroeme = new Map<number, Strom>();
  protected stueckLaeuft = false;
  protected stueckBeginn: number | null = null;
  protected zuletzt: number | null = null;
  protected readonly machines = new Map<number, Machine>();
  /** The bar at which this book began to count (the page server started): everything older is a lower bound. */
  protected beginnTakt: number | null = null;
  constructor(o: GewissenOptionen) { this.o = o; }

  /** The clock of this moment; a clock that went back (the studio restarted) restarts every count at the new bar. */
  protected jetzt(): number | null {
    const t = this.o.takt();
    if (t === null || !Number.isFinite(t)) return null;
    if (this.zuletzt !== null && t < this.zuletzt) {
      for (const s of this.stroeme.values()) { if (s.seit !== null) { s.seit = t; s.pause = 0; s.lassen = null; } s.schrift = null; s.schreibt = []; s.umschreibGesagt = null; if (s.stillSeit !== null) s.stillSeit = t; s.mindestens = null; }
      if (this.stueckBeginn !== null) this.stueckBeginn = t;
      for (const m of this.machines.values()) if (m.seit !== null) m.seit = t;
      this.beginnTakt = t;
    }
    for (const m of this.machines.values()) if (m.playing && m.seit === null) m.seit = t;
    this.zuletzt = t;
    if (this.beginnTakt === null) this.beginnTakt = t;
    for (const s of this.stroeme.values()) {
      if (s.spielt && s.seit === null) s.seit = t;
      if (s.lassen !== null && t >= s.lassen.bis) { s.pause += s.lassen.bis - s.lassen.ab; s.lassen = null; }   // the window is over: those bars never counted
    }
    if (this.stueckLaeuft && this.stueckBeginn === null) this.stueckBeginn = t;
    return t;
  }
  protected neu(): Strom {
    // before its first sight a stream counts as silent since the piece began
    return { spielt: false, text: '', inhalt: null, seit: null, quelle: 'seit_start', stillSeit: this.stueckLaeuft ? this.stueckBeginn : null, ausGewesen: false, mindestens: null, schrift: null, pause: 0, lassen: null, schreibt: [], umschreibGesagt: null };
  }
  protected keinerSpielt(): boolean { for (const s of this.stroeme.values()) if (s.spielt) return false; return true; }

  /** A stream starts to play (after being silent or unknown): the first one after silence everywhere begins a new piece. */
  protected beginnSpielen(s: Strom, t: number | null, quelle: MaterialQuelle): void {
    if (this.keinerSpielt()) {   // a new piece: nothing has been away yet, the others are silent since this bar
      this.stueckLaeuft = true;
      this.stueckBeginn = t;
      for (const x of this.stroeme.values()) { x.ausGewesen = false; if (!x.spielt) x.stillSeit = t; }
      s.ausGewesen = false;
    } else if (s.stillSeit !== null && t !== null && t - s.stillSeit >= NIE_AUS_TAKTE) s.ausGewesen = true;
    s.spielt = true;
    this.frisch(s, t);
    s.quelle = quelle;
    s.stillSeit = null;
    s.mindestens = null;
  }
  /** The material of a stream is new at bar `t`: the age restarts, and a freeze (S6a) is over with it. */
  protected frisch(s: Strom, t: number | null): void { s.seit = t; s.pause = 0; s.lassen = null; }

  /** A pattern was written (single or group write). `spielt`: the evaluation found events (null: unknown, the text decides). `von`: who wrote it (S1).
   *  Answers what the write replaced (S1): a stream that played other material, unless the same writer wrote it within KORREKTUR_TAKTE bars; else null. */
  muster(strom: number, e: { text: string; inhalt: string | null; spielt: boolean | null; von?: string }): Ersetzt | null {
    const t = this.jetzt();
    const s = this.stroeme.get(strom) ?? this.neu();
    this.stroeme.set(strom, s);
    const spielt = e.spielt ?? !istStill(e.text);
    const text = normal(e.text);
    const gleicherText = text === s.text;
    const korrektur = t !== null && e.von !== undefined && s.schrift !== null && s.schrift.von === e.von && t - s.schrift.takt <= KORREKTUR_TAKTE;
    if (!spielt) {
      if (s.spielt) { s.spielt = false; s.stillSeit = t; s.seit = null; s.mindestens = null; s.lassen = null; s.pause = 0; }
      s.text = text; s.inhalt = e.inhalt;
      if (this.keinerSpielt()) this.stueckLaeuft = false;
      return null;
    }
    let ersetzt: Ersetzt | null = null;
    // the writer is noted when the material starts or changes, not for the same music written again: that is no decision of its own
    if (!s.spielt) { this.beginnSpielen(s, t, 'muster'); if (t !== null && e.von !== undefined) s.schrift = { takt: t, von: e.von }; this.merkeSchrieb(s, t, e.von); }
    else if (!(gleicherText || (e.inhalt !== null && s.inhalt !== null && e.inhalt === s.inhalt))) {
      if (!korrektur && t !== null && s.seit !== null) ersetzt = { takte_alt: Math.max(0, t - s.seit), quelle: s.quelle };
      this.frisch(s, t); s.quelle = 'muster'; s.mindestens = null;
      if (t !== null && e.von !== undefined) s.schrift = { takt: t, von: e.von };
      this.merkeSchrieb(s, t, e.von);
    }
    s.text = text;
    s.inhalt = e.inhalt ?? (gleicherText ? s.inhalt : null);
    return ersetzt;
  }

  /** W31 G3: a write of the agent that started or changed material is noted with its bar (silence, the same music again and the human's writes are not). */
  private merkeSchrieb(s: Strom, t: number | null, von: string | undefined): void {
    if (t === null || von !== 'cypher') return;
    s.schreibt = [...s.schreibt.filter((x) => t - x <= UMSCHREIB_TAKTE), t];
  }

  /** W31 G3: after a write by `von`: how many writes of this writer reached the stream within UMSCHREIB_TAKTE bars and over how many bars, when that is
   *  UMSCHREIB_ANZAHL or more and the hint has not been given for the stream within the same span; else null. Asking marks the hint as given. */
  umschreibung(strom: number, von: string): { n: number; takte: number } | null {
    const t = this.jetzt();
    const s = this.stroeme.get(strom);
    if (!s || t === null || von !== 'cypher') return null;
    const f = s.schreibt.filter((x) => t - x <= UMSCHREIB_TAKTE);
    if (f.length < UMSCHREIB_ANZAHL) return null;
    if (s.umschreibGesagt !== null && t >= s.umschreibGesagt && t - s.umschreibGesagt <= UMSCHREIB_TAKTE) return null;
    s.umschreibGesagt = t;
    return { n: f.length, takte: Math.max(1, t - f[0]!) };
  }

  /** The same question as `muster` for a write that is NOT made (the dry run): what would it replace? Nothing moves, and a correction counts as a replacement here. */
  ersetztWaere(strom: number, e: { text: string; inhalt: string | null; spielt: boolean | null }): Ersetzt | null {
    const t = this.jetzt();
    const s = this.stroeme.get(strom);
    if (!s || !s.spielt || t === null || s.seit === null || !(e.spielt ?? !istStill(e.text))) return null;
    if (normal(e.text) === s.text || (e.inhalt !== null && s.inhalt !== null && e.inhalt === s.inhalt)) return null;
    return { takte_alt: Math.max(0, t - s.seit), quelle: s.quelle };
  }

  /** The kern reported another instrument graph (graph) or a sound patch was loaded (klang) on the channel of a stream. */
  material(strom: number, quelle: 'graph' | 'klang'): void;
  /** Every stream with its material age: the state of the book as of the clock now. */
  material(): MaterialZeile[];
  material(strom?: number, quelle?: 'graph' | 'klang'): MaterialZeile[] | void {
    const t = this.jetzt();
    if (strom === undefined) {
      return [...this.stroeme.entries()].sort(([a], [b]) => a - b).map(([n, s]) => ({
        strom: n, spielt: s.spielt, seit_takt: s.spielt ? s.seit : null, nie_aus: s.spielt && !s.ausGewesen, quelle: s.quelle }));
    }
    const s = this.stroeme.get(strom);
    if (!s || !s.spielt || quelle === undefined) return;   // a silent stream starts at 0 when it plays again
    this.frisch(s, t); s.quelle = quelle; s.mindestens = null;
  }

  private machine(place: number): Machine {
    const m = this.machines.get(place) ?? { slots: [], edited: false, knobs: new Map(), seit: null, playing: false, changed: 'start' as const };
    this.machines.set(place, m);
    return m;
  }
  /** What the tracks of a machine play now (null: a track that is stopped) and whether a playing cell was edited and waits for the end of its pass. */
  machineRun(place: number, slots: (number | null)[], edited: boolean): void {
    const t = this.jetzt();
    const m = this.machine(place);
    const playing = slots.some((s) => s !== null);
    const other = slots.length !== m.slots.length || slots.some((s, i) => s !== m.slots[i]);
    if (playing && !m.playing) { m.seit = t; m.changed = 'start'; }
    else if (playing && (other || (edited && !m.edited))) { m.seit = t; m.changed = 'pattern'; }
    m.slots = slots; m.edited = edited; m.playing = playing;
  }
  /** The pattern each track of the machine on this place runs, in machine order (null: stopped). */
  machineSlots(place: number): readonly (number | null)[] { return this.machines.get(place)?.slots ?? []; }
  /** How many tracks of the machine on this place run a pattern (0: stopped or never heard of). The set watch counts them as things. */
  machineTracks(place: number): number { return this.machines.get(place)?.slots.filter((s) => s !== null).length ?? 0; }
  /** Knobs of one track were written (a hand, a ramp, a kit, a controller): a value that differs is a change of sound. */
  machineKnobs(place: number, track: number, values: Record<string, number>): void {
    const t = this.jetzt();
    const m = this.machine(place);
    for (const [key, value] of Object.entries(values)) {
      const k = `${track}/${key}`, old = m.knobs.get(k);
      if (old !== undefined && Math.abs(old - value) < KNOB_STEP) continue;
      m.knobs.set(k, value);
      if (m.playing) { m.seit = t; m.changed = 'knob'; }
    }
  }

  /** The events of the machine area (`{a: 'maschine', f}`): the run state of a machine (`lauf`, `spuren`) and knob values written on a track (`spur`, `werte`). */
  machineEvent(f: unknown): void {
    const e = f as { platz?: unknown; lauf?: unknown; spuren?: { muster?: number | null; aendert?: boolean }[]; spur?: unknown; werte?: Record<string, number> };
    if (typeof e.platz !== 'number') return;
    if (e.werte && typeof e.spur === 'number') this.machineKnobs(e.platz, e.spur, e.werte);
    else if (e.lauf === null) this.machineRun(e.platz, [], false);
    else if (Array.isArray(e.spuren)) this.machineRun(e.platz, e.spuren.map((s) => s.muster ?? null), e.spuren.some((s) => s.aendert === true));
  }

  /** The patterns on disk as the page server sees them now: a stream met for the first time counts from this bar (quelle seit_start); a text that
   *  differs from the last one seen was written behind the back of the book and counts as a change. */
  beobachte(liste: { strom: number; text: string }[]): void {
    this.jetzt();
    for (const { strom, text } of liste) {
      const s = this.stroeme.get(strom);
      if (s === undefined) {
        const t = this.zuletzt;
        const n = this.neu();
        this.stroeme.set(strom, n);
        n.text = normal(text);
        if (!istStill(text)) this.beginnSpielen(n, t, 'seit_start');
        else n.stillSeit = this.stueckLaeuft ? this.stueckBeginn : t;
      } else if (normal(text) !== s.text) this.muster(strom, { text, inhalt: null, spielt: null });
    }
  }
}

// ---------- the counter (W2) ----------
// gewissen = takte_alt x gewicht x (1.5 when nie_aus) x faktor. The weights are starting values (the table of the agent that kept the counter by hand):
// a lead may not stand as long as a shaker.
export const GEWICHT = { geruest: 0.4, textur: 0.6, perkussion: 0.8, bass: 1.0, figur: 1.5, lead: 3.0 } as const;
export type Rolle = keyof typeof GEWICHT;
export const ROLLEN = Object.keys(GEWICHT) as Rolle[];
export const SCHWELLEN = { faellig: 24, ruhen: 48, ueberfaellig: 72 } as const;
export const NIE_AUS_FAKTOR = 1.5;
/** W31 G2: a voice whose counter is at least twice the overdue line (its age at least twice the bars at which its role is overdue) is far overdue. */
export const SEHR_UEBERFAELLIG = 2 * SCHWELLEN.ueberfaellig;
/** W31 G2: a far overdue voice is called at most once per this many bars. */
export const RUF_TAKTE = 16;
export const FAKTOR_MIN = 0.25;
export const FAKTOR_MAX = 4;
export type Urteil = 'frisch' | 'faellig' | 'ruhen' | 'ueberfaellig' | 'gelassen';
export const urteilVon = (g: number): Urteil => (g >= SCHWELLEN.ueberfaellig ? 'ueberfaellig' : g >= SCHWELLEN.ruhen ? 'ruhen' : g >= SCHWELLEN.faellig ? 'faellig' : 'frisch');
const URTEIL_WORT: Record<Urteil, string> = { frisch: 'fresh', faellig: 'due', ruhen: 'time to rest', ueberfaellig: 'overdue', gelassen: 'left alone' };

/** What its turn means, by role: the kick frame and the bass are not taken out (M18: move the sound, not the level), a lead and a texture rest. */
const ZUG: Record<Rolle, { lang: string; kurz: string }> = {
  geruest: { lang: 'its turn means a change of its filter, figure or role; the beat frame is not taken out', kurz: 'the beat frame is not taken out, change its filter, figure or role' },
  bass: { lang: 'its turn means a change of its filter, figure or role; a bass is not taken out', kurz: 'a bass is not taken out, change its filter, figure or role' },
  textur: { lang: 'its turn means it rests: take it out completely for a block', kurz: 'a texture rests, take it out for a block' },
  lead: { lang: 'its turn means it rests: take it out completely for a block', kurz: 'a lead rests, take it out for a block' },
  perkussion: { lang: 'its turn means a new figure, not the same text again, or a block out', kurz: 'play a new figure, not the same text again, or take it out for a block' },
  figur: { lang: 'its turn means a new figure, not the same text again, or a block out', kurz: 'play a new figure, not the same text again, or take it out for a block' },
};

const KIT_STREAMS: readonly number[] = pultStreamNumbers.filter((n) => pultStreamKind[String(n) as keyof typeof pultStreamKind] === 'kit');

/** The role a stream has until the agent sets one: from what ueberblick knows of its kind (ziel is the heartbeat target, graph the instrument graph). */
export function standardRolle(e: { strom: number; ziel: string | null; graph: string | null }): Rolle {
  if (e.ziel?.startsWith('kit:')) return 'geruest';
  if (e.graph) {
    const g = e.graph.toLowerCase();
    if (/kick/.test(g)) return 'geruest';
    if (/^(percussion|drums)-/.test(g)) return 'perkussion';
    if (/^pad-/.test(g)) return 'textur';
    if (/^(lead|resonator|pluck|keys)-/.test(g)) return 'lead';
    if (/^bass-/.test(g)) return 'bass';
    return 'figur';
  }
  return KIT_STREAMS.includes(e.strom) ? 'geruest' : STREAM_HOST[e.strom] === 'bass' ? 'bass' : 'figur';
}

export class GewissenFehler extends Error {
  readonly code: number;
  readonly fehler: string;
  readonly text: string;
  constructor(code: number, fehler: string, text: string) { super(text); this.code = code; this.fehler = fehler; this.text = text; }
}
export interface GewissenZeile { strom: number; rolle: Rolle; rolle_quelle: 'vermutet' | 'gesetzt'; gewicht: number; material_seit_takt: number; takte_alt: number; nie_aus: boolean; quelle: MaterialQuelle; gewissen: number; urteil: Urteil; gelassen_bis?: number; unhoerbar?: true }
/** W31 G2: the call about a far overdue voice: the numbers and the line an answer carries. `grenze_takte`: the bars at which this voice's role becomes overdue.
 *  A groove machine has `place` instead of strom. */
export interface GewissenRuf { strom?: number; place?: number; rolle: Rolle | 'machine'; takte_alt: number; gewissen: number; grenze_takte: number; zeile: string }
export interface GewissenStand {
  takt: number | null; quelle: 'seit_start'; zaehlt_seit_takt: number | null; faktor: number;
  schwellen: typeof SCHWELLEN; stand: GewissenZeile[]; zeile: string | null; grenzen: string;
  /** the playing groove machines, highest first; only there when one plays */
  machines?: MachineRow[];
}

export class Gewissen extends GewissenBuch {
  private readonly rollen = new Map<number, Rolle>();
  private faktorWert = 1;
  /** W31 G2: the bar at which each voice was last called. */
  private readonly gerufen = new Map<number, number>();
  /** W31 G4: the streams that were told once (this session of the page server) that a filter ride on a sub is felt, not heard. */
  private readonly rittGesagt = new Set<number>();
  /** Stream numbers the counter may speak about: the stream plays and its generator lives. */
  private sichtbar(n: number): boolean { return this.o.zaehlt === undefined || this.o.zaehlt(n); }

  rolle(strom: number, rolle: unknown): void {
    if (typeof rolle !== 'string' || !(ROLLEN as string[]).includes(rolle)) throw new GewissenFehler(400, 'rolle', `rolle: one of ${ROLLEN.join(', ')}`);
    this.rollen.set(strom, rolle as Rolle);
  }
  /** The human praised what plays: every counter to 0 (the age restarts now; nie_aus stays as it is). */
  gelobt(): void {
    const t = this.jetzt();
    for (const s of this.stroeme.values()) if (s.spielt) {
      s.seit = t; s.pause = 0; s.quelle = 'gelobt'; s.mindestens = null;
      if (s.lassen !== null && t !== null) s.lassen.ab = t;   // a left voice stays left alone; its age restarts from 0 and stands still
    }
    for (const m of this.machines.values()) if (m.playing) m.seit = t;
  }
  private machineRows(t: number | null): MachineRow[] {
    if (t === null) return [];
    return [...this.machines].flatMap(([place, m]) => {
      if (!m.playing || m.seit === null) return [];
      const bars = Math.max(0, t - m.seit), counter = Math.round(bars * MACHINE_WEIGHT * this.faktorWert);
      return [{ place, patterns: [...new Set(m.slots.filter((s): s is number => s !== null))].sort((a, b) => a - b), bars, counter,
        verdict: VERDICT[urteilVon(counter)]!, changed_by: m.changed, ...(this.o.machineClosed?.(place) ? { closed: true as const } : {}) }];
    }).sort((a, b) => b.counter - a.counter || a.place - b.place);
  }
  /** The human said it is too much: this stream is at 72 at once (it grows on from there; the next change of material clears it). */
  zuViel(strom: number): void {
    this.jetzt();
    const s = this.stroeme.get(strom);
    if (!s || !s.spielt) throw new GewissenFehler(409, 'strom_still', `stream ${strom} is silent: there is nothing to count`);
    this.beendeLassen(s, this.zuletzt);
    s.mindestens = SCHWELLEN.ueberfaellig;
  }
  /** S6a: leave this voice alone for `takte` bars (default 32): its counter stands still and its row reads `gelassen`; afterwards it counts on from there. */
  lassen(strom: number, takte?: unknown): void {
    if (takte !== undefined && (typeof takte !== 'number' || !Number.isInteger(takte) || takte < 1 || takte > LASSEN_MAX)) throw new GewissenFehler(400, 'takte', `takte: a whole number from 1 to ${LASSEN_MAX}`);
    const t = this.jetzt();
    const s = this.stroeme.get(strom);
    if (!s || !s.spielt) throw new GewissenFehler(409, 'strom_still', `stream ${strom} is silent: there is nothing to leave alone`);
    if (t === null) throw new GewissenFehler(409, 'keine_uhr', 'the clock is not known yet: ask again in a moment');
    this.beendeLassen(s, t);
    s.lassen = { ab: t, bis: t + (takte ?? LASSEN_TAKTE) };
  }
  /** A freeze that ends before its time (a new freeze, `zu_viel`): the bars it stood still count as left alone. */
  private beendeLassen(s: Strom, t: number | null): void {
    if (s.lassen === null) return;
    if (t !== null) s.pause += Math.max(0, Math.min(t, s.lassen.bis) - s.lassen.ab);
    s.lassen = null;
  }
  /** S6b: a sound ride (a fade of a Surge parameter, a ramp on a knob of the graph, the filter) restarts the age of a frame or bass voice: for them a change of
   *  sound is what its turn means. For the others a ride is no new material. `vorschlag` is the role a stream has when nobody set one. */
  fahrt(strom: number, vorschlag: (strom: number) => Rolle): void {
    const rolle = this.rollen.get(strom) ?? vorschlag(strom);
    if (rolle === 'geruest' || rolle === 'bass') this.material(strom, 'klang');
  }
  faktor(wert: unknown): void {
    if (typeof wert !== 'number' || !Number.isFinite(wert) || wert < FAKTOR_MIN || wert > FAKTOR_MAX) throw new GewissenFehler(400, 'faktor', `wert: a number from ${FAKTOR_MIN} to ${FAKTOR_MAX}`);
    this.faktorWert = wert;
  }

  /** The counter of every playing stream, highest first. `vorschlag` is the role a stream has when nobody set one. */
  stand(vorschlag: (strom: number) => Rolle): GewissenStand {
    const t = this.jetzt();
    const zeilen: GewissenZeile[] = [];
    if (t !== null) {
      for (const [strom, s] of this.stroeme) {
        if (!s.spielt || s.seit === null || !this.sichtbar(strom)) continue;
        const gesetzt = this.rollen.get(strom);
        const rolle = gesetzt ?? vorschlag(strom);
        const takteAlt = Math.max(0, (s.lassen !== null ? s.lassen.ab : t) - s.seit - s.pause);
        const roh = takteAlt * GEWICHT[rolle] * (s.ausGewesen ? 1 : NIE_AUS_FAKTOR) * this.faktorWert;
        const g = Math.round(Math.max(roh, s.mindestens ?? 0));
        zeilen.push({ strom, rolle, rolle_quelle: gesetzt ? 'gesetzt' : 'vermutet', gewicht: GEWICHT[rolle], material_seit_takt: s.seit, takte_alt: takteAlt,
          nie_aus: !s.ausGewesen, quelle: s.quelle, gewissen: g, urteil: s.lassen !== null ? 'gelassen' : urteilVon(g), ...(s.lassen !== null ? { gelassen_bis: s.lassen.bis } : {}),
          ...(this.o.unhoerbar?.(strom) ? { unhoerbar: true as const } : {}) });
      }
      zeilen.sort((a, b) => b.gewissen - a.gewissen || a.strom - b.strom);
    }
    const machines = this.machineRows(t);
    return { takt: t, quelle: 'seit_start', zaehlt_seit_takt: this.beginnTakt, faktor: this.faktorWert, schwellen: SCHWELLEN, stand: zeilen, zeile: zeileVon(zeilen, machines),
      ...(machines.length > 0 ? { machines } : {}),
      grenzen: 'Counts bars of the live clock from the last change of material the page server saw (a pattern whose events differ, another graph or sound patch; on a groove machine another pattern, an edit of the playing cell or a knob move); a fader ride, a send, an EQ move or a rewrite of the same music does not reset it (a sound ride does for a frame or bass voice). `lassen` freezes a stream on purpose. It is lost when the page server restarts and counts from then (quelle seit_start).' };
  }

  /** The hint of a stream write: the one OTHER stream that is overdue, the highest only; null when none is. */
  hinweis(ausser: number | null, vorschlag: (strom: number) => Rolle): string | null {
    const st = this.stand(vorschlag);
    const z = st.stand.find((x) => x.strom !== ausser && x.urteil === 'ueberfaellig' && !x.unhoerbar);
    const m = st.machines?.find((x) => x.verdict === 'overdue' && !x.closed);
    if (m && m.counter > (z?.gewissen ?? 0)) return `${machineWork(m)}: ${MACHINE_TURN}`;
    return z ? `stream ${z.strom} (${z.rolle}) has played the same material for ${z.takte_alt} bars (${z.gewissen}): its turn before a new colour; ${ZUG[z.rolle].kurz}` : null;
  }

  /** W31 G4: the role the counter gives the stream now (the one set, else the suggestion). */
  rolleVon(strom: number, vorschlag: (strom: number) => Rolle): Rolle { return this.rollen.get(strom) ?? vorschlag(strom); }
  /** W31 G4: has the sub hint been given for this stream in this session? */
  rittSchonGesagt(strom: number): boolean { return this.rittGesagt.has(strom); }
  rittVermerken(strom: number): void { this.rittGesagt.add(strom); }

  private rufbar(key: number, t: number): boolean {
    const letzter = this.gerufen.get(key);
    return letzter === undefined || t < letzter || t - letzter >= RUF_TAKTE;   // a mark ahead of the clock is from before a restart
  }
  /** W31 G2: the line for the answers an agent gets anyway while it plays: the highest voice that is far overdue and not called within the last RUF_TAKTE bars,
   *  never a voice left alone on purpose, behind a closed fader or without an instrument,
   *  never `ausser` (the stream just written). It marks the voice as called: asking
   *  again within the window answers null, and so does a bar with nothing far overdue. */
  ruf(vorschlag: (strom: number) => Rolle, ausser: number | null): GewissenRuf | null {
    const st = this.stand(vorschlag);
    const t = st.takt;
    if (t === null) return null;
    const z = st.stand.find((x) => {
      if (x.strom === ausser || x.gewissen < SEHR_UEBERFAELLIG || x.urteil === 'gelassen' || x.unhoerbar || this.o.klingt?.(x.strom) === false) return false;
      return this.rufbar(x.strom, t);
    });
    // a machine that stood longer than the stream is called instead (its mark is kept under -place)
    const m = st.machines?.find((x) => !x.closed && x.counter >= SEHR_UEBERFAELLIG && this.rufbar(-x.place, t));
    if (m && m.counter > (z?.gewissen ?? 0)) {
      this.gerufen.set(-m.place, t);
      const grenze = Math.round(SCHWELLEN.ueberfaellig / (MACHINE_WEIGHT * this.faktorWert));
      return { place: m.place, rolle: 'machine', takte_alt: m.bars, gewissen: m.counter, grenze_takte: grenze,
        zeile: `${machineWork(m)}, more than twice the ${grenze} bars at which a machine is overdue: its turn is now; ${MACHINE_TURN}` };
    }
    if (!z) return null;
    this.gerufen.set(z.strom, t);
    const grenze = Math.round(SCHWELLEN.ueberfaellig / (z.gewicht * (z.nie_aus ? NIE_AUS_FAKTOR : 1) * this.faktorWert));
    return { strom: z.strom, rolle: z.rolle, takte_alt: z.takte_alt, gewissen: z.gewissen, grenze_takte: grenze,
      zeile: `stream ${z.strom} (${z.rolle}) has played the same material for ${z.takte_alt} bars (${z.gewissen}), more than twice the ${grenze} bars at which a ${z.rolle} is overdue: `
        + `its turn is now; ${ZUG[z.rolle].kurz}` };
  }
}

function zeileVon(alle: GewissenZeile[], machines: MachineRow[]): string | null {
  if (alle.length === 0 && machines.length === 0) return null;
  const z = alle.filter((x) => x.urteil !== 'gelassen' && !x.unhoerbar);   // a voice left alone on purpose or behind a closed fader is not the one to work on
  const h = z[0];
  const m = machines.find((x) => !x.closed);
  if (m && m.counter > (h?.gewissen ?? -1)) {
    if (m.verdict === 'fresh') return `Nothing is due: the highest counter is the machine on place ${m.place} at ${m.counter} of ${SCHWELLEN.faellig}.`;
    return `The machine on place ${m.place} is next: ${m.bars} bars on patterns ${m.patterns.join(', ')} without a pattern change or knob move, counter ${m.counter} (${m.verdict}); ${MACHINE_TURN}.`;
  }
  if (!h) return 'Nothing is due: every voice is left alone or behind a closed fader.';
  if (h.urteil === 'frisch') return `Nothing is due: the highest counter is stream ${h.strom} (${h.rolle}) at ${h.gewissen} of ${SCHWELLEN.faellig}.`;
  return `Stream ${h.strom} (${h.rolle}) is next: ${h.takte_alt} bars on the same material, counter ${h.gewissen} (${URTEIL_WORT[h.urteil]}); ${ZUG[h.rolle].lang}.`;
}

// ---------- the routes ----------
export interface GewissenRoutenOptionen {
  buch: Gewissen;
  vorschlag(strom: number): Rolle;
  /** Reads the streams' pattern files into the book before it answers (first sight and changes made behind its back). */
  sehen(): void;
  /** W31 G2: Stop Cypher is on: GET /gewissen/ruf says nothing and marks nothing. */
  gestoppt?(): boolean;
  /** The set watch (set_watch_run.ts): its line when something is over, the line for an answer (marks it as said), the whole count, a planned set. */
  set?: {
    line(): string | null;
    nudge(): string | null;
    report(): unknown;
    soundReport(): unknown;
    plan(d: Record<string, unknown>): Promise<Record<string, unknown>>;
  };
}
const AKTIONEN = ['rolle', 'gelobt', 'zu_viel', 'faktor', 'lassen', 'plan'] as const;

/** S6b: does this write to POST /klang ride the sound of a stream? A fade (`fahre`) of any parameter but the volume, or a set of a filter parameter. */
export function istKlangFahrt(d: Record<string, unknown>): boolean {
  if (d.aktion === 'fahre') return !(typeof d.parameter === 'string' && /^volume$/i.test(d.parameter.trim()));
  if (d.aktion === 'setze' && typeof d.werte === 'object' && d.werte !== null) return Object.keys(d.werte).some((k) => /filter/i.test(k));
  return false;
}

/** GET /gewissen: the counter per stream. GET /gewissen/ruf (W31 G2): `{zeile, strom, rolle, takte_alt, gewissen, grenze_takte}` of a far overdue voice, else `{zeile: null}`. POST /gewissen {aktion: rolle {strom, rolle} | gelobt | zu_viel {strom} | faktor {wert} | lassen {strom, takte?}}: the human's words that move it.
 *  The set watch rides on the same routes: GET /gewissen carries `set_watch` (one line) while something is over, GET /gewissen?set=1 is its whole count, GET /gewissen?sound=1 its sound check alone,
 *  GET /gewissen/ruf gives its line first, POST {aktion: 'plan', parts, bpm?} counts a set before it is played. It refuses nothing. */
export function gewissenBereich(ctx: BereichKontext, o: GewissenRoutenOptionen): Bereich {
  const antwort = (): GewissenStand => { o.sehen(); return o.buch.stand(o.vorschlag); };
  const strom = (x: unknown): number => {
    if (typeof x !== 'number' || !(ALLE_STROEME as readonly number[]).includes(x)) throw new GewissenFehler(400, 'strom', `strom: one of ${ALLE_STROEME.join(', ')}`);
    return x;
  };
  const routen = (): Route[] => [
    { methode: 'GET', pfad: '/gewissen', schutz: 'offen', handler: (q, a) => {
      const query = new URL(q.url ?? '/', 'http://page').searchParams;
      if (o.set && query.get('set') === '1') return json(a, 200, { set: o.set.report() });
      if (o.set && query.get('sound') === '1') return json(a, 200, { sound: o.set.soundReport() });
      const line = o.set?.line() ?? null;
      json(a, 200, { ...antwort(), ...(line ? { set_watch: line } : {}) });
    } },
    // W31 G2: the line of a far overdue voice for the hand's `warte`; it marks the voice as called (once per RUF_TAKTE bars), so it is not a plain read
    { methode: 'GET', pfad: '/gewissen/ruf', schutz: 'offen', nurAgent: 'Absicht: the line of a far overdue voice for the hands warte; it marks the voice as called, the page has no use for it', handler: (_q, a) => {
      if (o.gestoppt?.() === true) return json(a, 200, { zeile: null });
      const watch = o.set?.nudge() ?? null;
      if (watch) return json(a, 200, { zeile: watch });
      o.sehen();
      const r = o.buch.ruf(o.vorschlag, null);
      json(a, 200, r ?? { zeile: null });
    } },
    { methode: 'POST', pfad: '/gewissen', schutz: 'fremdePost', handler: async (q, a) => {
      let d: Record<string, unknown>;
      try { d = await koerper(q); } catch { return json(a, 400, { fehler: 'koerper', text: 'the body is not a JSON object' }); }
      const kopf = q.headers['x-djk-aktion'];
      if (typeof kopf === 'string' && kopf !== d.aktion) return json(a, 403, { fehler: 'aktion_passt_nicht', kopf, aktion: typeof d.aktion === 'string' ? d.aktion : null, text: 'the aktion header and the body differ' });
      if (d.aktion === 'plan' && o.set) {
        try { return json(a, 200, { ok: true, aktion: 'plan', ...await o.set.plan(d) }); } catch (e) {
          return json(a, 400, { fehler: 'plan', text: e instanceof Error ? e.message : String(e) });
        }
      }
      try {
        o.sehen();
        if (d.aktion === 'rolle') o.buch.rolle(strom(d.strom), d.rolle);
        else if (d.aktion === 'gelobt') o.buch.gelobt();
        else if (d.aktion === 'zu_viel') o.buch.zuViel(strom(d.strom));
        else if (d.aktion === 'faktor') o.buch.faktor(d.wert);
        else if (d.aktion === 'lassen') o.buch.lassen(strom(d.strom), d.takte);
        else throw new GewissenFehler(400, 'aktion', `aktion: one of ${AKTIONEN.join(', ')} (stand is the GET)`);
        ctx.log({ typ: 'gewissen', aktion: d.aktion, von: ctx.quelle() });
        json(a, 200, { ok: true, aktion: d.aktion, ...o.buch.stand(o.vorschlag) });
      } catch (e) {
        if (e instanceof GewissenFehler) return json(a, e.code, { fehler: e.fehler, text: e.text });
        throw e;
      }
    } },
  ];
  return { name: 'gewissen', routen };
}
