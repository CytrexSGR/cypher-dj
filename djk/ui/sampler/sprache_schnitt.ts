// Sampler cut methods for speech (plan P3, 8E-4b): bounds at pauses, at words, at syllables. Pure functions over interleaved stereo float32 at 48 kHz;
// `schnitt.ts` registers them as the methods `pause` and `wort` and does the refusals.
import type { WortFrames } from './worte.ts';

const SR = 48000;
const FENSTER = 480;          // 10 ms RMS window
const HOP = 240;              // 5 ms hop
const MS = SR / 1000;
const MIN_STIMME_MS = 40;     // a voiced run shorter than this (a click) does not count
const VOR_MS = 20;            // a pause bound sits this far before the sound that ends the pause
const BODEN_DB = -70;
const MAX_GRENZEN = 63;       // 64 slices
const MIN_SCHEIBE = 4;
const SILBE_AB_MS = 300;      // a word longer than this may be split into syllables
const SILBE_TAL_DB = 6;       // a valley this far below both neighbouring peaks splits
const SILBE_ABSTAND_MS = 120; // between two splits (and from the ends of the word)

/** RMS level in dBFS of the mono mix over 10 ms windows, one per 5 ms hop; window k covers frames [k*240, k*240+480). */
export function hopPegel(daten: Float32Array, frames: number): Float64Array {
  const n = frames < FENSTER ? 0 : Math.floor((frames - FENSTER) / HOP) + 1;
  const quad = new Float64Array(frames + 1);   // running sum of squares of the mono mix
  for (let i = 0; i < frames; i++) { const m = (daten[2 * i] + daten[2 * i + 1]) / 2; quad[i + 1] = quad[i] + m * m; }
  const aus = new Float64Array(n);
  for (let k = 0; k < n; k++) aus[k] = 10 * Math.log10((quad[k * HOP + FENSTER] - quad[k * HOP]) / FENSTER + 1e-12);
  return aus;
}

/** Interior bounds at the pauses of the audio (plan §4 `pause`). Every unvoiced gap between voiced runs that lasts at least `pauseMs` gives one bound
 *  `min(20 ms, gap / 2)` before the end of the gap. Voiced = hop level above the 95th percentile level plus `schwelleDb` (floor -70 dBFS); a voiced run shorter than
 *  40 ms is a click and counts as unvoiced. More than 63 bounds keep the 63 longest gaps. Rising frame numbers, none when there is no pause. */
export function findePausen(daten: Float32Array, frames: number, pauseMs: number, schwelleDb: number): number[] {
  return findePausenLuecken(daten, frames, pauseMs, schwelleDb).map((x) => x.frame);
}

/** The pauses behind `findePausen`, with their extent (wave markers, Wave Editor extended): `von` is where the sound before the gap ends, `bis` where the next sound
 *  begins, `frame` the bound `findePausen` gives (`min(20 ms, gap / 2)` before `bis`). Same selection and cap of 63 gaps; rising frames. */
