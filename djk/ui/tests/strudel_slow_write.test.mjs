// POST /strudel under load: the 2 s limit may end the writer AFTER it has stored the pattern. The pattern plays then, so the answer must not be
// "time limit exceeded" (the error line stayed on the page while the stream played the new pattern).
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { echterServer } from './support/echter_server.mjs';
import { belegeTestInstanz } from './support/instance.mjs';
import { REPO_PFADE } from '../paths.ts';

belegeTestInstanz();
process.env.CYPHERDJ_STRUDEL_ZEITLIMIT_MS = '1500';

test('a pattern that was stored before the time limit struck is reported as set; one that was not is refused', { timeout: 60000 }, async (t) => {
  const real = REPO_PFADE.djkMuster;
  t.after(() => { REPO_PFADE.djkMuster = real; });
  const s = await echterServer(t, 'sl', 23);
  assert.equal((await s.post('/live/oeffnen', {})).code, 200);
  s.o.kern.uhr = { beat: 16, bpm: 128, mono_ns: 0 };
  REPO_PFADE.djkMuster = path.join(import.meta.dirname, 'fixtures', 'pattern_slow_exit.mjs');
  const stored = await s.post('/strudel', { strom: 1, text: 's("bd") // written' });
  assert.equal(stored.code, 200, JSON.stringify(stored.j));
  const lost = await s.post('/strudel', { strom: 1, text: 's("bd")' });
  assert.equal(lost.code, 400);
  assert.match(lost.j.fehler, /time limit of 1\.5 s exceeded/);
});
