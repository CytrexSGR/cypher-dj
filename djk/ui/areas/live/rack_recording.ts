// Drum rack play-in (plan 2026-12-16 W3-D): the pad hits of a kit stream become a marked `stack(...)` block at the end of the stream's pattern text, with the
// rules of the live play-in (plan 2026-12-16 live-einspielen): quantise by raster, ODUB or REPL per pass, latency, start LOOP / COUNT-IN, UNDO PASS, QUANT LAST.
// The pure rules are in project/rack_take.ts (grid, block, text) and project/einspiel.ts (quantise); this file keeps the clock, the hits and the writes.
//
//   GET  /rack/aufnahme?strom=1   the state of the play-in bar: { ok, strom, an, art, raster, vel, takte, start, ab_beat, einzaehl, pass, offen, schritte, letzter_take, klick, fehler }
//   POST /rack/aufnahme           { strom?, aktion, ... }
//        aktion `start`      {art?: 'odub' | 'repl', raster?, vel?, takte?, start?: 'sofort' | 'loop' | 'vorz', klick?}  arms the stream (REC)
//        aktion `stopp`      disarms; what is pending is written first
//        aktion `einstellen` {art?, raster?, vel?, takte?, start?, klick?}  the setting alone; an armed stream quantises with it when its pass is written, so it
//                            holds for every hit not written yet (a start or pass length moves the gate at once)
//        aktion `zurueck`    UNDO PASS: the block as it was before the last written pass, byte for byte
//        aktion `nachquant`  QUANT LAST: the raw hits of the last written pass again with the setting now in force, as the same undo level
//
// A pass is `takte` bars (1, 2 or 4) of the project meter, counted from beat 0, so a pass is one cycle of the block's `.slow(takte)`. The hits of a pass are
// written ONCE, a beat before it ends (project/machine_recording.ts FLUSH_REST_BEATS), with one write of the stream's pattern text; the generator plays the
// new text from the next bar line on. A hit that waits behind the flush point goes into the next flush. The text before the block is read and kept as it is.
// Which hits of the core count as pad hits of a stream: `/e/pad` with `spur` 129..144 (the kit of stream spur - 128, W3-C) and `ton_ziel` as the pad note (`standardTreffer`).
import type http from 'node:http';
import type { Bereich, BereichKontext, Route } from '../../http/router.ts';
import { json, koerper } from '../../http/transport.ts';
import { fehlerKoerper } from '../../http/error_form.ts';
import { RACK_ROUTEN } from '../rack/contract.ts';
import { STUDIO_STREAMS } from '../../public/pult_derived.js';
import {
  EINSPIEL_VORGABE, KERN_RATE, einzaehlStart, einzaehlZahl, latenzBeats, latenzSamples, naechsterDurchlauf, VEL_ARTEN, type EinspielEinstellung, type RohEreignis, type VelArt,
} from '../../project/einspiel.ts';
import { FLUSH_REST_BEATS } from '../../project/machine_recording.ts';
import {
  EINSPIEL_ARTEN, RACK_RASTER, TAKTE_WAHL, TakeFehler, teileText, bringeAufTakte, ersetzeBlockText, leeresGitter, leseText, mischeTreffer, rasterTeilung, rohZuTreffern, schreibeBlock,
  type EinspielArt, type TakeGitter,
} from '../../project/rack_take.ts';

export type StartArt = 'sofort' | 'loop' | 'vorz';
export const START_ARTEN: readonly StartArt[] = ['sofort', 'loop', 'vorz'];
export type Quelle = 'andreas' | 'cypher';

/** What the host knows about the latency of the path to the ear (like areas/live/machine_recording.ts): rate, tempo, `ausgang_vorhalt`, the device part. */
export interface Latenz { rate: number; bpm: number; vorhalt_samples: number; versatz_samples: number }
/** One pad hit of a stream: the kit note, the velocity 1..127 (note-offs are not hits) and the core beat it arrived at. */
export interface PadTreffer { strom: number; ton: number; vel: number; beat: number }
export interface RackPadInfo { note: number; name: string; variante: number }

