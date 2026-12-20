import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { schreibeMuster, leseMusterStand, setzeAutonom, autonomAn, schreibeStatus } from '../src/pattern_storage.mjs';

const ordner = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ablage-'));

test('schreibeMuster: gültig → strom1.js + strom1.von.json atomar, keine Reste', () => {
  const d = ordner();
  const r = schreibeMuster(d, 's("bd*4")', 'andreas', 1000);
  assert.deepEqual(r, { ok: true });
  assert.equal(fs.readFileSync(path.join(d, 'strom1.js'), 'utf8'), 's("bd*4")\n');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(d, 'strom1.von.json'), 'utf8')), { von: 'andreas', zeit: 1000 });
  assert.deepEqual(fs.readdirSync(d).sort(), ['strom1.js', 'strom1.von.json']);
});

test('schreibeMuster: Fehler mit Zeile, nichts geschrieben', () => {
  const d = ordner();
  schreibeMuster(d, 's("bd*4")', 'cypher', 1);
  const r = schreibeMuster(d, 's("bd*4")\n  .gain(', 'andreas', 2);
  assert.match(r.fehler, /^Line 2: /);
  assert.equal(fs.readFileSync(path.join(d, 'strom1.js'), 'utf8'), 's("bd*4")\n');
  assert.equal(JSON.parse(fs.readFileSync(path.join(d, 'strom1.von.json'), 'utf8')).von, 'cypher');
});

test('leseMusterStand: Text, von, Status; fehlende Dateien → leer statt Wurf', () => {
  const d = ordner();
  assert.deepEqual(leseMusterStand(d), { text: '', von: null, schreiber: null, zeit: null, bezeichnung: null, status: null, autonom: true });
  schreibeMuster(d, 's("hh*8")', 'cypher', 5);
  schreibeStatus(d, { nr: 3, ab_beat: 64, fehler: null }, 6);
  assert.deepEqual(leseMusterStand(d), { text: 's("hh*8")', von: 'cypher', schreiber: null, zeit: 5, bezeichnung: null, status: { nr: 3, ab_beat: 64, fehler: null, zeit: 6 }, autonom: true });
});

test('AUTO (Andreas 2026-09-28): ohne Datei an, Schalter hält, bis er umgelegt wird', () => {
  const d = ordner();
  assert.equal(autonomAn(d), true);
  setzeAutonom(d, false, 10);
  assert.equal(autonomAn(d), false);
  assert.equal(leseMusterStand(d).autonom, false);
  setzeAutonom(d, true, 20);
  assert.equal(autonomAn(d), true);
});

test('a stop (silence) keeps the text that played as gehalten; a second silence keeps it, another text drops it (Andreas 2026-12-18)', () => {
  const o = ordner();
  assert.equal(schreibeMuster(o, 's("bd*4")', 'cypher').ok, true);
  assert.equal(leseMusterStand(o).gehalten, undefined);
  assert.equal(schreibeMuster(o, 'silence', 'cypher').ok, true);
  assert.equal(leseMusterStand(o).text, 'silence');
  assert.equal(leseMusterStand(o).gehalten, 's("bd*4")');
  assert.equal(schreibeMuster(o, 'silence', 'andreas').ok, true);
  assert.equal(leseMusterStand(o).gehalten, 's("bd*4")', 'a second stop keeps the text of the first');
  assert.equal(schreibeMuster(o, 's("hh*8")', 'andreas').ok, true);
  assert.equal(leseMusterStand(o).gehalten, undefined, 'a new pattern drops the held text');
  const leer = ordner();
  assert.equal(schreibeMuster(leer, 'silence', 'cypher').ok, true);
  assert.equal(leseMusterStand(leer).gehalten, undefined, 'nothing played before: nothing to hold');
});
