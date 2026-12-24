// Set journal (set to project, slice 1): while a set recording (REC MIX, areas/mitschnitt/area.ts) runs, every change of the live set is written as one
// JSON line to <recording stem>.set.jsonl beside the WAV. The journal is dumb and raw: a head with the state at the start, then one line per change,
// each with its kern beat (the master clock of the core, the same axis as /e/regler.beat, status.json.ab_beat and the machine history). All meaning is
// decided later by project/set_project.ts, so a journal written today can be read by later slices.
//
// Lines (`art`): kopf (first line), muster, regler, graph, klang, tempo, ansage, fx, deck, zelle, neustart, weiter, voll, ende (last line).
// The loop player (plan L-P7): the head carries its tracks with their strip values and what plays at the start; every change of /zustand/zelle writes one
// `zelle` line with the landing beat (not the time of the report) and the content of the cell at the launch (a cell may be replaced while the set runs).
// Patterns come from the polled status.json of each stream folder (every writer is caught, and ab_beat is the true landing beat); controls come raw
// from /e/regler, thinned to one line per 20 ms of kern time per path while it moves (the last value of a gesture is always kept).
import fs from 'node:fs';
import type { Bereich, BereichKontext } from '../../http/router.ts';
import { leseMusterStand, leseVersatz } from '../../../generator/src/pattern_state.mjs';

export const JOURNAL_VERSION = 1;
export const REGLER_SCHRITT_MS = 20;       // at most one line per path per 20 ms of kern time while it moves
// Past this, no more regler lines (one `voll` line says so). A whole night of dense rides: 12 hours at 200 lines a second (ten rows riding at the 20 Hz
// the kern reports). The lines go to disk with every flush, none stay in memory; a full journal is about 1.2 GB beside some 16 GB of WAV.
export const REGLER_ZEILEN_MAX = 12 * 3600 * 200;
export const REPLAY_MS = 2000;             // after a hello of the kern its reports are the replay of known controls, not moves

export interface SetUhr { beat: number; bpm: number; sample: number }
export interface KopfStand {
  taktart?: [number, number];
  live?: { slug: string; rev: number } | null;
  graphen?: Record<string, string>;
  regler?: Record<string, number>;
  wirt?: Record<string, unknown>;
  kit?: { name: string } | null;
  maschinen?: unknown[];
  player?: PlayerKopf;
}
/** What a cell held when it was launched: the fields of the model cell without its id and colour. */
export interface ZellInhalt {
  name: string; art: 'loop' | 'einmal'; sha256: string; pfad_hinweis: string; beats?: number; bpm?: number; gain_db: number;
  transponieren?: number; rueckwaerts?: true; blende?: true; scheiben?: { grenzen: number[]; folge: number[] }; keylock?: false;
  huellen?: { ziel: string; punkte: { beat: number; wert: number; form?: 'linear' | 's' | 'sprung' }[] }[];
}
export interface PlayerSpurKopf {
  track: number; spur_id: string; nr: number; name: string; fader_db: number; pan: number; mute: boolean; filter: number;
  eq: Record<string, number>; kill: Record<string, boolean>; fx: Record<string, boolean>;
  sends: { id: string; nr: number; art: 'hall' | 'delay'; db: number }[];
  spielt?: Spielt | null;   // what plays when the recording starts (written by the journal, not by the server)
}
export interface PlayerKopf { gruppe_id: string; tracks: PlayerSpurKopf[] }
export interface Spielt { zelle: number; ab_beat: number; versatz_beats: number; inhalt: ZellInhalt | null; verwaist?: true }
export interface SetBuchDeps {
  uhr(): SetUhr | null;
  jetztMs(): number;
  stroeme(): number[];
  musterOrdner(strom: number): string;
  kopfStand(): KopfStand;
  /** The content of cell `n` of a player track of the live container now; null for any other track or an empty cell. */
  zelle?(spurId: string, n: number): ZellInhalt | null;
  /** Appends text to a file; the default is fs.appendFileSync. */
  schreibe?(datei: string, text: string): void;
  zeilenMax?: number;   // the regler line cap, REGLER_ZEILEN_MAX without it
  log?(z: Record<string, unknown>): void;
}

