// The material of a CUE (areas/cue/area.ts): what a loop cell, a SEQ pattern or a machine pattern sounds like at the live tempo, as one WAV the
// headphone previewer loops. Nothing of the project is written: a cell is computed from its decoded audio (read map, gain, then the offline stretch of the
// loop import, rubberband), a pattern from a pruned copy through the offline render (two passes, the second one is the loop: the tail of the first is in it).
// A loop file holds one pass and then its first GUARD_FRAMES frames again: the previewer blends over what follows the loop end, and a file that ends at the
// loop end would dip to silence on every pass. Results are cached by content in one capped folder.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { starte, wavVon, zyklisch, KONTEXT_FRAMES, UEBERBLENDEN_FRAMES, RUNDUNG_FRAMES } from '../../loop_import.ts';
import { wavKopf } from '../../project/recording.ts';
import { deckle } from '../../project/cache_deckel.ts';
import { laneWert } from '../../project/lane.ts';
import { glieder, TEMPO_MAX, TEMPO_MIN, type Geraet, type Projekt, type Zelle } from '../../project/model.ts';
import { zellBeatsAusFrames } from '../../project/scheiben.ts';
import { seqExportPlan } from '../../project/seq_export.ts';
import { zellKarteVon, zellRendern } from '../../project/zell_map.ts';
import { rendereProjektDatei, RenderDateiFehler } from '../../project/render_file.ts';
import { graphHash } from '../../graphs.ts';
import { leseWavF32 } from '../../sampler/wav.ts';

export const CUE_CACHE_CAP = 256 * 1024 * 1024;   // a 60 s loop is 23 MB
export const RATE = 48000;
export const GUARD_FRAMES = 64;   // the blend of the previewer (djk/previewer BLENDE)
const VERSION = 2;
const DATEI = /^cue-[0-9a-f]{40}\.wav$/;

export class CueFehler extends Error {
  readonly code: number; readonly grund: string; readonly text: string;
  constructor(code: number, grund: string, text: string) { super(grund); this.code = code; this.grund = grund; this.text = text; }
}
const VOLL = /ENOSPC|EDQUOT|No space left on device/;
/** A full disk as the refusal a person reads; null for every other error. */
export function platzFehler(e: unknown): CueFehler | null {
  const x = e as { code?: unknown; message?: unknown };
  return VOLL.test(`${String(x?.code)} ${String(x?.message)}`)
    ? new CueFehler(507, 'speicher_voll', 'No space left on the disk for the preview. Nothing was started.') : null;
}

/** `beats` = the length of the loop in core beats at the tempo it was computed for, `frames` = its length in the file (the guard follows);
 *  both null = a one-shot (played once). */
export interface CueMaterial { datei: string; key: string; beats: number | null; frames: number | null; rms_db: number; peak_db: number; hinweise: string[] }

// one pass of a loop and its start again (see the head of this file)
function mitAnlauf(d: Float32Array): Float32Array {
  const n = d.length / 2, aus = new Float32Array((n + GUARD_FRAMES) * 2);
  aus.set(d);
  for (let i = 0; i < GUARD_FRAMES * 2; i++) aus[n * 2 + i] = d[i % d.length];
  return aus;
}

