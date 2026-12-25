// LIFE in the head of a machine (public/maschine/life.js) on the DOM stand-in: nothing is read at 0; with LIFE on, one line of steps per track lights what
// differs in the running pass, a line keeps its track still, KEEP and the pass length write their routes.
// Elements are compared with `a === b`, never with assert.equal.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

let baueLife, playingVariation;
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const reads = () => attrappe.anrufe.filter((a) => a.methode === 'GET' && a.url.startsWith('/maschine/life'));
const none = { notes: [], level: [] };
const track = (nr, extra = {}) => ({ nr, lives: true, muster: 1, ab_beat: 8, pass_beats: 4, period: 8, hold: null, steps: 16,
  changed: [none, { notes: [2, 3], level: [5] }, none, none, none, none, none, none], ...extra });
let view = { platz: 1, amount: 30, every: 1, seed: 0, off: [], again: false, tracks: [track(1), track(2, { lives: false, changed: [] })] };

before(async () => {
  installiere({ antworten: { 'GET /maschine/life': () => ({ j: view }) } });
  ({ baueLife, playingVariation } = await import('../public/maschine/life.js'));
});

test('the running variation follows the pass since the launch, AGAIN holds it, a stopped track has none', () => {
  const t = track(1);
  assert.equal(playingVariation(t, 1, 8), 0);
  assert.equal(playingVariation(t, 1, 12.1), 1);
  assert.equal(playingVariation(t, 1, 8 + 9 * 4), 1, 'after the period it starts again');
  assert.equal(playingVariation(t, 4, 8 + 5 * 4), 1);
  assert.equal(playingVariation({ ...t, hold: 6 }, 1, 20), 6);
  assert.equal(playingVariation({ ...t, ab_beat: null }, 1, 20), null);
  assert.equal(playingVariation(t, 1, NaN), null);
});

test('a `by_beat` track counts its passes by the song position', () => {
  const t = track(1, { by_beat: true });
  assert.equal(playingVariation(t, 1, 8), 2, 'launched on beat 8 with passes of 4 beats: the third pass of the song');
  assert.equal(playingVariation(t, 1, 8 + 7 * 4), 1);
  assert.equal(playingVariation(t, 4, 8 + 2 * 4), 1);
  assert.equal(playingVariation({ ...t, hold: 6 }, 1, 20), 6);
});

test('at 0 nothing is read and no line shows; with LIFE the lines light the steps of the running pass', async () => {
  const writes = [];
  let beat = 8;
  const life = baueLife(1, { sende: async (path, data) => { writes.push([path, data]); return { ok: true, j: {} }; }, beat: () => beat, muster: () => 1 });
  const root = life.knoten, lines = () => root.querySelectorAll('.ma-life-row'), steps = (k) => lines()[k].querySelectorAll('i');
  life.zeichne({ da: true });
  await wait(400);
  assert.equal(reads().length, 0);
  assert.equal(lines().length, 0);
  life.zeichne({ da: true, life: { amount: 30 } });
  life.zeichne({ da: true, life: { amount: 30 } });
  await wait(400);
  assert.equal(reads().length, 1, 'events in a row cost one read');
  assert.equal(lines().length, 2);
  assert.equal(steps(0).length, 16);
  assert.match(root.querySelector('.ma-life-knob').title, /drums keep .* below 60 %, from 60 % on they rearrange/, 'the knob says where the promise for the drums ends');
  assert.ok(lines()[1].classList.contains('still'));
  const lit = () => steps(0).map((s) => s.className);
  assert.deepEqual(lit().filter(Boolean), [], 'the first pass is the stored pattern');
  beat = 12.5;
  life.zeichne({ da: true, life: { amount: 30 } });
  await wait(450);
  assert.deepEqual([lit()[2], lit()[3], lit()[5], lit()[4]], ['notes', 'notes', 'level', '']);

  lines()[0].click();
  await wait(50);
  assert.deepEqual(writes.at(-1), ['/maschine/life', { platz: 1, off: [1] }]);
  root.querySelector('.ma-life-keep').click();
  await wait(50);
  assert.deepEqual(writes.at(-1), ['/maschine/keep', { platz: 1 }]);
  root.querySelector('.ma-life-keep').dispatch('click', { shiftKey: true });
  await wait(50);
  assert.deepEqual(writes.at(-1), ['/maschine/keep', { platz: 1, next: true }]);
  root.querySelector('.ma-life-every').click();
  await wait(50);
  assert.deepEqual(writes.at(-1), ['/maschine/life', { platz: 1, every: 2 }]);
  life.zeichne({ da: true });
  assert.equal(lines().length, 0);
  assert.equal(root.querySelector('.ma-life-keep').disabled, true);
});

