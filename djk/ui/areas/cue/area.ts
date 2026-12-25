// CUE: hear a loop cell, a SEQ pattern or a machine pattern on the headphones before it goes live. It plays on the one pre-listener (ui/prelisten.ts,
// cue only, never master), from the next bar, computed at the live tempo (areas/cue/render.ts). Nothing of the project is written.
//   POST /cue {loop: {track 1..8, zelle 1..8}} | {seq: {platz, spur_id}} | {maschine: {platz, muster 1..16, spur?}}   -> {ok, cue, pegel, hinweise?}
//   POST /cue {aus: true}                                                                                            -> {ok, cue: null}
//   GET  /cue                                                                                                        -> {cue: null | Cue}
// Cue = {ziel, name, phase: 'rendering' | 'waiting' | 'playing', bpm, beats (null = one-shot)}; every change goes out as the event {a: 'cue', f}.
// One CUE at a time: another one replaces it; the same one sent again is computed again and handed over only if it sounds different. It ends when the
// thing starts for real or is gone, when the pre-listener is used otherwise or loses the headphones, and after a one-shot. A new tempo (over 0.01 bpm)
// or a changed project renders again and hands over on a bar without a gap; while a start or a handover waits for its bar nothing new begins (a second
// handover would pause the only sounding voice). Refusals are {ok: false, grund, text}.
import type http from 'node:http';
import path from 'node:path';
import type { BereichKontext, Route } from '../../http/router.ts';
import { json } from '../../http/transport.ts';
import { leseKoerper } from '../proj/area.ts';
import { taktZiel, VorhoerFehler, type Element, type Vorhoeren } from '../../prelisten.ts';
import { masterBeats } from '../../project/machine_ausrollen.ts';
import { istHalten, LOOP_ZELLEN, MASCHINEN_ZELLEN, type Projekt, type Spur } from '../../project/model.ts';
import { playerOf } from '../live/loop_view.ts';
import { PLAYER_TRACKS } from '../live/loop_address.ts';
import { isPlace, pultPlaceIds } from '../../../contract/pult.ts';
import { CueFehler, klemmeTempo, loopMaterial, machineMaterial, platzFehler, RATE, seqMaterial, type CueCache, type CueMaterial } from './render.ts';
import type { rendereProjektDatei } from '../../project/render_file.ts';

// a loop left at another tempo runs away without limit (0.4 % = 400 ms in 80 s); under this it is the jitter of a clock
export const TEMPO_TOLERANCE_BPM = 0.01;
// refusals of a new computation that say the target is not there any more
const WEG: ReadonlySet<string> = new Set(['zelle_leer', 'kein_loopdeck', 'kein_liveprojekt', 'spur_unbekannt', 'quelle_unbekannt', 'seq_leer', 'muster_leer',
  'maschine_fehlt', 'argument_ungueltig', 'cue_still']);
export type CueZiel =
  | { loop: { track: number; zelle: number } }
  | { seq: { platz: number; spur_id: string } }
  | { maschine: { platz: number; muster: number; spur?: number } };
export interface Cue { ziel: CueZiel; name: string; phase: 'rendering' | 'waiting' | 'playing'; bpm: number; beats: number | null }
type Antwort = { code: number; j: Record<string, unknown> };
type Uhr = { beat: number; bpm: number; mono_ns: number | bigint };
type LoopLauf = { zelle: number | null; ab_beat: number; wartend: { zelle: number | null; ab_beat: number } | null };
type MaschinenLauf = { muster: number | null; ab_beat: number; wartend: { muster: number | null; ab_beat: number } | null };

