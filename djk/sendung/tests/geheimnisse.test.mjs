import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Geheimnisse } from '../geheimnisse.ts';
import { schwaerze } from './support/schwaerzen.mjs';

const GEHEIM_A = 'pw-quelle-a-ä&#/\'';
const GEHEIM_B = 'pw-admin-a-xyz';
const GEHEIM_OBS = 'pw-obs-12345';

function neu(t) {
  const wurzel = fs.mkdtempSync(path.join(os.tmpdir(), 'sendung-geheim-'));
  t.after(() => fs.rmSync(wurzel, { recursive: true, force: true }));
  const ordner = path.join(wurzel, 'konfig');
  return { ordner, datei: path.join(ordner, 'geheimnisse', 'geheimnisse.json'), g: new Geheimnisse(ordner) };
}

test('set, read and delete per kind', (t) => {
  const { g } = neu(t);
  assert.equal(g.hole({ ziel: 'a', art: 'quelle' }), null);
  g.setze({ ziel: 'a', art: 'quelle' }, GEHEIM_A);
  g.setze({ ziel: 'a', art: 'admin' }, GEHEIM_B);
  g.setze({ art: 'obs' }, GEHEIM_OBS);
  assert.equal(g.hole({ ziel: 'a', art: 'quelle' }), GEHEIM_A);
  assert.equal(g.hole({ ziel: 'a', art: 'admin' }), GEHEIM_B);
  assert.equal(g.hole({ art: 'obs' }), GEHEIM_OBS);
  g.loesche({ ziel: 'a', art: 'admin' });
  assert.equal(g.hole({ ziel: 'a', art: 'admin' }), null);
  assert.equal(g.hole({ ziel: 'a', art: 'quelle' }), GEHEIM_A, 'the other kind stays');
  g.loesche({ art: 'obs' });
  assert.equal(g.hole({ art: 'obs' }), null);
  g.loesche({ ziel: 'a', art: 'admin' });   // deleting what is not there is no error
});

test('a second instance on the same folder reads what the first wrote', (t) => {
  const { ordner, g } = neu(t);
  g.setze({ ziel: 'a', art: 'quelle' }, GEHEIM_A);
  assert.equal(new Geheimnisse(ordner).hole({ ziel: 'a', art: 'quelle' }), GEHEIM_A);
});

test('folder mode 0700, file mode 0600, no tmp file left behind', (t) => {
  const { ordner, datei, g } = neu(t);
  g.setze({ ziel: 'a', art: 'quelle' }, GEHEIM_A);
  g.setze({ ziel: 'a', art: 'quelle' }, `${GEHEIM_A}2`);
  g.loesche({ ziel: 'a', art: 'quelle' });
  g.setze({ ziel: 'b', art: 'quelle' }, GEHEIM_B);
  assert.equal(fs.statSync(path.dirname(datei)).mode & 0o777, 0o700);
  assert.equal(fs.statSync(datei).mode & 0o777, 0o600);
  const reste = fs.readdirSync(path.dirname(datei)).filter((n) => n.endsWith('.tmp'));
  assert.deepEqual(reste, []);
  assert.ok(fs.existsSync(ordner));
});

test('an old file with loose mode bits is tightened by the next write', (t) => {
  const { datei, g } = neu(t);
  g.setze({ ziel: 'a', art: 'quelle' }, GEHEIM_A);
  fs.chmodSync(datei, 0o644);
  g.setze({ ziel: 'a', art: 'admin' }, GEHEIM_B);
  assert.equal(fs.statSync(datei).mode & 0o777, 0o600);
});

test('stand() lists only whether a secret is set and since when, never the value', (t) => {
  const { g } = neu(t);
  g.setze({ ziel: 'a', art: 'quelle' }, GEHEIM_A);
  g.setze({ ziel: 'a', art: 'admin' }, GEHEIM_B);
  g.setze({ ziel: 'b', art: 'quelle' }, 'pw-quelle-b');
  const s = g.stand('a');
  const text = JSON.stringify(s);
  for (const geheim of [GEHEIM_A, GEHEIM_B, 'pw-quelle-b']) {
    assert.ok(!text.includes(geheim), schwaerze(text, [geheim]));
    assert.ok(!text.includes(JSON.stringify(geheim).slice(1, -1)));
  }
  assert.equal(s['a:quelle'].gesetzt, true);
  assert.equal(s['a:admin'].gesetzt, true);
  assert.match(s['a:quelle'].seit, /^\d{4}-\d{2}-\d{2}T/);
  assert.ok(!('b:quelle' in s), 'only the asked target');
  for (const e of Object.values(s)) assert.deepEqual(Object.keys(e).sort(), ['gesetzt', 'seit']);
  const alle = g.stand();
  assert.ok('b:quelle' in alle && 'a:quelle' in alle);
});

