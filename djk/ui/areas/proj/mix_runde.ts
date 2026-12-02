// FIND MIX: request handling of the mix round (POST /proj/mix/runde and friends). One round per server (areas/proj/runden.ts builds both rounds). A round
// takes up to three candidate command lists, merges the allowed ones into ONE union model (project/mix_union.ts), measures the master of every place
// offline (the `render` dependency) and switches the playing mix between places through transient core rows (ProjZugang.hoereZeilen); the project is
// never written. A pick answers the command list of the candidate verbatim, the page sends it to POST /proj/aendern.
// Contract: project/mix_runde_vertrag.ts. Nothing thrown in the background run escapes; the state carries it as zustand 'fehler'.
import { isDeepStrictEqual } from 'node:util';
import { AusgabeFehler, alsAntwort, brauchtEchtzeit } from './output.ts';
import type { ProjZugang } from './area.ts';
import type { TaktZugang } from './sound_bar.ts';
import { FADER_MAX, FADER_MIN, type Projekt } from '../../project/model.ts';
import type { ReglerAenderung } from '../../project/commands_helpers.ts';
import type { Quelle } from '../../project/history.ts';
import {
  ZIELE, VERGLEICH_TOTMANN_MS, MAX_BEATS, istPlatz, PLAETZE, type Messung, type PlatzName, type RundeZustand,
} from '../../project/sound_runde_contract.ts';
import { ausgleichDb, bildVon, hoerDiff, merkmale, wirkung, wortFrei } from '../../project/sound_runde.ts';
import type { Teilmessung } from '../../project/sound_measurement.ts';
import {
  MIX_BEFEHLE_MAX, MIX_GLEICH_D, MIX_GLEICH_PEGEL_DB, MIX_KANDIDATEN_MAX, MIX_TEXT_MAX, MIX_VERGLEICH_PLAN,
  type MixAblehnung, type MixLage, type MixPlan, type MixPlatz, type MixStreifen,
} from '../../project/mix_runde_contract.ts';
import { gleichWie, hinweiseVon, hoerbar, notenPlatz, platzWort, streifenPaar, type StreifenId } from '../../project/mix_measurement.ts';
import { baueUnion, platzZeilen, type KandidatRoh, type UnionErgebnis } from '../../project/mix_union.ts';

export interface MixRundeAbhaengig {
  /** Renders the master of every model over [von, bis) (task T4 `rendereMixVarianten`, reduced to features by the wiring); null = a silent master. */
  render: (modelle: readonly Projekt[], von: number, bis: number,
    streifen?: readonly ({ art: 'spur' | 'gruppe' | 'return'; id: string } | null)[],
    streifenA?: readonly ({ art: 'spur' | 'gruppe' | 'return'; id: string } | null)[])
    => Promise<{ rev: number; slug: string; master: (Messung | null)[]; streifen: (Messung | null)[];
      /** The same strips of model 0 (A), one entry per model like `streifen`; absent or null = no strip measure. */
      streifenA?: (Messung | null)[];
      /** The hint values of each master (absent or null = not measured: the hint is left out). */
      hinweisWerte?: ({ true_peak_db: number | null; korrelation_tief: number | null } | null)[] }>;
  /** The open project and the session access of task T3 (all optional like in ProjZugang). */
  zugang: { offen(): { slug: string; projekt: Projekt } | null; probe?: ProjZugang['probe']; ladeUnion?: ProjZugang['ladeUnion'];
    hoereZeilen?: ProjZugang['hoereZeilen']; wiedergabeRev?: ProjZugang['wiedergabeRev']; beiSchliessen?: ProjZugang['beiSchliessen'] };
  /** The source of the current request (default andreas). */
  quelle?: () => Quelle;
  /** COMPARE: the bar clock and the core scheduler (sound_bar.ts). Without it COMPARE is refused (vergleich_steht). */
  takt?: TaktZugang;
  /** True while Stop Cypher is set: a COMPARE that Cypher started ends at its next bar. */
  kiGestoppt?: () => boolean;
  /** Throws ki_gestoppt when Cypher may not write (checked before a round starts and before listening). */
  pruefeSchreiben?: () => void;
  /** The audibility D of a place against A (default hoerDiff; tests inject). */
  unterschied?: (a: Messung, v: Messung) => number;
  /** One round per server: ends the sound round (areas/proj/runden.ts); called without waiting when a round starts. */
  andereEnde?: () => Promise<unknown>;
  /** Pushes an event to the pages ({a, f}); the window opens on the start event and closes on the end event. */
  verteile?: (e: Record<string, unknown>) => void;
  /** Waits (default setTimeout); used between the retries of a busy output lock. */
  warte?: (ms: number) => Promise<void>;
  /** Timer of the idle end and of the dead man (default setTimeout / clearTimeout, unref'd). */
  setzeTimer?: (f: () => void, ms: number) => unknown;
  loescheTimer?: (h: unknown) => void;
  leerlaufMs?: number;
  log?: (z: Record<string, unknown>) => void;
}