export interface CueHost {
  vorhoeren: Pick<Vorhoeren, 'bereit' | 'neuerKlick' | 'gilt' | 'spiele' | 'uebergib' | 'stoppe' | 'pausiere' | 'stand'>;
  uhr(): Uhr | null;
  proTakt(): number;
  projekt(): Projekt | null;
  regler(pfad: string): number | undefined;
  arbeitsordner(): string;                            // the decoded audio of the cells lies in <it>/audio
  cache: CueCache;
  loopLauf(track: number): LoopLauf | null;           // what the loop player track plays or waits for
  maschineLauf(platz: number, spur?: number): MaschinenLauf | null;
  maschineKopie(platz: number, quelle: 'andreas' | 'cypher'): Projekt;   // the machine of a place as a box, with its live knob values
  kits?: string;
  render?: typeof rendereProjektDatei;                // test seams
  rubberband?: string[];
  jetztNs?(): number;
  pollMs?: number;
}

const TEXTE: Record<string, string> = {
  kein_kopfhoerer: 'No headphone output: the cue of the mixer is not connected to any device. Nothing was started.',
  kern_ohne_vorhoerkanal: 'The running audio core has no headphone preview channel. Nothing was started.',
  ueberholt: 'Another preview came first.',
};
class Ablehnung extends Error {
  readonly code: number; readonly grund: string; readonly text: string;
  constructor(code: number, grund: string, text: string) { super(grund); this.code = code; this.grund = grund; this.text = text; }
}
const falsch = (text: string): Ablehnung => new Ablehnung(400, 'argument_ungueltig', text);
function ganz(x: unknown, k: string, von: number, bis: number): number {
  if (typeof x !== 'number' || !Number.isInteger(x) || x < von || x > bis) throw falsch(`${k}: integer ${von}..${bis} expected`);
  return x;
}
function platzVon(x: unknown): number {
  if (typeof x !== 'number' || !isPlace(x)) throw falsch('platz: a DJ place expected');
  return x;
}
function teil(x: unknown, k: string, felder: string[]): Record<string, unknown> {
  if (x === null || typeof x !== 'object' || Array.isArray(x) || Object.keys(x).some((f) => !felder.includes(f))) throw falsch(`${k}: {${felder.join(', ')}} expected`);
  return x as Record<string, unknown>;
}
function liesZiel(d: Record<string, unknown>): CueZiel {
  const art = Object.keys(d);
  if (art.length === 1 && art[0] === 'loop') {
    const x = teil(d.loop, 'loop', ['track', 'zelle']);
    return { loop: { track: ganz(x.track, 'track', 1, PLAYER_TRACKS), zelle: ganz(x.zelle, 'zelle', 1, LOOP_ZELLEN) } };
  }
  if (art.length === 1 && art[0] === 'seq') {
    const x = teil(d.seq, 'seq', ['platz', 'spur_id']);
    if (typeof x.spur_id !== 'string' || x.spur_id === '') throw falsch('spur_id: the id of a pattern track expected');
    return { seq: { platz: platzVon(x.platz), spur_id: x.spur_id } };
  }
  if (art.length === 1 && art[0] === 'maschine') {
    const x = teil(d.maschine, 'maschine', ['platz', 'muster', 'spur']);
    return { maschine: { platz: platzVon(x.platz), muster: ganz(x.muster, 'muster', 1, MASCHINEN_ZELLEN),
      ...(x.spur === undefined ? {} : { spur: ganz(x.spur, 'spur', 1, 16) }) } };
  }
  throw falsch('one of loop, seq, maschine or aus: true expected');
}

interface Aktiv {
  cue: Cue; klick: number; nr: number;
  merke: string | null;        // the start of the thing as it was when the CUE began (a later start ends the CUE)
  startBeat: number;           // core beat of the first sample of the loop
  zielNs: number | null;       // the bar the start or the last handover waits for
  neu: boolean;                // it is being computed again
  quelle: 'andreas' | 'cypher';
  key: string;                 // the content of the audio that plays (areas/cue/render.ts)
  projekt: Projekt | null;     // the project state that audio was computed from: a command gives a new object
  rev: number | undefined;
}

// a loop file runs on behind its pass (render.ts GUARD_FRAMES): the loop ends at the pass
function element(m: CueMaterial, bpm: number): Element {
  const e = { pfad: m.datei, sha: `cue-${m.key}`, bpm };
  return m.frames === null ? { ...e, typ: 'oneshot' } : { ...e, typ: 'loop', loop_to_s: m.frames / RATE };
}

