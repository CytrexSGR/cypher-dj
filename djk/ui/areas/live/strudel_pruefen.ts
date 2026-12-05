// Wave 26 V4: the dry run of the stream write, `POST /strudel {strom, text, pruefen: true}`. The pattern is evaluated exactly as a write evaluates it (the check child of the
// group write, nothing is written), and the answer says what the write would say: the errors (400, as for a write), the Strudel warnings, the hints of wave 25, the step map of
// the pattern next to what plays and the findings of V2 the pattern takes part in. No stream track is made, no switch bar is set, no AUTO or stop is asked: nothing changes.
import { Oberflaeche } from '../../server.ts';
import { pruefeAlle } from './strudel_group.ts';
import { stromZustand } from './strudel.ts';
import { stromHinweise } from './strudel_hints.ts';
import { schritteKarte } from './schritte_route.ts';
import { karteAntwort } from './schritte.ts';
import { befundeVon, befundAntwort } from './schritte_befunde.ts';
import { hinweiseFuerStrom, istStilleText, taubHinweiseVon } from './schritte_hints.ts';

export async function strudelPruefen(this: Oberflaeche, strom: number, text: string): Promise<{ code: number; j: Record<string, unknown> }> {
  const pr = await pruefeAlle.call(this, [{ strom, text, bezeichnung: null }]);
  if ('code' in pr) { const { strom: _s, ...j } = pr.j; return { code: pr.code, j }; }
  const warnungen = pr.hinweise[strom] ?? [];
  const w25 = stromHinweise(strom, pr.fakten[strom] ?? null, stromZustand.call(this, strom));
  const k = await schritteKarte.call(this, { takte: 1, kandidat: { strom, text } });
  if ('code' in k) return { code: 200, j: { ok: true, pruefen: true, geschrieben: false, hinweise: [...warnungen, ...w25], karte_fehler: String(k.j.text ?? k.j.fehler ?? 'no map') } };
  // a stream that cannot sound the pattern has the hint of wave 25 and no findings; silence takes part in nothing
  const befunde = w25.length > 0 || istStilleText(text) ? null : befundeVon(k.karte, { strom });
  const { hinweise: _h, ...fund } = befunde ? befundAntwort(befunde) : { hinweise: undefined };
  return { code: 200, j: { ok: true, pruefen: true, geschrieben: false, hinweise: [...warnungen, ...w25, ...(befunde ? hinweiseFuerStrom(k.karte, strom, taubHinweiseVon.call(this, strom, pr.fakten[strom])) : [])], karte: karteAntwort(k.karte),
    ...(befunde ? fund : {}), ...(k.nicht_lesbar.length > 0 ? { nicht_lesbar: k.nicht_lesbar } : {}) } };
}
