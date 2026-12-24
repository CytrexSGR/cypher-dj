// Every write of the kit.json of one kit folder runs after the one before it. An edit reads kit.json, waits (for the sound file, for the freeze) and writes it
// back: two edits at once would each write a state without the other one and take away a file the other still names. One queue per kit folder; different kits
// run side by side. The writers are the pad writes, the knob edits, the pad trim, the append and UNDO.
import path from 'node:path';

const reihen = new Map<string, Promise<unknown>>();

/** Runs `f` when every write queued before it for the kit folder `ordner` has ended (a failed one does not stop the queue). */
export function inReihe<T>(ordner: string, f: () => T | Promise<T>): Promise<T> {
  const schluessel = path.resolve(ordner);
  const lauf = (reihen.get(schluessel) ?? Promise.resolve()).then(f);
  const ende: Promise<unknown> = lauf.catch(() => {}).then(() => { if (reihen.get(schluessel) === ende) reihen.delete(schluessel); });
  reihen.set(schluessel, ende);
  return lauf;
}
