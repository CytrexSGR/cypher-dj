// Copy, paste and clear of machine patterns (groovebox housing plan 2, task 9): POST /maschine/muster {platz, aktion, muster, nach?, spur?, nach_spur?}.
// One write (a list of cell writes from project/machine_pattern.ts), one undo step; a request that changes nothing answers 200 without a write.
// A clear keeps the cell, so it never stops a playing unit.
import { BefehlFehler } from '../../project/commands_helpers.ts';
import { musterBefehle, type MusterAuftrag } from '../../project/machine_pattern.ts';
import { ProjFehler, type Antwort } from '../proj/session.ts';
import type { NotenHost, PlatzNr, Quelle } from './machine_notes.ts';
import { isPlaceNumber, PLACE_EXPECTED } from './machine_arg.ts';

const FELDER = ['platz', 'aktion', 'muster', 'nach', 'spur', 'nach_spur'];

export async function musterRoute(d: Record<string, unknown>, host: NotenHost, quelle: Quelle): Promise<Antwort> {
  for (const k of Object.keys(d)) if (!FELDER.includes(k)) throw new ProjFehler(400, 'argument_unbekannt', { detail: k });
  const platz = d.platz;
  if (!isPlaceNumber(platz)) throw new ProjFehler(400, 'argument_ungueltig', { text: PLACE_EXPECTED });
  if (d.aktion !== 'kopieren' && d.aktion !== 'leeren') throw new ProjFehler(400, 'argument_ungueltig', { text: "aktion: 'kopieren' or 'leeren' expected" });
  const a = d as unknown as MusterAuftrag;
  host.ki(quelle);
  host.brauchLive();
  const label = a.aktion === 'kopieren' ? `Copy pattern ${String(a.muster)} to ${String(a.nach)}` : `Clear pattern ${String(a.muster)}`;
  return host.schreibe(platz as PlatzNr, quelle, label, (p) => {
    host.maschineDa(p, platz as PlatzNr);
    try { return musterBefehle(p, platz, a); } catch (e) {
      if (e instanceof BefehlFehler) throw new ProjFehler(400, e.grund, { text: e.detail || e.grund });
      throw e;
    }
  }, true);
}
