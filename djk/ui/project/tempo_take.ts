// Tempo map 2 task 14 (E6): the project beat a recording has reached `e` seconds after the take start, by the tempo map.
import { beatZuSek, sekZuBeat } from '../public/production/tempo_map.js';
import type { MitTempo } from './tempo_rechnung.ts';

/** The unrolled project beat `e` seconds after the take start: one pass from startBeat to the loop end, then passes of the loop
 *  (equal tempo at both ends: no seam ramp). */
export function takeBeat(k: MitTempo, startBeat: number, loop: { von_beat: number; bis_beat: number } | null, e: number): number {
  const sek = (b: number): number => beatZuSek(k.tempo_karte ?? [], k.tempo_bpm, b);
  const beatBei = (s: number): number => sekZuBeat(k.tempo_karte ?? [], k.tempo_bpm, s);
  if (!loop || !(loop.bis_beat > loop.von_beat) || startBeat < loop.von_beat || startBeat >= loop.bis_beat) return beatBei(sek(startBeat) + e);
  const { von, bis } = { von: loop.von_beat, bis: loop.bis_beat };
  const d0 = sek(bis) - sek(startBeat), d = sek(bis) - sek(von);
  if (e < d0) return beatBei(sek(startBeat) + e);
  const n = Math.floor((e - d0) / d), r = e - d0 - n * d;
  return bis + n * (bis - von) + beatBei(sek(von) + r) - von;
}
