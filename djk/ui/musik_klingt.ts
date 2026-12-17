// "Music sounds" (settings plan task 7, decision D11, spec section 5): one definition, used by the settings service and the building blocks.
// Pure: the Oberflaeche builds the witness (areas/live/instrument_host.ts klangZeuge) and this function judges it.
export interface KlangZeuge {
  decksOderArr: boolean;               // musikLaeuft(): an open deck runs or the arrangement plays or counts in
  stromSpielt: boolean;                // a Strudel stream plays (the stream book of areas/live/gewissen.ts)
  seqSpielt: boolean;                  // a SEQ deck plays
  masterSpitzeDb2s: number | null;     // highest master peak of the last KLANG_FENSTER_MS in dBFS, null without a reading
}
export const KLANG_SCHWELLE_DB = -60;
export const KLANG_FENSTER_MS = 2000;

export function musikKlingt(z: KlangZeuge): boolean {
  return z.decksOderArr || z.stromSpielt || z.seqSpielt
    || (z.masterSpitzeDb2s !== null && Number.isFinite(z.masterSpitzeDb2s) && z.masterSpitzeDb2s > KLANG_SCHWELLE_DB);
}
