// Riser render: the swell of one slice, ready to play as a one-shot cell that ends exactly on the word (spec behaviour 1 to 3).
// Pre-Verb and Reverse Echo; character and the Pre-Verb tremolo come from the effect graph (farbe.ts), then mix and the fades.
import { LOOP_MAX_FRAMES } from '../project/model.ts';
import { preverbSwell } from '../wave/preverb.ts';
import { echoSwell } from './echo.ts';
import { faerbe } from './farbe.ts';
import {
  AUSBLENDE_FRAMES, EINBLENDE_FRAMES, RISER_MIN_FRAMES, RISER_SR, RiserFehler, echoWiederholungen, hallAusMenge, rasterBeats, verbLaengeS, type RiserEinstellung,
} from './model.ts';

/** Linear fades on interleaved stereo: `ein` frames up from 0 at the start, `aus` frames down to 0 at the last frame. */
function blende(d: Float32Array, ein: number, aus: number): void {
  const n = d.length / 2;
  for (let i = 0; i < Math.min(ein, n); i++) { const g = i / ein; d[2 * i] *= g; d[2 * i + 1] *= g; }
  for (let j = 0; j < Math.min(aus, n); j++) { const i = n - 1 - j, g = j / aus; d[2 * i] *= g; d[2 * i + 1] *= g; }
}

/**
 * The riser of `slice` (interleaved stereo, 48 kHz). `null` when the slice is shorter than `RISER_MIN_FRAMES`.
 * Throws `zu_lang` (409) when a Reverse Echo would be longer than a cell, `<name>_fehlt` (503) when `hall_render` (Pre-Verb) or `graph_render` (character, tremolo) is missing.
 */
export async function rendereRiser(slice: Float32Array, e: RiserEinstellung, bpm: number): Promise<Float32Array | null> {
  if (!(bpm > 0)) throw new RiserFehler(400, 'argument_ungueltig', 'bpm: a positive number expected');
  const frames = slice.length / 2;
  if (frames < RISER_MIN_FRAMES) return null;
  let swell: Float32Array;
  if (e.art === 'echo') {
    const abstand = Math.round(rasterBeats(e.raster, e.gefuehl) * 60 / bpm * RISER_SR), n = echoWiederholungen(e.menge);
    // a long grid step at a low tempo can outgrow a cell: this pad fails by itself, before the render, instead of the commit of its whole batch
    if (n * abstand > LOOP_MAX_FRAMES) throw new RiserFehler(409, 'zu_lang', 'A cell holds at most 60 s of audio: use a shorter grid step or fewer repeats.');
    swell = echoSwell(slice, n, abstand, e.bewegung);
  } else {
    const vorlauf = Math.round(verbLaengeS(e.menge) * RISER_SR);
    const segment = slice.slice(0, 2 * Math.min(frames, vorlauf));
    swell = await preverbSwell(segment, vorlauf, { ...hallAusMenge(e.menge), pre_ms: 0 });
  }
  swell = await faerbe(swell, e, bpm);
  for (let i = 0; i < swell.length; i++) swell[i] *= e.mix;
  blende(swell, EINBLENDE_FRAMES, AUSBLENDE_FRAMES);
  return swell;
}
