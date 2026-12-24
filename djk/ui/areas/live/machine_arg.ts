// Argument checks shared by the routes of the groove machines (machine.ts): a wrong argument is a 400 `argument_ungueltig` / `argument_unbekannt`.
import { ProjFehler } from '../proj/session.ts';
import { LOOP_RASTER_BEATS, RB_PARAMETER, type Maschine, type MaschinenRaster, type Spur } from '../../project/model.ts';
import { artenVon } from '../../project/machine_kind.ts';
import { pultPlaceNumbers, pultPlaces, isPlace, playerOfPlace, pultPlayerPraefix } from '../../../contract/pult.ts';

export type PlatzNr = (typeof pultPlaceNumbers)[number];
/** A place number of the console (machines sit one per place, pult.json machines.per_place). */
export function isPlaceNumber(p: unknown): p is PlatzNr { return typeof p === 'number' && isPlace(p); }
/** The message of a wrong place argument, built from the place count (today 'platz: integer 1..4 expected'). */
export const PLACE_EXPECTED = `platz: integer 1..${pultPlaces} expected`;
/** The player path of the place's player (deck/<n>), null when the place has no player. */
export function playerPathOfPlace(platz: number): string | null { const p = playerOfPlace(platz); return p === null ? null : `${pultPlayerPraefix}/${p}`; }
export const RASTER_NAMEN: readonly string[] = [...Object.keys(LOOP_RASTER_BEATS), 'ende'];

export const ungueltig = (text: string): never => { throw new ProjFehler(400, 'argument_ungueltig', { text }); };
export function nurFelder(d: Record<string, unknown>, erlaubt: readonly string[]): void {
  for (const k of Object.keys(d)) if (!erlaubt.includes(k)) throw new ProjFehler(400, 'argument_unbekannt', { detail: k });
}
export function platzVon(d: Record<string, unknown>): PlatzNr {
  const p = d.platz;
  if (!isPlaceNumber(p)) return ungueltig(PLACE_EXPECTED);
  return p;
}
export function ganz(d: Record<string, unknown>, k: string, von: number, bis: number): number {
  const v = d[k];
  if (typeof v !== 'number' || !Number.isInteger(v) || v < von || v > bis) return ungueltig(`${k}: integer ${von}..${bis} expected`);
  return v;
}
export function rasterArg(x: unknown): MaschinenRaster {
  if (typeof x !== 'string' || !RASTER_NAMEN.includes(x)) return ungueltig(`raster: one of ${RASTER_NAMEN.join(' ')} expected`);
  return x as MaschinenRaster;
}
// `ersetzen`: the new machine takes the place of the one that sits there now, both in one undo step (absent = false)
export function ersetzenArg(d: Record<string, unknown>): boolean {
  if (d.ersetzen === undefined) return false;
  if (typeof d.ersetzen !== 'boolean') return ungueltig('ersetzen: true or false expected');
  return d.ersetzen;
}
// The knob of a machine track: an RB_PARAMETER name on an RB-338 track, k<n> (n 1..64) on a Cypher Modular track; answers the parameter index of the core.
export function knopfIndex(m: Maschine, s: Spur, name: unknown): number {
  const rb = artenVon(m, [s])[0] === 'rb', km = typeof name === 'string' ? /^k([1-9][0-9]?)$/.exec(name) : null;
  const param = rb ? (typeof name === 'string' ? RB_PARAMETER.indexOf(name as (typeof RB_PARAMETER)[number]) : -1) : km ? Number(km[1]) - 1 : -1;
  if (rb && param < 0) ungueltig(`param: one of ${RB_PARAMETER.join(' ')} expected on ${m.typ === 'frei' ? 'an RB-338 unit' : 'an rb338 machine'}`);
  if (!rb && (param < 0 || param > 63)) ungueltig(`param: k1..k64 expected on ${m.typ === 'frei' ? 'a Cypher Modular track' : `a ${m.typ} machine`}`);
  return param;
}
