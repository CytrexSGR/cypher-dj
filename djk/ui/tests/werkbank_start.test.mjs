// Workbench: the first step of an empty module (region `start`) and the shelf that opens for it. Run against the DOM stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

installiere();
const { bindeWerkbank } = await import('../public/werkbank/werkbank.js');
const { modulLeer, START_TEXT } = await import('../public/werkbank/start.js');

const post = (w, k) => fetch(w, { method: 'POST', body: JSON.stringify(k) });
const ruhe = async () => { for (let i = 0; i < 16; i++) await new Promise((ok) => setImmediate(ok)); };
const POSTS = (weg) => attrappe.anrufe.filter((a) => a.methode === 'POST' && a.url === weg);

const basis = { name: 'test', rev: 1, werkbank: { schema: 1 }, tempo_bpm: 120, taktart: [4, 4], loop: { an: true, von_beat: 0, bis_beat: 16 } };
const leer = () => ({ ...basis, spuren: [], gruppen: [] });
const mitSpur = () => ({ ...basis, spuren: [{ id: 's1', nr: 1, name: 'Drums', art: 'instrument', clips: [] }] });
const mitMaschine = () => ({ ...basis, gruppen: [{ id: 'g1', name: 'RB-338 test', maschine: { typ: 'rb338', raster: 'takt' } }],
  spuren: [{ id: 'm1', nr: 1, name: 'M1.1', art: 'instrument', ausgang: { art: 'gruppe', id: 'g1' }, clips: [], mzellen: [] }] });

let wurzel, w;
const $w = (n) => wurzel.querySelector(`[data-w="${n}"]`);
async function aufbau(p, antworten = {}) {
  installiere({ antworten: { 'GET /proj/aktuell': { j: p ? { slug: 'test', projekt: p } : { slug: null } }, 'GET /proj/liste': { j: [] },
    'GET /proj/werkbank/vorlagen': { j: { vorlagen: [] } }, 'GET /seq/geraet': { j: { art: 'bk', regler: [], klaenge: [] } }, 'GET /geraete/panel': { j: {} },
    'GET /maschine/stand': { j: { 1: null, modul: true } }, 'GET /graphen': { j: { graphen: [] } }, 'GET /proj/kits': { j: { kits: [] } }, ...antworten } });
  wurzel = document.createElement('section');
  w = bindeWerkbank({ post, wurzel, frage: () => true });
  w.zeige(); await ruhe();
}

test('modulLeer: no track and no machine group', () => {
  assert.equal(modulLeer(leer()), true);
  assert.equal(modulLeer(mitSpur()), false);
  assert.equal(modulLeer(mitMaschine()), false);
  assert.equal(modulLeer({ ...leer(), gruppen: [{ id: 'g1', maschine: { typ: 'takt16' } }] }), false, 'a machine group alone is content');
  assert.equal(modulLeer(null), false, 'no module is not an empty module');
});

test('an empty module shows the first step instead of the empty note grid', async () => {
  await aufbau(leer());
  assert.equal($w('start').hidden, false);
  assert.equal($w('noten').hidden, true, 'the note grid has nothing to say yet');
  assert.ok($w('start').textContent.includes(START_TEXT.titel));
  assert.ok(!$w('start').textContent.includes('No instrument track is selected'));
  assert.equal($w('start-spur').textContent, '+ INSTRUMENT TRACK');
  assert.deepEqual($w('start').querySelectorAll('[data-w="start-maschine"]').map((b) => b.textContent),
    ['NEW MACHINE RB-338', 'NEW MACHINE TAKT-16', 'NEW MACHINE LOWLINE', 'NEW MACHINE RAWLINE', 'NEW MACHINE FREE BOX']);
});

test('a module with a track or a machine, and no module at all, show no first step', async () => {
  await aufbau(mitSpur());
  assert.equal($w('start').hidden, true);
  assert.equal($w('noten').hidden, false);
  await aufbau(mitMaschine());
  assert.equal($w('start').hidden, true);
  await aufbau(null);
  assert.equal($w('start').hidden, true);
});

test('the first step goes away when the first track arrives and comes back with the last one gone', async () => {
  await aufbau(leer());
  w.ctx.uebernimm('test', { ...mitSpur(), rev: 2 });
  assert.equal($w('start').hidden, true);
  assert.equal($w('noten').hidden, false);
  w.ctx.uebernimm('test', { ...leer(), rev: 3 });
  assert.equal($w('start').hidden, false);
});

test('+ INSTRUMENT TRACK of the first step opens the instrument picker at the button', async () => {
  await aufbau(leer());
  const aufrufe = [];
  w.ctx.spurNeuMenue = (anker) => aufrufe.push(anker);
  $w('start-spur').dispatch('click');
  assert.equal(aufrufe.length, 1);
  assert.ok(aufrufe[0] === $w('start-spur'));
});

test('SHELF: INSTRUMENTS of the first step opens the shelf on the instruments tab, without changing the remembered shelf choice', async () => {
  await aufbau(leer());
  assert.equal($w('regal').hidden, true, 'the shelf is closed once a module is open');
  $w('start-regal').dispatch('click'); await ruhe();
  assert.equal($w('regal').hidden, false);
  const tab = $w('regal').querySelectorAll('.w-tab').find((t) => t.classList.contains('on'));
  assert.equal(tab.textContent, 'INSTRUMENTS');
  assert.equal(w.ctx.lies('djk-wb-regal-auf', '0'), '0', 'a closed shelf stays the default of the next module');
  // the SHELF button closes it again
  $w('regal-auf').dispatch('click'); await ruhe();
  assert.equal($w('regal').hidden, true);
});

test('NEW MACHINE of the first step puts the machine into this module', async () => {
  await aufbau(leer(), { 'POST /maschine/neu': { j: { ok: true } } });
  $w('start').querySelectorAll('[data-w="start-maschine"]').find((b) => b.dataset.typ === 'takt16').dispatch('click'); await ruhe();
  assert.deepEqual(POSTS('/maschine/neu').map((a) => a.koerper), [{ platz: 1, typ: 'takt16' }]);
  assert.equal(POSTS('/proj/neu').length, 0);
});
