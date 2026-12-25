// Practice room, the run (areas/practice/runner.ts) on a made-up studio: what is written and when, the way back, the rounds and the one key.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Runner } from '../areas/practice/runner.ts';
import { loadCards } from '../areas/practice/cards.ts';

const CARDS = loadCards();

// A studio in memory: places 1..8 (strips p1..p8), a core beat that the test moves, and a list of every write.
function fakeStudio(over = {}) {
  const s = {
    now: 10, tempo: 130, latency: 0, refused: null, noisy: false, stopped: false, busy: null, ready: true,
    groups: new Map([[3, 'other']]), rows: new Map([['p1/fader', -200]]), running: new Set(), writes: [], made: 0,
  };
  const defaults = { fader: -200, 'kill/tief': 0, 'eq/tief': 0, filter: 0 };
  const studio = {
    ready: () => s.ready, beat: () => s.now, barBeats: () => 4, bpm: () => s.tempo, latencyBeats: () => s.latency,
    refusal: () => s.refused, stoppedByUser: () => s.stopped, busy: () => s.busy,
    freePlaces: () => [1, 2, 3, 4, 5, 6, 7, 8].filter((n) => !s.groups.has(n)), heard: () => true,
    strip: (n) => `p${n}`, channel: (n) => n,
    value: (pfad) => s.rows.get(pfad) ?? defaults[pfad.slice(pfad.indexOf('/') + 1)],
    write: async (rows) => { for (const r of rows) { s.rows.set(r.pfad, r.wert); s.writes.push(['row', r.pfad, r.wert]); } },
    setTempo: (bpm) => { s.writes.push(['tempo', bpm]); s.tempo = bpm; },
    load: async (place, werk) => { const g = `g${++s.made}`; s.groups.set(place, g); s.writes.push(['load', place, werk]); return { ok: true, group: g }; },
    start: async (place, ab) => { s.writes.push(['start', place, ab]); s.running.add(place); return true; },
    stop: async (place) => { s.writes.push(['stop', place]); s.running.delete(place); },
    unload: async (place) => { s.writes.push(['unload', place]); s.groups.delete(place); return true; },
    group: (place) => s.groups.get(place) ?? null,
    playing: (place) => s.running.has(place), otherSounds: () => s.noisy, trackOn: (place) => (s.occupied ?? []).includes(place),
    ...over,
  };
  return { s, studio };
}
function fakeStore(first = null) {
  const m = { saved: first, writes: 0 };
  return { m, read: () => (m.saved ? structuredClone(m.saved) : null), write: (x) => { m.saved = structuredClone(x); m.writes++; }, clear: () => { m.saved = null; } };
}
function setup(over, first) {
  const { s, studio } = fakeStudio(over), store = fakeStore(first);
  const out = { logs: [], shown: 0, ms: 0 };
  const run = new Runner({ studio, cards: CARDS, store, log: (e) => out.logs.push(e), show: () => out.shown++, now: () => out.ms });
  return { s, studio, store, run, out };
}
const rows = (s) => Object.fromEntries(['p1', 'p2'].flatMap((p) => ['fader', 'kill/tief', 'eq/tief', 'filter'].map((z) => [`${p}/${z}`, s.rows.get(`${p}/${z}`) ?? (z === 'fader' ? -200 : 0)])));
// move the clock to `beat` and tick
const go = async (t, beat) => { t.s.now = beat; t.run.tick(); await t.run.idle(); };
// his hand on the bass key of place n at `beat`
const key = (t, n, open, beat) => { const pfad = `p${n}/kill/tief`; t.s.rows.set(pfad, open ? 0 : 1); t.run.row(pfad, open ? 0 : 1, beat); };
const oneOf = (t) => t.run.view().one;

test('cards: both exercises load, three levels each', () => {
  assert.deepEqual(CARDS.map((c) => c.id), ['bass-one', 'bass-swap']);
  for (const c of CARDS) assert.equal(c.levels.length, 3);
});

test('while something sounds, nothing is written and the sentence says why', async () => {
  const t = setup();
  t.s.refused = 'Something is playing. Practice waits for silence.';
  await t.run.start();
  assert.deepEqual(t.s.writes, []);
  assert.equal(t.store.m.writes, 0);
  assert.equal(t.run.view().sentence, 'Something is playing. Practice waits for silence.');
  assert.equal(t.run.view().active, false);
});

