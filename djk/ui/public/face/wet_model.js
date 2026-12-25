// The pure part of the measured echo and tail pictures (face/wet_picture.js): the columns of the level over time of the live tap, where the hits
// and repeats are, how fast each band of a tail falls, and the computed echoes drawn faintly behind the measured ones. Times are frames of the
// core at 48 kHz, levels dBFS.
export const RATE = 48000;
const FIELDS = 5;
const levelDb = (v) => v / 2 - 120;
export const levelOf = (c) => Math.max(c.pl, c.pr);

/** The columns of one chunk (GET /scope/samples env): [{end (frame of its own point), pl, pr, lo, mid, hi}]. */
export function decodeEnvelope({ w, hop, n, data }) {
  if (!n) return [];
  const raw = atob(data), out = [];
  for (let i = 0; i < n; i++) {
    const [pl, pr, lo, mid, hi] = Array.from({ length: FIELDS }, (_, k) => levelDb(raw.charCodeAt(i * FIELDS + k)));
    out.push({ end: w - (n - 1 - i) * hop, pl, pr, lo, mid, hi });
  }
  return out;
}

/** The last `keep` frames of one point. reference() names the tap slot whose clock the columns are shown on (null: their own): the two write
 *  counters of the core run side by side, so their distance, read at one moment, sets a second point on the clock of the first. */
export function createTimeline({ keep, reference = () => null }) {
  let cols = [];
  return {
    add(chunk) {
      const ref = reference();
      const shift = ref !== null && chunk.ring && chunk.slot !== undefined ? chunk.ring[chunk.slot] - chunk.ring[ref] : 0;
      const fresh = decodeEnvelope(chunk).map(({ end, ...c }) => ({ ...c, t: end - shift }));
      if (!fresh.length) return;
      const last = cols.at(-1)?.t;
      if (last !== undefined && fresh.at(-1).t < last - keep) cols = [];   // another clock: a new core or another point
      cols = cols.filter((c) => c.t < fresh[0].t - chunk.hop / 2);
      cols.push(...fresh);
      const from = cols.at(-1).t - keep;
      while (cols.length && cols[0].t <= from) cols.shift();
    },
    cols: () => cols,
    newest: () => cols.at(-1)?.t ?? null,
    clear() { cols = []; },
  };
}

const ONSET_FLOOR = -42, ONSET_RISE = 8, ONSET_GAP = 3840;   // dBFS, dB over the quietest of the 40 ms before, 80 ms between two
const BEFORE = 2160;                                         // frames: the four columns in front, with room for the shift of a second point
const SIDE_DB = 6;                                           // this much louder on one side names it

/** Where something starts: [{t, db (peak of its first 50 ms), side 'L' | 'R' | ''}]. */
export function onsets(cols, { floor = ONSET_FLOOR, rise = ONSET_RISE } = {}) {
  const out = [];
  for (let i = 1; i < cols.length; i++) {
    const v = levelOf(cols[i]);
    if (v < floor || (out.length && cols[i].t - out.at(-1).t < ONSET_GAP)) continue;
    let low = Infinity;
    for (let k = Math.max(0, i - 4); k < i; k++) if (cols[i].t - cols[k].t <= BEFORE) low = Math.min(low, levelOf(cols[k]));
    if (low === Infinity || v - low < rise) continue;   // nothing right in front of it (a hole): where it started is not known
    let pl = -120, pr = -120;
    for (let k = i; k < Math.min(cols.length, i + 5); k++) { pl = Math.max(pl, cols[k].pl); pr = Math.max(pr, cols[k].pr); }
    out.push({ t: cols[i].t, db: Math.max(pl, pr), side: pl - pr > SIDE_DB ? 'L' : pr - pl > SIDE_DB ? 'R' : '' });
  }
  return out;
}

/** The synced delay (graph fx-delay-sync): a dotted eighth, ping-pong, the left side first; knob 1 the feedback, knob 2 the level of the echoes. */
export const SYNC_DELAY = { beats: 0.75, fbMax: 0.9, levelMax: 2 };
const knob = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.5);
export const syncDelayEcho = (werte = {}) => ({ beats: SYNC_DELAY.beats, fb: SYNC_DELAY.fbMax * knob(werte?.k1), level: SYNC_DELAY.levelMax * knob(werte?.k2) });

