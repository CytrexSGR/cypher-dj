// Word transcripts of audio files (plan P3, format schema 1). Only the read side that the sampler cut methods need: where a transcript lives, the sha256
// of a file, reading and checking a transcript, and its words in the frames of a cut. Making a transcript (the child process) is not here.
//   <sampler folder>/worte/<sha256[:16]>.json   one transcript per source file; `listeSchnitte` ignores it (no schnitt.json)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { samplerOrdner } from './schnitt.ts';

export const SR = 48000;

export type WortEintrag = { wort: string; start: number; ende: number; p: number; db: number; zweifel: boolean; region: number };
export type Worte = {
  schema: 1; art: 'worte'; quelle: { pfad: string; sha256: string; dauer_s: number; sr: number }; modell: string; rechner: string; sprache: string; sprache_p: number;
  regel: unknown; erstellt: string; sekunden: number; woerter: WortEintrag[]; regionen: { nr: number; start: number; ende: number; spitze_db: number; text: string; von: number; bis: number }[];
};
/** A word in frames of a cut (half open `[von, bis)`). */
export type WortFrames = { von: number; bis: number; text: string; zweifel: boolean };

/** A transcript file that exists but is not a schema 1 transcript. */
export class WorteUngueltig extends Error {}

export const worteOrdner = (store: string = samplerOrdner()): string => path.join(store, 'worte');
export const worteDatei = (sha: string, store: string = samplerOrdner()): string => path.join(worteOrdner(store), `${sha.slice(0, 16)}.json`);

/** The sha256 (64 hex) of a file's bytes, read in blocks. */
export function sha256Datei(pfad: string): string {
  const h = crypto.createHash('sha256');
  const fd = fs.openSync(pfad, 'r');
  try {
    const block = Buffer.allocUnsafe(1 << 20);
    for (;;) { const n = fs.readSync(fd, block, 0, block.length, null); if (n === 0) break; h.update(block.subarray(0, n)); }
  } finally { fs.closeSync(fd); }
  return h.digest('hex');
}

const zahl = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

/** The transcript of the file with this sha256 (64 hex; its first 16 name the file), null when there is none. A file that is not valid schema 1 throws
 *  WorteUngueltig (a half-written or foreign file must not look like "no words"). */
export function leseWorte(sha: string, store: string = samplerOrdner()): Worte | null {
  if (typeof sha !== 'string' || !/^[0-9a-f]{16,64}$/.test(sha)) return null;
  let roh: string;
  try { roh = fs.readFileSync(worteDatei(sha, store), 'utf8'); } catch { return null; }
  const falsch = (was: string): never => { throw new WorteUngueltig(`transcript ${sha.slice(0, 16)}.json: ${was}`); };
  let t: Worte;
  try { t = JSON.parse(roh) as Worte; } catch { return falsch('not JSON'); }
  if (t === null || typeof t !== 'object' || t.schema !== 1 || t.art !== 'worte') return falsch('schema 1, art worte expected');
  if (t.quelle === null || typeof t.quelle !== 'object' || typeof t.quelle.sha256 !== 'string' || !t.quelle.sha256.startsWith(sha.slice(0, 16))) return falsch('quelle.sha256 does not match its file name');
  if (!Array.isArray(t.woerter)) return falsch('woerter: list expected');
  for (const w of t.woerter) {
    if (w === null || typeof w !== 'object' || typeof w.wort !== 'string' || !zahl(w.start) || !zahl(w.ende) || w.start < 0 || w.ende < w.start || typeof w.zweifel !== 'boolean') {
      return falsch('a word needs wort, start, ende (seconds, ende not before start) and zweifel');
    }
  }
  return t;
}

/** The words of a transcript in the frames of a cut: seconds · 48 000 minus `startFrames` (the leading silence the cut dropped), only words that start inside
 *  `[0, frames)`; the end is cut at `frames`. A word whose start lies inside the dropped silence but that reaches past it (whisper often stamps the first word
 *  at 0.0 although the file is silent for a few ms) starts at frame 0; a word that ends inside the dropped silence is gone. In time order. */
export function woerterInFrames(t: Worte, startFrames: number, frames: number): WortFrames[] {
  const aus: WortFrames[] = [];
  for (const w of t.woerter) {
    const roh = Math.round(w.start * SR) - startFrames;
    if (roh < 0 && Math.round(w.ende * SR) - startFrames <= 0) continue;
    const von = Math.max(0, roh);
    if (von >= frames) continue;
    const bis = Math.min(frames, Math.max(von + 1, Math.round(w.ende * SR) - startFrames));
    aus.push({ von, bis, text: w.wort, zweifel: w.zweifel });
  }
  return aus.sort((a, b) => a.von - b.von);
}

/** The words of a library loop (`<loop folder>/worte.json`, plan §2) in the frames of the loop audio after the `versatz_frames` rotation (frame 0 = beat 1),
 *  null when the loop has no such file. A word that the rotation cuts in two is dropped. A file that is not valid throws WorteUngueltig. */
export function leseLoopWorte(ordner: string, frames: number, versatz: number): WortFrames[] | null {
  let roh: string;
  try { roh = fs.readFileSync(path.join(ordner, 'worte.json'), 'utf8'); } catch { return null; }
  const falsch = (was: string): never => { throw new WorteUngueltig(`${path.join(path.basename(ordner), 'worte.json')}: ${was}`); };
  let t: { schema?: unknown; art?: unknown; woerter?: unknown };
  try { t = JSON.parse(roh); } catch { return falsch('not JSON'); }
  if (t === null || typeof t !== 'object' || t.schema !== 1 || t.art !== 'loop_worte' || !Array.isArray(t.woerter)) return falsch('schema 1, art loop_worte expected');
  const start = versatz < 0 ? frames + versatz : versatz;
  const aus: WortFrames[] = [];
  for (const w of t.woerter as { wort: unknown; von: unknown; bis: unknown; zweifel?: unknown }[]) {
    if (w === null || typeof w !== 'object' || typeof w.wort !== 'string' || !Number.isInteger(w.von) || !Number.isInteger(w.bis) || (w.von as number) < 0 || (w.bis as number) <= (w.von as number)) {
      return falsch('a word needs wort and integer von < bis (frames of loop.f32)');
    }
    const von = (((w.von as number) - start) % frames + frames) % frames;
    const bis = von + ((w.bis as number) - (w.von as number));
    if (bis <= frames) aus.push({ von, bis, text: w.wort, zweifel: w.zweifel === true });
  }
  return aus.sort((a, b) => a.von - b.von);
}
