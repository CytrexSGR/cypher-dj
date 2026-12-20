// Argument checks shared by the routes of the groove machines (machine.ts): a wrong argument is a 400 `argument_ungueltig` / `argument_unbekannt`.
import { ProjFehler } from '../proj/session.ts';
import { LOOP_RASTER_BEATS, type MaschinenRaster } from '../../project/model.ts';

export type PlatzNr = 1 | 2 | 3 | 4;
export const RASTER_NAMEN: readonly string[] = [...Object.keys(LOOP_RASTER_BEATS), 'ende'];

export const ungueltig = (text: string): never => { throw new ProjFehler(400, 'argument_ungueltig', { text }); };
export function nurFelder(d: Record<string, unknown>, erlaubt: readonly string[]): void {
  for (const k of Object.keys(d)) if (!erlaubt.includes(k)) throw new ProjFehler(400, 'argument_unbekannt', { detail: k });
}
export function platzVon(d: Record<string, unknown>): PlatzNr {
  const p = d.platz;
  if (p !== 1 && p !== 2 && p !== 3 && p !== 4) return ungueltig('platz: integer 1..4 expected');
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
