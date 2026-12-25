// LIFE of a machine place (contract INTERFACES 20.42): how much a pattern changes by itself, KEEP and AGAIN.
//   GET  /maschine/life?platz=&muster=  -> {platz, amount, every, seed, off, again, kept, tracks: [{nr, name, label?, lives, muster, ab_beat, pass_beats, period,
//        by_beat, hold, steps, changed: [{notes, level}]}]}   what the living layer does to the pattern each track plays (else the pattern `muster`):
//        `changed[v]` names the steps of variation v that differ from the stored cell; pass m plays v = floor((m mod period) / every), m counted on the
//        song (`by_beat`, floor(pass start / pass_beats)) or from the launch; `kept`: what plays is what KEEP wrote, as written
//   POST /maschine/life {platz, amount?, every?, seed?, off?}   amount 0..100, every 1|2|4|8 passes, off = the tracks that keep still; one undo step
//   POST /maschine/keep {platz, next?}   the variation that was heard is written into its patterns, which then play as written until LIFE is changed
//        (next: into the next free pattern, the playing one stays and lives on); one undo step. Pressed within a beat after a pass seam it takes the pass
//        before. -> {ok, written, muster, rev?, text?}
//   POST /maschine/again {platz, an: 0 | 1}   while on, every pass repeats the variation that was playing; nothing is stored -> {ok, again}
// Learn targets (areas/lernziele): modul/<place>/life/amount (a knob), .../life/keep, /keep_next and /again (keys; again while held).
import type http from 'node:http';
import type { Bereich, BereichKontext, Route } from '../../http/router.ts';
import { json } from '../../http/transport.ts';
import { alsAntwort, leseKoerper, type ProjZugang } from '../proj/area.ts';
import { ProjFehler, type Antwort } from '../proj/session.ts';
import { MASCHINEN_ZELLEN, type MaschinenZelle, type Projekt, type Spur } from '../../project/model.ts';
import { berechneK, passesByBeat } from '../../project/machine_ausrollen.ts';
import { changedSteps, variationOf, LIFE_EVERY, LIFE_PLACES, LIFE_TARGET, type LifeState, type MachineLife } from '../../project/machine_life.ts';
import { lifeCell, soundingCell, type LifeTrack } from '../../project/machine_life_rules.ts';
import { filledRows, rowPeriod, tracksLives } from '../../project/machine_life_row.ts';
import { tracksOf } from '../../project/machine_life_project.ts';
import { pultPlaceIds, pultPlaceNumbers } from '../../../contract/pult.ts';
import { einheitPass, maschineAm } from './machine_am.ts';
import { nurFelder, platzVon, ungueltig, type PlatzNr } from './machine_arg.ts';
import type { MLauf } from './machine_run.ts';

type Quelle = 'andreas' | 'cypher';
const LOG_MAX = 64;
const AMOUNT_REST_MS = 150;   // a knob gesture is written once it rests

/** The machine area as LIFE needs it (MaschinenBereich). */
export interface LifeMachine {
  stand(): Antwort;
  befehle(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort>;
  beatNow(): number | null;
}
export interface LifeOptions {
  /** Loads the live playback again (AGAIN changes what plays without changing the project). */
  reload(): Promise<unknown>;
  /** AGAIN went on or off (the launch history records what was played). */
  onHold?(platz: PlatzNr): void;
  restMs?: number;
}

interface Unit { s: Spur; i: number; track: LifeTrack; lauf: MLauf | null; muster: number; cell: MaschinenZelle | null; label?: string }
/** What a machine played from `beat` on: its tracks in machine order, its setting, what AGAIN held and, while it lived, the cells of every track. The
 *  core takes a change at the next pass seam, so a running pass is what was here when it started. */
interface Played {
  beat: number; ids: string[]; life: MachineLife | undefined; hold: (number | null)[] | undefined; cells: (MaschinenZelle | null)[][] | null; text: string;
}
/** AGAIN on a machine: the variation per track, in the order of `ids`. */
interface Held { platz: PlatzNr; ids: string[]; hold: (number | null)[] }

/** What a cell sounds, whatever its ids. */
const content = (z: MaschinenZelle | null): string => (z === null ? '' : JSON.stringify([
  z.noten.map(({ id: _id, ...n }) => JSON.stringify(n, Object.keys(n).sort())).sort(), z.huellkurven ?? [], z.zeilen ?? {}]));

export class LifeArea implements Bereich {
  readonly name = 'maschine_life';
  private readonly ctx: BereichKontext; private readonly zugang: ProjZugang; private readonly machine: LifeMachine; private readonly o: LifeOptions;
  // both by project folder and group id: a machine that is cleared or left with its project releases its hold
  private readonly holds = new Map<string, Held>();
  private readonly log = new Map<string, Played[]>();
  private readonly knob = new Map<PlatzNr, { timer: ReturnType<typeof setTimeout>; amount: number }>();