/** <recording stem>.set.jsonl for the WAV path the recording was started under (a cut recording keeps this name). */
export const journalPfad = (wav: string): string => `${wav.replace(/\.wav$/, '')}.set.jsonl`;

type Zeile = Record<string, unknown>;
const zahl = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const runde = (x: number, n = 6): number => Math.round(x * 10 ** n) / 10 ** n;

/** The mirror of one launcher track: what sounds (spielt, null = nothing) and what waits (zelle 0 = a stop). */
interface ZellSpur { spielt: Spielt | null; wartet: { zelle: number; ab: number; inhalt: ZellInhalt | null } | null }
const GLEICH_BEAT = 1e-6;

export class SetBuch {
  private readonly d: SetBuchDeps;
  private datei: string | null = null;
  private puffer: Zeile[] = [];
  private readonly reglerWert = new Map<string, number>();          // the last value seen per path (always tracked, also while nothing is recorded)
  private readonly gedaempft = new Map<string, { beat: number; offen: Zeile | null }>();
  private readonly graphen = new Map<string, string>();
  private readonly nrVon = new Map<number, number>();
  private reglerZeilen = 0;
  private voll = false;
  private wiederholungBis: number;
  private generation: number | null = null;
  private letzterBeat = 0;
  private readonly zellen = new Map<string, ZellSpur>();   // track id -> mirror (always tracked, also while nothing is recorded)
  private spielerSpuren = new Set<string>();               // the player tracks of the recording that runs
  private readonly erstmelden = new Set<string>();         // after `weiter`: the next report of these tracks is written as it is

  constructor(d: SetBuchDeps) { this.d = d; this.wiederholungBis = d.jetztMs() + REPLAY_MS; }

  laeuft(): boolean { return this.datei !== null; }
  aktuelleDatei(): string | null { return this.datei; }

  /** The kern beat now: the clock's last beat (the clock reports every 50 ms or faster), 0 without a clock. */
  jetztBeat(): number {
    const u = this.d.uhr();
    if (u && zahl(u.beat)) this.letzterBeat = u.beat;
    return this.letzterBeat;
  }

  private stromZeile(st: number): Zeile {
    const ordner = this.d.musterOrdner(st);
    const m = leseMusterStand(ordner);
    const s = m.status as { nr?: unknown; ab_beat?: unknown; fehler?: unknown } | null;
    // `fehler: null` beside `ab_beat: null` is the first pattern of a generator that saw no clock yet: it applies from -Infinity, which JSON writes as null
    const sofort = s !== null && s !== undefined && s.fehler === null && s.ab_beat === null;
    return { strom: st, text: m.text, versatz: leseVersatz(ordner), von: m.von, bezeichnung: m.bezeichnung,
      nr: zahl(s?.nr) ? s.nr : null, ab_beat: zahl(s?.ab_beat) ? s.ab_beat : null, ...(sofort ? { sofort: true } : {}) };
  }

  private seed(): void {
    this.gedaempft.clear();
    this.nrVon.clear();
    this.reglerZeilen = 0; this.voll = false;
    for (const st of this.d.stroeme()) {
      const s = leseMusterStand(this.d.musterOrdner(st)).status as { nr?: unknown } | null;
      if (zahl(s?.nr)) this.nrVon.set(st, s.nr);
    }
  }

