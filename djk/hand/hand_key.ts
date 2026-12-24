// Moved unchanged out of hand_live.ts: the key of a clip as the text of the harmony lane.
import { type Json, http } from './hand_core.ts';

// harmonie tonart_von_clip: the key segment of a clip's analysed content as the lane's key text ("A minor"), or null (no content, 404, empty, no known scale)
export const isObjJ = (x: unknown): x is Json => x !== null && typeof x === 'object' && !Array.isArray(x);
const SKALEN_ABSTAENDE: Array<[string, readonly number[]]> = [
  ['minor', [0, 2, 3, 5, 7, 8, 10]], ['major', [0, 2, 4, 5, 7, 9, 11]], ['dorian', [0, 2, 3, 5, 7, 9, 10]], ['phrygian', [0, 1, 3, 5, 7, 8, 10]],
  ['harmonic minor', [0, 2, 3, 5, 7, 8, 11]], ['melodic minor', [0, 2, 3, 5, 7, 9, 11]], ['mixolydian', [0, 2, 4, 5, 7, 9, 10]],
  ['lydian', [0, 2, 4, 6, 7, 9, 11]], ['locrian', [0, 1, 3, 5, 6, 8, 10]], ['minor pentatonic', [0, 3, 5, 7, 10]], ['major pentatonic', [0, 2, 4, 7, 9]], ['blues', [0, 3, 5, 6, 7, 10]],
];
const TON_TEXT = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export function tonartText(grundton: unknown, intervalle: unknown): string | null {
  if (!Number.isInteger(grundton) || !Array.isArray(intervalle) || intervalle.length !== 12) return null;
  const wurzel = (((grundton as number) * 7) % 12 + 12) % 12;   // circle-of-fifths index from C to pitch class
  const stufen = intervalle.map((v, i) => (Number(v) > 0 ? i : -1)).filter((i) => i >= 0);
  const hit = SKALEN_ABSTAENDE.find(([, a]) => a.length === stufen.length && a.every((x, i) => x === stufen[i]));
  return hit ? `${TON_TEXT[wurzel]} ${hit[0]}` : null;
}
export async function tonartVonClip(clipId: string): Promise<{ text: string; quelle: Json } | null> {
  const r = await http('GET', `/proj/clip/${encodeURIComponent(clipId)}/inhalt?art=tonarten`).catch(() => null);
  if (!r || r.code !== 200 || !isObjJ(r.j)) return null;
  const art = (r.j.arten as Json | undefined)?.tonarten as Json | undefined;
  const liste = isObjJ(art) && Array.isArray(art.eintraege) ? (art.eintraege as Json[]).filter(isObjJ) : [];
  if (liste.length === 0) return null;
  const start = typeof r.j.start_beat === 'number' ? r.j.start_beat : null;
  const klingt = start === null ? [] : liste.filter((e) => typeof e.beat === 'number' && e.beat <= start);
  const e = klingt.length ? klingt[klingt.length - 1] : liste[0];
  const text = tonartText(e.grundton, e.intervalle);
  if (text === null) return null;
  return { text, quelle: { clip_id: clipId, grad: (e.grad ?? art?.grad ?? null) as Json[string], erzeuger: (art?.erzeuger ?? null) as Json[string] } };
}
