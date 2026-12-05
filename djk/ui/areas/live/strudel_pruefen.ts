// Wave 26 V4: the dry run of the stream write, `POST /strudel {strom, text, pruefen: true}`. The pattern is evaluated exactly as a write evaluates it (the check child of the
// group write, nothing is written), and the answer says what the write would say: the errors (400, as for a write), the Strudel warnings, the hints of wave 25, the step map of
// the pattern next to what plays and the findings of V2 the pattern takes part in. No stream track is made, no switch bar is set, no AUTO or stop is asked: nothing changes.
import { Oberflaeche } from '../../server.ts';
import { pruefeAlle } from './strudel_group.ts';
import { stromZustand } from './strudel.ts';
import { stromHinweise, tonhoeheHinweise } from './strudel_hints.ts';
import { schritteKarte } from './schritte_route.ts';
import { karteAntwort } from './schritte.ts';
import { befundeVon, befundAntwort } from './schritte_befunde.ts';
import { hinweiseFuerStrom, istStilleText, taubHinweiseVon } from './schritte_hints.ts';

export async function strudelPruefen(this: Oberflaeche, strom: number, text: string): Promise<{ code: number; j: Record<string, unknown> }> {
  const pr = await pruefeAlle.call(this, [{ strom, text, bezeichnung: null }]);
  if ('code' in pr) { const { strom: _s, ...j } = pr.j; return { code: pr.code, j }; }
  // W28 S1: what a write would replace is a field here, not a hint (the counter is only read: the dry run changes nothing)
  this.gewissenSehen(null);
  const e = this.gewissen.ersetztWaere(strom, { text, inhalt: pr.inhalt[strom] ?? null, spielt: pr.fakten[strom] ? pr.fakten[strom]!.ereignisse > 0 : null });
  const ersetzt = e ? { ersetzt: { strom, takte_alt: e.takte_alt } } : {};
  const warnungen = pr.hinweise[strom] ?? [];
  const w25 = stromHinweise(strom, pr.fakten[strom] ?? null, stromZustand.call(this, strom));
  const w28 = tonhoeheHinweise(strom, pr.fakten[strom] ?? null, stromZustand.call(this, strom));   // wave 28 G2, last in rank
  const k = await schritteKarte.call(this, { takte: 1, kandidat: { strom, text } });
  if ('code' in k) return { code: 200, j: { ok: true, pruefen: true, geschrieben: false, hinweise: [...warnungen, ...w25, ...w28], ...ersetzt, karte_fehler: String(k.j.text ?? k.j.fehler ?? 'no map') } };
  // a stream that cannot sound the pattern has the hint of wave 25 and no findings; silence takes part in nothing
  const befunde = w25.length > 0 || istStilleText(text) ? null : befundeVon(k.karte, { strom });
  const { hinweise: _h, ...fund } = befunde ? befundAntwort(befunde) : { hinweise: undefined };
  return { code: 200, j: { ok: true, pruefen: true, geschrieben: false, hinweise: [...warnungen, ...w25, ...(befunde ? hinweiseFuerStrom(k.karte, strom, taubHinweiseVon.call(this, strom, pr.fakten[strom])) : []), ...w28].slice(0, warnungen.length + 3), karte: karteAntwort(k.karte), ...ersetzt,
    ...(befunde ? fund : {}), ...(k.nicht_lesbar.length > 0 ? { nicht_lesbar: k.nicht_lesbar } : {}) } };
}
