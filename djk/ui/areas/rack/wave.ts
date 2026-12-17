// GET /kits/welle?name&note&n=64 (drum rack, W1-C): `n` min/max pairs of the sound of a note, for the waveform of a pad. The raw file, before the pad's
// window and gain; `name` is a kit or a composite target (`techno+rec`, notes from 128 lie in the extra kit).
import fs from 'node:fs';
import path from 'node:path';
import { KitFehler } from '../../project/kit_storage.ts';
import { liesRohKit, loeseNote, teileDes } from './part.ts';
import type { WelleAntwort } from './contract.ts';

export const WELLE_N_STANDARD = 64, WELLE_N_MAX = 512;
const rund = (x: number): number => Math.round(x * 10000) / 10000;

/** The peaks of one sound: `n` buckets over its frames, min and max of both channels per bucket, rounded to four decimals. */
export function spitzen(roh: Float32Array, n: number): { min: number[]; max: number[] } {
  const frames = roh.length >> 1, min: number[] = [], max: number[] = [];
  for (let b = 0; b < n; b++) {
    const von = Math.floor(b * frames / n), bis = Math.max(von + 1, Math.floor((b + 1) * frames / n));
    let lo = 0, hi = 0;
    for (let f = von; f < Math.min(bis, frames); f++) for (const v of [roh[2 * f], roh[2 * f + 1]]) { if (v < lo) lo = v; if (v > hi) hi = v; }
    min.push(rund(lo)); max.push(rund(hi));
  }
  return { min, max };
}

export async function berechneWelle(wurzel: string, ziel: string, note: number, n: number): Promise<WelleAntwort> {
  if (!Number.isInteger(n) || n < 1 || n > WELLE_N_MAX) throw new KitFehler(400, 'ausserhalb_bereich', `n must be a whole number from 1 to ${WELLE_N_MAX}`);
  const { teil, lokal } = loeseNote(teileDes(ziel, wurzel), note);
  const kl = liesRohKit(teil.ordner)?.klaenge.find((k) => k.note === lokal);
  if (!kl) throw new KitFehler(404, 'pad_unbekannt');
  let buf: Buffer;
  try { buf = await fs.promises.readFile(path.join(teil.ordner, kl.datei)); } catch { throw new KitFehler(404, 'quelle_unlesbar'); }
  const roh = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length - (buf.length % 4)));
  return { ok: true, name: ziel, note, n, ...spitzen(roh, n) };
}
