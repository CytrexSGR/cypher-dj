// Patterns as text (moved out of machine.ts; machine_text.ts is the notation): POST /maschine/text {platz, text} writes patterns as one undo step, all or
// nothing, and answers like the other writes plus {patterns, tracks, notes, warnings}; GET /maschine/text?platz=&muster= answers the pattern (row) as text.
import { MASCHINEN_ZELLEN, type Projekt } from '../../project/model.ts';
import { maschinenTextBefehle, schreibeMusterText, textReport } from '../../project/machine_text.ts';
import { isPlace, pultPlaceIds } from '../../../contract/pult.ts';
import { ProjFehler, type Antwort } from '../proj/session.ts';
import { nurFelder, PLACE_EXPECTED, platzVon, ungueltig, type PlatzNr } from './machine_arg.ts';
import type { NotenHost } from './machine_notes.ts';

export async function textRoute(d: Record<string, unknown>, h: NotenHost, zelle: (spurId: string) => number | undefined, quelle: 'andreas' | 'cypher'): Promise<Antwort> {
  nurFelder(d, ['platz', 'text']);
  const platz = platzVon(d);
  if (typeof d.text !== 'string' || d.text.trim() === '') ungueltig('text: the notation of one or more patterns expected');
  const text = d.text as string;
  h.ki(quelle);
  h.brauchLive();
  let report: ReturnType<typeof textReport> | undefined;
  const a = await h.schreibe(platz, quelle, `Machine ${pultPlaceIds[platz - 1]}: text`, (p) => {
    const { spuren } = h.maschineDa(p, platz);
    const r = maschinenTextBefehle(p, platz, text);
    if (!Array.isArray(r)) throw new ProjFehler(r.grund === 'maschine_fehlt' ? 409 : 400, r.grund, { text: r.text });
    report = textReport(r, spuren.map((s) => s.id), zelle);
    return r;
  }, true);
  return a.code === 200 ? { code: 200, j: { ...(a.j as Record<string, unknown>), ...report } } : a;
}

// read: no gate but the machine itself (like GET /seq/text)
export function textLesen(url: URL, h: { brauchLive(): { projekt: Projekt }; maschineDa(p: Projekt, platz: PlatzNr): unknown }): Antwort {
  const platzS = url.searchParams.get('platz'), musterS = url.searchParams.get('muster');
  const platz = Number(platzS), muster = Number(musterS);
  if (platzS === null || !isPlace(platz)) ungueltig(PLACE_EXPECTED);
  if (musterS === null || !Number.isInteger(muster) || muster < 1 || muster > MASCHINEN_ZELLEN) ungueltig(`muster: integer 1..${MASCHINEN_ZELLEN} expected`);
  const p = h.brauchLive().projekt;
  h.maschineDa(p, platz as PlatzNr);
  return { code: 200, j: { text: schreibeMusterText(p, platz, muster) } };
}