test('stand() of a target without secrets shows both kinds as not set', (t) => {
  const { g } = neu(t);
  const s = g.stand('leer');
  assert.deepEqual(s, { 'leer:quelle': { gesetzt: false }, 'leer:admin': { gesetzt: false } });
});

test('the OBS secret shows under the key obs', (t) => {
  const { g } = neu(t);
  assert.deepEqual(g.stand().obs, { gesetzt: false });
  g.setze({ art: 'obs' }, GEHEIM_OBS);
  assert.equal(g.stand().obs.gesetzt, true);
  assert.ok(!JSON.stringify(g.stand()).includes(GEHEIM_OBS));
});

test('a missing, empty or non-JSON file gives null and gesetzt: false and does not throw', (t) => {
  const { datei, g } = neu(t);
  assert.equal(g.hole({ ziel: 'a', art: 'quelle' }), null);
  assert.equal(g.stand('a')['a:quelle'].gesetzt, false);
  fs.mkdirSync(path.dirname(datei), { recursive: true });
  for (const inhalt of ['', 'not json {', '[1,2]', 'null', '{"quelle":5}', '{"ziele":{"a":{"quelle":{"wert":7}}}}']) {
    fs.writeFileSync(datei, inhalt);
    const frisch = new Geheimnisse(path.dirname(path.dirname(datei)));
    assert.equal(frisch.hole({ ziel: 'a', art: 'quelle' }), null, inhalt);
    assert.equal(frisch.hole({ art: 'obs' }), null, inhalt);
    assert.equal(frisch.stand('a')['a:quelle'].gesetzt, false, inhalt);
  }
  // a write over a broken file repairs it
  const kaputt = new Geheimnisse(path.dirname(path.dirname(datei)));
  kaputt.setze({ ziel: 'a', art: 'quelle' }, GEHEIM_A);
  assert.equal(new Geheimnisse(path.dirname(path.dirname(datei))).hole({ ziel: 'a', art: 'quelle' }), GEHEIM_A);
});

test('loescheZiel removes both kinds of that target and nothing else', (t) => {
  const { g } = neu(t);
  g.setze({ ziel: 'a', art: 'quelle' }, GEHEIM_A);
  g.setze({ ziel: 'a', art: 'admin' }, GEHEIM_B);
  g.setze({ ziel: 'ab', art: 'quelle' }, 'pw-ab');
  g.setze({ ziel: 'b', art: 'admin' }, 'pw-b');
  g.setze({ art: 'obs' }, GEHEIM_OBS);
  g.loescheZiel('a');
  assert.equal(g.hole({ ziel: 'a', art: 'quelle' }), null);
  assert.equal(g.hole({ ziel: 'a', art: 'admin' }), null);
  assert.equal(g.hole({ ziel: 'ab', art: 'quelle' }), 'pw-ab');
  assert.equal(g.hole({ ziel: 'b', art: 'admin' }), 'pw-b');
  assert.equal(g.hole({ art: 'obs' }), GEHEIM_OBS);
});

test('a target name that cannot be a key is refused instead of stored', (t) => {
  const { g } = neu(t);
  assert.throws(() => g.setze({ ziel: '', art: 'quelle' }, 'x'));
  assert.throws(() => g.setze({ ziel: 'a', art: 'quelle' }, ''), 'an empty secret is not a secret');
  assert.throws(() => g.setze({ ziel: 'a', art: 'zufall' }, 'x'));
  assert.equal(g.hole({ ziel: '__proto__', art: 'quelle' }), null);
  assert.equal(g.hole({ ziel: 'constructor', art: 'quelle' }), null);
});
