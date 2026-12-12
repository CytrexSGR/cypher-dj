// E4: the refusal kein_hoerschein of /regler says what Cypher can do instead (no rule changes): keep the strip open, ask the human to open it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { echterServer } from './support/echter_server.mjs';
import { belegeTestInstanz } from './support/instance.mjs';

belegeTestInstanz();
const CYPHER = { 'x-djk-quelle': 'cypher' };

// A machine place plays no track, so its strip needs no hearing check (d50b69368): it is free like loops and stems, only the ramp rule guards it.
for (const typ of ['track']) {
  test(`kein_hoerschein on a ${typ} place names the way out (keep the strip open, ask the human) and keeps the old fields`, async (t) => {
    const s = await echterServer(t, 'hr', 3);
    assert.equal((await s.post('/live/oeffnen', {})).code, 200);
    s.projekt().plaetze[0] = { typ };
    const r = await s.post('/regler', { pfad: 'deck/1/fader', nach: -6, takte: 0 }, CYPHER);
    assert.deepEqual([r.code, r.j.fehler], [409, 'kein_hoerschein'], JSON.stringify(r.j));
    assert.match(r.j.text, /hearing check/);
    assert.match(r.j.text, /keep the strip open/);
    assert.match(r.j.text, /ask the human/);
    assert.ok(Array.isArray(r.j.gruende) && 'urteil' in r.j);
  });
}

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