export class CueBereich {
  readonly name = 'cue';
  private readonly ctx: BereichKontext;
  private readonly h: CueHost;
  private aktiv: Aktiv | null = null;
  private nr = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private tickt = false;
  private abbruch: AbortController | null = null;
  constructor(ctx: BereichKontext, h: CueHost) { this.ctx = ctx; this.h = h; }

  private jetzt(): number { return (this.h.jetztNs ?? (() => Number(process.hrtime.bigint())))(); }
  private melde(): void { this.ctx.verteile({ a: 'cue', f: this.aktiv ? { ...this.aktiv.cue } : null }); }
  stand(): Antwort { return { code: 200, j: { cue: this.aktiv ? { ...this.aktiv.cue } : null } }; }

  ende(): void { this.abbruch?.abort(); this.vergiss(false); }
  // the state goes; `stoppen` also silences the voice (only when it is still ours). A voice taken by a click that has not replaced our sound (it still
  // renders, or it failed) goes quiet as well: nothing could stop that loop any more
  private vergiss(stoppen: boolean): void {
    const a = this.aktiv;
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    if (!a) return;
    this.aktiv = null; this.nr++;
    this.abbruch?.abort(); this.abbruch = null;
    if (!this.h.vorhoeren.gilt(a.klick)) this.h.vorhoeren.pausiere(`cue-${a.key}`);
    else if (stoppen) this.h.vorhoeren.stoppe();
    this.melde();
  }

  private bpm(): number {
    const u = this.h.uhr();
    return klemmeTempo(u && u.bpm > 0 ? u.bpm : this.h.projekt()?.tempo_bpm ?? 128);
  }
  private beatBei(ns: number): number {
    const u = this.h.uhr();
    return u && u.bpm > 0 ? u.beat + ((ns - Number(u.mono_ns)) / 1e9) * u.bpm / 60 : 0;
  }
  private taktNs(): number | null { return taktZiel(this.h.uhr(), this.h.proTakt(), this.jetzt()); }

  private brauchProjekt(): Projekt {
    const p = this.h.projekt();
    if (!p?.live) throw new Ablehnung(409, 'kein_liveprojekt', 'The live set is not open.');
    return p;
  }
  private zelle(z: { track: number; zelle: number }): { spur: Spur; wert: NonNullable<Spur['zellen']>[number] } {
    const spur = playerOf(this.brauchProjekt())?.tracks[z.track - 1];
    if (!spur) throw new Ablehnung(409, 'kein_loopdeck', 'There is no loop player.');
    const wert = spur.zellen?.[z.zelle - 1];
    if (!wert || istHalten(wert)) throw new Ablehnung(409, 'zelle_leer', 'That cell is empty.');
    return { spur, wert };
  }
  private folge(z: { platz: number; spur_id: string }): Spur {
    const s = this.brauchProjekt().spuren.find((x) => x.id === z.spur_id);
    if (!s) throw new Ablehnung(409, 'spur_unbekannt', 'That pattern is not there any more.');
    return s;
  }
  private nameVon(z: CueZiel): string {
    if ('loop' in z) { const w = this.zelle(z.loop).wert; return w && !istHalten(w) ? w.name : ''; }
    if ('seq' in z) return this.folge(z.seq).name;
    this.brauchProjekt();
    const m = z.maschine;
    return `Machine ${pultPlaceIds[m.platz - 1]}${m.spur === undefined ? '' : ` unit ${m.spur}`} pattern ${m.muster}`;
  }

