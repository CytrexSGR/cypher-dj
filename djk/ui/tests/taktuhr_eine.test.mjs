// FIND SOUND remainder: ONE bar clock. The COMPARE bar target (sound_bar.ts) and the scene launch target (szenen_bar.ts) are the same function.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { zielBeat, takteBeats } from '../areas/proj/sound_bar.ts';
import { szenenZielBeat, rasterZiel } from '../areas/proj/szenen_bar.ts';

const HIER = new URL('..', import.meta.url).pathname;

test('zielBeat (COMPARE) and szenenZielBeat (scenes) agree over a grid of inputs and meters', () => {
  let n = 0;
  for (const n4 of [2, 3, 4, 5, 7]) for (const bpm of [60, 128, 174]) for (const kBeat of [0, 0.5, 3.9, 4.2, 7.99, 100.3])
    for (const offset of [0, 100]) for (const [loopAn, loopVon, loopBis] of [[false, 0, 8], [true, 0, 10], [true, 2, 16]]) for (const laeuft of [true, false]) {
      const e = { kBeat: kBeat + offset, offset, bpm, loopVon, loopBis, loopAn, laeuft };
      assert.equal(zielBeat(e, takteBeats([n4, 4])), szenenZielBeat({ ...e, taktart: [n4, 4] }), JSON.stringify([n4, e]));
      assert.equal(rasterZiel(e, n4), szenenZielBeat({ ...e, taktart: [n4, 4] }));
      n++;
    }
  assert.equal(n, 5 * 3 * 6 * 2 * 3 * 2);
});

test('sound_bar.ts has no bar arithmetic of its own: it calls the clock of szenen_bar.ts', () => {
  const t = fs.readFileSync(HIER + 'areas/proj/sound_bar.ts', 'utf8').split('\n').filter((z) => !/^\s*(\/\/|\*|\/\*)/.test(z)).join('\n');
  assert.match(t, /from '\.\/szenen_takt\.ts'/);
  assert.doesNotMatch(t, /Math\.ceil/);
});
