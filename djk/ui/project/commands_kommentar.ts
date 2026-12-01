// Comment commands of the project API (handler table of commands.ts): notes at a beat of the arrangement, read by the AI instance over proj_kommentare.
// The handlers reach the shared helpers of commands_helpers.ts; commands.ts merges the table.
import { MAX_BEAT, type Projekt } from './model.ts';
import { ab, erlaube, zahl, flagge, idArg, type Handler } from './commands_helpers.ts';
import { KOMMENTAR_MAX, kommentarTextFehler } from '../public/production/kommentar.js';

// The id counter naechste_id.kommentar arises with the first comment; it never falls, so the id of a deleted comment does not come back.
function neueKommentarId(p: Projekt): string {
  const lebend = Math.max(0, ...(p.kommentare ?? []).map((k) => Number(k.id.slice(1))));
  const n = Math.max(p.naechste_id?.kommentar ?? 1, lebend + 1);
  p.naechste_id = { ...p.naechste_id, kommentar: n + 1 } as Projekt['naechste_id'];
  return `k${n}`;
}

const finde = (p: Projekt, id: string) => (p.kommentare ?? []).find((k) => k.id === id) ?? ab('kommentar_unbekannt', id);

export const KOMMENTAR = {
  // {beat, text}: a new comment, stored sorted by beat (a comment on a taken beat goes behind the others there). The time is the server clock, the source
  // follows the caller (the page is andreas, the hand tool is cypher). kommentar_zu_viele: the 257th. tracker_live: refused on the live container.
  kommentar_setzen(p, a, ctx) {
    erlaube(a, 'beat', 'text');
    if (p.live) ab('tracker_live', 'the live container has no comments');
    const beat = zahl(a, 'beat', 0, MAX_BEAT)!;
    const f = kommentarTextFehler(a.text);
    if (f) ab('argument_ungueltig', f);
    if ((p.kommentare?.length ?? 0) >= KOMMENTAR_MAX) ab('kommentar_zu_viele', `at most ${KOMMENTAR_MAX} comments`);
    const neu = { id: neueKommentarId(p), beat, text: a.text as string, zeit: new Date().toISOString(), quelle: ctx.quelle };
    const liste = (p.kommentare ??= []);
    let i = liste.length;
    while (i > 0 && liste[i - 1].beat > beat) i -= 1;
    liste.splice(i, 0, neu);
  },

  // {id, erledigt?}: marks the comment done (erledigt true, the default) or open again (false removes the field). kommentar_unbekannt: no such id
  kommentar_erledigt(p, a) {
    erlaube(a, 'id', 'erledigt');
    const k = finde(p, idArg(a, 'id'));
    const an = flagge(a, 'erledigt', true) ?? true;
    if (an) k.erledigt = true; else delete k.erledigt;
  },

  // {id}: deletes the comment; the last one takes the field `kommentare` with it. kommentar_unbekannt: no such id
  kommentar_loeschen(p, a) {
    erlaube(a, 'id');
    const id = idArg(a, 'id');
    finde(p, id);
    p.kommentare = p.kommentare!.filter((k) => k.id !== id);
    if (p.kommentare.length === 0) delete p.kommentare;
  },
} satisfies Record<string, Handler>;