  // the run of the thing: null = it does not run or wait; any other value names one start
  private lauf(z: CueZiel): string | null {
    if ('loop' in z) {
      const l = this.h.loopLauf(z.loop.track);
      if (l?.wartend?.zelle === z.loop.zelle) return String(l.wartend.ab_beat);
      return l?.zelle === z.loop.zelle ? String(l.ab_beat) : null;
    }
    if ('seq' in z) {
      const s = this.h.projekt()?.spuren.find((x) => x.id === z.seq.spur_id);
      return s && !s.mute ? 'on' : null;
    }
    const l = this.h.maschineLauf(z.maschine.platz, z.maschine.spur);
    if (l?.wartend?.muster === z.maschine.muster) return String(l.wartend.ab_beat);
    return l?.muster === z.maschine.muster ? String(l.ab_beat) : null;
  }

  private async rechne(z: CueZiel, bpm: number, quelle: 'andreas' | 'cypher', signal: AbortSignal, behalte: string[]): Promise<CueMaterial> {
    const p = this.brauchProjekt();
    const gemeinsam = { bpm, arbeit: path.join(this.h.arbeitsordner(), 'cue'), signal, behalte, ...(this.h.kits !== undefined ? { kits: this.h.kits } : {}),
      ...(this.h.render ? { render: this.h.render } : {}) };
    if ('loop' in z) {
      const w = this.zelle(z.loop).wert;
      if (!w || istHalten(w)) throw new Ablehnung(409, 'zelle_leer', 'That cell is empty.');
      return loopMaterial(this.h.cache, { zelle: w, f32: path.join(this.h.arbeitsordner(), 'audio', `${w.sha256}.f32`), bpm, projektBpm: p.tempo_bpm,
        signal, behalte, ...(this.h.rubberband ? { rubberband: this.h.rubberband } : {}) });
    }
    if ('seq' in z) return seqMaterial(this.h.cache, { ...gemeinsam, projekt: p, platz: z.seq.platz, spurId: this.folge(z.seq).id });
    const m = z.maschine;
    const kopie = structuredClone(this.h.maschineKopie(m.platz, quelle));
    const gruppe = (kopie.gruppen ?? []).find((g) => g.maschine);
    const spuren = kopie.spuren.filter((s) => s.ausgang?.id === gruppe?.id && s.mzellen);
    if (m.spur !== undefined) {
      if (!spuren[m.spur - 1]) throw falsch(`spur ${m.spur}: this machine has ${spuren.length} tracks`);
      spuren.forEach((s, i) => { if (i !== m.spur! - 1) s.mzellen![m.muster - 1] = null; });
    }
    const zellen = spuren.map((s) => s.mzellen![m.muster - 1] ?? null);
    if (!gruppe?.maschine || !zellen.some((x) => x && x.noten.length > 0)) throw new Ablehnung(409, 'muster_leer', 'That pattern is empty.');
    return machineMaterial(this.h.cache, { ...gemeinsam, modul: kopie, muster: m.muster, beats: masterBeats(gruppe.maschine, zellen) });
  }

  private hinweise(m: CueMaterial): string[] {
    const aus = [...m.hinweise];
    if ((this.h.regler('cue/mix') ?? -1) >= 1) aus.push('The headphone mix is fully on the master: turn PHONES MIX toward CUE to hear it.');
    if ((this.h.regler('cue/pegel') ?? -12) <= -200) aus.push('The headphone level is off.');
    return aus;
  }

