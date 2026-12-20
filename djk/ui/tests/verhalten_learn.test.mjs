// Channel behaviour targets on a controller (Q1 of the channel behaviour plan): the learn kind of modul/strudel/... paths, the list
// GET /register/ziele?prefix=modul/strudel, and POST /lernen/setzen storing a knob as absolut and a switch as taste.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { Router } from '../http/router.ts';
import { json } from '../http/transport.ts';
import { registerBereich } from '../areas/controller/register.ts';
import { zielArt } from '../areas/learn/targets.ts';
import { VERHALTEN_PFADE } from '../verhalten/targets.ts';
import { stapel } from './support/media_library.mjs';
import { ruf } from './support/proj_stack.mjs';

test('zielArt: behaviour knobs are regler, behaviour switches are schalter, an unknown stream is no target', () => {
  assert.equal(zielArt('modul/strudel/verhalten/kopplung'), 'regler');
  assert.equal(zielArt('modul/strudel/3/verhalten/eigensinn'), 'regler');
  assert.equal(zielArt('modul/strudel/verhalten/an'), 'schalter');
  assert.equal(zielArt('modul/strudel/2/verhalten/rolle'), 'schalter');
  assert.equal(zielArt('modul/strudel/4/verhalten/rolle'), null, 'stream 4 does not exist');
  assert.equal(zielArt('modul/strudel/3/verhalten/tempo'), null);
});

async function registerStapel(t) {
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-verhalten-register-'));
  t.after(() => fs.rmSync(ordner, { recursive: true, force: true }));
  const router = new Router();
  router.melde(registerBereich({ log: () => {} , quelle: () => 'andreas' }, { ordner, aktiv: () => 'pult', midiPort: () => null, host: () => ({}), usb: () => [] }));
  const server = http.createServer(async (q, a) => {
    const url = new URL(q.url ?? '/', 'http://127.0.0.1');
    const r = router.finde(q.method ?? '', url.pathname);
    if (!r) return json(a, 404, { fehler: 'keine_route' });
    await r.handler(q, a, url);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}`;
}

test('GET /register/ziele?prefix=modul/strudel lists every behaviour target with its art; without a prefix only the knobs', async (t) => {
  const url = await registerStapel(t);
  const mit = await (await fetch(`${url}/register/ziele?prefix=modul/strudel`)).json();
  const vh = mit.ziele.filter((z) => z.einheit === 'verhalten');
  assert.deepEqual(vh.map((z) => z.pfad), [...VERHALTEN_PFADE]);
  assert.deepEqual(vh.find((z) => z.pfad === 'modul/strudel/verhalten/kopplung'), { pfad: 'modul/strudel/verhalten/kopplung', einheit: 'verhalten', art: 'regler', name: 'Behaviour: all streams kopplung' });
  assert.equal(vh.find((z) => z.pfad === 'modul/strudel/3/verhalten/an').art, 'schalter');
  const ohne = await (await fetch(`${url}/register/ziele?q=verhalten&limit=200`)).json();
  assert.ok(ohne.ziele.length > 0);
  assert.ok(ohne.ziele.every((z) => z.art === 'regler'), 'switches only with a prefix');
});

test('POST /lernen/setzen stores a behaviour knob as absolut and a behaviour switch as taste', async (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-verhalten-lernen-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const konfigPfad = path.join(d, 'geraete.json'), ordner = path.join(d, 'controller');
  const { url } = await stapel(t, { geraete: { konfigPfad, kantenPfad: path.join(d, 'kanten'), cacheMs: 0 }, lernen: { ordner, geraeteKonfig: konfigPfad } });
  assert.equal((await ruf(url, 'POST', '/geraete/midi', { profil: 'midi-controller', port: 'X:Y' })).code, 200);
  const knopf = await ruf(url, 'POST', '/lernen/setzen', { pfad: 'modul/strudel/verhalten/kopplung', platz: 1, kanal: 1, nr: 21 });
  assert.equal(knopf.code, 200, JSON.stringify(knopf.j));
  const taste = await ruf(url, 'POST', '/lernen/setzen', { pfad: 'modul/strudel/3/verhalten/an', platz: 1, kanal: 1, nr: 40, typ: 'note' });
  assert.equal(taste.code, 200, JSON.stringify(taste.j));
  const eintraege = JSON.parse(fs.readFileSync(path.join(ordner, 'lernen.json'), 'utf8')).eintraege;
  assert.deepEqual(eintraege.map((e) => [e.ziel, e.art]), [['modul/strudel/verhalten/kopplung', 'absolut'], ['modul/strudel/3/verhalten/an', 'taste']]);
});