/** A busy output lock is retried this often, this far apart. */
// 70 x 300 ms = 21 s: a render of the round that was replaced (up to ten short renders) may still hold the analysis lock.
export const MIX_BESCHAEFTIGT_VERSUCHE = 70, MIX_BESCHAEFTIGT_MS = 300;
/** A round that got no request for this long ends itself. */
export const MIX_LEERLAUF_MS = 15 * 60_000;
const ABBRUCH = Symbol('round dropped');
const STILL_T = { stumm: true } as Teilmessung;
const STILL: Messung = { m: merkmale(STILL_T), bild: bildVon(STILL_T) };

const fehl = (grund: string, text: string): never => { throw new AusgabeFehler(grund, text); };
const faderDb = (p: Projekt): number => p.master?.fader_db ?? 0;
const masterLane = (p: Projekt): boolean => (p.master?.automation ?? []).some((l) => l.ziel === 'fader');

interface Runde {
  nr: number; slug: string; rev: number; von: number; bis: number; grund: string | null;
  /** The project as the round started: place A as the project has it. */
  a: Projekt;
  /** Place models by place index (A, B, C, D); null = refused. The union itself is only loaded, never stored. */
  modelle: (Projekt | null)[];
  /** The command list of every candidate (index = place index - 1), as the caller sent it. */
  befehle: Record<string, unknown>[][];
  u: Projekt; strukturNeu: boolean;
  /** The instrument variants of every candidate (index = place index - 1): the track of A and its variant strip in the union. */
  varianten: { von: string; nach: string }[][];
  zustand: RundeZustand; fehler?: string; text?: string;
  plaetze: MixPlatz[]; aktiv: PlatzName;
  /** The model the core rows hold right now (null = unknown after a partly written switch), and the level match gain (dB) added to the master fader row. */
  aktivModell: Projekt | null; gain: number;
  /** The stale round was cleaned up (rows back, stored playback again); it accepts only `ende` from then on. */
  aufgeraeumt: boolean;
  /** The union was loaded into the core and `wiedergabe_rev` of the project at that time. */
  geladen: boolean; wiedergabeRev: number | null;
  lauf: Promise<void>;
  /** COMPARE: `marke` counts every start and end (a part that answers under an old mark is stale), `letztesAb` is the last bar line used. */
  vergleich: { an: boolean; platz: PlatzName | null; abBeat: number | null; marke: number; letztesAb: number; quelle: Quelle };
}

export class MixRunde {
  private readonly a: MixRundeAbhaengig;
  private r: Runde | null = null;
  private nummer = 0;
  private leerlauf: unknown = null;
  private totmannTimer: unknown = null;
  private kette: Promise<void> = Promise.resolve();

  constructor(a: MixRundeAbhaengig) {
    this.a = a;
    // a project that closes or is replaced ends the round without writing anything (the core rows go with the playback of the next project)
    a.zugang.beiSchliessen?.(() => {
      const r = this.r;
      this.r = null; this.stoppeLeerlauf(); this.stoppeTotmann();
      if (r?.vergleich.an) { r.vergleich.marke++; r.vergleich.an = false; void this.bricheAb(); }
    });
  }

  private quelle(): Quelle { return this.a.quelle?.() ?? 'andreas'; }
  private warte(ms: number): Promise<void> { return this.a.warte ? this.a.warte(ms) : new Promise((ok) => { setTimeout(ok, ms); }); }
  private timer(f: () => void, ms: number): unknown {
    const h = this.a.setzeTimer ? this.a.setzeTimer(f, ms) : setTimeout(f, ms);
    if (!this.a.setzeTimer) (h as NodeJS.Timeout).unref();
    return h;
  }
  private loesche(h: unknown): void { (this.a.loescheTimer ?? ((x) => clearTimeout(x as NodeJS.Timeout)))(h); }
  private stoppeLeerlauf(): void {
    if (this.leerlauf === null) return;
    this.loesche(this.leerlauf); this.leerlauf = null;
  }
  // every request renews the idle timer: 15 minutes without one end the round as `ende` does
  private beruehre(): void {
    this.stoppeLeerlauf();
    if (!this.r) return;
    this.leerlauf = this.timer(() => { this.leerlauf = null; void this.ende(); }, this.a.leerlaufMs ?? MIX_LEERLAUF_MS);
    this.totmann();
  }
  // COMPARE needs a page that looks: without a request for VERGLEICH_TOTMANN_MS it ends as `ende` does (the round itself lives on until the idle end)
  private stoppeTotmann(): void {
    if (this.totmannTimer === null) return;
    this.loesche(this.totmannTimer); this.totmannTimer = null;
  }
  private totmann(): void {
    this.stoppeTotmann();
    const r = this.r;
    if (!r?.vergleich.an) return;
    this.totmannTimer = this.timer(() => {
      this.totmannTimer = null;
      if (this.r === r && r.vergleich.an) void this.beendeVergleich(r, true);
    }, VERGLEICH_TOTMANN_MS);
  }

