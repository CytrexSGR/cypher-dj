// Loop player area (loop deck plan M4, plan L-P3): one player of PLAYER_TRACKS tracks with 8 cells each, played on the core beat grid. The player is the loop
// group of the live container (project/commands_loopdeck.ts spielerGruppe); this area reads it and talks to the core, it writes no model.
// Every route addresses a track as {track: 1..8}; where a half of the player makes sense also {haelfte: 1|2} (tracks 1 to 4 or 5 to 8), and no address is
// the whole player. `deck` and `spur` are refused (400, loop_address.ts). Answers count the tracks 1..8.
//   GET  /loopdeck/stand                                {player: Player | null, beat, bpm}
//   POST /loopdeck/start {track, zelle: 1..8, versatz_beats?, raster?}   -> {ok, ab_beat, status}
//   POST /loopdeck/sprung {track, slice: 1..8}          -> {ok, ab_beat, zelle, versatz_beats}   (the playing or last cell again, at slice * beats / 8)
//   POST /loopdeck/tausch {track, quelle, raster?}      -> {ok, ab_beat, track, zelle, zelle_id, versatz_beats}   (hot swap, see tausch())
//   POST /loopdeck/stopp {track? | haelfte?}            -> {ok, ab_beat}; all named tracks share one ab_beat
//   POST /loopdeck/szene {zeile: 1..8, track? | haelfte?: 1|2}          -> {ok, ab_beat, gestartet, gestoppt}; row `zeile` of the tracks: a filled cell starts, an empty one stops
// Every launch is aimed at a grid point of the core beat (loopZielBeat): the last /uhr extrapolated to now, plus the lead, rounded up to the raster of the
// player (or `raster` of the request). The core answers with the first /q of the id; status 6 is a refusal (409 with the core's reason).
// The area keeps two things from the core: the last /uhr (with the time it arrived) and the /zustand/zelle mirror per track (what plays, what waits).
// Every core event reaches `ereignis` before the page server throttles it. A change of the mirror goes out as the SSE event
// {a: 'loopdeck', f: {track, lauf}}; model changes come with the existing `proj` event. A new core generation clears the mirror (it knows
// nothing of what the old one reported). `lauf.zuletzt` (last cell that played) lives here only, not in the model.
// Refusals are {ok: false, grund, text}: 409 for a state, 400 for a malformed request. No live container is kein_loopdeck: a launch never creates anything.
// The write routes (M5) go through the session's command path (one undo step each, `proj` event as usual) and open or create the live container
// themselves (the session's liveOeffnen, as POST /live/oeffnen does), but only when no project is open or the live container is: any other open project
// is 409 projekt_offen (nothing is closed, stopped or switched). The body is checked before anything is opened:
//   POST /loopdeck/laden {track? | haelfte?, zelle?, quelle} -> {ok, track, zelle, zelle_id}; sources in loopdeck_load.ts; without a track the first free cell
//   POST /loopdeck/zelle {track, zelle, name?, farbe?, art?, gain_db?, beats?, leeren?: true}   -> {ok}
//   POST /loopdeck/bewegen {von: {track, zelle}, nach: {track, zelle}}   -> {ok}; POST /loopdeck/raster {raster}; POST /loopdeck/leeren {track? | haelfte?}
//   POST /loopdeck/spur {track, fader_db?, mute?, filter?, eq?: {tief?, mitte?, hoch?} dB, kill?: {tief?, mitte?, hoch?} booleans, fx?: {"1"?, "2"?, "3"?} booleans, send?: {hall?, delay?} dB}   -> {ok}
//   POST /loopdeck/effekt {track, graph} (graph '' removes) or {track, an}   -> {ok, effekt: {id, graph, an} | null}; GET /loopdeck/effekte -> {graphen: [{name, kurz, latenz}]}
//   POST /loopdeck/mitschnitt {track, quelle: 'container/<n>'|'master', beats, abgriff?}   -> {ok, auftrag: {id, zustand}}; POST /loopdeck/mitschnitt_ende {id}; GET /loopdeck/mitschnitt -> {auftraege, belegt}
//   (channel export, channel_export.ts: a queue in front of the one loop recorder; the finished loop is loaded into the track with ladeZelle)
// Limits: a cell holds at most 60 s (zu_lang); the distinct decoded audio of the live project (frames x 8 bytes, every sha once over clips and cells,
// counting the new cell) stays within 512 MiB (audio_budget). A refused load writes nothing and removes the WAV it wrote.
import fs from 'node:fs';
import type http from 'node:http';
import type { BereichKontext, Route } from '../../http/router.ts';
import { json } from '../../http/transport.ts';
import { alsAntwort, leseKoerper, type ProjZugang } from '../proj/area.ts';
import { grundCode } from '../proj/mapping.ts';
import { ProjFehler, REV_JETZT } from '../proj/session.ts';
import { alleAudioClips, BefehlFehler, fuehreListeAus } from '../../project/commands.ts';
import { LOOPDECK_LABEL, spielerGruppe } from '../../project/commands_loopdeck.ts';
import { grundText } from '../../http/reasons.ts';
import { LOOP_RASTER_BEATS, LOOP_ZELLEN, LOOP_FARBEN, LOOP_MAX_FRAMES, LOOP_SEND_MAX, FADER_MIN, EQ_BAENDER, FX_NUMMERN, platzVonGruppe, istHalten, type LoopRaster, type Projekt, type Spur, type Zelle } from '../../project/model.ts';
import { LoopFehler, LOOP_TEXTS as TEXTE, invalid as ungueltig } from './loop_refusal.ts';
import { PLAYER_TRACKS, HALF_TRACKS, halfOfTrack, scopeOf, oneTrackOf } from './loop_address.ts';
import { deckSpurSicht, effektVon, idleLauf, playerOf, type Lauf, type Player, type ZelleSicht } from './loop_view.ts';
export { LoopFehler } from './loop_refusal.ts';
export { deckSpurSicht } from './loop_view.ts';
export type { DeckSpur, Effekt, Lauf, Player, PlayerTrack, ZelleSicht } from './loop_view.ts';
import { loopFxGraphen } from './loopdeck_effects.ts';
import { listeGraphen, type GraphEintrag } from '../../graphs.ts';
import { ladeQuelle, LadenFehler, pruefeQuelle, type LadeAbhaengig, type Quelle as LadeQuelle } from './loopdeck_load.ts';
import { KanalExport, KanalFehler } from './channel_export.ts';
import { setzeLoopTitel, takeTitle } from '../../loops.ts';
import { pultPlaceIds } from '../../../contract/pult.ts';
import { takteProLive } from '../../project/taktart_live.ts';
import { KeineUhrFehler, loopBeatJetzt, loopZielBeat, phaseBei, tauschVersatz, type UhrStand } from './loopdeck_bar.ts';
import { KernLeben } from './core_leben.ts';
import { lockedTap, type InputResolver } from '../devices/place_input.ts';


type Quelle = 'andreas' | 'cypher';
type Antwort = { code: number; j: unknown };
type Start = { zelle: number; ab: number; versatz: number; beats: number; loop: boolean };
// What a person calls the source of a channel recording at the press: the place's letter and what it holds (`E SEQ`, an input by its device name), or `Master`.
const HOLDS: Record<string, string> = { track: 'TRACK', strudel: 'STRUDEL', seq: 'SEQ', loops: 'LOOPS', stems: 'STEMS', maschine: 'MACHINE' };
export function sourceWords(source: string, projekt: Projekt | null | undefined): string {
  const n = Number(/^container\/(\d+)$/.exec(source)?.[1]);
  if (!Number.isInteger(n)) return 'Master';
  const place = projekt?.plaetze?.[n - 1];
  const holds = place?.typ === 'input' ? place.device : HOLDS[place?.typ ?? ''];
  return holds ? `${pultPlaceIds[n - 1]} ${holds}` : pultPlaceIds[n - 1];
}

