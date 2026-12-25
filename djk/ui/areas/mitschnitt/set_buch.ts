// Set journal (set to project, slice 1): while a set recording (REC MIX, areas/mitschnitt/area.ts) runs, every change of the live set is written as one
// JSON line to <recording stem>.set.jsonl beside the WAV. The journal is dumb and raw: a head with the state at the start, then one line per change,
// each with its kern beat (the master clock of the core, the same axis as /e/regler.beat, status.json.ab_beat and the machine history). All meaning is
// decided later by project/set_project.ts, so a journal written today can be read by later slices.
//
// Lines (`art`): kopf (first line), muster, kit (the kit of stream 1 changed), regler, graph, klang, tempo, ansage, fx, deck, zelle, neustart, weiter, voll, ende (last line), and
// uhr (the clock: tempo moved by UHR_BPM or more, at least every UHR_BEATS), maschine_wert (knob values of a groove machine, thinned like regler),
// maschine_lauf (the run entry of a place when it changes), maschine_inhalt (a machine that goes away) and marke (the human liked this).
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
export const UHR_BPM = 0.05;               // a tempo move of this much writes a clock line ...
export const UHR_BEATS = 16;               // ... and so does this many beats without one
const UHR_ABSTAND_MS = 240;                // at most 4 clock lines a second (the poll is 250 ms, a timer may fire a little early)
export const LAUF_ABSTAND_MS = 1000;       // a run entry grows with its run: at most one line a second per place, the last state always
const GLEICH_MS = 2000;                    // the same knob value again within this time is the same move (a grip and its write at rest)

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
  /** The kit stream 1 plays on now (`techno+rec`); null when the stream folder does not say. */
  kit?(): string | null;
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
/** A run entry as the launch history holds it (project/machine_history.ts); the book only compares its start and writes it. */
type LaufEintrag = { start_beat: number; life?: unknown[]; rows?: unknown[] } | null;
// what of a run is already in the file: `life` and `rows` grow (rows hold whole cells), so a line carries only what was added since the last one
type LaufStand = { text: string; ms: number; offen: { beat: number; lauf: LaufEintrag } | null; start?: number; life?: string; row?: string };
const neuSeit = (liste: unknown[], letzter: string | undefined): unknown[] => {
  for (let i = liste.length - 1; i >= 0 && letzter !== undefined; i--) if (JSON.stringify(liste[i]) === letzter) return liste.slice(i + 1);
  return liste;
};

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
  private uhrZuletzt: { beat: number; bpm: number; ms: number } | null = null;
  private kitZuletzt: string | null = null;
  private tempoZuletzt: number | null = null;
  private readonly knoepfe = new Map<string, { beat: number; wert: number; ms: number; offen: Zeile | null }>();   // track id|parameter
  private readonly laeufe = new Map<number, LaufStand>();   // per place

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
    this.uhrZuletzt = null; this.tempoZuletzt = null; this.knoepfe.clear(); this.laeufe.clear();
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
    this.kitZuletzt = k.kit?.name ?? null;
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
    for (const m of (k.maschinen ?? []) as { platz: number; lauf?: LaufEintrag }[]) if (m.lauf) this.kenneLauf(m.platz, m.lauf);
    const u = this.d.uhr();
    if (u) { this.uhrZuletzt = { beat: u.beat, bpm: u.bpm, ms: this.d.jetztMs() }; this.tempoZuletzt = u.bpm; }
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
    this.kitZuletzt = null;   // the first poll writes the kit again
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

  /** The kit of stream 1, asked by the poll: a change is a line of the journal. */
  pruefeKit(): void {
    if (this.datei === null) return;
    const name = this.d.kit?.();
    if (!name || name === this.kitZuletzt) return;
    this.kitZuletzt = name;
    this.zeile({ art: 'kit', beat: runde(this.jetztBeat()), strom: 1, name });
  }

  /** The clock line, asked by the poll: the tempo map of the set, and the tie between beats and samples. No clock, no line. */
  pruefeUhr(): void {
    if (this.datei === null) return;
    const u = this.d.uhr();
    if (!u || !zahl(u.beat) || !zahl(u.bpm) || !zahl(u.sample)) return;
    const ms = this.d.jetztMs(), z = this.uhrZuletzt;
    // the kern sends no tempo event: a change is seen here
    if (this.tempoZuletzt !== null && Math.abs(u.bpm - this.tempoZuletzt) >= UHR_BPM - 1e-9) {
      this.zeile({ art: 'tempo', beat: runde(u.beat), bpm: u.bpm, dauer_beats: 0 });
    }
    if (this.tempoZuletzt === null || Math.abs(u.bpm - this.tempoZuletzt) >= UHR_BPM - 1e-9) this.tempoZuletzt = u.bpm;
    if (z) {
      const bewegt = Math.abs(u.bpm - z.bpm) >= UHR_BPM - 1e-9 && ms - z.ms >= UHR_ABSTAND_MS;
      // a beat before the last one: the core started again
      if (!bewegt && u.beat - z.beat < UHR_BEATS && u.beat >= z.beat) return;
    }
    this.uhrZuletzt = { beat: u.beat, bpm: u.bpm, ms };
    this.zeile({ art: 'uhr', beat: runde(u.beat), bpm: u.bpm, sample: u.sample });
  }

  /** Knob values of a groove machine that the page server accepted (`spur` the track id, `nr` its unit 1..16), thinned per track and parameter. */
  maschineWert(platz: number, spur: string, nr: number, werte: Record<string, number>, bereich?: string): void {
    if (this.datei === null || this.voll) return;
    const jetzt = this.d.jetztMs(), beat = runde(this.jetztBeat()), bpm = this.d.uhr()?.bpm;
    const kopf = { art: 'maschine_wert', beat, platz, spur, nr, ...(bereich ? { bereich } : {}) };
    const sofort: Record<string, number> = {};
    for (const [param, wert] of Object.entries(werte)) {
      if (!zahl(wert)) continue;
      const key = `${bereich ?? ''}|${spur}|${param}`, alt = this.knoepfe.get(key);
      if (alt && alt.wert === wert && jetzt - alt.ms < GLEICH_MS) continue;
      if (!alt || (beat - alt.beat) * 60000 / (bpm && bpm > 0 ? bpm : 120) >= REGLER_SCHRITT_MS - 0.01) {
        sofort[param] = wert;
        this.knoepfe.set(key, { beat, wert, ms: jetzt, offen: null });
      } else {
        alt.wert = wert; alt.ms = jetzt; alt.offen = { ...kopf, werte: { [param]: wert } };
      }
    }
    if (Object.keys(sofort).length > 0) this.gezaehlt({ ...kopf, werte: sofort });
  }

  // a line under the cap of the control moves: past it one `voll` line and no more
  private gezaehlt(z: Zeile): void {
    if (this.voll) return;
    if (this.reglerZeilen >= (this.d.zeilenMax ?? REGLER_ZEILEN_MAX)) { this.voll = true; this.zeile({ art: 'voll', beat: z.beat }); return; }
    this.reglerZeilen++;
    this.zeile(z);
  }

  /** The run entry of a place as it is now (null: none left). Written by a later flush; a run that is followed by another one is written at once. */
  maschineLauf(platz: number, lauf: LaufEintrag): void {
    if (this.datei === null) return;
    const s = this.laeufe.get(platz) ?? { text: '', ms: -Infinity, offen: null };
    this.laeufe.set(platz, s);
    if (s.offen && s.offen.lauf?.start_beat !== lauf?.start_beat) this.schreibeLauf(platz, s);
    s.offen = { beat: runde(this.jetztBeat()), lauf };
  }

  // the head tells an open run in full: the file holds it from the first line on
  private kenneLauf(platz: number, lauf: NonNullable<LaufEintrag>): void {
    const s: LaufStand = { text: JSON.stringify(lauf), ms: -Infinity, offen: null, start: lauf.start_beat };
    const l = lauf.life?.at(-1), r = lauf.rows?.at(-1);
    if (l !== undefined) s.life = JSON.stringify(l);
    if (r !== undefined) s.row = JSON.stringify(r);
    this.laeufe.set(platz, s);
  }

  private schreibeLauf(platz: number, s: LaufStand): void {
    const o = s.offen;
    if (!o) return;
    s.offen = null;
    const text = JSON.stringify(o.lauf);
    if (text === s.text) return;   // the whole entry is compared, not the added part
    let lauf = o.lauf;
    if (lauf && lauf.start_beat !== s.start) { s.start = lauf.start_beat; s.life = undefined; s.row = undefined; }
    if (lauf) {
      const { life, rows, ...rest } = lauf, l = neuSeit(life ?? [], s.life), r = neuSeit(rows ?? [], s.row);
      if (life?.length) s.life = JSON.stringify(life.at(-1));
      if (rows?.length) s.row = JSON.stringify(rows.at(-1));
      lauf = { ...rest, ...(l.length ? { life: l } : {}), ...(r.length ? { rows: r } : {}) };
    }
    s.text = text; s.ms = this.d.jetztMs();
    this.zeile({ art: 'maschine_lauf', beat: o.beat, platz, lauf });
  }

  /** The human marks this moment. false: nothing is recorded. */
  marke(text = ''): boolean {
    if (this.datei === null) return false;
    this.vermerke('marke', { text });
    return true;
  }

  /** Writes the buffered lines (and the last value of every gesture that was thinned); `alles`: also the run entries that still wait for their second.
   *  false: the file did not take them (logged, the lines are lost). */
  flush(alles = false): boolean {
    if (this.datei === null) return true;
    for (const [platz, s] of this.laeufe) if (s.offen && (alles || this.d.jetztMs() - s.ms >= LAUF_ABSTAND_MS)) this.schreibeLauf(platz, s);
    for (const g of this.knoepfe.values()) {
      if (g.offen) { g.beat = g.offen.beat as number; this.gezaehlt(g.offen); g.offen = null; }
    }
    for (const g of this.gedaempft.values()) {
      if (g.offen) { this.puffer.push(g.offen); this.reglerZeilen++; g.beat = g.offen.beat as number; g.offen = null; }
    }
    if (this.puffer.length === 0) return true;
    const text = this.puffer.map((z) => JSON.stringify(z)).join('\n') + '\n';
    this.puffer = [];
    try { (this.d.schreibe ?? ((p, t) => fs.appendFileSync(p, t)))(this.datei, text); return true; } catch (e) {
      this.d.log?.({ typ: 'set_buch_fehler', fehler: (e as Error).message });
      return false;
    }
  }

  /** The recording ended: the last lines and the end line, then nothing more is written. Returns the path of the journal (null when none was open). */
  beende(extra: Zeile = {}): string | null {
    if (this.datei === null) return null;
    this.pruefeMuster();
    this.flush(true);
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
      o.buch.pruefeKit();
      o.buch.pruefeUhr();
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