  /** Resolves when the background run of the current round has ended (tests and callers that want the final state). */
  async warteFertig(): Promise<void> { await this.r?.lauf; }

  // --- the open project ---------------------------------------------------------------------------------------------------------------------
  // stale: another project is open, or its revision is not the one the round was measured on
  private veraltet(r: Runde): boolean {
    const o = this.a.zugang.offen();
    return !o || o.slug !== r.slug || o.projekt.rev !== r.rev;
  }

  // A round that has become stale is cleaned up at once, once, in the write chain: COMPARE ends, the rows go back to the values of the current project
  // (and pm/fader), the stored playback comes back when the core still plays the union, place A is the active one. The state stays `veraltet`.
  // Returns whether the round is stale.
  private pruefe(r: Runde): boolean {
    if (this.r !== r) return false;
    if (!this.veraltet(r) && r.zustand !== 'veraltet') return false;
    if (r.aufgeraeumt) return true;
    r.aufgeraeumt = true;
    if (r.zustand !== 'fehler') r.zustand = 'veraltet';
    const war = r.vergleich.an;
    r.vergleich.marke++; r.vergleich.an = false; r.vergleich.platz = null; r.vergleich.abBeat = null;
    this.stoppeTotmann();
    void this.inKette(async () => {
      if (war) await this.bricheAb();
      if (this.r !== r) return;   // the round ended meanwhile: `ende` cleans up
      await this.rueckschreiben(r, true);
      r.aktiv = 'A';
    });
    return true;
  }

  // --- request checks -----------------------------------------------------------------------------------------------------------------------
  private lies(d: Record<string, unknown>, erlaubt: readonly string[]): void {
    for (const k of Object.keys(d)) if (!erlaubt.includes(k)) fehl('argument_ungueltig', `unknown field ${k}`);
    if (d.runde !== undefined && !Number.isInteger(d.runde)) fehl('argument_ungueltig', 'runde: a whole number is required');
  }
  private aktuell(d: Record<string, unknown>): Runde {
    const r = this.r ?? fehl('keine_runde', 'no round is running; start one first');
    if (d.runde !== undefined && d.runde !== r.nr) fehl('runde_veraltet', `round ${String(d.runde)} is over; the current round is ${r.nr}`);
    return r;
  }
  private frisch(r: Runde): void {
    if (this.pruefe(r) || r.zustand === 'veraltet') fehl('runde_veraltet', 'the project changed since this round was measured; start a new round');
  }

  // --- the write chain ----------------------------------------------------------------------------------------------------------------------
  // Every write to the core runs in one chain, in the order of the calls: a listen that is still on its way is finished before the next listen, a
  // restart or the end of the round, so no row stays behind when two of them cross. One chain for the server: the next round starts behind the cleanup.
  private inKette<T>(f: () => Promise<T>): Promise<T> {
    const p = this.kette.then(f, f);
    this.kette = p.then(() => undefined, () => undefined);
    return p;
  }

  // The rows of a switch from model `von` to model `nach` with the level match `gain`: the differing rows, then pm/fader (the fader of `nach` plus the
  // gain) when the gain, or the fader, differs from what the core holds now. The own row replaces the one of platzZeilen.
  // With `von` null (what the core holds is unknown) every row any place of the round can have left behind is written: the rows of `nach` against
  // each place model and against A, and pm/fader.
  private zeilenZu(r: Runde, von: Projekt | null, nach: Projekt, gain: number): ReglerAenderung[] {
    const z: ReglerAenderung[] = [];
    if (von) z.push(...platzZeilen(von, nach).filter((x) => x.pfad !== 'pm/fader'));
    else {
      const gesehen = new Set<string>();
      for (const m of [...r.modelle, r.a]) {
        if (!m) continue;
        for (const x of platzZeilen(m, nach)) if (x.pfad !== 'pm/fader' && !gesehen.has(x.pfad)) { gesehen.add(x.pfad); z.push(x); }
      }
    }
    if (!von || gain !== r.gain || faderDb(von) !== faderDb(nach)) {
      z.push({ pfad: 'pm/fader', wert: Math.round(Math.min(FADER_MAX, Math.max(FADER_MIN, faderDb(nach) + gain)) * 1e6) / 1e6 });
    }
    return z;
  }
  private modellVon(r: Runde, platz: PlatzName): Projekt | null { return r.modelle[PLAETZE.indexOf(platz)] ?? null; }
  private platzVon(r: Runde, platz: PlatzName): MixPlatz | undefined { return r.plaetze.find((p) => p.platz === platz); }

  // --- the state ----------------------------------------------------------------------------------------------------------------------------
  private baueLage(r: Runde): MixLage {
    const zustand = r.zustand === 'fehler' ? 'fehler' : r.zustand === 'veraltet' || this.veraltet(r) ? 'veraltet' : r.zustand;
    return {
      runde: r.nr, rev: r.rev, zustand, grund: r.grund, von_beat: r.von, bis_beat: r.bis, aktiv: r.aktiv, plaetze: r.plaetze,
      vergleich: { an: r.vergleich.an, platz: r.vergleich.platz, klingt: r.aktiv, ab_beat: r.vergleich.abBeat },
      ...(r.fehler ? { fehler: r.fehler, text: r.text } : {}),
    };
  }