  async anfrage(d: Record<string, unknown>): Promise<Antwort> {
    const quelle = this.ctx.quelle();   // before the first await
    try {
      if (d.aus !== undefined) {
        if (d.aus !== true || Object.keys(d).length !== 1) throw falsch('aus: true alone expected');
        this.vergiss(true);
        return { code: 200, j: { ok: true, cue: null } };
      }
      const ziel = liesZiel(d);
      if (quelle === 'cypher' && this.ctx.kiGestoppt()) throw new Ablehnung(409, 'ki_gestoppt', 'Stop Cypher is set.');
      const name = this.nameVon(ziel);
      await this.h.vorhoeren.bereit();
      const a = this.aktiv;
      if (a && this.h.vorhoeren.gilt(a.klick) && JSON.stringify(a.cue.ziel) === JSON.stringify(ziel)) {
        // the same again: left running, handed over if it sounds different by now (a knob was turned). A target that emptied ends it here, and the
        // start below gives its refusal.
        if (!this.wartet(a)) await this.neuRechnen(a, this.bpm());
        if (this.aktiv === a) return { code: 200, j: { ok: true, cue: { ...a.cue } } };
      }
      this.vergiss(true);
      return await this.starte(ziel, name, quelle);
    } catch (e) {
      if (e instanceof Ablehnung || e instanceof CueFehler) return { code: e.code, j: { ok: false, grund: e.grund, text: e.text } };
      if (e instanceof VorhoerFehler) {
        return { code: e.code, j: { ok: false, grund: e.fehler, text: TEXTE[e.fehler] ?? `The preview player could not start (${e.fehler}). Nothing was started.` } };
      }
      const g = (e as { grund?: string }).grund;
      if (typeof g === 'string') return { code: 409, j: { ok: false, grund: g, text: (e as Error).message } };
      this.ctx.log({ typ: 'cue_fehler', fehler: (e as Error).message });
      const voll = platzFehler(e);
      if (voll) return { code: voll.code, j: { ok: false, grund: voll.grund, text: voll.text } };
      return { code: 500, j: { ok: false, grund: 'cue_fehler', text: (e as Error).message } };
    }
  }

  private async starte(ziel: CueZiel, name: string, quelle: 'andreas' | 'cypher'): Promise<Antwort> {
    const nr = ++this.nr, klick = this.h.vorhoeren.neuerKlick(), bpm = this.bpm();
    const p = this.h.projekt();
    const a: Aktiv = { cue: { ziel, name, phase: 'rendering', bpm, beats: null }, klick, nr, merke: this.lauf(ziel), startBeat: 0, zielNs: null, neu: false,
      quelle, key: '', projekt: p, rev: p?.rev };
    this.aktiv = a;
    const abbruch = new AbortController();
    this.abbruch = abbruch;
    this.timer = setInterval(() => { void this.takt(); }, this.h.pollMs ?? 200);
    this.timer.unref?.();
    this.melde();
    const ueberholt = (): boolean => this.aktiv !== a || !this.h.vorhoeren.gilt(klick);
    try {
      const m = await this.rechne(ziel, bpm, quelle, abbruch.signal, []);
      if (ueberholt()) throw new Ablehnung(409, 'ueberholt', TEXTE.ueberholt);
      const r = await this.h.vorhoeren.spiele(element(m, bpm), klick, () => this.taktNs(), () => 0);
      if (ueberholt()) throw new Ablehnung(409, 'ueberholt', TEXTE.ueberholt);
      a.key = m.key;
      a.zielNs = r.ziel_ns;
      a.startBeat = this.beatBei(r.ziel_ns ?? this.jetzt());
      if (r.ziel_ns !== null) a.startBeat = Math.round(a.startBeat);   // a timed start is a bar line
      a.cue = { ...a.cue, phase: r.ziel_ns === null ? 'playing' : 'waiting', beats: m.beats };
      this.melde();
      const hinweise = this.hinweise(m);
      return { code: 200, j: { ok: true, cue: { ...a.cue }, pegel: { rms_db: m.rms_db, peak_db: m.peak_db }, ...(hinweise.length ? { hinweise } : {}) } };
    } catch (e) {
      const abgebrochen = abbruch.signal.aborted;   // before vergiss, which aborts as well
      if (this.aktiv === a) this.vergiss(false);
      if (abgebrochen) throw new Ablehnung(409, 'ueberholt', TEXTE.ueberholt);
      throw e;
    }
  }

  // the audio is not there yet, or the start or the last handover still waits for its bar: nothing new begins
  private wartet(a: Aktiv): boolean { return a.cue.phase === 'rendering' || a.neu || (a.zielNs !== null && this.jetzt() < a.zielNs); }

