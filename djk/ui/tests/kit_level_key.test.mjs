// Kit level key (wave 28 K1): the kit.json key `gain_db` (top level, both schemas, -24..12 dB, default 0) is applied by the core when it loads
// the kit (core/src/kit.cpp). Every reader and writer of a kit file in the page server has to accept it, check the same range and keep it.
// Temp folders only; no server, no port.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { benenneKitUm, kopiereKit, pruefeKitOrdner, renderKitVorschau } from '../project/kit_storage.ts';
import { bearbeitePad } from '../project/kit_pad.ts';
import { stelleKlangEin } from '../project/kit_sound.ts';
import { stimmeKit } from '../project/kit_voices.ts';
import { kitMitKlang } from '../sampler/kit.ts';
import { schreibeKit, tmpOrdner } from './support/kit_build.mjs';

const lies = (o) => JSON.parse(fs.readFileSync(path.join(o, 'kit.json'), 'utf8'));
const mitPegel = (db) => (j) => { j.gain_db = db; };

test('pruefeKitOrdner accepts gain_db inside -24..12 in schema 1 and in schema 2', async (t) => {
  const d = tmpOrdner(t);
  for (const [i, db] of [-24, -6.2, 0, 12].entries()) {
    for (const schema of [1, 2]) {
      const q = path.join(d, `k${i}-${schema}`);
      schreibeKit(q, { aendere: (j) => { j.schema = schema; j.gain_db = db; } });
      assert.equal((await pruefeKitOrdner(q)).ok, true, `gain_db ${db}, schema ${schema}`);
    }
  }
});

for (const [name, wert] of [['below -24', -24.5], ['above 12', 12.5], ['a string', '3'], ['null', null], ['a boolean', true], ['an array', [1]]]) {
  test(`pruefeKitOrdner refuses gain_db ${name} by name`, async (t) => {
    const q = path.join(tmpOrdner(t), 'k');
    schreibeKit(q, { aendere: mitPegel(wert) });
    const r = await pruefeKitOrdner(q);
    assert.equal(r.ok, false);
    assert.equal(r.grund, 'kit_ungueltig');
    assert.match(r.text, /gain_db/);
  });
}

test('rename and duplicate keep gain_db', async (t) => {
  const kits = path.join(tmpOrdner(t), 'kits');
  schreibeKit(path.join(kits, 'a'), { aendere: mitPegel(-4.5) });
  benenneKitUm('a', 'b', { kitsOrdner: kits });
  assert.equal(lies(path.join(kits, 'b')).gain_db, -4.5);
  await kopiereKit('b', 'c', { kitsOrdner: kits });
  assert.equal(lies(path.join(kits, 'c')).gain_db, -4.5);
});

test('pad edit, sound settings and tuning keep gain_db; the source of a tuned copy is untouched', async (t) => {
  const kits = path.join(tmpOrdner(t), 'kits');
  schreibeKit(path.join(kits, 'k'), { aendere: mitPegel(-6.2) });
  await bearbeitePad({ name: 'k', pad: 36, gain_db: -3 }, { kitsOrdner: kits });
  assert.equal(lies(path.join(kits, 'k')).gain_db, -6.2, 'pad_bearbeiten');
  await stelleKlangEin({ name: 'k', pad: 36, release_ms: 100 }, { kitsOrdner: kits });
  const j = lies(path.join(kits, 'k'));
  assert.deepEqual([j.schema, j.gain_db], [2, -6.2], 'klang_einstellen (schema follows the content, the key stays)');
  await stelleKlangEin({ name: 'k', pad: 36, release_ms: null }, { kitsOrdner: kits });
  assert.deepEqual([lies(path.join(kits, 'k')).schema, lies(path.join(kits, 'k')).gain_db], [1, -6.2], 'back to schema 1, the key stays');
  const r = await stimmeKit('k', 'a', { kitsOrdner: kits });
  assert.equal(lies(path.join(kits, r.name)).gain_db, -6.2, 'stimmen');
  assert.equal((await pruefeKitOrdner(path.join(kits, r.name))).ok, true);
});

test('kitMitKlang (a sound dropped into a kit copy) keeps gain_db', (t) => {
  const kits = path.join(tmpOrdner(t), 'kits');
  schreibeKit(path.join(kits, 'k'), { aendere: mitPegel(-4.5) });
  const daten = new Float32Array(2 * 2400).fill(0.2);
  const r = kitMitKlang({ kit: 'k', ton: 36, daten, quelle: 'datei:x' }, { kits });
  assert.equal(lies(path.join(kits, r.kit)).gain_db, -4.5);
});

test('a kit without the key stays without it through the writers (no key invented)', async (t) => {
  const kits = path.join(tmpOrdner(t), 'kits');
  schreibeKit(path.join(kits, 'k'));
  await kopiereKit('k', 'c', { kitsOrdner: kits });
  benenneKitUm('c', 'd', { kitsOrdner: kits });
  assert.equal(Object.hasOwn(lies(path.join(kits, 'd')), 'gain_db'), false);
  const r = kitMitKlang({ kit: 'k', ton: 36, daten: new Float32Array(4800).fill(0.2), quelle: 'x' }, { kits });
  assert.equal(Object.hasOwn(lies(path.join(kits, r.kit)), 'gain_db'), false);
});

test('the preview render applies gain_db like the core loader, with and without schema 2 sound parameters', async (t) => {
  const kits = path.join(tmpOrdner(t), 'kits');
  schreibeKit(path.join(kits, 'p'), { noten: [36], frames: 200, aendere: mitPegel(-6) });
  schreibeKit(path.join(kits, 'q'), { noten: [36], frames: 200, aendere: (j) => { j.gain_db = -6; j.schema = 2; j.klaenge[0].attack_ms = 0; j.klaenge[0].halbton = 0.0001; } });
  schreibeKit(path.join(kits, 'o'), { noten: [36], frames: 200 });
  const erster = async (k) => { const r = await renderKitVorschau(k, 36, { kitsOrdner: kits }); return r.wav.readFloatLE(58 + 10 * 8); };
  const roh = await erster('o');
  const g = Math.fround(10 ** (-6 / 20));
  assert.ok(Math.abs((await erster('p')) - Math.fround(roh * g)) < 1e-7, 'plain pad');
  assert.ok(Math.abs((await erster('q')) - roh * g) < 1e-3, 'pad with a schema 2 parameter');
});
