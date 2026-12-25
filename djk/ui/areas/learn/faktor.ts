// The encoders of a controller place (INTERFACES 7.2 "endlos" and "faktor"). Two settings, both per place:
//  - endlos: the catalogue model says its knobs are endless encoders that send absolute CCs without end stops (catalog.ts `endlos`, Launch Control 3). The kern then
//    reads their CCs as steps (+-1/127 of the range per detent, wherever the value stands) instead of the scaled takeover of an absolute fader.
//  - faktor: the sensitivity of those steps (0.25..8), the user's value on the place (geraete.json `encoder_faktor`), default 1. Written only when it is not 1.
// Both go onto exactly those entries the core accepts them on: a CC "absolut" at a continuous core row, whose source is a knob of the model (a model without a layout:
// every CC). A non-endless device (Launchkey) gets no "endlos"; its knobs get a "faktor" only when the user set one on the place. The core is generic; the choice of
// device lives here.
import { KATALOG } from '../controller/catalog.ts';
import { reglerInfo } from '../../../conductor/src/controls_info.ts';
import { rackLernziel } from '../rack/lernziel.ts';
import { encoderFaktorEigen, controllerPlaetze, type Konfig } from '../devices/store.ts';
import { zielArt } from './targets.ts';
import type { EncoderFelder, Eintrag } from './store.ts';

/** The catalogue model of a place (the catalogue's MIDI port name part occurs in the port), or undefined. */
function modellVon(k: Konfig, platz: number) {
  const port = controllerPlaetze(k).find((c) => c.platz === platz)?.port;
  return port === undefined ? undefined : KATALOG.find((g) => g.weg === 'lernen' && g.midi !== null && port.includes(g.midi));
}

/** The sensitivity of a place: the user's value, else 1. */
export function platzFaktor(k: Konfig, platz: number): number { return encoderFaktorEigen(k, platz) ?? 1; }
/** Are the knobs of the place endless encoders (by its catalogue model)? */
export function platzEndlos(k: Konfig, platz: number): boolean { return modellVon(k, platz)?.endlos === true; }

/** Can the core take "endlos" / "faktor" on an entry driving this target? Only a continuous core row (not a switch or step list, not a stream alias, not a page target). */
// A graph knob of a stream by its alias (erz/<n>/bk/<k>, what the follow writes) counts: the core skips the alias entry before it reads any field, and the
// resolved copy (<name>.aufgeloest.json, pult_map.ts) keeps the fields on the stream row it resolves to (strom/<n>/bk/<k>, continuous).
const ERZ_BK = /^erz\/\d+\/bk\/\d+$/;
export function faktorZiel(pfad: string): boolean {
  if (ERZ_BK.test(pfad)) return true;
  // every `modul/` and `aufnahme/` target is run by the page server, not by the core
  if (zielArt(pfad) !== 'regler' || pfad.startsWith('erz/') || pfad.startsWith('modul/') || pfad.startsWith('aufnahme/') || rackLernziel(pfad)) return false;
  const i = reglerInfo(pfad);
  return i === null || (i.einheit !== 'schalter' && i.einheit !== 'stufe');
}

/** For one place: the function that gives an entry its encoder fields ({} = none). Reads the configuration once. */
export function faktorFuerPlatz(k: Konfig, platz: number): (e: Eintrag) => EncoderFelder {
  const f = platzFaktor(k, platz), endlos = platzEndlos(k, platz);
  if (f === 1 && !endlos) return () => ({});
  const knoepfe = modellVon(k, platz)?.regler?.filter((r) => r.art === 'knob' && r.typ === 'cc');
  const nummern = knoepfe && knoepfe.length > 0 ? new Set(knoepfe.map((r) => r.nr)) : null;
  return (e) => {
    const n = e.nachricht as { typ?: unknown; nr?: unknown } | undefined;
    if (e.art !== 'absolut' || e.ziele !== undefined || typeof e.ziel !== 'string' || !n || n.typ !== 'cc' || typeof n.nr !== 'number') return {};
    if (nummern && !nummern.has(n.nr)) return {};
    if (!faktorZiel(e.ziel)) return {};
    return { ...(endlos ? { endlos: true as const } : {}), ...(f !== 1 ? { faktor: f } : {}) };
  };
}
