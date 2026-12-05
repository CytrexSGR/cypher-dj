// Wave 27 P3: GET /proj/versionen?vergleich=a,b on the real server: both ids, "jetzt", the refusals; the plain list is unchanged and nothing is written.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stapel } from './support/media_library.mjs';
import { ruf } from './support/proj_stack.mjs';

async function aufbau(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-vvgl-')); t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const s = await stapel(t, { proj: { arbeitsordner: path.join(d, 'arr'), wurzel: path.join(d, 'projekte') } });
  return s;
}
const spur = async (url, name) => {
  const p = (await ruf(url, 'GET', '/proj/aktuell')).j.projekt;
  const r = await ruf(url, 'POST', '/proj/aendern', { rev: p.rev, label: name, befehle: [{ befehl: 'spur_neu', art: 'audio', name }] });
  assert.equal(r.code, 200, JSON.stringify(r.j));
};

test('GET ?vergleich=a,jetzt names the added track; the plain list answers as before', async (t) => {
  const s = await aufbau(t);
  assert.equal((await ruf(s.url, 'POST', '/proj/neu', { name: 'Vv' })).code, 200);
  const a = (await ruf(s.url, 'POST', '/proj/version_sichern', { name: 'vorher' })).j.id;
  await spur(s.url, 'Neu');
  const r = await ruf(s.url, 'GET', `/proj/versionen?vergleich=${a},jetzt`);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual([r.j.vergleich.von, r.j.vergleich.nach, r.j.vergleich.gleich], [a, 'jetzt', false]);
  assert.deepEqual(r.j.vergleich.spuren.neu.map((x) => x.name), ['Neu']);
  assert.match(r.j.vergleich.zeile, /track Neu added/);
  const l = await ruf(s.url, 'GET', '/proj/versionen');
  assert.ok(Array.isArray(l.j.versionen) && l.j.vergleich === undefined);
  const gleich = await ruf(s.url, 'GET', `/proj/versionen?vergleich=${a},${a}`);
  assert.deepEqual([gleich.j.vergleich.gleich, gleich.j.vergleich.zeile], [true, 'no difference']);
});

test('GET ?vergleich: one id, three ids, an empty id: 400 argument_ungueltig; unknown id 404; no project 409 kein_projekt', async (t) => {
  const s = await aufbau(t);
  const leer = await ruf(s.url, 'GET', '/proj/versionen?vergleich=a,b');
  assert.deepEqual([leer.code, leer.j.grund], [409, 'kein_projekt']);
  await ruf(s.url, 'POST', '/proj/neu', { name: 'Vv' });
  for (const q of ['a', 'a,b,c', 'a,', ',']) {
    const r = await ruf(s.url, 'GET', `/proj/versionen?vergleich=${q}`);
    assert.deepEqual([r.code, r.j.fehler, r.j.ok], [400, 'argument_ungueltig', false], q);
    assert.ok(r.j.text);
  }
  const u = await ruf(s.url, 'GET', '/proj/versionen?vergleich=jetzt,20200101T000000000Z');
  assert.deepEqual([u.code, u.j.grund], [404, 'version_unbekannt']);
});

test('GET ?vergleich=a&vergleich=b compares a named version whose id holds a comma; the comma form with such an id stays refused', async (t) => {
  const s = await aufbau(t);
  assert.equal((await ruf(s.url, 'POST', '/proj/neu', { name: 'Vk' })).code, 200);
  const a = (await ruf(s.url, 'POST', '/proj/version_sichern', { name: 'Intro, v2' })).j.id;
  assert.match(a, /,/);
  await spur(s.url, 'Neu');
  const r = await ruf(s.url, 'GET', `/proj/versionen?vergleich=${encodeURIComponent(a)}&vergleich=jetzt`);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual([r.j.vergleich.von, r.j.vergleich.nach], [a, 'jetzt']);
  assert.deepEqual(r.j.vergleich.spuren.neu.map((x) => x.name), ['Neu']);
  const komma = await ruf(s.url, 'GET', `/proj/versionen?vergleich=${a},jetzt`);
  assert.equal(komma.code, 400);
});