export interface LoopdeckOptionen {
  frames?(sha: string): number | null;   // decoded length of a cell's audio (server.ts: the decode cache); absent or unknown = null
  jetzt?(): number;                      // wall clock in ms for the /uhr extrapolation; absent = Date.now (tests pass their own)
  // M5 writes: the session's own way to open or create the live container (POST /live/oeffnen); absent = a write without a live container is kein_loopdeck
  liveOeffnen?(quelle: Quelle): Promise<{ code: number; j: unknown }>;   // must refuse (projekt_offen) when another project is open when its turn comes
  loopOrdner?(): string;                 // sources: the loop library
  modulBasis?(): string;                 // sources: the module library (absent: the default base)
  katalogLoop?(sha: string): Promise<{ name: string }>;   // sources: the catalogue import (server.ts, the code behind POST /loops/aus-katalog)
  deckLoop?: LadeAbhaengig['deckLoop'];  // sources: the active loop of a DJ deck (server.ts)
  seqRender?: LadeAbhaengig['seqRender'];   // sources: the offline render of a SEQ deck; absent = the render library
  tauschWarteMs?: number;                // hot swap: how long a swapped cell may take to be decoded for the core (default 2000)
  graphen?(): GraphEintrag[];            // the Baukasten graph listing for the effect slot; absent = listeGraphen() of the default graph folder (the one GET /graphen reads)
  inputOf?: InputResolver;               // audio inputs: the agent records an input only when the human released its device
  inputPlaces?(): Parameters<typeof lockedTap>[0];   // the places whose inputs the core plays (also while another project is open)
}
export const AUDIO_BUDGET_BYTES = 512 * 1024 * 1024;   // index 2.3: half of the core's 1024 MiB, so the old and the new snapshot fit during a swap

// model refusals that mean "a pool is full": 409 kein_platz, the text says which pool
const KEIN_PLATZ: Record<string, string> = {
  routing_grenze: 'All returns of the live container are in use.', ins_voll: 'All 16 Cypher Modular effect stages are in use.', kette_voll: 'The chain of this track is full.',
};
function nurFelder(d: Record<string, unknown>, erlaubt: readonly string[]): void {
  for (const k of Object.keys(d)) if (!erlaubt.includes(k)) throw new LoopFehler(400, 'argument_unbekannt', `Unknown argument: ${k}`);
}
function ganz(d: Record<string, unknown>, k: string, von: number, bis: number): number {
  const v = d[k];
  if (typeof v !== 'number' || !Number.isInteger(v) || v < von || v > bis) return ungueltig(`${k}: integer ${von}..${bis} expected`);
  return v;
}
// eq: {tief?, mitte?, hoch?} of numbers, kill: the same of booleans; the range and the track rule are the command's
function baenderPruefen(x: unknown, k: string, typ: 'number' | 'boolean'): void {
  if (x === null || typeof x !== 'object' || Array.isArray(x) || Object.keys(x).length === 0) return ungueltig(`${k}: {tief?, mitte?, hoch?} expected`);
  for (const [b, v] of Object.entries(x)) {
    if (!(EQ_BAENDER as readonly string[]).includes(b)) ungueltig(`${k}.${b}: unknown band (tief, mitte, hoch)`);
    if (typeof v !== typ || (typ === 'number' && !Number.isFinite(v))) ungueltig(`${k}.${b}: ${typ === 'number' ? 'number' : 'true or false'} expected`);
  }
}
// fx: {"1"?, "2"?, "3"?} of booleans; the track rule is the command's
function fxPruefen(x: unknown): void {
  if (x === null || typeof x !== 'object' || Array.isArray(x) || Object.keys(x).length === 0) return ungueltig('fx: {"1"?, "2"?, "3"?} expected');
  for (const [u, v] of Object.entries(x)) {
    if (!(FX_NUMMERN as readonly string[]).includes(u)) ungueltig(`fx.${u}: unknown FX (1, 2, 3)`);
    if (typeof v !== 'boolean') ungueltig(`fx.${u}: true or false expected`);
  }
}
// send: {hall?, delay?} in dB, -200..0
function sendArg(x: unknown): ['hall' | 'delay', number][] {
  if (x === null || typeof x !== 'object' || Array.isArray(x) || Object.keys(x).length === 0) return ungueltig('send: {hall?, delay?} expected');
  return Object.entries(x).map(([k, v]) => {
    if (k !== 'hall' && k !== 'delay') return ungueltig(`send.${k}: unknown target (hall, delay)`);
    if (typeof v !== 'number' || !Number.isFinite(v) || v < FADER_MIN || v > LOOP_SEND_MAX) return ungueltig(`send.${k}: ${FADER_MIN}..${LOOP_SEND_MAX} dB expected`);
    return [k, v] as ['hall' | 'delay', number];
  });
}
export class LoopdeckBereich {
  readonly name = 'loopdeck';
  private uhr: UhrStand | null = null;
  private generation: number | null = null;
  private readonly leben = new KernLeben();
  private neueGeneration = false;   // /k/willkommen announced another generation; the /e/neustart behind it consumes this
  private readonly spiegel = new Map<string, Lauf>();   // track id -> mirror of /zustand/zelle
  private readonly zuletzt = new Map<string, number>();  // track id -> last cell that played
  // track id -> the last starts this server sent, with the length of the audio they play: the mirror knows no offset of a waiting
  // start, and the model no longer knows the length of a voice whose cell was swapped under it
  private readonly starts = new Map<string, Start[]>();
  private readonly tauschKette = new Map<string, Promise<unknown>>();   // track id -> the swap in flight
  private readonly cellLoads = new Map<string, number>();   // "track:row" -> number of the newest load that named this cell
  private readonly lauscher: ((spurId: string, lauf: Lauf | null) => void)[] = [];
  private readonly ctx: BereichKontext;
  private readonly zugang: ProjZugang;
  private readonly o: LoopdeckOptionen;
  readonly kanalExport: KanalExport;   // the channel export queue; loop_wave.ts tells it about recordings it did not start
  constructor(ctx: BereichKontext, zugang: ProjZugang, o: LoopdeckOptionen = {}) {
    this.ctx = ctx; this.zugang = zugang; this.o = o;
    this.kanalExport = new KanalExport(ctx, {
      riegel: (w) => this.riegel(w), container: (w) => this.container(w), freieZellen: (n) => this.freieZellen(n),
      ladeZelle: (n, q, w) => this.ladeZelle([n], undefined, q, w), proTakt: () => takteProLive(this.zugang.offen()?.projekt?.taktart),
      beat: () => this.uhrJetzt()?.beat ?? null, slug: () => this.zugang.offen()?.slug ?? null, jetzt: () => this.jetzt(),
      herkunft: (q) => sourceWords(q, this.zugang.offen()?.projekt), benenne: (loop, from, beats) => {
        const dir = o.loopOrdner?.();
        const cells = playerOf(this.zugang.offen()?.projekt)?.tracks.flatMap((s) => (s.zellen ?? []).map((z) => (z && 'name' in z ? String(z.name) : ''))) ?? [];
        return dir === undefined ? null : setzeLoopTitel(dir, loop, takeTitle(from, beats), cells);
      } });
  }

  private jetzt(): number { return (this.o.jetzt ?? Date.now)(); }

