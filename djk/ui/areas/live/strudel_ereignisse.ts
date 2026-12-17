// Strudel large view task 11 support: what does one pattern play? Read only: the text goes through the clip child (areas/proj/pattern_run.ts),
// nothing is written (no project, no clip, no stream folder).
import { ausCache, vorlauf, type Anfrage } from '../proj/pattern_run.ts';

export const EREIGNISSE_TEXT_MAX = 20000;
const HARMONIE = /\.(harm|akkordton)\s*\(/;

export interface EreignisseAntwort { code: number; j: Record<string, unknown> }

/** body `{text, takte?}` -> `{ok: true, ereignisse, periode_takte, hinweis?}` or 400 with the reason of the child. `periode_takte` is the loop length in bars
 *  the child found inside the asked bars (null: no repeat); with `takte` above it the events are cut to that loop, so the page reads the loop from it. */
export async function ereignisseVon(d: Record<string, unknown>): Promise<EreignisseAntwort> {
  if (typeof d.text !== 'string' || d.text.trim() === '') return { code: 400, j: { fehler: 'kein_text', text: 'text: the pattern as a string' } };
  if (d.text.length > EREIGNISSE_TEXT_MAX) return { code: 400, j: { fehler: 'text_zu_lang', max: EREIGNISSE_TEXT_MAX, text: 'the pattern is too long' } };
  const takte = d.takte === undefined || d.takte === null ? 1 : d.takte;
  if (typeof takte !== 'number' || !Number.isInteger(takte) || takte < 1 || takte > 8) {
    return { code: 400, j: { fehler: 'takte', text: 'takte: a whole number from 1 to 8' } };
  }
  const anfrage: Anfrage = { code: d.text, takte };
  await vorlauf([anfrage], { niedrig: true });   // every changed text of every column while music plays: the child must not take CPU from the audio path
  const r = ausCache(anfrage);
  if (r === null) return { code: 400, j: { fehler: 'muster_nicht_verfuegbar', text: 'the pattern could not be evaluated' } };
  if (!r.ok) return { code: 400, j: { fehler: r.grund, text: r.fehler } };
  const j: Record<string, unknown> = { ok: true, ereignisse: r.ereignisse, periode_takte: r.periode_takte };
  if (HARMONIE.test(d.text)) j.hinweis = 'ohne_harmonie';
  return { code: 200, j };
}