test('fewer than two empty places: nothing is written', async () => {
  const t = setup({ freePlaces: () => [4] });
  await t.run.start();
  assert.deepEqual(t.s.writes, []);
  assert.match(t.run.view().sentence, /two empty places/);
});

test('start takes two empty places, writes the way back first, plays the first with its bass out; leaving gives everything back', async () => {
  let savedAtFirstWrite = null;
  const t = setup();
  const load = t.studio.load;
  t.studio.load = async (...a) => { savedAtFirstWrite ??= t.store.m.saved !== null; return load(...a); };
  const before = rows(t.s);
  await t.run.start();
  assert.equal(savedAtFirstWrite, true);
  assert.deepEqual(t.s.writes.filter((w) => w[0] === 'load'), [['load', 1, 'schranz-147'], ['load', 2, 'schranz-150']]);
  assert.deepEqual(t.s.writes.filter((w) => w[0] === 'start'), [['start', 1, 16]]);
  assert.equal(t.s.tempo, 147);
  assert.equal(t.s.rows.get('p1/kill/tief'), 1);
  assert.equal(t.s.rows.get('p1/fader'), -6);
  assert.equal(oneOf(t), 48);
  assert.deepEqual(t.run.view().channels, [1, 2]);
  await t.run.leave();
  assert.deepEqual(rows(t.s), before);
  assert.equal(t.s.tempo, 130);
  assert.deepEqual([...t.s.groups], [[3, 'other']]);
  assert.equal(t.s.running.size, 0);
  assert.equal(t.store.m.saved, null);
  assert.equal(t.run.view().sentence, 'Practice left. Everything is as before.');
});

test('other music at the time of leaving keeps its tempo', async () => {
  const t = setup();
  await t.run.start();
  t.s.noisy = true;
  await t.run.leave();
  assert.equal(t.s.tempo, 147);
  assert.match(t.run.view().sentence, /tempo stays/);
});

test('a place he took over during practice is left alone', async () => {
  const t = setup();
  await t.run.start();
  t.s.groups.set(2, 'his'); t.s.rows.set('p2/fader', -3); t.s.writes.length = 0;
  await t.run.leave();
  assert.deepEqual(t.s.writes.filter((w) => w[0] === 'unload' || w[0] === 'stop'), [['stop', 1], ['unload', 1]]);
  assert.equal(t.s.rows.get('p2/fader'), -3);
});

test('a way back left on the disk is taken on the next tick of a new server', async () => {
  const saved = { tempo: 128, places: [{ place: 1, group: 'g9' }], rows: { 'p1/fader': -200, 'p1/kill/tief': 0 } };
  const t = setup({}, saved);
  t.s.groups.set(1, 'g9'); t.s.tempo = 147; t.s.rows.set('p1/fader', -6);
  await go(t, 100);
  assert.equal(t.s.tempo, 128);
  assert.equal(t.s.rows.get('p1/fader'), -200);
  assert.equal(t.s.groups.has(1), false);
  assert.equal(t.store.m.saved, null);
});

test('a round: count, one sentence, green lamp, then the bass goes out again; three clean take the count away', async () => {
  const t = setup();
  await t.run.start();
  for (let round = 0; round < 3; round++) {
    const one = oneOf(t);
    await go(t, one - 3.5);
    assert.equal(t.run.view().count, 4);
    assert.equal(t.run.view().lamp, 'yellow');
    key(t, 1, true, one + 0.1);
    await go(t, one + 2.2);
    assert.equal(t.run.view().sentence, 'Sits.');
    assert.equal(t.run.view().lamp, 'green');
    await go(t, one + 16);
    assert.equal(t.s.rows.get('p1/kill/tief'), 1, 'the bass is out for the next round');
    assert.equal(oneOf(t), one + 32);
  }
  assert.equal(t.run.view().level, 2);
  await go(t, oneOf(t) - 3.5);
  assert.equal(t.run.view().count, 0);
  assert.equal(t.run.view().lamp, 'yellow');
  assert.equal(t.out.logs.length, 3);
});

