// Riser-Sampler character and tremolo: the finished swell goes through an effect graph (farbe.json) with graph_render, in forward time, so the
// knob ramps and the tempo grid line up with the word at its end (spec behaviour 2). The graph is a plain effect graph, not a device.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WaveFehler } from '../wave/model.ts';
import { graphRenderPfad, lasse } from '../wave/programme.ts';
import { RISER_SR, rasterBeats, type RiserEinstellung } from './model.ts';

const GRAPH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'farbe.json');

/** Knob position 0..1 of a frequency on a log knob from `min` to `max` Hz (the graph's `regler` node maps min * (max / min)^k). */
const logPos = (hz: number, min: number, max: number): number => Math.log(hz / min) / Math.log(max / min);
const HP = (hz: number): number => logPos(hz, 100, 1000);       // k1, high-pass
const LP = (hz: number): number => logPos(hz, 1000, 12000);     // k2, low-pass

/** The Pre-Verb tremolo: only the Pre-Verb has it, the switch of the Reverse Echo is ping-pong. */
export const hatTremolo = (e: RiserEinstellung): boolean => e.art === 'verb' && e.bewegung;

/**
 * The knob arguments of graph_render for these settings. `laengeBeats` is the riser length at the render tempo.
 * `eng`: the high-pass opens 900 to 150 Hz and the low-pass 1.8 to 9 kHz over the riser. `breit`: chorus mix 0.5. Tremolo: the depth ramps up from 0
 * and has reached 1 one beat before the word (the ramp end is beyond 1, the program clamps it), so the last pulses gate fully whatever the length.
 */
export function farbArgumente(e: RiserEinstellung, laengeBeats: number): string[] {
  const rampe = laengeBeats > 1.5 ? laengeBeats / (laengeBeats - 1) : 3;
  return [
    e.charakter === 'eng' ? `1=${HP(900)}:${HP(150)}` : `1=${HP(100)}`,
    e.charakter === 'eng' ? `2=${LP(1800)}:${LP(9000)}` : `2=${LP(12000)}`,
    `3=${e.charakter === 'breit' ? 0.5 : 0}`,
    hatTremolo(e) ? `4=0:${rampe}` : '4=0',
  ];
}

/** The graph with the tremolo pulse set to the grid: one pulse per grid step, `takt` in beats. */
function graphMitRaster(e: RiserEinstellung): string {
  const g = JSON.parse(fs.readFileSync(GRAPH, 'utf8')) as { knoten: { id: string; takt?: number }[] };
  const trem = g.knoten.find((k) => k.id === 'trem');
  if (!trem) throw new WaveFehler(500, 'programm_fehler', 'farbe.json has no tremolo node `trem`');
  trem.takt = rasterBeats(e.raster, e.gefuehl);
  return JSON.stringify(g);
}

/**
 * The swell coloured by the settings (interleaved stereo, the same length). The same array when the character is `voll` and there is no tremolo.
 * A missing graph_render is `graph_render_fehlt` (503).
 */
export async function faerbe(swell: Float32Array, e: RiserEinstellung, bpm: number): Promise<Float32Array> {
  if (e.charakter === 'voll' && !hatTremolo(e)) return swell;
  const frames = swell.length / 2, laengeBeats = frames / RISER_SR * bpm / 60;
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'riser-farbe-'));
  try {
    const graph = path.join(ordner, 'farbe.json');
    fs.writeFileSync(graph, graphMitRaster(e));
    const roh = await lasse('graph_render', graphRenderPfad(), [graph, `bpm=${bpm}`, `beat0=${-laengeBeats}`, ...farbArgumente(e, laengeBeats)],
      Buffer.from(swell.buffer, swell.byteOffset, swell.byteLength));
    if (roh.length !== swell.byteLength) throw new WaveFehler(500, 'programm_fehler', `graph_render answered ${roh.length} bytes for ${swell.byteLength}`);
    const aus = new Float32Array(swell.length);
    new Uint8Array(aus.buffer).set(roh);
    return aus;
  } finally {
    fs.rmSync(ordner, { recursive: true, force: true });
  }
}