export function findePausenLuecken(daten: Float32Array, frames: number, pauseMs: number, schwelleDb: number): { von: number; bis: number; frame: number }[] {
  const db = hopPegel(daten, frames);
  const n = db.length;
  if (n === 0) return [];
  const sortiert = Float64Array.from(db).sort();
  const bezug = sortiert[Math.min(n - 1, Math.floor(0.95 * n))];
  const schwelle = Math.max(bezug + schwelleDb, BODEN_DB);
  const stimme = Array.from(db, (x) => x > schwelle);
  // runs of voiced hops; a run of m hops spans (m + 1) * 5 ms
  const laeufe: [number, number][] = [];
  for (let k = 0; k < n;) {
    if (!stimme[k]) { k++; continue; }
    let e = k;
    while (e + 1 < n && stimme[e + 1]) e++;
    if ((e - k + 2) * (HOP / MS) >= MIN_STIMME_MS) laeufe.push([k, e]);
    k = e + 1;
  }
  // the onset of a run lies in (start + 240, start + 480] of its first window, its end in [start, start + 240) of its last: the middles are the estimates
  const kandidaten: { von: number; bis: number; frame: number; luecke: number }[] = [];
  for (let i = 1; i < laeufe.length; i++) {
    const ende = laeufe[i - 1][1] * HOP + HOP / 2;
    const beginn = laeufe[i][0] * HOP + FENSTER - HOP / 2;
    const luecke = beginn - ende;
    if (luecke < pauseMs * MS) continue;
    const frame = Math.round(beginn - Math.min(VOR_MS * MS, luecke / 2));
    if (frame >= MIN_SCHEIBE && frame <= frames - MIN_SCHEIBE) kandidaten.push({ von: Math.round(ende), bis: Math.round(beginn), frame, luecke });
  }
  const behalten = kandidaten.length > MAX_GRENZEN ? [...kandidaten].sort((a, b) => b.luecke - a.luecke || a.frame - b.frame).slice(0, MAX_GRENZEN) : kandidaten;
  return behalten.map(({ von, bis, frame }) => ({ von, bis, frame })).sort((a, b) => a.frame - b.frame);
}

/** The frame in `[von, bis]` (a multiple of the hop plus 240: the centre of a window) whose level is lowest; the one nearest `nahe` among equals. */
function leisester(db: Float64Array, von: number, bis: number, nahe: number): number {
  const k0 = Math.max(0, Math.ceil((von - HOP) / HOP)), k1 = Math.min(db.length - 1, Math.floor((bis - HOP) / HOP));
  let bestK = -1;
  for (let k = k0; k <= k1; k++) {
    if (bestK < 0 || db[k] < db[bestK] - 1e-9 || (Math.abs(db[k] - db[bestK]) <= 1e-9 && Math.abs(k * HOP + HOP - nahe) < Math.abs(bestK * HOP + HOP - nahe))) bestK = k;
  }
  return bestK < 0 ? Math.round(nahe) : bestK * HOP + HOP;
}

/** Split points inside one word at envelope valleys (plan §4 `silbe`): a valley at least 6 dB below the peaks on both sides, at least 120 ms from the previous
 *  split and from the ends of the word. The envelope is the hop level smoothed over three hops. */
function silbenSchnitte(db: Float64Array, von: number, bis: number): { frame: number; tiefe: number }[] {
  if (bis - von <= SILBE_AB_MS * MS) return [];
  const k0 = Math.max(0, Math.ceil((von - HOP) / HOP)), k1 = Math.min(db.length - 1, Math.floor((bis - HOP) / HOP));
  if (k1 - k0 < 4) return [];
  const e: number[] = [];
  for (let k = k0; k <= k1; k++) {
    let s = 0, c = 0;
    for (let j = Math.max(k0, k - 1); j <= Math.min(k1, k + 1); j++) { s += db[j]; c++; }
    e.push(s / c);
  }
  // zig-zag with a hysteresis of 6 dB: a valley is confirmed when the level climbs 6 dB above its lowest point after having fallen 6 dB below the peak
  const taeler: { frame: number; tiefe: number }[] = [];
  let spitze = e[0], tal = Infinity, talI = -1, faellt = false;
  for (let i = 1; i < e.length; i++) {
    if (!faellt) {
      if (e[i] > spitze) spitze = e[i];
      else if (spitze - e[i] >= SILBE_TAL_DB) { faellt = true; tal = e[i]; talI = i; }
    } else {
      if (e[i] < tal) { tal = e[i]; talI = i; }
      if (e[i] - tal >= SILBE_TAL_DB) { taeler.push({ frame: (k0 + talI) * HOP + HOP, tiefe: spitze - tal }); faellt = false; spitze = e[i]; }
    }
  }
  const ab = SILBE_ABSTAND_MS * MS, schnitte: { frame: number; tiefe: number }[] = [];
  for (const t of taeler) {
    if (t.frame - (schnitte.length === 0 ? von : schnitte[schnitte.length - 1].frame) < ab || bis - t.frame < ab) continue;
    schnitte.push(t);
  }
  return schnitte;
}

