// POST /controller/s8/view: the controller bridge reports what the two screens of the Kontrol S8 show; the page server passes it to the windows over /strom
// and keeps it for the next one that connects (without `pressed`: a repeated state must not move anything).
import test from 'node:test';
import assert from 'node:assert/strict';
import { pultPlaces } from '../../contract/pult.ts';
import { echterServer } from './support/echter_server.mjs';
import { belegeTestInstanz } from './support/instance.mjs';
import { sse } from './support/sse_stream.mjs';

belegeTestInstanz();
const bis = async (f, frist = 15000) => { const ende = Date.now() + frist; while (!f()) { if (Date.now() > ende) throw new Error('not in time'); await new Promise((r) => setTimeout(r, 20)); } };

test('the S8 view: passed on with the press, kept without it, nonsense refused', async (t) => {
  const s = await echterServer(t, 's8view');
  const horcher = sse(s.url);
  t.after(() => horcher.zu());
  await horcher.anfangsbild();
  assert.equal(horcher.ereignisse.some((e) => e.a === 's8'), false, 'nothing is known before the bridge reports');
  const stand = { left: { place: pultPlaces, view: 'place' }, right: { place: 2, view: 'loops' } };
  assert.equal((await s.post('/controller/s8/view', { ...stand, pressed: 'left' })).code, 200);
  await bis(() => horcher.ereignisse.some((e) => e.a === 's8'));
  assert.deepEqual(horcher.ereignisse.find((e) => e.a === 's8').f, { ...stand, pressed: 'left' });
  const spaeter = sse(s.url);
  t.after(() => spaeter.zu());
  await bis(() => spaeter.ereignisse.some((e) => e.a === 's8'));
  assert.deepEqual(spaeter.ereignisse.find((e) => e.a === 's8').f, stand);
  assert.equal((await s.post('/controller/s8/view', { left: null, right: null })).code, 200, 'the S8 is gone');
  for (const falsch of [{}, { left: null }, { left: { place: 0, view: 'place' }, right: null }, { left: { place: pultPlaces + 1, view: 'place' }, right: null },
    { left: { place: 1, view: 'x' }, right: null }, { left: null, right: null, pressed: 'both' }]) {
    assert.equal((await s.post('/controller/s8/view', falsch)).code, 400, JSON.stringify(falsch));
  }
});
