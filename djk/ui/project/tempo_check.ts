// Tempo map checks of a command list: D6 (an unwarped audio clip never overlaps a ramp, so its clip-local seconds use one constant tempo) and
// D8 (the loop seam hint). Without a map every function returns at once: a project without `tempo_karte` pays nothing.
import { bpmBei, dauerSek, rampeEnde, tempoWechselIn } from '../public/production/tempo_map.js';
import type { Projekt } from './model_types.ts';
import { kartenStempel, stempelGleich } from './karten_stempel.ts';
import { audioKopien } from './playback_ausrollen.ts';

/** What the hint reads of a project: a snapshot is enough (a command may change the project in place). */
export type TempoStand = Pick<Projekt, 'tempo_bpm' | 'tempo_karte' | 'loop'> & Partial<Pick<Projekt, 'spuren'>>;
/**
 * Handlers edit the draft in place (push, splice, field writes on the same clips), so a reference to `spuren` would already show the state after the
 * command. The clips are copied one level deep, and only while a seam can exist (loop on, map present): otherwise nothing reads them.
 */
export const tempoStand = (p: TempoStand): TempoStand => ({
  tempo_bpm: p.tempo_bpm, tempo_karte: p.tempo_karte, loop: { ...p.loop },
  spuren: p.loop.an && p.tempo_karte?.length && p.spuren ? p.spuren.map((s) => ({ ...s, clips: s.clips.map((c) => ({ ...c })) })) : p.spuren,
});

/** The hint of a loop whose two ends play at different tempi (the core ramps back to the tempo of the loop start over the first beat of every later pass). */
export interface TempoHinweis { index: number; hinweis: 'tempo_loop_naht'; text: string }

const drei = (x: number): number => Math.round(x * 1000) / 1000;

/** A clip as a player names it: its name with the id in brackets (the id alone for an unnamed clip). */
const klang = (c: { id: string; name?: string }): string => (c.name ? `${c.name} (${c.id})` : c.id);

/**
 * E4, the check of every command list: the first audio clip the tempo map does not allow, as `{ clip_id, text }`, or null. `vorher` is the project before
 * the list (a map edit is a changed `tempo_bpm` or `tempo_karte`; absent counts as a clip edit).
 * - A warped clip (`warp.an`) is never refused; a stamp it carries is kept and ignored.
 * - An unstamped unwarped clip is refused where a copy meets a tempo change (slice 1; the text says whether the map or the clip was edited).
 * - A stamped clip is accepted exactly while the map over its range is the map it was rendered under (stamp equal), and never when it loops.
 */
export function tempoImClipPruefung(p: Pick<Projekt, 'spuren' | 'tempo_karte' | 'tempo_bpm'>,
  vorher?: Pick<Projekt, 'tempo_karte' | 'tempo_bpm'>): { clip_id: string; text: string } | null {
  const keineKarte = !p.tempo_karte?.length;   // without a map only a stamped clip can be wrong: its stamp no longer equals the (absent) map
  if (keineKarte && !p.spuren.some((s) => s.clips.some((c) => c.art === 'audio' && c.karten_stempel && c.warp?.an !== true))) return null;
  const kartenEdit = vorher !== undefined && (vorher.tempo_bpm !== p.tempo_bpm || JSON.stringify(vorher.tempo_karte) !== JSON.stringify(p.tempo_karte));
  for (const s of p.spuren) {
    for (const c of s.clips) {
      if (c.art !== 'audio' || c.warp?.an === true) continue;
      const stempel = c.karten_stempel;
      if (stempel) {
        const von = c.start_beat, bis = c.start_beat + c.laenge_beats, wo = `${klang(c)} was rendered under the tempo map`;
        if (c.loop_beats != null && c.loop_beats < c.laenge_beats - 1e-9) return { clip_id: c.id, text: `${wo} and cannot loop; warp it first` };
        if (stempelGleich(stempel, kartenStempel(p, von, bis))) continue;
        return { clip_id: c.id,
          text: kartenEdit ? `${wo} and the edit changes the map inside it (beat ${drei(von)} to ${drei(bis)}): warp it, or render it again after the edit`
            : `${wo} and fits only where the map changes as it does between beat ${drei(von)} and ${drei(bis)}: move it back, or warp it` };
      }
      if (keineKarte) continue;
      for (const k of audioKopien(c)) {
        const e = tempoWechselIn(p.tempo_karte, k.start_beat, k.start_beat + k.laenge_beats);
        if (e) {
          return { clip_id: c.id, text: kartenEdit ? `${klang(c)} is not warped and would sit on the tempo change at beat ${e.beat}; warp the clip first`
            : `${klang(c)} would cross the tempo change at beat ${e.beat}; warp it first or keep it inside one tempo` };
        }
      }
    }
  }
  return null;
}

