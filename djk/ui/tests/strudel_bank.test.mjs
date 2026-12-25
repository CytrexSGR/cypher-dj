// The strip bank of the compact Strudel module (strudel_module.js, bedien/README.md rule 4): from BANK_AB px of module width every stream shows its
// strip and sound knobs at once, narrower the tabs show one stream. Which layout a width takes is pure; the page itself is checked in page_eight*.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { installiere } from './helpers/pages_mock.mjs';

let m;
before(async () => { installiere({ antworten: {} }); m = await import('../public/strudel_module.js'); });

test('a narrow module keeps the tabs', () => {
  assert.equal(m.bankLage(480, 3), null);
  assert.equal(m.bankLage(undefined, 3), null);
  assert.equal(m.bankLage(m.BANK_AB - 1, 3), null);
});

test('a wide module shows every stream, in two banks when there are many or the module is very wide', () => {
  assert.deepEqual(m.bankLage(765, 3), { spalten: 1, eng: false });
  assert.deepEqual(m.bankLage(1085, 3), { spalten: 1, eng: false });
  assert.deepEqual(m.bankLage(1500, 3), { spalten: 2, eng: false });
  assert.deepEqual(m.bankLage(1085, 8), { spalten: 2, eng: true });
});
