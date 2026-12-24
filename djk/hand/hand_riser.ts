// The hand tool `riser` (riser sampler, spec and plan 2026-12-19-riser-sampler): play voice slices as pads whose swell ends on the word, and place the
// same swell in the arrangement. Each action is the route of the same name (routes /riser/*, areas/riser/area.ts; `clip` is POST /wave/riser).
import { PLAYER_TRACKS, HALF_TRACKS } from '../ui/areas/live/loop_address.ts';
import { type Json, http, isObj, type Werkzeug, fehlerAntwort } from './hand_core.ts';

const AKTIONEN = ['laden', 'einstellen', 'stand', 'spielen', 'rendern', 'clip'] as const;
const ROUTE: Record<string, string> = { laden: '/riser/laden', einstellen: '/riser/einstellen', spielen: '/riser/spielen', rendern: '/riser/rendern', clip: '/wave/riser' };
const ARTEN = ['verb', 'echo'];
const CHARAKTERE = ['voll', 'eng', 'breit'];
const RASTER = ['1/2', '1/4', '1/8', '1/16', '1/32', '1/64'];
const GEFUEHLE = ['gerade', 'punktiert', 'triole'];

const mitText = (r: { code: number; j: Json }): { code: number; j: Json; text?: string } => (r.code === 200 && typeof r.j.text === 'string' ? { ...r, text: r.j.text } : r);
const bereichOk = (b: unknown): boolean => isObj(b) && Number.isInteger(b.von) && Number.isInteger(b.bis) && (b.von as number) >= 0 && (b.bis as number) > (b.von as number);