export interface RackAufHost {
  lese(strom: number): string;                                                            // the pattern text of the stream now ('' without one)
  schreibe(strom: number, text: string, quelle: Quelle): Promise<{ ok: true } | { ok: false; fehler: string }>;   // the evaluated write of the stream's pattern
  pads(strom: number): RackPadInfo[];                                                     // the pads of the stream's kit
  proTakt(): number;                                                                      // beats per bar of the project meter
  latenz?(): Latenz | null;                                                               // absent: the recorder builds it from /zustand/rec, /uhr and `geraeteVersatz`; null: no correction
  geraeteVersatz?(): number;                                                              // midi.versatz_samples of the device file (a pad of the device path), default 0
  klick?(a: { an: 0 | 1; ab_beat: number; takte: number }, quelle: Quelle): void;        // /k/live/klick; absent: no click
  padTreffer?(f: Record<string, unknown>): PadTreffer | null;                             // /e/pad of the core as a pad hit of a stream; default: `standardTreffer` (spur 129..144)
  jetzt?(): number;                                                                       // wall clock in ms for the /uhr extrapolation (tests pass their own)
  log(o: Record<string, unknown>): void;
}

/** `spur` of `/e/pad` (INTERFACES 4.7, rack W3-C): 129..144 is the kit of stream 1..16, a project track is 1..128. */
export const KIT_SPUR_ERSTE = 129, KIT_SPUR_LETZTE = 144;

/**
 * The default reading of `/e/pad` (fields `quelle kanal ton vel spur ton_ziel sample beat`, INTERFACES 5.8): a hit whose `spur` is the kit of a stream (129..144,
 * the stream is `spur - 128`) and whose `ton_ziel` is the pad note of that kit (0..255); a note-off (vel 0) and a hit of a project track are none.
 */
export function standardTreffer(f: Record<string, unknown>): PadTreffer | null {
  const spur = Number(f.spur), ton = typeof f.ton_ziel === 'number' ? f.ton_ziel : NaN, vel = Number(f.vel), beat = Number(f.beat);
  if (!Number.isInteger(spur) || spur < KIT_SPUR_ERSTE || spur > KIT_SPUR_LETZTE) return null;
  if (!Number.isInteger(ton) || ton < 0 || ton > 255 || !(vel > 0) || vel > 127 || !Number.isFinite(beat)) return null;
  return { strom: spur - 128, ton, vel, beat };
}

export class RackAufFehler extends Error {
  readonly code: number;
  readonly grund: string;
  constructor(code: number, grund: string, text: string) { super(text); this.name = 'RackAufFehler'; this.code = code; this.grund = grund; }
}

export interface RackAufStand {
  strom: number; an: boolean; art: EinspielArt; raster: string; vel: VelArt; takte: number; start: StartArt; ab_beat: number | null; einzaehl: number | null;
  pass: number; offen: number; schritte: number; letzter_take: boolean; klick: boolean; fehler: string | null;
}

const STUFEN_MAX = 16, PEND_MAX = 4096;
// The host stores a pattern as `text.trim() + "\n"` and its reader takes one closing newline off again (pattern_storage.mjs, pattern_state.mjs), so a block that ends the
// text reads back without its last newline. A block and a text are compared without it (a closing newline is no hand edit).
const ohneEnde = (t: string | null): string | null => (t === null ? null : t.replace(/\n+$/, ''));
type Tor = { ab: number | null; zaehlt: boolean; klick: { an: 1; ab_beat: number; takte: number } | null };
interface Letzter { roh: RohEreignis[]; vorher: string | null; art: EinspielArt }
interface StromAuf {
  an: boolean; art: EinspielArt; raster: string; vel: VelArt; takte: number; start: StartArt; ab: number | null; zaehlt: boolean;
  pend: RohEreignis[];            // the hits heard (latency taken off) and not written yet
  geflusht: number;               // the last pass whose flush point went by
  stufen: (string | null)[];      // the block text before each written pass (UNDO PASS), newest last
  letzter: Letzter | null;        // the raw hits of the newest written pass (QUANT LAST)
  zuletzt: string | null;         // the block text the rack wrote last (null: none, or taken away): UNDO and QUANT LAST leave a block alone that differs from it
  fehler: string | null;
  kette: Promise<void>;
}
const neuerStrom = (): StromAuf => ({ an: false, art: 'odub', raster: '1/16', vel: 'roh', takte: 1, start: 'sofort', ab: null, zaehlt: false, pend: [], geflusht: -Infinity,
  stufen: [], letzter: null, zuletzt: null, fehler: null, kette: Promise.resolve() });

