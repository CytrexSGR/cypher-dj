// Tool table module (same split as the files "Moved unchanged out of hand.ts": the tool count tests scan it with hand.ts).
// proj_kommentare: the comments Andreas left at beats of the arrangement while listening (project field `kommentare`). Read only; marking one done or
// deleting it goes through proj_aendern (kommentar_erledigt, kommentar_loeschen), leaving one myself with kommentar_setzen.
import { type Json, http, fehlerAntwort, type Werkzeug } from './hand_core.ts';

type Zeile = Record<string, unknown>;
const istZeile = (x: unknown): x is Zeile => x !== null && typeof x === 'object' && !Array.isArray(x);

export const WERKZEUGE_KOMMENTAR: Werkzeug[] = [
  { name: 'proj_kommentare', description: 'The comments of the open project: notes the human left at a beat of the arrangement while listening (Alt + click on the marker strip), the place-exact feedback on a track. '
    + 'Answers {slug, kommentare: [{id (k<n>), beat (project beat, sorted), text (1 to 280 characters), zeit (ISO time, UTC), quelle (andreas | cypher), erledigt? (true when closed)}], offen (number not yet done), gesamt}. '
    + 'offen_nur: true lists only the open ones. proj_lage names the number of open comments as projekt.kommentare_offen (only when the project has comments). '
    + 'Mark one done with proj_aendern {befehl: "kommentar_erledigt", id, erledigt?: false reopens}, delete it with kommentar_loeschen {id}, leave one yourself with kommentar_setzen {beat, text}; each command is one undo step. '
    + 'Refused: kein_projekt (no project open), argument_ungueltig.',
    inputSchema: { type: 'object', properties: { offen_nur: { type: 'boolean', description: 'true: only comments that are not done' } } },
    lauf: async (p) => {
      if (p.offen_nur !== undefined && typeof p.offen_nur !== 'boolean') return fehlerAntwort(400, 'argument_ungueltig', 'offen_nur is true or false');
      const r = await http('GET', '/proj/aktuell?noten=zahl');
      if (r.code !== 200 || !istZeile(r.j) || !istZeile(r.j.projekt)) return r;
      const alle = Array.isArray(r.j.projekt.kommentare) ? r.j.projekt.kommentare : [];
      const offen = alle.filter((k) => istZeile(k) && k.erledigt !== true);
      return { code: 200, j: { slug: r.j.slug ?? null, kommentare: (p.offen_nur === true ? offen : alle) as Json, offen: offen.length, gesamt: alle.length } as Json };
    } },
];
