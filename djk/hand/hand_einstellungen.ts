// The hand tool `einstellungen` (settings): read the settings of the studio and set the ones an agent may set. A sibling file of the tool tables.
// It talks to the routes of the `einstellungen` area of the page server only. The page enforces `nur_mensch` itself (a token could call the route
// directly); this tool refuses the same entries early so no request goes out, and passes every refusal of the page on unchanged.
import { type Json, httpGrund, fehlerAntwort, isObj, koepfe, schluessel, SEITE, type Werkzeug } from './hand_core.ts';

const AKTIONEN = ['lesen', 'setzen'] as const;
/** Types and the group a person alone may change: paths of programs, secrets, broadcast targets and everything that opens the studio to others. */
const NUR_MENSCH_TYPEN = new Set(['programm', 'geheim', 'senke', 'headphones']);
const NUR_MENSCH_GRUPPE = 'zugriff';

/** Why an agent may not set this entry, or null when it may. */
export function nurMenschGrund(e: Json): string | null {
  if (e.sicht !== 'nutzer') return `${String(e.id)} is not a user setting (sicht ${String(e.sicht)})`;
  if (typeof e.typ === 'string' && NUR_MENSCH_TYPEN.has(e.typ)) return `${String(e.id)} is of type ${e.typ}`;
  if (e.gruppe === NUR_MENSCH_GRUPPE) return `${String(e.id)} belongs to the group ${NUR_MENSCH_GRUPPE}`;
  return null;
}

/** A secret never leaves through this tool, whatever the page answers: only whether it is set. */
function ohneGeheimnis(e: unknown): unknown {
  if (!isObj(e) || e.typ !== 'geheim') return e;
  const gesetzt = e.wert !== null && e.wert !== undefined && e.wert !== '';
  return { ...e, wert: { gesetzt } };
}

/** PUT with the same headers and key retry as `http` (hand_core.ts offers GET and POST only). */
async function put(pfad: string, daten: Json, wiederholt = false): Promise<{ code: number; j: Json }> {
  const r = await fetch(SEITE + pfad, { method: 'PUT', headers: { 'content-type': 'application/json', ...koepfe() }, body: JSON.stringify(daten) });
  const text = await r.text();
  let j: Json;
  try { j = JSON.parse(text) as Json; } catch { j = { text }; }
  if (r.status === 401 && j.fehler === 'schluessel_ungueltig' && !wiederholt) { schluessel(true); return put(pfad, daten, true); }
  if (r.status >= 400 && j.fehler === undefined && j.grund !== undefined) j = { ...j, fehler: j.grund };
  return { code: r.status, j };
}

export const WERKZEUGE_EINSTELLUNGEN: Werkzeug[] = [
  { name: 'einstellungen', description: 'The settings of the studio (the Settings page does the same): folders, switches, numbers, limits. '
    + 'aktion lesen {id?}: {eintraege: [{id, gruppe, titel, hilfe, typ, vorgabe, wert, quelle, gesperrt, ausstehend, fehler, ...}], ausstehend}; '
    + 'quelle says where the value comes from (vorgabe | datei | umgebung); gesperrt is set when the caller environment holds the value (shown, '
    + 'not editable, with the reason); ausstehend says which restart a written value still needs (neustart_seite | neustart_studio): '
    + 'the restart is the person\'s, this tool never restarts anything; fehler = the current value is invalid (e.g. a folder is missing). '
    + 'With id only that entry comes back (unbekannt when the id does not exist). A secret is never answered, only {gesetzt}. '
    + 'aktion setzen {id, wert}: writes one setting into its file (checked against its type and limits first); wert null removes the line and gives '
    + 'back the default; the answer is the entry as it stands. A written value takes effect after the restart named in ausstehend. '
    + 'What an agent may change: only entries with sicht nutzer, and never an entry of the type programm (paths of programs), geheim (secrets) or '
    + 'senke (broadcast targets), never an entry of the group zugriff (who may reach the studio). Those are the person\'s alone: '
    + 'refused with nur_mensch (403), also by the page when called around this tool. Experte and intern entries are not an agent\'s to change either. '
    + 'Refusals carry fehler (the reason) and text: nur_mensch (403), unbekannt (404), gesperrt (409, the environment holds it), ungueltig (400, '
    + 'wrong type or outside the limits), ordner_fehlt (400, the folder does not exist), nicht_beschreibbar (400), '
    + 'kern_konfig_abgelehnt (400, the core refused the value; detail = its reason), argument_ungueltig (400).',
    inputSchema: { type: 'object', required: ['aktion'], properties: {
      aktion: { type: 'string', enum: [...AKTIONEN], description: 'lesen | setzen' },
      id: { type: 'string', minLength: 1, description: 'lesen: only this entry; setzen: the entry to set (e.g. "leistung.arr_budget_mib")' },
      wert: { type: ['string', 'number', 'boolean', 'null'], description: 'setzen: the new value, in the type of the entry; null = back to the default' } },
      additionalProperties: false },
    lauf: async (p) => {
      const { aktion, id, wert } = p as { aktion?: unknown; id?: unknown; wert?: unknown };
      if (typeof aktion !== 'string' || !(AKTIONEN as readonly string[]).includes(aktion)) {
        return fehlerAntwort(400, 'aktion_unbekannt', `aktion must be one of ${AKTIONEN.join(', ')}`);
      }
      if (id !== undefined && (typeof id !== 'string' || id === '')) return fehlerAntwort(400, 'argument_ungueltig', 'id must be the id of a setting');
      if (aktion === 'lesen') {
        if (wert !== undefined) return fehlerAntwort(400, 'argument_ungueltig', 'wert belongs to setzen, not to lesen');
        const r = await httpGrund('GET', '/einstellungen');
        if (r.code >= 400) return r;
        const alle = isObj(r.j) && Array.isArray(r.j.eintraege) ? r.j.eintraege : [];
        const wahl = id === undefined ? alle : alle.filter((e) => isObj(e) && e.id === id);
        if (id !== undefined && wahl.length === 0) return fehlerAntwort(404, 'unbekannt', `no setting ${id}`);
        return { code: r.code, j: { ...r.j, eintraege: wahl.map(ohneGeheimnis) } };
      }
      if (id === undefined) return fehlerAntwort(400, 'argument_ungueltig', 'setzen needs the id of a setting');
      if (wert === undefined || (wert !== null && !['string', 'number', 'boolean'].includes(typeof wert))) {
        return fehlerAntwort(400, 'argument_ungueltig', 'setzen needs wert: a text, number or switch value, or null for the default');
      }
      const liste = await httpGrund('GET', '/einstellungen');
      if (liste.code >= 400) return liste;
      const eintrag = (isObj(liste.j) && Array.isArray(liste.j.eintraege) ? liste.j.eintraege : []).find((e) => isObj(e) && e.id === id);
      const grund = isObj(eintrag) ? nurMenschGrund(eintrag) : null;
      if (grund !== null) return fehlerAntwort(403, 'nur_mensch', `${grund}: only the person changes this setting, in the Settings page`);
      const r = await put(`/einstellungen/${encodeURIComponent(String(id))}`, { wert });
      return r.code >= 400 ? r : { code: r.code, j: ohneGeheimnis(r.j) as Json };
    } },
];
