// GRAB: POST /grab {place, bars?: 1|2|4, slices?: 8|16, box?: 1..8}
// A piece of what a place (A to H) or the loop player (place 9) plays becomes a new break track in a free groove box, playing on the beat.
//   1. the loop recorder takes the strip in front of its fader (so a closed channel can be grabbed), from the next multiple of the take length:
//      1 bar from the next bar line, 2 and 4 bars from the next 2- or 4-bar block. Nothing keeps what has already sounded, so it is always the next one.
//   2. the take (stored at 128 BPM) is stretched back to the tempo it was played at, kept as a sampler cut and cut into equal slices
//   3. one undo step writes a break track (SLICE mode, note n plays slice n) with a pattern that plays the slices in order into a box:
//      the box named in the request, else the box in front, else an earlier Grab box, else a new free box on the next free place
//   4. that one track is started on the next multiple of the take length, so it sits where it was taken. Nothing else is started or stopped.
// A new track on a channel that is open, in the box it was taken from, or beside a track that is on is written muted: nothing that sounds changes
// by grabbing, and two breaks never lie on top of each other when a fader opens.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { BereichKontext, Route } from '../../http/router.ts';
import { json } from '../../http/transport.ts';
import { isPlace, pultContainerPfad, pultContainerPlayer, pultMachinePlaces, pultPlaceIds, pultPlaceKinds, pultPlaceNumbers } from '../../../contract/pult.ts';
import { BefehlFehler, fuehreListeAus } from '../../project/commands.ts';
import { KitFehler } from '../../project/kit_storage.ts';
import type { Projekt } from '../../project/model.ts';
import { MASCHINE_SPUREN_MAX } from '../../project/model_types.ts';
import { loopRecErlaubt } from '../../project/taktart_live.ts';
import { legeSchnitt, samplerOrdner, SchnittFehler } from '../../sampler/schnitt.ts';
import { prepareSound, type KlangOrdner } from '../../sampler/bar_sound.ts';
import { dehnen } from '../../wave/dehnen.ts';
import { alsAntwort, leseKoerper, type ProjZugang } from '../proj/area.ts';
import { ProjFehler, type Antwort } from '../proj/session.ts';
import { ersterEinsatz, mitEinblendung, nimmAuf, type AufnahmeHaken } from '../rack/resample.ts';
import { maschineAm } from './machine_am.ts';
import type { MaschinenBereich } from './machine.ts';
import type { PlatzNr } from './machine_arg.ts';

type Quelle = 'andreas' | 'cypher';
export const GRAB_BARS: readonly number[] = [1, 2, 4];
export const GRAB_SLICES: readonly number[] = [8, 16];
/** The name of a box GRAB made: later grabs go into it while it has room. */
export const GRAB_BOX = 'Grab';
const FIELDS = ['place', 'bars', 'slices', 'box'];
const LOOP_BPM = 128, LOOP_FRAMES_PER_BEAT = 22500;
const LEAD_BEATS = 0.5;   // the start must lie ahead of the clock the server last heard

export interface GrabOptions {
  maschine(): MaschinenBereich;
  /** The loop recorder; its takes are made in front of the fader of the strip. Absent: this server cannot record. */
  recorder?: AufnahmeHaken;
  kanalOffen(channel: string): boolean;
  /** A track is loaded on the player of this place. */
  deckLoaded(place: number): boolean;
  clock?(): string;                                 // HHMM for the name of a grab (tests)
}

/** A place as the box choice sees it. */
export interface PlaceView { typ: string; box?: { typ: string; name: string; tracks: number } }
export interface Choice { place: number; neu: boolean }

const KIND_ORDER: readonly string[] = ['module', 'pad', 'deck'];   // new boxes go to the module places first, the decks last

