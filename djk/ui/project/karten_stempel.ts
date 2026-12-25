// The stamp of the tempo map on rendered or recorded audio (field `karten_stempel` of an audio clip): the map over the clip's own range, relative
// to the clip start. Pure; imports only types and constants of the model and the shared conversion of the page.
import { bpmBei, rampeEnde } from '../public/production/tempo_map.js';
import type { KartenStempel, TempoPunkt } from './model_types.ts';
import { TEMPO_MAX, TEMPO_MIN } from './model_types.ts';
import type { MitTempo } from './tempo_rechnung.ts';

// EPS_BPM: the segment starts of `bpmBei` are rounded to whole samples relative to the frame of the map, so a cut stamp and the cut of the absolute
// map differ by up to about 5e-4 bpm (measured over random cuts around the step and the ramp of the acceptance map); 2e-3 bpm is still inaudible.
const EPS_BPM = 2e-3, EPS_BEAT = 1e-9;
export const STEMPEL_EINTRAEGE_MAX = 31;

/**
 * Cut the map `st` (base tempo `st.bpm`, relative beats) to the open range (von, bis): the tempo at `von` and the entries whose ramp meets the range,
 * shifted by `-von`. An entry in progress at `von` starts at 0 and ends where it ended; an entry that starts inside keeps its whole ramp, even past
 * `bis`. Null when no entry meets the range (touching is not inside).
 */
export function schneideStempel(st: KartenStempel, von: number, bis: number): KartenStempel | null {
  const punkte: TempoPunkt[] = [];
  for (const e of [...st.punkte].sort((a, b) => a.beat - b.beat)) {
    if (!(e.beat < bis && rampeEnde(e) > von)) continue;
    if (e.beat < von) punkte.push({ beat: 0, bpm: e.bpm, rampe_beats: rampeEnde(e) - von });
    else punkte.push({ ...e, beat: e.beat - von });
  }
  if (punkte.length === 0) return null;
  return { bpm: bpmBei(st.punkte, st.bpm, von), punkte };
}

/** The stamp of project `p` over the clip range von..bis: null without a map or when the range holds no change. */
export const kartenStempel = (p: MitTempo, von: number, bis: number): KartenStempel | null =>
  (Array.isArray(p.tempo_karte) && p.tempo_karte.length > 0 ? schneideStempel({ bpm: p.tempo_bpm, punkte: p.tempo_karte }, von, bis) : null);

/**
 * The stamp of a stamped clip after `clip_aendern` changed its range (`links`: a left trim, the end stays); null deletes the field.
 * A cut to the right or the left cuts the stamp; growth to either side takes the stamp of the map when the old stamp is the cut of it, else the old
 * stamp stays and the checker decides; a move keeps the stamp.
 */
export function stempelNachAenderung(p: MitTempo, st: KartenStempel, alt: { start: number; laenge: number }, neu: { start: number; laenge: number },
  links: boolean): KartenStempel | null {
  if (links) {
    if (neu.start - alt.start > EPS_BEAT) return schneideStempel(st, neu.start - alt.start, alt.laenge);
    if (alt.start - neu.start <= EPS_BEAT) return st;
    const voll = kartenStempel(p, neu.start, neu.start + neu.laenge);
    return voll && stempelGleich(schneideStempel(voll, alt.start - neu.start, neu.laenge), st) ? voll : st;
  }
  if (Math.abs(neu.start - alt.start) > EPS_BEAT) return st;
  if (neu.laenge < alt.laenge - EPS_BEAT) return schneideStempel(st, 0, neu.laenge);
  if (neu.laenge > alt.laenge + EPS_BEAT) {
    const voll = kartenStempel(p, neu.start, neu.start + neu.laenge);
    return voll && stempelGleich(schneideStempel(voll, 0, alt.laenge), st) ? voll : st;
  }
  return st;
}

/** Two stamps are the same cut: both null, or equal entry by entry within the tolerances. */
export function stempelGleich(a: KartenStempel | null | undefined, b: KartenStempel | null | undefined): boolean {
  if (!a || !b) return !a && !b;
  if (a.punkte.length !== b.punkte.length || Math.abs(a.bpm - b.bpm) > EPS_BPM) return false;
  return a.punkte.every((e, i) => {
    const f = b.punkte[i];
    return Math.abs(e.bpm - f.bpm) <= EPS_BPM && Math.abs(e.beat - f.beat) <= EPS_BEAT && Math.abs((e.rampe_beats ?? 1) - (f.rampe_beats ?? 1)) <= EPS_BEAT;
  });
}

const zahl = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

/** Error text for a stamp value on a clip of `laenge` beats (model check), or null. */
export function kartenStempelFehler(x: unknown, laenge: number): string | null {
  const w = 'karten_stempel';
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return `${w}: object expected`;
  const o = x as Record<string, unknown>;
  for (const k of Object.keys(o)) if (k !== 'bpm' && k !== 'punkte') return `${w}: unknown field ${k}`;
  if (!zahl(o.bpm) || o.bpm < TEMPO_MIN || o.bpm > TEMPO_MAX) return `${w}.bpm: number ${TEMPO_MIN}..${TEMPO_MAX} expected`;
  if (!Array.isArray(o.punkte) || o.punkte.length < 1) return `${w}.punkte: list of 1..${STEMPEL_EINTRAEGE_MAX} entries expected`;
  if (o.punkte.length > STEMPEL_EINTRAEGE_MAX) return `${w}.punkte: at most ${STEMPEL_EINTRAEGE_MAX} entries`;
  let vorher: { beat: number; ende: number } | null = null;
  for (let i = 0; i < o.punkte.length; i += 1) {
    const m: unknown = o.punkte[i], wo = `${w}.punkte[${i}]`;
    if (typeof m !== 'object' || m === null || Array.isArray(m)) return `${wo}: object expected`;
    const e = m as Record<string, unknown>;
    for (const k of Object.keys(e)) if (k !== 'beat' && k !== 'bpm' && k !== 'rampe_beats') return `${wo}: unknown field ${k}`;
    if (!zahl(e.beat) || e.beat < 0 || e.beat >= laenge) return `${wo}.beat: number 0..${laenge} (below the clip length) expected`;
    if (!zahl(e.bpm) || e.bpm < TEMPO_MIN || e.bpm > TEMPO_MAX) return `${wo}.bpm: number ${TEMPO_MIN}..${TEMPO_MAX} expected`;
    if ('rampe_beats' in e && !(zahl(e.rampe_beats) && e.rampe_beats > 0)) return `${wo}.rampe_beats: number > 0 expected`;
    if (vorher && e.beat <= vorher.beat + EPS_BEAT) return `${wo}.beat: ascending beats, one entry per beat expected`;
    if (vorher && e.beat < vorher.ende - EPS_BEAT) return `${wo}.beat: overlaps the ramp of the entry before it (it ends on beat ${vorher.ende})`;
    vorher = { beat: e.beat, ende: e.beat + (zahl(e.rampe_beats) ? e.rampe_beats : 1) };
  }
  return null;
}
