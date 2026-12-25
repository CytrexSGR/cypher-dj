// The pure part of the measured echo and tail pictures (face/wet_model.js): columns from the level over time of the live tap, where the hits and
// repeats are, how fast each band of a tail falls, and the computed echoes behind them (pinned to the graph file of the synced delay).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { envelopeColumns } from '../project/tap_envelope.ts';
import { decodeEnvelope, createTimeline, onsets, echoGhosts, matchEcho, tailFall, syncDelayEcho, wetKind, SYNC_DELAY } from '../public/face/wet_model.js';

const MODULAR = new URL('../../instruments/modular_dsp/', import.meta.url);
const RATE = 48000;
const chunkOf = (l, r, w, cursor = 0, slot, ring) => ({ ...envelopeColumns(l, r, w, cursor), slot, ring });
const col = (t, pl, pr = pl, lo = pl, mid = pl, hi = pl) => ({ t, pl, pr, lo, mid, hi });
const quiet = (n) => Array.from({ length: n }, (_, i) => col((i + 1) * 480, -120));

test('the columns of a chunk carry the frame they end at', () => {
  const x = Float32Array.from({ length: 2400 }, () => 0.5);
  const c = decodeEnvelope(chunkOf(x, x, 4800));
  assert.equal(c.length, 5);
  assert.deepEqual(c.map((v) => v.end), [2880, 3360, 3840, 4320, 4800]);
  assert.ok(Math.abs(c.at(-1).pl + 6) < 0.6);
  assert.deepEqual(decodeEnvelope({ w: 0, hop: 480, n: 0, data: '' }), []);
});

test('a timeline keeps a window, drops doubles and sets a second point on the clock of the first', () => {
  const x = new Float32Array(2400).fill(0.5);
  const t = createTimeline({ keep: 2400 });
  t.add(chunkOf(x, x, 2400));
  t.add(chunkOf(x, x, 4800, 2400));
  assert.equal(t.newest(), 4800);
  assert.ok(t.cols().length <= 6 && t.cols()[0].t >= 4800 - 2400);
  // the second point writes its own counter; both counters were read at one moment, their distance is the shift
  const out = createTimeline({ keep: 48000, reference: () => 0 });
  out.add(chunkOf(x, x, 90000, 87600, 1, [10000, 90000]));
  assert.equal(out.newest(), 89760 - 80000, 'the last whole column, 80000 frames earlier on the clock of point 0');
  const alone = createTimeline({ keep: 48000, reference: () => null });
  alone.add(chunkOf(x, x, 90000, 87600, 1, [10000, 90000]));
  assert.equal(alone.newest(), 89760);
  out.clear();
  assert.equal(out.newest(), null);
});

test('onsets: a rise out of quiet, with its peak and side; the tail of a hit is not another one', () => {
  const cols = quiet(100);
  const at = (i, pl, pr) => { cols[i] = col(cols[i].t, pl, pr); };
  at(10, -8, -8); at(11, -6, -6); for (let i = 12; i < 30; i++) at(i, -6 - (i - 11) * 2, -6 - (i - 11) * 2);
  at(50, -14, -60); at(70, -60, -18);
  const o = onsets(cols);
  assert.deepEqual(o.map((h) => [h.t, h.db, h.side]), [[11 * 480, -6, ''], [51 * 480, -14, 'L'], [71 * 480, -18, 'R']]);
  assert.deepEqual(onsets(quiet(20)), []);
});

test('onsets: what is loud right after a hole in the columns started somewhere in it and names no time', () => {
  const cols = quiet(100);
  for (let i = 40; i < 50; i++) cols[i] = col(cols[i].t, -6);
  cols.splice(20, 20);   // the columns in front of the loud ones never arrived
  assert.deepEqual(onsets(cols), []);
});

test('the computed echoes of the synced delay follow its graph file: dotted eighth, ping-pong, feedback and level knobs', () => {
  const graph = JSON.parse(fs.readFileSync(new URL('demos/fx-delay-sync.json', MODULAR), 'utf8'));
  const node = (id) => graph.knoten.find((k) => k.id === id);
  assert.equal(node('echo').takt, SYNC_DELAY.beats);
  assert.equal(node('echo').pingpong, 1);
  assert.deepEqual([node('k_fb').nr, node('k_fb').max, node('k_lvl').nr, node('k_lvl').max], [1, SYNC_DELAY.fbMax, 2, SYNC_DELAY.levelMax]);
  const e = syncDelayEcho({ k1: 0.3889, k2: 0.5 });
  assert.deepEqual([e.beats, Math.round(e.fb * 100), e.level], [0.75, 35, 1]);
  const g = echoGhosts([{ t: 1000, db: -6, side: '' }], e, { framesPerBeat: 24000, floor: -48 });
  assert.deepEqual(g.map((x) => [x.t, Math.round(x.db), x.side, x.beats]), [[19000, -6, 'L', 0.75], [37000, -15, 'R', 1.5], [55000, -24, 'L', 2.25], [73000, -33, 'R', 3],
    [91000, -42, 'L', 3.75]]);
  assert.deepEqual(echoGhosts([{ t: 0, db: -6, side: '' }], syncDelayEcho({ k1: 0.5, k2: 0 }), { framesPerBeat: 24000 }), []);
});

