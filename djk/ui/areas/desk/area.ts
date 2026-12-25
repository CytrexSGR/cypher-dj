// The dub desk of the page server: what is held on a controller and what it changes. Momentary grips on the sends and isolator kills the console
// already has (echo and spring returns fx/3, fx/4, the hall fx/2 as the fall-back spring), and the morph fader (morph.ts).
//
//   GET  /controller/desk          returns in use, open strips, what is held, the morph
//   POST /controller/desk/hold     {hand, holds: [{kind, at}]}   EVERYTHING this hand holds now (targets.ts); what is missing is released. A hand that holds
//                       something reports again within two seconds, else everything it held is released (a dead bridge leaves nothing open)
//   POST /controller/desk/arm      {}                            put the echo and the spring on free returns before the first throw
//   POST /controller/desk/morph    {store: 'a'|'b'} | {step: -1..1} | {x: 0..1}
//   Learned keys and knobs (`modul/desk/...`) arrive over learned(): a key holds as long as it is down; its controller unplugged or the core
//   restarted releases it.
//
// Every release writes the value from before the grip (ledger.ts). What is held is kept in a file: a server that starts again restores it where the
// held value still stands; a core that restarts gets the held rows again. Drops (cut, bass, drums) released up to a quarter beat before a beat wait
// for that beat; throws never wait. The human's hand only: the agent rides sends with `regler` as before.
// Who may write a row and what a release writes back is one rule with the send throws and the XY pad: hand_rows.ts.
// fx/3 is also the FX3 insert: a fully wet return the desk put there comes off again when a channel is assigned to FX3.
import fs from 'node:fs';
import type http from 'node:http';
import type { Bereich, BereichKontext, Route } from '../../http/router.ts';
import { json } from '../../http/transport.ts';
import { leseKoerper } from '../proj/area.ts';
import { schreibeAtomar } from '../../atomar.ts';
import { ueberProjekt } from '../../server_kopf.ts';
import { istStromZeile } from '../../stream_alias.ts';
import { reglerInfo } from '../../../conductor/src/controls_info.ts';
import { pultContainerPfad, pultPlaceIds, pultPlayerNumbers } from '../../../contract/pult.ts';
import { BK_SEND_KANAELE } from '../../../contract/controls_lines.ts';
import { startwerteVon } from '../../graph_startwerte.ts';
import { TROMMEL_KARTEN } from '../../project/trommel_map.ts';
import type { Projekt } from '../../project/model.ts';
import { maschineAm } from '../live/machine_am.ts';
import type { PlatzNr } from '../live/machine_arg.ts';
import { KernLeben } from '../live/core_leben.ts';
import { MEMORY_MS, type Row } from './ledger.ts';
import { HandRows } from '../../hand_rows.ts';
import { Morph, REPORT_MS, type Change } from './morph.ts';
import { deskTarget, gripOk, sendOk, stripOf, type Grip } from './targets.ts';

/** The machine area as the desk needs it: the knob values of every machine, and a live knob move (never a kit write). */
export interface DeskMachine {
  stand(): { j: unknown };
  live(d: Record<string, unknown>, quelle: 'andreas'): Promise<unknown>;
}
type Timer = unknown;
export interface DeskOptions {
  hand?: HandRows;                     // the server's one writer of held rows and of his grip (hand_rows.ts); absent: one of its own
  file?: () => string;                 // where held values survive a restart of this server
  machine?: () => DeskMachine | undefined;
  fx3Assigned?: () => boolean;         // channels are assigned to FX3: fx/3 is then an insert, no free return
  agentBack?: (pfad: string) => number | undefined;   // the value from before an agent's hold_beats on this row, which a press takes over
  moved?: (path: string, value: number) => void;   // the morph fader is about to write this row
  now?: () => number;
  later?: (f: () => void, ms: number) => Timer;
  cancel?: (t: Timer) => void;
}

