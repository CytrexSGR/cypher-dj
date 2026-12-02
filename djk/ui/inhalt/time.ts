// Content model time helpers (slice 1, task 1): source seconds <-> quarter positions through a `tempo` content list, and the
// recomputation of the `viertel` fields of the quarter kinds from their authoritative `s`. Text of the contract: djk/contract/inhalt.md.
// Piecewise linear between two entries, the first and the last segment extended: the same rule as `project/warp.ts` and as ARA
// (the initial tempo is the tempo of the first segment, the final tempo that of the last). Pure functions, no file, no server.
// Python twin: djk/inhalt/time.py (same golden files in djk/contract/cases/inhalt/zeit and viertel).
import { VIERTEL_ARTEN } from './envelope.ts';
import type { Art } from './envelope.ts';

export interface TempoEintrag { s: number; viertel: number }

// index i of the segment [tempo[i], tempo[i+1]) whose start is <= x on the given axis; before the first entry 0, after the last n - 2
function segment(tempo: readonly TempoEintrag[], achse: 's' | 'viertel', x: number): number {
  if (!Array.isArray(tempo) || tempo.length < 2) throw new RangeError('tempo needs at least two entries');
  let lo = 0, hi = tempo.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (tempo[mid][achse] <= x) lo = mid; else hi = mid - 1;
  }
  return lo;
}

export function viertelZuSekunde(tempo: readonly TempoEintrag[], q: number): number {
  const i = segment(tempo, 'viertel', q), a = tempo[i], b = tempo[i + 1];
  return a.s + (q - a.viertel) * (b.s - a.s) / (b.viertel - a.viertel);
}

export function sekundeZuViertel(tempo: readonly TempoEintrag[], s: number): number {
  const i = segment(tempo, 's', s), a = tempo[i], b = tempo[i + 1];
  return a.viertel + (s - a.s) * (b.viertel - a.viertel) / (b.s - a.s);
}

/**
 * The entries with `viertel` (abschnitte: `von_viertel`, `bis_viertel`) recomputed from their `s` through `tempo` (the merged tempo content of the
 * source). The correction overlay is tied to source seconds, so a newer tempo map moves the quarters, never the correction. Kinds that carry no quarter
 * position, and a missing or too short tempo list, leave the entries as written (the caller reports `tempo_fehlt`). Returns copies.
 */
export function viertelNeuBerechnen(art: Art, eintraege: readonly Record<string, unknown>[], tempo: readonly TempoEintrag[] | null | undefined): Record<string, unknown>[] {
  const kopien = eintraege.map((e) => ({ ...e }));
  if (!VIERTEL_ARTEN.has(art) || !Array.isArray(tempo) || tempo.length < 2) return kopien;
  for (const e of kopien) {
    if (art === 'abschnitte') {
      e.von_viertel = sekundeZuViertel(tempo, e.von_s as number);
      e.bis_viertel = sekundeZuViertel(tempo, e.bis_s as number);
    } else e.viertel = sekundeZuViertel(tempo, e.s as number);
  }
  return kopien;
}