  // Called on every change of the /zustand/zelle mirror (and with null when a new core generation clears it): the session area emits its own event from it.
  beimLauf(f: (spurId: string, lauf: Lauf | null) => void): void { this.lauscher.push(f); }
  private meldeLauf(id: string, lauf: Lauf | null): void { for (const f of this.lauscher) f(id, lauf); }

  // every core event, before throttling
  ereignis(adresse: string, f: Record<string, unknown>): void {
    switch (adresse) {
      case '/uhr': this.uhr = { beat: Number(f.beat), bpm: Number(f.bpm), empfangenMs: this.jetzt() }; break;
      case '/k/willkommen': {   // the core sends this first and it already carries its generation; /e/neustart follows with the same number (net.cpp)
        const g = Number(f.generation);
        const andere = this.generation !== null && g !== this.generation;   // the first hello of this server is no restart
        // a core without continuation (generation 0) sends no /e/neustart: its falling sample counter or another kern_version/protokoll is the restart
        if (this.leben.willkommen(f)) { this.neuerKern(); this.neueGeneration = false; }
        else if (andere) this.neueGeneration = true;
        this.generation = g;
        break;
      }
      case '/e/neustart': {   // the same signal areas/proj/state.ts uses to drop what the old core reported
        const alt = this.generation, g = Number(f.generation);
        this.generation = g;
        // a new core is seen by /e/neustart with another number OR by a /k/willkommen with another number just before it; the same number alone is a
        // subscriber that joined a core which kept running (nothing to drop)
        const angesagt = this.neueGeneration;
        this.neueGeneration = false;
        const neu = g !== alt || angesagt;
        if (neu) this.neuerKern();
        break;
      }
      case '/q': this.kanalExport.quittung(f); break;
      case '/e/mitschnitt': this.kanalExport.mitschnitt(f); break;
      case '/zustand/zelle': this.nimmZelle(f); break;
      default: break;
    }
  }

  private nimmZelle(f: Record<string, unknown>): void {
    const id = String(f.spur), zelle = Number(f.zelle), wart = Number(f.wartend);
    if (zelle > 0) this.zuletzt.set(id, zelle);
    const neu: Lauf = { zelle: zelle > 0 ? zelle : null, verwaist: Number(f.verwaist) === 1, ab_beat: Number(f.ab_beat), versatz_beats: Number(f.versatz_beats),
      wartend: wart < 0 || Number.isNaN(wart) ? null : { zelle: wart === 0 ? null : wart, ab_beat: Number(f.wartend_ab) }, zuletzt: this.zuletzt.get(id) ?? null };
    const alt = this.spiegel.get(id);
    this.spiegel.set(id, neu);
    if (alt && JSON.stringify(alt) === JSON.stringify(neu)) return;   // the 2 Hz repeat of an unchanged state is no event
    const p = this.zugang.offen()?.projekt;
    const ort = p ? this.ort(p, id) : null;
    if (ort) this.ctx.verteile({ a: 'loopdeck', f: { ...ort, lauf: neu } });
    this.meldeLauf(id, neu);
  }
  private ort(p: Projekt, spurId: string): { track: number } | null {
    const i = playerOf(p)?.tracks.findIndex((s) => s.id === spurId) ?? -1;
    return i < 0 ? null : { track: i + 1 };
  }

  // a new core life (/e/neustart with another number, or a hello that proves it): the mirror and the export queue are of the old core
  private neuerKern(): void {
    const p = this.zugang.offen()?.projekt;   // the page learns that nothing plays or waits any more
    for (const id of this.spiegel.keys()) {
      const ort = p ? this.ort(p, id) : null;
      if (ort) this.ctx.verteile({ a: 'loopdeck', f: { ...ort, lauf: null } });
      this.meldeLauf(id, null);
    }
    this.spiegel.clear(); this.zuletzt.clear(); this.starts.clear(); this.uhr = null;   // the old clock is not the new core's clock
    this.kanalExport.neustart();   // its recordings are gone with the old core
  }

  /** A cell of the track sounds or waits for its start. */
  plays(s: Spur): boolean { const l = this.lauf(s); return l.zelle !== null || (l.wartend?.zelle ?? null) !== null; }
  private lauf(s: Spur): Lauf {
    return { ...idleLauf(), zuletzt: this.zuletzt.get(s.id) ?? null, ...this.spiegel.get(s.id) };
  }
  private player(p: Projekt | undefined): Player | null {
    const x = playerOf(p);
    if (!p || !x) return null;
    return { group_id: x.group.id, place: platzVonGruppe(p, x.group.id), raster: x.group.loopdeck!.raster,
      tracks: x.tracks.map((s, i) => ({ ...deckSpurSicht(p, s, x.group, this.lauf(s), this.o.frames), track: i + 1 })) };
  }
  // the core clock extrapolated to now; null before the first /uhr (the session view shows it in its stand)
  uhrJetzt(): { beat: number; bpm: number } | null {
    try { return { beat: loopBeatJetzt(this.uhr, this.jetzt()), bpm: this.uhr!.bpm }; } catch (e) { if (e instanceof KeineUhrFehler) return null; throw e; }
  }

  stand(): Antwort {
    const player = this.player(this.zugang.offen()?.projekt);
    const u = this.uhrJetzt();
    return { code: 200, j: { player, beat: u ? u.beat : null, bpm: u ? u.bpm : null } };
  }

  // the player of the open live container; kein_loopdeck without one
  private brauche(): { player: Player; spuren: Spur[]; p: Projekt } {
    const p = this.zugang.offen()?.projekt;
    const player = this.player(p);
    if (!p || !player) throw new LoopFehler(409, 'kein_loopdeck');
    return { player, spuren: playerOf(p)!.tracks, p };
  }
  riegel(quelle: Quelle): void {   // not private: loopsets.ts (lane S) shares the gate, the container, the command path and the budget check
    if (quelle === 'cypher' && this.ctx.kiGestoppt()) throw new LoopFehler(409, 'ki_gestoppt');
  }
  zielBeat(raster: LoopRaster): number {   // not private: the session area aims its launches at the same grid
    try { return loopZielBeat(this.uhr, LOOP_RASTER_BEATS[raster], this.jetzt()); } catch (e) {
      if (e instanceof KeineUhrFehler) throw new LoopFehler(409, 'keine_uhr');
      throw e;
    }
  }
  private rasterArg(d: Record<string, unknown>, vorgabe: LoopRaster): LoopRaster {
    if (d.raster === undefined) return vorgabe;
    if (typeof d.raster !== 'string' || !Object.hasOwn(LOOP_RASTER_BEATS, d.raster)) return ungueltig("raster: '1/4', '1/2', '1', 'takt' or '4takte' expected");
    return d.raster as LoopRaster;
  }