const LOST_MS = 2000;            // a hand that holds and says nothing this long is gone
const WATCH_MS = 500;
const SETTLE_MS = 1500;          // after a start or a restart of the core: wait for its values
const SNAP_BEATS = 0.25;         // a drop let go this close before a beat waits for it
const LEAD_MS = 60;              // the release for a beat is sent this long before it
const QUANTISED = new Set(['cut', 'bass', 'drums']);
const ECHO_GRAPH = /^fx-(echo|bandecho|delay-sync)/, SPRING_GRAPH = /^fx-(federtank|federhall|feder-physik)/;
// knob number -> position of the two returns the desk puts there: the echo at a dotted eighth, 75 % feedback, high cut 2.5 kHz, 9 dB drive, no
// ping-pong (the preset "Echo Dub Throw"), both fully wet, because a send return must not add the dry signal again
const ECHO_KNOBS: Readonly<Record<number, number>> = { 1: 2 / 7, 3: 0.8, 4: 0.5, 5: 0.2847, 6: 0.7, 7: 0, 8: 0.5, 9: 0, 11: 1 };
const SPRING_KNOBS: Readonly<Record<number, number>> = { 1: 1, 2: 0.65 };
const WET_KNOB: Readonly<Record<string, number>> = { 'fx-echo': 11, 'fx-federtank': 1 };   // the knob of each that makes it wet only
const SWELL = 0.97;             // feedback knob of fx-echo: 0.95 is its top, the loop saturates and stays bounded
const THROW_DB = 0, HALL_DB = -6;
const HALL_SEND = 'fx/2';
const [INSERT_RETURN] = BK_SEND_KANAELE;                 // the return the FX3 remix uses as its insert: the echo takes the other one first
const ECHO_ORDER = [...BK_SEND_KANAELE].reverse();
const DRUM_GRAPHS = new Set([...Object.keys(TROMMEL_KARTEN), 'takt-stimme']);
// never part of a morph: levels he rides himself, what only the headphones hear, the transport
const NO_MORPH = /(^|\/)(fader|pfl|mute|solo)$|^master\/pegel$|^cue\/|^xfader$|(^|\/)transport$|^tempo$|\/trim_auto$|\/stem\//;

const sendRow = (strip: string, ret: string, db: number): Row => ({ pfad: `${strip}/send/${ret.slice(3)}`, wert: db });

export class DeskArea implements Bereich {
  readonly name = 'desk';
  private readonly ctx: BereichKontext;
  private readonly o: DeskOptions;
  private readonly hand: HandRows;
  private readonly ledger: HandRows['ledger'];
  private readonly morph: Morph;
  private readonly values = new Map<string, number>();     // what the core last reported, by its own path
  private readonly grips = new Map<string, Grip & { hand: string }>();   // "hand kind/at"
  private readonly seen = new Map<string, number>();       // hand -> last report
  private readonly learnedKeys = new Map<string, Set<string>>();         // "seite<input>" -> "kind/at"
  private readonly waiting = new Map<string, Timer>();     // releases that wait for a beat
  private readonly planned = new Map<string, string>();    // return -> graph on its way there
  private readonly due = new Map<string, number>();        // row -> the beat a release is already written for
  private readonly decks = new Set<number>();
  private clock: { beat: number; bpm: number; at: number } | null = null;
  private inputs = 0;
  private generation: number | null = null;
  private readonly life = new KernLeben();                 // a core that starts again at generation 0 shows it only here
  private readonly letGo = new Map<string, number>();      // row -> until when its release is still on the way
  private onInsert: string | null = null;                  // the graph the desk put on fx/3
  private watch: Timer | null = null;
  private left: Record<string, { base: number; wert: number }> = {};   // held by an earlier life of this server
  private settling = false;
  private machinePending = new Map<string, number>();
  private machineRunning = false;
  private ownMachineWrite = false;

  constructor(ctx: BereichKontext, o: DeskOptions = {}) {
    this.ctx = ctx;
    this.o = o;
    this.hand = o.hand ?? new HandRows();
    this.ledger = this.hand.ledger;
    this.morph = new Morph({
      values: () => this.knobValues(), current: () => this.currentKnobs(), fallback: (k) => this.fallbackOf(k), now: () => this.now(),
      isDb: (k) => reglerInfo(k)?.einheit === 'db', held: (k) => this.ledger.has(k) || (this.letGo.get(k) ?? 0) > this.now(),
    });
    this.load();
  }

