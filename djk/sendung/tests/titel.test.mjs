// Live streaming, task 13: the title rules (template, byte limit, throttle) and the template file.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TITEL_MAX, TitelDrossel, TitelFehler, TitelVorlage, wendeVorlage } from '../titel.ts';
import { ZielAblage } from '../target.ts';

function ordner(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sendung-titel-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}

test('the limit is 200 bytes of UTF-8', () => { assert.equal(TITEL_MAX, 200); });

test('wendeVorlage: {titel} and {projekt} are replaced, a missing project is empty, other braces stay literal', () => {
  assert.equal(wendeVorlage('{titel}', { titel: 'Song A' }), 'Song A');
  assert.equal(wendeVorlage('{projekt} - {titel}', { titel: 'Song A', projekt: 'Night Set' }), 'Night Set - Song A');
  assert.equal(wendeVorlage('[{projekt}]{titel}', { titel: 'Song A', projekt: null }), '[]Song A');
  assert.equal(wendeVorlage('[{projekt}]{titel}', { titel: 'Song A' }), '[]Song A');
  assert.equal(wendeVorlage('{unbekannt} {titel} {', { titel: 'X' }), '{unbekannt} X {');
  assert.equal(wendeVorlage('{titel} {titel}', { titel: 'X' }), 'X X');
});

test('wendeVorlage: a value that looks like a placeholder is not replaced again', () => {
  assert.equal(wendeVorlage('{titel}', { titel: '{projekt}', projekt: 'P' }), '{projekt}');
  assert.equal(wendeVorlage('{projekt}', { titel: 'T', projekt: '{titel}' }), '{titel}');
});

test('wendeVorlage: control characters are removed and the result is trimmed', () => {
  assert.equal(wendeVorlage('{titel}', { titel: 'A\u0000B\nC\tD\u007fE' }), 'ABCDE');
  assert.equal(wendeVorlage('  {titel}  ', { titel: '  Song  ' }), 'Song');
  assert.equal(wendeVorlage('{titel}', { titel: 'Café Ölmühle – Rock \'n\' Roll & #1' }), 'Café Ölmühle – Rock \'n\' Roll & #1');
});

test('wendeVorlage: the result is cut at a code point boundary to 200 bytes', () => {
  for (const zeichen of ['a', 'ä', '€', '😀']) {
    const r = wendeVorlage('{titel}', { titel: zeichen.repeat(500) });
    const bytes = Buffer.byteLength(r);
    assert.ok(bytes <= TITEL_MAX && bytes > TITEL_MAX - 4, `${zeichen}: ${bytes} bytes`);
    assert.ok(!r.includes('�'));
    assert.deepEqual([...new Set(Array.from(r))], [zeichen]);
  }
  assert.equal(wendeVorlage('{titel}', { titel: 'a'.repeat(200) }), 'a'.repeat(200), 'exactly 200 bytes stays whole');
});

test('TitelVorlage: the default is {titel}; set and read round trip; the file is 0600 and holds only the template', (t) => {
  const d = ordner(t);
  const datei = path.join(d, 'konfig', 'titel_vorlage.json');
  const v = new TitelVorlage(datei);
  assert.equal(v.lies(), '{titel}');
  v.setze('{projekt}: {titel}');
  assert.equal(new TitelVorlage(datei).lies(), '{projekt}: {titel}');
  assert.deepEqual(JSON.parse(fs.readFileSync(datei, 'utf8')), { vorlage: '{projekt}: {titel}' });
  assert.equal(fs.statSync(datei).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(path.dirname(datei)), ['titel_vorlage.json'], 'no tmp file is left behind');
});

test('TitelVorlage: a missing, empty, damaged or wrongly shaped file reads as the default', (t) => {
  const d = ordner(t);
  const datei = path.join(d, 'v.json');
  for (const inhalt of [null, '', 'not json', '[]', '{"vorlage": 7}', '{"vorlage": ""}', 'null']) {
    if (inhalt === null) fs.rmSync(datei, { force: true }); else fs.writeFileSync(datei, inhalt);
    assert.equal(new TitelVorlage(datei).lies(), '{titel}', String(inhalt));
  }
});

test('TitelVorlage: a template over 200 bytes is refused with argument_ungueltig and changes nothing', (t) => {
  const d = ordner(t);
  const v = new TitelVorlage(path.join(d, 'v.json'));
  v.setze('{titel} live');
  assert.throws(() => v.setze('ä'.repeat(101)), (e) => e instanceof TitelFehler && e.grund === 'argument_ungueltig');
  assert.throws(() => v.setze(7), (e) => e instanceof TitelFehler && e.grund === 'argument_ungueltig');
  assert.equal(v.lies(), '{titel} live');
  v.setze('ä'.repeat(100));
  assert.equal(v.lies(), 'ä'.repeat(100), 'exactly 200 bytes is allowed');
});

test('the template survives a target save and delete, and ziele.json holds exactly the key ziele', (t) => {
  const d = ordner(t);
  const vorlage = new TitelVorlage(path.join(d, 'titel_vorlage.json'));
  vorlage.setze('{projekt}/{titel}');
  const vorher = fs.readFileSync(path.join(d, 'titel_vorlage.json'));
  const a = new ZielAblage(d);
  a.speichere({ name: 'lokal', typ: 'icecast', host: '127.0.0.1', port: 8000, mount: '/x.mp3' }, true);
  a.speichere({ name: 'lokal', typ: 'icecast', host: '127.0.0.1', port: 8001, mount: '/x.mp3' }, false);
  a.loesche('lokal');
  assert.ok(fs.readFileSync(path.join(d, 'titel_vorlage.json')).equals(vorher), 'the template file is byte-identical');
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(path.join(d, 'ziele.json'), 'utf8'))), ['ziele']);
  assert.equal(new TitelVorlage(path.join(d, 'titel_vorlage.json')).lies(), '{projekt}/{titel}');
});

test('TitelDrossel: the first title goes at once, only on change, at most every 5 s, the pending title when the window opens', () => {
  let jetzt = 1000;
  const d = new TitelDrossel(5000, () => jetzt);
  assert.equal(d.soll('A'), true, 'first title');
  assert.equal(d.soll('A'), false, 'no change');
  jetzt += 1000;
  assert.equal(d.soll('B'), false, 'inside the window');
  jetzt += 3000;
  assert.equal(d.soll('B'), false, 'still inside (4 s)');
  jetzt += 1000;
  assert.equal(d.soll('B'), true, 'the window opened: the pending title goes');
  assert.equal(d.soll('B'), false);
  jetzt += 100;
  assert.equal(d.soll('C'), false);
  assert.equal(d.soll('D'), false, 'a later pending title replaces the earlier one');
  jetzt += 5000;
  assert.equal(d.soll('D'), true);
  assert.equal(d.soll('D'), false);
});

test('TitelDrossel: a pending title that changes back to the sent one is not sent; the default window is 5000 ms', () => {
  let jetzt = 0;
  const d = new TitelDrossel(undefined, () => jetzt);
  assert.equal(d.soll('A'), true);
  jetzt += 10;
  assert.equal(d.soll('B'), false);
  assert.equal(d.soll('A'), false, 'back to the sent title: nothing to send');
  jetzt += 6000;
  assert.equal(d.soll('A'), false);
  assert.equal(d.soll('B'), true);
});
