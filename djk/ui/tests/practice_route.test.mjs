// The practice room on a running page server (core stand-in): GET and POST /practice, the machines on two empty places of the live project,
// the way back on the disk, the one key, and the learn forwarder that leaves that key alone.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { TMP, postJson, stapel, warte, bis } from './server_test_help.mjs';
import { werksGraphen } from './support/machine_graphs.mjs';

after(() => fs.rmSync(TMP, { recursive: true, force: true }));

test('start borrows two empty places with factory machines, leaving gives them back; the key steps on', async (t) => {
  werksGraphen(t);
  const hc = fs.mkdtempSync(path.join(TMP, 'practice-'));
  const { o, log, url } = await stapel(t, [], { live: true, hotcueOrdner: hc });
  const places = () => o.proj.zugang.offen().projekt.plaetze.map((p) => p.typ);
  const view = async () => (await fetch(`${url}/practice`)).json();
  const sent = (adresse) => log.filter((z) => z.typ === 'an_kern' && z.adresse === adresse);
  const before = places();
  const boxes = async () => (await fetch(`${url}/maschine/boxen`)).json();
  const boxesBefore = await boxes();

  const idle = await view();
  assert.deepEqual([idle.active, idle.card, idle.lamp], [false, 'bass-one', 'off']);
  assert.equal((await postJson(url, '/practice', { aktion: 'dance' })).code, 400);

  const started = await postJson(url, '/practice', { aktion: 'start' });
  assert.equal(started.code, 200);
  assert.equal(started.j.active, true, started.j.sentence);
  assert.equal(started.j.channels.length, 2);
  for (const channel of started.j.channels) {
    assert.equal(before[channel - 1], 'leer', 'only an empty place is taken');
    assert.equal(places()[channel - 1], 'maschine');
  }
  assert.ok(fs.existsSync(path.join(hc, 'practice_restore.json')));
  assert.ok(sent('/k/arr/zelle_start').length > 0, 'the first machine is started');
  assert.ok(sent('/k/teil').some((z) => z.felder.pfad.endsWith('/kill/tief') && z.felder.nach === 1), 'its bass is out');
  assert.deepEqual(o.practice.ownStrips().length, 2);

  // the one key on the controller: a short press steps on to the swap
  const key = (wert) => o.vomKern({ adresse: '/e/seitenziel', felder: { ziel: 'modul/practice/key', wert, quelle: 1, sample: 0, beat: 0 } });
  key(1); key(0);
  await bis(async () => (await view()).card === 'bass-swap', 5000);
  assert.equal((await view()).card, 'bass-swap');
  await o.practice.idle();
  assert.equal(log.filter((z) => z.typ === 'lernziel_abgelehnt').length, 0, 'the learn forwarder leaves the practice key alone');

  const left = await postJson(url, '/practice', { aktion: 'stop' });
  assert.equal(left.j.active, false);
  await warte(20);
  assert.deepEqual(places(), before);
  assert.deepEqual(await boxes(), boxesBefore, 'an untouched practice machine leaves no backup box among his');
  assert.ok(!fs.existsSync(path.join(hc, 'practice_restore.json')));
  assert.deepEqual(o.practice.ownStrips(), []);
});
