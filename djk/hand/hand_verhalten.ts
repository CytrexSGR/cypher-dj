// The hand tool `verhalten` (channel behaviour layer): a role per Strudel stream, driven through POST /verhalten and GET /verhalten
// (page server). The page server holds the layer and writes the patterns; this file only carries the arguments over.
import { http, type Werkzeug } from './hand_core.ts';
import { langText } from './commands_help.ts';
import { ALLE_STROEME } from '../contract/streams.ts';

const ROLLEN = ['aus', 'anker', 'folgt', 'frei'];

export const WERKZEUGE_VERHALTEN: Werkzeug[] = [
  { name: 'verhalten', description: langText('verhalten',
      'A behaviour layer over the streams: each stream gets a role (anker, folgt, frei, aus), one knob kopplung says how tightly the followers lock to the anchors, and a ride moves the knob over bars. The stream\'s own pattern stays the base and comes back when the layer is off. aktion: setze {strom, rolle?, eigensinn?, an?} or {stroeme [...]} and kopplung?, an?, seed? | ritt {ziel, takte} | stopp {basis_zurueck?} | lage. The kick stream is the anchor. Unrest stays on the grid.',
      'A behaviour layer over the streams: the pattern of a stream (the human\'s or an agent\'s text) stays the base and is wrapped as a small shift in time, so the streams drift against each other and lock in again, without becoming another groove. Turned off, the base comes back. '
      + 'Roles: anker holds the grid and pulls the others (the kick stream is the anchor), folgt follows the anchors and the other followers by the knob kopplung, frei drifts on its own, aus leaves the stream alone. eigensinn 0 to 1 is how much a stream wanders by itself (default 0.6). '
      + 'kopplung 0 to 1 (default 1) is the one knob: at 1 the followers lock to the anchor grid, turned down they fall apart. The knob is scaled to each stream\'s eigensinn, so at any eigensinn from 0.3 up: up to 0.5 the voices keep jumping (0.4 to 0.5 is a loose, living loop), from 0.55 to 0.85 they come to rest one by one, often a step off, from 0.9 a locked groove stays on the grid (from a loose start only 1 is sure). A ride moves it per bar: ritt {ziel, takte}. Lock in over an intro: from kopplung 0 send ritt {ziel: 1, takte: 16} 16 bars before the drop. A ride up to 0.9 or more has the knob there after half its bars and the voices settle in the rest (every voice on the grid at the drop in more than 9 of 10 runs; 8 bars are often too short). Fall apart over an outro: ritt ziel 0, linear over all its bars. setze with a kopplung cancels a running ride. '
      + 'Unrest on the grid, never free shifts: a stream moves by whole 16th steps (stufe -2 to 2) plus a micro part of at most 1/8 step. '
      + 'aktion setze {strom, rolle?, eigensinn?, an?} for one stream, or {stroeme: [{strom, rolle?, eigensinn?, an?}]} (1 to 8, applied together), plus kopplung?, an? without strom (the main switch), seed? (the same seed gives the same drift). Changes apply from the next bar. '
      + 'ritt {ziel (0 to 1), takte (1 to 64)}. stopp {basis_zurueck? (default true)}: main switch off, every stream gets its base back once. lage: read only. '
      + 'Answer: {an, kopplung, ritt {ziel, takte_rest} or null, seed, takt, naechste_in_takten, stroeme [{strom, rolle, eigensinn, an, stufe, mikro, zustand (aus, anker, laeuft, gekoppelt, pausiert), grund? (auto_aus, nicht_umhuellbar, kein_muster), basis}]}; stopp answers {ok, gestoppt}. '
      + 'Refusals, each names what would have worked: strom_im_schwarm (stop the swarm first, or pick another stream), ki_gestoppt (the layer writes as Cypher, so Stop Cypher holds it), taktart_nicht_4_4, nicht_umhuellbar (write the pattern as one expression so that it can be shifted), aktion (names the field). '
      + 'A stream with AUTO off pauses. A write by someone else to a stream makes that text the new base. stille, abbrechen and Stop Cypher stop the layer. Read schritte and studio first.'),
    inputSchema: { type: 'object', additionalProperties: false, required: ['aktion'], properties: {
      aktion: { type: 'string', enum: ['setze', 'ritt', 'stopp', 'lage'] },
      strom: { type: 'integer', enum: [...ALLE_STROEME], description: 'setze: the stream a role, eigensinn or an applies to' },
      rolle: { type: 'string', enum: ROLLEN, description: 'setze: the role of the stream (the kick stream is the anchor)' },
      eigensinn: { type: 'number', minimum: 0, maximum: 1, description: 'setze: how much the stream wanders by itself (default 0.6)' },
      kopplung: { type: 'number', minimum: 0, maximum: 1, description: 'setze: how tightly the followers lock to the anchors (default 1); cancels a running ride' },
      an: { type: 'boolean', description: 'setze: the switch of the stream (with strom) or the main switch (without)' },
      stroeme: { type: 'array', minItems: 1, maxItems: 8, description: 'setze: several streams applied together',
        items: { type: 'object', additionalProperties: false, required: ['strom'], properties: {
          strom: { type: 'integer', enum: [...ALLE_STROEME] },
          rolle: { type: 'string', enum: ROLLEN },
          eigensinn: { type: 'number', minimum: 0, maximum: 1 },
          an: { type: 'boolean' } } } },
      seed: { type: 'integer', description: 'setze: the same seed gives the same drift' },
      ziel: { type: 'number', minimum: 0, maximum: 1, description: 'ritt: the kopplung to ride to' },
      takte: { type: 'integer', minimum: 1, maximum: 64, description: 'ritt: bars the ride takes' },
      basis_zurueck: { type: 'boolean', description: 'stopp: give every stream its base back (default true)' } } },
    lauf: (p) => (p.aktion === 'lage' ? http('GET', '/verhalten') : http('POST', '/verhalten', p)) },
];
