// Wave edit core, extended: batch, one op chain over many files (design docs/wave-editor-design.md §6.5).
// Deviations from the design text, both because the text could not work as written:
//  - "ops without ranges" leaves `fade` unusable (a fade needs a range). In a batch a fade is {op: fade, richtung, kurve, laenge_ms}: it runs over the first
//    (ein) or last (aus) `laenge_ms` of the buffer as it is at that point of the chain. trim, loeschen, stille and preverb take frame numbers that mean
//    nothing across files and are refused (`op_nicht_im_batch`); every other op works on the whole file.
//  - The output name key is not "the cache key of §3.2" (the built core names a render by the hash of its own content, which is only known after the render).
//    The key here is the first 8 hex characters of sha256(input content sha, chain, format, KERN_VERSION): known before any audio is decoded, so a file that
//    exists already is skipped without work, and the same input always gives the same name (and, being deterministic, the same bytes).
// One job at a time. Progress is held in memory (the last 20 jobs); the files are the result.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { wavKopf } from '../project/recording.ts';
import { mitGrenze } from '../project/pool.ts';
import { KERN_VERSION, pruefeOp } from './core.ts';
import { wendeAnAsync } from './core_ext.ts';
import { KURVEN, MAX_OPS, WaveFehler, type EditOp, type Kurve } from './model.ts';

export const BATCH_MAX_QUELLEN = 200;
export const BATCH_FADE_MAX_MS = 60_000;
export type BatchFormat = 'wav24' | 'wavf32';
export type BatchFade = { op: 'fade'; richtung: 'ein' | 'aus'; kurve: Kurve; laenge_ms: number };
export type BatchOp = EditOp | BatchFade;

const arg = (t: string): WaveFehler => new WaveFehler(400, 'argument_ungueltig', t);

/** The chain of a batch from JSON: 1..64 ops, none with a range. */
export function pruefeBatchOps(x: unknown): BatchOp[] {
  if (!Array.isArray(x) || x.length < 1) throw arg('ops: at least one op expected');
  if (x.length > MAX_OPS) throw new WaveFehler(422, 'zu_viele_ops', `at most ${MAX_OPS} ops in a chain`);
  return x.map((e, i) => {
    const o = (typeof e === 'object' && e !== null && !Array.isArray(e) ? e : {}) as Record<string, unknown>;
    const wo = `ops[${i}]`;
    if (['trim', 'loeschen', 'stille', 'preverb'].includes(o.op as string)) throw new WaveFehler(422, 'op_nicht_im_batch', `${wo}: ${String(o.op)} takes frame numbers and cannot run over many files`);
    if (o.bereich !== undefined) throw new WaveFehler(422, 'bereich_nicht_erlaubt', `${wo}: a batch op works on the whole file, remove bereich`);
    if (o.op === 'fade') {
      for (const k of Object.keys(o)) if (!['op', 'richtung', 'kurve', 'laenge_ms'].includes(k)) throw arg(`${wo}: unknown field ${k} for a batch fade`);
      if (o.richtung !== 'ein' && o.richtung !== 'aus') throw arg(`${wo}.richtung: ein or aus expected`);
      if (!KURVEN.includes(o.kurve as Kurve)) throw arg(`${wo}.kurve: ${KURVEN.join(', ')} expected`);
      if (typeof o.laenge_ms !== 'number' || !Number.isFinite(o.laenge_ms) || o.laenge_ms < 1 || o.laenge_ms > BATCH_FADE_MAX_MS) throw arg(`${wo}.laenge_ms: 1..${BATCH_FADE_MAX_MS} expected`);
      return { op: 'fade', richtung: o.richtung, kurve: o.kurve as Kurve, laenge_ms: o.laenge_ms } as BatchFade;
    }
    return pruefeOp(e, i);
  });
}

/** A batch fade becomes the fade of core.ts over a range of the buffer as it is now; every other op stays. */
export function loeseBatchOp(op: BatchOp, frames: number): EditOp {
  if (op.op !== 'fade' || !('laenge_ms' in op)) return op as EditOp;
  const n = Math.min(frames, Math.round(op.laenge_ms * 48));
  return { op: 'fade', bereich: op.richtung === 'ein' ? { von: 0, bis: n } : { von: frames - n, bis: frames }, richtung: op.richtung, kurve: op.kurve };
}

/** The name key of an output: see the header. */
export function batchSchluessel(inhaltSha: string, ops: readonly BatchOp[], format: BatchFormat): string {
  return crypto.createHash('sha256').update(JSON.stringify({ sha: inhaltSha, ops, format, v: KERN_VERSION })).digest('hex').slice(0, 8);
}

/** `<stem>-<key>.wav`, the stem made safe. */
export const batchDateiname = (stem: string, schluessel: string): string => `${stem.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^[._]+/, '').slice(0, 60) || 'audio'}-${schluessel}.wav`;

