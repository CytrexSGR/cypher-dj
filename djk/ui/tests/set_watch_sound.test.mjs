// The sound check of the set watch, the pure part: kick against bass in the sub band and the stereo width, from one measurement per bar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SoundBook, soundSources, deadSide, runningKick } from '../areas/live/set_watch_sound.ts';
import { SetWatchRun } from '../areas/live/set_watch_run.ts';
import { setWatchStudio } from '../areas/live/set_watch_studio.ts';
import { SOUND_LINES } from '../areas/live/set_watch.ts';

const take = (subDb, rms = -12) => ({ takt: 1, n: 1600, spitze_db: -6, rms_db: rms, baender_db: [subDb, -30, -40, -40, -50, -60], einsaetze: 4, praesenz_rel_db: -40, praesenz_rel_spitze_db: -30 });
const pair = (kickDb, bassDb, rms) => ({ kick: { name: 'bd on stream 1', take: take(kickDb) }, bass: { name: 'fm (stream 2)', take: take(bassDb, rms) }, faders: 'stream and strip faders' });
function book(low, width, bars) {
  const b = new SoundBook();
  for (let bar = 1; bar <= bars; bar++) b.add({ bar, ms: bar * 1600, low, width });
  return b.report();
}
const wide = { correlation: 0.6, on: 'master' };

test('a loud kick over a weak bass is said with the number; equal ones are not', () => {
  const loud = book(pair(-8, -26), wide, 4).low_end;
  assert.deepEqual([loud.measured, loud.kick_minus_bass_db, loud.leads], [true, 18, 'bd on stream 1']);
  assert.match(loud.advice, /^the bass sits 18\.0 dB under the kick below 90 Hz \(line 12\)/);
  const equal = book(pair(-12, -12), wide, 4).low_end;
  assert.deepEqual([equal.measured, equal.kick_minus_bass_db, equal.leads, 'advice' in equal], [true, 0, 'neither', false]);
  assert.match(book(pair(-28, -12), wide, 4).low_end.advice, /16\.0 dB over the kick/);
  assert.equal('advice' in book(pair(-10, -22), wide, 4).low_end, false, 'on the line is not over it');
});

test('a silent bass, too few bars or a missing voice is not measured, with the reason', () => {
  const silent = book(pair(-8, -200, -200), wide, 20).low_end;
  assert.deepEqual(silent, { measured: false, why: 'fm (stream 2) is silent in the ring' });
  assert.equal(book(pair(-8, -12), wide, SOUND_LINES.min_bars - 1).low_end.why, 'only 3 of 4 bars with kick and bass so far');
  assert.deepEqual(book({ why: 'no kick is playing' }, { why: 'master and cue are silent' }, 8).width, { measured: false, why: 'master and cue are silent' });
  assert.equal(new SoundBook().report().low_end.measured, false);
});

test('almost mono is said of sixteen bars, wide is not, falling apart is said early', () => {
  const mono = book({ why: 'x' }, { correlation: 0.99, on: 'master' }, 16).width;
  assert.deepEqual([mono.measured, mono.correlation, mono.bars], [true, 0.99, 16]);
  assert.match(mono.advice, /almost mono/);
  const early = book({ why: 'x' }, { correlation: 0.99, on: 'master' }, 8).width;
  assert.deepEqual(early, { measured: false, why: 'only 8 of 16 bars so far', correlation: 0.99 });
  assert.equal('advice' in book({ why: 'x' }, wide, 16).width, false);
  assert.match(book({ why: 'x' }, { correlation: 0.05, on: 'cue' }, 4).width.advice, /falls apart in mono/);
});

test('the last bars that sounded count: a break keeps them with their age, ten silent minutes drop them', () => {
  const b = new SoundBook();
  for (let bar = 1; bar <= 16; bar++) b.add({ bar, ms: bar * 1600, low: pair(-8, -26), width: wide });
  b.add({ bar: 17, ms: 17 * 1600, low: { why: 'no kick is playing' }, width: { why: 'master and cue are silent' } });
  assert.deepEqual([b.report().low_end.bars, b.report().low_end.bars_ago, b.report().width.bars_ago], [16, 1, 1]);
  b.add({ bar: 500, ms: 17 * 1600 + 11 * 60_000, low: { why: 'no kick is playing' }, width: { why: 'master and cue are silent' } });
  assert.deepEqual(b.report().low_end, { measured: false, why: 'no kick is playing' });
});