/** The tempi at the two ends of the loop, or null when the loop is off or there is no map. */
const naht = (p: TempoStand): [number, number] | null =>
  p.loop.an && p.tempo_karte?.length ? [bpmBei(p.tempo_karte, p.tempo_bpm, p.loop.von_beat), bpmBei(p.tempo_karte, p.tempo_bpm, p.loop.bis_beat)] : null;

/**
 * The core adds no seam ramp (arr_tempo_map.h, tempo_naht_ziel) when an entry reaches into the first beat of the loop or runs over its end:
 * the ramp would overlap it.
 * The core also adds none without room in the 64 segments of the clock; that case is not known here.
 */
const ohneRampe = (p: TempoStand): boolean => {
  const { von_beat: von, bis_beat: bis } = p.loop;
  return !!tempoWechselIn(p.tempo_karte, von, von + 1) || !!(p.tempo_karte ?? []).find((e) => e.beat < bis && rampeEnde(e) > bis);
};

/** E7: the ids of the unwarped audio clips with a copy that sounds during the first beat of the loop (every pass after the first moves them). */
const naehteClips = (p: TempoStand): string[] => {
  const von = p.loop.von_beat, ids: string[] = [];
  for (const s of p.spuren ?? []) {
    for (const c of s.clips) {
      if (c.art !== 'audio' || c.warp?.an === true || ids.includes(c.id)) continue;
      if (audioKopien(c).some((k) => k.start_beat < von + 1 && k.start_beat + k.laenge_beats > von)) ids.push(c.id);
    }
  }
  return ids;
};

/** The loop seam hint of command `index`: loop on, map present, tempo at `bis_beat` differs from `von_beat`, and that or the clips it moves changed. */
export function tempoHinweise(alt: TempoStand, neu: TempoStand, index: number): TempoHinweis[] {
  const n = naht(neu);
  if (!n || n[0] === n[1]) return [];
  const a = naht(alt);
  const clips = naehteClips(neu);
  if (a && a[0] === n[0] && a[1] === n[1] && ohneRampe(alt) === ohneRampe(neu) && clips.join() === naehteClips(alt).join()) return [];
  const [von, bis] = [Math.round(n[0] * 100) / 100, Math.round(n[1] * 100) / 100];
  const was = ohneRampe(neu)
    ? `a tempo change reaches into the first beat of the loop or over its end, so no ramp is added at the wrap `
      + `and every pass after the first starts at the tempo it arrives with`
    : `every pass after the first begins with a one-beat ramp from ${bis} BPM back to ${von} BPM, the tempo of the loop start`;
  let text = `the loop ends at ${bis} BPM and starts at ${von} BPM: ${was}`;
  if (!ohneRampe(neu) && clips.length) {
    const ms = (60 / ((n[1] + n[0]) / 2) - dauerSek(neu.tempo_karte ?? [], neu.tempo_bpm, neu.loop.von_beat, neu.loop.von_beat + 1)) * 1000;
    const namen = `${clips.slice(0, 3).join(', ')}${clips.length > 3 ? ` and ${clips.length - 3} more` : ''}`;
    text += `; unwarped clips ${namen} sound during that beat and run ${Math.round(Math.abs(ms) * 10) / 10} ms ${ms > 0 ? 'ahead of' : 'behind'} `
      + 'the grid in every pass after the first; a warped clip follows the seam';
  }
  return [{ index, hinweis: 'tempo_loop_naht', text }];
}

/**
 * Loop recording needs one tempo at both loop ends: true with the loop off, without a map, or when no ramp holds an end strictly inside
 * and both ends play the same tempo.
 */
export function loopTempoGleich(p: Pick<Projekt, 'tempo_bpm' | 'tempo_karte' | 'loop'>): boolean {
  const k = p.tempo_karte ?? [];
  if (!p.loop.an || k.length === 0) return true;
  const { von_beat: von, bis_beat: bis } = p.loop;
  if (k.some((e) => [von, bis].some((x) => e.beat < x && x < rampeEnde(e)))) return false;
  return Math.abs(bpmBei(k, p.tempo_bpm, von) - bpmBei(k, p.tempo_bpm, bis)) < 1e-9;
}
