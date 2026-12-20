// Wave edit core, extended: the pre-verb, a reverse reverb that swells into a point (design docs/wave-editor-design.md §6.4, Befund 20).
// Deviation from the design text: step 3 keeps the FIRST `vorlauf` frames of the reversed result, not the last. The reversed result is
// [reversed tail (the swell), reversed reverb of the segment]: the swell is the first part, and its loudest end sits right at `einsatz`.
//   1. take [einsatz, einsatz + vorlauf) of the dry audio (the start of the word or phrase) and reverse it
//   2. append `vorlauf` frames of silence and run it through the hall, wet only: the reverb tail rings out into the silence
//   3. reverse the whole result: the tail now rises into the end of the swell; keep its first `vorlauf` frames, scale by mix, 5 ms fade in at its start
//   4. add it to [einsatz - vorlauf, einsatz). When einsatz < vorlauf the buffer grows at the front by the missing frames.
import { kurvenWert, umkehren } from './core.ts';
import { SR, WaveFehler, preverbVorsatz, vorlaufFrames, type PreverbHall } from './model.ts';
import { hallRenderPfad, lasse } from './programme.ts';

export const PREVERB_EINBLENDE_FRAMES = 240;                          // 5 ms
const MIN_SEGMENT = 960;                                              // 20 ms of material to reverse

/** `d` through the hall, wet only (`hall_render nass=1`); same length as `d`. */
export async function hallNass(d: Float32Array, hall: PreverbHall): Promise<Float32Array> {
  const args = [String(SR), 'nass=1', `groesse_ms=${hall.groesse_ms}`, `decay_s=${hall.decay_s}`, ...(hall.highcut_hz !== undefined ? [`highcut_hz=${hall.highcut_hz}`] : []),
    ...(hall.pre_ms !== undefined ? [`pre_ms=${hall.pre_ms}`] : [])];
  const roh = await lasse('hall_render', hallRenderPfad(), args, Buffer.from(d.buffer, d.byteOffset, d.byteLength));
  if (roh.length !== d.byteLength) throw new WaveFehler(500, 'programm_fehler', `hall_render answered ${roh.length} bytes for ${d.byteLength}`);
  const aus = new Float32Array(d.length);
  new Uint8Array(aus.buffer).set(roh);
  return aus;
}

/**
 * The swell of a pre-verb without mix and fade: `segment` (the dry start of the word, interleaved stereo) reversed, `vorlauf` frames of silence behind it, the hall
 * wet only, reversed again; the first `vorlauf` frames are the swell, interleaved stereo, `2 * vorlauf` values. Its loudest end is the word onset.
 */
export async function preverbSwell(segment: Float32Array, vorlauf: number, hall: PreverbHall): Promise<Float32Array> {
  const seg = segment.length / 2;
  const eingang = new Float32Array(2 * (seg + vorlauf));
  eingang.set(umkehren(segment), 0);
  const nass = await hallNass(eingang, hall);
  const swell = new Float32Array(2 * vorlauf);
  for (let i = 0; i < vorlauf; i++) {                                 // the first `vorlauf` frames of the reversed result = the reversed tail
    const q = seg + vorlauf - 1 - i;
    swell[2 * i] = nass[2 * q]; swell[2 * i + 1] = nass[2 * q + 1];
  }
  return swell;
}

/** The pre-verb. Returns the new buffer (longer by `preverbVorsatz` frames at the front when the swell starts before frame 0). */
export async function preverb(d: Float32Array, einsatz: number, vorlaufMs: number, hall: PreverbHall): Promise<Float32Array> {
  const frames = d.length / 2, vorlauf = vorlaufFrames(vorlaufMs);
  if (!Number.isInteger(einsatz) || einsatz < 0 || einsatz >= frames) throw new WaveFehler(422, 'bereich_ausserhalb', `einsatz ${einsatz} is not inside 0..${frames}`);
  const segment = Math.min(vorlauf, frames - einsatz);
  if (segment < MIN_SEGMENT) throw new WaveFehler(422, 'bereich_zu_kurz', `the pre-verb needs ${MIN_SEGMENT} frames of audio behind the onset, got ${segment}`);
  const swell = await preverbSwell(d.slice(2 * einsatz, 2 * (einsatz + segment)), vorlauf, hall);
  const ein = Math.min(PREVERB_EINBLENDE_FRAMES, vorlauf);
  for (let i = 0; i < vorlauf; i++) {
    const g = hall.mix * (i < ein ? kurvenWert('linear', i / ein) : 1);
    swell[2 * i] *= g; swell[2 * i + 1] *= g;
  }
  const vorsatz = preverbVorsatz(einsatz, vorlaufMs), aus = new Float32Array(d.length + 2 * vorsatz);
  aus.set(d, 2 * vorsatz);
  const start = vorsatz + einsatz - vorlauf;                           // >= 0 by construction
  for (let i = 0; i < 2 * vorlauf; i++) aus[2 * start + i] += swell[i];
  return aus;
}
