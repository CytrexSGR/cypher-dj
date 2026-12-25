// The dub desk inside a real page server (no core: its words are fed in). What a unit test of the area cannot show: that POST /regler reaches the
// morph, that a channel on FX3 reaches the desk, and that a desk key can be learned on a pad and then holds and releases.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { echterServer, hol } from './support/echter_server.mjs';
import { stapel } from './support/media_library.mjs';
import { warteBis } from './support/proj_context.mjs';
import { ruf } from './support/proj_stack.mjs';

const CYPHER = { 'x-djk-quelle': 'cypher' };
const rows = (log, from) => Object.fromEntries(log.slice(from).filter((z) => z.typ === 'an_kern' && z.adresse === '/k/teil').map((z) => [z.felder.pfad, z.felder.nach]));

test('a filter he moves through POST /regler morphs every time; the agent through the same route does not', async (t) => {
  const { o, post, url, log } = await echterServer(t, 'desk', 1);
  const core = (pfad, wert, halter) => o.vomKern({ adresse: '/e/regler', felder: { pfad, wert, halter } });
  const state = async () => (await (await hol(`${url}/controller/desk`)).json()).morph;
  // a write as the core reports it: the old value with the writer, then the new one as free
  const write = async (pfad, old, nach, headers) => {
    const r = await post('/regler', { pfad, nach, ab: 'jetzt' }, headers);
    assert.equal(r.code, 200, JSON.stringify(r.j));
    core(pfad, old, headers ? 'cypher' : 'andreas');
    core(pfad, nach, 'frei');
  };
  core('deck/2/filter', 0, 'frei');   // the server already knows both rows
  core('deck/1/filter', 0, 'frei');
  let old = 0;
  for (const next of [0.6, -0.4]) {   // the same knob, two rounds
    await post('/controller/desk/morph', { store: 'a' });
    await write('deck/2/filter', old, next);
    await write('deck/1/filter', 0, 0.5, CYPHER);
    await post('/controller/desk/morph', { store: 'b' });
    assert.equal((await state()).knobs, 1, 'his filter takes part, the one the agent moved does not');
    const from = log.length;
    await post('/controller/desk/morph', { x: 0 });
    assert.deepEqual(rows(log, from), { 'deck/2/filter': old });
    core('deck/2/filter', old, 'frei');
    core('deck/1/filter', 0, 'frei');
  }
});

test('a desk key is learned on a pad in the CONTROLLERS window and holds as long as the pad', async (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-lernen-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const konfigPfad = path.join(d, 'geraete.json');
  const { o, url, log } = await stapel(t, { geraete: { konfigPfad, kantenPfad: path.join(d, 'kanten'), cacheMs: 0 }, lernen: { ordner: path.join(d, 'controller'), geraeteKonfig: konfigPfad } });
  const post = (pfad, daten) => ruf(url, 'POST', pfad, daten);
  const list = (await ruf(url, 'GET', '/register/ziele?prefix=modul/desk/')).j.ziele;
  assert.ok(list.some((z) => z.pfad === 'modul/desk/echo/A' && z.art === 'aktion'), 'the picker of a pad offers it');
  assert.equal((await post('/geraete/midi', { profil: 'midi-controller', port: 'X:Y' })).code, 200);
  const r = await post('/lernen/setzen', { pfad: 'modul/desk/bass/A', platz: 1, kanal: 10, nr: 36, typ: 'note' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.zuordnungen.map((z) => [z.pfad, z.art]), [['modul/desk/bass/A', 'taste']]);
  const pad = (wert) => o.vomKern({ adresse: '/e/seitenziel', felder: { ziel: 'modul/desk/bass/A', wert, quelle: 1 } });
  let from = log.length;
  pad(1);
  assert.deepEqual(rows(log, from), { 'deck/1/kill/tief': 1 });
  from = log.length;
  pad(0);   // let go in the last quarter of a beat it comes with the next beat, and the stand-in core's clock runs
  await warteBis(() => Object.keys(rows(log, from)).length > 0, 2000);
  assert.deepEqual(rows(log, from), { 'deck/1/kill/tief': 0 });
});

// A release dropped as too late leaves the send fully open; a row a hardware knob holds refuses every part for 32 beats (core flow.cpp).
test('a learned send throw writes as his hand: a late part still runs, and a send he turned by knob is let free first', async (t) => {
  const { o, log } = await echterServer(t, 'desk', 1);
  o.vomKern({ adresse: '/e/regler', felder: { pfad: 'deck/1/send/1', wert: -12, halter: 'mensch' } });
  const sent = (from) => log.slice(from).filter((z) => z.typ === 'an_kern' && (z.adresse === '/k/teil' || z.adresse === '/k/hand/frei'));
  const pad = async (wert) => {
    const from = log.length;
    o.vomKern({ adresse: '/e/seitenziel', felder: { ziel: 'modul/throw/deck/1/send/1', wert, quelle: 1 } });
    await warteBis(() => sent(from).some((z) => z.adresse === '/k/teil'), 2000);
    return sent(from);
  };
  const press = await pad(1);
  assert.deepEqual(press.map((z) => z.adresse), ['/k/hand/frei', '/k/teil']);
  assert.equal(press[0].felder.pfade, 'deck/1/send/1');
  const release = (await pad(0)).at(-1).felder;
  assert.deepEqual([release.pfad, release.nach, release.politik, release.hoerschein, release.quelle], ['deck/1/send/1', -12, 1, 'hand', 'andreas']);
});