export class RackAufnahme {
  private readonly s = new Map<number, StromAuf>();
  private uhr: { beat: number; bpm: number; ms: number } | null = null;
  private vorhalt: number | null = null;   // ausgang_vorhalt of the last /zustand/rec (samples)
  private klickAn = false;      // the CLICK setting (what the chip shows; kept from take to take)
  private klickKlingt = false;  // the continuous click is on in the core: the setting while a stream is armed, never after the take
  private generation: number | null = null;
  private readonly h: RackAufHost;
  constructor(h: RackAufHost) { this.h = h; }

  private st(strom: number): StromAuf { let x = this.s.get(strom); if (!x) { x = neuerStrom(); this.s.set(strom, x); } return x; }
  private jetztMs(): number { return (this.h.jetzt ?? Date.now)(); }
  private beatJetzt(): number | null { return this.uhr ? this.uhr.beat + (this.jetztMs() - this.uhr.ms) * this.uhr.bpm / 60000 : null; }
  private passBeats(x: StromAuf): number { return x.takte * this.h.proTakt(); }

  stand(strom: number): RackAufStand {
    const x = this.st(strom), jetzt = this.beatJetzt(), P = this.passBeats(x);
    return { strom, an: x.an, art: x.art, raster: x.raster, vel: x.vel, takte: x.takte, start: x.start, ab_beat: x.ab, pass: x.an && jetzt !== null && (x.ab === null || jetzt >= x.ab) ? Math.floor((jetzt - (x.ab ?? 0)) / P) + 1 : 0,
      einzaehl: x.zaehlt && x.ab !== null && jetzt !== null ? einzaehlZahl(jetzt, x.ab, this.h.proTakt()) : null, offen: x.pend.length, schritte: x.stufen.length,
      letzter_take: x.letzter !== null, klick: this.klickAn, fehler: x.fehler };
  }

  /** The setting alone; a refusal changes nothing. */
  einstellen(strom: number, teil: { art?: unknown; raster?: unknown; vel?: unknown; takte?: unknown; start?: unknown; klick?: unknown }, quelle: Quelle = 'andreas'): RackAufStand {
    const x = this.st(strom), neu: Partial<StromAuf> = {};
    const arg = (t: string): RackAufFehler => new RackAufFehler(400, 'argument_ungueltig', t);
    if (teil.art !== undefined) { if (!EINSPIEL_ARTEN.includes(teil.art as EinspielArt)) throw arg(`art: ${EINSPIEL_ARTEN.join(' | ')} expected`); neu.art = teil.art as EinspielArt; }
    if (teil.raster !== undefined) { if (typeof teil.raster !== 'string' || !(teil.raster in RACK_RASTER)) throw arg(`raster: one of ${Object.keys(RACK_RASTER).join(', ')} expected`); neu.raster = teil.raster; }
    if (teil.vel !== undefined) { if (!VEL_ARTEN.includes(teil.vel as VelArt)) throw arg(`vel: ${VEL_ARTEN.join(' | ')} expected`); neu.vel = teil.vel as VelArt; }
    if (teil.takte !== undefined) { if (!TAKTE_WAHL.includes(teil.takte as number)) throw arg(`takte: ${TAKTE_WAHL.join(' | ')} expected`); neu.takte = teil.takte as number; }
    if (teil.start !== undefined) { if (!START_ARTEN.includes(teil.start as StartArt)) throw arg(`start: ${START_ARTEN.join(' | ')} expected`); neu.start = teil.start as StartArt; }
    if (teil.klick !== undefined && typeof teil.klick !== 'boolean') throw arg('klick: true or false expected');
    // the gate of an armed stream moves with a new start or a new pass length; checked before anything changes
    const plan = x.an && (neu.start !== undefined || neu.takte !== undefined) ? this.tor({ ...x, ...neu } as StromAuf) : null;
    if (teil.klick !== undefined) this.setzeKlick(teil.klick as boolean, quelle);
    Object.assign(x, neu);
    if (plan) this.setzeTor(x, plan, quelle);
    return this.stand(strom);
  }

  private setzeKlick(an: boolean, quelle: Quelle): void {
    this.klickAn = an;
    this.gleicheKlick(quelle);
  }
  // the one continuous click of the core: on while the setting is on and a stream is armed (REC), off with the last take; /k/live/klick has one click for all streams
  private gleicheKlick(quelle: Quelle): void {
    const soll = this.klickAn && [...this.s.values()].some((x) => x.an);
    if (soll === this.klickKlingt) return;
    this.klickKlingt = soll;
    try { this.h.klick?.({ an: soll ? 1 : 0, ab_beat: this.beatJetzt() ?? 0, takte: 0 }, quelle); } catch (e) { this.h.log({ ereignis: 'rack_klick_fehler', text: String(e) }); }
  }

