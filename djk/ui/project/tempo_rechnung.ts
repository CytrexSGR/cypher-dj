// Server helpers for the tempo map (project field `tempo_karte`): every seconds computation of the page server goes through the one
// conversion of the page (public/production/tempo_map.js). Without a map each helper returns the old one-tempo expression literally.
import { bpmBei, beatZuSek, rampeEnde } from '../public/production/tempo_map.js';

export interface TempoEintrag { beat: number; bpm: number; rampe_beats?: number }
/** What the helpers read of a project (the full `Projekt` fits). */
export interface MitTempo { tempo_bpm: number; tempo_karte?: TempoEintrag[] }

export const hatKarte = (p: MitTempo): boolean => Array.isArray(p.tempo_karte) && p.tempo_karte.length > 0;

/** The tempo of the constant stretch an unwarped clip at `beat` lies in (D6: such a clip never overlaps a ramp). */
export const clipBpm = (p: MitTempo, beat: number): number => (hatKarte(p) ? bpmBei(p.tempo_karte, p.tempo_bpm, beat) : p.tempo_bpm);

/** The tempo an offline render starts with when it starts at project beat `von`. */
export const renderBpm = (p: MitTempo, von: number): number => (hatKarte(p) ? bpmBei(p.tempo_karte, p.tempo_bpm, von) : p.tempo_bpm);

/** Milliseconds from beat `von` to beat `bis`. */
export function dauerMs(p: MitTempo, von: number, bis: number): number {
  if (!hatKarte(p)) return (bis - von) * 60000 / p.tempo_bpm;
  return (beatZuSek(p.tempo_karte, p.tempo_bpm, bis) - beatZuSek(p.tempo_karte, p.tempo_bpm, von)) * 1000;
}

/** The slowest tempo the project ever plays (base tempo and every target): the longest a beat can last. */
export const langsamsteBpm = (p: MitTempo): number => Math.min(p.tempo_bpm, ...(p.tempo_karte ?? []).map((e) => e.bpm));

/** True when any ramp of the map ends after `beat`. */
export const tempoWechselAb = (p: MitTempo, beat: number): boolean => (p.tempo_karte ?? []).some((e) => rampeEnde(e) > beat);

/** True when a tempo change (a ramp end after `von`) starts before `bis`: the stretch von..bis is not one constant tempo. */
export const tempoWechselZwischen = (p: MitTempo, von: number, bis: number): boolean => (p.tempo_karte ?? []).some((e) => rampeEnde(e) > von && e.beat < bis);

/** Members to spread into a stamp: `{}` without a map, `{ tempo_karte }` with one (a stamp without a map stays byte-identical). */
export const stempelKarte = (p: MitTempo): { tempo_karte?: TempoEintrag[] } => (hatKarte(p) ? { tempo_karte: p.tempo_karte } : {});