test('kick and bass are found among the voices; a missing or channel-less one says why', () => {
  const v = (id, role) => ({ id, name: id, role, count: 1, steps: null, tones: [] });
  assert.deepEqual(soundSources([v('stream 1/bd', 'kick'), v('stream 2', 'bass')]), { kick: { name: 'stream 1/bd', strom: 1 }, bass: { name: 'stream 2', strom: 2 } });
  assert.deepEqual(soundSources([{ ...v('machine 3', 'drum'), lowKick: true }, v('stream 2', 'bass')]).kick, { name: 'machine 3', place: 3 });
  assert.match(soundSources([v('machine 3', 'drum'), v('stream 2', 'bass')]).why, /no kick/, 'hats and percussion only');
  assert.match(soundSources([v('stream 2', 'bass')]).why, /no kick/);
  assert.match(soundSources([v('stream 1/bd', 'kick')]).why, /no bass part/);
  assert.match(soundSources([]).why, /nothing is playing/);
});

// ---- the real SetWatchRun over a fake studio, master closed (the streams run, the machine sits on place 6) ----
const heard = (o = {}) => {
  const regler = o.regler ?? { 'deck/1/fader': 0 };
  const playing = o.playing ?? [1, 2];
  let beat = 3.2;
  const studio = {
    clock: () => ({ beat, bpm: 150 }),
    proTakt: () => 4,
    view: () => ({ levels: Object.fromEntries(playing.map((n) => [`strom/${n}`, { max_db: -8 }])), regler, decks: {}, containerArt: [],
      project: o.machine ? { live: true, plaetze: [...Array(5).fill({ typ: 'leer' }), { typ: 'maschine' }], gruppen: [], spuren: [] } : null,
      loopCells: () => [], streamLabel: () => null }),
    stream: (n) => ({ text: 'x', label: n === 1 ? 'kick' : 'bass', kit: false, graph: null, role: n === 1 ? 'geruest' : 'bass', anker: 0, versatz: 0, lane: [] }),
    machineTracks: () => 2,
    machineKick: () => o.machine === 'kick',
    filterRow: () => null,
    evaluate: async () => ({ fehler: 'not evaluated' }),   // the voice then goes by its name
    scene: () => null,
    roleOf: () => 'figur',
    ringBar: (channel) => ({ take: take(channel.startsWith('erz/') ? -20 : -63) }),
    correlation: () => ({ correlation: 0.6, on: 'cue' }),
    trackRows: (n) => ({ fader: 0, trim: 0, mute: false, ...(o.rows?.[n] ?? {}) }),
    stripOfStream: () => 'deck/1',
  };
  const run = new SetWatchRun(studio, () => beat * 400);
  return { playing, run, async bars(n) { for (let i = 0; i < n; i++) { run.tick(); await new Promise((r) => setImmediate(r)); run.tick(); beat += 4; } return run.soundReport(); } };
};

test('a machine without a running kick track is not the kick: the break says so, and the kick coming back is measured at once', async () => {
  const s = heard({ machine: 'hats' });
  assert.equal((await s.bars(8)).low_end.kick_minus_bass_db, 0);
  s.playing.splice(0, 1);   // the stream kick drops out, the hats run on
  const out = (await s.bars(4)).low_end;
  assert.deepEqual([out.kick, out.kick_minus_bass_db, 'advice' in out, out.not_now], ['kick (stream 1)', 0, false, 'no kick is playing']);
  s.playing.unshift(1);
  const back = (await s.bars(1)).low_end;
  assert.deepEqual([back.measured, back.bars, back.bars_ago, 'not_now' in back], [true, 9, 0, false], JSON.stringify(back));
  const k = heard({ machine: 'kick', playing: [2] });
  assert.equal((await k.bars(8)).low_end.kick, 'the machine on place 6', 'a machine with a kick track is one');
});

test('trim of the stream and of its place strip is in the difference, a muted stream is not measured', async () => {
  const trimmed = (await heard({ rows: { 2: { trim: -24 } } }).bars(8)).low_end;
  assert.equal(trimmed.kick_minus_bass_db, 24, JSON.stringify(trimmed));
  const strip = heard({ regler: { 'deck/1/trim': -6, 'deck/1/fader': 0 } });
  const same = (await strip.bars(8)).low_end;
  assert.equal(same.kick_minus_bass_db, 0);   // one strip for both: it cancels
  const muted = (await heard({ rows: { 2: { mute: true } } }).bars(8)).low_end;
  assert.deepEqual(muted, { measured: false, why: 'bass (stream 2) is muted' });
});

