// Two loads into the same named cell of the loop player: the newest one stays, even when the source of the older one arrives later.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { ldAufbau, schreibeLoop } from './support/loopdeck_write.mjs';

test('a slow first load does not overwrite the newer load of the same cell', async (t) => {
  let release;
  const arrived = new Promise((ok) => { release = ok; });
  const z = await ldAufbau(t, { deck: true, katalogLoop: async (_sha, loops) => { await arrived; schreibeLoop(loops, 'slow', 2); return { name: 'slow' }; } });
  schreibeLoop(z.loops, 'fast', 4);
  const first = z.bereich.laden({ track: 3, zelle: 2, quelle: { sha: 'c'.repeat(64) } }, 'andreas');
  const second = await z.bereich.laden({ track: 3, zelle: 2, quelle: { loop: 'fast' } }, 'andreas');
  assert.equal(second.code, 200, JSON.stringify(second.j));
  release();
  const a = await first;
  assert.deepEqual([a.code, a.j.grund], [409, 'superseded'], JSON.stringify(a.j));
  assert.equal(z.zelle(3, 2).name, 'fast');
  assert.deepEqual(z.wavs(), [path.basename(z.zelle(3, 2).pfad_hinweis)], 'the older load leaves no WAV behind');
});