  /** Opens the journal of a recording: writes the head with the state at the start. */
  beginne(wav: string): void {
    this.datei = journalPfad(wav);
    this.puffer = [];
    this.seed();
    const k = this.d.kopfStand();
    this.graphen.clear();
    for (const [kanal, name] of Object.entries(k.graphen ?? {})) this.graphen.set(kanal, name);
    for (const [pfad, w] of Object.entries(k.regler ?? {})) if (zahl(w) && !this.reglerWert.has(pfad)) this.reglerWert.set(pfad, w);
    this.spielerSpuren = new Set((k.player?.tracks ?? []).map((t) => t.spur_id));
    this.erstmelden.clear();
    const player = k.player
      ? { ...k.player, tracks: k.player.tracks.map((t) => ({ ...t, spielt: this.zellen.get(t.spur_id)?.spielt ?? null })) }
      : null;
    const kopf: Zeile = { art: 'kopf', v: JOURNAL_VERSION, zeit: new Date(this.d.jetztMs()).toISOString(), datei: wav, uhr: this.d.uhr(),
      taktart: k.taktart ?? [4, 4], live: k.live ?? null, stroeme: this.d.stroeme().map((st) => this.stromZeile(st)),
      graphen: k.graphen ?? {}, regler: k.regler ?? {}, wirt: k.wirt ?? {}, kit: k.kit ?? null, maschinen: k.maschinen ?? [],
      ...(player ? { player } : {}) };
    this.puffer.push(kopf);
    this.flush();
  }

  /** The page server restarted during a recording: the journal goes on in append mode, one `weiter` line shows the gap. */
  fortsetze(wav: string): void {
    this.datei = journalPfad(wav);
    this.puffer = [];
    this.seed();
    this.graphen.clear();
    const k = this.d.kopfStand();
    for (const [kanal, name] of Object.entries(k.graphen ?? {})) this.graphen.set(kanal, name);
    // what played before the gap is unknown here: every player track reports once, and that report is written
    this.spielerSpuren = new Set((k.player?.tracks ?? []).map((t) => t.spur_id));
    this.zellen.clear();
    for (const id of this.spielerSpuren) this.erstmelden.add(id);
    this.puffer.push({ art: 'weiter', beat: this.jetztBeat(), zeit: new Date(this.d.jetztMs()).toISOString() });
    this.flush();
  }

  private zeile(z: Zeile): void { if (this.datei !== null) this.puffer.push(z); }

  /** A kern event (the hook `ereignis` of the area). Tracks the controls always, writes only while a recording runs. */
  ereignis(adresse: string, f: Record<string, unknown>): void {
    const jetzt = this.d.jetztMs();
    if (adresse === '/k/willkommen' || adresse === '/e/neustart') {
      // the kern answers every keep-alive hello; only the first one and another generation (a new kern life) are followed by a replay
      const g = Number(f.generation);
      const neu = !Number.isFinite(g) || g !== this.generation;
      if (neu) this.wiederholungBis = jetzt + REPLAY_MS;
      if (adresse === '/e/neustart' && neu && this.generation !== null) this.zellen.clear();   // the new core plays nothing
      if (adresse === '/e/neustart' && neu && this.generation !== null) this.zeile({ art: 'neustart', beat: this.jetztBeat(), generation: Number.isFinite(g) ? g : null });
      this.generation = Number.isFinite(g) ? g : null;
      return;
    }
    if (adresse === '/e/regler' && typeof f.pfad === 'string' && zahl(f.wert)) {
      const vorher = this.reglerWert.get(f.pfad);
      this.reglerWert.set(f.pfad, f.wert);
      if (vorher === f.wert || jetzt < this.wiederholungBis || this.datei === null) return;
      this.regler(f.pfad, f.wert, typeof f.halter === 'string' ? f.halter : '', zahl(f.beat) ? f.beat : this.jetztBeat());
    } else if (adresse === '/e/graph' && typeof f.kanal === 'string' && typeof f.name === 'string') {
      const vorher = this.graphen.get(f.kanal);
      // the replay of the kern after `hello` reports every channel, also the ones without a graph, as strom/N with an empty name: not a change
      if (f.name === '' && vorher === undefined) return;
      this.graphen.set(f.kanal, f.name);
      if (vorher !== f.name && this.datei !== null && jetzt >= this.wiederholungBis) this.zeile({ art: 'graph', beat: this.jetztBeat(), kanal: f.kanal, name: f.name });
    } else if (adresse === '/e/tempo' && zahl(f.bpm)) {
      this.zeile({ art: 'tempo', beat: zahl(f.ab_beat) ? f.ab_beat : this.jetztBeat(), bpm: f.bpm, dauer_beats: zahl(f.dauer_beats) ? f.dauer_beats : 0 });
    } else if (adresse === '/e/fx') {
      this.zeile({ art: 'fx', beat: this.jetztBeat(), ...f });
    } else if (adresse === '/zustand/zelle' && typeof f.spur === 'string') {
      this.zelle(f.spur, f);
    } else if (adresse === '/e/geladen') {
      this.zeile({ art: 'deck', beat: this.jetztBeat(), ...f });
    }
  }