  /** The state of the round; keine_runde (404) without one. */
  lage(): MixLage {
    const r = this.r ?? fehl('keine_runde', 'no round is running; start one first');
    if (!this.pruefe(r)) this.beruehre();   // a stale round only waits for its end: a read does not renew the idle timer
    return this.baueLage(r);
  }

  // --- start --------------------------------------------------------------------------------------------------------------------------------
  private liesKandidaten(d: Record<string, unknown>): { text: string; befehle: Record<string, unknown>[] }[] {
    this.lies(d, ['kandidaten', 'grund']);
    if (d.grund !== undefined && typeof d.grund !== 'string') fehl('argument_ungueltig', 'the field grund must be a text');
    if (!Array.isArray(d.kandidaten) || d.kandidaten.length === 0) fehl('kandidaten_leer', 'kandidaten: at least one candidate is required');
    const k = d.kandidaten as unknown[];
    if (k.length > MIX_KANDIDATEN_MAX) fehl('argument_ungueltig', `kandidaten: at most ${MIX_KANDIDATEN_MAX} candidates are allowed`);
    return k.map((x, i) => {
      const c = x as Record<string, unknown> | null;
      if (!c || typeof c !== 'object' || Array.isArray(c)) return fehl('argument_ungueltig', `kandidaten[${i}]: an object is required`);
      for (const f of Object.keys(c)) if (f !== 'text' && f !== 'befehle') fehl('argument_ungueltig', `kandidaten[${i}]: unknown field ${f}`);
      if (typeof c.text !== 'string' || c.text === '' || c.text.length > MIX_TEXT_MAX) {
        fehl('argument_ungueltig', `kandidaten[${i}].text: a text of 1 to ${MIX_TEXT_MAX} characters is required`);
      }
      const b = c.befehle;
      if (!Array.isArray(b) || b.length < 1 || b.length > MIX_BEFEHLE_MAX) {
        fehl('argument_ungueltig', `kandidaten[${i}].befehle: 1 to ${MIX_BEFEHLE_MAX} commands are required`);
      }
      if ((b as unknown[]).some((e) => !e || typeof e !== 'object' || Array.isArray(e))) {
        fehl('argument_ungueltig', `kandidaten[${i}].befehle: objects are required`);
      }
      return { text: c.text, befehle: structuredClone(b) as Record<string, unknown>[] };
    });
  }

  /** Starts a round (replacing a running one) and answers its state at once; loading and measuring continue in the background. */
  starte(d: Record<string, unknown>): MixLage {
    const liste = this.liesKandidaten(d);
    this.a.pruefeSchreiben?.();
    const o = this.a.zugang.offen() ?? fehl('kein_projekt', 'no project is open');
    if (brauchtEchtzeit(o.projekt)) fehl('host_insert_echtzeit', 'a plugin stage is active; the analysis renders offline and cannot capture it');
    const probe = this.a.zugang.probe ?? fehl('kein_kernstand', 'there is no access to the reducer that could check the candidates');
    void this.a.andereEnde?.();
    const a = o.projekt;
    const roh: KandidatRoh[] = liste.map((c) => {
      try { return { ok: true, p: probe(c.befehle), befehle: c.befehle }; } catch (e) {
        const g = (e as { grund?: unknown })?.grund;
        if (typeof g !== 'string') throw e;
        const index = (e as { index?: number }).index ?? null;
        const ablehnung: MixAblehnung = { grund: 'befehl_fehler', text: `${g}: ${(e as Error).message}`, befehl_index: index };
        return { ok: false, ablehnung };
      }
    });
    const un: UnionErgebnis = baueUnion(a, roh, probe);
    // the old round goes first: its rows are cleaned up behind the write chain (no reload when this round loads its own union right after)
    const alt = this.r;
    this.r = null;
    if (alt) void this.beende(alt, !un.strukturNeu);
    const loop = a.loop;
    const von = loop.an ? loop.von_beat : 0, bis = loop.an ? Math.min(loop.bis_beat, von + MAX_BEATS) : MAX_BEATS;
    const plaetze: MixPlatz[] = [leererPlatz('A', 'current mix'), ...liste.map((c, i): MixPlatz => {
      const abl = un.ablehnungen[i];
      return { ...leererPlatz(PLAETZE[i + 1], c.text), ...(abl ? { gemessen: true, abgelehnt: abl } : {}) };
    })];
    const r: Runde = {
      nr: ++this.nummer, slug: o.slug, rev: a.rev, von, bis, grund: typeof d.grund === 'string' ? d.grund : null, a, modelle: un.modelle,
      befehle: liste.map((c) => c.befehle), u: un.u, strukturNeu: un.strukturNeu, varianten: un.varianten, zustand: 'misst', plaetze, aktiv: 'A',
      aktivModell: un.modelle[0] as Projekt, gain: 0, aufgeraeumt: false, geladen: false, wiedergabeRev: null, lauf: Promise.resolve(),
      vergleich: { an: false, platz: null, abBeat: null, marke: 0, letztesAb: -Infinity, quelle: this.quelle() },
    };
    this.r = r;
    this.a.verteile?.({ a: 'mix_runde', f: { runde: r.nr, zustand: r.zustand } });
    const laden = this.laden(r);
    r.lauf = laden.then((ok) => (ok ? this.lauf(r) : undefined));
    this.beruehre();
    return this.baueLage(r);
  }