test('a window nobody touched counts nothing; an early key gets its hint at once', async () => {
  const t = setup();
  await t.run.start();
  let one = oneOf(t);
  await go(t, one + 2.2);
  assert.equal(t.run.view().sentence, '');
  assert.equal(t.run.view().lamp, 'off');
  assert.equal(t.out.logs.length, 0);
  await go(t, one + 16);
  one = oneOf(t);
  key(t, 1, true, one - 6);
  t.s.now = one - 6; t.run.row('p1/kill/tief', 0, one - 6);
  assert.equal(t.run.view().sentence, 'Too early. Take the bass out again and wait for your one.');
  key(t, 1, false, one - 5);
  assert.equal(t.run.view().sentence, '');
});

test('the one key: start, next exercise, held for a second it leaves', async () => {
  const t = setup();
  await t.run.press(); t.out.ms += 100; await t.run.release();
  assert.equal(t.run.view().card, 'bass-one', 'the press that starts does not also step on');
  t.s.writes.length = 0;
  t.s.now = 41;
  await t.run.press(); t.out.ms += 100; await t.run.release();
  assert.equal(t.run.view().card, 'bass-swap');
  assert.deepEqual(t.s.writes.filter((w) => w[0] === 'start'), [['start', 2, 48]]);
  assert.equal(t.s.rows.get('p1/kill/tief'), 0);
  assert.equal(t.s.rows.get('p2/kill/tief'), 1);
  await t.run.press(); t.out.ms += 1100; await go(t, 46);
  assert.equal(t.run.view().active, false);
  await t.run.release();
  assert.equal(t.run.view().active, false, 'the release after leaving starts nothing');
});

test('swap: the old bass out and the new in on the one, then the places change roles', async () => {
  const t = setup();
  await t.run.start();
  await t.run.next();
  const one = oneOf(t);
  await go(t, one - 2);
  key(t, 1, false, one); key(t, 2, true, one + 0.1);
  await go(t, one + 2.2);
  assert.equal(t.run.view().sentence, 'Sits.');
  await go(t, one + 16);
  key(t, 2, false, one + 32); key(t, 1, true, one + 32);
  await go(t, one + 34.2);
  assert.equal(t.run.view().sentence, 'Sits.');
});

test('a stop of Cypher, a recording or a loop that stopped end the practice', async () => {
  for (const [breakIt, word] of [[(s) => { s.stopped = true; }, /Stop Cypher/], [(s) => { s.busy = 'recording'; }, /recording/], [(s) => { s.running.clear(); }, /stopped/]]) {
    const t = setup();
    await t.run.start();
    breakIt(t.s);
    await go(t, 30);
    assert.equal(t.run.view().active, false);
    assert.match(t.run.view().sentence, word);
    assert.equal(t.s.tempo, 130);
  }
});

test('the line under the name says the strip of his controller and the letter the page shows', async () => {
  const t = setup({ freePlaces: () => [5, 6] });
  await t.run.start();
  assert.equal(t.run.view().how, 'The bass is out. Press K at LOW on channel 5 (E) on the one.');
  await t.run.next();
  assert.equal(t.run.view().how, 'On the one, one key with each hand: K at LOW on channel 5 (E) and on channel 6 (F).');
});

test('the live project closes under the practice: the faders close, the rest comes back when it is open again', async () => {
  const t = setup();
  await t.run.start();
  const project = t.s.groups;
  t.s.ready = false; t.s.groups = new Map(); t.s.writes.length = 0;
  await go(t, 30);
  assert.equal(t.run.view().active, false);
  assert.equal(t.s.rows.get('p1/fader'), -200);
  assert.equal(t.s.rows.get('p2/fader'), -200);
  assert.notEqual(t.store.m.saved, null, 'the way back stays for later');
  assert.match(t.run.view().sentence, /live project/);
  await go(t, 31);
  assert.deepEqual(t.s.writes.filter((w) => w[0] === 'unload'), []);
  t.s.ready = true; t.s.groups = project;
  await go(t, 40);
  assert.deepEqual([...t.s.groups], [[3, 'other']]);
  assert.equal(t.store.m.saved, null);
  assert.equal(t.s.tempo, 130);
});

test('a tick while the machines are still loading does not leave the practice again', async () => {
  const t = setup();
  const load = t.studio.load;
  let open;
  const gate = new Promise((r) => { open = r; });
  t.studio.load = async (...a) => { await gate; return load(...a); };
  const started = t.run.start();
  await new Promise((r) => setImmediate(r));
  assert.notEqual(t.store.m.saved, null, 'the way back is on the disk already');
  t.run.tick();
  open();
  await started;
  await t.run.idle();
  assert.equal(t.run.view().active, true, t.run.view().sentence);
  assert.equal(t.s.groups.size, 3);
});