  // the start gate: SOFORT from the next hit; LOOP the next pass start; VORZ a count-in of at least one bar, then the next pass start
  private tor(x: Pick<StromAuf, 'start' | 'takte'>): Tor {
    if (x.start === 'sofort') return { ab: null, zaehlt: false, klick: null };
    const jetzt = this.beatJetzt(), proTakt = this.h.proTakt(), P = x.takte * proTakt;
    if (jetzt === null) throw new RackAufFehler(409, 'keine_uhr', 'the core clock is not known yet');
    if (x.start === 'loop') return { ab: naechsterDurchlauf(jetzt, 0, P), zaehlt: false, klick: null };
    const { ab_beat } = einzaehlStart({ jetzt, anker: 0, durchlaufBeat: P, proTakt });
    return { ab: ab_beat, zaehlt: true, klick: { an: 1, ab_beat, takte: Math.min(16, Math.max(1, Math.ceil((ab_beat - jetzt) / proTakt - 1e-9))) } };
  }
  private setzeTor(x: StromAuf, p: Tor, quelle: Quelle): void {
    x.ab = p.ab; x.zaehlt = p.zaehlt;
    if (p.klick) try { this.h.klick?.(p.klick, quelle); } catch (e) { this.h.log({ ereignis: 'rack_klick_fehler', text: String(e) }); }
  }

  /** REC on: the setting of the call is taken, the start gate set; REC off: what is pending is written, then the stream is disarmed. */
  async schalte(strom: number, an: boolean, teil: Parameters<RackAufnahme['einstellen']>[1] = {}, quelle: Quelle = 'andreas'): Promise<RackAufStand> {
    const x = this.st(strom);
    if (!an) {
      if (teil.klick !== undefined) this.einstellen(strom, { klick: teil.klick }, quelle);
      if (x.an) { x.an = false; this.einreihen(x, strom, Infinity); }
      this.gleicheKlick(quelle);
      await x.kette;
      return this.stand(strom);
    }
    const alt = { ...x }, klickAlt = this.klickAn;
    this.einstellen(strom, { ...teil, ...(teil.start === undefined ? { start: x.start } : {}) }, quelle);   // every check of the setting first
    try {
      const p = this.tor(x);
      x.an = true; x.geflusht = -Infinity; x.fehler = null;
      this.setzeTor(x, p, quelle);
    } catch (e) { Object.assign(x, alt); if (this.klickAn !== klickAlt) this.setzeKlick(klickAlt, quelle); throw e; }   // a refused start leaves the click as it was
    this.gleicheKlick(quelle);
    return this.stand(strom);
  }

  // ---- what the core reports -------------------------------------------------------------------------------------------------------------

  /** One pad hit of a stream. True when it was taken (an armed stream, past the start gate, a pad that is a hit). */
  treffer(t: PadTreffer, geraet = true): boolean {
    const x = this.s.get(t.strom);
    if (!x || !x.an) return false;
    const l = this.latenz();
    const gehoert = l ? t.beat - latenzBeats(latenzSamples(l.vorhalt_samples, geraet ? l.versatz_samples : 0), l.rate, l.bpm) : t.beat;
    if (x.ab !== null && gehoert < x.ab - 1e-6) return false;   // before the start: played, not recorded
    if (x.pend.length >= PEND_MAX) return false;
    x.pend.push({ beat: gehoert, ton: t.ton, vel: t.vel });
    return true;
  }

  /** A click of the player on a pad of the page: the core does not report it as /e/pad, so it enters here with the clock of now. What was heard is late by the output
   *  path as for a controller, the offset of a controller device does not apply. */
  klick(strom: number, ton: number, vel: number): boolean {
    const beat = this.beatJetzt();
    if (beat === null || !this.treffer({ strom, ton, vel, beat }, false)) return false;
    this.h.log({ ereignis: 'rack_klick', strom, ton, beat, ms: this.jetztMs() });
    return true;
  }

