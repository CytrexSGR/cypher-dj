// Run state of machine tracks and the launch target of the raster `ende` (groove machines, plan groovebox-housing-1 task 2).
// Pure functions: the mirror of /zustand/zelle and the clock go in, the run state or a beat comes out. machine.ts keeps the mirror and calls these.
import { LOOP_RASTER_BEATS, type MaschinenRaster } from '../../project/model.ts';
import { LOOP_VORLAUF_MS, loopBeatJetzt, loopZielBeat, type UhrStand } from './loopdeck_bar.ts';

// `aendert`: a write changed the playing cell and sounds from the next pass (decided by the page server, see machine.ts; never read from `verwaist`)
export type MLauf = { muster: number | null; ab_beat: number; wartend: { muster: number | null; ab_beat: number } | null; durchlauf: number | null;
  aendert: boolean };
export type Spiegel = { zelle: number; ab_beat: number; wartend: number; wartend_ab: number; verwaist: number };

const EPS = 1e-9;
export const leerLauf = (): MLauf => ({ muster: null, ab_beat: 0, wartend: null, durchlauf: null, aendert: false });

// The run state of ONE track from its mirror. wartend > 0 is a pending pattern, 0 a pending stop. durchlauf = floor((beat now - anchor) / pass length);
// null without a clock or without a pass length (`passBeats` is the length of the playing cell of this track).
export function laufSpur(spiegel: Spiegel | undefined, passBeats: number | null, beatJetzt: number | null): MLauf {
  if (!spiegel) return leerLauf();
  const wartend = spiegel.wartend >= 0 ? { muster: spiegel.wartend > 0 ? spiegel.wartend : null, ab_beat: spiegel.wartend_ab } : null;
  if (!(spiegel.zelle > 0)) return { ...leerLauf(), wartend };
  const durchlauf = beatJetzt === null || passBeats === null || !(passBeats > 0) ? null
    : Math.max(0, Math.floor((beatJetzt - spiegel.ab_beat) / passBeats + EPS));
  return { muster: spiegel.zelle, ab_beat: spiegel.ab_beat, wartend, durchlauf, aendert: false };
}

// The end of the running pass: ab_beat + (durchlauf + 1) * passBeats, durchlauf = floor((beat now - anchor) / pass length). The core plays the old pass to its
// end and switches to an edited cell at that seam, so an edit sounds from this beat on.
export function aendertBis(o: { ab_beat: number; passBeats: number; beatJetzt: number }): number {
  const durchlauf = Math.max(0, Math.floor((o.beatJetzt - o.ab_beat) / o.passBeats + EPS));
  return o.ab_beat + (durchlauf + 1) * o.passBeats;
}

// The target beat of a launch. A grid raster is the next grid point of the loop deck rule. `ende`: the end of the running pass,
// A + ceil((beat now + lead - A) / M) * M, A the anchor of the playing pattern, M its pass length; with nothing playing `ende` acts as `takt`.
// Throws KeineUhrFehler without a clock (the caller turns it into its refusal).
export function zielBeat(
  o: { raster: MaschinenRaster; spielt: { ab_beat: number } | null; passBeats: number | null; uhr: UhrStand | null; jetztMs: number },
): number {
  let raster = o.raster;
  if (raster === 'ende') {
    if (o.spielt && o.passBeats !== null && o.passBeats > 0) {
      const jetzt = loopBeatJetzt(o.uhr, o.jetztMs);
      const vorlauf = LOOP_VORLAUF_MS * o.uhr!.bpm / 60000;
      return o.spielt.ab_beat + Math.ceil((jetzt + vorlauf - o.spielt.ab_beat) / o.passBeats - EPS) * o.passBeats;
    }
    raster = 'takt';
  }
  return loopZielBeat(o.uhr, LOOP_RASTER_BEATS[raster], o.jetztMs);
}