  // Loads the union into the core and writes the rows of the new stages and returns (all off) behind it. A failure ends the round with `nicht_geladen`.
  private laden(r: Runde): Promise<boolean> {
    if (!r.strukturNeu) return Promise.resolve(true);
    return this.inKette(async () => {
      if (this.r !== r) return false;
      try {
        const z = this.a.zugang;
        if (!z.ladeUnion || !z.hoereZeilen) throw new Error('there is no connection to the core');
        const zeilen = platzZeilen(r.a, r.u);
        await z.ladeUnion(structuredClone(r.u), 'andreas');
        r.geladen = true; r.wiedergabeRev = z.wiedergabeRev?.() ?? null;
        if (zeilen.length) await z.hoereZeilen(zeilen, 'andreas');
        return true;
      } catch (e) {
        if (this.r === r) { r.zustand = 'fehler'; r.fehler = 'nicht_geladen'; r.text = 'the candidates could not be loaded into the core'; }
        this.a.log?.({ typ: 'proj_mix_runde_laden_fehler', fehler: (e as Error).message });
        return false;
      }
    });
  }

  // --- the background run -------------------------------------------------------------------------------------------------------------------
  private async lauf(r: Runde): Promise<void> {
    try { await this.messe(r); } catch (e) {
      if (e === ABBRUCH || this.r !== r) return;
      const x = alsAntwort(e).body;
      r.zustand = 'fehler'; r.fehler = x.fehler; r.text = x.text;
      this.a.log?.({ typ: 'proj_mix_runde_fehler', grund: x.fehler, detail: x.detail });
    }
  }

  // one render of A and every allowed place; a busy output lock is retried
  private async rendere(r: Runde, modelle: Projekt[], streifen: (StreifenId | null)[], streifenA: (StreifenId | null)[])
    : Promise<Awaited<ReturnType<MixRundeAbhaengig['render']>>> {
    const mit = streifen.some((x) => x !== null);
    for (let i = 0; ; i++) {
      try {
        return await (mit ? this.a.render(modelle, r.von, r.bis, streifen, streifenA) : this.a.render(modelle, r.von, r.bis));
      } catch (e) {
        if ((e as { grund?: unknown })?.grund !== 'beschaeftigt' || i >= MIX_BESCHAEFTIGT_VERSUCHE) throw e;
        await this.warte(MIX_BESCHAEFTIGT_MS);
        if (this.r !== r) throw ABBRUCH;
      }
    }
  }

