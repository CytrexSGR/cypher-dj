// The hand tool `gewissen` (wave 26): the counter per voice, how long each playing stream has held the same material (GET and POST /gewissen).
// A sibling file of the tool tables, as hand_live.ts is at its size ceiling.
import { type Json, http, fehlerAntwort, type Werkzeug } from './hand_core.ts';

/** The short form of the counter for `ueberblick` and `analyse_live`: the highest voice and how many are due; null while no stream is due (or the route did not answer). */
export function gewissenFeld(antwort: unknown): Json | null {
  const stand = (antwort as { stand?: unknown } | null)?.stand;
  if (!Array.isArray(stand)) return null;
  const zeilen = stand.filter((z): z is Json => z !== null && typeof z === 'object');
  const h = zeilen[0];
  const faellige = zeilen.filter((z) => z.urteil !== 'frisch').length;
  if (h === undefined || faellige === 0) return null;
  return { hoechster: { strom: h.strom, rolle: h.rolle, takte_alt: h.takte_alt, gewissen: h.gewissen, urteil: h.urteil }, faellige };
}

const AKTIONEN = ['stand', 'rolle', 'gelobt', 'zu_viel', 'faktor'] as const;
const ROLLEN = ['geruest', 'textur', 'perkussion', 'bass', 'figur', 'lead'] as const;

export const WERKZEUGE_GEWISSEN: Werkzeug[] = [
  { name: 'gewissen', description: 'The counter per voice: how long has each playing stream held the SAME material? Read it when you decide what to change next; it names the one voice that is due. '
    + 'aktion stand (the default, reads GET /gewissen) answers {takt, quelle: "seit_start", zaehlt_seit_takt, faktor, schwellen: {faellig: 24, ruhen: 48, ueberfaellig: 72}, '
    + 'stand: [{strom, rolle, rolle_quelle (vermutet until you set it | gesetzt), gewicht, material_seit_takt, takte_alt, nie_aus, quelle (muster | graph | klang | seit_start | gelobt), gewissen, urteil}] sorted by gewissen downwards, zeile, grenzen}. '
    + 'gewissen = takte_alt x gewicht x 1.5 when nie_aus (the stream has not been silent for 8 bars since the piece began) x faktor. urteil: frisch below 24, faellig from 24, ruhen from 48, ueberfaellig from 72. '
    + 'Weights by role: geruest 0.4 (kick, the beat frame), textur 0.6 (shaker, pad), perkussion 0.8 (conga, rim, hats), bass 1.0, figur 1.5 (ostinato), lead 3.0 (melody, hook). '
    + 'zeile names the voice to work on next and what its turn means: a kick or a bass is not taken out (change its filter, figure or role), a lead or a texture rests (take it out completely for a block). Work on the highest first, one voice at a time. '
    + 'What counts as new material: a pattern whose events differ (the identical pattern written again, or the same music in other words, does not), another instrument graph, another sound patch. A fader ride, a send, an EQ move, a lowered level or a scene save do not count: lowering is not resting. A stream that falls silent leaves the count and starts at 0 when it plays again. '
    + 'The counter lives in the page server and counts from its start (a restart loses it). The stream write answer ends with one hint when another stream is ueberfaellig. '
    + 'Actions that move it, the human\'s word: aktion rolle {strom, rolle: geruest | textur | perkussion | bass | figur | lead} sets the role (the default is a guess from the kind of the stream); aktion gelobt: the human praised what plays, every counter goes to 0; '
    + 'aktion zu_viel {strom}: the human said that stream is too much, it goes to 72 at once; aktion faktor {wert 0.25 to 4} scales all counters (a long session at a fast tempo wants less than 1). '
    + 'Refused: strom_still (zu_viel on a stream that is silent), argument_ungueltig, rolle, strom, faktor.',
    inputSchema: { type: 'object', properties: {
      aktion: { type: 'string', enum: [...AKTIONEN], description: 'stand (default) | rolle | gelobt | zu_viel | faktor' },
      strom: { type: 'integer', description: 'the stream for rolle and zu_viel (1, 2, 3, 5, 6, 7, 9, 10)' },
      rolle: { type: 'string', enum: [...ROLLEN], description: 'the role for aktion rolle' },
      wert: { type: 'number', minimum: 0.25, maximum: 4, description: 'the factor for aktion faktor' } }, additionalProperties: false },
    aktion: (a) => (typeof a.aktion === 'string' ? a.aktion : 'stand'),
    lauf: async (p) => {
      const aktion = p.aktion === undefined ? 'stand' : p.aktion;
      if (typeof aktion !== 'string' || !(AKTIONEN as readonly string[]).includes(aktion)) return fehlerAntwort(400, 'argument_ungueltig', `aktion: one of ${AKTIONEN.join(', ')}`);
      if (aktion === 'stand') return http('GET', '/gewissen');
      const d: Json = { aktion };
      for (const k of ['strom', 'rolle', 'wert'] as const) if (p[k] !== undefined) d[k] = p[k];
      return http('POST', '/gewissen', d);
    } },
];