  constructor(ctx: BereichKontext, zugang: ProjZugang, machine: LifeMachine, o: LifeOptions) {
    this.ctx = ctx; this.zugang = zugang; this.machine = machine; this.o = o;
    zugang.beiStand?.((p) => this.seen(p));
  }

  private key(groupId: string): string { return `${this.zugang.offen()?.ordner ?? ''}|${groupId}`; }

  private seen(p: Projekt): void {
    const here = new Set<string>();
    for (const platz of pultPlaceNumbers) {
      const e = maschineAm(p, platz);
      if (!e) continue;
      here.add(this.key(e.g.id));
      this.note(e);
    }
    for (const m of [this.holds, this.log]) for (const k of [...m.keys()]) if (!here.has(k)) m.delete(k);
  }

  private note(e: NonNullable<ReturnType<typeof maschineAm>>): void {
    const k = this.key(e.g.id), life = e.m.life, ids = e.spuren.map((s) => s.id), held = this.holds.get(k);
    // a track that left or joined moves the others: each keeps its own held variation
    if (held && held.ids.join() !== ids.join()) {
      held.hold = ids.map((id) => held.hold[held.ids.indexOf(id)] ?? null);
      held.ids = ids;
    }
    const hold = held?.hold;
    const cells = life && life.amount > 0 ? e.spuren.map((s) => s.mzellen ?? []) : null;
    const text = JSON.stringify([ids, life, hold, cells]);
    const list = this.log.get(k);
    if (list && list.at(-1)!.text === text) return;
    const entry: Played = { beat: list ? this.machine.beatNow() ?? -Infinity : -Infinity, ids, life, hold, cells: cells && structuredClone(cells), text };
    if (!list) this.log.set(k, [entry]);
    else if (list.push(entry) > LOG_MAX) list.shift();
  }

  /** What AGAIN holds on a group, for the playback translator and the launch history. */
  holdOf(groupId: string): (number | null)[] | undefined { return this.holds.get(this.key(groupId))?.hold; }
  holdOfPlace(platz: number): (number | null)[] | undefined {
    const folder = this.key('');
    return [...this.holds].find(([k, h]) => k.startsWith(folder) && h.platz === platz)?.[1].hold;
  }

  private need(platz: PlatzNr): NonNullable<ReturnType<typeof maschineAm>> {
    const o = this.zugang.offen();
    if (!o || !(o.projekt.live || o.projekt.werkbank)) throw new ProjFehler(409, 'kein_liveprojekt');
    const e = maschineAm(o.projekt, platz);
    if (!e) throw new ProjFehler(409, 'maschine_fehlt', { platz, text: `place ${platz} holds no machine` });
    return e;
  }

  private units(platz: PlatzNr, muster: number): Unit[] {
    const e = this.need(platz), tracks = tracksOf(this.zugang.offen()!.projekt, e.g, e.spuren);
    const run = (this.machine.stand().j as Record<string, { spuren: { lauf: MLauf; label?: string }[] } | null>)[String(platz)];
    return e.spuren.map((s, i) => {
      const lauf = run?.spuren[i]?.lauf ?? null, at = lauf?.muster ?? muster;
      return { s, i, track: tracks[i], lauf, muster: at, cell: s.mzellen?.[at - 1] ?? null, label: run?.spuren[i]?.label };
    });
  }

  private period(platz: PlatzNr, life: LifeState, muster: number): number {
    const e = this.need(platz), row = e.spuren.map((s) => s.mzellen?.[muster - 1] ?? null);
    return rowPeriod(life, row, berechneK(row), filledRows(e.spuren));
  }

