// The hand tool `proj_verlauf`. The history of a project only grows and the answer cap cuts the END of a text, so the hand answers the newest
// entries (oldest first, as the page route gives them) and says how many older ones it left out. The tool entry stays in hand_proj.ts, which is
// at its size ceiling.
import { type Json, http, ANTWORT_MAX } from './hand_core.ts';

export const VERLAUF_ANZAHL = 100, VERLAUF_ANZAHL_MAX = 500;
export const VERLAUF_TEXT = 'History of the open project, oldest first: rev, zeit (ms since 1970), quelle (andreas or cypher), label, art (aendern, undo, redo). '
  + `Answers the newest ${VERLAUF_ANZAHL} entries (anzahl up to ${VERLAUF_ANZAHL_MAX}); when older ones are left out the answer is {eintraege, ausgelassen, hinweis}, else the plain list. bis_rev pages back.`;
export const verlaufSchema = () => ({ type: 'object' as const, properties: { anzahl: { type: 'integer', minimum: 1, maximum: VERLAUF_ANZAHL_MAX, description: 'how many of the newest entries' },
  bis_rev: { type: 'integer', minimum: 1, description: 'only entries with a rev below this one' } } });

export async function verlaufLauf(p: Json): Promise<{ code: number; j: Json }> {
  const r = await http('GET', '/proj/verlauf');
  if (r.code !== 200 || !Array.isArray(r.j)) return r;
  const alle = r.j as unknown as { rev: number }[];
  const bis = typeof p.bis_rev === 'number' ? alle.filter((e) => e.rev < (p.bis_rev as number)) : alle;
  const anzahl = typeof p.anzahl === 'number' ? Math.min(VERLAUF_ANZAHL_MAX, Math.max(1, Math.trunc(p.anzahl))) : VERLAUF_ANZAHL;
  let ab = Math.max(0, bis.length - anzahl);
  // long labels: give up the oldest ones until the text fits (room is left for the note around the list)
  while (ab < bis.length - 1 && JSON.stringify(bis.slice(ab)).length > ANTWORT_MAX - 400) ab += Math.ceil((bis.length - ab) / 20);
  const eintraege = bis.slice(ab);
  if (ab === 0) return { code: 200, j: eintraege as unknown as Json };
  return { code: 200, j: { eintraege, ausgelassen: ab, hinweis: `${ab} older entries left out: ask again with bis_rev ${eintraege[0].rev} (anzahl up to ${VERLAUF_ANZAHL_MAX})` } };
}
