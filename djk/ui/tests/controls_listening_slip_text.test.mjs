// E4: the refusal kein_hoerschein of /regler says what Cypher can do instead (no rule changes): keep the strip open, ask the human to open it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { echterServer } from './support/echter_server.mjs';
import { belegeTestInstanz } from './support/instance.mjs';

belegeTestInstanz();
const CYPHER = { 'x-djk-quelle': 'cypher' };

for (const typ of ['track', 'maschine']) {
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
    if (typ === 'maschine') assert.match(r.j.text, /machine/);
  });
}