test('a measured repeat is matched to the computed one near it on the same side; without one it says the time since the last hit', () => {
  const ghosts = [{ t: 19000, db: -6, side: 'L', beats: 0.75 }, { t: 37000, db: -15, side: 'R', beats: 1.5 }];
  const hits = [{ t: 1000, db: -6, side: '' }];
  const fpb = 24000;
  assert.deepEqual(matchEcho({ t: 19400, db: -7, side: 'L' }, { ghosts, hits, framesPerBeat: fpb }), { beats: 0.75, computed: true }, 'within a column');
  assert.deepEqual(matchEcho({ t: 19720, db: -7, side: 'L' }, { ghosts, hits, framesPerBeat: fpb }), { beats: 0.78, computed: true }, 'off the grid stays off');
  assert.deepEqual(matchEcho({ t: 37000, db: -16, side: 'L' }, { ghosts, hits, framesPerBeat: fpb }), { beats: 1.5, computed: false });
  assert.deepEqual(matchEcho({ t: 13000, db: -16, side: '' }, { ghosts: [], hits, framesPerBeat: fpb }), { beats: 0.5, computed: false });
  assert.equal(matchEcho({ t: 1400, db: -6, side: '' }, { ghosts, hits, framesPerBeat: fpb }), null, 'the hit itself coming through');
  assert.equal(matchEcho({ t: 19000, db: -6, side: 'L' }, { ghosts: [], hits: [], framesPerBeat: fpb }), null);
});

test('where the computed echoes of several hits fall together, the loudest of them names the repeat', () => {
  // a dense beat: the third repeat of an earlier hit and the first of a later one at the same moment
  const ghosts = [{ t: 55000, db: -24, side: 'L', beats: 2.25 }, { t: 55000, db: -8, side: 'L', beats: 0.75 }];
  assert.deepEqual(matchEcho({ t: 55000, db: -10, side: 'L' }, { ghosts, hits: [], framesPerBeat: 24000 }), { beats: 0.75, computed: true });
});

test('the fall of a tail: from the last loud moment, how long each band takes to stay 20 dB under its peak', () => {
  const cols = quiet(400).map((c, i) => {
    if (i < 20) return col(c.t, -90);
    const s = (i - 20) * 0.01;
    return col(c.t, -6 - 40 * s, -6 - 40 * s, -8 - 20 * s, -8 - 40 * s, -12 - 80 * s);
  });
  const f = tailFall(cols);
  assert.equal(f.t, cols[35].t, 'the last column within 6 dB of the loudest');
  assert.ok(f.drop.lo > f.drop.mid && f.drop.mid > f.drop.hi, JSON.stringify(f.drop));
  assert.ok(Math.abs(f.drop.mid - 0.36) < 0.05, `${f.drop.mid}`);
  assert.equal(tailFall(quiet(100)), null);
  assert.deepEqual(tailFall(cols.slice(0, 30)).drop, { lo: null, mid: null, hi: null }, 'still ringing');
  assert.equal(f.gap, false);
});

test('a fall with columns missing in it has no time: the hole is not the tail', () => {
  const cols = quiet(400).map((c, i) => {
    if (i < 20) return col(c.t, -90);
    const s = (i - 20) * 0.01;
    return col(c.t, -6 - 40 * s);
  });
  // 1.4 s missing right behind the last loud column: what arrives afterwards is long quiet
  const holed = tailFall([...cols.slice(0, 37), ...cols.slice(177)]);
  assert.deepEqual(holed.drop, { lo: null, mid: null, hi: null });
  assert.equal(holed.gap, true);
  // a hole behind the fall takes nothing from it
  const later = tailFall([...cols.slice(0, 100), ...cols.slice(240)]);
  assert.ok(Math.abs(later.drop.mid - 0.36) < 0.2 && later.drop.mid === tailFall(cols).drop.mid, JSON.stringify(later));
  assert.equal(later.gap, false);
});

test('which graphs echo and which leave a tail: every name is a graph of the shipped list', () => {
  const names = fs.readdirSync(new URL('paneele/', MODULAR)).filter((f) => f.startsWith('fx-')).map((f) => f.replace(/\.json$/, ''));
  const echo = names.filter((n) => wetKind(n) === 'echo').sort(), tail = names.filter((n) => wetKind(n) === 'tail').sort();
  assert.deepEqual(echo, ['fx-bandecho', 'fx-delay-sync', 'fx-echo', 'fx-echo-achtel', 'fx-multitap', 'fx-taps']);
  assert.deepEqual(tail, ['fx-fdn', 'fx-feder-physik', 'fx-federhall', 'fx-federtank', 'fx-hall-schimmer', 'fx-hall-stereoraum', 'fx-hall-typen', 'fx-hall-weit',
    'fx-hall-zerr', 'fx-shimmer', 'fx-space']);
  assert.equal(wetKind('fx-eq4'), null);
  assert.equal(wetKind(undefined), null);
});
