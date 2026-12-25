// POST /rack/resample (Strudel machine W4-B): record what the master or the strip of a place plays for 1, 2 or 4 bars and put it on a pad of the rack.
//   {strom?, note, quelle?: master | a place strip of contract/pult.ts (pultContainerPfad), takte?: 1 | 2 | 4, name?, trim?: false}
// The capture is the loop recorder (`/k/loop/rec`, the path of POST /loop {aktion: 'rec'}): it starts on the next multiple of the take length (1 bar: the next bar
// line; 2 and 4 bars: the next 2- or 4-bar block) and writes `<loops>/<name>/loop.f32`
// plus `loop.json` atomically. That file is stored at 128 BPM (22500 frames per beat), so a take at another tempo was stretched by the core (Rubber Band R3,
// `aufnahme_bpm` in loop.json). The pad is made one bar long at the tempo of the take again: the loop is stretched back by 128 / aufnahme_bpm to exactly
// beats * 2880000 / aufnahme_bpm frames (the same rubberband call as the wave editor's stretch). At 128 BPM the file is the take bit for bit and nothing is
// stretched. The take keeps the silence before its first sound (`trim: true` cuts it), a loud first frame is faded in, and the pad is written with neutral pad
// settings (pad_setzen.ts) into the kit the stream played when the take started. The temporary loop folder `rk-<hex>` is removed once the pad exists. A stop
// of Cypher during the take prevents the write, a take the core gives up (/e/mitschnitt status 1) ends the wait.
import fs from 'node:fs';
import path from 'node:path';
import { KitFehler } from '../../project/kit_storage.ts';
import { loopRecErlaubt } from '../../project/taktart_live.ts';
import { dehnen } from '../../wave/dehnen.ts';
import { randomBytes } from 'node:crypto';
import { pultContainerPfad } from '../../../contract/pult.ts';
import type { PadAuftrag, PadErgebnis } from './pad_audio.ts';
import type { ResampleAnfrage, ResampleAntwort, ResampleQuelle, ResampleTakte } from './contract.ts';

/** What the page server gives the rack to record with: the recorder route of the studio and the folder its loops land in. */
export interface AufnahmeHaken {
  loopOrdner(): string;
  proTakt(): number;
  bpm(): number | null;                                                                        // the tempo of the studio now (null: no clock yet)
  starte(a: { beats: number; name: string; quelle: string }): Promise<{ code: number; j: Record<string, unknown> }>;   // POST /loop {aktion: 'rec'} without the http answer
  pollMs?: number;                                                                             // how often the loop folder is looked for (default 100)
  fristMs?: (beats: number, bpm: number | null) => number;                                     // how long to wait for the take (default: see fristVon)
}

const LOOP_BPM = 128, LOOP_FRAMES_JE_BEAT = 22500, SR = 48000;
const ONSET = 0.00316;          // about -50 dBFS: what counts as sound
const KANTE = 0.001, EIN = 32;  // a first frame louder than this gets a 32 frame fade-in (the edge fade of the loop to kit path, loops/kit_write.mjs)
export const KEY_QUELLEN: Record<string, string> = { master: 'master', ...Object.fromEntries(pultContainerPfad.map((p, i) => [p, `container/${i + 1}`])) };
const TAKTE: readonly number[] = [1, 2, 4];

const fehler = (code: number, grund: string, text: string): KitFehler => new KitFehler(code, grund, text);
const arg = (text: string): KitFehler => fehler(400, 'argument_ungueltig', text);

/** The time to wait for a take: the wait for the start of the next block (up to one take), the take itself, the conversion of the core and a margin. */
export const fristVon = (beats: number, bpm: number | null): number => Math.round(2 * beats * (60 / (bpm !== null && bpm >= 30 ? bpm : 60)) * 1000) + 15000;

/** The first frame at or above the sound threshold (-1: the take is silent). */
export function ersterEinsatz(d: Float32Array): number {
  for (let i = 0; i < d.length; i += 2) if (Math.abs(d[i]) >= ONSET || Math.abs(d[i + 1]) >= ONSET) return i >> 1;
  return -1;
}