  private async messe(r: Runde): Promise<void> {
    const erlaubt = r.modelle.map((m, i) => (m ? i : -1)).filter((i) => i >= 0);   // place indices, A first
    // the strip each allowed candidate touches alone (null: none or more than one); A has none of its own. Compared against the union model of A, not
    // the project: the union carries the stages of the other candidates (off), which would count as a second touched strip
    // (an instrument variant pairs the track of A with its variant strip: A's strip is measured in A, the variant's in the place)
    const paare = erlaubt.map((i) => (i === 0 ? null : streifenPaar(r.modelle[0] as Projekt, r.modelle[i] as Projekt, r.varianten[i - 1] ?? [])));
    const streifenWahl = paare.map((x) => x?.neu ?? null);
    const res = await this.rendere(r, erlaubt.map((i) => r.modelle[i] as Projekt), streifenWahl, paare.map((x) => x?.alt ?? null));
    // checked again after the render: the round may have ended, gone stale (an event) or failed meanwhile; none of that is overwritten
    if (this.r !== r || r.zustand !== 'misst') return;
    if (res.slug !== r.slug || res.rev !== r.rev) { r.zustand = 'veraltet'; this.pruefe(r); return; }
    if (this.pruefe(r)) return;
    const a = res.master[0];
    if (!a) { r.zustand = 'fehler'; r.fehler = 'projekt_still'; r.text = 'the project is silent in the measured range'; return; }
    const unterschied = this.a.unterschied ?? ((x: Messung, y: Messung) => hoerDiff(x, y).d);
    const vergeben = new Set<string>(['current']);
    const hwA = res.hinweisWerte?.[0] ?? null;
    r.plaetze[0] = { ...r.plaetze[0], wort: 'current', gemessen: true, merkmale: a.m, hinweise: hwA ? hinweiseVon(hwA) : [] };
    erlaubt.forEach((i, k) => {
      if (i === 0) return;
      const x = res.master[k] ?? STILL, still = res.master[k] === null, p = r.plaetze[i], modell = r.modelle[i] as Projekt;
      const w = wirkung(a.m, x.m), masterWort = still ? null : wortFrei(w.e, vergeben);
      if (masterWort !== null) vergeben.add(masterWort);
      const staerke = still ? 0 : unterschied(a, x);
      const pegel = Math.round((x.m.pegel - a.m.pegel) * 10) / 10, lane = masterLane(modell);
      // the strip measure (slice 2): the strip of this candidate in A and in the candidate; no measure when A's strip is missing or silent
      const wahl = streifenWahl[k], sa = res.streifenA?.[k] ?? null, sx = res.streifen[k] ?? null;
      let streifen: MixStreifen | undefined;
      if (wahl && sa) {
        const xs = sx ?? STILL, ws = wirkung(sa.m, xs.m), wortS = sx === null ? null : wortFrei(ws.e, new Set());
        const name = (modell.spuren.find((y) => y.id === wahl.id) ?? (modell.gruppen ?? []).find((y) => y.id === wahl.id)
          ?? (modell.returns ?? []).find((y) => y.id === wahl.id))?.name ?? wahl.id;
        streifen = { art: wahl.art, id: wahl.id, name, staerke: sx === null ? 0 : unterschied(sa, sx), wort: wortS ?? '',
          pegel_db: Math.round((xs.m.pegel - sa.m.pegel) * 10) / 10 };
      }
      let wort = platzWort(masterWort ?? '', streifen), hoer = hoerbar({ staerke, pegel_db: pegel }, streifen);
      // a note variant: the notes that differ in the measured range decide; the note word leads the spectral word, the strip measure stays
      const varianten = r.varianten[i - 1] ?? [], nz = notenPlatz(r.modelle[0] as Projekt, modell, varianten, r.von, r.bis);
      const geraetAnders = varianten.some((v) => !isDeepStrictEqual(r.modelle[0]?.spuren.find((s) => s.id === v.von)?.geraet,
        modell.spuren.find((s) => s.id === v.nach)?.geraet));
      if (nz) { if (nz.geaendert > 0) { wort = nz.wort; hoer = true; } else if (!geraetAnders) hoer = false; }
      const hw = res.hinweisWerte?.[k] ?? null;
      r.plaetze[i] = { ...p, wort, staerke, hoerbar: hoer, pegel_db: pegel,
        ausgleich_db: lane ? 0 : ausgleichDb(pegel, faderDb(modell)), gemessen: true, merkmale: x.m,
        hinweise: [...(hw ? hinweiseVon(hw) : []), ...(lane ? ['pegel_ungeglichen'] : []), ...(nz && nz.geaendert === 0 ? ['noten_ausserhalb'] : [])],
        ...(streifen ? { streifen } : {}), ...(nz ? { noten: nz } : {}) };
    });
    const messungen = r.plaetze.map((_, i) => { const k = erlaubt.indexOf(i); return k < 0 ? null : res.master[k]; });
    // "sounds like": only practically identical masters, in timbre and in level (the hearing measure is level-matched and diluted in the sum)
    const naehe = (x: Messung, y: Messung): number => Math.max(unterschied(x, y) / MIX_GLEICH_D, Math.abs(x.m.pegel - y.m.pegel) / MIX_GLEICH_PEGEL_DB);
    const gleich = gleichWie(messungen, naehe, 1);
    gleich.forEach((g, i) => { if (g) r.plaetze[i] = { ...r.plaetze[i], gleich_wie: g }; });
    r.zustand = 'fertig';
  }

