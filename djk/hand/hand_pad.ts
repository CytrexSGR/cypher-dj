// pad actions vorschlaege and uebernehmen (track structure task 9): the suggested cues of a deck's sections, and taking them into the free pads.
import { type Json, http } from './hand_core.ts';

type Vorschlag = { takt?: unknown; name?: unknown; quell_beat?: unknown; da?: unknown };

export async function padAbschnitte(p: Record<string, unknown>): Promise<{ code: number; j: Json }> {
  if (p.aktion === 'uebernehmen') return http('POST', '/deck/cues_uebernehmen', { deck: p.deck });
  const r = await http('GET', `/deck/abschnitte?deck=${encodeURIComponent(String(p.deck))}`);
  if (r.code !== 200) return r;
  const antwort = r.j as { vorschlaege?: Vorschlag[]; abschnitte?: unknown[] };
  const liste = (antwort.vorschlaege ?? []).map((v) => ({ takt: v.takt, name: v.name, quell_beat: v.quell_beat, da: v.da }));
  if (liste.length === 0 && (antwort.abschnitte?.length ?? 0) > 0) {
    return { code: 200, j: { vorschlaege: [], text: `deck ${p.deck} has sections but none that makes a cue` } as unknown as Json };
  }
  if (liste.length === 0) return { code: 200, j: { vorschlaege: [], text: `deck ${p.deck} has no sections: prepare the track, or the analysis found no drop` } as unknown as Json };
  return { code: 200, j: { vorschlaege: liste } as unknown as Json };
}