  private now(): number { return this.o.now?.() ?? Date.now(); }
  private later(f: () => void, ms: number): Timer {
    if (this.o.later) return this.o.later(f, ms);
    const t = setTimeout(f, ms);
    t.unref?.();
    return t;
  }
  private cancel(t: Timer): void { if (this.o.cancel) this.o.cancel(t); else clearTimeout(t as NodeJS.Timeout); }

  // --- writing -------------------------------------------------------------------------------------------------------------------------

  // As his hand (hand_rows.ts); `grip` false: the desk tidies up by itself
  private write(rows: readonly Row[], beat = 0, grip = true): void {
    try { this.hand.write((address, fields) => this.ctx.sende(address, fields), rows, { beat, grip }); }
    catch (e) { this.ctx.log({ typ: 'desk_write_failed', fehler: (e as Error).message }); }
  }

  // --- the returns ---------------------------------------------------------------------------------------------------------------------

  private loaded(): Record<string, string> { return { ...(this.ctx.baukasten?.geladen() ?? {}), ...Object.fromEntries(this.planned) }; }

  /** Which return carries the echo and which the spring (null: none; the spring then takes the hall). The echo is served first. */
  private returns(): { echo: string | null; spring: string | null } {
    const g = this.loaded();
    const free = (k: string): boolean => this.ctx.baukasten !== undefined && !g[k] && !(k === INSERT_RETURN && this.o.fx3Assigned?.() === true);
    const echo = ECHO_ORDER.find((k) => ECHO_GRAPH.test(g[k] ?? '')) ?? ECHO_ORDER.find(free) ?? null;
    const spring = BK_SEND_KANAELE.find((k) => k !== echo && SPRING_GRAPH.test(g[k] ?? ''))
      ?? BK_SEND_KANAELE.find((k) => k !== echo && free(k)) ?? null;
    return { echo, spring };
  }

  private ensure(channel: string | null, graph: string, knobs: Readonly<Record<number, number>>): void {
    if (channel === null || this.loaded()[channel] || !this.ctx.baukasten) return;
    this.planned.set(channel, graph);
    void this.ctx.baukasten.setzeGraph(channel, graph, 'andreas', { vorgaben: true }).then((r) => {
      if (r.code !== 200) { this.ctx.log({ typ: 'desk_return_refused', channel, graph, fehler: r.j.fehler }); return; }
      if (channel === INSERT_RETURN && this.ctx.baukasten?.geladen()[channel] === graph) { this.onInsert = graph; this.save(); }
      this.write(Object.entries(knobs).map(([k, wert]) => ({ pfad: `${channel}/bk/${k}`, wert })));
    }).catch((e) => this.ctx.log({ typ: 'desk_return_failed', channel, graph, fehler: (e as Error).message }))
      .finally(() => {
        this.planned.delete(channel);
        if (channel === INSERT_RETURN && this.o.fx3Assigned?.() === true) this.takeOffInsert();   // assigned while the graph was loading
      });
  }

  // FX3 is an insert: with a fully wet graph on fx/3 a channel assigned to it loses its dry signal. What the desk put there comes off again, unless
  // the mix has been turned down since (then it is his insert).
  private takeOffInsert(): void {
    const graph = this.onInsert;
    if (graph === null || !this.ctx.baukasten || this.loaded()[INSERT_RETURN] !== graph) return;
    if ((this.values.get(`${INSERT_RETURN}/bk/${WET_KNOB[graph]}`) ?? 1) < 0.999) return;
    this.planned.set(INSERT_RETURN, '');
    void this.ctx.baukasten.setzeGraph(INSERT_RETURN, '', 'andreas').then((r) => {
      if (r.code !== 200) this.ctx.log({ typ: 'desk_return_refused', channel: INSERT_RETURN, graph: '', fehler: r.j.fehler });
      else if (!this.ctx.baukasten?.geladen()[INSERT_RETURN]) { this.onInsert = null; this.save(); }
    }).catch((e) => this.ctx.log({ typ: 'desk_return_failed', channel: INSERT_RETURN, graph: '', fehler: (e as Error).message }))
      .finally(() => this.planned.delete(INSERT_RETURN));
  }

