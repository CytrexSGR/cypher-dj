// E4: the refusal kein_hoerschein of /regler says what Cypher can do instead (no rule changes): keep the strip open, ask the human to open it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { echterServer } from './support/echter_server.mjs';
import { belegeTestInstanz } from './support/instance.mjs';

belegeTestInstanz();
const CYPHER = { 'x-djk-quelle': 'cypher' };

// 2026-12-16: no hearing lock for Cypher: a track place opens like any other place, kein_hoerschein is gone from /regler.
test('a track place needs no hearing check: Cypher opens its strip as a ramp, no kein_hoerschein', async (t) => {
  const s = await echterServer(t, 'hr', 3);
  assert.equal((await s.post('/live/oeffnen', {})).code, 200);
  s.projekt().plaetze[0] = { typ: 'track' };
  const r = await s.post('/regler', { pfad: 'deck/1/fader', nach: -6, takte: 2 }, CYPHER);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.notEqual(r.j.fehler, 'kein_hoerschein');
});

test('a maschine place needs no hearing check: opening its strip with a jump is nur_rampe, as a ramp it goes through', async (t) => {
  const s = await echterServer(t, 'hr', 3);
  assert.equal((await s.post('/live/oeffnen', {})).code, 200);
  s.projekt().plaetze[0] = { typ: 'maschine' };
  const r = await s.post('/regler', { pfad: 'deck/1/fader', nach: -6, takte: 0 }, CYPHER);
  assert.deepEqual([r.code, r.j.fehler], [409, 'nur_rampe'], JSON.stringify(r.j));
  assert.match(r.j.text, /machine/);
  const g = await s.post('/regler', { pfad: 'deck/1/fader', nach: -6, takte: 2 }, CYPHER);
  assert.notEqual(g.j.fehler, 'kein_hoerschein', JSON.stringify(g.j));
});
