// Gap rank 34: the page can close the open project (POST /proj/schliessen) through the same live-container question as an open.
import test from 'node:test';
import assert from 'node:assert/strict';
import { schliesseProjekt, CLOSE_FRAGE } from '../public/production/project_choice.js';
import { standardHost } from '../public/browser/host.js';

const laeuft = { status: 409, j: { fehler: 'live_laeuft', text: 'the live container is running while a deck plays' } };

test('closes with an empty body and reports ok; the route answers {slug}', async () => {
  const f = [];
  const r = await schliesseProjekt(async (w, k) => { f.push([w, k]); return { status: 200, j: { slug: 'beat' } }; }, () => { throw new Error('no question expected'); });
  assert.deepEqual(f, [['/proj/schliessen', {}]]);
  assert.deepEqual(r, { ok: true, slug: 'beat' });
});

test('nothing open is not an error (the route answers {slug: null})', async () => {
  const r = await schliesseProjekt(async () => ({ status: 200, j: { slug: null } }), () => true);
  assert.deepEqual(r, { ok: true, slug: null });
});

test('a running live container asks once with the close wording, then repeats with bestaetigt', async () => {
  const f = [], fragen = [];
  const r = await schliesseProjekt(async (w, k) => { f.push(k); return k.bestaetigt ? { status: 200, j: { slug: 'live' } } : laeuft; }, (t) => { fragen.push(t); return true; });
  assert.deepEqual(f, [{}, { bestaetigt: true }]);
  assert.deepEqual(fragen, [CLOSE_FRAGE]);
  assert.match(CLOSE_FRAGE, /Close/);
  assert.equal(r.ok, true);
});

test('declined: nothing is sent again and the result carries no text', async () => {
  const f = [];
  const r = await schliesseProjekt(async (w, k) => { f.push(k); return laeuft; }, async () => false);
  assert.deepEqual(f, [{}]);
  assert.deepEqual(r, { ok: false });
});

test('any other refusal gives the text of the route', async () => {
  const r = await schliesseProjekt(async () => ({ status: 409, j: { fehler: 'beschaeftigt', text: 'a freeze is running' } }), () => true);
  assert.deepEqual(r, { ok: false, text: 'a freeze is running' });
  const weg = await schliesseProjekt(async () => ({ status: 0, j: { fehler: 'netz', text: 'fetch failed' } }), () => true);
  assert.equal(weg.ok, false);
  assert.equal(weg.text, 'fetch failed');
});

test('the standard browser host closes through the route and tells the view to read again; a view may bring its own', async () => {
  const f = []; let gewechselt = 0;
  const h = standardHost('dj', { holeJson: async (w, k) => { f.push([w, k]); return { status: 200, j: { slug: 'beat' } }; }, nachWechsel: () => { gewechselt++; } });
  assert.deepEqual(await h.schliesse(), { ok: true, slug: 'beat' });
  assert.deepEqual(f, [['/proj/schliessen', {}]]);
  assert.equal(gewechselt, 1);
  const eigen = standardHost('produktion', { schliesse: async () => ({ ok: true, eigen: true }) });
  assert.equal((await eigen.schliesse()).eigen, true);
});

test('the production host awaits the reload of /proj/aktuell before it answers, so the PROJECTS row never keeps "open"', async () => {
  const { schliesseUndLade } = await import('../public/production/project_choice.js');
  let geladen = false;
  const ladeAktuell = () => new Promise((fertig) => setTimeout(() => { geladen = true; fertig(); }, 20));
  const r = await schliesseUndLade(async () => ({ status: 200, j: { slug: 'beat' } }), ladeAktuell, () => true);
  assert.equal(r.ok, true);
  assert.equal(geladen, true, 'the reload had finished when the host answered');
  let nochmal = 0;
  const abgelehnt = await schliesseUndLade(async () => ({ status: 409, j: { fehler: 'beschaeftigt', text: 'a freeze is running' } }), () => { nochmal++; }, () => true);
  assert.equal(abgelehnt.ok, false);
  assert.equal(nochmal, 0, 'a refused close reloads nothing');
});