  // --- COMPARE ------------------------------------------------------------------------------------------------------------------------------
  private async bricheAb(): Promise<void> {
    try { await this.a.takt?.abbruch(MIX_VERGLEICH_PLAN, 'andreas'); } catch (e) {
      this.a.log?.({ typ: 'proj_mix_vergleich_abbruch_fehler', fehler: (e as Error).message });
    }
  }
  // Puts the core back to place A: the rows from the sounding model to U_A and the fader row. Never throws; nothing when the round is gone (`ende` cleans up).
  private setzeZurueck(r: Runde): Promise<void> {
    return this.inKette(async () => {
      const h = this.a.zugang.hoereZeilen, ziel = r.modelle[0];
      if (this.r !== r || r.aufgeraeumt) return;
      if (!h || !ziel || (r.aktiv === 'A' && r.gain === 0 && r.aktivModell)) { r.aktiv = 'A'; return; }
      try {
        const z = this.zeilenZu(r, r.aktivModell, ziel, 0);
        if (z.length) await h(z, 'andreas');
        r.aktivModell = ziel; r.gain = 0; r.aktiv = 'A';
      } catch (e) {
        r.aktivModell = null;   // some rows may be written: the next switch writes everything
        this.a.log?.({ typ: 'proj_mix_runde_zurueck_fehler', fehler: (e as Error).message });
      }
    });
  }
  // Ends COMPARE: the mark moves on (a part that answers later is stale), the scheduled plan is ended in the core first, then, with `zuruecksetzen`, place A
  // sounds again. PICK passes false. Never throws.
  private beendeVergleich(r: Runde, zuruecksetzen: boolean): Promise<void> {
    const v = r.vergleich, war = v.an;
    v.marke++; v.an = false; v.platz = null; v.abBeat = null;
    this.stoppeTotmann();
    const danach = (): Promise<void> => (zuruecksetzen ? this.setzeZurueck(r) : Promise.resolve());
    return war ? this.bricheAb().then(danach) : danach();
  }
  // One part per bar: the side that does not sound is scheduled for the next bar line (never twice the same one), and when its receipt says it was
  // executed the other side follows at once. A part under an old mark only updates what is known to sound.
  private async vergleichLauf(r: Runde, marke: number): Promise<void> {
    const v = r.vergleich, t = this.a.takt as TaktZugang;
    const gilt = (): boolean => this.r === r && v.marke === marke;
    try {
      while (gilt()) {
        if (v.quelle === 'cypher' && this.a.kiGestoppt?.()) break;
        const ziel = t.zielBeat(), platz = this.platzVon(r, v.platz as PlatzName);
        if (ziel === null || !platz || this.pruefe(r)) break;
        const seite = r.aktiv === platz.platz ? 'A' : platz.platz, modell = this.modellVon(r, seite);
        if (!modell) break;
        const gain = this.platzVon(r, seite)?.ausgleich_db ?? 0, ab = Math.max(ziel, v.letztesAb + t.takt());
        const zeilen = this.zeilenZu(r, r.aktivModell, modell, gain);
        v.abBeat = ab;
        const res = await t.zeilen(MIX_VERGLEICH_PLAN, v.quelle, ab, zeilen);
        if (res.ausgefuehrt) { r.aktiv = seite; r.aktivModell = modell; r.gain = gain; v.letztesAb = Math.max(v.letztesAb, ab); }
        if (!gilt()) return;
        if (!res.ausgefuehrt) break;
      }
    } catch (e) {
      if (gilt()) r.aktivModell = null;   // a part may be half written
      this.a.log?.({ typ: 'proj_mix_vergleich_fehler', fehler: (e as Error).message });
    }
    if (gilt()) await this.beendeVergleich(r, true);
  }
  // Starts COMPARE on a place B to D, or moves it to another place; runs inside the write chain, so after every listen that was on its way.
  private async starteVergleich(r: Runde, platz: PlatzName, quelle: Quelle): Promise<MixLage> {
    const v = r.vergleich;
    if (v.an) { v.marke++; await this.bricheAb(); }
    if (this.r !== r) fehl('runde_veraltet', 'the round ended while COMPARE was set up');
    v.an = true; v.platz = platz; v.quelle = quelle; v.abBeat = null;
    const marke = ++v.marke;
    this.totmann();
    void this.vergleichLauf(r, marke);
    return this.baueLage(r);
  }

  /** Transport events from the core: COMPARE ends when the transport stops; a new core forgets the union (nothing is written to it any more). */
  ereignis(adresse: string, f: Record<string, unknown>): void {
    const r = this.r;
    if (!r) return;
    if (adresse === '/e/neustart') {
      r.geladen = false; r.zustand = 'veraltet'; r.aktiv = 'A'; r.aktivModell = r.a; r.gain = 0;
      r.aufgeraeumt = true;   // the new core holds nothing of the round
      if (r.vergleich.an) void this.beendeVergleich(r, false);
      return;
    }
    if (this.pruefe(r)) return;
    if (r.vergleich.an && adresse === '/zustand/arr' && Number(f.status) !== 2) void this.beendeVergleich(r, true);
  }

  /** Switches the playing mix to a place (the project is not written). With `vergleich: true` (places B to D) the server alternates A and the place on
   *  every bar line instead; any other listen ends COMPARE. */
  async hoere(d: Record<string, unknown>): Promise<MixLage> {
    this.lies(d, ['platz', 'runde', 'vergleich']);
    if (!istPlatz(d.platz)) fehl('argument_ungueltig', 'platz: A, B, C or D is required');
    if (d.vergleich !== undefined && typeof d.vergleich !== 'boolean') fehl('argument_ungueltig', 'vergleich: true or false is required');
    this.a.pruefeSchreiben?.();
    const r = this.aktuell(d);
    this.frisch(r);
    this.beruehre();
    const platz = d.platz, p = this.platzVon(r, platz) ?? fehl('platz_leer', `place ${platz} has no candidate`);
    if (p.abgelehnt) fehl('platz_abgelehnt', `${p.abgelehnt.grund}: ${p.abgelehnt.text}`);
    const modell = this.modellVon(r, platz) ?? fehl('platz_leer', `place ${platz} has no model`);
    const quelle = this.quelle(), vergleich = d.vergleich === true && platz !== 'A';
    if (vergleich && (!this.a.takt || this.a.takt.zielBeat() === null)) fehl('vergleich_steht', 'COMPARE needs a running transport and the clock of the core');
    const h = this.a.zugang.hoereZeilen ?? fehl('kein_kernstand', 'there is no connection to the core that could switch the mix');
    if (r.fehler === 'nicht_geladen') fehl('kein_kernstand', 'the candidates are not loaded into the core');
    return this.inKette(async () => {
      // checked again when its turn comes: the round may have ended while an earlier write was on its way
      if (this.r !== r) fehl('runde_veraltet', 'the round ended while the mix was switched');
      this.frisch(r);
      if (r.fehler === 'nicht_geladen') fehl('kein_kernstand', 'the candidates are not loaded into the core');
      if (vergleich) return this.starteVergleich(r, platz, quelle);
      if (r.vergleich.an) await this.beendeVergleich(r, false);   // abort only: the write below sets what sounds
      const gain = this.platzVon(r, platz)?.ausgleich_db ?? 0, zeilen = this.zeilenZu(r, r.aktivModell, modell, gain);
      try { if (zeilen.length) await h(zeilen, quelle); } catch (e) {
        r.aktivModell = null;   // packets may be written: the next switch writes all rows
        throw e;
      }
      r.aktivModell = modell; r.gain = gain; r.aktiv = platz;
      return this.baueLage(r);
    });
  }