export type WortGrenzen = { grenzen: number[]; scheibenText: string[] };

/** Interior bounds at the words of a transcript (plan §4 `wort`). `woerter` are in frames of the audio; words with `zweifel` are ignored. Each word after
 *  the first gets a bound `min(30 ms, gap / 2)` before its start, moved to the quietest hop in `[-40 ms, +20 ms]` around it, but not before the middle of the
 *  previous word. More than 63 bounds merge at the smallest gaps. `silbe` also splits words longer than 300 ms at their envelope valleys (the extra pieces
 *  carry "-" as text). `scheibenText[i]` is the text of slice i (slice 1 starts at 0). */
export function wortGrenzen(daten: Float32Array, frames: number, woerter: WortFrames[], einheit: 'wort' | 'silbe'): WortGrenzen {
  const w = woerter.filter((x) => !x.zweifel && x.von < frames).sort((a, b) => a.von - b.von);
  const db = hopPegel(daten, frames);
  const kandidaten: { frame: number; luecke: number; wort: number }[] = [];
  for (let i = 1; i < w.length; i++) {
    const luecke = Math.max(0, w[i].von - w[i - 1].bis);
    const nahe = w[i].von - Math.min(30 * MS, luecke / 2);
    const mitte = w[i - 1].von + (w[i - 1].bis - w[i - 1].von) / 2;
    const lo = Math.max(nahe - 40 * MS, mitte), hi = Math.min(nahe + 20 * MS, w[i].von - 1);
    const frame = lo > hi ? Math.round(Math.min(nahe, hi)) : leisester(db, lo, hi, nahe);
    kandidaten.push({ frame, luecke, wort: i });
  }
  const gueltig = kandidaten.filter((k, j) => k.frame >= MIN_SCHEIBE && k.frame <= frames - MIN_SCHEIBE && (j === 0 || k.frame - kandidaten[j - 1].frame >= MIN_SCHEIBE));
  const behalten = gueltig.length > MAX_GRENZEN ? [...gueltig].sort((a, b) => b.luecke - a.luecke || a.frame - b.frame).slice(0, MAX_GRENZEN) : gueltig;
  const stuecke: { frame: number; text?: string }[] = behalten.map((k) => ({ frame: k.frame }));
  if (einheit === 'silbe') {
    // the splits never displace a word bound: only the room the word bounds leave under the cap (63 bounds, 64 slices) is filled, deepest valleys first
    const silben: { frame: number; tiefe: number }[] = [];
    for (const x of w) silben.push(...silbenSchnitte(db, x.von, x.bis));
    const platz = Math.max(0, MAX_GRENZEN - stuecke.length);
    const rest = silben.length > platz ? [...silben].sort((a, b) => b.tiefe - a.tiefe || a.frame - b.frame).slice(0, platz) : silben;
    for (const s of rest) stuecke.push({ frame: s.frame, text: '-' });
  }
  stuecke.sort((a, b) => a.frame - b.frame);
  const grenzen: number[] = [];
  const markiert: boolean[] = [];   // a bound that only splits a word
  for (const s of stuecke) {
    if (s.frame - (grenzen.length === 0 ? 0 : grenzen[grenzen.length - 1]) < MIN_SCHEIBE || frames - s.frame < MIN_SCHEIBE) continue;
    grenzen.push(s.frame); markiert.push(s.text !== undefined);
  }
  // text of each slice: the words that start in it; a slice that only continues a word shows "-"
  const scheibenText: string[] = [];
  const alle = [0, ...grenzen, frames];
  for (let i = 0; i < alle.length - 1; i++) {
    const hier = w.filter((x) => x.von >= alle[i] && x.von < alle[i + 1]).map((x) => x.text);
    scheibenText.push(hier.length > 0 ? hier.join(' ') : (i > 0 && markiert[i - 1] ? '-' : ''));
  }
  return { grenzen, scheibenText };
}
