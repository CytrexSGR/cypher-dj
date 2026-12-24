// Ties of train G (closing, U-T1): a literal that stays in the page server files fails loudly where the source moves away from it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ISTZEILE } from '../graphs_gedaechtnis.ts';
import { pultStroeme, pultBkN, pultHostStreams } from '../../contract/pult.ts';

test('ISTZEILE accepts every stream and bk knob of the source', () => {
  for (let n = 1; n <= pultStroeme; n++) {
    for (let k = 1; k <= pultBkN; k++) assert.ok(ISTZEILE.test(`strom/${n}/bk/${k}`), `strom/${n}/bk/${k}`);
  }
  assert.equal(ISTZEILE.test('strom/0/bk/1'), false);
  assert.ok(pultStroeme <= 99, 'graphs_gedaechtnis.ts ISTZEILE reads at most two stream digits (pult.json strom_n)');
});

test('STREAM_HOST keys equal the host streams of the source', async () => {
  const { STREAM_HOST } = await import('../stream_hosts.ts');
  assert.deepEqual(Object.keys(STREAM_HOST).map(Number), [...pultHostStreams]);
});