/** Where a grab goes; null when there is no box with room and no free place. `source` is the place grabbed from (9: the loop player). */
export function chooseBox(o: { places: PlaceView[]; source: number; front: number | null; wanted?: number;
  open(place: number): boolean; loaded(place: number): boolean }): Choice | null {
  const view = (n: number): PlaceView => o.places[n - 1] ?? { typ: 'leer' };
  const room = (n: number): boolean => view(n).box?.typ === 'frei' && view(n).box!.tracks < MASCHINE_SPUREN_MAX;
  const free = (n: number): boolean => view(n).typ === 'leer' || (view(n).typ === 'track' && !o.loaded(n) && !o.open(n));
  if (o.wanted !== undefined) return room(o.wanted) ? { place: o.wanted, neu: false } : free(o.wanted) ? { place: o.wanted, neu: true } : null;
  if (o.front !== null && o.front !== o.source && room(o.front)) return { place: o.front, neu: false };
  const all = Array.from({ length: pultMachinePlaces }, (_, i) => i + 1);
  const earlier = all.find((n) => n !== o.source && room(n) && view(n).box!.name.startsWith(GRAB_BOX));
  if (earlier !== undefined) return { place: earlier, neu: false };
  const rank = (n: number): number => (o.open(n) ? KIND_ORDER.length : 0) + KIND_ORDER.indexOf(pultPlaceKinds[n - 1]!);
  const next = all.filter(free).sort((a, b) => rank(a) - rank(b) || a - b)[0];
  if (next !== undefined) return { place: next, neu: true };
  const last = all.find(room);   // every place is taken: any free box with room, the source box included
  return last === undefined ? null : { place: last, neu: false };
}

const letter = (n: number): string => pultPlaceIds[n - 1]!;
const alreadyRunning = (n: number): string => `A grab of ${letter(n)} is running already.`;
const bad = (text: string): never => { throw new ProjFehler(400, 'argument_ungueltig', { text }); };
const noBox = (wanted?: number): ProjFehler => new ProjFehler(409, 'platz_belegt', { text: wanted === undefined
  ? 'no groove box with room and no free place: clear a place or close a channel' : `place ${letter(wanted)} is neither a free box with room nor a free place` });

// refusals of the recorder, the cutter and the project commands carry their sentence to the caller
function asProj(e: unknown): never {
  if (e instanceof KitFehler || e instanceof SchnittFehler) throw new ProjFehler(e.code, e.grund, { text: e.text });
  if (e instanceof BefehlFehler) throw new ProjFehler(409, e.grund, { text: e.detail, detail: e.detail });
  throw e;
}

export class GrabArea {
  readonly name = 'grab';
  private readonly ctx: BereichKontext;
  private readonly zugang: ProjZugang;
  private readonly o: GrabOptions;
  private readonly running = new Map<string, { abgebrochen: boolean }>();   // takes being waited for, by loop name
  private readonly grabbing = new Set<number>();   // places a grab is in progress for: a second press must not write the same break twice

  constructor(ctx: BereichKontext, zugang: ProjZugang, o: GrabOptions) { this.ctx = ctx; this.zugang = zugang; this.o = o; }

  // the core reports a take it gave up (a tempo change, a write error); after a restart it knows none
  ereignis(adresse: string, f: Record<string, unknown>): void {
    if (adresse === '/e/neustart') for (const l of this.running.values()) l.abgebrochen = true;
    const l = adresse === '/e/mitschnitt' && Number(f.status) !== 0 ? this.running.get(String(f.name)) : undefined;
    if (l) l.abgebrochen = true;
  }

  routen(): Route[] {
    return [{ methode: 'POST', pfad: '/grab', schutz: 'fremdePost', handler: async (q, r) => {
      const quelle = this.ctx.quelle() as Quelle;   // before the await
      let a: Antwort;
      try { a = await this.grab(await leseKoerper(q), quelle); } catch (e) { a = alsAntwort(e, this.ctx); }
      json(r, a.code, a.j);
    } }];
  }