/** Stereo float32 as 24-bit PCM WAV bytes (plain rounding, no dither: the same input is the same file). A sample outside -1..1 is clipped. */
export function wav24Bytes(d: Float32Array): Buffer {
  const frames = d.length / 2, daten = frames * 6, k = Buffer.alloc(44 + daten);
  k.write('RIFF', 0, 'ascii'); k.writeUInt32LE(36 + daten, 4); k.write('WAVE', 8, 'ascii');
  k.write('fmt ', 12, 'ascii'); k.writeUInt32LE(16, 16); k.writeUInt16LE(1, 20); k.writeUInt16LE(2, 22); k.writeUInt32LE(48000, 24);
  k.writeUInt32LE(48000 * 6, 28); k.writeUInt16LE(6, 32); k.writeUInt16LE(24, 34);
  k.write('data', 36, 'ascii'); k.writeUInt32LE(daten, 40);
  for (let i = 0; i < d.length; i++) k.writeIntLE(Math.max(-8388608, Math.min(8388607, Math.round(Math.max(-1, Math.min(1, d[i])) * 8388607))), 44 + 3 * i, 3);
  return k;
}
const wavBytes = (d: Float32Array, format: BatchFormat): Buffer => (format === 'wav24' ? wav24Bytes(d)
  : Buffer.concat([wavKopf(d.length / 2), Buffer.from(d.buffer, d.byteOffset, d.byteLength)]));

/** A source of a batch: what it is called, the sha256 of its content (for the key) and a way to read its audio. */
export type BatchEingang = { name: string; sha: string; lade: () => Promise<Float32Array> };

export type BatchStand = {
  id: string; status: 'laeuft' | 'fertig'; fertig: number; gesamt: number; uebersprungen: number;
  fehler: { quelle: string; grund: string; text: string }[]; dateien: { quelle: string; datei: string; uebersprungen?: true }[];
  ziel_ordner: string; format: BatchFormat; ops: number; gestartet: string; beendet?: string;
};

export class BatchDienst {
  private readonly jobs = new Map<string, BatchStand>();
  private laeuft = false;
  private zaehler = 0;
  /** Starts a job and returns at once; `eingaenge` are the resolved sources, in order. `parallel`: files at the same time. */
  start(a: { eingaenge: { name: string; lies: () => Promise<BatchEingang> }[]; ops: BatchOp[]; ziel_ordner: string; format: BatchFormat; parallel?: number }): BatchStand {
    if (this.laeuft) throw new WaveFehler(409, 'batch_laeuft', 'a batch is running; read its progress with GET /wave/batch/<id> and start the next one when it is done');
    const id = `b${Date.now().toString(36)}${(++this.zaehler).toString(36)}`;
    const stand: BatchStand = { id, status: 'laeuft', fertig: 0, gesamt: a.eingaenge.length, uebersprungen: 0, fehler: [], dateien: [], ziel_ordner: a.ziel_ordner,
      format: a.format, ops: a.ops.length, gestartet: new Date().toISOString() };
    this.jobs.set(id, stand);
    for (const alt of [...this.jobs.keys()].slice(0, Math.max(0, this.jobs.size - 20))) this.jobs.delete(alt);
    this.laeuft = true;
    const parallel = a.parallel ?? Math.max(1, Math.min(4, os.availableParallelism() - 2));
    const arbeit = a.eingaenge.map((e, i) => async (): Promise<void> => {
      try {
        const ein = await e.lies();
        const datei = path.join(a.ziel_ordner, batchDateiname(ein.name, batchSchluessel(ein.sha, a.ops, a.format)));
        if (fs.existsSync(datei)) { stand.uebersprungen++; stand.dateien[i] = { quelle: e.name, datei, uebersprungen: true }; return; }
        const r = await wendeAnAsync(await ein.lade(), [...a.ops] as EditOp[], { aufloesen: (op, frames) => loeseBatchOp(op as BatchOp, frames) });
        const teil = `${datei}.${process.pid}.${i}.teil`;
        await fs.promises.writeFile(teil, wavBytes(r.daten, a.format));
        await fs.promises.rename(teil, datei);
        stand.dateien[i] = { quelle: e.name, datei };
      } catch (err) {
        const f = err instanceof WaveFehler ? { grund: err.grund, text: err.text } : { grund: 'fehler', text: String((err as Error).message ?? err) };
        stand.fehler.push({ quelle: e.name, ...f });
      } finally { stand.fertig++; }
    });
    mitGrenze(arbeit, parallel).catch(() => { /* every job reports its own error */ }).finally(() => {
      stand.dateien = stand.dateien.filter(Boolean);
      stand.status = 'fertig'; stand.beendet = new Date().toISOString(); this.laeuft = false;
    });
    return stand;
  }
  stand(id: string): BatchStand | undefined {
    const s = this.jobs.get(id);
    return s ? { ...s, fehler: [...s.fehler], dateien: s.dateien.filter(Boolean) } : undefined;
  }
  /** Resolves when the running job (if any) is done: for tests and shutdown. */
  async warteAuf(id: string, fristMs = 120_000): Promise<BatchStand> {
    const ende = Date.now() + fristMs;
    for (;;) {
      const s = this.stand(id);
      if (!s) throw new WaveFehler(404, 'batch_unbekannt', `no batch ${id}`);
      if (s.status === 'fertig') return s;
      if (Date.now() > ende) throw new Error(`batch ${id} did not finish in ${fristMs} ms`);
      await new Promise((r) => setTimeout(r, 20));
    }
  }
}