  private zelle(spur: string, f: Record<string, unknown>): void {
    const zelle = Number(f.zelle), wartend = Number(f.wartend), ab = Number(f.ab_beat), versatz = Number(f.versatz_beats), wartAb = Number(f.wartend_ab);
    const alt = this.zellen.get(spur) ?? { spielt: null, wartet: null };
    const erstes = this.erstmelden.delete(spur);
    const gleich = (a: { zelle: number; ab: number } | null, z: number, b: number): boolean => a !== null && a.zelle === z && Math.abs(a.ab - b) < GLEICH_BEAT;
    let spielt = alt.spielt;
    let zeile: Zeile | null = null;
    if (zelle > 0) {
      const s = alt.spielt;
      if (!s || s.zelle !== zelle || Math.abs(s.ab_beat - ab) >= GLEICH_BEAT || Math.abs(s.versatz_beats - versatz) >= GLEICH_BEAT) {
        // the content taken when the start was still waiting is the audio the voice plays (the core keeps the one of the acceptance)
        const inhalt = gleich(alt.wartet, zelle, ab) ? alt.wartet!.inhalt : this.d.zelle?.(spur, zelle) ?? null;
        // verwaist and never seen waiting: the content of the model is not what the voice plays
        const fremd = Number(f.verwaist) === 1 && !gleich(alt.wartet, zelle, ab);
        spielt = { zelle, ab_beat: ab, versatz_beats: versatz, inhalt, ...(fremd ? { verwaist: true as const } : {}) };
        zeile = { art: 'zelle', beat: ab, spur_id: spur, zelle, versatz_beats: versatz, ...(inhalt ? { inhalt } : {}),
          ...(fremd ? { verwaist: true } : {}) };
      }
    } else if (alt.spielt || erstes) {
      spielt = null;
      const jetzt = this.jetztBeat();
      const stopp = alt.wartet?.zelle === 0 && alt.wartet.ab <= jetzt + 1 ? alt.wartet.ab : null;
      zeile = { art: 'zelle', beat: stopp ?? runde(jetzt), spur_id: spur, zelle: null, versatz_beats: 0, ...(stopp === null ? { geschaetzt: true } : {}) };
    }
    let wartet = alt.wartet;
    if (wartend < 0 || !Number.isFinite(wartend)) wartet = null;
    else if (!gleich(alt.wartet, wartend, wartAb)) wartet = { zelle: wartend, ab: wartAb, inhalt: wartend > 0 ? this.d.zelle?.(spur, wartend) ?? null : null };
    this.zellen.set(spur, { spielt, wartet });
    if (zeile && this.spielerSpuren.has(spur)) this.zeile(zeile);
  }

  private regler(pfad: string, wert: number, halter: string, beat: number): void {
    if (this.voll) return;
    if (this.reglerZeilen >= (this.d.zeilenMax ?? REGLER_ZEILEN_MAX)) { this.voll = true; this.zeile({ art: 'voll', beat }); return; }
    const z: Zeile = { art: 'regler', beat: runde(beat), pfad, wert, halter };
    const bpm = this.d.uhr()?.bpm;
    const ms = (b: number): number => b * 60000 / (bpm && bpm > 0 ? bpm : 120);
    const alt = this.gedaempft.get(pfad);
    if (!alt || ms(beat - alt.beat) >= REGLER_SCHRITT_MS - 0.01) {
      this.puffer.push(z); this.reglerZeilen++;
      this.gedaempft.set(pfad, { beat, offen: null });
    } else alt.offen = z;
  }

