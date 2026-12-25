// Audit G1, second case, in the Remix window: the start values of the Remix are on FX3 before the load is answered, so a refused load has to put back
// what the graph on FX3 had.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

const panel = { panel: { sections: [{ controls: [{ type: 'knob', bind: { param: 'k1' }, default: 0.2 }] }] }, regler: {} };
installiere({ html: readFileSync(new URL('../public/index.html', import.meta.url), 'utf8'), antworten: { 'GET /graphen/panel': { j: panel },
  'POST /graph': { code: 409, j: { fehler: 'belegt', text: 'taken' } }, 'POST /regler': { j: { ok: true } } } });
globalThis.location.hash = '#remix';
window.djkGesendet = [];
const { zeigeRemix } = await import('../public/remix_window.js');
const { graphenInfo, setzeGraphenGeladen } = await import('../public/graphs_view.js');
graphenInfo.graphen = [{ name: 'fx-remix', art: 'effekt', regler_namen: {} }];   // a panel is only asked for a graph the server lists
const { zustand } = await import('../public/page_state.js');
const ruhe = async () => { for (let i = 0; i < 20; i++) await new Promise((ok) => setImmediate(ok)); };

test('a refused Remix load gives the graph on FX3 its knob values back', async () => {
  setzeGraphenGeladen({ 'fx/3': 'something-else' });
  zustand.regler = { 'fx/3/bk/1': 0.8 };
  zeigeRemix(); await ruhe();
  attrappe.anrufe.length = 0;
  [...document.querySelectorAll('#platz-remix .remix-ziele button')].find((b) => b.textContent === 'LOAD').click(); await ruhe();
  assert.deepEqual(attrappe.anrufe.filter((a) => a.url === '/regler').map((a) => [a.koerper.pfad, a.koerper.nach]), [['fx/3/bk/1', 0.2], ['fx/3/bk/1', 0.8]]);
});
