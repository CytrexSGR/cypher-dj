// Random and mutate of a machine cell (RAWLINE task 17): POST /maschine/zufall {platz, spur, slot, seed, modus, label?} and
// POST /maschine/mutiere {platz, spur, slot, seed, staerke?, label?}. One command each (maschine_zufall, maschine_mutiere), one undo step; the answer is
// the slim write answer of /maschine/noten.
import { MASCHINEN_ZELLEN } from '../../project/model.ts';
import { ProjFehler, type Antwort } from '../proj/session.ts';
import type { NotenHost, Quelle } from './machine_notes.ts';
import { platzVon } from './machine_arg.ts';

const ungueltig = (text: string): never => { throw new ProjFehler(400, 'argument_ungueltig', { text }); };
const ganz = (d: Record<string, unknown>, k: string, bis: number, von = 1): number => {
  const v = d[k];
  return typeof v !== 'number' || !Number.isInteger(v) || v < von || v > bis ? ungueltig(`${k}: integer ${von}..${bis} expected`) : v;
};

async function schreibe(d: Record<string, unknown>, host: NotenHost, quelle: Quelle, felder: string[], vorgabe: string, befehl: (id: string,
  slot: number) => Record<string, unknown>): Promise<Antwort> {
  for (const k of Object.keys(d)) if (!felder.includes(k)) throw new ProjFehler(400, 'argument_unbekannt', { detail: k });
  const platz = platzVon(d), spur = ganz(d, 'spur', MASCHINEN_ZELLEN), slot = ganz(d, 'slot', MASCHINEN_ZELLEN);
  if (d.label !== undefined && (typeof d.label !== 'string' || d.label.trim() === '' || d.label.length > 80)) ungueltig('label: text of 1 to 80 characters ' +
    'expected');
  host.ki(quelle);
  host.brauchLive();
  return host.schreibe(platz, quelle, typeof d.label === 'string' ? d.label : vorgabe, (p) => {
    const e = host.maschineDa(p, platz);
    if (spur > e.spuren.length) return ungueltig(`spur: this machine has ${e.spuren.length} track(s)`);
    return [befehl(e.spuren[spur - 1].id, slot)];
  }, true);
}

export function zufallRoute(d: Record<string, unknown>, host: NotenHost, quelle: Quelle): Promise<Antwort> {
  return schreibe(d, host, quelle, ['platz', 'spur', 'slot', 'seed', 'modus', 'label'], 'Random pattern',
    (id, slot) => ({ befehl: 'maschine_zufall', spur_id: id, slot, seed: d.seed, modus: d.modus }));
}

export function mutiereRoute(d: Record<string, unknown>, host: NotenHost, quelle: Quelle): Promise<Antwort> {
  return schreibe(d, host, quelle, ['platz', 'spur', 'slot', 'seed', 'staerke', 'label'], 'Mutate pattern',
    (id, slot) => ({ befehl: 'maschine_mutiere', spur_id: id, slot, seed: d.seed, ...(d.staerke === undefined ? {} : { staerke: d.staerke }) }));
}
