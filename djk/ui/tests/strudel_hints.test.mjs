// C7: the live stream write (POST /strudel) carries the warnings Strudel logged while the pattern was evaluated (`hinweise`), on every write.
import test from 'node:test';
import assert from 'node:assert/strict';
import { echterServer } from './support/echter_server.mjs';
import { belegeTestInstanz } from './support/instance.mjs';

belegeTestInstanz();
process.env.CYPHERDJ_STRUDEL_ZEITLIMIT_MS = '30000';
const T = { timeout: 60000 };

test('POST /strudel: a skipped arithmetic is reported in hinweise on the first and on a repeated write; a clean pattern has an empty list', T, async (t) => {
  const s = await echterServer(t, 'sh', 22);
  assert.equal((await s.post('/live/oeffnen', {})).code, 200);
  s.o.kern.uhr = { beat: 16, bpm: 128, mono_ns: 0 };
  for (let i = 0; i < 2; i++) {
    const r = await s.post('/strudel', { strom: 1, text: 'n("0 2").add("<0 3>")' });
    assert.equal(r.code, 200, JSON.stringify(r.j));
    assert.ok(Array.isArray(r.j.hinweise), `write ${i + 1}: ${JSON.stringify(r.j)}`);
    assert.ok(r.j.hinweise.some((h) => /arithmetic on control pattern/.test(h)), JSON.stringify(r.j.hinweise));
  }
  const gut = await s.post('/strudel', { strom: 1, text: 'n("0 2").add(n("<0 3>"))' });
  assert.equal(gut.code, 200, JSON.stringify(gut.j));
  assert.deepEqual(gut.j.hinweise, [], JSON.stringify(gut.j));
});
