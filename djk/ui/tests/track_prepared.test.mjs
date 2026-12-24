// Prepared automation tracks: POST /spur {prepare} checks and stores a track under its name without playing it, {start: name} plays it on the next
// phrase (or a named bar), GET /spur?prepared=1 lists them, {discard: name} removes one. The files outlive a restart of the page server.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { echterServer } from './support/echter_server.mjs';
import { belegeTestInstanz } from './support/instance.mjs';

belegeTestInstanz();
const CYPHER = { 'x-djk-quelle': 'cypher' };
const FAHRTEN = [{ ziel: 'deck/1/filter', ab_takt: 1, takte: 2, nach: 0.5 }];

async function server(t, ordner, versatz) {
  const s = await echterServer(t, 'sp', versatz);
  s.o.opt.preparedDir = ordner;
  s.o.kern.uhr = { beat: 16, bpm: 120, mono_ns: 0 };
  s.o.warteQuittung = async () => ({ status: 1, grund: '' });
  s.teile = () => s.log.filter((z) => z.typ === 'an_kern' && z.adresse === '/k/teil');
  s.spur = (d) => s.post('/spur', d, CYPHER);
  s.liste = async (frage = '') => (await fetch(`${s.url}/spur${frage}`)).json();
  return s;
}

test('prepare stores a checked track without playing it; its name starts it on the next phrase, also after a restart', async (t) => {
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'spur-prepared-'));
  t.after(() => fs.rmSync(ordner, { recursive: true, force: true }));
  const a = await server(t, ordner, 20);
  let r = await a.spur({ prepare: true, spur: { name: 'drop', fahrten: FAHRTEN } });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual([r.j.ok, r.j.prepared, r.j.anker_beat], [true, 'drop', undefined]);
  assert.equal(a.teile().length, 0, 'nothing sent');
  assert.deepEqual(await a.liste(), [], 'not running');
  assert.deepEqual((await a.liste('?prepared=1')).map((x) => [x.name, x.fahrten.length]), [['drop', 1]]);
  await a.o.stoppe();

  const b = await server(t, ordner, 21);
  r = await b.spur({ start: 'drop' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual([r.j.name, r.j.anker_beat, r.j.anker_takt], ['drop', 32, 9], 'the next phrase');
  assert.deepEqual(b.teile().map((z) => [z.felder.pfad, z.felder.ab_beat]), [['deck/1/filter', 32]]);
  assert.equal((await b.spur({ start: 'drop' })).j.fehler, 'laeuft');
  await b.post('/spur/stopp', { name: 'drop' }, CYPHER);
  r = await b.spur({ start: 'drop', anker_takt: 21 });
  assert.equal(r.j.anker_takt, 21, 'a named bar, and the prepared one is still there');
});

test('an unknown name, a track that fails its check and a discarded one', async (t) => {
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'spur-prepared-'));
  t.after(() => fs.rmSync(ordner, { recursive: true, force: true }));
  const s = await server(t, ordner, 22);
  let r = await s.spur({ start: 'nix' });
  assert.deepEqual([r.code, r.j.fehler, r.j.prepared], [404, 'not_prepared', []]);
  r = await s.spur({ prepare: true, spur: { name: 'bad', fahrten: [{ ziel: 'maschine/1/muster', ab_takt: 1, nach: 1 }] } });
  assert.ok(r.code >= 400, JSON.stringify(r.j));
  assert.deepEqual(await s.liste('?prepared=1'), [], 'nothing stored');
  assert.equal((await s.spur({ prepare: true, spur: { name: 'ok', fahrten: FAHRTEN } })).code, 200);
  assert.equal((await s.spur({ start: '../ok' })).code, 400);
  // a stream the human holds now can still be prepared; the start asks for AUTO
  fs.mkdirSync(`${s.muster}1`, { recursive: true });
  assert.equal((await s.post('/strudel/autonom', { an: false, strom: 1 })).code, 200);
  assert.equal((await s.spur({ prepare: true, spur: { name: 'held', fahrten: [{ ziel: 'strom:1', ab_takt: 1, muster: 's("hh*8")' }] } })).code, 200);
  assert.equal((await s.spur({ start: 'held' })).j.fehler, 'auto_aus');
  assert.deepEqual((await s.spur({ discard: 'ok' })).j, { ok: true, discarded: 'ok' });
  assert.equal((await s.spur({ discard: 'ok' })).code, 404);
});