  /** Other events the routes know: klang (gruppe, klang), ansage (text), deck. The beat is the clock now. */
  vermerke(art: string, felder: Record<string, unknown>): void {
    if (this.datei === null) return;
    this.zeile({ art, beat: this.jetztBeat(), ...felder });
  }

  /** The poll body: a stream whose status.json shows another `nr` with a landing beat got a new pattern. A failed write (ab_beat null) is no event. */
  pruefeMuster(): void {
    if (this.datei === null) return;
    for (const st of this.d.stroeme()) {
      const s = this.stromZeile(st);
      const nr = s.nr as number | null;
      if (nr === null || this.nrVon.get(st) === nr) continue;
      if (s.ab_beat === null && s.sofort !== true) continue;
      this.nrVon.set(st, nr);
      this.zeile({ art: 'muster', beat: s.ab_beat ?? this.jetztBeat(), strom: st, nr, text: s.text, versatz: s.versatz, von: s.von, bezeichnung: s.bezeichnung });
    }
  }

  /** Writes the buffered lines (and the last value of every gesture that was thinned). */
  flush(): void {
    if (this.datei === null) return;
    for (const g of this.gedaempft.values()) {
      if (g.offen) { this.puffer.push(g.offen); this.reglerZeilen++; g.beat = g.offen.beat as number; g.offen = null; }
    }
    if (this.puffer.length === 0) return;
    const text = this.puffer.map((z) => JSON.stringify(z)).join('\n') + '\n';
    this.puffer = [];
    try { (this.d.schreibe ?? ((p, t) => fs.appendFileSync(p, t)))(this.datei, text); } catch (e) { this.d.log?.({ typ: 'set_buch_fehler', fehler: (e as Error).message }); }
  }

  /** The recording ended: the last lines and the end line, then nothing more is written. Returns the path of the journal (null when none was open). */
  beende(extra: Zeile = {}): string | null {
    if (this.datei === null) return null;
    this.pruefeMuster();
    this.zeile({ art: 'ende', zeit: new Date(this.d.jetztMs()).toISOString(), uhr: this.d.uhr(), ...extra });
    this.flush();
    const d = this.datei;
    this.datei = null;
    this.gedaempft.clear();
    return d;
  }
}

export interface SetBuchBereichOptionen {
  buch: SetBuch;
  /** The recording that runs now (cheap when none: the state file is absent), asked while the book is idle: after a restart of the page server it opens again. */
  aufnahme(): { datei: string } | null;
  intervallMs?: number;
}

/** The area: forwards kern events to the book and runs the 250 ms poll and flush while a recording runs. */
export function setBuchBereich(ctx: Pick<BereichKontext, 'log'>, o: SetBuchBereichOptionen): Bereich {
  const timer = setInterval(() => {
    try {
      if (!o.buch.laeuft()) return;
      o.buch.pruefeMuster();
      o.buch.flush();
    } catch (e) { ctx.log({ typ: 'set_buch_fehler', fehler: (e as Error).message }); }
  }, o.intervallMs ?? 250);
  timer.unref();
  let geprueft = 0;
  return {
    name: 'set_buch',
    routen: () => [],
    ereignis(adresse, f) {
      // after a restart of the page server during a recording the state file still names the WAV: reopen the journal (at most once per second asked)
      if (!o.buch.laeuft() && Date.now() - geprueft > 1000) {
        geprueft = Date.now();
        const a = o.aufnahme();
        if (a) o.buch.fortsetze(a.datei);
      }
      o.buch.ereignis(adresse, f);
    },
  };
}