test('the GAIN a new machine sets to 0 is his value again afterwards, its fader closed first', async () => {
  const t = setup();
  t.s.rows.set('p1/trim', 4);
  const load = t.studio.load;
  t.studio.load = async (place, werk) => { t.s.rows.set(`p${place}/trim`, 0); return load(place, werk); };
  await t.run.start();
  t.s.writes.length = 0;
  await t.run.leave();
  assert.equal(t.s.rows.get('p1/trim'), 4);
  const order = t.s.writes.filter((w) => w[0] === 'row' && w[1].startsWith('p1/')).map((w) => w[1]);
  assert.ok(order.indexOf('p1/fader') < order.indexOf('p1/trim'), order.join(' '));
});

test('a machine that cannot be taken off is named, not called "as before"', async () => {
  const t = setup({ unload: async () => false });
  await t.run.start();
  await t.run.leave();
  assert.equal(t.run.view().sentence, 'Practice left. A practice machine is still on channel 1 and 2: take it off there yourself.');
  assert.equal(t.store.m.saved, null);
});

test('a track that plays on a practice channel by now is not turned down', async () => {
  const t = setup();
  await t.run.start();
  t.s.occupied = [2];
  t.s.writes.length = 0;
  await t.run.leave();
  assert.deepEqual(t.s.writes.filter((w) => w[0] === 'row' && w[1].startsWith('p2/')), []);
  assert.equal(t.s.rows.get('p2/fader'), -6);
  assert.equal(t.s.rows.get('p1/fader'), -200);
  assert.deepEqual([...t.s.groups.keys()], [3], 'our machines are gone all the same');
});

const writesAt = (t, n) => t.s.writes.filter((w) => (w[0] === 'row' ? w[1].startsWith(`p${n}/`) : w[1] === n && w[0] !== 'tempo'));
// he puts his own machine on practice place 2 and plays it
const takeOver = (t) => { t.s.groups.set(2, 'his'); t.s.rows.set('p2/fader', -3); t.s.rows.set('p2/kill/tief', 0); t.s.running.add(2); t.s.writes.length = 0; };

test('he takes the second place while practising: the next tick leaves and nothing is written there', async () => {
  const t = setup({ otherSounds: (own) => !own.includes(2) });
  await t.run.start();
  takeOver(t);
  await go(t, 30);
  assert.equal(t.run.view().active, false);
  assert.match(t.run.view().sentence, /yours now/);
  assert.deepEqual(writesAt(t, 2), []);
  assert.equal(t.s.tempo, 147, 'what he plays there keeps its tempo');
});

test('a place taken between the tick and the reset, or before "next", gets no row, no start and no stop', async () => {
  for (const act of [async (t) => { t.s.now = oneOf(t) + 16; t.run.tick(); takeOver(t); await t.run.idle(); },
    async (t) => { takeOver(t); await t.run.next(); }]) {
    const t = setup();
    await t.run.start();
    await act(t);
    assert.equal(t.run.view().active, false);
    assert.deepEqual(writesAt(t, 2), []);
  }
});

test('a place he fills while the first machine loads is not loaded over and not touched', async () => {
  const t = setup();
  const load = t.studio.load;
  t.studio.load = async (place, werk) => { const r = await load(place, werk); if (place === 1) takeOver(t); return r; };
  await t.run.start();
  assert.equal(t.run.view().active, false);
  assert.deepEqual(writesAt(t, 2), []);
  assert.equal(t.s.groups.get(2), 'his');
});

test('a clock that begins again at 0 ends the practice instead of waiting for the old one', async () => {
  for (const before of [[], [30, 52]]) {   // right after the start, and after a judged round
    const t = setup();
    await t.run.start();
    for (const beat of before) await go(t, beat);
    await go(t, 0);
    assert.equal(t.run.view().active, false);
    assert.equal(t.run.view().sentence, 'The clock started again: practice left.');
    assert.equal(t.s.tempo, 130);
    assert.deepEqual([...t.s.groups], [[3, 'other']]);
  }
});