/** A copy with a 32 frame fade-in when the first frame is loud (no click at the pad start). */
export function mitEinblendung(d: Float32Array): Float32Array {
  const frames = d.length >> 1, aus = new Float32Array(d);
  if (Math.max(Math.abs(aus[0]), Math.abs(aus[1])) <= KANTE) return aus;
  const n = Math.min(EIN, frames >> 2);
  for (let i = 0; i < n; i++) { const g = (i + 1) / (n + 1); aus[2 * i] *= g; aus[2 * i + 1] *= g; }
  return aus;
}

export interface ResampleDeps {
  haken: () => AufnahmeHaken | undefined;
  strom: (v: unknown) => number;
  note: (v: unknown) => number;
  kitZiel: (strom: number, note: number) => string;                               // the kit target now, after resolving the note (404/409 before anything is recorded)
  legePads: (a: PadAuftrag, o: { kitZiel: string; neutral: boolean }) => Promise<PadErgebnis[]>;
  nichtGestoppt: () => void;
  log: (z: Record<string, unknown>) => void;
}

const SCHLUESSEL = ['strom', 'note', 'quelle', 'takte', 'name', 'trim'];

/** POST /rack/resample: `nimm` is the handler (the rack registers it from the route table), `ereignis` hears the core about the takes that run. */
export function resampleKern(dep: ResampleDeps): { nimm: (d: Record<string, unknown>) => Promise<ResampleAntwort>; ereignis: (adresse: string, f: Record<string, unknown>) => void } {
  const laufend = new Map<string, { abgebrochen: boolean }>();   // the takes being waited for, by loop name
  // the core reports a take it gave up (/e/mitschnitt status 1: a tempo change, a write error); after a restart it knows none
  const ereignis = (adresse: string, f: Record<string, unknown>): void => {
    if (adresse === '/e/neustart') for (const l of laufend.values()) l.abgebrochen = true;
    const l = adresse === '/e/mitschnitt' && Number(f.status) !== 0 ? laufend.get(String(f.name)) : undefined;
    if (l) l.abgebrochen = true;
  };
  const nimm = async (d: Record<string, unknown>): Promise<ResampleAntwort> => {
    dep.nichtGestoppt();
    const haken = dep.haken();
    if (!haken) throw fehler(503, 'aufnahme_nicht_verfuegbar', 'this server has no recorder; the resample needs the studio core');
    for (const k of Object.keys(d)) if (!SCHLUESSEL.includes(k)) throw arg(`${k}: the request has no field of that name`);
    const strom = dep.strom(d.strom), note = dep.note(d.note);
    const quelle = (d.quelle ?? 'master') as ResampleQuelle;
    if (typeof quelle !== 'string' || !Object.hasOwn(KEY_QUELLEN, quelle)) throw arg(`quelle: one of ${Object.keys(KEY_QUELLEN).join(', ')} expected`);
    const takte = (d.takte ?? 1) as ResampleTakte;
    if (typeof takte !== 'number' || !TAKTE.includes(takte)) throw arg('takte: 1, 2 or 4 expected');
    if (d.name !== undefined && (typeof d.name !== 'string' || d.name === '')) throw arg('name: a pad name expected');
    if (d.trim !== undefined && typeof d.trim !== 'boolean') throw arg('trim: true or false expected');
    const beats = takte * haken.proTakt();
    if (!loopRecErlaubt(haken.proTakt()).includes(beats)) throw arg(`${takte} bar(s) are ${beats} beats; the recorder takes ${loopRecErlaubt(haken.proTakt()).join(', ')}`);
    // a pad that cannot be written is found before a take is made; the take goes to the kit that plays now, whatever is picked while it runs
    const kitZiel = dep.kitZiel(strom, note);
    const name = `rk-${randomBytes(4).toString('hex')}`;
    const lauf = { abgebrochen: false };
    laufend.set(name, lauf);   // before the start: the core's report can come early
    const ordner = path.join(haken.loopOrdner(), name);
    try {
      await nimmAuf(haken, { beats, name, quelle: KEY_QUELLEN[quelle] }, takte, lauf);
    } finally { laufend.delete(name); }
    let meta: { beats?: number; frames?: number; aufnahme_bpm?: number };
    let roh: Float32Array;
    try {
      meta = JSON.parse(fs.readFileSync(path.join(ordner, 'loop.json'), 'utf8'));
      const b = fs.readFileSync(path.join(ordner, 'loop.f32'));
      roh = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
    } catch { throw fehler(500, 'aufnahme_unlesbar', 'the take was recorded but cannot be read'); }
    const loopFrames = beats * LOOP_FRAMES_JE_BEAT;
    if (roh.length !== loopFrames * 2) throw fehler(500, 'aufnahme_unlesbar', `the take holds ${roh.length / 2} frames, ${loopFrames} expected`);
    const aufnahmeBpm = typeof meta.aufnahme_bpm === 'number' && meta.aufnahme_bpm >= 30 && meta.aufnahme_bpm <= 300 ? meta.aufnahme_bpm : LOOP_BPM;
    let daten = roh;
    if (Math.abs(aufnahmeBpm - LOOP_BPM) > 0.005) daten = await dehnen(roh, LOOP_BPM / aufnahmeBpm);   // back to one bar at the tempo of the take
    const einsatz = ersterEinsatz(daten);
    if (einsatz < 0) throw fehler(422, 'aufnahme_stumm', `the take of ${quelle} is silent; the loop ${name} stays for a look, no pad was written`);
    const abgeschnitten = d.trim === true ? einsatz : 0;   // without it the take stays on the beat and as long as its bars
    if (abgeschnitten > 0) daten = daten.slice(2 * abgeschnitten);
    dep.nichtGestoppt();   // a stop of Cypher while the take ran stops the write too
    const r = await dep.legePads({ strom, note, stuecke: [{ daten: mitEinblendung(daten), quelle: `resample:${quelle}:${takte}`, ...(typeof d.name === 'string' ? { name: d.name } : {}) }] }, { kitZiel, neutral: true });
    if (/^rk-[0-9a-f]{8}$/.test(name)) fs.rmSync(ordner, { recursive: true, force: true });   // our own temporary take: the sound lives in the pad now
    dep.log({ typ: 'rack_resample', strom, note, quelle, takte, bpm: aufnahmeBpm, abgeschnitten });
    return { ok: true, note, name: r[0].name, fassung: r[0].fassung, frames: r[0].frames, takte, quelle, bpm: aufnahmeBpm, abgeschnitten_frames: abgeschnitten };
  };
  return { nimm, ereignis };
}