  // a cell the decode bookkeeping does not know yet (frames null); without bookkeeping (no `frames` option) nothing is held back
  private laedt(z: ZelleSicht): boolean { return this.o.frames !== undefined && z.frames === null; }
  private sendeStart(quelle: Quelle, s: Spur, zelle: number, ab: number, versatz: number): number {
    const z = this.zugang.offen()?.projekt.spuren.find((x) => x.id === s.id)?.zellen?.[zelle - 1];
    this.merkeStart(s.id, { zelle, ab, versatz, beats: z && !istHalten(z) ? z.beats ?? 0 : 0, loop: !z || istHalten(z) || z.art === 'loop' });
    return this.ctx.sende('/k/arr/zelle_start', { quelle, spur: s.id, zelle, ab_beat: ab, versatz_beats: versatz });
  }
  private merkeStart(spurId: string, st: Start): void { this.starts.set(spurId, [...(this.starts.get(spurId) ?? []), st].slice(-8)); }
  private findeStart(spurId: string, zelle: number, ab: number): Start | undefined {
    return this.starts.get(spurId)?.findLast((x) => x.zelle === zelle && Math.abs(x.ab - ab) < 1e-6);
  }
  private sendeStopp(quelle: Quelle, s: Spur, ab: number): number {
    return this.ctx.sende('/k/arr/zelle_stopp', { quelle, spur: s.id, ab_beat: ab });
  }
  // the first receipt of an id; a refusal (6) is a 409 with the core's reason, no answer at all means no core
  private async quittung(id: number): Promise<number> {
    const q = await this.ctx.warteQuittung(id, undefined, false, 400, true);   // the first receipt answers (status 1 included); 400 ms only if none comes
    if (!q) throw new LoopFehler(409, 'kein_kern');
    if (q.status === 6) throw new LoopFehler(409, q.grund || 'abgelehnt');
    return q.status;
  }

