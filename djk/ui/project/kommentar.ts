// Arrangement comments (project field `kommentare`): the model check. Imports only a type and the limits of the page module
// (public/production/kommentar.js, no imports of its own), so the model check (model_check_project.ts) can use it without a cycle.
import { KOMMENTAR_MAX, kommentarTextFehler, kommentarZeitOk } from '../public/production/kommentar.js';

const ID = /^k[1-9][0-9]*$/;

/** Error text for a whole `kommentare` value, or null: 1..256 entries, ids k<n> once each, beats 0..maxBeat ascending (several comments may share a beat),
 *  text 1..280 characters, zeit an ISO time stamp, quelle andreas or cypher, erledigt true when present. */
export function kommentareFehler(x: unknown, maxBeat: number): string | null {
  if (!Array.isArray(x)) return 'kommentare: list expected';
  if (x.length < 1) return 'kommentare: not empty expected (absent when there is none)';
  if (x.length > KOMMENTAR_MAX) return `kommentare: at most ${KOMMENTAR_MAX} comments`;
  const ids = new Set<string>();
  let vorher = -Infinity;
  for (let i = 0; i < x.length; i += 1) {
    const k: unknown = x[i], wo = `kommentare[${i}]`;
    if (typeof k !== 'object' || k === null || Array.isArray(k)) return `${wo}: object expected`;
    const o = k as Record<string, unknown>;
    for (const f of Object.keys(o)) if (!['id', 'beat', 'text', 'zeit', 'quelle', 'erledigt'].includes(f)) return `${wo}.${f}: unknown field`;
    if (typeof o.id !== 'string' || !ID.test(o.id)) return `${wo}.id: k<n> expected`;
    if (ids.has(o.id)) return `${wo}.id: ${o.id} twice`;
    ids.add(o.id);
    if (typeof o.beat !== 'number' || !Number.isFinite(o.beat) || o.beat < 0 || o.beat > maxBeat) return `${wo}.beat: number 0..${maxBeat} expected`;
    if (o.beat < vorher) return `${wo}.beat: ascending beats expected`;
    vorher = o.beat;
    const t = kommentarTextFehler(o.text);
    if (t) return `${wo}.${t}`;
    if (!kommentarZeitOk(o.zeit)) return `${wo}.zeit: ISO time stamp (UTC) expected`;
    if (o.quelle !== 'andreas' && o.quelle !== 'cypher') return `${wo}.quelle: andreas or cypher expected`;
    if ('erledigt' in o && o.erledigt !== true) return `${wo}.erledigt: true expected (absent when open)`;
  }
  return null;
}
