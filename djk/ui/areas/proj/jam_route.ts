// Studio jam: the routes of the jam view (registered by areas/proj/area.ts), plan I-S.
//   GET  /proj/jam         the JamLage of the open module (modul null without one)
//   POST /proj/jam/muster  {spur_id, code, bezeichnung?, ueberschreiben?}  a pattern on one track, at the next bar while the transport plays
//   POST /proj/jam/ruhe    {spur_id, ruht}                                   a rest on or off, at the next bar while the transport plays
//   POST /proj/jam/quelle  {spur_id, quelle: 'hand'}                         STRUDEL to STEP, at once
//   POST /proj/jam/szene   {aktion: sichern|starten|loeschen|umbenennen, name, neu?, nur_neu?}   scenes; a launch lands at the next bar
//   POST /proj/jam/zurueck  {takt, take?}  what every track played at that bar of a take, launched like a scene at the next bar line
//   GET  /proj/jam/takes   {takes: [{take, zeit, takte, wer, laeuft}]}  the takes of the module's log, newest last (409 kein_modul)
//   GET  /proj/jam/schritte  the step map of the module's tracks with the findings of the tool `schritte`, under 4 KB (409 kein_modul), wave 29 J1
//   POST /proj/jam/produktion  {take?} or {szenen, takte?}  the song draft as a new project beside the module: {slug, name, takte} (stage 2, spec 5.6)
import type { Route } from '../../http/router.ts';
import type { Antwort } from './session_helpers.ts';
import type { JamLauf } from './jam.ts';

type Quelle = 'andreas' | 'cypher';
export interface JamRoutenOpt {
  jam: JamLauf;
  lies: (pfad: string, f: (url: URL) => Antwort) => Route;
  schreib: (pfad: string, f: (d: Record<string, unknown>, quelle: Quelle) => Promise<Antwort>) => Route;
}

export function jamRouten(o: JamRoutenOpt): Route[] {
  return [
    o.lies('/proj/jam', () => o.jam.lage()),
    o.schreib('/proj/jam/muster', (d, q) => o.jam.muster(d, q)),
    o.schreib('/proj/jam/ruhe', (d, q) => o.jam.ruhe(d, q)),
    o.schreib('/proj/jam/quelle', (d, q) => o.jam.quelle(d, q)),
    o.schreib('/proj/jam/szene', (d, q) => o.jam.szene(d, q)),
    o.schreib('/proj/jam/zurueck', (d, q) => o.jam.zurueck(d, q)),
    o.lies('/proj/jam/takes', () => o.jam.takes()),
    o.lies('/proj/jam/schritte', () => o.jam.schritte()),
    o.schreib('/proj/jam/produktion', (d, q) => o.jam.produktion(d, q)),
  ];
}