test('a bass that stays unmeasurable is not reported as the old values: the reason at once, not measured after the longest break', () => {
  const b = new SoundBook();
  const add = (bar, low, width = wide) => b.add({ bar, ms: bar * 1600, low, width });
  for (let bar = 1; bar <= 16; bar++) add(bar, pair(-8, -10));
  const gone = { why: 'no bass part is playing' };
  add(17, gone, { why: 'master and cue are silent' });
  assert.deepEqual([b.report().low_end.measured, b.report().low_end.not_now, b.report().width.not_now], [true, 'no bass part is playing', 'master and cue are silent']);
  for (let bar = 18; bar <= 16 + SOUND_LINES.stale_bars; bar++) add(bar, gone);
  assert.equal(b.report().low_end.measured, true);
  add(17 + SOUND_LINES.stale_bars, gone);
  assert.deepEqual(b.report().low_end, { measured: false, why: `no bass part is playing (last measured ${SOUND_LINES.stale_bars + 1} bars ago)` });
});

test('a dead channel is named as such, never as falling apart in mono', () => {
  const sig = (l, r) => Float32Array.from({ length: 2 * 48000 }, (_, i) => (i % 2 ? r : l) * Math.sin(2 * Math.PI * 220 * (i >> 1) / 48000));
  assert.deepEqual([deadSide(sig(0.3, 0)), deadSide(sig(0, 0.3)), deadSide(sig(0.3, 0.3)), deadSide(sig(0.3, 0.03)), deadSide(sig(0, 0))], ['right', 'left', null, null, null]);
  const b = new SoundBook();
  for (let bar = 1; bar <= 16; bar++) b.add({ bar, ms: bar * 1600, low: { why: 'x' }, width: wide });
  b.add({ bar: 17, ms: 17 * 1600, low: { why: 'x' }, width: { why: 'the right channel of the master is silent', dead: true } });
  assert.deepEqual(b.report().width, { measured: false, why: 'the right channel of the master is silent' });
});

test('the kick of a machine: a running, open kick track or a kick note in a drum kit; hats and percussion are none', () => {
  const cell = (...tones) => ({ noten: tones.map((ton, i) => ({ ton, beat: i, vel: 100 })) });
  const track = (graph, c, extra = {}) => ({ nr: 3, name: graph, mute: false, fader_db: 0, geraet: { art: 'intern', name: 'bk', graph }, mzellen: [c], ...extra });
  const m = { typ: 'mc8' };
  const hats = [track('hat-closed', cell(36)), track('drums-909', cell(42, 46))];
  assert.equal(runningKick(m, hats, [1, 1], {}), false);
  assert.equal(runningKick(m, [track('kick-909', cell(60))], [1], {}), true);
  assert.equal(runningKick(m, [track('drums-909', cell(36, 42))], [1], {}), true);
  assert.equal(runningKick(m, [track('kick-909', cell(60))], [null], {}), false, 'stopped');
  assert.equal(runningKick(m, [track('kick-909', cell(60), { mute: true })], [1], {}), false);
  assert.equal(runningKick(m, [track('kick-909', cell(60))], [1], { 'spur/3/mute': 1 }), false);
  assert.equal(runningKick(m, [track('kick-909', cell(60))], [1], { 'spur/3/fader': -200 }), false);
  assert.equal(runningKick(m, [track('kick-909', cell())], [1], {}), false, 'an empty cell hits nothing');
});

test('the studio asks the machine on the place: its tracks from the project, the running patterns from the counter', () => {
  const s = { nr: 3, name: 'kick', gruppe: 'g', ausgang: { art: 'gruppe', id: 'g' }, mute: false, fader_db: 0, geraet: { art: 'intern', name: 'bk', graph: 'kick-909' },
    mzellen: [{ noten: [{ ton: 36, beat: 0, vel: 100 }] }] };
  const projekt = { live: true, plaetze: [...Array(5).fill({ typ: 'leer' }), { typ: 'maschine', gruppe: 'g' }], gruppen: [{ id: 'g', maschine: { typ: 'mc8' } }], spuren: [s] };
  let slots = [1];
  const studio = setWatchStudio.call({ proj: { zugang: { offen: () => ({ projekt }) } }, gewissen: { machineSlots: () => slots }, stand: { regler: {} } }, () => ({}));
  assert.equal(studio.machineKick(6), true);
  slots = [null];
  assert.equal(studio.machineKick(6), false);
  assert.equal(studio.machineKick(1), false, 'no machine there');
});
