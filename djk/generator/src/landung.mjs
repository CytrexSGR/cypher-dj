// The per-read decision both stream processes share (plan 2026-12-04-strudel-common-bar, task 2; spec "Stream process rule").
// Strudel-free and clock-free: generator.mjs and stream_run.mjs ask it what to do with a change of strom1.js, then act.

/**
 * @param {{landung: ({ziel_beat: number, gruppe: string}|{bleibt_nr: number}|null), erstesLesen: boolean, nr: number}} o
 *   landung = leseLandung(ordner); erstesLesen = the read from the first /uhr after process start; nr = the playing pattern.
 * @returns {'ignorieren'|'heute'|'ziel'} ignorieren: restore of the pattern that plays, do nothing; heute: today's path; ziel: land on ziel_beat.
 */
export function entscheide({ landung, erstesLesen, nr }) {
  if (!landung || erstesLesen) return 'heute';   // a stored landing beat is stale after a restart: apply at once, never "missed"
  if ('bleibt_nr' in landung) return landung.bleibt_nr === nr ? 'ignorieren' : 'heute';
  return 'ziel';
}

/** The beat the pattern is compiled against (the switch bar): the landing beat for 'ziel', else the beat setze() would pick. */
export const ankerBeat = ({ art, zielBeat, vorab }) => (art === 'ziel' ? zielBeat : vorab);

export const standGelandet = (nr, ab, gruppe) => ({ nr, ab_beat: ab, fehler: null, taub: [], taub_muster: null, gruppe });

/** The status after an accepted pattern: with `gruppe` for 'ziel', exactly today's object otherwise. ab -Infinity (at once) reads as null. */
export function standNach(art, landung, nr, ab) {
  const abB = Number.isFinite(ab) ? ab : null;
  return art === 'ziel' ? standGelandet(nr, abB, landung.gruppe) : { nr, ab_beat: abB, fehler: null, taub: [], taub_muster: null };
}

/** Missed: the status of the pattern that keeps playing, plus what was missed. `beat` null without a clock. */
export const standVerpasst = (letzter, { gruppe, ziel_beat, beat }) =>
  ({ ...letzter, verpasst: { gruppe, ziel_beat, beat: Number.isFinite(beat) ? Math.round(beat * 1000) / 1000 : null } });
