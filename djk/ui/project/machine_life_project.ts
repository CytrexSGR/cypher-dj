// LIFE of a machine of a project: its stored setting plus what only the project and the graph folder know (the studio key, the category of a graph),
// put together for the unroller (machine_life_row.ts).
import { categoryOf } from '../graphs.ts';
import type { Gruppe, Projekt, Spur } from './model_types.ts';
import type { RowLife } from './machine_ausrollen.ts';
import type { LifeState } from './machine_life.ts';
import { filledRows, lifeTracks, rowLife, type GraphCategory } from './machine_life_row.ts';
import type { LifeTrack } from './machine_life_rules.ts';

export const graphCategory: GraphCategory = (graph) => categoryOf(graph);

/** The setting in force: the stored one, with the variations AGAIN holds. */
export const lifeState = (g: Gruppe, hold?: (number | null)[]): LifeState | undefined =>
  (g.maschine?.life ? { ...g.maschine.life, ...(hold ? { hold } : {}) } : undefined);

/** What the rules need to know of the tracks of the machine `g` (`spuren` = its tracks in machine order). */
export const tracksOf = (p: Projekt, g: Gruppe, spuren: Spur[]): LifeTrack[] => lifeTracks(g.maschine!, spuren, p.tonart, graphCategory);

/** The living layer of one machine: per slot 1..16 what the unroller asks (undefined while nothing lives), and `key`, which names everything about the
 *  project that the layer depends on besides the cells themselves. */
export type MachineRows = ((slot: number) => RowLife | undefined) & { key: string };

export function machineLife(p: Projekt, g: Gruppe, spuren: Spur[], hold?: (number | null)[]): MachineRows {
  const life = lifeState(g, hold);
  if (!life || life.amount <= 0) return Object.assign(() => undefined, { key: '' });
  const tracks = tracksOf(p, g, spuren), rows = filledRows(spuren);
  return Object.assign((slot: number) => rowLife(life, tracks, slot, rows), { key: JSON.stringify([life, tracks, rows]) });
}

// A living row costs many times a plain one (64 passes), and most writes change one row or none: the streams of the last rows are kept and taken again
// while everything they were made from is the same.
const KEPT = new Map<string, unknown>();
const KEPT_ROWS = 64;   // four machines with every pattern filled
export function keptRow<T>(key: string, make: () => T): T {
  const hit = KEPT.get(key) as T | undefined;
  if (hit !== undefined) { KEPT.delete(key); KEPT.set(key, hit); return hit; }
  const made = make();
  KEPT.set(key, made);
  if (KEPT.size > KEPT_ROWS) KEPT.delete(KEPT.keys().next().value!);
  return made;
}