  private armFor(kinds: ReadonlySet<string>): void {
    const { echo, spring } = this.returns();
    if (kinds.has('echo') || kinds.has('swell')) this.ensure(echo, 'fx-echo', ECHO_KNOBS);
    if (kinds.has('spring')) this.ensure(spring, 'fx-federtank', SPRING_KNOBS);
  }

  // --- grips ---------------------------------------------------------------------------------------------------------------------------

  private drumRows(): Row[] {
    const out: Row[] = [];
    let p: Projekt | null = null;
    try { p = this.ctx.projekt?.() ?? null; } catch { /* no project */ }
    for (let n = 1; p?.live && n <= pultContainerPfad.length; n++) {
      const m = maschineAm(p, n as PlatzNr);
      if (!m) continue;
      const drumUnit = (s: (typeof m.spuren)[number]): boolean => s.geraet?.art === 'intern'
        && (s.geraet.name === 'kit' || (s.geraet.name === 'bk' && DRUM_GRAPHS.has(s.geraet.graph ?? '')));
      if (m.m.typ === 'takt16' || (m.m.typ === 'frei' && m.spuren.length > 0 && m.spuren.every(drumUnit))) out.push(...kills(pultContainerPfad[n - 1]));
    }
    for (const d of this.decks) out.push({ pfad: `deck/${d}/stem/drums`, wert: -200 });
    return out;
  }

  private rowsOf({ kind, at }: Grip): Row[] {
    const strip = stripOf(at);
    if (kind === 'cut') return strip ? kills(strip) : [];
    if (kind === 'bass') return (strip ? [strip] : pultContainerPfad).map((s) => ({ pfad: `${s}/kill/tief`, wert: 1 }));
    if (kind === 'drums') return this.drumRows();
    if (kind === 'send') {   // the row itself is named; only a strom track takes direct writes, every other project value goes through the project
      let p: Projekt | null = null;
      try { p = this.ctx.projekt?.() ?? null; } catch { /* no project */ }
      return istStromZeile(p, at) ? [{ pfad: at, wert: THROW_DB }] : [];
    }
    const { echo, spring } = this.returns();
    if (kind === 'swell') return echo && this.loaded()[echo] === 'fx-echo' ? [{ pfad: `${echo}/bk/3`, wert: SWELL }] : [];
    if (!strip) return [];
    if (kind === 'echo') return echo ? [sendRow(strip, echo, THROW_DB)] : [];
    return [spring ? sendRow(strip, spring, THROW_DB) : sendRow(strip, HALL_SEND, HALL_DB)];
  }

  private press(key: string, grip: Grip & { hand: string }): void {
    const t = this.waiting.get(key);
    if (t !== undefined) { this.cancel(t); this.waiting.delete(key); }
    if (this.grips.has(key)) return;
    const rows = this.rowsOf(grip);
    if (rows.length === 0) this.ctx.log({ typ: 'desk_grip_without_target', kind: grip.kind, at: grip.at });
    this.grips.set(key, grip);
    const out = this.ledger.press(key, rows, (p) => this.o.agentBack?.(p) ?? this.values.get(p), (p) => this.fallbackOf(p) ?? 0, this.now());
    this.write(out);
    // a release written for a coming beat would undo this press there: write the press for that beat too
    const beat = this.beatNow();
    for (const r of out) {
      const at = this.due.get(r.pfad);
      if (at !== undefined && beat !== null && at > beat) this.write([r], at);
    }
  }

  private beatNow(): number | null {
    const c = this.clock, now = this.now();
    return c && c.bpm > 0 && now - c.at < LOST_MS ? c.beat + (now - c.at) * c.bpm / 60000 : null;
  }

  private releaseNow(key: string, beat = 0, grip = true): void {
    const t = this.waiting.get(key);
    if (t !== undefined) { this.cancel(t); this.waiting.delete(key); }
    if (!this.grips.delete(key)) return;
    const rows = this.ledger.release(key, this.now());
    for (const r of rows) { this.letGo.set(r.pfad, this.now() + REPORT_MS); if (beat > 0) this.due.set(r.pfad, beat); else this.due.delete(r.pfad); }
    this.write(rows, beat, grip);
    this.save();
  }

