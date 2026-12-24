// A restarted page server in front of a running core: the core hands over its remembered controls in portions and says when it begins and ends
// (/e/replay 1 ... 0). A row the page has not seen yet counts as unknown and a project open writes the project's value for it, so the open has to wait for
// the end; otherwise the reopen at the start undoes what the core holds.
import test from 'node:test';
import assert from 'node:assert/strict';
import { neustart, arrNr, ist, warteBis } from './support/proj_context.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HELD = [['spur/1/fader', -12], ['pm/fader', -8], ['ins/komp/5/schwelle', -8.1]];

test('the open waits for the end of the replay and writes none of the rows it brought', async (t) => {
  const { z, nr } = neustart(t);
  z.s.ereignis('/k/willkommen', { generation: 1 });
  z.s.ereignis('/e/replay', { running: 1 });
  let done = false;
  const open = z.s.oeffnen('wa', 'andreas').then((r) => { done = true; return r; });
  await sleep(120);   // longer than the wait for /zustand/arr (arrFristMs 30): the position of the core arrives only now, in the middle of the replay
  z.s.ereignis('/zustand/arr', arrNr(nr));
  assert.equal(done, false, 'the open is waiting');
  assert.equal(z.k.teile().length, 0, 'nothing is written while rows are still on their way');
  for (const [path, value] of HELD) ist(z.s, path, value);
  z.s.ereignis('/e/replay', { running: 0 });
  const r = await open;
  assert.equal(r.code, 200);
  assert.equal(r.j.kern.wiederanlauf, true, 'the position of the core is read after the replay, not given up on');
  for (const [path] of HELD) assert.deepEqual(z.k.teile(new RegExp(`^${path}$`)), [], `${path} keeps the value the core holds`);
  assert.equal(r.j.projekt.spuren[0].fader_db, -12);
});

test('a lost end marker does not hold the project back for ever: after the deadline it opens and the log says why', async (t) => {
  const { z, nr } = neustart(t, { replayWaitMs: 60 });
  z.s.ereignis('/e/replay', { running: 1 });
  z.s.ereignis('/zustand/arr', arrNr(nr));
  const r = await z.s.oeffnen('wa', 'andreas');
  assert.equal(r.code, 200);
  assert.ok(z.k.protokoll.some((l) => l.typ === 'proj_replay_unfinished'), JSON.stringify(z.k.protokoll.map((l) => l.typ)));
});

test('another core life ends a replay that was still running', async (t) => {
  const { z } = neustart(t);
  z.s.ereignis('/k/willkommen', { generation: 1 });
  z.s.ereignis('/e/replay', { running: 1 });
  z.s.ereignis('/k/willkommen', { generation: 2 });
  const open = z.s.oeffnen('wa', 'andreas');
  assert.ok(await warteBis(() => z.k.an('/k/arr/laden').length > 0, 2000), 'the open does not wait for the marker of the core that is gone');
  assert.equal((await open).code, 200);
});
