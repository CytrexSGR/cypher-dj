// LOAD SOUND against the REAL answers of POST /proj/bk/laden (ProjSitzung.bkLaden): the page must show what the server says about a failed or hinted slot.
// The answer is produced by the real session (stub core, as in proj_bk_open.test.mjs) and handed to ladeSound unchanged: no invented shape.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { pruefKontext, sitzung } from './support/proj_context.mjs';
import { Projekte } from '../project/storage.ts';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

const HASH = 'b'.repeat(64);
let ladeSound;
before(async () => {
  installiere({ html: '<div id="meldung"></div>' });
  ({ ladeSound } = await import('../public/graphs_view.js'));
});
function aufbau(t, { hash = { 'juno-pad-dyn': HASH }, opt = {} } = {}) {
  const k = pruefKontext({ baukasten: true });
  const e = sitzung(t, { arrFristMs: 30, ...opt }, k);
  const pr = new Projekte(e.wurzel);
  const { slug, projekt } = pr.lege('Snap');
  projekt.baukasten = [{ id: 'erz2', graph: 'juno-pad-dyn', regler: Array(8).fill(0.5), sha256: HASH }];
  pr.speichere(slug, projekt);
  Object.assign(k.bk.hash, hash);
  return { ...e, k, slug };
}
/** Opens the project, takes the real answer of the explicit load and lets the page show it. */
async function zeige(a) {
  assert.equal((await a.s.oeffnen(a.slug, 'andreas')).code, 200);
  const echt = await a.s.bkLaden({ kanaele: ['erz/2'] }, 'andreas');
  assert.equal(echt.code, 200);
  attrappe.antworten['POST /proj/bk/laden'] = { code: 200, j: echt.j };
  await ladeSound('erz/2');
  return { echt: echt.j.baukasten[0], text: document.querySelector('#meldung').textContent, klasse: document.querySelector('#meldung').className };
}

test('real answer: no core (kein_kern) is shown red with the text of the server', async (t) => {
  const a = aufbau(t);
  a.k.bk.kernDa = false;
  const r = await zeige(a);
  assert.equal(r.echt.ok, false); assert.equal(r.echt.grund, 'kein_kern');
  assert.ok(r.echt.text, 'the route gives a text');
  assert.ok(r.text.includes(r.echt.text), `the page shows "${r.echt.text}", got "${r.text}"`);
  assert.equal(r.klasse, 'fehler');
});

test('real answer: a refused graph (bk_abgelehnt) is shown red', async (t) => {
  const a = aufbau(t);
  a.k.bk.antwort = () => ({ code: 409, j: { fehler: 'bk_abgelehnt' } });   // the graph bridge refuses
  const r = await zeige(a);
  assert.equal(r.echt.ok, false);
  assert.ok(r.text.includes(r.echt.text), `got "${r.text}"`);
  assert.equal(r.klasse, 'fehler');
});

test('real answer: a missing graph file (bk_graph_fehlt, ok:false, only a hint) is shown red', async (t) => {
  const a = aufbau(t, { hash: {} });
  const r = await zeige(a);
  assert.equal(r.echt.hinweis, 'bk_graph_fehlt'); assert.equal(r.echt.ok, false);
  assert.ok(r.text.includes(r.echt.hinweis_text), `got "${r.text}"`);
  assert.equal(r.klasse, 'fehler');
});

test('real answer: a changed graph file (bk_graph_geaendert, ok:true) is told although the sound loaded', async (t) => {
  const a = aufbau(t, { hash: { 'juno-pad-dyn': 'c'.repeat(64) } });
  const r = await zeige(a);
  assert.equal(r.echt.hinweis, 'bk_graph_geaendert'); assert.equal(r.echt.ok, true);
  assert.ok(r.text.includes(r.echt.hinweis_text), `got "${r.text}"`);
});