test('a machine with many tracks shows one line of steps and one numbered key per track with notes', async () => {
  const tracks = Array.from({ length: 16 }, (_, i) => track(i + 1, i < 6 ? { name: `T${i + 1}`,
    changed: [none, i === 0 ? { notes: [1], level: [] } : none, none, none, none, none, none, none] }
    : { lives: false, steps: 0, changed: [], ab_beat: null }));
  Object.assign(tracks[1], { lives: false, changed: [] });
  Object.assign(tracks[0], { label: 'kick' });
  Object.assign(tracks[1], { label: 'snare' });
  view = { platz: 1, amount: 30, every: 1, seed: 0, off: [2], again: false, kept: false, tracks };
  const writes = [];
  const life = baueLife(1, { sende: async (path, data) => { writes.push([path, data]); return { ok: true, j: {} }; }, beat: () => 12.5, muster: () => 1 });
  const root = life.knoten;
  life.zeichne({ da: true, life: { amount: 30, off: [2] } });
  await wait(450);
  assert.equal(root.querySelectorAll('.ma-life-row').length, 1, 'one combined line');
  const keys = root.querySelectorAll('.ma-life-key');
  assert.deepEqual(keys.map((k) => k.textContent), ['kick', 'snare', 'T3', 'T4', 'T5', 'T6'], 'a key reads what its step row reads');
  const steps = root.querySelector('.ma-life-row').querySelectorAll('i');
  assert.equal(steps.length, 16);
  assert.equal(steps[1].className, 'notes');
  assert.ok(keys[0].classList.contains('notes'), 'the track that differs is lit');
  assert.ok(!keys[2].classList.contains('notes'));
  assert.ok(keys[1].classList.contains('still'));
  keys[3].click();
  await wait(50);
  assert.deepEqual(writes.at(-1), ['/maschine/life', { platz: 1, off: [2, 4] }]);
  life.zeichne({ da: true });
});

test('a click on the lines releases AGAIN, and a kept pattern says so', async () => {
  view = { platz: 1, amount: 30, every: 1, seed: 1, off: [], again: true, kept: false, tracks: [track(1, { hold: 1 }), track(2, { hold: 1 })] };
  const writes = [];
  const life = baueLife(1, { sende: async (path, data) => { writes.push([path, data]); return { ok: true, j: {} }; }, beat: () => 12, muster: () => 1 });
  const root = life.knoten;
  life.zeichne({ da: true, life: { amount: 30 } });
  await wait(400);
  root.querySelector('.ma-life-row').click();
  await wait(50);
  assert.deepEqual(writes, [['/maschine/again', { platz: 1, an: 0 }]], 'released, the track is not switched off');
  view = { ...view, again: false, kept: true, tracks: [track(1, { lives: false, changed: [] }), track(2, { lives: false, changed: [] })] };
  life.zeichne({ da: true, life: { amount: 30, kept: [1] } });
  await wait(450);
  assert.equal(root.querySelector('.ma-life-value').textContent, 'kept');
  life.zeichne({ da: true });
});