/** Starts the take and waits until its loop folder is there; ends at once when the core gave the take up. */
export async function nimmAuf(haken: AufnahmeHaken, a: { beats: number; name: string; quelle: string }, takte: number, lauf: { abgebrochen: boolean }): Promise<void> {
  const start = await haken.starte(a);
  if (start.code !== 200) throw fehler(start.code, String(start.j.fehler ?? 'aufnahme_fehler'), String(start.j.text ?? start.j.fehler ?? 'the recorder refused'));
  const q = start.j.quittung as { status?: number; grund?: string } | null | undefined;
  if (q === null || q === undefined) throw fehler(504, 'aufnahme_keine_quittung', 'the core did not answer the recording; nothing is recording');
  if (q.status === 6) throw fehler(409, 'aufnahme_abgelehnt', `the core refused the recording: ${q.grund ?? 'unknown reason'}`);
  const fertig = path.join(haken.loopOrdner(), a.name, 'loop.json');
  const frist = (haken.fristMs ?? fristVon)(a.beats, haken.bpm()), poll = haken.pollMs ?? 100, t0 = Date.now();
  while (!fs.existsSync(fertig)) {
    if (lauf.abgebrochen) throw fehler(409, 'aufnahme_abgebrochen', 'the core gave the take up (a tempo change, a restart or a write error); nothing was written');
    if (Date.now() - t0 > frist) throw fehler(504, 'aufnahme_zeitueberschreitung', `the take of ${takte} bar(s) did not appear within ${Math.round(frist / 1000)} s`);
    await new Promise((ok) => setTimeout(ok, poll));
  }
}
