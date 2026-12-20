// Workbench: the breadcrumb module > machine of the top bar and the way back from the machine to the module. Run against the DOM stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

installiere();
const { bindeWerkbank } = await import('../public/werkbank/werkbank.js');

const post = (w, k) => fetch(w, { method: 'POST', body: JSON.stringify(k) });
const ruhe = async () => { for (let i = 0; i < 16; i++) await new Promise((ok) => setImmediate(ok)); };

const basis = { name: 'Mach', rev: 3, werkbank: { schema: 1 }, tempo_bpm: 130, taktart: [4, 4], loop: { an: true, von_beat: 0, bis_beat: 16 } };
const ohne = () => ({ ...basis, gruppen: [], spuren: [{ id: 's1', nr: 1, name: 'Drums', art: 'instrument', clips: [] }] });
const mit = (typ = 'rb338', name = 'Mach') => ({ ...basis, name, gruppen: [{ id: 'g1', name: `${typ} ${name}`, maschine: { typ, raster: 'takt' } }],
  spuren: [{ id: 'm1', nr: 1, name: 'M1.1', art: 'instrument', ausgang: { art: 'gruppe', id: 'g1' }, clips: [], mzellen: [] }] });
const STAND = { 1: { gruppe_id: 'g1', typ: 'rb338', raster: 'takt', swing: 0, perform: false, laenge_steps: 16, fill: 0,
  lauf: { muster: null, ab_beat: 0, wartend: null, durchlauf: null }, spuren: [{ spur_id: 'm1', name: 'M1.1', zellen: Array(16).fill(null) }] }, 2: null, 3: null, 4: null, modul: true };

let wurzel, w;
const $w = (n) => wurzel.querySelector(`[data-w="${n}"]`);
async function aufbau(p) {
  installiere({ antworten: { 'GET /proj/aktuell': { j: p ? { slug: 'mach', projekt: p } : { slug: null } }, 'GET /proj/liste': { j: [] },
    'GET /proj/werkbank/vorlagen': { j: { vorlagen: [] } }, 'GET /seq/geraet': { j: { art: 'bk', regler: [], klaenge: [] } }, 'GET /geraete/panel': { j: {} },
    'GET /maschine/stand': { j: STAND } } });
  wurzel = document.createElement('section');
  w = bindeWerkbank({ post, wurzel, frage: () => true });
  w.zeige(); await ruhe();
}
const aktiv = (b) => b.getAttribute('aria-current') === 'true';

test('a module without a machine has only its name in the bar: no machine crumb', async () => {
  await aufbau(ohne());
  assert.equal($w('krume-maschine').hidden, true);
  assert.equal($w('name').textContent, 'Mach');
});

test('a module with a machine shows module > machine, the machine level is the current one', async () => {
  await aufbau(mit());
  assert.equal($w('krume-maschine').hidden, false);
  assert.equal($w('krume-maschine').textContent, 'RB-338');
  assert.equal(aktiv($w('krume-maschine')), true);
  assert.equal($w('maschine').classList.contains('w-ma-zu'), false, 'the machine region is shown');
  assert.equal($w('krume-modul').textContent, 'Mach');
  assert.equal(aktiv($w('krume-modul')), false);
});

test('the module crumb and BACK go to the module level (the machine region closes), the machine crumb comes back', async () => {
  await aufbau(mit('takt16'));
  assert.equal($w('krume-maschine').textContent, 'TAKT-16');
  $w('krume-modul').dispatch('click'); await ruhe();
  assert.equal($w('maschine').classList.contains('w-ma-zu'), true);
  assert.equal(aktiv($w('krume-modul')), true);
  assert.equal(aktiv($w('krume-maschine')), false);
  $w('krume-maschine').dispatch('click'); await ruhe();
  assert.equal($w('maschine').classList.contains('w-ma-zu'), false);
  assert.equal(aktiv($w('krume-maschine')), true);
  const zurueck = $w('ma-zurueck');
  assert.ok(zurueck, 'the machine region carries a BACK key');
  assert.match(zurueck.textContent, /Mach/);
  zurueck.dispatch('click'); await ruhe();
  assert.equal($w('maschine').classList.contains('w-ma-zu'), true);
});

test('another module, or a machine that arrives, starts on the machine level', async () => {
  await aufbau(mit());
  $w('krume-modul').dispatch('click'); await ruhe();
  w.ctx.uebernimm('andere', mit('rb338', 'Andere'));
  assert.equal($w('maschine').classList.contains('w-ma-zu'), false, 'a module that is opened shows its machine');
  assert.equal($w('krume-modul').textContent, 'Andere');
  // a module without a machine: the level does not matter and the crumb is gone; a machine that arrives later opens the machine level
  w.ctx.uebernimm('andere', { ...ohne(), name: 'Andere', rev: 9 });
  assert.equal($w('krume-maschine').hidden, true);
  w.ctx.uebernimm('andere', { ...mit('lowline', 'Andere'), rev: 10 });
  assert.equal($w('krume-maschine').textContent, 'LOWLINE');
  assert.equal(aktiv($w('krume-maschine')), true);
});

test('NEW MACHINE from the module level brings the machine into view', async () => {
  await aufbau(mit());
  $w('krume-modul').dispatch('click'); await ruhe();
  attrappe.antworten['POST /maschine/neu'] = { j: { ok: true } };
  await w.ctx.neueMaschine({ name: 'x', typ: 'takt16' });
  assert.equal($w('maschine').classList.contains('w-ma-zu'), false);
});
