// The module bar's PLAY started only the transport: the machine of a module is a launcher run of its own, so a TAKT-16 module stayed silent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiere, El } from './helpers/pages_mock.mjs';

installiere();
const { bindeKopf } = await import('../public/werkbank/kopf.js');
const settle = () => new Promise((r) => setTimeout(r, 30));

async function press(projekt, slot) {
  installiere();
  const root = new El('div'), head = new El('div'), calls = [];
  head.setAttribute('data-w', 'kopf'); root.append(head);
  const ctx = {
    st: { projekt, arr: null }, $: (n) => root.querySelector(`[data-w="${n}"]`), beimProjekt: [], beimEreignis: [], melde: () => {}, antwortText: () => '',
    aendere: async () => true, holeGet: async () => ({ status: 200, j: [] }), zelle: { slot: () => slot },
    holeJson: async (weg, k) => { calls.push([weg, k]); return { status: 200, j: {} }; },
  };
  bindeKopf(ctx);
  for (const h of ctx.beimProjekt) h(projekt, true);
  ctx.$('play').dispatch('click'); await settle();
  return calls;
}
const module = (cells) => ({ name: 'M', loop: { an: true }, gruppen: [{ id: 'g', maschine: { typ: 'takt16' } }], spuren: [{ id: 's1', mzellen: cells, clips: [] }] });

test('PLAY of a machine module launches the shown pattern of the machine as well as the transport', async () => {
  const calls = await press(module([null, { laenge_beats: 4 }]), 2);
  assert.deepEqual(calls, [['/maschine/start', { platz: 1, muster: 2 }], ['/proj/transport', { aktion: 'start', beat: 0 }]]);
});

test('an empty pattern is not launched (a launch of it would stop the machine), a module without machine only starts the transport', async () => {
  assert.deepEqual((await press(module([{ laenge_beats: 4 }]), 3)).map((c) => c[0]), ['/proj/transport']);
  assert.deepEqual((await press({ name: 'M', loop: { an: true }, gruppen: [], spuren: [] }, 1)).map((c) => c[0]), ['/proj/transport']);
});