  /**
   * What a playing unit sounds: the running pass with the setting, the hold and the cells the core had at its start. `grace`: within a beat after a pass
   * seam the pass before is meant. `stored` is the cell of that pass, `cell` what LIFE made of it (the same object when it plays as written),
   * `variation` null when LIFE did not vary it. null = it does not play.
   */
  private heard(platz: PlatzNr, u: Unit, grace: boolean): { stored: MaschinenZelle; cell: MaschinenZelle; variation: number | null } | null {
    const e = this.need(platz), beat = this.machine.beatNow(), lauf = u.lauf;
    if (beat === null || !lauf?.muster || !u.cell) return null;
    const P = einheitPass(e.m, u.s, u.muster);
    if (P === null || !(P > 0)) return null;
    const passes = Math.max(0, (beat - lauf.ab_beat) / P);
    let n = Math.floor(passes + 1e-9);
    if (grace && n > 0 && (passes - n) * P < Math.min(1, P / 4)) n -= 1;
    const at = lauf.ab_beat + n * P;
    const log = this.log.get(this.key(e.g.id));
    const was = [...(log ?? [])].reverse().find((x) => x.beat <= at + 1e-9) ?? log?.[0];
    // the place this track had in that pass: tracks may have left since (-1: it was not there yet)
    const then = was ? was.ids.indexOf(u.s.id) : u.i;
    if (then < 0) return { stored: u.cell, cell: u.cell, variation: null };
    const i = was?.cells ? then : u.i;
    const cells = was?.cells ?? e.spuren.map((s) => s.mzellen ?? []);
    const stored = cells[i]?.[u.muster - 1] ?? u.cell;
    const life = was ? was.life : e.m.life;
    const asWritten = { stored, cell: stored, variation: null };
    if (!life || life.amount <= 0 || life.kept?.includes(u.muster)) return asWritten;
    const state: LifeState = { ...life, ...(was?.hold ? { hold: was.hold } : {}) };
    if (!tracksLives(state, i)) return asWritten;
    const row = cells.map((c) => c[u.muster - 1] ?? null);
    const K = rowPeriod(state, row, berechneK(row), filledRows(cells.map((mzellen) => ({ mzellen }))));
    const variation = state.hold?.[i] ?? variationOf(passesByBeat(row) ? Math.floor(at / P + 1e-9) : n, state.every ?? 1, K);
    const cell = lifeCell(stored, u.track, { amount: state.amount, seed: state.seed, slot: u.muster, track: i + 1, variation });
    return { stored, cell, variation };
  }

  // ---------- reading ----------
  view(url: URL): Antwort {
    const platz = platzVon({ platz: Number(url.searchParams.get('platz')) });
    const muster = Number(url.searchParams.get('muster') ?? 1);
    if (!Number.isInteger(muster) || muster < 1 || muster > MASCHINEN_ZELLEN) ungueltig(`muster: integer 1..${MASCHINEN_ZELLEN} expected`);
    const e = this.need(platz), life = e.m.life, hold = this.holdOf(e.g.id);
    const state: LifeState = { amount: 0, ...life, ...(hold ? { hold } : {}) };
    const every = state.every ?? 1;
    const tracks = state.amount <= 0 ? [] : this.units(platz, muster).map((u) => {
      const lives = tracksLives(state, u.i) && u.cell !== null && !state.kept?.includes(u.muster);
      const P = u.cell ? einheitPass(e.m, u.s, u.muster) : null;
      const K = u.cell ? this.period(platz, state, u.muster) : 0;
      const stored = u.cell ? soundingCell(u.cell) : null;
      const count = !lives || !stored ? 0 : Math.ceil(K / every);
      const changed = Array.from({ length: count }, (_, variation) => {
        const cell = lifeCell(u.cell!, u.track, { amount: state.amount, seed: state.seed, slot: u.muster, track: u.i + 1, variation });
        return cell === u.cell ? { notes: [], level: [] } : changedSteps(stored!, cell);
      });
      return { nr: u.i + 1, name: u.s.name, label: u.label, lives, muster: u.muster, ab_beat: u.lauf?.muster ? u.lauf.ab_beat : null, pass_beats: P, period: K,
        by_beat: passesByBeat(e.spuren.map((s) => s.mzellen?.[u.muster - 1] ?? null)), hold: hold?.[u.i] ?? null,
        steps: stored ? Math.max(1, Math.round(stored.laenge_beats / (stored.schritt ?? 0.25))) : 0, changed };
    });
    const filled = tracks.filter((t) => t.steps > 0);
    const kept = filled.length > 0 && filled.every((t) => state.kept?.includes(t.muster));
    return { code: 200, j: { platz, amount: state.amount, every, seed: state.seed ?? 0, off: state.off ?? [], again: !!hold, kept, tracks } };
  }

