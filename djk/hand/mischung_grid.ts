// W25 F5: do the onsets of a stream lie on the bar grid? Pure functions of the `mischung` hand tool (per stream and per bar).
// Input: the onsets of a bar in ms after the bar start (GET /ohr/takte `einsatz_ms`, found in the 1 ms envelope ring) and the bar length in ms.
// Three grids are tried and the best fit wins: the 16th grid, the 16th grid with every second 16th late by the swing the stream shows, and the 8th-triplet grid.

export const RASTER_TOLERANZ_MS = 12;      // an onset this close to a grid position is on the grid
export const RASTER_MIN_EINSAETZE = 6;     // fewer onsets say nothing about a grid
export const RASTER_ANTEIL = 0.7;          // a share of the onsets on the grid below this is called off the grid
const SWING_MIN_MS = 6;                    // a constant offset of the odd 16ths below this is no swing
const SWING_STREUUNG_MS = 6;               // the odd 16ths of a swung stream scatter no more than this around their offset (median absolute deviation)

export type RasterArt = 'sixteenth' | 'swung_sixteenth' | 'eighth_triplet';
export interface TaktOrt { n: number; einsatz_ms?: number[] }
export interface RasterErgebnis { art: RasterArt; swing_ms?: number; einsaetze: number; anteil_auf_raster: number; median_ms: number; auf_dem_raster: boolean; urteil: string }
export interface RasterStrom { gesamt: RasterErgebnis | null; takte: (RasterErgebnis | null)[] }
interface Einsatz { pos: number; takt_ms: number }

const NAME: Record<RasterArt, string> = { sixteenth: '16th grid', swung_sixteenth: 'swung 16th grid', eighth_triplet: '8th-triplet grid' };
const mediane = (v: readonly number[]): number => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const rund = (x: number): number => Math.round(x * 10) / 10;

// signed distance of an onset to the nearest position of an even grid with `schritt` ms
const gleich = (pos: number, schritt: number): number => pos - Math.round(pos / schritt) * schritt;
// distance to the nearest position of the 16th grid whose odd positions lie `swing` ms late
function geschwungen(pos: number, schritt: number, swing: number): number {
  const j0 = Math.floor(pos / schritt);
  let best = Infinity;
  for (let j = j0 - 1; j <= j0 + 2; j++) best = Math.min(best, Math.abs(pos - (j * schritt + (j % 2 !== 0 ? swing : 0))));
  return best;
}

// The constant late offset of every second 16th, from the onsets whose nearest 16th is an odd one; undefined when the stream shows none.
export function swingVon(e: readonly Einsatz[], proTakt: number): number | undefined {
  const o: number[] = [];
  for (const x of e) { const schritt = x.takt_ms / (4 * proTakt); const j = Math.round(x.pos / schritt); if (j % 2 !== 0) o.push(x.pos - j * schritt); }
  if (o.length < 3) return undefined;
  const s = mediane(o), streu = mediane(o.map((d) => Math.abs(d - s)));
  const grenze = e[0].takt_ms / (4 * proTakt) / 2;
  return s >= SWING_MIN_MS && s <= grenze && streu <= SWING_STREUUNG_MS ? s : undefined;
}

function passung(e: readonly Einsatz[], art: RasterArt, proTakt: number, swing?: number): { abstaende: number[]; anteil: number } {
  const abstaende = e.map((x) => art === 'sixteenth' ? Math.abs(gleich(x.pos, x.takt_ms / (4 * proTakt)))
    : art === 'eighth_triplet' ? Math.abs(gleich(x.pos, x.takt_ms / (3 * proTakt)))
    : geschwungen(x.pos, x.takt_ms / (4 * proTakt), swing ?? 0));
  return { abstaende, anteil: abstaende.filter((d) => d <= RASTER_TOLERANZ_MS).length / abstaende.length };
}