  /** A learned controller key (`modul/grab/<A..H|L>`): one bar in 16 slices, as the human's hand. The message line of the page says what happens. */
  learned(place: number): void {
    const say = (text: string): void => this.ctx.verteile({ a: 'notice', f: { text } });
    if (this.grabbing.has(place)) return say(alreadyRunning(place));
    say(`Grabbing 1 bar of ${letter(place)}, from the next bar line …`);
    const answer = (a: Antwort): void => { const j = a.j as { text?: string; fehler?: string }; say(a.code === 200 ? j.text! : `GRAB ${letter(place)}: ${j.text ?? j.fehler ?? 'refused'}`); };
    void this.grab({ place }, 'andreas').then(answer, (e) => answer(alsAntwort(e, this.ctx)));
  }

  private live(): Projekt {
    const p = this.zugang.offen()?.projekt;
    if (!p?.live || !p.plaetze) throw new ProjFehler(409, 'kein_liveprojekt');
    return p;
  }

  private choose(p: Projekt, source: number, wanted?: number): Choice {
    const places: PlaceView[] = p.plaetze!.slice(0, pultMachinePlaces).map((e, i) => {
      const m = e.typ === 'maschine' ? maschineAm(p, (i + 1) as PlatzNr) : null;
      return { typ: e.typ, ...(m ? { box: { typ: m.m.typ, name: m.g.name, tracks: m.spuren.length } } : {}) };
    });
    const front = this.o.maschine().aufnahmeEinheit()?.platz ?? null;
    const c = chooseBox({ places, source, front, ...(wanted === undefined ? {} : { wanted }),
      open: (n) => this.o.kanalOffen(pultContainerPfad[n - 1]!),
      loaded: (n) => pultContainerPlayer[n - 1] !== null && this.o.deckLoaded(n) });
    if (!c) throw noBox(wanted);
    return c;
  }

  /** The take of `beats` beats of the strip of `place`, at the tempo it was played at. */
  private async take(place: number, bars: number, beats: number): Promise<{ data: Float32Array; bpm: number }> {
    const haken = this.o.recorder;
    if (!haken) throw new ProjFehler(503, 'aufnahme_nicht_verfuegbar', { text: 'this server has no recorder; GRAB needs the studio core' });
    const name = `gr-${randomBytes(4).toString('hex')}`;
    const lauf = { abgebrochen: false };
    this.running.set(name, lauf);   // before the start: the core's report can come early
    const folder = path.join(haken.loopOrdner(), name);
    try {
      await nimmAuf(haken, { beats, name, quelle: `container/${place}` }, bars, lauf);
      const meta = JSON.parse(fs.readFileSync(path.join(folder, 'loop.json'), 'utf8')) as { aufnahme_bpm?: number };
      const b = fs.readFileSync(path.join(folder, 'loop.f32'));
      const raw = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
      if (raw.length !== beats * LOOP_FRAMES_PER_BEAT * 2) throw new ProjFehler(500, 'aufnahme_unlesbar', { text: 'the take has the wrong length' });
      const bpm = typeof meta.aufnahme_bpm === 'number' && meta.aufnahme_bpm >= 30 && meta.aufnahme_bpm <= 300 ? meta.aufnahme_bpm : LOOP_BPM;
      const data = Math.abs(bpm - LOOP_BPM) > 0.005 ? await dehnen(raw, LOOP_BPM / bpm) : raw;
      return { data, bpm };
    } finally {
      this.running.delete(name);
      fs.rmSync(folder, { recursive: true, force: true });   // our own helper take: the sound lives in the cut
    }
  }

  /** The take as a sampler cut (kept, so it can be opened and trimmed) and the slice graph of the break track. */
  private sound(o: KlangOrdner, t: { data: Float32Array; bpm: number }, o2: { place: number; beats: number; slices: number }): { graph: string; name: string } {
    const clock = this.o.clock?.() ?? new Date().toTimeString().slice(0, 5).replace(':', '');
    const name = `Grab ${letter(o2.place)} ${clock}`;
    const store = o.sampler ?? samplerOrdner();
    const cut = legeSchnitt({ quelle: { art: 'loop', ref: name.toLowerCase().replace(/ /g, '-') }, name, methode: 'raster', optionen: { scheiben: o2.slices },
      geraet: false, audio: { daten: mitEinblendung(t.data), frames: t.data.length / 2, bpm: t.bpm, beats: o2.beats, name } }, { ordner: store });
    return { graph: prepareSound({ quelle: { art: 'cut', ref: cut.id }, name, slices: o2.slices }, o).graph, name };
  }

