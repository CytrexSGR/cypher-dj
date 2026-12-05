// The tempo map (project field `tempo_karte`): the model check, the order and the moves of the time operations. Pattern of marker.ts: it imports
// only types and constants of model_types.ts, so the model check (model_check_project.ts) and time.ts can use it without a cycle.
import type { Projekt, TempoPunkt } from './model_types.ts';
import { TEMPO_MAX, TEMPO_MIN } from './model_types.ts';

const EPS = 1e-9;
/** At most this many entries: the core card holds 64 segments and a ramp takes two (as `TEMPO_KARTE_MAX` of public/production/tempo_map.js). */
export const TEMPO_KARTE_EINTRAEGE_MAX = 31;
const FELDER = ['beat', 'bpm', 'rampe_beats'];

/** The ramp length of an entry in beats: absent means 1 (a step). */
export const rampeBeats = (e: TempoPunkt): number => e.rampe_beats ?? 1;

/**
 * Error text for a whole `tempo_karte` value (model check), or null: 1..31 entries, objects with only beat, bpm and rampe_beats, beats 0..maxBeat
 * strictly ascending, bpm TEMPO_MIN..TEMPO_MAX, rampe_beats >= 1 when present, and a ramp that is over before the next entry begins.
 */
export function tempoKarteFehler(x: unknown, maxBeat: number): string | null {
  if (!Array.isArray(x)) return 'tempo_karte: list expected';
  if (x.length < 1) return 'tempo_karte: not empty expected (absent when there is none)';
  if (x.length > TEMPO_KARTE_EINTRAEGE_MAX) return `tempo_karte: at most ${TEMPO_KARTE_EINTRAEGE_MAX} entries`;
  let vorher: { beat: number; ende: number } | null = null;
  for (let i = 0; i < x.length; i += 1) {
    const m: unknown = x[i], wo = `tempo_karte[${i}]`;
    if (typeof m !== 'object' || m === null || Array.isArray(m)) return `${wo}: object expected`;
    const o = m as Record<string, unknown>;
    for (const k of Object.keys(o)) if (!FELDER.includes(k)) return `${wo}.${k}: unknown field`;
    if (typeof o.beat !== 'number' || !Number.isFinite(o.beat) || o.beat < 0 || o.beat > maxBeat) return `${wo}.beat: number 0..${maxBeat} expected`;
    if (typeof o.bpm !== 'number' || !Number.isFinite(o.bpm) || o.bpm < TEMPO_MIN || o.bpm > TEMPO_MAX) {
      return `${wo}.bpm: number ${TEMPO_MIN}..${TEMPO_MAX} expected`;
    }
    if ('rampe_beats' in o && !(typeof o.rampe_beats === 'number' && Number.isFinite(o.rampe_beats) && o.rampe_beats >= 1 && o.rampe_beats <= maxBeat)) {
      return `${wo}.rampe_beats: number 1..${maxBeat} expected`;
    }
    if (vorher && o.beat <= vorher.beat + EPS) return `${wo}.beat: ascending beats, one entry per beat expected`;
    if (vorher && o.beat < vorher.ende - EPS) return `${wo}.beat: overlaps the ramp of the entry before it (it ends on beat ${vorher.ende})`;
    vorher = { beat: o.beat, ende: o.beat + (typeof o.rampe_beats === 'number' ? o.rampe_beats : 1) };
  }
  return null;
}

/** Sort the entries by beat; an empty list is removed (the field is never written empty). */
export function ordneTempoKarte(p: Projekt): void {
  if (!p.tempo_karte) return;
  if (p.tempo_karte.length === 0) delete p.tempo_karte; else p.tempo_karte.sort((a, b) => a.beat - b.beat);
}

/**
 * Move the entries with a time operation: `ziel` gives the new beat of an entry, or null when it goes. The result stays sorted and, when no entry is
 * left, the field is removed. Returns the checker's text when the moved map is no longer valid (a removed stretch can pull an entry into the ramp
 * before it); the caller refuses the operation with it. Nothing to do (and null) without a map.
 */
export function bewegeTempoKarte(p: Projekt, ziel: (beat: number) => number | null, maxBeat: number): string | null {
  if (!p.tempo_karte) return null;
  const neu: TempoPunkt[] = [];
  for (const e of p.tempo_karte) {
    const b = ziel(e.beat);
    if (b !== null) neu.push({ ...e, beat: b });
  }
  p.tempo_karte = neu;
  ordneTempoKarte(p);
  return p.tempo_karte ? tempoKarteFehler(p.tempo_karte, maxBeat) : null;
}