  // The tempo or the content of the target may have changed: computed again, and a different sound hands over on a bar at the same place of the loop.
  // A target that is gone ends the CUE; any other refusal is logged and thrown, and the old loop plays on.
  private async neuRechnen(a: Aktiv, bpm: number): Promise<void> {
    a.neu = true;
    const signal = this.abbruch?.signal ?? new AbortController().signal;
    try {
      const p = this.h.projekt();
      a.projekt = p; a.rev = p?.rev;
      const name = this.nameVon(a.cue.ziel);
      const m = await this.rechne(a.cue.ziel, bpm, a.quelle, signal, []);
      if (this.aktiv !== a || !this.h.vorhoeren.gilt(a.klick)) return;
      let beats = a.cue.beats;
      if (m.key !== a.key) {
        if (m.beats === null) return this.vergiss(true);   // it plays once now: the loop is over
        const neu = (beats = m.beats);
        const r = await this.h.vorhoeren.uebergib(element(m, bpm), a.klick, () => this.taktNs(), (ns) => {
          const seit = this.beatBei(ns ?? this.jetzt()) - a.startBeat;
          const phase = ((seit % neu) + neu) % neu;
          return neu - phase < 1e-3 ? 0 : (phase * 60) / bpm;
        });
        if (this.aktiv !== a) return;
        a.key = m.key; a.zielNs = r.ziel_ns;
      } else if (name === a.cue.name && bpm === a.cue.bpm) return;
      a.cue = { ...a.cue, name, bpm, beats };
      this.melde();
    } catch (e) {
      if (this.aktiv !== a) return;
      const grund = (e as { grund?: string }).grund ?? '';
      if (WEG.has(grund)) return this.vergiss(true);
      if (grund === 'zelle_laedt') { a.projekt = null; return; }   // the new audio is still decoding: asked again on the next poll
      a.cue = { ...a.cue, bpm };
      this.ctx.log({ typ: 'cue_neu_fehler', fehler: (e as Error).message });
      throw e;
    } finally { a.neu = false; }
  }

  private async takt(): Promise<void> {
    const a = this.aktiv;
    if (!a || this.tickt) return;
    this.tickt = true;
    try {
      if (!this.h.vorhoeren.gilt(a.klick)) return this.vergiss(false);   // the library, a kit or a stop took the voice
      const lauf = this.lauf(a.cue.ziel);
      if (lauf === null) a.merke = null;
      else if (lauf !== a.merke) return this.vergiss(true);             // it starts for real
      if (a.cue.phase === 'rendering') return;
      const s = await this.h.vorhoeren.stand();
      if (this.aktiv !== a) return;
      if (!s.kopfhoerer || !s.spielt) return this.vergiss(true);        // headphones gone, or the one-shot is over
      if (a.cue.phase === 'waiting' && (a.zielNs === null || this.jetzt() >= a.zielNs)) { a.cue = { ...a.cue, phase: 'playing' }; this.melde(); }
      if (this.wartet(a)) return;
      const p = this.h.projekt(), bpm = this.bpm();
      const tempo = a.cue.beats !== null && Math.abs(bpm - a.cue.bpm) > TEMPO_TOLERANCE_BPM;
      if (tempo || p !== a.projekt || p?.rev !== a.rev) void this.neuRechnen(a, tempo ? bpm : a.cue.bpm).catch(() => { /* logged there */ });
    } catch (e) {
      this.ctx.log({ typ: 'cue_takt_fehler', fehler: (e as Error).message });
    } finally { this.tickt = false; }
  }

  routen(): Route[] {
    return [
      { methode: 'GET', pfad: '/cue', schutz: 'offen', handler: async (_q: http.IncomingMessage, a: http.ServerResponse) => { json(a, 200, this.stand().j); } },
      { methode: 'POST', pfad: '/cue', schutz: 'fremdePost', handler: async (q, a) => {
        try { const r = await this.anfrage(await leseKoerper(q)); json(a, r.code, r.j); } catch (e) {
          json(a, 400, { ok: false, grund: 'argument_ungueltig', text: (e as Error).message });
        }
      } },
    ];
  }
}