  /** The latency of the path to the ear: the host's own reading, else `ausgang_vorhalt` of /zustand/rec (the PDC is in it) and the device offset, at the tempo of the clock. */
  private latenz(): Latenz | null {
    if (this.h.latenz) return this.h.latenz();
    if (!this.uhr || !(this.uhr.bpm > 0)) return null;
    return { rate: KERN_RATE, bpm: this.uhr.bpm, vorhalt_samples: this.vorhalt ?? 0, versatz_samples: Math.max(0, this.h.geraeteVersatz?.() ?? 0) };
  }

  /** Every /uhr: the flush point of a pass (one beat before its end) writes what was played in it. */
  tick(): void {
    const beat = this.beatJetzt();
    if (beat === null) return;
    for (const [strom, x] of this.s) {
      if (!x.an || (x.ab !== null && beat < x.ab)) continue;
      const P = this.passBeats(x), j = Math.floor(beat / P);
      if (x.geflusht >= j || beat < (j + 1) * P - Math.min(FLUSH_REST_BEATS, P / 2)) continue;
      x.geflusht = j;
      if (x.pend.length > 0) this.einreihen(x, strom, j);
    }
  }

  ereignis(adresse: string, f: Record<string, unknown>): void {
    switch (adresse) {
      case '/uhr': this.uhr = { beat: Number(f.beat), bpm: Number(f.bpm), ms: this.jetztMs() }; this.tick(); break;
      case '/zustand/rec': if (typeof f.ausgang_vorhalt === 'number' && f.ausgang_vorhalt >= 0) this.vorhalt = f.ausgang_vorhalt; break;
      case '/e/pad': { const t = (this.h.padTreffer ?? standardTreffer)(f); if (t) this.treffer(t); break; }
      // a new core generation knows nothing of the old clock (the core sends /k/willkommen and then /e/neustart with the same one)
      case '/k/willkommen': case '/e/neustart': { const g = Number(f.generation); if (this.generation !== null && g !== this.generation) this.vergiss(); this.generation = g; break; }
      default: break;
    }
  }

  /** A new core generation knows nothing of the old clock: the hits are dropped, the undo levels stay (they are text). */
  vergiss(): void { this.uhr = null; this.klickKlingt = false; for (const x of this.s.values()) { x.pend = []; x.ab = null; x.zaehlt = false; x.geflusht = -Infinity; } }

  // ---- writes ----------------------------------------------------------------------------------------------------------------------------

  private einst(x: StromAuf): EinspielEinstellung { return { ...EINSPIEL_VORGABE, raster: x.raster as EinspielEinstellung['raster'], vel: x.vel, swing: 50 }; }

  private name(strom: number): (ton: number) => string | null {
    const pads = this.h.pads(strom);
    return (ton) => {
      const p = pads.find((q) => q.note === ton);
      return p ? (pads.filter((q) => q.name === p.name).length > 1 ? `${p.name}:${p.variante}` : p.name) : null;
    };
  }

  // why hits are dropped: a stream without kit pads, or a note that is no pad of its kit (null when every hit has a pad)
  private verworfen(strom: number, lot: readonly RohEreignis[]): string | null {
    const pads = this.h.pads(strom), unbekannt = [...new Set(lot.map((r) => r.ton).filter((t) => !pads.some((p) => p.note === t)))];
    if (unbekannt.length === 0) return null;
    return pads.length === 0 ? `stream ${strom} has no kit pads (play a kit stream); the hits were dropped` : `note ${unbekannt.join(', ')} is no pad of the kit of stream ${strom}; dropped`;
  }

  // the block the rack wrote last must still be the block in the text, or UNDO / QUANT LAST would take a hand edit away
  private pruefeBlock(x: StromAuf, text: string): void {
    if (ohneEnde(teileText(text).block) !== ohneEnde(x.zuletzt)) throw new TakeFehler('block_veraendert', 'the rack-take block was changed since the rack wrote it; undo would lose that change (edit it back, or delete the block to start over)');
  }

  // the grid of the text now (a new one when there is no block yet), on the pass length and the meter of the setting
  private gitter(x: StromAuf, text: string): { z: ReturnType<typeof leseText>; g: TakeGitter } {
    const z = leseText(text), proTakt = this.h.proTakt();
    if (z.gitter && z.gitter.proTakt !== proTakt) throw new TakeFehler('block_veraendert', `the take was recorded in ${z.gitter.proTakt} beats per bar, the project has ${proTakt} now; delete the rack-take block to record again`);
    return { z, g: z.gitter ? bringeAufTakte(z.gitter, x.takte) : leeresGitter({ teilung: rasterTeilung(x.raster), takte: x.takte, proTakt }) };
  }