  // ---------- writing ----------
  async set(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> {
    nurFelder(d, ['platz', 'amount', 'every', 'seed', 'off']);
    const platz = platzVon(d);
    const { platz: _p, ...life } = d;
    if (Object.keys(life).length === 0) ungueltig(`amount 0..100, every ${LIFE_EVERY.join('|')}, seed or off expected`);
    this.need(platz);
    const word = typeof d.amount === 'number' ? ` ${d.amount}%` : '';
    const a = await this.machine.befehle({ platz, label: `Machine ${pultPlaceIds[platz - 1]}: life${word}`, befehle: [{ befehl: 'maschine_aendern', platz, life }] }, quelle);
    if (a.code !== 200) return a;
    const e = this.need(platz);
    return { code: 200, j: { ok: true, rev: (a.j as { rev: number }).rev, life: e.m.life ?? null } };
  }

  async keep(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> {
    nurFelder(d, ['platz', 'next']);
    const platz = platzVon(d);
    if (d.next !== undefined && typeof d.next !== 'boolean') ungueltig('next: true or false expected');
    const e = this.need(platz);
    const units = this.units(platz, 1);
    const playing = units.filter((u) => u.lauf?.muster);
    const nothing = (text: string): Antwort => ({ code: 200, j: { ok: true, written: 0, muster: null, text } });
    if (playing.length === 0) return nothing('nothing plays on this machine: KEEP holds on to what is sounding');
    const lead = playing[0].muster;
    const now = units.map((u) => {
      // a unit that does not play belongs to the row the machine plays
      if (!u.lauf?.muster) { const source = u.s.mzellen?.[lead - 1] ?? null; return { u, source, cell: source, varied: false }; }
      const x = this.heard(platz, u, true);
      const varied = !!x && x.cell !== x.stored;
      // a cell edited since that pass began is not what was varied: KEEP leaves it as written
      return { u, source: u.cell, cell: x?.cell ?? u.cell, varied, edited: varied && content(x.stored) !== content(u.cell) };
    });
    // a kept cell as the command takes it: the notes it already had keep their ids, new ones are numbered by the command
    const plain = (cell: MaschinenZelle, known: MaschinenZelle | null): Record<string, unknown> => {
      const ids = new Set(known?.noten.map((n) => n.id) ?? []);
      const { id: _id, ...rest } = structuredClone(cell) as MaschinenZelle & { id?: string };
      return { ...rest, ...(known ? { id: known.id } : {}), noten: rest.noten.map((n) => { if (ids.has(n.id)) return n; const { id: _n, ...x } = n; return x; }) };
    };
    const kept = (slots: number[]): Record<string, unknown> => ({ kept: [...(e.m.life?.kept ?? []), ...slots] });
    let target: number | null = null, befehle: Record<string, unknown>[];
    if (d.next === true) {
      for (let k = 0; k < MASCHINEN_ZELLEN && target === null; k++) {
        const slot = (lead + k) % MASCHINEN_ZELLEN + 1;
        if (e.spuren.every((s) => (s.mzellen?.[slot - 1] ?? null) === null)) target = slot;
      }
      if (target === null) throw new ProjFehler(409, 'platz_belegt', { platz, text: 'every pattern of this machine is used: clear one, or keep without shift' });
      // a pattern that goes by the default name of its place (A01) takes the one of its new place; an own name stays
      const slotName = (slot: number): string => `A${String(slot).padStart(2, '0')}`;
      const moved = (cell: MaschinenZelle, from: number): MaschinenZelle => (cell.name === slotName(from) ? { ...cell, name: slotName(target!) } : cell);
      befehle = now.flatMap((x) => (x.cell
        ? [{ befehl: 'maschine_zelle_setzen', spur_id: x.u.s.id, slot: target, zelle: plain(moved(x.cell, x.u.lauf?.muster ? x.u.muster : lead), null) }] : []));
      if ((e.m.life?.amount ?? 0) > 0) befehle.push({ befehl: 'maschine_aendern', platz, life: kept([target]) });
    } else {
      befehle = now.flatMap((x) => (x.varied && !x.edited && x.cell && content(x.cell) !== content(x.source)
        ? [{ befehl: 'maschine_zelle_setzen', spur_id: x.u.s.id, slot: x.u.muster, zelle: plain(x.cell, x.source) }] : []));
      if (befehle.length === 0) {
        return nothing(now.some((x) => x.edited) ? 'the pattern was edited since this pass began: nothing to keep'
          : 'what plays is the stored pattern: nothing to keep');
      }
      // the kept patterns stand still; a new seed, so that once LIFE is touched they are varied afresh instead of by the same changes a second time
      befehle.push({ befehl: 'maschine_aendern', platz, life: { seed: ((e.m.life?.seed ?? 0) % 0xfffffffe) + 1, ...kept(playing.map((u) => u.muster)) } });
    }
    const written = befehle.filter((b) => b.befehl === 'maschine_zelle_setzen').length;
    const label = target === null ? `Machine ${pultPlaceIds[platz - 1]}: keep variation` : `Machine ${pultPlaceIds[platz - 1]}: keep into pattern ${target}`;
    // what is kept replaces what AGAIN held
    const k = this.key(e.g.id), held = d.next === true ? undefined : this.holds.get(k);
    if (held) this.holds.delete(k);
    const a = await this.machine.befehle({ platz, label, befehle }, quelle);
    if (a.code !== 200) { if (held) this.holds.set(k, held); return a; }
    return { code: 200, j: { ok: true, written, muster: target ?? lead, rev: (a.j as { rev: number }).rev } };
  }

  async again(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> {
    nurFelder(d, ['platz', 'an']);
    const platz = platzVon(d);
    if (d.an !== 0 && d.an !== 1) ungueltig('an: 0 or 1 expected');
    if (quelle === 'cypher' && this.ctx.kiGestoppt()) throw new ProjFehler(409, 'ki_gestoppt');
    const e = this.need(platz), k = this.key(e.g.id);
    if (d.an === 0) {
      if (!this.holds.delete(k)) return { code: 200, j: { ok: true, again: false } };
    } else {
      if (this.holds.has(k)) return { code: 200, j: { ok: true, again: true } };
      const hold = this.units(platz, 1).map((u) => this.heard(platz, u, true)?.variation ?? null);
      if (hold.every((v) => v === null)) return { code: 200, j: { ok: true, again: false, text: 'nothing living plays on this machine' } };
      this.holds.set(k, { platz, ids: e.spuren.map((s) => s.id), hold });
    }
    this.note(e);
    this.o.onHold?.(platz);
    await this.o.reload();
    this.ctx.verteile({ a: 'maschine', f: { platz, rev: this.zugang.offen()?.projekt.rev ?? 0 } });
    return { code: 200, j: { ok: true, again: d.an === 1 } };
  }

  // ---------- learned controls ----------
  /** A learned control (the hand of the owner). False: the target does nothing. `refused` is called when the press turns out to write nothing. */
  greife(ziel: string, wert: number, refused?: () => void): boolean {
    const m = LIFE_TARGET.exec(ziel);
    if (!m || !Number.isFinite(wert)) return false;
    const platz = (LIFE_PLACES.indexOf(m[1]) + 1) as PlatzNr;
    const o = this.zugang.offen();
    if (!o || !maschineAm(o.projekt, platz)) return false;
    const fail = (e: unknown): void => { this.ctx.log({ ereignis: 'maschine_life_fehler', ziel, text: (e as Error)?.message ?? String(e) }); };
    // a learned key has no answer of its own: the text the route would answer with goes to the page, on that machine
    const tell = (a: Antwort): void => {
      const j = a.j as { text?: string; fehler?: string };
      if (!j.text && !j.fehler) return;
      this.ctx.verteile({ a: 'maschine', f: { platz, meldung: j.text ?? j.fehler, ...(j.fehler ? { fehler: j.fehler } : {}) } });
      refused?.();
    };
    const run = (x: Promise<Antwort>): void => { void x.then(tell, (e: unknown) => { fail(e); tell(alsAntwort(e, this.ctx)); }); };
    if (m[2] === 'amount') {
      clearTimeout(this.knob.get(platz)?.timer);
      const amount = Math.round(Math.min(127, Math.max(0, wert)) / 127 * 100);
      const timer = setTimeout(() => { this.knob.delete(platz); run(this.set({ platz, amount }, 'andreas')); }, this.o.restMs ?? AMOUNT_REST_MS);
      this.knob.set(platz, { timer, amount });
    } else if (m[2] === 'again') run(this.again({ platz, an: wert === 1 ? 1 : 0 }, 'andreas'));
    else if (wert === 1) run(this.keep({ platz, next: m[2] === 'keep_next' }, 'andreas'));
    return true;
  }

  routen(): Route[] {
    const answer = async (r: http.ServerResponse, f: () => Antwort | Promise<Antwort>): Promise<void> => {
      let x: Antwort;
      try { x = await f(); } catch (e) { x = alsAntwort(e, this.ctx); }
      json(r, x.code, x.j);
    };
    const post = (pfad: string, f: (d: Record<string, unknown>, q: Quelle) => Promise<Antwort>): Route => ({
      methode: 'POST', pfad, schutz: 'fremdePost', handler: async (q, r) => {
        const quelle = this.ctx.quelle();
        await answer(r, async () => f(await leseKoerper(q), quelle));
      } });
    return [
      { methode: 'GET', pfad: '/maschine/life', schutz: 'offen', handler: async (_q, r, url) => answer(r, () => this.view(url)) },
      post('/maschine/life', (d, q) => this.set(d, q)),
      post('/maschine/keep', (d, q) => this.keep(d, q)),
      post('/maschine/again', (d, q) => this.again(d, q)),
    ];
  }
}