  async grab(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> {
    for (const k of Object.keys(d)) if (!FIELDS.includes(k)) throw new ProjFehler(400, 'argument_unbekannt', { detail: k });
    const place = d.place, bars = d.bars ?? 1, slices = d.slices ?? 16, box = d.box;
    if (typeof place !== 'number' || !(pultPlaceNumbers as readonly number[]).includes(place)) return bad(`place: a number 1..${pultPlaceIds.length} expected`);
    if (typeof bars !== 'number' || !GRAB_BARS.includes(bars)) return bad('bars: 1, 2 or 4');
    if (typeof slices !== 'number' || !GRAB_SLICES.includes(slices)) return bad('slices: 8 or 16');
    if (box !== undefined && (typeof box !== 'number' || !isPlace(box) || box > pultMachinePlaces)) return bad(`box: a place 1..${pultMachinePlaces}`);
    if (quelle === 'cypher' && this.ctx.kiGestoppt()) throw new ProjFehler(409, 'ki_gestoppt');
    if (this.grabbing.has(place)) throw new ProjFehler(409, 'grab_laeuft', { text: alreadyRunning(place) });
    this.grabbing.add(place);
    try { return await this.make({ place, bars, slices, wanted: box as number | undefined }, quelle); } finally { this.grabbing.delete(place); }
  }

  /** The take, the cut and the write of one grab whose request has been checked. */
  private async make(q: { place: number; bars: number; slices: number; wanted: number | undefined }, quelle: Quelle): Promise<Antwort> {
    const { place, bars, slices, wanted } = q;
    const p = this.live();
    if (place <= pultMachinePlaces && p.plaetze![place - 1]!.typ === 'leer') throw new ProjFehler(409, 'slot_leer', { text: `place ${letter(place)} holds nothing to grab` });
    this.choose(p, place, wanted);   // refuse before the take, not after it
    const haken = this.o.recorder;
    const beats = bars * (haken?.proTakt() ?? 4);
    if (haken && !loopRecErlaubt(haken.proTakt()).includes(beats)) return bad(`${bars} bar(s) are ${beats} beats, which the recorder does not take`);
    const t = await this.take(place, bars, beats).catch(asProj);
    if (ersterEinsatz(t.data) < 0) throw new ProjFehler(422, 'aufnahme_stumm', { text: `nothing sounded on ${letter(place)} during the take` });
    if (quelle === 'cypher' && this.ctx.kiGestoppt()) throw new ProjFehler(409, 'ki_gestoppt');   // a stop while the take ran
    const m = this.o.maschine();
    let s: { graph: string; name: string };
    try { s = this.sound(m.klangHost().ordner(), t, { place, beats, slices }); } catch (e) { return asProj(e); }
    const target = this.choose(this.live(), place, wanted);
    const z = target.place as PlatzNr;
    const slot = target.neu ? 1 : this.playing(z) ?? 1;
    // decided inside the write, which is queued: a second grab ending on the same bar line sees the first one's track
    let track = 0, open = false, beside = 0, newBox = false, wasDeck = false;
    const a = await m.schreibe(z, quelle, `Grab ${letter(place)} to box ${letter(z)}`, (now) => {
      const again = this.choose(now, place, z);   // the place may have changed while the take ran
      newBox = again.neu;
      wasDeck = again.neu && now.plaetze![z - 1]!.typ === 'track';
      open = this.o.kanalOffen(pultContainerPfad[z - 1]!);
      // a track of the box that is not muted and has a pattern: the new break would play on top of it when the fader opens
      beside = again.neu ? 0 : maschineAm(now, z)!.spuren.findIndex((x) => !x.mute && x.mzellen!.some((c) => c !== null)) + 1;
      const first: Record<string, unknown>[] = [
        ...(again.neu ? [{ befehl: 'maschine_neu', platz: z, typ: 'frei', spuren: [] }] : []),
        { befehl: 'maschine_spur_neu', platz: z, geraet: `bk:${s.graph}` },
      ];
      const draft = fuehreListeAus(now, first, m.kontext()).projekt;
      const g = maschineAm(draft, z)!;
      track = g.spuren.length;
      const spur = g.spuren[track - 1]!;
      const notes = Array.from({ length: slices }, (_, k) => ({ beat: (k * beats) / slices, laenge: beats / slices, ton: k, vel: 100 }));
      return [...first,
        ...(again.neu ? [{ befehl: 'gruppenspur_aendern', gruppe_id: g.g.id, name: GRAB_BOX }] : []),
        { befehl: 'maschine_klang', spur_id: spur.id, graph: s.graph, modus: 'slice' },
        { befehl: 'maschine_zelle_setzen', spur_id: spur.id, slot, zelle: { name: s.name, farbe: 0, art: 'midi', laenge_beats: beats, noten: notes } },
        ...(open || z === place || beside > 0 ? [{ befehl: 'spur_aendern', spur_id: spur.id, mute: true }] : []),
      ];
    }, true).catch(asProj);
    if (a.code !== 200) return a;
    const muted = open || z === place || beside > 0;
    // the one new track starts on a multiple of the take length, which is where the take began: it plays where it was taken from
    const now = m.beatJetzt();
    const ab = now === null ? undefined : Math.ceil((now + LEAD_BEATS) / beats) * beats;
    let started = false;
    try {
      const r = await m.start({ platz: z, muster: slot, spur: track, ...(ab === undefined ? { raster: '4takte' } : {}) }, quelle, ab === undefined ? undefined : { ab_beat: ab });
      started = r.code === 200 && ((r.j as { gestartet?: number[] }).gestartet ?? []).includes(track);
    } catch (e) { this.ctx.log({ typ: 'grab_start_fehler', platz: z, fehler: (e as Error).message }); }
    this.ctx.log({ typ: 'grab', place, box: z, track, bars, slices, bpm: t.bpm, muted, started, quelle });
    const heard = !started ? 'It is written but not started.'
      : z === place ? 'It runs in time, muted because it was taken from this box: unmute the track to hear it.'
        : open ? `It runs in time, muted because channel ${letter(z)} is open: unmute the track to hear it.`
          : beside > 0 ? `It runs in time, muted so it does not play on top of track ${beside}: open fader ${letter(z)} and unmute track ${track} to hear it.`
            : `It runs in time: open fader ${letter(z)} to hear it.`;
    // the page has no general UNDO: the way back to the deck is the TRACK key of the place head
    const deck = wasDeck ? ` Deck ${letter(z)} had no track and is a groove box now; TRACK in its head brings the deck back and removes the box.` : '';
    const text = `${s.name}: ${bars} bar${bars === 1 ? '' : 's'} in ${slices} slices on box ${letter(z)}, track ${track}. ${heard}${deck}`;
    return { code: 200, j: { ok: true, box: z, letter: letter(z), track, slot, name: s.name, bars, slices, bpm: t.bpm, muted, new_box: newBox, started,
      ...(ab === undefined ? {} : { ab_beat: ab }), text } };
  }

  /** The pattern slot the box plays now, so the new track changes scenes with the others. */
  private playing(z: PlatzNr): number | null {
    const e = (this.o.maschine().stand().j as Record<string, { spuren: { lauf: { muster: number | null; wartend: { muster: number | null } | null } }[] } | null>)[String(z)];
    for (const s of e?.spuren ?? []) { const m = s.lauf.wartend?.muster ?? s.lauf.muster; if (m !== null && m !== undefined) return m; }
    return null;
  }
}
