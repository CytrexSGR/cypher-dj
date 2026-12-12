// Wave edit core, extended: time-stretch and pitch-shift through the rubberband CLI, R3 engine (design docs/wave-editor-design.md §6.3).
// `dehnen` changes the length (x faktor) and keeps the pitch, `tonhoehe` changes the pitch and keeps the length. For a range only the range is rendered and
// spliced back; the two joints are crossfaded over 2 ms with the original material (the stretched piece starts and ends on the same sound as the original
// range, so the fade is between two nearly equal signals). The same input gives the same bytes (rubberband is deterministic, checked by the tests).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NAHT_FRAMES, pruefeBereich } from './core.ts';
import { MIN_DEHN_FRAMES, WaveFehler, dehnLaenge, type Bereich } from './model.ts';
import { alsWav, lasse, leseWavStereo, rubberbandPfad } from './programme.ts';

/** `d` through rubberband with the given options; the result is cut or padded with silence to exactly `frames` frames. */
async function rubberband(d: Float32Array, optionen: string[], frames: number): Promise<Float32Array> {
  const ordner = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'djk-wave-rb-'));
  try {
    const ein = path.join(ordner, 'ein.wav'), aus = path.join(ordner, 'aus.wav');
    await fs.promises.writeFile(ein, alsWav(d));
    await lasse('rubberband', rubberbandPfad(), ['-q', '-3', ...optionen, ein, aus]);
    const r = leseWavStereo(await fs.promises.readFile(aus));
    if (r.length / 2 === frames) return r;
    const genau = new Float32Array(frames * 2);
    genau.set(r.subarray(0, Math.min(r.length, genau.length)));
    return genau;
  } finally { await fs.promises.rm(ordner, { recursive: true, force: true }); }
}

/** Puts `neu` in place of the range `b` of `d` (the length may differ). The first and the last n frames of `neu` are crossfaded (linear, the two signals are
 *  alike) with the first and last n frames of the range of `d`, so the joints do not click. */
export function setzeBereichEin(d: Float32Array, b: Bereich, neu: Float32Array): Float32Array {
  const laenge = b.bis - b.von, neuFrames = neu.length / 2, n = Math.min(NAHT_FRAMES, laenge >> 1, neuFrames >> 1);
  const stueck = neu.slice();
  for (let i = 0; i < n; i++) {
    const g = (i + 0.5) / n;                                              // 0 -> 1: from the original into the new, and mirrored at the end
    for (const c of [0, 1]) {
      stueck[2 * i + c] = d[2 * (b.von + i) + c] * (1 - g) + neu[2 * i + c] * g;
      const j = neuFrames - 1 - i, k = b.bis - 1 - i;
      stueck[2 * j + c] = d[2 * k + c] * (1 - g) + neu[2 * j + c] * g;
    }
  }
  const aus = new Float32Array(d.length - 2 * laenge + stueck.length);
  aus.set(d.subarray(0, 2 * b.von), 0);
  aus.set(stueck, 2 * b.von);
  aus.set(d.subarray(2 * b.bis), 2 * b.von + stueck.length);
  return aus;
}

function bereichFuer(d: Float32Array, b: Bereich | undefined): { r: Bereich; teil: boolean } {
  const frames = d.length / 2, r = b === undefined ? { von: 0, bis: frames } : pruefeBereich(b, frames);
  if (r.bis - r.von < MIN_DEHN_FRAMES) throw new WaveFehler(422, 'bereich_zu_kurz', `stretch and pitch need at least ${MIN_DEHN_FRAMES} frames (20 ms), got ${r.bis - r.von}`);
  return { r, teil: b !== undefined && !(r.von === 0 && r.bis === frames) };
}

/** Time-stretch: the range (default all) becomes `faktor` times as long, pitch kept. */
export async function dehnen(d: Float32Array, faktor: number, b?: Bereich): Promise<Float32Array> {
  const { r, teil } = bereichFuer(d, b), laenge = r.bis - r.von, neu = dehnLaenge(laenge, faktor);
  const stueck = await rubberband(d.subarray(2 * r.von, 2 * r.bis), ['-t', String(faktor)], neu);
  return teil ? setzeBereichEin(d, r, stueck) : stueck;
}

/** Pitch-shift by `halbtoene` + `cent` / 100 semitones, length kept. `formant` keeps the formants (speech). */
export async function tonhoehe(d: Float32Array, halbtoene: number, cent = 0, formant = false, b?: Bereich): Promise<Float32Array> {
  const { r, teil } = bereichFuer(d, b), laenge = r.bis - r.von;
  const st = halbtoene + cent / 100;
  const stueck = await rubberband(d.subarray(2 * r.von, 2 * r.bis), ['-p', String(st), ...(formant ? ['-F'] : [])], laenge);
  return teil ? setzeBereichEin(d, r, stueck) : stueck;
}
