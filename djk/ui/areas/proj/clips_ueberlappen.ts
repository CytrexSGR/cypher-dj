// E6 (wave 22, K4): two clips of one track whose spans overlap both fire (double hits on a kit track) and nothing warned. This finds them, so proj_aendern
// can answer a hint. No refusal: an overlap may be meant. Touching clips (end == start) do not overlap.
import type { Projekt } from '../../project/model.ts';

export interface Ueberlappung { spur_id: string; spur: string; clips: [string, string]; von_beat: number; bis_beat: number }
const EPS = 1e-9;

export function ueberlappungen(p: Pick<Projekt, 'spuren'>): Ueberlappung[] {
  const aus: Ueberlappung[] = [];
  for (const s of p.spuren) {
    const clips = [...s.clips].sort((a, b) => a.start_beat - b.start_beat || (a.id < b.id ? -1 : 1));
    for (let i = 0; i < clips.length; i++) {
      for (let j = i + 1; j < clips.length; j++) {
        const von = Math.max(clips[i].start_beat, clips[j].start_beat);
        const bis = Math.min(clips[i].start_beat + clips[i].laenge_beats, clips[j].start_beat + clips[j].laenge_beats);
        if (clips[j].start_beat >= clips[i].start_beat + clips[i].laenge_beats - EPS) break;   // sorted by start: no later clip overlaps clips[i] either
        if (bis - von > EPS) aus.push({ spur_id: s.id, spur: s.name, clips: [clips[i].id, clips[j].id], von_beat: von, bis_beat: bis });
      }
    }
  }
  return aus;
}

/** The overlaps `nach` has that `vor` did not (by track and clip pair): an old overlap is not repeated on every later change. */
export function neueUeberlappungen(vor: Pick<Projekt, 'spuren'>, nach: Pick<Projekt, 'spuren'>): Ueberlappung[] {
  const schluessel = (u: Ueberlappung): string => `${u.spur_id}|${u.clips[0]}|${u.clips[1]}|${u.von_beat}|${u.bis_beat}`;
  const alt = new Set(ueberlappungen(vor).map(schluessel));
  return ueberlappungen(nach).filter((u) => !alt.has(schluessel(u)));
}

export interface UeberlappungHinweis {
  index: number; hinweis: 'clips_ueberlappen'; spur_id: string; spur: string; clips: string[]; von_beat: number; bis_beat: number; text: string;
}
export const ueberlappungHinweis = (u: Ueberlappung): UeberlappungHinweis => ({
  index: 0, hinweis: 'clips_ueberlappen', spur_id: u.spur_id, spur: u.spur, clips: u.clips, von_beat: u.von_beat, bis_beat: u.bis_beat,
  text: `clips ${u.clips[0]} and ${u.clips[1]} of track ${u.spur_id} (${u.spur}) overlap from beat ${u.von_beat} to ${u.bis_beat}: `
    + 'both play there (double hits on a kit track); move or shorten one if that is not meant',
});
