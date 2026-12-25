// The hand tool `schwarm` (pattern swarm, slices A and B): voices that flock around a leader stream, driven through POST /schwarm and GET /schwarm
// (page server, areas/live/schwarm.ts). The page server holds the swarm and writes the patterns; this file only carries the arguments over.
import { http, type Werkzeug } from './hand_core.ts';
import { langText } from './commands_help.ts';
import { ALLE_STROEME } from '../contract/streams.ts';

const TON = { anyOf: [{ type: 'string' }, { type: 'integer' }] };

export const WERKZEUGE_SCHWARM: Werkzeug[] = [
  { name: 'schwarm', description: langText('schwarm',
      'A pattern swarm: 1 to 8 voices on 1 to 4 streams drift around a leader stream like a flock (separation, alignment to the leader hits, home within ferne), so a groove moves on its own without becoming a different groove; tones may wander by scale degree when the swarm has a tonart and a voice a tonweite. Easiest: aktion knopf {menge?, weite?} (0 to 1), the two knobs of the human: menge above 0.05 starts four percussion voices by itself on a free stream that only fill steps the kick and other patterns leave free; weite is how far they wander. Only one swarm runs; it never fights anyone (AUTO off pauses a stream, a foreign write lets it go, Stop Cypher, abbrechen and stille stop it); 4/4 only. Read schritte first. aktion: knopf {menge?, weite?} | start {fuehrer, stimmen [{name, strom, heim, note|toene, dichte?, ferne?, unruhe?, meidet_fuehrer?, tonweite?, tonvorrat?}], tonart?, takte?, seed?} | setze {stimme?, dichte?, ferne?, unruhe?, tonweite?, unruhe_alle?, takte?, fuehrer?} | heim {stimmen?} | zurueck {generation} | stopp | lage. From listening tests: a melody keeps unruhe 0 and wanders in tones only (tonweite 2 to 3); a bass under a kick sets meidet_fuehrer true.',
      'A pattern swarm: a few voices that drift around a leader stream like a flock of birds, so a groove moves on its own without becoming a different groove. '
      + 'aktion knopf {menge?: 0 to 1, weite?: 0 to 1} is the simple way and the same two knobs the human has in the SWARM row: with no swarm running, menge above 0.05 starts one on a free stream (never one of the human\'s) with its own four percussion voices (drums-909), from the next bar; menge sets how many hits sound, only on steps the kick and the other patterns leave free and never on the kick; weite sets how far the voices wander (below 0.15 they come home); menge 0 is silent and ends the swarm after 32 bars; after a stop the last hits stay (steht: true) until menge 0 silences them. On a swarm that was started with start, a knob takes over the amount and width. Answer: {ok, an, startet, steht?, menge, weite, strom, platz, schlaege, frei, budget, hinweis?}; hinweis says why nothing sounds (kein_freier_strom, kein_erzeuger, kein_liveprojekt, taktart_nicht_4_4, keine_uhr, kein_strudel_platz, klang_fehlt, platz_zu, auto_aus, start_fehlgeschlagen). '
      + 'Each voice holds a 16-step bar (heim, "x..." and so on). Every generation (takte bars, default 4) each voice makes at most a small move by three rules: '
      + 'separation (do not strike where others strike, the human\'s streams included), alignment (keep the distance to the leader hits that heim has, so a changed leader pulls the flock into a new order), home (stay near heim, ferne moved hits at most). '
      + 'The moves are deterministic for a seed. A hit that arrived in this generation plays softer (ghost note) until the next one. Tones: note, or toene = one tone per home hit in step order, fixed unless the swarm has a tonart and the voice a tonweite above 0: then at most one tone of the voice moves by one scale degree per generation (home line within tonweite degrees, chord tones on strong steps, no seconds or tritones against the other wandering voice, no unison, no wide leaps; the tonic triad counts as chord). The tones render as MIDI numbers. Rhythm and tones are independent: unruhe 0 with tonweite 3 keeps the rhythm exactly and wanders in tones only. '
      + 'Only one swarm runs. It owns 1 to 4 streams and 1 to 8 voices, writes one pattern per stream and never fights anyone: a stream with AUTO off refuses the start, pauses when AUTO goes off later; a stream someone else wrote to is let go (losgelassen); Stop Cypher and abbrechen stop it; 4/4 only. '
      + 'Read schritte first: fuehrer is a stream the swarm does not own, usually the human\'s drums, its low voices (kick) are the leader hits; a silent leader is not an error (fuehrer.still true, alignment is off). '
      + 'aktion start {fuehrer: stream, tonart? ("F:minor" or "C:major", needed for wandering tones), stimmen [{name, strom, heim "x...x...x...x...", note or toene, dichte? (hits per bar, default the hits of heim), ferne? (default 3), unruhe? (moves per generation 0 to 3, default 1; 0 freezes the rhythm of the voice), meidet_fuehrer? (true: never strike on a leader step), tonweite? (0 to 7 scale degrees the tones may wander from home, default 0 = fixed tones), tonvorrat? (a closed set of degrees, for a bass)}], takte? 1|2|4|8, seed?}. '
      + 'setze {stimme? (name; without it global), dichte?, ferne?, unruhe?, tonweite?, unruhe_alle?, takte?, fuehrer?}: applies from the next generation. heim {stimmen? (names)}: what plays now becomes the new home (the human says keep that). zurueck {generation}: the last 32 generations are kept, the swarm writes that one at the next bar boundary and goes on from there. stopp: ends the swarm, the streams keep their last pattern (stille stops it too, before it silences). lage: read only. '
      + 'Answer (lage): {laeuft, generation, takte, naechste_in_takten, seed, verpasst, fuehrer {strom, raster, still}, stimmen [{name, strom, raster (what plays), heim, fern (moved hits from home), neu (steps that arrived, from 1), dichte, ferne, unruhe, tonweite? and toene? (MIDI per hit, when tonweite above 0), pausiert?, losgelassen?}], verlauf [generation numbers kept]}; stopp answers {ok, gestoppt}. '
      + 'Refusals, each names what would have worked: schwarm_laeuft (stopp first, or setze), kein_schwarm, auto_aus (names the stream), ki_gestoppt, strom_ohne_erzeuger, strom_ist_fuehrer, raster_ungueltig, zu_viele_stimmen, taktart_nicht_4_4, generation_unbekannt, stimme_unbekannt, tonart_ungueltig (write the key as "F:minor" or "C:major"). '
      + 'Rules from listening tests: a melody keeps unruhe 0 and wanders in tones only (tonweite 2 to 3; a melody whose rhythm wandered sounded bad, with the rhythm frozen and the tones wandering it fitted); a bass under a kick sets meidet_fuehrer true, and a bass (meidet_fuehrer or tonvorrat) keeps the root on the first hit of the bar. Drums, hats, rims and conga are what a swarm is for.'),
    inputSchema: { type: 'object', additionalProperties: false, required: ['aktion'], properties: {
      aktion: { type: 'string', enum: ['start', 'setze', 'heim', 'zurueck', 'stopp', 'lage', 'knopf'] },
      menge: { type: 'number', minimum: 0, maximum: 1, description: 'knopf: how many hits the swarm adds (0 silent)' },
      weite: { type: 'number', minimum: 0, maximum: 1, description: 'knopf: how far the voices wander from home' },
      fuehrer: { type: 'integer', enum: [...ALLE_STROEME], description: 'start, setze: the leader stream, one the swarm does not own' },
      stimmen: { type: 'array', minItems: 1, maxItems: 8, description: 'start: the voices (1 to 8, on 1 to 4 streams); heim: the names of the voices to take as home (default all)',
        items: { type: 'object', additionalProperties: false, required: ['name', 'strom', 'heim'], properties: {
          name: { type: 'string' },
          strom: { type: 'integer', enum: [...ALLE_STROEME] },
          heim: { type: 'string', pattern: '^[x.]{16}$', description: '16 steps of x and .' },
          note: { ...TON, description: 'the tone of every hit: a note name or a MIDI number' },
          toene: { type: 'array', items: TON, description: 'one tone per home hit, in step order' },
          dichte: { type: 'integer', minimum: 0, maximum: 16, description: 'target hits per bar' },
          ferne: { type: 'integer', minimum: 0, maximum: 16, description: 'how far from home, in moved hits' },
          unruhe: { type: 'integer', minimum: 0, maximum: 3, description: 'moves per generation; 0 freezes the rhythm' },
          meidet_fuehrer: { type: 'boolean', description: 'never strike on a leader step (a bass under a kick)' },
          tonweite: { type: 'integer', minimum: 0, maximum: 7, description: 'scale degrees the tones may wander from home (needs tonart); 0 = fixed tones. A melody: unruhe 0, tonweite 2 to 3' },
          tonvorrat: { type: 'array', items: { type: 'integer' }, description: 'a closed set of scale degrees the tones move in (a bass); the first hit of the bar keeps degree 0' } } } },
      takte: { type: 'integer', enum: [1, 2, 4, 8], description: 'start, setze: bars per generation (default 4)' },
      tonart: { type: 'string', description: 'start: the key the tones wander in, root and mode like "F:minor" or "C:major"' },
      seed: { type: 'integer', description: 'start: the same seed and surroundings give the same moves' },
      stimme: { type: 'string', description: 'setze: the voice (name); absent = the change is global' },
      tonweite: { type: 'integer', minimum: 0, maximum: 7, description: 'setze: scale degrees the tones of the voice may wander (needs the tonart of the start)' },
      dichte: { type: 'integer', minimum: 0, maximum: 16, description: 'setze: target hits per bar of the voice' },
      ferne: { type: 'integer', minimum: 0, maximum: 16, description: 'setze: how far from home, of the voice' },
      unruhe: { type: 'integer', minimum: 0, maximum: 3, description: 'setze: moves per generation of the voice' },
      unruhe_alle: { type: 'integer', minimum: 0, maximum: 3, description: 'setze: unruhe of every voice' },
      generation: { type: 'integer', minimum: 1, description: 'zurueck: a generation number from verlauf' } } },
    lauf: (p) => (p.aktion === 'lage' ? http('GET', '/schwarm') : p.aktion === 'knopf' ? http('POST', '/schwarm/knopf', { menge: p.menge, weite: p.weite }) : http('POST', '/schwarm', p)) },
];
