// Machine offline render (plan 2026-12-04, spec rule R1): which launch data a module with a groove machine carries into its playback.
// The core launches the machine at the render start from `maschine_start`; the Studio's module PLAY loads the same file.
import type { Projekt } from './model.ts';
import { masterBeats } from './machine_ausrollen.ts';

/** What the machine runs: one pattern, or a chain of patterns (`pos` = index of the chain entry that plays now, as `KettenStand`). */
export type StartLauf = { muster: number } | { kette: number[]; pos?: number };
export type MaschinenStart = { laeufe: [number, number][]; periode: number };

/** The pattern a module plays when the Studio says nothing (spec R1; the open question to Andreas, default pattern 1). */
export const VORGABE_MUSTER = 1;

/**
 * Launch data of the machine of a workbench module, or null when `p` is not a module (`werkbank` set, not `live`) or holds no machine group
 * with `mzellen` tracks. Runs are [slot 1..16, core beat], the first at beat 0; `periode` 0 = no repeat.
 */
export function startKette(p: Projekt, lauf?: StartLauf | null): MaschinenStart | null {
  if (p.werkbank === undefined || p.live === true) return null;
  const g = (p.gruppen ?? []).find((x) => x.maschine && p.spuren.some((s) => s.ausgang?.id === x.id && s.mzellen));
  if (!g?.maschine) return null;
  const gueltig = (m: unknown): m is number => typeof m === 'number' && Number.isInteger(m) && m >= 1 && m <= 16;
  if (lauf && 'kette' in lauf) {
    const kette = lauf.kette.filter(gueltig);
    if (kette.length === lauf.kette.length && kette.length > 0) {
      const spuren = p.spuren.filter((s) => s.ausgang?.id === g.id && s.mzellen);
      const pass = (m: number): number => masterBeats(g.maschine!, spuren.map((s) => s.mzellen?.[m - 1] ?? null));
      return kettenStart(kette, lauf.pos, pass);
    }
  }
  const muster = lauf && 'muster' in lauf && gueltig(lauf.muster) ? lauf.muster : VORGABE_MUSTER;
  return { laeufe: [[muster, 0]], periode: 0 };
}

// The chain from the entry at `pos` on, as the live chain plays it (consecutive equal entries are one run, `kettenLaeufe`); the run list starts
// over after one chain length. A chain of one run is a plain loop of that pattern.
function kettenStart(kette: number[], pos: number | undefined, pass: (m: number) => number): MaschinenStart {
  const ab = pos !== undefined && Number.isInteger(pos) && pos >= 0 && pos < kette.length ? pos : 0;
  const reihe = [...kette.slice(ab), ...kette.slice(0, ab)];
  const laeufe: [number, number][] = [];
  let beat = 0, vorher = -1;
  for (const m of reihe) {
    if (m !== vorher) laeufe.push([m, beat]);
    vorher = m;
    beat += pass(m);
  }
  return laeufe.length === 1 ? { laeufe, periode: 0 } : { laeufe, periode: beat };
}