/** The computed repeats of the measured input hits: [{t, db, side, beats (after its hit)}], down to `floor`. The damping of the delay is left out. */
export function echoGhosts(hits, { beats, fb, level }, { framesPerBeat, floor = -48, max = 16 }) {
  const out = [];
  for (const hit of hits) {
    for (let k = 1; k <= max; k++) {
      const gain = level * fb ** (k - 1), db = hit.db + 20 * Math.log10(gain);
      if (!(gain > 0) || db < floor) break;
      out.push({ t: hit.t + k * beats * framesPerBeat, db, side: k % 2 ? 'L' : 'R', beats: k * beats });
    }
  }
  return out;
}

const NEAR = 1440, SELF = 2880;   // 30 ms: the same moment as a computed echo; 60 ms: the hit itself coming through
const hundredth = (v) => Math.round(v * 100) / 100;

/** What a measured repeat is: {beats after its hit (measured), computed (a computed echo stands there)}; null for a hit itself or without a hit.
 *  Where computed echoes of several hits fall together, the loudest one names it: that is what the measured level is mostly made of.
 *  A time within one column of the level over time (10 ms) of an eighth of a beat is that eighth: the measurement is not finer. */
export function matchEcho(h, { ghosts, hits, framesPerBeat }) {
  const named = (beats) => { const eighth = Math.round(beats * 8) / 8; return Math.abs(beats - eighth) * framesPerBeat <= 480 ? eighth : hundredth(beats); };
  const near = ghosts.filter((x) => Math.abs(x.t - h.t) <= NEAR && (!x.side || !h.side || x.side === h.side));
  const g = near.reduce((a, b) => (a && a.db >= b.db ? a : b), null);
  if (g) return { beats: named(g.beats + (h.t - g.t) / framesPerBeat), computed: true };
  if (hits.some((x) => Math.abs(x.t - h.t) <= SELF)) return null;
  const last = hits.findLast((x) => h.t - x.t > SELF);
  return last ? { beats: named((h.t - last.t) / framesPerBeat), computed: false } : null;
}

/** Hits that come as a steady beat, a beat apart or closer: the repeats of one lie under and between the next ones, a name on a single peak would
 *  say nothing. A column of slack for the measurement (NEAR). */
export function crowded(hits, framesPerBeat) {
  if (hits.length < 3) return false;
  const gaps = hits.slice(1).map((h, i) => h.t - hits[i].t).sort((a, b) => a - b);
  return gaps[gaps.length >> 1] <= framesPerBeat + NEAR;
}

/** Frames between two columns from which on something is missing in between (a column is 480): a poll came later than the ring reaches back. */
export const HOLE = 720;

const BANDS = ['lo', 'mid', 'hi'];
const LOUD = 6, HEARD = -54, DROP = 20;

/** The newest fall of a tail: {t (the last column within 6 dB of the loudest), peak: {lo, mid, hi}, drop: {lo, mid, hi} seconds until the band
 *  stays 20 dB under its peak (null: not yet, or not known), gap: columns are missing before a band had fallen}. null while nothing loud is in the
 *  window. */
export function tailFall(cols) {
  let max = -120;
  for (const c of cols) max = Math.max(max, levelOf(c));
  if (max < HEARD) return null;
  const p = cols.findLastIndex((c) => levelOf(c) >= max - LOUD);
  const peak = {}, drop = {};
  let gap = false;
  for (const b of BANDS) {
    let top = -120;
    for (let i = Math.max(0, p - 20); i <= p; i++) top = Math.max(top, cols[i][b]);
    peak[b] = top;
    let run = 0;
    drop[b] = null;
    for (let i = p + 1; i < cols.length && top > HEARD; i++) {
      if (cols[i].t - cols[i - 1].t > HOLE) { gap = true; break; }   // when it fell is somewhere in the hole
      run = cols[i][b] < top - DROP ? run + 1 : 0;
      if (run === 5) { drop[b] = hundredth((cols[i - 4].t - cols[p].t) / RATE); break; }
    }
  }
  return { t: cols[p].t, peak, drop, gap };
}

const ECHO_GRAPHS = /^fx-(delay-sync|echo|echo-achtel|bandecho|multitap|taps)$/;
const TAIL_GRAPHS = /^fx-(hall-[a-z]+|federhall|federtank|feder-physik|fdn|shimmer|space)$/;
/** What a modular effect graph does to time: 'echo' (repeats), 'tail' (a reverb), null (neither). */
export const wetKind = (graph) => (typeof graph !== 'string' ? null : ECHO_GRAPHS.test(graph) ? 'echo' : TAIL_GRAPHS.test(graph) ? 'tail' : null);
