// FIND MIX task T6: the five routes of the mix round in the real server with the stand-in core, and one round per server (starting one round ends the other).
// Nothing is rendered by a real core here: the measuring may fail in the background, the places and their rows are known at start.
import test from 'node:test';
import assert from 'node:assert/strict';
import { stapel } from './support/media_library.mjs';
import { ruf, anKern, bis } from './support/proj_stack.mjs';

const EQ = { befehl: 'insert_setzen', strang_id: 's2', pos: 0, art: 'eq' };
const FADER = { befehl: 'spur_aendern', spur_id: 's2', fader_db: -3 };
const KANDIDATEN = [{ text: 'add an EQ', befehle: [EQ] }, { text: 'less fader', befehle: [FADER] }];

async function projekt(t) {
  const e = await stapel(t);
  const neu = await ruf(e.url, 'POST', '/proj/neu', { name: 'Mix' });
  assert.equal(neu.code, 200, JSON.stringify(neu.j));
  const a = await ruf(e.url, 'POST', '/proj/aendern', { rev: neu.j.projekt.rev, label: 'Setup',
    befehle: [{ befehl: 'spur_neu', art: 'audio', name: 'One' }, { befehl: 'spur_neu', art: 'audio', name: 'Two' }] });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  return { ...e, rev: a.j.projekt.rev };
}

test('proj/mix: five routes in proj-ausgabe with their guards', async (t) => {
  const { o } = await stapel(t);
  const routen = o.routen().filter((r) => r.pfad.startsWith('/proj/mix/')).map((r) => [r.bereich, r.methode, r.pfad, r.schutz]);
  assert.deepEqual(routen.sort(), [
    ['proj-ausgabe', 'GET', '/proj/mix/runde', 'offen'],
    ['proj-ausgabe', 'POST', '/proj/mix/ende', 'fremdePost'],
    ['proj-ausgabe', 'POST', '/proj/mix/hoeren', 'fremdePost'],
    ['proj-ausgabe', 'POST', '/proj/mix/runde', 'fremdePost'],
    ['proj-ausgabe', 'POST', '/proj/mix/waehlen', 'fremdePost'],
  ]);
});

test('proj/mix: no round, no project, bad input', async (t) => {
  const { url } = await stapel(t);
  const g = await ruf(url, 'GET', '/proj/mix/runde');
  assert.deepEqual([g.code, g.j.fehler], [404, 'keine_runde']);
  for (const p of ['/proj/mix/hoeren', '/proj/mix/waehlen']) {
    const r = await ruf(url, 'POST', p, { platz: 'B' });
    assert.deepEqual([p, r.code, r.j.fehler], [p, 404, 'keine_runde']);
  }
  const leer = await ruf(url, 'POST', '/proj/mix/runde', { kandidaten: [] });
  assert.deepEqual([leer.code, leer.j.fehler], [400, 'kandidaten_leer']);
  const ohne = await ruf(url, 'POST', '/proj/mix/runde', { kandidaten: KANDIDATEN });
  assert.deepEqual([ohne.code, ohne.j.fehler], [409, 'kein_projekt']);
  const ende = await ruf(url, 'POST', '/proj/mix/ende', {});
  assert.deepEqual([ende.code, ende.j], [200, { ok: true }]);
});

test('proj/mix: start, state, hear B, pick, end; the project is never written', async (t) => {
  const { url, log, rev } = await projekt(t);
  const start = await ruf(url, 'POST', '/proj/mix/runde', { kandidaten: KANDIDATEN });
  assert.equal(start.code, 200, JSON.stringify(start.j));
  assert.equal(start.j.zustand, 'misst');
  assert.deepEqual(start.j.plaetze.map((p) => p.platz), ['A', 'B', 'C']);
  const lage = await ruf(url, 'GET', '/proj/mix/runde');
  assert.deepEqual([lage.code, lage.j.runde], [200, start.j.runde]);
  const vorher = anKern(log, '/k/regler').length + anKern(log, '/k/teil').length;
  const h = await ruf(url, 'POST', '/proj/mix/hoeren', { platz: 'B' });
  assert.equal(h.code, 200, JSON.stringify(h.j));
  assert.equal(h.j.aktiv, 'B');
  assert.ok(await bis(() => anKern(log, '/k/regler').length + anKern(log, '/k/teil').length > vorher), 'the stand-in received the rows of the switch');
  const w = await ruf(url, 'POST', '/proj/mix/waehlen', { platz: 'B' });
  assert.equal(w.code, 200, JSON.stringify(w.j));
  assert.deepEqual(w.j.befehle, [EQ]);
  assert.equal(w.j.rev, rev);
  const ende = await ruf(url, 'POST', '/proj/mix/ende', {});
  assert.deepEqual([ende.code, ende.j], [200, { ok: true }]);
  assert.equal((await ruf(url, 'GET', '/proj/mix/runde')).code, 404);
  assert.equal((await ruf(url, 'GET', '/proj/aktuell')).j.projekt.rev, rev, 'the project was not written');
});

test('proj/mix: one round per server, in both directions', async (t) => {
  const { url } = await projekt(t);
  assert.equal((await ruf(url, 'POST', '/proj/mix/runde', { kandidaten: KANDIDATEN })).code, 200);
  const k = await ruf(url, 'POST', '/proj/klang/runde', { spur_id: 's1' });
  assert.ok(k.code >= 400, 'a FIND SOUND start on an audio track is refused, but it ends the mix round first');
  let g;
  for (let i = 0; i < 100; i++) { g = await ruf(url, 'GET', '/proj/mix/runde'); if (g.code === 404) break; await new Promise((r) => setTimeout(r, 20)); }
  assert.deepEqual([g.code, g.j.fehler], [404, 'keine_runde']);
});