  private einreihen(x: StromAuf, strom: number, bis: number): void {
    x.kette = x.kette.then(() => this.flushe(x, strom, bis)).catch((e) => this.h.log({ ereignis: 'rack_flush_fehler', text: String(e) }));
  }

  // one flush: the hits of the passes up to `bis` go into the grid, ONE write; a failure keeps the hits for the next flush
  private async flushe(x: StromAuf, strom: number, bis: number): Promise<void> {
    const lot = x.pend;
    if (lot.length === 0) return;
    x.pend = [];
    try {
      const text = this.h.lese(strom), { z, g } = this.gitter(x, text), hinweis = this.verworfen(strom, lot);
      const { gitter, treffer } = rohZuTreffern(lot, g, this.einst(x), { anker: 0, name: this.name(strom) });
      const jetzt = treffer.filter((t) => t.durchlauf <= bis), spaeter = treffer.filter((t) => t.durchlauf > bis);
      const warten = spaeter.map((t) => lot[t.i]);
      if (jetzt.length === 0) { x.pend = warten.concat(x.pend); x.fehler = hinweis; return; }
      const neu = schreibeBlock(text, mischeTreffer(gitter, jetzt, x.art));
      const r = ohneEnde(neu) === ohneEnde(text) ? { ok: true as const } : await this.h.schreibe(strom, neu, 'andreas');   // the pad hits are the player's own hands (/e/pad is no agent path): whoever armed the take, AUTO off does not refuse them
      if ('fehler' in r) { x.fehler = r.fehler; x.pend = lot.concat(x.pend); return; }
      x.fehler = hinweis;
      if (ohneEnde(neu) !== ohneEnde(text)) {
        x.zuletzt = teileText(neu).block;
        x.stufen.push(z.block); if (x.stufen.length > STUFEN_MAX) x.stufen.shift();
        x.letzter = { roh: jetzt.map((t) => lot[t.i]), vorher: z.block, art: x.art };
      }
      x.pend = warten.concat(x.pend);
    } catch (e) {
      x.pend = lot.concat(x.pend);
      x.fehler = e instanceof TakeFehler ? e.message : String(e);
      if (!(e instanceof TakeFehler)) throw e;
    }
  }

  private serie<T>(x: StromAuf, f: () => Promise<T>): Promise<T> {
    const lauf = x.kette.then(f);
    x.kette = lauf.then(() => {}, () => {});
    return lauf;
  }

  /** UNDO PASS: the block of before the last written pass comes back byte for byte; the text around it stays as it is now. */
  zurueck(strom: number, quelle: Quelle = 'andreas'): Promise<RackAufStand> {
    const x = this.st(strom);
    return this.serie(x, async () => {
      if (x.stufen.length === 0) throw new RackAufFehler(409, 'nichts_zurueck', 'no written pass to take back');
      const text = this.h.lese(strom), vorher = x.stufen[x.stufen.length - 1];
      let neu: string;
      try { this.pruefeBlock(x, text); neu = ersetzeBlockText(text, vorher); } catch (e) { if (e instanceof TakeFehler) throw new RackAufFehler(409, e.grund, e.message); throw e; }
      const r = await this.h.schreibe(strom, neu, quelle);   // the caller's own write: AUTO off refuses the agent here, not the player
      if ('fehler' in r) throw new RackAufFehler(409, 'schreiben_abgelehnt', r.fehler);
      x.stufen.pop(); x.letzter = null; x.fehler = null; x.zuletzt = teileText(neu).block;
      return this.stand(strom);
    });
  }

  /** QUANT LAST: the raw hits of the last written pass, quantised again with the setting now in force, as the SAME undo level. */
  nachquant(strom: number, quelle: Quelle = 'andreas'): Promise<RackAufStand> {
    const x = this.st(strom);
    return this.serie(x, async () => {
      const l = x.letzter;
      if (!l) throw new RackAufFehler(409, 'kein_letzter_take', 'no written pass to quantise again');
      const text = this.h.lese(strom);
      try {
        this.pruefeBlock(x, text);
        const zurueck = ersetzeBlockText(text, l.vorher), { g } = this.gitter(x, zurueck);
        const { gitter, treffer } = rohZuTreffern(l.roh, g, this.einst(x), { anker: 0, name: this.name(strom) });
        const neu = schreibeBlock(zurueck, mischeTreffer(gitter, treffer, l.art));
        const r = await this.h.schreibe(strom, neu, quelle);
        if ('fehler' in r) throw new RackAufFehler(409, 'schreiben_abgelehnt', r.fehler);
        x.zuletzt = teileText(neu).block;
      } catch (e) { if (e instanceof TakeFehler) throw new RackAufFehler(409, e.grund, e.message); throw e; }
      x.fehler = null;
      return this.stand(strom);
    });
  }

