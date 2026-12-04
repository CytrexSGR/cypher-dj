import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { legeGruppeAb, leseLandung, stellWiederHer, GRUPPE_MUSTER } from '../src/group_storage.mjs';
import { leseMusterStand, leseVersatz } from '../src/pattern_state.mjs';
import { schreibeMuster } from '../src/pattern_storage.mjs';

const ordner = () => fs.mkdtempSync(path.join(os.tmpdir(), 'gruppe-'));
const vonJson = (d) => JSON.parse(fs.readFileSync(path.join(d, 'strom1.von.json'), 'utf8'));
const basis = { text: ' s("bd*4") \n', von: 'cypher', zeit: 1000, bezeichnung: null, versatz: 0, ziel_beat: 16, gruppe: 'g-1' };

test('legeGruppeAb -> leseLandung round trip, file layout and no leftovers', () => {
  const d = ordner();
  legeGruppeAb(d, basis);
  assert.deepEqual(vonJson(d), { von: 'cypher', zeit: 1000, ziel_beat: 16, gruppe: 'g-1' });
  assert.equal(fs.readFileSync(path.join(d, 'strom1.js'), 'utf8'), 's("bd*4")\n');
  assert.deepEqual(leseLandung(d), { ziel_beat: 16, gruppe: 'g-1' });
  assert.deepEqual(fs.readdirSync(d).sort(), ['strom1.js', 'strom1.von.json']);
});

test('existing readers still read such a pair', () => {
  const d = ordner();
  legeGruppeAb(d, { ...basis, bezeichnung: 'Drums', versatz: 3 });
  const s = leseMusterStand(d);
  assert.equal(s.text, 's("bd*4")');
  assert.equal(s.von, 'cypher');
  assert.equal(s.bezeichnung, 'Drums');
  assert.equal(leseVersatz(d), 3);
});

test('legeGruppeAb throws on bad ziel_beat or gruppe and writes nothing', () => {
  for (const schlecht of [{ ziel_beat: -1 }, { ziel_beat: NaN }, { ziel_beat: Infinity }, { ziel_beat: '16' },
    { gruppe: 'A B' }, { gruppe: '' }, { gruppe: 'x'.repeat(41) }, { gruppe: 5 }]) {
    const d = ordner();
    assert.throws(() => legeGruppeAb(d, { ...basis, ...schlecht }), /must/, JSON.stringify(schlecht));
    assert.deepEqual(fs.readdirSync(d), []);
  }
  assert.ok(GRUPPE_MUSTER.test('a-1') && !GRUPPE_MUSTER.test('A'));
});

test('leseLandung: partial, mistyped, missing and old files -> null', () => {
  const d = ordner();
  assert.equal(leseLandung(d), null);
  const schreibe = (o) => fs.writeFileSync(path.join(d, 'strom1.von.json'), JSON.stringify(o));
  for (const o of [{ ziel_beat: 4 }, { gruppe: 'g' }, { ziel_beat: '4', gruppe: 'g' }, { ziel_beat: -1, gruppe: 'g' },
    { ziel_beat: 4, gruppe: 'A B' }, { ziel_beat: 4, gruppe: 'g', bleibt_nr: 2 }, { bleibt_nr: -1 }, { bleibt_nr: 1.5 }, { bleibt_nr: '1' }]) {
    schreibe(o);
    assert.equal(leseLandung(d), null, JSON.stringify(o));
  }
  fs.writeFileSync(path.join(d, 'strom1.von.json'), '{kaputt');
  assert.equal(leseLandung(d), null);
  schreibe({ bleibt_nr: 0 });
  assert.deepEqual(leseLandung(d), { bleibt_nr: 0 });
});

test('a file written by schreibeMuster reads as null', () => {
  const d = ordner();
  assert.deepEqual(schreibeMuster(d, 's("bd*4")', 'andreas', 5), { ok: true });
  assert.equal(leseLandung(d), null);
});

test('stellWiederHer: with text -> bleibt_nr, with null -> both files gone', () => {
  const d = ordner();
  legeGruppeAb(d, basis);
  stellWiederHer(d, { text: 's("hh*8")\n', von: 'andreas', zeit: 7, bezeichnung: 'Hats', bleibt_nr: 4 });
  assert.deepEqual(leseLandung(d), { bleibt_nr: 4 });
  assert.deepEqual(vonJson(d), { von: 'andreas', zeit: 7, bezeichnung: 'Hats', bleibt_nr: 4 });
  assert.equal(fs.readFileSync(path.join(d, 'strom1.js'), 'utf8'), 's("hh*8")\n');
  stellWiederHer(d, { text: null, bleibt_nr: 0 });
  assert.deepEqual(fs.readdirSync(d), []);
  stellWiederHer(d, { text: null, bleibt_nr: 0 });
  assert.deepEqual(fs.readdirSync(d), []);
});

test('stellWiederHer writes the versatz back (absent or 0 writes none)', () => {
  const d = ordner();
  stellWiederHer(d, { text: 's("hh*8")\n', von: 'andreas', zeit: 7, versatz: 2, bleibt_nr: 4 });
  assert.deepEqual(vonJson(d), { von: 'andreas', zeit: 7, versatz: 2, bleibt_nr: 4 });
  assert.equal(leseVersatz(d), 2);
  stellWiederHer(d, { text: 's("hh*8")\n', von: 'andreas', zeit: 7, bleibt_nr: 4 });
  assert.deepEqual(vonJson(d), { von: 'andreas', zeit: 7, bleibt_nr: 4 });
});
