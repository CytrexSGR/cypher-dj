// The hand tool `schritte` (wave 26 V1): the onsets of every stream that plays on the 16th grid, per voice, so a clash of low parts or a layer without a hole
// can be read in text before it reaches the master. Read-only: it asks POST /schritte (areas/live/schritte_route.ts), which evaluates the patterns and writes nothing.
import { type Json, http, type Werkzeug } from './hand_core.ts';
import { ALLE_STROEME } from '../contract/streams.ts';

export const WERKZEUGE_SCHRITTE: Werkzeug[] = [
  { name: 'schritte', description: 'Read before you add a low or dense part: the step map of everything that plays, in one read-only call (it writes nothing). '
      + 'For every stream with a pattern (not silence) the onsets of the bar that plays next, read from the evaluation of the pattern and not from its text, on the 16th grid (a bar of 3 beats has 12 steps), counted from 1: '
      + 'stroeme [{strom, stimmen [{name (bd, hh, or the instrument), schritte [1,5,9,13], raster "x...x...x...x...", tief (a kick, a kick graph, a pitched note below c3 = 131 Hz or a low tom), ton (lowest note) and hz, tiefe_schritte when only some onsets are low, abseits for onsets off the grid as "3+1/3" = a third of the way through step 3}], einsaetze, ohne_klang when the stream has no instrument, fader_db when the fader is at -30 dB or lower (it clashes with nothing), auto_aus when the human holds the stream}], '
      + 'gesamt {einsaetze_je_takt, belegte_16tel, je_schritt [counts per step]}, and text: one line per voice, the whole groove at a glance. '
      + 'Findings, each with the numbers and what to do: tief_auf_tief (steps where two low voices strike together, who they are; a bass on the kick is fine in some styles, the hint says what is the case and never refuses), ohne_loch (a voice that strikes all 16 steps), oben_dicht (the voices that are not low strike more than 28 times per bar together, or four of them on one step); schwellen names the two limits. '
      + 'kandidat {strom, muster}: the pattern you are about to write, evaluated in place of that stream\'s pattern and NOT written: look at the map with it and the findings before you send it (strudel with pruefen true does the same together with the errors and warnings of the write). '
      + 'takte n (1 to 8, default 1): the map covers n bars; a voice that changes says which steps differ (wechselt) and the steps of each bar (je_takt). A pattern that does not evaluate is named under nicht_lesbar; a bad kandidat is refused with the line of the error.',
    inputSchema: { type: 'object', additionalProperties: false, properties: {
      takte: { type: 'integer', minimum: 1, maximum: 8, description: 'how many bars the map covers (default 1)' },
      kandidat: { type: 'object', additionalProperties: false, required: ['strom', 'muster'], description: 'a pattern to look at before it is written; it replaces the pattern of its stream in the map',
        properties: { strom: { type: 'integer', enum: [...ALLE_STROEME] }, muster: { type: 'string', description: 'the Strudel pattern, as for strudel code' } } } } },
    lauf: (p) => {
      const d: Json = {};
      if (p.takte !== undefined) d.takte = p.takte;
      if (p.kandidat !== undefined) d.kandidat = p.kandidat;
      return http('POST', '/schritte', d);
    } },
];
