// Task 18 (rollslip): the page server writes kiste.json next to the working stock at its start and after every copy into it,
// and then sends /k/kiste once. Runs against the core stand-in (the stand-in may answer /k/kiste with an error until the core knows it).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import dgram from 'node:dgram';
import { kodiere } from '../../contract/mock_core/osc.mjs';
import { K } from './support/instance.mjs';
import { stapel, postJson, bis, warte, sse, NIGHTSHIFT } from './server_test_help.mjs';

const kistePfad = (ab) => path.join(path.dirname(ab), 'kiste.json');
const lies = (ab) => JSON.parse(fs.readFileSync(kistePfad(ab), 'utf8'));
const anKern = (log) => log.filter((z) => z.typ === 'an_kern' && z.adresse === '/k/kiste');

test('the start writes an empty crate file and sends nothing; a load copies the material in, lists it and sends /k/kiste once', async (t) => {
  const { log, ab, url } = await stapel(t);
  await bis(() => fs.existsSync(kistePfad(ab)), 15000);
  assert.deepEqual(lies(ab).eintraege, [], 'the working stock of the stack starts empty');
  assert.equal(anKern(log).length, 0, 'an empty list is no news for the core');
  assert.equal((await postJson(url, '/laden', { deck: 1, material_id: NIGHTSHIFT })).code, 200);
  // CI 577 saw 0 here after 3 s on a loaded runner: the copy of the material is disk work, give it time and fail with the reason if it still has not come
  await bis(() => anKern(log).length > 0, 20000);
  assert.ok(anKern(log).length > 0, 'the copy was announced to the core within 20 s');
  await warte(100);
  const k = lies(ab);
  assert.deepEqual(k.eintraege.map((e) => e.material_id), [NIGHTSHIFT]);
  assert.ok(k.eintraege[0].fassungen.length >= 1);
  assert.equal(k.version, 1);
  assert.equal(anKern(log).length, 1, 'one /k/kiste for the copy');
  assert.deepEqual(anKern(log)[0].felder.quelle, 'leitstand');
  // loading the same material again copies nothing new: the file stays, nothing more is sent
  assert.equal((await postJson(url, '/laden', { deck: 2, material_id: NIGHTSHIFT })).code, 200);
  await warte(200);
  assert.equal(anKern(log).length, 1, 'no change, no second send');
});

test('/e/taste kiste_wahl reaches the page as /e/kiste_wahl with the kiste.json entry at the reported index; other keys, a bad index do not', async (t) => {
  const { ab, url } = await stapel(t);
  await bis(() => fs.existsSync(kistePfad(ab)), 15000);
  const eintrag = (mid, titel) => ({ material_id: mid, titel, quelle_bpm: 128, fassungen: [{ basis_bpm: 128, fassung: 1, stems: false }],
    dauer_beats: 64, lufs: -9, camelot: '8A', tore_ok: true, nur_fuer_andreas: false });
  const eintraege = [eintrag('aaaa', 'First'), eintrag('bbbb', 'Second'), eintrag('cccc', 'Third')];
  fs.writeFileSync(kistePfad(ab), JSON.stringify({ version: 1, geaendert_sample: 0, eintraege }));
  const s = sse(url);
  await warte(200);
  const udp = dgram.createSocket('udp4');
  t.after(() => udp.close());
  const an = (name, wert) => new Promise((ok) => udp.send(kodiere('/e/taste', 'sihd', [name, wert, 0n, 0]), 47150 + K, '127.0.0.1', ok));
  await an('kiste_wahl', 1);
  await an('annehmen', 1);   // another key: nothing for the page
  await an('kiste_wahl', 7);   // behind the end of the file (the file changed under the encoder): no line
  await bis(() => s.ereignisse.some((e) => e.a === '/e/kiste_wahl'), 3000);
  await warte(200);
  const e = s.ereignisse.filter((x) => x.a === '/e/kiste_wahl');
  assert.equal(e.length, 1, 'one event: the valid step');
  assert.deepEqual(e[0].f, { index: 1, n: 3, titel: 'Second', material_id: 'bbbb' });
  assert.deepEqual(s.ereignisse.filter((x) => x.a === '/e/taste'), [], 'the raw key still stays with the control centre');
  s.zu();
});
