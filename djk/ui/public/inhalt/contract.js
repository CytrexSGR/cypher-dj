// INHALT (content lane, C13): the adapter contract of the host-neutral lane surface. In cypher-dj the adapter talks to the content routes; a plugin
// shell would run the same modules with an adapter to its own state. Nothing in public/inhalt/ imports anything outside public/inhalt/.
// The shapes are the content contract (djk/contract/inhalt.md) used as plain objects.

/**
 * @typedef {object} InhaltEintrag  one entry of the region view: the contract's entry fields plus
 * @property {string} grad       `initial` | `erkannt` | `justiert` | `bestaetigt`
 * @property {number} beat       song beat of the entry
 * @property {number} quell_s    source second of the entry
 * @property {boolean} [kopie]   the entry lies in a repeated copy of the clip's region
 * @property {number} [s]        source second (every timed kind)
 * @property {number} [viertel]  quarter of the source's tempo map (quarter kinds `takte`, `tonarten`, `akkorde`, `abschnitte`)
 * @property {number} [stueck_von_s]  `takte`, `tonarten`, `akkorde`: start of the source range a correction of this entry replaces
 * @property {number} [stueck_bis_s]  its end (the next entry of the source, beyond the source for the last one)
 */

/**
 * @typedef {object} InhaltSicht  the region view answer of the content routes plus what the lane needs to place it
 * @property {string} clip_id
 * @property {string} quelle_sha
 * @property {Record<string, { grad: string, erzeuger?: object, korrigiert?: number, eintraege: InhaltEintrag[] }>} arten   `beats`, `takte`, `tonarten`, `akkorde`, `stimmung` are read
 * @property {number} von_beat        song beat at the left edge
 * @property {number} bis_beat        song beat at the right edge
 * @property {number} px_je_beat
 * @property {number} hoehe           height of the whole lane in px (three rows: ticks, key, chords)
 * @property {{ zaehler: number, nenner: number }} [taktart]   meter of the clip, absent: 4/4
 */

/**
 * @typedef {object} InhaltAdapter  the ONE object the lane reads and writes through
 * @property {() => (InhaltSicht | null)} sicht
 * @property {(art: 'tonarten' | 'akkorde' | 'takt', vorgabe: object, wo: { x: number, y: number, art: string, index: number }) => Promise<(null | { aktion?: 'speichern' | 'bestaetigen', eintrag?: object })>} oeffneEditor
 *     the editor of the host; `null` = cancelled; `speichern` (default) carries the changed entry fields (`tonarten`, `akkorde`), `bestaetigen` the second action
 * @property {(art: 'tonarten' | 'akkorde' | 'takte' | 'beats', stueck: { bereich: [number, number], eintraege: object[], grad: 'justiert' | 'bestaetigt' }) => Promise<void>} korrigiere
 *     writes one correction piece (range in source seconds, contract axis `s`)
 * @property {() => void} neuZeichnen
 */

/** Chords whose detector confidence `konf` lies below this are unsure (contract: djk/contract/inhalt.md, bench M22 part 2: at 0.0 the
 *  majmin precision on guitar comping rises from 0.77 to 0.87 with 69 % of the time kept). A corrected chord is never unsure. */
export const AKKORD_KONF_SCHWELLE = 0.0;

const MEMBER = ['sicht', 'oeffneEditor', 'korrigiere', 'neuZeichnen'];

/** Text naming the adapter members that are missing or not functions, or null when the adapter is complete. */
export function pruefeInhaltAdapter(a) {
  const fehlt = a === null || typeof a !== 'object' ? [...MEMBER] : MEMBER.filter((n) => typeof a[n] !== 'function');
  return fehlt.length ? `content lane adapter lacks: ${fehlt.join(', ')}` : null;
}