// The onset detector of the envelope ring (ear.ts `oszi`) has a dead time of 50 ms and follows the level instead of pausing, so it dates straight 16ths up to 200 BPM
// (75 ms apart) within 2 ms of the hit (measured with synthetic envelopes and through the filter bank, tests/mischung_grid.test.mjs). Below RASTER_KLEINSTER_SCHRITT_MS
// (about 205 BPM in 4/4; the bar length of the ring is a whole number of ms, so 200 BPM needs a little room) a hit follows the one before too closely for the dates to
// mean anything, and no verdict is given rather than a false "off the grid".
export const RASTER_KLEINSTER_SCHRITT_MS = 73;
export const rasterBeurteilbar = (takt_ms: number, proTakt: number): boolean => takt_ms / (4 * proTakt) >= RASTER_KLEINSTER_SCHRITT_MS;

// What `grenzen` of the `mischung` answer says about the grid verdict (one line, English). Single source for the hand tool text.
export const RASTER_GRENZE_TEXT = 'the grid verdict (raster) reads the onsets the 1 ms envelope finds: the detector follows the level (a hit is found when it rises 6 dB over the quietest of the last 50 ms after the peak of the one before, 50 ms dead time) and dates an onset within 2 ms, so straight 16ths are judged up to 200 bpm in 4/4; above that (16th shorter than 73 ms) no verdict is given; a hit within 50 ms of an onset is part of it (a flam of 30 ms is one hit), and a hit on a tail that has not fallen 6 dB is not found (a long open hat or pad under the hits can hide them); a bar needs 6 onsets to be judged; it tries the 16th grid, the 16th grid with every second 16th late by the swing the stream shows, and the 8th-triplet grid and names the best fit; master, deck, pad and cue are not judged for the grid';

// Best fit of the three grids for these onsets; null below RASTER_MIN_EINSAETZE or when the 16th is shorter than RASTER_KLEINSTER_SCHRITT_MS. `swing` is the stream's swing (swingVon), if any.
export function rasterPassung(e: readonly Einsatz[], proTakt: number, swing?: number): RasterErgebnis | null {
  if (e.length < RASTER_MIN_EINSAETZE || !rasterBeurteilbar(e[0].takt_ms, proTakt)) return null;
  const kandidaten: RasterArt[] = swing !== undefined ? ['sixteenth', 'swung_sixteenth', 'eighth_triplet'] : ['sixteenth', 'eighth_triplet'];
  let beste: { art: RasterArt; abstaende: number[]; anteil: number } | null = null;
  for (const art of kandidaten) {
    const p = passung(e, art, proTakt, swing);
    if (beste === null || p.anteil > beste.anteil) beste = { art, ...p };
  }
  const b = beste!;
  const auf = b.anteil >= RASTER_ANTEIL;
  const median = rund(mediane(b.abstaende)), prozent = Math.round(b.anteil * 100);
  const mass = `${prozent} % of ${e.length} onsets within ${RASTER_TOLERANZ_MS} ms, median ${median} ms`;
  const swingText = b.art === 'swung_sixteenth' ? ` (every second 16th ${rund(swing!)} ms late)` : '';
  return { art: b.art, ...(b.art === 'swung_sixteenth' ? { swing_ms: rund(swing!) } : {}), einsaetze: e.length, anteil_auf_raster: Math.round(b.anteil * 100) / 100, median_ms: median, auf_dem_raster: auf,
    urteil: auf ? `on the ${NAME[b.art]}${swingText}: ${mass}` : `off the grid (best fit ${NAME[b.art]}${swingText}: ${mass})` };
}

// The grid check of one stream: per bar and over all bars together. Bars without `einsatz_ms` have no onsets; the bar length is `n` (records of 1 ms), else `bar_ms_ersatz`.
export function rasterStrom(takte: readonly TaktOrt[], proTakt: number, bar_ms_ersatz: number | null): RasterStrom {
  const pt = proTakt > 0 ? proTakt : 4;
  const je = takte.map((t) => {
    const takt_ms = t.n > 0 ? t.n : bar_ms_ersatz;
    return takt_ms !== null && takt_ms > 0 ? (t.einsatz_ms ?? []).map((pos) => ({ pos, takt_ms })) : [];
  });
  const alle = je.flat();
  const swing = alle.length > 0 ? swingVon(alle, pt) : undefined;
  return { gesamt: rasterPassung(alle, pt, swing), takte: je.map((e) => rasterPassung(e, pt, swing)) };
}