export const WERKZEUGE_RISER: Werkzeug[] = [
  { name: 'riser', description: 'RISER: voice slices as pads of the loop player, each with a swell that ends exactly on the word. '
      + 'Layout: a riser block is a half of the player (tracks 1 to ' + HALF_TRACKS + ' or the other half, named by any of its tracks as track); pads 1 to 16 are the cells of its first two tracks, the riser of a pad is the cell two tracks to the right in the same row. '
      + 'Two kinds with ONE knob each, menge 0..1: Pre-Verb (art verb) is the first part of the slice reversed through the hall and reversed back, s = 0.5 + 4.5 * menge^1.3 seconds (0.25 is 1.24 s, 0.5 is 2.33 s, 1 is 5.0 s); '
      + 'Reverse Echo (art echo) is round(2 + 12 * menge) repeats on a grid (raster 1/2 to 1/64, gefuehl gerade, punktiert or triole) that get quieter away from the word. '
      + 'charakter voll, eng (a band that opens towards the word) or breit (chorus), bewegung = tremolo (Pre-Verb) or ping-pong (Reverse Echo), mix 0..1 is the riser level. '
      + 'A press waits for the next grid point W (at least 80 ms ahead), plays the word at W and starts the riser at W minus its length; when that start has passed, the riser enters mid-way at the matching offset (einstieg_s) and still ends on W, and under 50 ms of riser is left out. '
      + 'aktion: laden {track, quelle {clip_id | pfad | sha}, scheiben [{von, bis, name?}] (1..16, pad = index + 1), einstellung?} | einstellen {track, art?, menge?, charakter?, bewegung?, raster?, gefuehl?, mix?} (every pad renders again, one undo step) | '
      + 'stand {track} (settings, text, pads with their riser state bereit, rendert, veraltet, keiner or fehler) | spielen {track, pad} (answers riser voll, spaet, zu_spaet, keiner, rendert, fehler or abgelehnt) | rendern {track} | '
      + 'clip {rev, clip_id | pfad, bereich {von, bis}, wort_beat, einstellung?, spur_id?, name?} (a riser CLIP in the arrangement that ends on wort_beat, one undo step; refused kein_platz_vorne, ueberlappung, bereich_zu_kurz). '
      + 'Refused: keine_uhr, kein_loopdeck, zelle_leer, kein_riser, hall_render_fehlt, graph_render_fehlt, rev_veraltet, ki_gestoppt.',
    inputSchema: { type: 'object', required: ['aktion'], properties: {
      aktion: { type: 'string', enum: [...AKTIONEN] },
      track: { type: 'integer', minimum: 1, maximum: PLAYER_TRACKS, description: 'laden, einstellen, stand, spielen, rendern: a track of the riser block' },
      quelle: { type: 'object', description: 'laden: {clip_id} or {pfad} or {sha}, the audio the slices come from' },
      scheiben: { type: 'array', minItems: 1, maxItems: 16, items: { type: 'object', required: ['von', 'bis'], properties: { von: { type: 'integer', minimum: 0 }, bis: { type: 'integer', minimum: 1 }, name: { type: 'string' } } },
        description: 'laden: the words as frame ranges at 48 kHz; the first is pad 1' },
      einstellung: { type: 'object', additionalProperties: false, description: 'laden, clip: the settings (keys not given keep the default: verb, 0.5, voll, no motion, 1/16, gerade, mix 0.7)',
        properties: { art: { type: 'string', enum: ARTEN }, menge: { type: 'number', minimum: 0, maximum: 1 }, charakter: { type: 'string', enum: CHARAKTERE }, bewegung: { type: 'boolean' },
          raster: { type: 'string', enum: RASTER }, gefuehl: { type: 'string', enum: GEFUEHLE }, mix: { type: 'number', minimum: 0, maximum: 1 } } },
      art: { type: 'string', enum: ARTEN, description: 'einstellen: verb (Pre-Verb) or echo (Reverse Echo)' },
      menge: { type: 'number', minimum: 0, maximum: 1, description: 'einstellen: the one knob (Amount)' },
      charakter: { type: 'string', enum: CHARAKTERE, description: 'einstellen: voll (Full), eng (Narrow) or breit (Wide)' },
      bewegung: { type: 'boolean', description: 'einstellen: Tremolo (Pre-Verb) or Ping-pong (Reverse Echo)' },
      raster: { type: 'string', enum: RASTER, description: 'einstellen: the echo grid' },
      gefuehl: { type: 'string', enum: GEFUEHLE, description: 'einstellen: gerade (Straight), punktiert (Dotted) or triole (Triplet)' },
      mix: { type: 'number', minimum: 0, maximum: 1, description: 'einstellen: the riser level' },
      pad: { type: 'integer', minimum: 1, maximum: 16, description: 'spielen: the pad' },
      rev: { type: 'integer', description: 'clip: the revision of the project (proj_lage)' },
      clip_id: { type: 'string', description: 'clip: the audio clip the range is taken from' },
      pfad: { type: 'string', description: 'clip: an audio file instead of a clip (then spur_id is needed)' },
      bereich: { type: 'object', required: ['von', 'bis'], properties: { von: { type: 'integer', minimum: 0 }, bis: { type: 'integer', minimum: 1 } }, description: 'clip: the word as a frame range' },
      wort_beat: { type: 'number', minimum: 0, description: 'clip: the beat the riser ends on (the word starts there); the tempo is that of the tempo map at this beat' },
      spur_id: { type: 'string', description: 'clip: the audio track of the riser clip (default: the track of the source clip)' },
      name: { type: 'string', description: 'clip: the name of the clip' } } },
    lauf: async (p) => {
      const nein = (text: string) => fehlerAntwort(400, 'argument_ungueltig', text);
      if (!AKTIONEN.includes(p.aktion as never)) return fehlerAntwort(400, 'aktion_unbekannt', `aktion must be one of ${AKTIONEN.join(', ')}`);
      const aktion = p.aktion as typeof AKTIONEN[number];
      const koerper: Json = Object.fromEntries(Object.entries(p).filter(([k, v]) => k !== 'aktion' && v !== undefined));
      if (aktion === 'clip') {
        if (!Number.isInteger(p.rev)) return nein('rev must be the revision of the project (proj_lage)');
        if (!bereichOk(p.bereich)) return nein('bereich must be {von, bis} in whole frames, bis after von');
        if (typeof p.wort_beat !== 'number' || !Number.isFinite(p.wort_beat) || p.wort_beat < 0) return nein('wort_beat must be the beat of the word (0 or more)');
        return mitText(await http('POST', ROUTE.clip, koerper));
      }
      if (p.deck !== undefined) return nein(`there is no deck argument: name a track of the riser block with track (1..${PLAYER_TRACKS})`);
      if (!(Number.isInteger(p.track) && (p.track as number) >= 1 && (p.track as number) <= PLAYER_TRACKS)) return nein(`track must be a whole number from 1 to ${PLAYER_TRACKS}`);
      if (aktion === 'stand') return mitText(await http('GET', `/riser/stand?track=${p.track as number}`));
      if (aktion === 'spielen' && !(Number.isInteger(p.pad) && (p.pad as number) >= 1 && (p.pad as number) <= 16)) return nein('pad must be a whole number from 1 to 16');
      if (aktion === 'laden' && (!Array.isArray(p.scheiben) || p.scheiben.length === 0)) return nein('scheiben must be a list of 1 to 16 ranges {von, bis, name?}');
      return mitText(await http('POST', ROUTE[aktion], koerper));
    } },
];