  start(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> { return this.antwort(() => this.startSicher(d, quelle)); }
  private async startSicher(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> {
    nurFelder(d, ['track', 'zelle', 'versatz_beats', 'raster']);
    this.riegel(quelle);
    const track = oneTrackOf(d);
    const zelle = ganz(d, 'zelle', 1, LOOP_ZELLEN);
    const { player, spuren } = this.brauche();
    const versatz = d.versatz_beats === undefined ? 0 : d.versatz_beats;
    if (typeof versatz !== 'number' || !Number.isFinite(versatz) || versatz < 0) ungueltig('versatz_beats: number >= 0 expected');
    const raster = this.rasterArg(d, player.raster);
    const r = await this.spurStarten(spuren[track - 1], zelle, raster, quelle, versatz as number);
    return { code: 200, j: { ok: true, ab_beat: r.ab_beat, status: r.status } };
  }
  // One track, one cell, at the next grid point of `raster`: zelle_leer / zelle_laedt (nothing sent), keine_uhr, or the core's refusal. Throws LoopFehler.
  async spurStarten(s: Spur, zelle: number, raster: LoopRaster, quelle: Quelle, versatz = 0): Promise<{ ab_beat: number; status: number }> {
    this.startPruefen(s, zelle);
    const ab = this.zielBeat(raster);
    const status = await this.quittung(this.sendeStart(quelle, s, zelle, ab, versatz));
    return { ab_beat: ab, status };
  }
  // The checks of a start before anything is sent: zelle_leer (empty or hold slot), zelle_laedt (in the model, not yet decoded
  // for the core). Throws LoopFehler.
  startPruefen(s: Spur, zelle: number): void {
    const z = s.zellen?.[zelle - 1];
    if (!z || istHalten(z)) throw new LoopFehler(409, 'zelle_leer');
    if (this.laedt(this.sicht(z))) throw new LoopFehler(409, 'zelle_laedt');
  }
  // The same start at a beat the caller computed (the riser sampler aims two cells at two beats of one grid point). The checks and refusals are those of
  // spurStarten; the part up to the first await (checks, send) runs synchronously, so two calls in a row put both commands on the
  // wire at once. Returns the receipt status.
  async spurStartenAb(s: Spur, zelle: number, ab: number, quelle: Quelle): Promise<number> {
    this.startPruefen(s, zelle);
    return this.quittung(this.sendeStart(quelle, s, zelle, ab, 0));
  }
  // the clock as the last /uhr and the wall time now (one reading of both), for a caller that works out several beats of one moment; null uhr = no clock yet
  uhrStand(): { uhr: UhrStand | null; jetztMs: number } { return { uhr: this.uhr, jetztMs: this.jetzt() }; }
  private sicht(z: Zelle): ZelleSicht { return { ...z, frames: this.o.frames?.(z.sha256) ?? null }; }

  sprung(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> { return this.antwort(() => this.sprungSicher(d, quelle)); }
  private async sprungSicher(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> {
    nurFelder(d, ['track', 'slice']);
    this.riegel(quelle);
    const track = oneTrackOf(d);
    const slice = ganz(d, 'slice', 1, 8);
    const { player, spuren } = this.brauche();
    const lauf = this.lauf(spuren[track - 1]);
    const nr = lauf.zelle ?? lauf.zuletzt;   // the playing cell, else the last one that played
    const z = nr === null ? null : player.tracks[track - 1].zellen[nr - 1];
    if (nr === null || !z) throw new LoopFehler(409, 'nichts_gespielt');
    if (z.art === 'einmal') throw new LoopFehler(409, 'nur_loop');
    if (this.laedt(z)) throw new LoopFehler(409, 'zelle_laedt');
    const versatz = (slice - 1) * z.beats / 8;
    const ab = this.zielBeat(player.raster);
    await this.quittung(this.sendeStart(quelle, spuren[track - 1], nr, ab, versatz));
    return { code: 200, j: { ok: true, ab_beat: ab, zelle: nr, versatz_beats: versatz } };
  }

  // Hot swap (media browser B5): the audio of the cell that plays on the track is replaced and the cell starts again on the next grid point at the phase the
  // old voice has there, so the loop goes on in the same place of the bar. The core crossfades a new start over the old voice
  // (arr_launcher, ARR_NAHT), so no gap. The cell that sounds at that point is the one of the swap: the waiting start when it comes first, else the playing one. A silent track (or a stop that
  // waits) is spur_still, before anything is loaded. Swaps of one track run one after the other.
  tausch(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> {
    return this.antwort(async () => {
      nurFelder(d, ['track', 'quelle', 'raster']);
      this.riegel(quelle);
      const track = oneTrackOf(d);
      const q = pruefeQuelle(d.quelle);
      const { player, spuren } = this.brauche();
      const raster = this.rasterArg(d, player.raster);
      const s = spuren[track - 1];
      const vor = this.tauschKette.get(s.id) ?? Promise.resolve();
      const dran = vor.catch(() => undefined).then(() => this.tauschSicher(track, s, q, raster, quelle));
      this.tauschKette.set(s.id, dran);
      try { return { code: 200, j: await dran }; } finally { if (this.tauschKette.get(s.id) === dran) this.tauschKette.delete(s.id); }
    });
  }
  private async tauschSicher(track: number, s: Spur,q: LadeQuelle, raster: LoopRaster, wer: Quelle): Promise<Record<string, unknown>> {
    this.riegel(wer);
    const ab0 = this.zielBeat(raster);   // keine_uhr before anything is touched; the real point is taken after the load
    const lauf = this.lauf(s);
    const wart = lauf.wartend;
    const alt = this.brauche().player.tracks[track - 1].zellen;
    let von: Start | null = null;
    if (wart && wart.ab_beat <= ab0) {   // what waits is what sounds at the swap (a stop that waits leaves nothing to swap)
      if (wart.zelle === null) throw new LoopFehler(409, 'spur_still');
      von = this.findeStart(s.id, wart.zelle, wart.ab_beat) ?? { zelle: wart.zelle, ab: wart.ab_beat, versatz: 0, beats: 0, loop: true };
    } else if (lauf.zelle !== null) {
      von = { zelle: lauf.zelle, ab: lauf.ab_beat, versatz: lauf.versatz_beats, beats: 0, loop: true, ...this.findeStart(s.id, lauf.zelle, lauf.ab_beat) };
      const z = alt[lauf.zelle - 1];
      // a voice this server did not start: its audio is the cell's, as long as no swap has replaced it (verwaist)
      if (!this.findeStart(s.id, lauf.zelle, lauf.ab_beat) && z && !lauf.verwaist) {
        von = { ...von, versatz: lauf.versatz_beats, beats: z.beats ?? 0, loop: z.art === 'loop' };
        this.merkeStart(s.id, von);   // the swap below replaces the audio under it; the length of this voice is kept here
      }
    }
    if (!von) throw new LoopFehler(409, 'spur_still');
    const geladen = await this.ladeZelle([track], von.zelle, q, wer);
    // the decode for the core follows the model change; the start of a cell the core does not hold would be refused
    const ende = Date.now() + (this.o.tauschWarteMs ?? 2000);
    for (;;) {
      const z = this.brauche().player.tracks[track - 1].zellen[von.zelle - 1];
      if (!z) throw new LoopFehler(409, 'zelle_leer');
      if (!this.laedt(z)) break;
      if (Date.now() >= ende) throw new LoopFehler(409, 'zelle_laedt');
      await new Promise((r) => setTimeout(r, 25));
    }
    const neu = this.brauche().player.tracks[track - 1].zellen[von.zelle - 1]!;
    const ab = this.zielBeat(raster);
    const phase = von.beats > 0 || !von.loop ? phaseBei(ab, von.ab, von.versatz, von.beats, von.loop) : 0;   // a voice of unknown length: phase 0
    const versatz = tauschVersatz(phase, neu);
    await this.quittung(this.sendeStart(wer, s, von.zelle, ab, versatz));
    return {
      ok: true, ab_beat: ab, track, zelle: von.zelle, zelle_id: geladen.zelle_id, versatz_beats: versatz,
      ...(geladen.hinweis ? { hinweis: geladen.hinweis } : {}),
    };
  }

  stopp(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> { return this.antwort(() => this.stoppSicher(d, quelle)); }
  private async stoppSicher(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> {
    nurFelder(d, ['track', 'haelfte']);
    this.riegel(quelle);
    const tracks = scopeOf(d);
    const { player, spuren } = this.brauche();
    const ab = this.zielBeat(player.raster);
    const r = await this.spurStoppen(tracks.map((n) => spuren[n - 1]), ab, quelle);
    const num = this.numbering(spuren);
    return { code: 200, j: { ok: true, ab_beat: ab, ...(r.abgelehnt.length ? { abgelehnt: r.abgelehnt.map((x) => ({ track: num(x.spur_id), grund: x.grund })) } : {}) } };
  }
  // track id -> its track number
  private numbering(spuren: Spur[]): (id: string) => number {
    const m = new Map(spuren.map((s, i) => [s.id, i + 1]));
    return (id) => m.get(id)!;
  }
  // A track the core's launcher knows: it holds a cell, or a loop from before its last cell went away (a set without a cell on it) still plays or waits there.
  private known(s: Spur): boolean { return (s.zellen ?? []).some((z) => z && !istHalten(z)) || this.plays(s); }
  // Stops the given tracks at `ab`. Any other track is unknown to the launcher (spur_bereich): nothing can play there, so nothing is sent.
  // One refused track is listed in abgelehnt; when every track that was sent is refused it throws the first refusal.
  async spurStoppen(spuren: Spur[], ab: number, quelle: Quelle): Promise<{ gestoppt: string[]; abgelehnt: { spur_id: string; grund: string }[] }> {
    const ziel = spuren.filter((s) => this.known(s));
    const r = await this.ergebnisse(ziel.map((s) => this.sendeStopp(quelle, s, ab)), ziel.map((s) => s.id));
    const nein = new Set(r.abgelehnt.map((x) => x.spur));
    return { gestoppt: ziel.map((s) => s.id).filter((id) => !nein.has(id)), abgelehnt: r.abgelehnt.map((x) => ({ spur_id: x.spur, grund: x.grund })) };
  }

  szene(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> { return this.antwort(() => this.szeneSicher(d, quelle)); }
  private async szeneSicher(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> {
    nurFelder(d, ['track', 'haelfte', 'zeile']);
    this.riegel(quelle);
    const tracks = scopeOf(d);
    const zeile = ganz(d, 'zeile', 1, LOOP_ZELLEN);
    await this.warteGeladen(tracks.map((n) => this.brauche().spuren[n - 1]), zeile);
    const { player, spuren } = this.brauche();
    const ab = this.zielBeat(player.raster);
    const r = await this.zeileStarten(tracks.map((n) => spuren[n - 1]), zeile, ab, quelle);
    const nr = this.numbering(spuren);
    const num = (ids: string[]): number[] => ids.map(nr);
    return { code: 200, j: { ok: true, ab_beat: ab, gestartet: num(r.gestartet), gestoppt: num(r.gestoppt),
      ...(r.gehalten.length ? { gehalten: num(r.gehalten) } : {}),
      ...(r.laedt.length ? { laedt: num(r.laedt) } : {}), ...(r.abgelehnt.length ? { abgelehnt: r.abgelehnt.map((x) => ({ track: nr(x.spur_id), grund: x.grund })) } : {}) } };
  }
  // Right after a load the cells of a row are still being decoded for the core: a press waits for them, at most as long as a hot swap does, so that the
  // row starts whole. With everything loaded (or no decode bookkeeping) nothing waits.
  private async warteGeladen(spuren: Spur[], zeile: number): Promise<void> {
    const offen = (): boolean => spuren.some((s) => { const z = s.zellen?.[zeile - 1]; return !!z && !istHalten(z) && this.laedt(this.sicht(z)); });
    for (const ende = Date.now() + (this.o.tauschWarteMs ?? 2000); offen() && Date.now() < ende;) await new Promise((r) => setTimeout(r, 25));
  }
  // Row `zeile` of the given tracks at one `ab`: a filled cell starts, an empty one stops its track, a hold slot gets nothing (gehalten). A cell that is not
  // decoded yet is skipped like an empty one (its track stops, `laedt` lists it); a track the launcher does not know (`known`) gets nothing.
  // Refusals of single tracks are listed in `abgelehnt`; when every command that was sent is refused it throws the first one.
  async zeileStarten(spuren: Spur[], zeile: number, ab: number, quelle: Quelle): Promise<{ gestartet: string[]; gestoppt: string[]; gehalten: string[];
    laedt: string[]; abgelehnt: { spur_id: string; grund: string }[] }> {
    const start: string[] = [], stopp: string[] = [], gehalten: string[] = [], laedt: string[] = [];
    const ids = spuren.flatMap((s) => {
      const z = s.zellen?.[zeile - 1] ?? null;
      if (z && istHalten(z)) { gehalten.push(s.id); return []; }
      if (z && !this.laedt(this.sicht(z))) { start.push(s.id); return [this.sendeStart(quelle, s, zeile, ab, 0)]; }
      if (z) laedt.push(s.id);
      if (!this.known(s)) return [];   // nothing to stop
      stopp.push(s.id); return [this.sendeStopp(quelle, s, ab)];
    });
    const gesendet = [...start, ...stopp].sort((a, b) => spuren.findIndex((s) => s.id === a) - spuren.findIndex((s) => s.id === b));
    const r = await this.ergebnisse(ids, spuren.map((s) => s.id).filter((id) => gesendet.includes(id)));
    const nein = new Set(r.abgelehnt.map((x) => x.spur));
    return { gestartet: start.filter((id) => !nein.has(id)), gestoppt: stopp.filter((id) => !nein.has(id)), gehalten, laedt,
      abgelehnt: r.abgelehnt.map((x) => ({ spur_id: x.spur, grund: x.grund })) };
  }

  // the player's tracks in order, each with its mirror state (the columns of the session view)
  spalten(p: Projekt): { spur: Spur; track: number; lauf: Lauf }[] {
    return (playerOf(p)?.tracks ?? []).map((spur, i) => ({ spur, track: i + 1, lauf: this.lauf(spur) }));
  }

  // ---- writes (M5) ----------------------------------------------------------------------------------------------------------------------

  // A write needs the live container: an open one is kept, anything else is opened or created by the session (never a second way of opening)
  // Another (non-live) project that is open is never closed for it: that is projekt_offen and nothing changes.
  async container(quelle: Quelle): Promise<void> {
    const offen = this.zugang.offen();
    if (offen?.projekt.live) return;
    if (offen) throw new LoopFehler(409, 'projekt_offen');
    if (!this.o.liveOeffnen) throw new LoopFehler(409, 'kein_loopdeck');
    let r: { code: number; j: unknown };
    try { r = await this.o.liveOeffnen(quelle); } catch (e) { throw this.fehlerVon(e); }   // the session refuses with projekt_offen when a project is (being) open
    if (r.code !== 200 || !this.zugang.offen()?.projekt.live) {
      const j = (r.j ?? {}) as { fehler?: string; text?: string };
      throw new LoopFehler(r.code === 200 ? 409 : r.code, j.fehler ?? 'kein_loopdeck', j.text ?? TEXTE[j.fehler ?? 'kein_loopdeck'] ?? 'The live container cannot be opened.');
    }
  }
  fehlerVon(e: unknown): unknown {
    if (e instanceof KanalFehler) return new LoopFehler(e.code, e.grund, e.text);
    if (e instanceof ProjFehler) return new LoopFehler(e.code, e.fehler, String((e.extra as { text?: string }).text ?? grundText(e.fehler)));
    if (e instanceof BefehlFehler && KEIN_PLATZ[e.grund] !== undefined) return new LoopFehler(409, 'kein_platz', KEIN_PLATZ[e.grund]);
    if (e instanceof BefehlFehler) return new LoopFehler(grundCode(e.grund), e.grund, e.detail || grundText(e.grund));
    if (e instanceof LadenFehler) return new LoopFehler(e.code, e.grund, e.text);
    return e;
  }
  // one command list as one undo step through the session (gates, lock, undo, core load and the `proj` event as for POST /proj/aendern)
  async schreibe(befehle: unknown[], label: string, quelle: Quelle): Promise<Projekt> {
    const o = this.zugang.offen();
    if (!o) throw new LoopFehler(409, 'kein_loopdeck');
    try {
      const r = await this.zugang.aendern({ rev: REV_JETZT, label, befehle }, quelle);
      if (r.code !== 200) { const j = r.j as { fehler?: string; text?: string }; throw new LoopFehler(r.code, j.fehler ?? 'abgelehnt', j.text ?? ''); }
    } catch (e) { throw this.fehlerVon(e); }
    return this.zugang.offen()!.projekt;
  }
  // the player for a write: the container is opened first
  private async schreibPlayer(quelle: Quelle): Promise<{ player: Player; spuren: Spur[]; p: Projekt }> {
    await this.container(quelle);
    return this.brauche();
  }

  // distinct decoded audio (bytes) of a project: clips and cells, every sha once. `neu` is the new cell's audio, `frames` knows the decode of the rest.
  audioBytes(p: Projekt, neu: { sha256: string; frames: number } | { sha256: string; frames: number }[]): number {
    const frames = new Map<string, number>();
    const merke = (sha: string): void => { if (!frames.has(sha)) frames.set(sha, this.o.frames?.(sha) ?? 0); };
    for (const c of alleAudioClips(p)) merke(c.quelle.sha256);
    for (const s of p.spuren) for (const z of s.zellen ?? []) if (z && !istHalten(z)) merke(z.sha256);
    for (const n of Array.isArray(neu) ? neu : [neu]) frames.set(n.sha256, n.frames);
    let n = 0;
    for (const f of frames.values()) n += f * 8;
    return n;
  }
  // empty cells of a track (all of them before the live container exists); writes nothing. A cell is free when the slot is empty.
  freieZellen(track: number): number {
    const s = playerOf(this.zugang.offen()?.projekt)?.tracks[track - 1];
    if (!s) return LOOP_ZELLEN;
    let n = 0;
    for (let z = 0; z < LOOP_ZELLEN; z++) if (!s.zellen?.[z]) n++;
    return n;
  }
  // POST /loopdeck/mitschnitt and its state (channel export)
  mitschnitt(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> {
    return this.antwort(() => {
      const tap = typeof d.quelle === 'string' && quelle === 'cypher' ? lockedTap(this.o.inputPlaces?.() ?? this.zugang.offen()?.projekt, this.o.inputOf ?? (() => null), d.quelle) : null;
      if (tap !== null) throw new LoopFehler(409, 'eingang_nicht_frei', grundText('eingang_nicht_frei'));
      return this.kanalExport.annehmen(d, quelle);
    });
  }
  mitschnittEnde(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> { return this.antwort(() => this.kanalExport.beenden(d, quelle)); }
  mitschnittStand(): Antwort { return { code: 200, j: this.kanalExport.stand() }; }

  // the cell a load goes to: the first empty one by track then row among `tracks` (with `zelle`, only that row); a single track with a row is that cell
  private waehleZiel(player: Player, tracks: number[], zelle: number | undefined): { track: number; zelle: number } {
    if (tracks.length === 1 && zelle !== undefined) return { track: tracks[0], zelle };
    for (const track of tracks) {
      for (let z = 1; z <= LOOP_ZELLEN; z++) {
        if (zelle !== undefined && zelle !== z) continue;
        if (!player.tracks[track - 1].zellen[z - 1]) return { track, zelle: z };
      }
    }
    throw new LoopFehler(409, 'deck_voll');
  }

  // Loads a source into a cell of one of `tracks`.
  async ladeZelle(tracks: number[], zelle: number | undefined, q: LadeQuelle, wer: Quelle, abbruch?: AbortSignal): Promise<{ track: number; zelle: number; zelle_id: string; hinweis?: string }> {
    this.riegel(wer);
    for (const track of tracks) ganz({ track }, 'track', 1, PLAYER_TRACKS);
    if (zelle !== undefined) ganz({ zelle }, 'zelle', 1, LOOP_ZELLEN);
    await this.container(wer);
    const vorher = this.zugang.offen()!;
    this.waehleZiel(this.brauche().player, tracks, zelle);   // a full player is known before any audio is written
    // a named cell takes the newest load, whichever source arrives first (without a row the free cell is chosen after the wait)
    const cell = tracks.length === 1 && zelle !== undefined ? `${tracks[0]}:${zelle}` : null;
    const mine = cell === null ? 0 : (this.cellLoads.get(cell) ?? 0) + 1;
    if (cell !== null) this.cellLoads.set(cell, mine);
    const dep: LadeAbhaengig = { loopOrdner: this.o.loopOrdner, modulBasis: this.o.modulBasis, katalogLoop: this.o.katalogLoop,
      deckLoop: this.o.deckLoop, seqRender: this.o.seqRender, zugang: this.zugang, ...(abbruch ? { abbruch } : {}) };
    const zuLang = (f: number): void => { if (f > LOOP_MAX_FRAMES) throw new LoopFehler(409, 'zu_lang'); };
    let geladen: Awaited<ReturnType<typeof ladeQuelle>> | null = null;
    try {
      // in the file name of the audio: the track, the half or the whole player
      const kennung = tracks.length === PLAYER_TRACKS ? 'LP' : `L${tracks.length === 1 ? tracks[0] : halfOfTrack(tracks[0])}`;
      try { geladen = await ladeQuelle(dep, vorher.ordner, kennung, q, zuLang); } catch (e) { throw this.fehlerVon(e); }
      if (abbruch?.aborted) throw new LoopFehler(409, 'abgebrochen');   // the request is gone: no cell is written
      zuLang(geladen.frames);
      // the state after the await: the target is chosen on it and nothing awaits up to the command
      const o = this.zugang.offen();
      if (!o || o.slug !== vorher.slug || !o.projekt.live) throw new LoopFehler(409, 'projekt_gewechselt', 'The live container changed while the audio was written.');
      if (cell !== null && this.cellLoads.get(cell) !== mine) throw new LoopFehler(409, 'superseded', 'A newer load into this cell replaced this one.');
      const { player, spuren } = this.brauche();
      const z = this.waehleZiel(player, tracks, zelle);
      const zellenwert = { name: geladen.name, farbe: ((z.track - 1) * HALF_TRACKS + (z.zelle - 1)) % LOOP_FARBEN, art: geladen.art, sha256: geladen.sha256,
        ...(geladen.beats !== undefined ? { beats: geladen.beats } : {}), ...(geladen.bpm !== undefined ? { bpm: geladen.bpm } : {}), gain_db: 0, pfad_hinweis: geladen.pfad };
      const befehle = [{ befehl: 'zelle_setzen', spur_id: spuren[z.track - 1].id, index: z.zelle, zelle: zellenwert }];
      let nach: Projekt;
      try { nach = fuehreListeAus(o.projekt, befehle, { quelle: wer }).projekt; } catch (e) { throw this.fehlerVon(e); }
      if (this.audioBytes(nach, geladen) > AUDIO_BUDGET_BYTES) throw new LoopFehler(409, 'audio_budget');
      const fertig = await this.schreibe(befehle, LOOPDECK_LABEL.zelle_setzen, wer);
      const id = playerOf(fertig)!.tracks[z.track - 1].zellen![z.zelle - 1]!.id;
      const hinweis = geladen.hinweis;
      geladen = null;   // the project owns the WAV from here on
      return { track: z.track, zelle: z.zelle, zelle_id: id, ...(hinweis ? { hinweis } : {}) };
    } catch (e) {
      if (geladen) fs.rmSync(geladen.abs, { force: true });
      throw e;
    }
  }

  laden(d: Record<string, unknown>, quelle: Quelle, abbruch?: AbortSignal): Promise<Antwort> {
    return this.antwort(async () => {
      nurFelder(d, ['track', 'haelfte', 'zelle', 'quelle']);
      const tracks = scopeOf(d);
      const q = pruefeQuelle(d.quelle);
      const zelle = d.zelle === undefined ? undefined : ganz(d, 'zelle', 1, LOOP_ZELLEN);
      return { code: 200, j: { ok: true, ...await this.ladeZelle(tracks, zelle, q, quelle, abbruch) } };
    });
  }

  zelle(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> {
    return this.antwort(async () => {
      nurFelder(d, ['track', 'zelle', 'name', 'farbe', 'art', 'gain_db', 'beats', 'leeren']);
      this.riegel(quelle);
      const track = oneTrackOf(d);
      const index = ganz(d, 'zelle', 1, LOOP_ZELLEN);
      const { spuren } = await this.schreibPlayer(quelle);
      const spur_id = spuren[track - 1].id;
      if (d.leeren !== undefined) {
        if (d.leeren !== true || ['name', 'farbe', 'art', 'gain_db', 'beats'].some((k) => d[k] !== undefined)) ungueltig('leeren: true alone expected');
        await this.schreibe([{ befehl: 'zelle_setzen', spur_id, index, zelle: null }], LOOPDECK_LABEL.zelle_setzen, quelle);
      } else {
        const felder = Object.fromEntries(['name', 'farbe', 'art', 'gain_db', 'beats'].filter((k) => d[k] !== undefined).map((k) => [k, d[k]]));
        await this.schreibe([{ befehl: 'zelle_aendern', spur_id, index, ...felder }], LOOPDECK_LABEL.zelle_aendern, quelle);
      }
      return { code: 200, j: { ok: true } };
    });
  }

  bewegen(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> {
    return this.antwort(async () => {
      nurFelder(d, ['von', 'nach']);
      this.riegel(quelle);
      const stelle = (x: unknown, k: string): { track: number; zelle: number } => {
        if (x === null || typeof x !== 'object' || Array.isArray(x)) return ungueltig(`${k}: {track, zelle} expected`);
        const o = x as Record<string, unknown>;
        nurFelder(o, ['track', 'zelle']);
        return { track: oneTrackOf(o),zelle: ganz(o, 'zelle', 1, LOOP_ZELLEN) };
      };
      const von = stelle(d.von, 'von'), nach = stelle(d.nach, 'nach');
      const { spuren } = await this.schreibPlayer(quelle);
      await this.schreibe([{ befehl: 'zelle_bewegen', von: { spur_id: spuren[von.track - 1].id, index: von.zelle },
        nach: { spur_id: spuren[nach.track - 1].id, index: nach.zelle } }], LOOPDECK_LABEL.zelle_bewegen, quelle);
      return { code: 200, j: { ok: true } };
    });
  }

  // one grid for the whole player (and the session)
  raster(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> {
    return this.antwort(async () => {
      nurFelder(d, ['raster']);
      this.riegel(quelle);
      if (d.raster === undefined) ungueltig("raster: '1/4', '1/2', '1', 'takt' or '4takte' expected");
      const raster = this.rasterArg(d, 'takt');
      const { player } = await this.schreibPlayer(quelle);
      await this.schreibe([{ befehl: 'loopdeck_aendern', gruppe_id: player.group_id, raster }], LOOPDECK_LABEL.loopdeck_aendern, quelle);
      return { code: 200, j: { ok: true } };
    });
  }

  spurAendern(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> {
    return this.antwort(async () => {
      nurFelder(d, ['track', 'fader_db', 'mute', 'filter', 'eq', 'kill', 'fx', 'send']);
      this.riegel(quelle);
      const track = oneTrackOf(d);
      const felder = Object.fromEntries(['fader_db', 'mute', 'filter', 'eq', 'kill', 'fx'].filter((k) => d[k] !== undefined).map((k) => [k, d[k]]));
      if (Object.keys(felder).length === 0 && d.send === undefined) ungueltig('fader_db, mute, filter, eq, kill, fx or send expected');
      if (d.eq !== undefined) baenderPruefen(d.eq, 'eq', 'number');
      if (d.kill !== undefined) baenderPruefen(d.kill, 'kill', 'boolean');
      if (d.fx !== undefined) fxPruefen(d.fx);
      const sends = d.send === undefined ? [] : sendArg(d.send);
      const { spuren } = await this.schreibPlayer(quelle);
      const id = spuren[track - 1].id;
      // the fields and every send are ONE command list: one undo step
      await this.schreibe([...(Object.keys(felder).length ? [{ befehl: 'spur_aendern', spur_id: id, ...felder }] : []),
        ...sends.map(([ziel, db]) => ({ befehl: 'loopdeck_send', spur_id: id, ziel, db }))], 'Loop player track', quelle);
      return { code: 200, j: { ok: true } };
    });
  }

  // the qualifying effect graphs (index 1.4), read from the graph folder on every call
  effekte(): Antwort {
    return { code: 200, j: { graphen: loopFxGraphen(this.o.graphen?.() ?? listeGraphen().graphen) } };
  }

  // POST /loopdeck/effekt {track, graph} (graph '' removes) or {track, an}: the effect slot of a track, one undo step
  effektAendern(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> {
    return this.antwort(async () => {
      nurFelder(d, ['track', 'graph', 'an']);
      const track = oneTrackOf(d);
      if ((d.graph === undefined) === (d.an === undefined)) return ungueltig('exactly one of graph and an expected');
      if (d.an !== undefined && typeof d.an !== 'boolean') return ungueltig('an: true or false expected');
      if (d.graph !== undefined && typeof d.graph !== 'string') return ungueltig('graph: an effect graph name or an empty string expected');
      if (d.graph !== undefined && d.graph !== '' && !loopFxGraphen(this.o.graphen?.() ?? listeGraphen().graphen).some((g) => g.name === d.graph)) {
        throw new LoopFehler(400, 'graph_unbekannt', `${d.graph} is not an effect graph the loop player can use (GET /loopdeck/effekte lists them)`);
      }
      this.riegel(quelle);
      const { spuren } = await this.schreibPlayer(quelle);
      const id = spuren[track - 1].id;
      let befehle: unknown[];
      if (d.an !== undefined) {   // the light path of insert_an: only the row goes to the core
        const slot = spuren[track - 1].inserts?.find((x) => x.art === 'bk');
        if (!slot) return ungueltig('no effect on this track');
        befehle = [{ befehl: 'insert_an', insert_id: slot.id, an: d.an }];
      } else befehle = [{ befehl: 'loopdeck_effekt', spur_id: id, graph: d.graph }];
      const p = await this.schreibe(befehle, LOOPDECK_LABEL.loopdeck_effekt, quelle);
      return { code: 200, j: { ok: true, effekt: effektVon(p.spuren.find((x) => x.id === id)!) } };
    });
  }

  // without an address the whole player, else the named track or half: one undo step
  leeren(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> {
    return this.antwort(async () => {
      nurFelder(d, ['track', 'haelfte']);
      this.riegel(quelle);
      const tracks = scopeOf(d);
      const { player, spuren } = await this.schreibPlayer(quelle);
      const befehle = tracks.length === PLAYER_TRACKS
        ? [{ befehl: 'loopdeck_leeren', gruppe_id: player.group_id }]
        : tracks.flatMap((n) => (spuren[n - 1].zellen ?? []).flatMap((z, i) => (z ? [{ befehl: 'zelle_setzen', spur_id: spuren[n - 1].id, index: i + 1, zelle: null }] : [])));
      if (befehle.length) await this.schreibe(befehle, LOOPDECK_LABEL.loopdeck_leeren, quelle);
      return { code: 200, j: { ok: true } };
    });
  }

  // a refusal of this area is {ok: false, grund, text}; anything else goes the way of the other areas
  private async antwort(f: () => Promise<Antwort>): Promise<Antwort> {
    try { return await f(); } catch (e0) {
      const e = this.fehlerVon(e0);
      return e instanceof LoopFehler ? { code: e.code, j: { ok: false, grund: e.grund, text: e.text } } : alsAntwort(e, this.ctx);
    }
  }
  // all receipts of one gesture are waited for (none is left dangling); the first refusal is the answer
  // A track that is refused is listed in `abgelehnt`; the call only fails (the first refusal) when no track went out at all.
  private async ergebnisse<T>(ids: number[], spuren: T[]): Promise<{ abgelehnt: { spur: T; grund: string }[] }> {
    const r = await Promise.allSettled(ids.map((id) => this.quittung(id)));
    const abgelehnt: { spur: T; grund: string }[] = [];
    const fehler: LoopFehler[] = [];
    for (let i = 0; i < r.length; i++) {
      const x = r[i];
      if (x.status === 'fulfilled') continue;
      if (!(x.reason instanceof LoopFehler)) throw x.reason;
      fehler.push(x.reason);
      abgelehnt.push({ spur: spuren[i], grund: x.reason.grund });
    }
    if (fehler.length > 0 && abgelehnt.length === ids.length) throw fehler[0];
    return { abgelehnt };
  }

  routen(): Route[] {
    const ctx = this.ctx;
    const antworte = async (r: http.ServerResponse, f: () => Antwort | Promise<Antwort>): Promise<void> => {
      const x = await this.antwort(async () => f());
      json(r, x.code, x.j);
    };
    const post = (pfad: string, f: (d: Record<string, unknown>, q: Quelle, abbruch: AbortSignal) => Promise<Antwort>): Route => ({
      methode: 'POST', pfad, schutz: 'fremdePost', handler: async (q, r) => {
        const quelle = ctx.quelle();   // before the await (pattern of the other live routes)
        const ac = new AbortController();   // the connection closes before the answer is out: a long job (the SEQ render) is stopped
        r.on('close', () => { if (!r.writableFinished) ac.abort(); });
        await antworte(r, async () => f(await leseKoerper(q), quelle, ac.signal));
      } });
    return [
      { methode: 'GET', pfad: '/loopdeck/stand', schutz: 'offen', handler: async (_q, r) => antworte(r, () => this.stand()) },
      post('/loopdeck/start', (d, q) => this.start(d, q)),
      post('/loopdeck/sprung', (d, q) => this.sprung(d, q)),
      post('/loopdeck/tausch', (d, q) => this.tausch(d, q)),
      post('/loopdeck/stopp', (d, q) => this.stopp(d, q)),
      post('/loopdeck/szene', (d, q) => this.szene(d, q)),
      post('/loopdeck/laden', (d, q, a) => this.laden(d, q, a)),
      post('/loopdeck/zelle', (d, q) => this.zelle(d, q)),
      post('/loopdeck/bewegen', (d, q) => this.bewegen(d, q)),
      post('/loopdeck/raster', (d, q) => this.raster(d, q)),
      post('/loopdeck/spur', (d, q) => this.spurAendern(d, q)),
      post('/loopdeck/effekt', (d, q) => this.effektAendern(d, q)),
      { methode: 'GET', pfad: '/loopdeck/effekte', schutz: 'offen', handler: async (_q, r) => antworte(r, () => this.effekte()) },
      post('/loopdeck/leeren', (d, q) => this.leeren(d, q)),
      post('/loopdeck/mitschnitt', (d, q) => this.mitschnitt(d, q)),
      post('/loopdeck/mitschnitt_ende', (d, q) => this.mitschnittEnde(d, q)),
      { methode: 'GET', pfad: '/loopdeck/mitschnitt', schutz: 'offen', handler: async (_q, r) => antworte(r, () => this.mitschnittStand()) },
    ];
  }
}

// exported for the lanes S, H and C: load a source into a cell of a player track (index 1.5)
export function ladeZelle(b: LoopdeckBereich, track: number, zelle: number | undefined, quelle: LadeQuelle, wer: Quelle): Promise<{ track: number; zelle: number; zelle_id: string }> {
  return b.ladeZelle([track], zelle, quelle, wer);
}

// the area of a page server by its project access, so that loopsets.ts finds the one loop deck area without server.ts passing it on
const BEREICHE = new WeakMap<ProjZugang, LoopdeckBereich>();
export function loopdeckBereichVon(zugang: ProjZugang): LoopdeckBereich | undefined { return BEREICHE.get(zugang); }

export function loopdeckBereich(ctx: BereichKontext, zugang: ProjZugang, o: LoopdeckOptionen = {}): LoopdeckBereich {
  const b = new LoopdeckBereich(ctx, zugang, o);
  BEREICHE.set(zugang, b);
  return b;
}
