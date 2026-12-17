// PRODUCTION: the FIND SOUND binder (production/sound_runde_bindung.js) against the DOM stand-in with a minimal ctx: the button sits after ANALYZE
// before the master meter, is off without a project, opens the window of werkbank/sound_runde.js for the selected Cypher Modular track and starts the
// round for it; another kind of track shows the hint and starts nothing.
import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

installiere();
const { bindeKlangRundeProduktion } = await import('../public/production/sound_runde_bindung.js');
const { bindeAnalyseProduktion } = await import('../public/production/analysis_bindung.js');
const ruhe = async () => { for (let i = 0; i < 12; i++) await new Promise((ok) => setImmediate(ok)); };
const LAGE = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'klang_runde_lage.json'), 'utf8'));

const projekt = () => ({ name: 'P', rev: 4, tempo_bpm: 120, taktart: [4, 4], loop: { an: false, von_beat: 0, bis_beat: 8 }, master: { fader_db: 0 }, gruppen: [], returns: [],
  spuren: [
    { id: 's1', nr: 1, name: 'Bass', art: 'instrument', clips: [], geraet: { art: 'intern', name: 'bk', graph: 'acid', parameter: {} } },
    { id: 's2', nr: 2, name: 'Keys', art: 'instrument', clips: [], geraet: { art: 'intern', name: 'sampler' } }] });

const offene = [];
afterEach(() => { for (const f of offene.splice(0)) f(); });
function aufbau(p, wahl) {
  installiere({ antworten: {
    'POST /proj/klang/runde': (k) => ({ j: { ...structuredClone(LAGE), schritt: k.schritt } }), 'GET /proj/klang/runde': { j: structuredClone(LAGE) },
    'GET /proj/klang/bauwege': { j: { bauwege: [] } }, 'POST /proj/klang/ende': { j: { ok: true } }, 'POST /proj/analyse': { j: { rev: 4, spektrum: null } } } });
  const wurzel = document.createElement('section');
  const leiste = document.createElement('div'), meter = document.createElement('div');
  meter.setAttribute('data-p', 'mastermeter'); leiste.append(meter); wurzel.append(leiste);
  const st = { projekt: p, wahl: null, kopfBeat: 0 };
  const geoeffnet = [];
  const ctx = { st, $: (n) => wurzel.querySelector(`[data-p="${n}"]`), holeJson: async (u, k) => { const r = await fetch(u, { method: 'POST', body: JSON.stringify(k) }); return { status: r.status, j: await r.json() }; },
    holeGet: async (u) => { const r = await fetch(u); return { status: r.status, j: await r.json() }; }, aendere: async () => {}, antwortText: () => '', lies: (k, v) => v, merke: () => {},
    vorBild: [], kopfBeat: () => 0, beimProjekt: [], beiWahl: [], beimSichtwechsel: [], einzelSpur: () => wahl.id,
    fenster: { oeffne: (d) => { geoeffnet.push(d); } } };
  bindeAnalyseProduktion(ctx);
  bindeKlangRundeProduktion(ctx);
  ctx.beimProjekt.forEach((f) => f(p, true));
  return { leiste, meter, ctx, st, geoeffnet };
}

test('the button sits after ANALYZE and before the master meter, nothing else moved', () => {
  const { leiste, meter } = aufbau(projekt(), { id: 's1' });
  const paar = leiste.children[0];
  const namen = paar.children.map((e) => e.getAttribute?.('data-p'));
  assert.deepEqual(namen, ['analyse-auf', 'runde-auf', 'mastermeter']);
  assert.ok(paar.children.includes(meter));
  assert.equal(leiste.children.length, 1);
});

test('without a project the button is off; with one it is on', () => {
  const a = aufbau(null, { id: 's1' });
  assert.equal(a.ctx.$('runde-auf').disabled, true);
  assert.equal(a.ctx.$('runde-auf').textContent, 'FIND SOUND');
  const b = aufbau(projekt(), { id: 's1' });
  assert.equal(b.ctx.$('runde-auf').disabled, false);
});

test('a click opens the window of kind runde; the window starts a round for the selected Cypher Modular track', async () => {
  const { ctx, geoeffnet } = aufbau(projekt(), { id: 's1' });
  ctx.$('runde-auf').dispatch('click');
  assert.equal(geoeffnet.length, 1);
  assert.equal(geoeffnet[0].id, 'runde');
  assert.equal(geoeffnet[0].pruefe(), true);
  const koerper = document.createElement('div');
  const zu = geoeffnet[0].bauen(koerper, { schliesse: () => {} });
  if (typeof zu?.zu === 'function') offene.push(zu.zu);
  await ruhe();
  const runden = attrappe.anrufe.filter((a) => a.methode === 'POST' && a.url === '/proj/klang/runde');
  assert.equal(runden.length, 1);
  assert.equal(runden[0].koerper.spur_id, 's1');
});

test('another kind of track shows the hint and starts no round', async () => {
  const { ctx, geoeffnet } = aufbau(projekt(), { id: 's2' });
  ctx.$('runde-auf').dispatch('click');
  const koerper = document.createElement('div');
  geoeffnet[0].bauen(koerper, { schliesse: () => {} });
  await ruhe();
  assert.equal(attrappe.anrufe.filter((a) => a.url === '/proj/klang/runde' && a.methode === 'POST').length, 0);
  assert.match(koerper.textContent, /Select a track with a Cypher Modular instrument/);
});