export class CueCache {
  readonly ordner: string;
  private readonly deckel: number;
  constructor(ordner: string, deckel = CUE_CACHE_CAP) { this.ordner = ordner; this.deckel = deckel; }
  datei(key: string): string { return path.join(this.ordner, `cue-${key}.wav`); }
  /** The cached file of `key`, marked as used; null when there is none. */
  hat(key: string): string | null {
    const f = this.datei(key);
    try { const jetzt = new Date(); fs.utimesSync(f, jetzt, jetzt); return f; } catch { return null; }
  }
  /** Stores the interleaved stereo samples of `key` atomically and keeps the folder under its cap (the new file and `behalte` stay). */
  lege(key: string, daten: Float32Array, behalte: readonly string[] = []): string {
    fs.mkdirSync(this.ordner, { recursive: true });
    const ziel = this.datei(key), neu = `${ziel}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(neu, Buffer.concat([wavKopf(daten.length / 2), Buffer.from(daten.buffer, daten.byteOffset, daten.byteLength)]));
      fs.renameSync(neu, ziel);
    } catch (e) {
      fs.rmSync(neu, { force: true });   // half a file never falls under the cap: it goes now
      throw platzFehler(e) ?? e;
    }
    const namen = new Set([ziel, ...behalte].map((f) => path.basename(f)));
    deckle({ ordner: this.ordner, muster: DATEI, deckel: this.deckel, geschuetzt: (n) => namen.has(n) });
    return ziel;
  }
}

const schluessel = (x: unknown): string => crypto.createHash('sha1').update(JSON.stringify([VERSION, x])).digest('hex');
const db = (x: number): number => (x > 0 ? Math.round(2000 * Math.log10(x)) / 100 : -200);
// `beats` null = a one-shot: the whole file is what is heard; else the guard behind the pass is not counted. A function gets the frames of the pass.
function material(datei: string, key: string, beats: number | null | ((frames: number) => number), hinweise: string[] = []): CueMaterial {
  const w = leseWavF32(datei);
  const frames = beats === null ? null : w.frames - GUARD_FRAMES;
  const daten = frames === null ? w.daten : w.daten.subarray(0, frames * 2);
  let summe = 0, spitze = 0;
  for (const x of daten) { summe += x * x; const a = Math.abs(x); if (a > spitze) spitze = a; }
  return { datei, key, frames, beats: typeof beats === 'function' ? beats(frames!) : beats,
    rms_db: db(Math.sqrt(daten.length ? summe / daten.length : 0)), peak_db: db(spitze), hinweise };
}
export const klemmeTempo = (bpm: number): number => Math.min(TEMPO_MAX, Math.max(TEMPO_MIN, bpm));

// --- loop cell -------------------------------------------------------------------------------------------------------------------------------

export interface LoopAuftrag {
  zelle: Zelle; f32: string;            // the decoded audio of the cell (stereo float32, 48 kHz)
  bpm: number; projektBpm: number;      // the live tempo; the tempo a cell without beats was measured in
  rubberband?: string[]; signal?: AbortSignal; behalte?: readonly string[];
}

// the gain of the cell and its gain envelope over the cell beats, as the core multiplies them
function pegle(d: Float32Array, z: Zelle, beats: number): void {
  const fest = z.gain_db <= -200 ? 0 : 10 ** (z.gain_db / 20);
  const huelle = z.huellen?.find((h) => h.ziel === 'gain')?.punkte;
  const frames = d.length / 2;
  let g = fest;
  for (let i = 0; i < frames; i++) {
    if (huelle && i % 32 === 0) { const w = laneWert(huelle, (i * beats) / frames, 'gain'); g = w <= -200 ? 0 : fest * 10 ** (w / 20); }
    d[2 * i] *= g; d[2 * i + 1] *= g;
  }
}

// one turn of a loop resampled to `ziel` frames (key lock off: the pitch follows the tempo); the loop wraps
function umgetaktet(d: Float32Array, ziel: number): Float32Array {
  const n = d.length / 2, aus = new Float32Array(ziel * 2);
  for (let i = 0; i < ziel; i++) {
    const p = (i * n) / ziel, a = Math.floor(p), b = (a + 1) % n, t = p - a;
    aus[2 * i] = d[2 * a] + (d[2 * b] - d[2 * a]) * t;
    aus[2 * i + 1] = d[2 * a + 1] + (d[2 * b + 1] - d[2 * a + 1]) * t;
  }
  return aus;
}

// The offline stretch of the loop import: the loop with a second of itself on both sides through rubberband, the middle cut out, the seam crossfaded
// with what follows the end.
async function gedehnt(d: Float32Array, ziel: number, halbtoene: number, arbeit: string, rubberband: string[], signal: AbortSignal): Promise<Float32Array> {
  const quelle = Buffer.from(d.buffer, d.byteOffset, d.byteLength), n = d.length / 2;
  const k = Math.min(KONTEXT_FRAMES, n), gesamt = n + 2 * k;
  const ein = path.join(arbeit, 'ein.wav'), aus = path.join(arbeit, 'aus.wav'), roh = path.join(arbeit, 'aus.f32');
  fs.writeFileSync(ein, wavVon(zyklisch(quelle, n, -k, gesamt)));
  await starte(rubberband, ['-3', '-q', '-D', String((gesamt * ziel) / n / RATE), ...(halbtoene !== 0 ? ['-p', String(halbtoene)] : []), ein, aus], signal, 'dehnung');
  await starte(['ffmpeg'], ['-nostdin', '-v', 'error', '-y', '-i', aus, '-ac', '2', '-ar', String(RATE), '-f', 'f32le', roh], signal, 'dekodierung');
  const b = fs.readFileSync(roh), voll = Buffer.alloc((ziel + UEBERBLENDEN_FRAMES) * 8);
  const von = Math.round((k * ziel) / n);
  b.copy(voll, 0, von * 8, Math.min(b.length, (von + ziel + UEBERBLENDEN_FRAMES) * 8));
  const x = new Float32Array(voll.buffer, voll.byteOffset, (ziel + UEBERBLENDEN_FRAMES) * 2);
  for (let i = 0; i < Math.min(UEBERBLENDEN_FRAMES, ziel); i++) {
    const w = 0.5 - 0.5 * Math.cos((Math.PI * (i + 0.5)) / UEBERBLENDEN_FRAMES);
    for (let c = 0; c < 2; c++) x[2 * i + c] = w * x[2 * i + c] + (1 - w) * x[2 * (ziel + i) + c];
  }
  return x.slice(0, ziel * 2);
}

export async function loopMaterial(cache: CueCache, a: LoopAuftrag): Promise<CueMaterial> {
  const z = a.zelle, loop = z.art === 'loop', keylock = z.keylock !== false;
  const bpm = klemmeTempo(a.bpm);
  const halbtoene = loop && keylock ? z.transponieren ?? 0 : 0;
  const hinweise: string[] = [];
  if (z.huellen?.some((h) => h.ziel !== 'gain')) hinweise.push('the filter and send envelopes of the cell are not part of the preview');
  // the decoded file is named by the content: its bytes are part of the key through the sha
  const teile = [z.sha256, z.art, z.beats ?? null, z.bpm ?? null, keylock, halbtoene, z.gain_db, z.rueckwaerts ?? false, z.blende ?? false,
    z.scheiben ?? null, z.huellen?.find((h) => h.ziel === 'gain') ?? null, loop ? bpm : null, z.beats === undefined && z.bpm === undefined ? a.projektBpm : null];
  const key = schluessel(['loop', teile]);
  const beatsVon = (frames: number): number => z.beats ?? zellBeatsAusFrames(frames, z.bpm ?? a.projektBpm);
  const da = cache.hat(key);
  if (da) return material(da, key, loop ? z.beats ?? ((n) => (n * bpm) / 60 / RATE) : null, hinweise);
  let roh: Buffer;
  try { roh = fs.readFileSync(a.f32); } catch { throw new CueFehler(409, 'zelle_laedt', 'That cell is still loading.'); }
  const frames = Math.floor(roh.length / 8);
  if (frames < 2) throw new CueFehler(409, 'zelle_laedt', 'That cell is still loading.');
  const beats = beatsVon(frames);
  let d: Float32Array = new Float32Array(frames * 2);
  new Uint8Array(d.buffer).set(roh.subarray(0, frames * 8));
  if (z.scheiben || z.rueckwaerts || z.blende) d = zellRendern(d, zellKarteVon(z, frames, beats), 1);
  pegle(d, z, beats);
  if (loop) {
    const ziel = Math.round((beats * 60 / bpm) * RATE);
    if (halbtoene === 0 && Math.abs(ziel - frames) <= RUNDUNG_FRAMES) {
      const x = new Float32Array(ziel * 2);
      x.set(d.subarray(0, Math.min(d.length, x.length)));
      d = x;
    } else if (!keylock) d = umgetaktet(d, ziel);
    else {
      fs.mkdirSync(cache.ordner, { recursive: true });
      const arbeit = fs.mkdtempSync(path.join(cache.ordner, '.dehnen-'));
      try { d = await gedehnt(d, ziel, halbtoene, arbeit, a.rubberband ?? ['rubberband'], a.signal ?? AbortSignal.timeout(120_000)); } catch (e) {
        throw platzFehler(e) ?? new CueFehler(503, 'dehnung', `The loop could not be stretched to the tempo (rubberband): ${(e as Error).message}`);
      } finally { fs.rmSync(arbeit, { recursive: true, force: true }); }
    }
  }
  return material(cache.lege(key, loop ? mitAnlauf(d) : d, a.behalte), key, loop ? beats : null, hinweise);
}

// --- SEQ and machine patterns: the offline render --------------------------------------------------------------------------------------------

export interface RenderAuftrag {
  bpm: number; arbeit: string; render?: typeof rendereProjektDatei; kits?: string; signal?: AbortSignal; behalte?: readonly string[];
}
type Lauf = Parameters<typeof rendereProjektDatei>[0]['maschinenLauf'];

// the files a render reads besides the project: an edited kit or graph makes a new key
function geraeteStaende(p: Projekt, kits: string | undefined): string[] {
  const aus: string[] = [];
  const eins = (g: Geraet | undefined): void => {
    if (!g || g.art !== 'intern') return;
    if (g.name === 'bk') aus.push(`bk ${g.graph} ${graphHash(g.graph) ?? '-'}`);
    if (g.name === 'kit' && kits !== undefined) {
      try { aus.push(`kit ${g.kit} ${fs.statSync(path.join(kits, g.kit, 'kit.json')).mtimeMs}`); } catch { aus.push(`kit ${g.kit} -`); }
    }
  };
  for (const s of p.spuren) { eins(s.geraet); for (const m of glieder(s)) eins(m.geraet); }
  return aus;
}

// Two passes of `beats` beats from beat 0, the second one is the loop.
async function zweiterDurchlauf(cache: CueCache, projekt: Projekt, beats: number, lauf: Lauf, a: RenderAuftrag): Promise<CueMaterial> {
  const inhalt = structuredClone(projekt) as unknown as Record<string, unknown>;
  // the counters move with edits elsewhere in the set (a SEQ copy carries them): they are no part of the sound
  for (const k of ['rev', 'wiedergabe_rev', 'name', 'geaendert', 'erstellt', 'naechste_id', 'naechste_noten_id']) delete inhalt[k];
  const key = schluessel(['render', inhalt, beats, lauf ?? null, geraeteStaende(projekt, a.kits)]);
  const da = cache.hat(key);
  if (da) return material(da, key, beats);
  const laenge = Math.round((beats * 60 / projekt.tempo_bpm) * RATE);
  fs.mkdirSync(a.arbeit, { recursive: true });
  const ordner = fs.mkdtempSync(path.join(a.arbeit, 'cue-'));
  try {
    let r: Awaited<ReturnType<typeof rendereProjektDatei>>;
    try {
      r = await (a.render ?? rendereProjektDatei)({ projekt, ziel: path.join(ordner, 'cue.wav'), vonBeat: 0, bisBeat: 2 * beats, arbeitsOrdner: ordner,
        ...(lauf ? { maschinenLauf: lauf } : {}), ...(a.kits !== undefined ? { env: { CYPHERDJ_KIT_ORDNER: a.kits } } : {}),
        ...(a.signal ? { abbruch: a.signal } : {}) });
    } catch (e) {
      if (!(e instanceof RenderDateiFehler)) throw e;
      if (e.grund === 'render_fehlt') throw new CueFehler(503, 'render_fehlt', e.message);
      throw platzFehler(e) ?? new CueFehler(500, 'render_fehlgeschlagen', e.text);
    }
    if (r.rms_db <= -199) throw new CueFehler(409, 'cue_still', 'That pattern renders silent.');
    const w = leseWavF32(r.datei);
    let ab = laenge;
    if (w.frames === ab + laenge - 1) ab -= 1;   // the render holds round(2L) frames, the pass round(L)
    if (w.frames < ab + laenge) throw new CueFehler(500, 'render_fehlgeschlagen', `The render holds ${w.frames} frames, ${ab + laenge} expected.`);
    return material(cache.lege(key, mitAnlauf(w.daten.subarray(ab * 2, (ab + laenge) * 2)), a.behalte), key, beats);
  } finally { fs.rmSync(ordner, { recursive: true, force: true }); }
}

/** One pattern of the SEQ deck on `platz`, alone, muted or not. */
export async function seqMaterial(cache: CueCache, a: RenderAuftrag & { projekt: Projekt; platz: number; spurId: string }): Promise<CueMaterial> {
  const plan = seqExportPlan(a.projekt, a.platz, a.spurId);
  if ('grund' in plan) throw new CueFehler(plan.code, plan.grund, plan.text);
  const p = plan.projekt;
  p.tempo_bpm = klemmeTempo(a.bpm);
  delete p.tempo_karte;
  const m = await zweiterDurchlauf(cache, p, plan.beats, undefined, a);
  return plan.gekappt ? { ...m, hinweise: [...m.hinweise, plan.gekappt.text] } : m;
}

/** Pattern `muster` of a machine: `modul` is the box copy of the machine (areas/live/machine_sichern.ts cueKopie), `beats` the length of one pass. */
export async function machineMaterial(cache: CueCache, a: RenderAuftrag & { modul: Projekt; muster: number; beats: number }): Promise<CueMaterial> {
  const p = structuredClone(a.modul);
  p.tempo_bpm = klemmeTempo(a.bpm);
  delete p.tempo_karte;
  p.loop = { ...p.loop, an: false };
  return zweiterDurchlauf(cache, p, a.beats, { muster: a.muster }, a);
}
