// Wave edit core: audio in and out of the edit core (design docs/wave-editor-design.md §3.2). The pure ops live in core.ts; this file reads the decoded
// audio of a source, applies an op list and stores the result as a WAV named by its own content.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { wavKopf } from '../project/recording.ts';
import { KERN_VERSION } from './core.ts';
import { wendeAnAsync } from './core_ext.ts';
import { EDIT_MAX_FRAMES, WaveFehler, type EditOp } from './model.ts';

const SHA = /^[0-9a-f]{64}$/;

/** The decoded audio of a sha from the decode cache `<arbeitsordner>/audio/<sha>.f32` (48 kHz, stereo interleaved float32). `audio_fehlt` (409) while it is
 *  not decoded (yet): the page decodes a clip source when the clip is placed, so this means "wait a moment and try again". */
export async function ladeAudioSha(sha: string, arbeitsordner: string): Promise<Float32Array> {
  if (!SHA.test(sha)) throw new WaveFehler(400, 'argument_ungueltig', 'sha256: 64 lower case hex characters expected');
  const datei = path.join(arbeitsordner, 'audio', `${sha}.f32`);
  let roh: Buffer;
  try { roh = await fs.promises.readFile(datei); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw new WaveFehler(409, 'audio_fehlt', `the source ${sha.slice(0, 12)} is not decoded (yet); try again in a moment, or place it on a clip first`);
    throw e;
  }
  if (roh.length % 8 !== 0 || roh.length === 0) throw new WaveFehler(422, 'audio_ungueltig', `the decoded audio of ${sha.slice(0, 12)} is empty or damaged`);
  const daten = new Float32Array(roh.length / 4);
  new Uint8Array(daten.buffer).set(roh);
  if (daten.length / 2 > EDIT_MAX_FRAMES) throw new WaveFehler(422, 'zu_lang', `the edit core takes at most ${EDIT_MAX_FRAMES / 48000 / 60} min of audio`);
  return daten;
}

/** The bytes of a 32-bit float stereo WAV, as two parts (header, samples) so that nothing is copied. */
function wavTeile(daten: Float32Array): [Buffer, Buffer] {
  return [wavKopf(daten.length / 2), Buffer.from(daten.buffer, daten.byteOffset, daten.byteLength)];
}

/** sha256 of the WAV that `schreibeWav` would write (same bytes, nothing written). */
export function wavSha(daten: Float32Array): string {
  const h = crypto.createHash('sha256');
  for (const t of wavTeile(daten)) h.update(t);
  return h.digest('hex');
}

/** Writes `daten` as `<ordner>/<prefix>-<sha[:16]>.wav` (temp file, then rename; an existing file of that name has the same bytes and stays). Returns the path
 *  and the sha256 of the file. */
export async function schreibeWav(daten: Float32Array, ordner: string, prefix = 'edit'): Promise<{ pfad: string; sha256: string; frames: number }> {
  const sha256 = wavSha(daten), frames = daten.length / 2;
  const pfad = path.join(ordner, `${prefix}-${sha256.slice(0, 16)}.wav`);
  if (fs.existsSync(pfad) && fs.statSync(pfad).size === 58 + frames * 8) return { pfad, sha256, frames };
  await fs.promises.mkdir(ordner, { recursive: true });
  const teil = `${pfad}.${process.pid}.teil`;
  const f = await fs.promises.open(teil, 'w');
  try {
    for (const t of wavTeile(daten)) await f.write(t);
    await f.sync();
  } finally { await f.close(); }
  await fs.promises.rename(teil, pfad);
  return { pfad, sha256, frames };
}

/** The result of an op list: the audio, the WAV it was stored as, the map of old frames to new ones, short texts of ops (normalise gain). Deterministic: the
 *  same audio, ops and KERN_VERSION give the same bytes, so the same file. */
export async function rendereBearbeitung(daten: Float32Array, ops: EditOp[], projektOrdner: string):
  Promise<{ daten: Float32Array; sha256: string; pfad: string; frames: number; abbilden: (f: number) => number; meldungen: string[]; version: number }> {
  const r = await wendeAnAsync(daten, ops);
  const w = await schreibeWav(r.daten, path.join(projektOrdner, 'edits'));
  return { daten: r.daten, sha256: w.sha256, pfad: w.pfad, frames: w.frames, abbilden: r.abbilden, meldungen: r.meldungen, version: KERN_VERSION };
}

/** Puts the audio of a derivative into the decode cache under the sha of its WAV, so the next op (and the player) find it at once and need no decode. The
 *  float32 stereo WAV that `schreibeWav` wrote decodes to exactly these samples, so this is the file the decoder would make. An existing file stays. */
export async function legeDekodiertAb(daten: Float32Array, sha256: string, arbeitsordner: string): Promise<void> {
  const ordner = path.join(arbeitsordner, 'audio'), ziel = path.join(ordner, `${sha256}.f32`);
  if (fs.existsSync(ziel)) return;
  await fs.promises.mkdir(ordner, { recursive: true });
  const teil = path.join(ordner, `${sha256}.${process.pid}.teil`);   // the name the decoder's own leftovers have, so a crashed run is cleaned up with them
  const f = await fs.promises.open(teil, 'w');
  try { await f.write(Buffer.from(daten.buffer, daten.byteOffset, daten.byteLength)); await f.sync(); } finally { await f.close(); }
  await fs.promises.rename(teil, ziel);
}