  /** Resolves when every queued flush, undo and quantise has run. */
  async ruhe(): Promise<void> {
    for (;;) {
      const ketten = [...this.s.values()].map((x) => x.kette);
      await Promise.all(ketten);
      if ([...this.s.values()].every((x, i) => x.kette === ketten[i])) return;
    }
  }
}

export interface RackAufnahmeBereich extends Bereich { aufn: RackAufnahme }

/** The /rack/aufnahme routes and the hook that feeds the recorder from the core's events. */
export function rackAufnahmeBereich(ctx: Pick<BereichKontext, 'log' | 'quelle' | 'kiGestoppt'>, host: Omit<RackAufHost, 'log'> & { log?: RackAufHost['log'] }, opt: { stroeme?: readonly number[] } = {}): RackAufnahmeBereich {
  const stroeme = opt.stroeme ?? [...STUDIO_STREAMS];
  const aufn = new RackAufnahme({ ...host, log: host.log ?? ((o) => ctx.log(o)) });
  const stromVon = (v: unknown): number => {
    const s = v === undefined || v === null || v === '' ? 1 : typeof v === 'string' ? Number(v) : v;
    if (typeof s !== 'number' || !Number.isInteger(s) || !stroeme.includes(s)) throw new RackAufFehler(400, 'argument_ungueltig', `strom: one of ${stroeme.join(', ')} expected`);
    return s;
  };
  const antwort = async (a: http.ServerResponse, f: () => unknown | Promise<unknown>): Promise<void> => {
    try { json(a, 200, await f()); } catch (e) {
      if (e instanceof RackAufFehler) { ctx.log({ typ: 'rack_aufnahme_abgelehnt', grund: e.grund }); return json(a, e.code, fehlerKoerper(e.grund, e.message)); }
      ctx.log({ typ: 'rack_aufnahme_fehler', fehler: (e as Error)?.message ?? String(e) });
      json(a, 500, fehlerKoerper('rack_aufnahme_fehler', 'the play-in failed; see the log'));
    }
  };
  const post = async (d: Record<string, unknown>): Promise<unknown> => {
    const quelle = ctx.quelle(), strom = stromVon(d.strom);
    if (quelle === 'cypher' && ctx.kiGestoppt()) throw new RackAufFehler(409, 'ki_gestoppt', 'the agent is stopped');
    const teil = { art: d.art, raster: d.raster, vel: d.vel, takte: d.takte, start: d.start, klick: d.klick };
    switch (d.aktion) {
      case 'start': return { ok: true, ...(await aufn.schalte(strom, true, teil, quelle)) };
      case 'stopp': return { ok: true, ...(await aufn.schalte(strom, false, teil, quelle)) };
      case 'einstellen': return { ok: true, ...aufn.einstellen(strom, teil, quelle) };
      case 'zurueck': return { ok: true, ...(await aufn.zurueck(strom, quelle)) };
      case 'nachquant': return { ok: true, ...(await aufn.nachquant(strom, quelle)) };
      default: throw new RackAufFehler(400, 'argument_ungueltig', 'aktion: start | stopp | einstellen | zurueck | nachquant expected');
    }
  };
  const routen = (): Route[] => [
    { ...RACK_ROUTEN.aufnahme_lesen, schutz: 'offen', handler: (_q, a, url) => antwort(a, () => ({ ok: true, ...aufn.stand(stromVon(url.searchParams.get('strom'))) })) },
    { ...RACK_ROUTEN.aufnahme, schutz: 'fremdePost', handler: async (q, a) => {
      let d: Record<string, unknown>;
      try { d = await koerper(q); } catch { return json(a, 400, fehlerKoerper('json', 'the body is no JSON object')); }
      await antwort(a, () => post(d));
    } },
  ];
  return { name: 'rack_aufnahme', routen, ereignis: (adresse, f) => aufn.ereignis(adresse, f), aufn };
}
