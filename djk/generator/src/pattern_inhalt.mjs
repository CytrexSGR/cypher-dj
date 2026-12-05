// A fingerprint of what a pattern plays, for the counter of material age (wave 26 GEWISSEN W1): the page server must tell a rewrite of the same music
// (other spelling, same events) from a change of material. It is taken from the evaluation, never from the text: the events of INHALT_TAKTE bars
// (position inside the bar, length, every control value), sorted, hashed. Randomness is frozen by Strudel (a pure function of the cycle position),
// so the same music always gives the same fingerprint. null when the pattern does not evaluate: the caller then compares normalised text.
import crypto from 'node:crypto';
import { musterZuEreignissen } from './pattern_ereignisse.mjs';

export const INHALT_TAKTE = 16;   // bars asked: a variation that only comes in a later bar of a long cycle still counts as another material

const schluessel = (w) => JSON.stringify(Object.keys(w ?? {}).sort().map((k) => [k, w[k]]));

export function musterInhalt(text) {
  try {
    const r = musterZuEreignissen({ code: String(text ?? ''), takte: INHALT_TAKTE });
    if (!r.ok) return null;
    const zeilen = r.ereignisse.map((e) => `${e.beat}|${e.laenge}|${schluessel(e.werte)}`).sort();
    return crypto.createHash('sha1').update(zeilen.join('\n')).digest('hex').slice(0, 16);
  } catch { return null; }
}