  // A drop waits for the beat it was let go just before; everything else ends at once.
  private release(key: string): void {
    const g = this.grips.get(key);
    if (!g || this.waiting.has(key)) return;
    const beat = this.beatNow(), bpm = this.clock?.bpm ?? 0;
    if (QUANTISED.has(g.kind) && beat !== null) {
      const next = Math.ceil(beat - 1e-3), ahead = next - beat;
      if (ahead > 1e-3 && ahead <= SNAP_BEATS) {
        this.waiting.set(key, this.later(() => { this.waiting.delete(key); this.releaseNow(key, next); }, Math.max(0, ahead * 60000 / bpm - LEAD_MS)));
        return;
      }
    }
    this.releaseNow(key);
  }

  private apply(hand: string, grips: readonly Grip[]): void {
    const wanted = new Map(grips.map((g) => [`${hand} ${g.kind}/${g.at}`, { ...g, hand }]));
    this.armFor(new Set(grips.map((g) => g.kind)));
    for (const [key, g] of wanted) this.press(key, g);
    for (const [key, g] of [...this.grips]) if (g.hand === hand && !wanted.has(key)) this.release(key);
    this.save();
  }

  /** Everything the hand `hand` holds now; throws on a hand name or a grip that does not exist. */
  hold(hand: unknown, holds: unknown): void {
    if (typeof hand !== 'string' || !/^[a-z0-9]{1,16}$/.test(hand) || hand.startsWith('seite')) throw new Error('hand: a short name such as apc20');
    if (!Array.isArray(holds) || holds.length > 128) throw new Error('holds: a list of {kind, at}');
    const grips = holds.map((h: unknown) => {
      const g = h as { kind?: unknown; at?: unknown } | null;
      if (!g || !(gripOk(g.kind, g.at) || sendOk(g.kind, g.at))) throw new Error(`holds: no such kind and at: ${JSON.stringify(h)}`);
      return { kind: g.kind, at: g.at } as Grip;
    });
    this.seen.set(hand, this.now());
    this.apply(hand, grips);
    this.watchHands();
  }

  private watchHands(): void {
    if (this.watch !== null || ![...this.grips.values()].some((g) => this.seen.has(g.hand))) return;
    this.watch = this.later(() => {
      this.watch = null;
      for (const [hand, at] of [...this.seen]) {
        if (this.now() - at <= LOST_MS) continue;
        this.seen.delete(hand);
        const held = [...this.grips].filter(([, g]) => g.hand === hand);
        if (held.length) this.ctx.log({ typ: 'desk_hand_lost', hand, grips: held.length });
        for (const [key] of held) this.releaseNow(key, 0, false);   // nobody let go: the desk tidies up
      }
      this.watchHands();
    }, WATCH_MS);
  }

  /** A learned key or knob (`/e/seitenziel`): value 1 / 0 for a key, 0..127 for the morph fader; `input` 0 = hand_in, 1..8 = midi_ein. */
  learned(path: string, value: number, input: number): boolean {
    const t = deskTarget(path);
    if (!t || !Number.isFinite(value)) return false;
    if (t.art === 'morph') { this.morphWrite(this.morph.fader(Math.min(1, Math.max(0, value / 127)))); return true; }
    if (t.art === 'store') { if (value === 1) this.store(t.slot); return true; }
    const hand = `seite${Math.trunc(input)}`;
    const keys = this.learnedKeys.get(hand) ?? new Set<string>();
    this.learnedKeys.set(hand, keys);
    if (value === 1) keys.add(`${t.kind}/${t.at}`); else keys.delete(`${t.kind}/${t.at}`);
    this.apply(hand, gripsOf(keys));
    return true;
  }

  private dropLearned(hand: string): void {
    this.learnedKeys.delete(hand);
    for (const [key, g] of [...this.grips]) if (g.hand === hand) this.releaseNow(key, 0, false);
  }

  // --- the morph -----------------------------------------------------------------------------------------------------------------------

