// Set to project: as much of a set as one project holds. A long evening can play more notes than the core takes (MAX_NOTEN after unrolling loops); such a
// project would open but neither play nor take an edit. So the conversion runs once over everything, and only when that is over a limit again with fewer
// bars until it fits; the hint of set_project.ts names the bar it stops at.
import { pruefeGrenzen } from './commands.ts';
import { MAX_CLIPS, MAX_NOTEN } from './model_types.ts';
import { zaehleAusgerollt } from './playback.ts';
import { SetFehler, type SetErgebnis } from './set_project.ts';

const LUFT = 0.95;      // room left below the limits, so the project can still be edited
const VERSUCHE = 8;     // every try is at least a quarter shorter: the last one holds an eighth of the set or less

const grenzeVon = (r: SetErgebnis): string | null => {
  try { pruefeGrenzen(r.projekt); } catch (e) {
    if ((e as { grund?: unknown }).grund === 'zu_gross') return (e as Error).message;
  }
  return null;
};

/** Runs `baue` with fewer and fewer bars until the project is within the limits. `baue(undefined)` is the whole set. */
export async function passendeLaenge(baue: (hoechstens?: number) => SetErgebnis,
  pause: () => Promise<void> = () => new Promise((f) => { setImmediate(f); })): Promise<SetErgebnis> {
  let r = baue();
  for (let i = 0; i < VERSUCHE; i++) {
    const grenze = grenzeVon(r);
    if (grenze === null && !r.zu_gross) return r;
    const g = zaehleAusgerollt(r.projekt);
    const anteil = Math.min(0.75, LUFT * MAX_NOTEN / Math.max(1, g.noten), LUFT * MAX_CLIPS / Math.max(1, g.clips));
    const kuerzer = Math.floor(r.takte * anteil);
    if (kuerzer < 1) break;
    await pause();   // the server answers between two tries
    r = baue(kuerzer);
  }
  const grenze = grenzeVon(r);
  if (grenze !== null) throw new SetFehler('zu_gross', grenze);
  return r;          // a machine run that does not fit even alone: its hint says so
}
