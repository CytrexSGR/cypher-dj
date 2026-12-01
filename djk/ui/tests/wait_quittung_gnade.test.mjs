// warteQuittung (end status wanted, ab_beat given): the quarter beat after ab_beat is counted from the moment the core clock passed it, not from the clock alone.
// Under load a core delivers a burst of clock ticks first and answers the command after them (CI 248/250: the refusal of a held fader came 60 ms late).
import test from 'node:test';
import assert from 'node:assert/strict';
import { warteQuittung } from '../areas/live/controls.ts';

const welt = (beat) => ({ kern: { uhr: { beat, bpm: 128 } }, quittungen: new Map() });
const quittung = (w, id, status, grund = '') => w.quittungen.set(id, [...(w.quittungen.get(id) ?? []), { id, status, grund }]);

test('the clock is past ab_beat + 1/4 beat, the end status comes 200 ms later: it is heard', async () => {
  const w = welt(10.5);   // ab 10, window to 10.25: long over
  quittung(w, 7, 1);
  setTimeout(() => quittung(w, 7, 6, 'regler_beim_menschen'), 200);
  assert.deepEqual(await warteQuittung.call(w, 7, 10, true), { status: 6, grund: 'regler_beim_menschen' });
});

test('the clock is past the window and no receipt comes at all: null after the grace, not at once (no core)', async () => {
  const w = welt(10.5);
  const t0 = Date.now();
  assert.equal(await warteQuittung.call(w, 8, 10, true), null);
  const ms = Date.now() - t0;
  assert.ok(ms >= 1400 && ms < 3000, `null after ${ms} ms`);
});

test('a final status that is there already ends the wait at once', async () => {
  const w = welt(10.5);
  quittung(w, 9, 3);
  const t0 = Date.now();
  assert.deepEqual(await warteQuittung.call(w, 9, 10, true), { status: 3, grund: '' });
  assert.ok(Date.now() - t0 < 200);
});

test('without bisEnde the first receipt other than 1 ends the wait and the old window holds (no grace)', async () => {
  const w = welt(10.5);
  quittung(w, 10, 1);
  const t0 = Date.now();
  assert.deepEqual(await warteQuittung.call(w, 10, 10, false), { status: 1, grund: '' });
  assert.ok(Date.now() - t0 < 200, 'the receipt 1 of the last entry, the window is over');
});
