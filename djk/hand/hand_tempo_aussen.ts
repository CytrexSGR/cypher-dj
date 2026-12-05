// The hand tool `tempo` beyond the BPM: Ableton Link and MIDI clock (Link and clock task 9).
import type { Json } from './hand_core.ts';

type Antwort = { code: number; j: Json };
type Http = (methode: 'GET' | 'POST', pfad: string, daten?: Json) => Promise<Antwort>;

export const TEMPO_AUSSEN_TEXT = ' link true switches Ableton Link on: every Link program on the network plays at the studio\'s tempo with its bar one on the studio\'s bar one. '
  + 'The studio leads: a tempo change made in another Link program is overwritten within 0.2 s and never reaches the studio. Refused with link_bruecke_fehlt when the bridge (cypherdj-link) is not running. '
  + 'clock true sends MIDI clock (24 ticks per beat) on the port cypherdj-kern:clock and starts the device on the next bar one; clock false stops it. Both stay as set across restarts. '
  + 'lage uhr.link {an, teilnehmer} shows Link while the bridge runs; lage regler.clock shows CLOCK.';

export const LAGE_LINK_TEXT = ' uhr.link {an, teilnehmer} is present only while the bridge runs.';

// bpm first, then link, then clock; the first refusal ends the call with that answer.
export async function tempoLauf(p: { bpm?: number; link?: boolean; clock?: boolean }, http: Http): Promise<Antwort> {
  if (p.bpm === undefined && p.link === undefined && p.clock === undefined) {
    return { code: 400, j: { fehler: 'argument_ungueltig', text: 'tempo needs bpm, link or clock' } };
  }
  const aus: Json = {};
  let letzte: Antwort = { code: 200, j: aus };
  const schritte: Array<[string, () => Promise<Antwort>]> = [];
  if (p.bpm !== undefined) schritte.push(['tempo', () => http('POST', '/tempo', { bpm: p.bpm })]);
  if (p.link !== undefined) schritte.push(['link', () => http('POST', '/link', { an: p.link === true })]);
  if (p.clock !== undefined) schritte.push(['clock', () => http('POST', '/regler', { pfad: 'clock', nach: p.clock ? 1 : 0, ab: 'jetzt' })]);
  for (const [name, los] of schritte) {
    letzte = await los();
    if (letzte.code !== 200) return letzte;
    aus[name] = letzte.j;
  }
  // bpm alone answers exactly as before
  return schritte.length === 1 && schritte[0][0] === 'tempo' ? letzte : { code: 200, j: aus };
}
