// What a cut is, as the catalogues name it. A cut carries no kind of its own: a chopped break is recognised by the words of its name or of its
// source (brk, break, breakbeat, amen, chop) and by having slices to play. Pure; graphs.ts, the cut row and the cut search use this one place.
import type { Schnitt } from './schnitt.ts';

const BREAK_WORT = /(?<![a-z])(brk|breaks?|breakbeats?|amen|chops?)(?![a-z])/i;
const TEXT_MAX = 90;   // KATEGORIE_TEXT_MAX of graphs.ts

/** The file or loop name of the source: the last path segment without its extension. */
const quellName = (ref: string): string => (ref.split('/').pop() ?? ref).replace(/\.[a-z0-9]{2,5}$/i, '');

/** True for a cut that reads as a chopped break: at least two slices, and a break word in the cut name or the source name. */
export function istBreakSchnitt(s: Schnitt): boolean {
  if (s.grenzen.length - 1 < 2) return false;
  return BREAK_WORT.test(s.name) || BREAK_WORT.test(quellName(s.quelle.ref));
}

/** The one-line text of a break cut, at most 90 characters (the name is cut to fit): what it is, how many slices, which note plays which slice. */
export function breakText(s: Schnitt): string {
  const rest = `, ${s.grenzen.length - 1} slices, note n-1 = slice n`;
  const kopf = 'Break chops: ';
  return `${kopf}${s.name.slice(0, TEXT_MAX - kopf.length - rest.length).trimEnd()}${rest}`;
}