  /** The plan of a pick (place B to D): the command list of the candidate, verbatim, for POST /proj/aendern. Nothing is written. */
  async waehle(d: Record<string, unknown>): Promise<MixPlan> {
    this.lies(d, ['platz', 'runde']);
    if (!istPlatz(d.platz) || d.platz === 'A') fehl('argument_ungueltig', 'platz: B, C or D is required');
    const r = this.aktuell(d);
    this.frisch(r);
    this.beruehre();
    const p = this.platzVon(r, d.platz) ?? fehl('platz_leer', `place ${d.platz} has no candidate`);
    if (p.abgelehnt) fehl('platz_abgelehnt', `${p.abgelehnt.grund}: ${p.abgelehnt.text}`);
    if (r.vergleich.an) await this.beendeVergleich(r, false);   // COMPARE ends with the abort only; the project write follows
    const o = this.a.zugang.offen();
    return { weg: 'proj', rev: o?.projekt.rev ?? r.rev, label: `Find mix: ${p.text}`, befehle: structuredClone(r.befehle[PLAETZE.indexOf(d.platz) - 1]) };
  }

  // The cleanup of a round that is dropped (this.r is already another round or null): COMPARE aborted, then in the write chain: the stored playback
  // again when the round loaded the union and the project did not write a playback since (a structural pick did) and the caller does not load another
  // union right away, then the rows from the sounding model to the open project, and its master fader, while the open project is the round's. Never throws.
  private beende(r: Runde, neuLaden: boolean): Promise<void> {
    const war = r.vergleich.an;
    r.vergleich.marke++; r.vergleich.an = false; r.vergleich.platz = null; r.vergleich.abBeat = null;
    this.stoppeTotmann();
    return this.inKette(async () => {
      if (war) await this.bricheAb();
      await this.rueckschreiben(r, neuLaden);
    });
  }

  // The stored playback again when the round loaded the union, the project did not write a playback since (a structural pick did) and `neuLaden`; then the
  // rows from the sounding model (or all rows when it is unknown) to the open project, with its master fader, while the open project is the round's. Both
  // steps are independent: a reload that fails (a lock, a refusal; the load is then owed, see ladeUnion) does not keep the rows from going back. Never throws.
  private async rueckschreiben(r: Runde, neuLaden: boolean): Promise<void> {
    const z = this.a.zugang;
    if (r.geladen && neuLaden && z.ladeUnion && z.wiedergabeRev?.() === r.wiedergabeRev) {
      r.geladen = false;
      try { await z.ladeUnion(null, 'andreas'); } catch (e) { this.a.log?.({ typ: 'proj_mix_runde_ende_fehler', fehler: (e as Error).message }); }
    }
    try {
      const o = z.offen();
      if (o && o.slug === r.slug && z.hoereZeilen) {
        const zeilen = this.zeilenZu(r, r.aktivModell, o.projekt, 0);
        if (zeilen.length) await z.hoereZeilen(zeilen, 'andreas');
        r.aktivModell = o.projekt; r.gain = 0;
      }
    } catch (e) {
      r.aktivModell = null;
      this.a.log?.({ typ: 'proj_mix_runde_ende_fehler', fehler: (e as Error).message });
    }
  }

  /** Ends the round: COMPARE is aborted, the mix is put back to the project (PD8), the round is dropped. Always answers. */
  async ende(): Promise<{ ok: true }> {
    const r = this.r;
    this.r = null;
    this.stoppeLeerlauf();
    if (r) {
      const fertig = this.beende(r, true);
      this.a.verteile?.({ a: 'mix_runde', f: { runde: r.nr, zustand: 'ende' } });
      await fertig;
    }
    return { ok: true };
  }
}

function leererPlatz(platz: PlatzName, text: string): MixPlatz {
  return { platz, text, wort: '', staerke: 0, hoerbar: false, pegel_db: 0, ausgleich_db: 0, gemessen: false, merkmale: null, hinweise: [] };
}