  private morphable(path: string): boolean {
    const i = reglerInfo(path);
    if (!i || i.alias || (i.einheit !== 'linear' && i.einheit !== 'db') || NO_MORPH.test(path)) return false;
    if (!ueberProjekt(path) || /^spur\/\d+\/bk\//.test(path)) return true;
    let p: Projekt | null = null;
    try { p = this.ctx.projekt?.() ?? null; } catch { /* no project */ }
    return istStromZeile(p, path);
  }

  private machineValues(): Map<string, number> {
    const out = new Map<string, number>();
    let j: unknown;
    try { j = this.o.machine?.()?.stand().j; } catch { return out; }
    for (const [platz, m] of Object.entries((j ?? {}) as Record<string, { spuren?: { werte?: Record<string, number> }[] } | null>)) {
      (m?.spuren ?? []).forEach((s, i) => { for (const [k, v] of Object.entries(s.werte ?? {})) out.set(`m/${platz}/${i + 1}/${k}`, v); });
    }
    return out;
  }

  private knobValues(): Map<string, number> {
    const out = this.machineValues();
    for (const [p, v] of this.values) if (this.morphable(p)) out.set(p, v);
    return out;
  }

  private currentKnobs(): (key: string) => number | undefined {
    let machine: Map<string, number> | null = null;   // read once, and only when a machine knob is asked for
    return (key) => (key.startsWith('m/') ? (machine ??= this.machineValues()).get(key) : this.values.get(key));
  }

  // a knob of a graph nobody has moved stands at the start value of the graph, every other row at the default of the control table
  private fallbackOf(key: string): number | undefined {
    const unit = /^m\/(\d+)\/(\d+)\/k(\d+)$/.exec(key);
    if (unit) {   // a machine knob nobody has set is not in the stand's values: it sounds where its graph starts it
      const j = this.o.machine?.()?.stand().j as Record<string, { spuren?: { klang?: string | null }[] } | null> | undefined;
      const graph = j?.[unit[1]]?.spuren?.[Number(unit[2]) - 1]?.klang;
      return (graph ? startwerteVon(graph)?.[Number(unit[3]) - 1] : undefined) ?? 0.5;
    }
    const bk = /^(.+)\/bk\/(\d+)$/.exec(key);
    if (bk) {
      const channel = bk[1].replace(/^strom\//, 'erz/');
      const graph = this.ctx.baukasten?.geladen()[channel];
      const start = graph ? startwerteVon(graph)?.[Number(bk[2]) - 1] : undefined;
      if (start !== undefined) return start;
    }
    return reglerInfo(key)?.vorgabe;
  }

  /** His hand wrote a control row through the page server (POST /regler: page, tablet, controller bridge). The core's report of that write cannot tell:
   *  it says the old value with his name, then the new one as free. */
  handWrote(path: string): void {
    this.ledger.forget(path);
    if (this.morphable(path)) this.morph.touch(path);
  }

  /** His hand moved a knob of a groove machine (the live knob route of the machine area). */
  machineTouched(platz: number, track: number, param: string): void {
    if (this.ownMachineWrite) return;
    this.morph.touch(`m/${platz}/${track}/${param}`);
  }

  private store(slot: 'a' | 'b'): void { this.morph.store(slot); }

  /** An endless knob on the morph: `delta` of the way from A to B. */
  morphStep(delta: number): void { this.morphWrite(this.morph.step(delta)); }

  private morphWrite(changes: readonly Change[]): void {
    for (const c of changes) if (!c.key.startsWith('m/')) this.o.moved?.(c.key, c.value);   // tweak and snap back: before the send
    this.write(changes.filter((c) => !c.key.startsWith('m/')).map((c) => ({ pfad: c.key, wert: c.value })));
    for (const c of changes) if (c.key.startsWith('m/')) this.machinePending.set(c.key, c.value);
    void this.pumpMachine();
  }

  // one batch of live knob writes at a time; while it runs only the latest value per knob is kept
  private async pumpMachine(): Promise<void> {
    if (this.machineRunning) return;
    this.machineRunning = true;
    while (this.machinePending.size > 0) {
      const batch = [...this.machinePending];
      this.machinePending.clear();
      const m = this.o.machine?.();
      if (!m) break;
      await Promise.all(batch.map(([key, wert]) => {
        const [, platz, spur, ...param] = key.split('/');
        this.ownMachineWrite = true;
        try {
          return m.live({ platz: Number(platz), spur: Number(spur), param: param.join('/'), wert }, 'andreas')
            .catch((e: unknown) => this.ctx.log({ typ: 'desk_morph_refused', key, fehler: (e as Error)?.message ?? String(e) }));
        } catch (e) {
          this.ctx.log({ typ: 'desk_morph_refused', key, fehler: (e as Error)?.message ?? String(e) });
          return undefined;
        } finally { this.ownMachineWrite = false; }
      }));
    }
    this.machineRunning = false;
  }

  // --- restarts ------------------------------------------------------------------------------------------------------------------------

  private load(): void {
    const file = this.o.file?.();
    if (!file) return;
    try {
      const j = JSON.parse(fs.readFileSync(file, 'utf8')) as { v?: number; insert?: unknown; paths?: Record<string, { base?: unknown; wert?: unknown }> };
      if (j.v !== 1 || !j.paths) return;
      if (typeof j.insert === 'string' && j.insert in WET_KNOB) this.onInsert = j.insert;
      for (const [p, e] of Object.entries(j.paths)) {
        if (typeof e.base !== 'number' || typeof e.wert !== 'number') continue;
        this.left[p] = { base: e.base, wert: e.wert };
        this.ledger.remember(p, e.base, e.wert, this.now() + SETTLE_MS + MEMORY_MS);
      }
    } catch { /* no file: nothing was held */ }
  }

  private save(): void {
    const file = this.o.file?.();
    if (!file) return;
    const paths = { ...this.left, ...this.ledger.dump() };
    try {
      if (Object.keys(paths).length === 0 && this.onInsert === null) fs.rmSync(file, { force: true });
      else schreibeAtomar(file, JSON.stringify({ v: 1, paths, ...(this.onInsert === null ? {} : { insert: this.onInsert }) }), { endung: 'neu' });
    } catch (e) { this.ctx.log({ typ: 'desk_file_failed', fehler: (e as Error).message }); }
  }

  // what an earlier life of this server held and nobody holds now: write the old value where the held one still stands
  private restoreLeft(): void {
    const rows: Row[] = [];
    for (const [p, e] of Object.entries(this.left)) {
      const seen = this.values.get(p);
      if (!this.ledger.has(p) && seen !== undefined && Math.abs(seen - e.wert) < 1e-3) rows.push({ pfad: p, wert: e.base });
    }
    this.left = {};
    this.write(rows, 0, false);
    this.save();
  }

  private settle(afterRestart: boolean): void {
    if (this.settling) return;
    this.settling = true;
    this.later(() => {
      this.settling = false;
      if (afterRestart) {
        for (const hand of [...this.learnedKeys.keys()]) this.dropLearned(hand);
        this.write(this.ledger.values(), 0, false);
      }
      if (Object.keys(this.left).length) this.restoreLeft();
    }, SETTLE_MS);
  }

  ereignis(adresse: string, f: Record<string, unknown>): void {
    if (adresse === '/e/regler') {
      const pfad = String(f.pfad), wert = Number(f.wert), halter = String(f.halter);
      if (halter === 'huelle') return;   // the envelope of a launched cell, not the value of the knob
      const before = this.values.get(pfad);
      this.values.set(pfad, wert);
      this.hand.holder.set(pfad, halter);
      if (halter !== 'andreas' && halter !== 'frei') this.ledger.forget(pfad);   // his controller, the agent, a plan
      if (halter === 'mensch') {  // a hardware grip; writes through the page server are told at their source (handWrote)
        this.morph.grip(pfad, wert);
        if (before !== wert && this.morphable(pfad)) this.morph.touch(pfad);
      }
      return;
    }
    if (adresse === '/e/halter') { this.hand.holder.set(String(f.pfad), String(f.halter)); return; }
    if (adresse === '/e/fx/zuweisung') { if (Number(f.einheit) === 3 && Number(f.an) === 1) this.takeOffInsert(); return; }
    if (adresse === '/e/graph') { if (f.kanal === INSERT_RETURN && this.o.fx3Assigned?.() === true) this.takeOffInsert(); return; }
    if (adresse === '/uhr') { this.clock = { beat: Number(f.beat), bpm: Number(f.bpm), at: this.now() }; return; }
    if (adresse === '/zustand/deck') {
      const d = Number(f.deck);
      if (Number(f.status) >= 1 && (pultPlayerNumbers as readonly number[]).includes(d)) this.decks.add(d); else this.decks.delete(d);
      return;
    }
    if (adresse === '/zustand/ein') {
      const now = Number(f.verbunden);
      for (let input = 1; input <= 8; input++) {
        const bit = 1 << (7 + input);
        if ((this.inputs & bit) !== 0 && (now & bit) === 0) this.dropLearned(`seite${input}`);
      }
      this.inputs = now;
      return;
    }
    if (adresse === '/k/willkommen' || adresse === '/e/neustart') {
      // A first life starts at generation 0 and only greets; a start without continuation greets with generation 0 again (the sample counter tells).
      const g = Number(f.generation), fallen = adresse === '/k/willkommen' && this.life.willkommen(f);
      const restarted = fallen || (this.generation !== null && g !== this.generation);
      this.generation = g;
      if (restarted) {   // the new core replays only what left its default: forget the old picture
        this.values.clear();
        this.hand.holder.clear();
        this.letGo.clear();
        this.morph.reset();
        this.settle(true);
      } else if (adresse === '/k/willkommen' && Object.keys(this.left).length) this.settle(false);
    }
  }

  // --- routes --------------------------------------------------------------------------------------------------------------------------

  state(): Record<string, unknown> {
    const open = Object.fromEntries(pultPlaceIds.map((id, i) => {
      const pfad = `${pultContainerPfad[i]}/fader`;
      return [id, (this.values.get(pfad) ?? reglerInfo(pfad)?.vorgabe ?? -200) > -60];
    }));
    return { returns: this.returns(), open, held: [...this.grips.values()].map((g) => ({ hand: g.hand, kind: g.kind, at: g.at })), morph: this.morph.state() };
  }

  private morphRoute(d: Record<string, unknown>): boolean {
    if (d.store === 'a' || d.store === 'b') { this.store(d.store); return true; }
    if (typeof d.step === 'number' && d.step >= -1 && d.step <= 1) { this.morphStep(d.step); return true; }
    if (typeof d.x === 'number' && d.x >= 0 && d.x <= 1) { this.morphWrite(this.morph.set(d.x)); return true; }
    return false;
  }

  routen(): Route[] {
    const post = (pfad: string, f: (d: Record<string, unknown>) => void): Route => ({
      methode: 'POST', pfad, schutz: 'fremdePost', nurAgent: 'Brücke: sent by the controller bridge for the desk pages; the page has no desk keys',
      handler: async (q: http.IncomingMessage, a: http.ServerResponse) => {
        if (this.ctx.quelle() !== 'andreas') return json(a, 403, { fehler: 'nur_andreas', text: 'the desk is his hands; ride the send with regler' });
        try {
          f(await leseKoerper(q));
          json(a, 200, { ok: true, ...this.state() });
        } catch (e) { json(a, 400, { fehler: 'argument_ungueltig', text: (e as Error).message }); }
      },
    });
    return [
      { methode: 'GET', pfad: '/controller/desk', schutz: 'offen', nurAgent: 'Brücke: the controller bridge reads it for the lamps of the desk pages',
        handler: (_q: http.IncomingMessage, a: http.ServerResponse) => json(a, 200, this.state()) },
      post('/controller/desk/hold', (d) => this.hold(d.hand, d.holds)),
      post('/controller/desk/arm', () => this.armFor(new Set(['echo', 'spring']))),
      post('/controller/desk/morph', (d) => { if (!this.morphRoute(d)) throw new Error("store: 'a' or 'b', step: -1..1 or x: 0..1"); }),
    ];
  }
}

function kills(strip: string): Row[] { return ['tief', 'mitte', 'hoch'].map((b) => ({ pfad: `${strip}/kill/${b}`, wert: 1 })); }
const gripsOf = (keys: ReadonlySet<string>): Grip[] => [...keys].map((k) => { const [kind, at] = k.split('/'); return { kind: kind as Grip['kind'], at }; });

export const deskArea = (ctx: BereichKontext, opt: DeskOptions = {}): DeskArea => new DeskArea(ctx, opt);
