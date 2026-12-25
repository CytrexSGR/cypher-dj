// The name of a machine group. An automatic one (`MACHINE C`, older `MASCHINE 3`) only repeats the place. A machine that came from a box carries the name
// of the box ("Treibriemen"), so several free boxes on the desk can be told apart. Pure, no imports beside the type words.
import { TYP_WORT } from './machine_arrangement.ts';

const AUTOMATIC = /^(?:(?:MACHINE|MASCHINE|Machine) [1-9A-H](?: |$)|scene$)/;   // `scene`: the stand-in module of a live scene (machine_sichern.ts)
const REMOVED = / \(removed(?: \d+)?\)$/;

/** The own name in `name` without the type word and the "(removed)" of a backup, or null when there is only an automatic one. */
export function ownMachineName(name: string | undefined, typ: string): string | null {
  const word = TYP_WORT[typ];
  let n = (name ?? '').replace(REMOVED, '').trim();
  if (AUTOMATIC.test(n)) return null;
  if (word && n.startsWith(`${word} `)) n = n.slice(word.length + 1).trim();
  if (word && n.endsWith(` ${word}`)) n = n.slice(0, -word.length - 1).trim();
  return n === '' || n === word || n === `${word} Machine` || n === 'Machine' ? null : n.slice(0, 80);
}
