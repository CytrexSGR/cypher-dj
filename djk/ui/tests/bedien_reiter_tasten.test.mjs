// The tab keys of the master (public/bedien/reiter_tasten.js): one rule for chipGruppe(art 'reiter') and the INSTRUMENTS tab strip (markup).
import test from 'node:test';
import assert from 'node:assert/strict';
import { reiterZiel } from '../public/bedien/reiter_tasten.js';
import { instrumentReiterHtml, bindeInstrumente } from '../public/instruments_view.js';
import { installiere } from './helpers/pages_mock.mjs';

test('reiterZiel: arrows wrap both ways, Home and End, other keys are no tab keys', () => {
  assert.equal(reiterZiel('ArrowRight', 0, 3), 1);
  assert.equal(reiterZiel('ArrowRight', 2, 3), 0);
  assert.equal(reiterZiel('ArrowLeft', 0, 3), 2);
  assert.equal(reiterZiel('Home', 2, 3), 0);
  assert.equal(reiterZiel('End', 0, 3), 2);
  assert.equal(reiterZiel('a', 0, 3), undefined);
  assert.equal(reiterZiel('ArrowRight', 0, 0), undefined);
});

test('the INSTRUMENTS tab strip is a tab row of the master: one tab stop (the chosen tab), the others tabindex -1', () => {
  const h = instrumentReiterHtml(['erz/2', 'erz/3', 'erz/5'], 'erz/3', {}, {});
  const tabs = [...h.matchAll(/<button[^>]*role="tab"[^>]*>/g)].map((m) => m[0]);
  assert.equal(tabs.length, 3);
  assert.deepEqual(tabs.map((t) => /tabindex="(-?\d)"/.exec(t)[1]), ['-1', '0', '-1']);
  for (const t of tabs) assert.match(t, /class="chip chip-tab/);
});

test('arrow keys on a tab of the strip choose the next tab (like chipGruppe) and the focus stays on the chosen tab after the rebuild', () => {
  installiere({});
  const wurzel = globalThis.document.createElement('div');
  const gewaehlt = [];
  const kanaele = ['erz/2', 'erz/3', 'erz/5'];
  const b = bindeInstrumente({ kanaele, graphVon: () => null, bindeKnobs() {}, zeigeGraphWahl() {}, beiWechsel: (alt, neu) => gewaehlt.push(neu), wurzel, dokument: globalThis.document, speicher: null });
  b.baue();
  const tab = (k) => wurzel.querySelector(`[data-instrument="${k}"]`);
  assert.equal(b.gewaehlt(), 'erz/2');
  tab('erz/2').dispatch('keydown', { key: 'ArrowRight' });
  assert.equal(b.gewaehlt(), 'erz/3');
  tab('erz/3').dispatch('keydown', { key: 'End' });
  assert.equal(b.gewaehlt(), 'erz/5');
  tab('erz/5').dispatch('keydown', { key: 'ArrowRight' });
  assert.equal(b.gewaehlt(), 'erz/2', 'wraps');
  assert.deepEqual(gewaehlt, ['erz/3', 'erz/5', 'erz/2']);
  assert.equal(globalThis.document.activeElement?.dataset?.instrument, 'erz/2', 'the rebuilt chosen tab holds the focus');
});
