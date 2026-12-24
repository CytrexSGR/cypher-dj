// Audit G3: a rate outside the step list (set by an agent, or after a change of the time signature) is shown with its beats, not as 1/32.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiere } from './helpers/pages_mock.mjs';

installiere();
// as in a browser, the value of an option is its attribute (the row looks an option up by it)
const erzeuge = document.createElement.bind(document);
document.createElement = (tag) => {
  const e = erzeuge(tag);
  if (tag === 'option') Object.defineProperty(e, 'value', { get: () => e.attrs.value, set: (v) => { e.attrs.value = String(v); } });
  return e;
};
const { baueModZeile } = await import('../public/production/mod_line.js');

function zeile(takt, taktart) {
  const m = { id: 'm1', nr: 1, art: 'lfo', form: 'sinus', takt, ziele: [{ strang_id: 's1', ziel: 'fader', tiefe: -6 }] };
  const gesendet = [];
  const z = baueModZeile({ aendere: async (_l, befehle) => { gesendet.push(...befehle); return true; },
    stand: () => ({ projekt: { taktart, modulatoren: [m] }, strangId: 's1', ziel: 'fader', art: 'spur' }) });
  z.zeige();
  const rate = z.el.querySelector('.p-mod-rate');
  const gewaehlt = () => rate.elemente.find((o) => o.value === rate.value)?.textContent;
  return { rate, gewaehlt, gesendet };
}

test('a free number of beats is shown as it is, and 1/32 stays choosable', () => {
  const a = zeile(6, [4, 4]);
  assert.equal(a.gewaehlt(), '6 beats');
  assert.ok(a.rate.elemente.some((o) => o.textContent === '1/32'));
  assert.equal(zeile(4, [3, 4]).gewaehlt(), '4 beats');
  assert.equal(zeile(4, [4, 4]).gewaehlt(), '1 bar');
});

test('choosing 1/32 sends 1/32, choosing the free value sends it unchanged', async () => {
  const a = zeile(6, [4, 4]);
  a.rate.value = '0'; a.rate.dispatch('change');
  a.rate.value = 'frei'; a.rate.dispatch('change');
  assert.deepEqual(a.gesendet.map((b) => b.takt), [0.125, 6]);
});
