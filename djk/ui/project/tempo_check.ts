// Tempo map checks of a command list: D6 (an unwarped audio clip never overlaps a ramp, so its clip-local seconds use one constant tempo) and
// D8 (the loop seam hint). Without a map every function returns at once: a project without `tempo_karte` pays nothing.
import { bpmBei, rampeEnde, tempoWechselIn } from '../public/production/tempo_map.js';
import type { Projekt } from './model_types.ts';
import { audioKopien } from './playback_ausrollen.ts';

/** What the hint reads of a project: a snapshot is enough (a command may change the project in place). */
export type TempoStand = Pick<Projekt, 'tempo_bpm' | 'tempo_karte' | 'loop'>;
export const tempoStand = (p: TempoStand): TempoStand => ({ tempo_bpm: p.tempo_bpm, tempo_karte: p.tempo_karte, loop: { ...p.loop } });

/** The hint of a loop whose two ends play at different tempi (the core ramps back to the tempo of the loop start over the first beat of every later pass). */
export interface TempoHinweis { index: number; hinweis: 'tempo_loop_naht'; text: string }

/**
 * The first unwarped audio clip (`warp?.an !== true`) with a copy, as `zaehleAusgerollt` counts them after unrolling loops, whose
 * [start, start + laenge) meets a ramp of the map, as `{ clip_id, beat }` (the beat the ramp starts on), or null.
 */
export function tempoImClip(p: Pick<Projekt, 'spuren' | 'tempo_karte'>): { clip_id: string; beat: number } | null {
  if (!p.tempo_karte?.length) return null;
  for (const s of p.spuren) {
    for (const c of s.clips) {
      if (c.art !== 'audio' || c.warp?.an === true) continue;
      for (const k of audioKopien(c)) {
        const e = tempoWechselIn(p.tempo_karte, k.start_beat, k.start_beat + k.laenge_beats);
        if (e) return { clip_id: c.id, beat: e.beat };
      }
    }
  }
  return null;
}

/** The tempi at the two ends of the loop, or null when the loop is off or there is no map. */
const naht = (p: TempoStand): [number, number] | null =>
  p.loop.an && p.tempo_karte?.length ? [bpmBei(p.tempo_karte, p.tempo_bpm, p.loop.von_beat), bpmBei(p.tempo_karte, p.tempo_bpm, p.loop.bis_beat)] : null;

/**
 * The core adds no seam ramp (arr_tempo_map.h, tempo_naht_ziel) when an entry reaches into the first beat of the loop or runs over its end:
 * the ramp would overlap it.
 * The core also adds none without room in the 64 segments of the clock; that case is not known here.
 */
const ohneRampe = (p: TempoStand): boolean => {
  const { von_beat: von, bis_beat: bis } = p.loop;
  return !!tempoWechselIn(p.tempo_karte, von, von + 1) || !!(p.tempo_karte ?? []).find((e) => e.beat < bis && rampeEnde(e) > bis);
};

/** The loop seam hint of command `index`: the loop is on, a map exists, the tempo at `bis_beat` differs from the one at `von_beat`, and that changed. */
export function tempoHinweise(alt: TempoStand, neu: TempoStand, index: number): TempoHinweis[] {
  const n = naht(neu);
  if (!n || n[0] === n[1]) return [];
  const a = naht(alt);
  if (a && a[0] === n[0] && a[1] === n[1] && ohneRampe(alt) === ohneRampe(neu)) return [];
  const [von, bis] = [Math.round(n[0] * 100) / 100, Math.round(n[1] * 100) / 100];
  const was = ohneRampe(neu)
    ? `a tempo change reaches into the first beat of the loop or over its end, so no ramp is added at the wrap `
      + `and every pass after the first starts at the tempo it arrives with`
    : `every pass after the first begins with a one-beat ramp from ${bis} BPM back to ${von} BPM, the tempo of the loop start`;
  return [{ index, hinweis: 'tempo_loop_naht', text: `the loop ends at ${bis} BPM and starts at ${von} BPM: ${was}` }];
}
