import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Verlauf } from '../history.ts';

// The history of broadcasts: a small JSON file written by the page server's area (the sender can die, the area does not).
function datei(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sendung-verlauf-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return path.join(d, 'tief', 'verlauf.json');
}
const T0 = '2026-12-07T10:00:00.000Z';
const T1 = '2026-12-07T10:30:00.000Z';

test('an entry starts open, ends closed, and the file keeps it across a new object (round trip)', (t) => {
  const f = datei(t);
  const v = new Verlauf(f);
  assert.deepEqual(v.liste(), []);
  const id = v.beginne({ seit: T0, ziele: ['haupt', 'test'] });
  assert.match(id, /^[a-z0-9-]{6,}$/);
  const offen = v.liste();
  assert.equal(offen.length, 1);
  assert.deepEqual(offen[0], { id, seit: T0, ende: null, grund: null, ziele: ['haupt', 'test'], abbrueche: {}, aufnahme: null, offen: true });
  v.beende(id, { ende: T1, grund: null, abbrueche: { haupt: 2 } });
  const neu = new Verlauf(f).liste();
  assert.deepEqual(neu, [{ id, seit: T0, ende: T1, grund: null, ziele: ['haupt', 'test'], abbrueche: { haupt: 2 }, aufnahme: null, offen: false }]);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(f, 'utf8'))), ['eintraege']);
  assert.equal(fs.statSync(f).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(path.dirname(f)), ['verlauf.json'], 'no tmp file stays');
});

test('the list is newest first and an update merges the recording and the counters into an open entry only', (t) => {
  const v = new Verlauf(datei(t));
  const a = v.beginne({ seit: T0, ziele: ['a'] });
  v.beende(a, { ende: T1, grund: 'sendung_studio_fehlt', abbrueche: {} });
  const b = v.beginne({ seit: '2026-12-07T11:00:00.000Z', ziele: ['b'], aufnahme: true });
  v.aktualisiere(b, { aufnahme: { datei: 'mix.wav' }, abbrueche: { b: 1 } });
  assert.deepEqual(v.liste().map((e) => e.id), [b, a]);
  assert.deepEqual(v.liste()[0].aufnahme, { datei: 'mix.wav' });
  assert.deepEqual(v.liste()[0].abbrueche, { b: 1 });
  v.aktualisiere(a, { abbrueche: { a: 9 } });             // a closed entry is not changed any more
  assert.deepEqual(v.liste()[1].abbrueche, {});
  v.aktualisiere('gibtsnicht', { abbrueche: { x: 1 } });  // an unknown id is ignored
  assert.equal(v.liste().length, 2);
});

test('ending an entry twice or an unknown one changes nothing', (t) => {
  const v = new Verlauf(datei(t));
  const id = v.beginne({ seit: T0, ziele: ['a'] });
  v.beende(id, { ende: T1, grund: null, abbrueche: { a: 1 } });
  v.beende(id, { ende: '2026-12-08T00:00:00.000Z', grund: 'sendung_encoder_abgebrochen', abbrueche: { a: 7 } });
  v.beende('gibtsnicht', { ende: T1, grund: null, abbrueche: {} });
  const e = v.liste()[0];
  assert.deepEqual([e.ende, e.grund, e.abbrueche], [T1, null, { a: 1 }]);
});

test('the cap drops the oldest closed entries and never an open one', (t) => {
  const v = new Verlauf(datei(t), 3);
  const ersterOffen = v.beginne({ seit: '2026-12-01T00:00:00.000Z', ziele: ['alt'] });   // open and oldest: must survive
  const zu = [];
  for (let i = 0; i < 4; i++) {
    const id = v.beginne({ seit: `2026-12-0${i + 2}T00:00:00.000Z`, ziele: [`z${i}`] });
    v.beende(id, { ende: `2026-12-0${i + 2}T01:00:00.000Z`, grund: null, abbrueche: {} });
    zu.push(id);
  }
  const ids = v.liste().map((e) => e.id);
  assert.equal(ids.length, 3);
  assert.ok(ids.includes(ersterOffen), 'the open entry survived the cap');
  assert.ok(!ids.includes(zu[0]) && !ids.includes(zu[1]), 'the two oldest closed entries were dropped');
  assert.deepEqual(ids.slice(0, 2), [zu[3], zu[2]]);
});

test('only open entries: nothing can be dropped, the list may exceed the cap', (t) => {
  const v = new Verlauf(datei(t), 2);
  for (let i = 0; i < 4; i++) v.beginne({ seit: `2026-12-0${i + 1}T00:00:00.000Z`, ziele: ['a'] });
  assert.equal(v.liste().length, 4);
});

test('schliesseVerwaiste closes every open entry with the estimate the caller gives and counts them', (t) => {
  const v = new Verlauf(datei(t));
  const zu = v.beginne({ seit: T0, ziele: ['a'] });
  v.beende(zu, { ende: T1, grund: null, abbrueche: {} });
  const a = v.beginne({ seit: '2026-12-07T11:00:00.000Z', ziele: ['a'] });
  const b = v.beginne({ seit: '2026-12-07T12:00:00.000Z', ziele: ['b'] });
  const gefragt = [];
  const n = v.schliesseVerwaiste((e) => {
    gefragt.push(e.id);
    return { ende: e.id === a ? '2026-12-07T11:20:00.000Z' : e.seit, grund: 'sendung_encoder_abgebrochen', abbrueche: { x: 3 } };
  });
  assert.equal(n, 2);
  assert.deepEqual(gefragt.sort(), [a, b].sort(), 'a closed entry is not asked about');
  const alle = v.liste();
  for (const e of alle.filter((x) => x.id !== zu)) {
    assert.equal(e.offen, false);
    assert.equal(e.geschaetzt, true);
    assert.equal(e.grund, 'sendung_encoder_abgebrochen');
  }
  assert.equal(alle.find((e) => e.id === a).ende, '2026-12-07T11:20:00.000Z');
  assert.equal(alle.find((e) => e.id === b).ende, '2026-12-07T12:00:00.000Z');
  assert.equal(alle.find((e) => e.id === zu).geschaetzt, undefined, 'a regular end is not marked as estimated');
  assert.equal(v.schliesseVerwaiste(() => assert.fail('nothing is open any more')), 0);
});

test('a marked estimate is stored by beende too', (t) => {
  const v = new Verlauf(datei(t));
  const id = v.beginne({ seit: T0, ziele: ['a'] });
  v.beende(id, { ende: T1, grund: 'sendung_encoder_abgebrochen', abbrueche: {}, geschaetzt: true });
  assert.equal(v.liste()[0].geschaetzt, true);
});

test('a missing, empty, damaged or foreign file reads as an empty history and the next write repairs it', (t) => {
  const f = datei(t);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const v = new Verlauf(f);
  assert.deepEqual(v.liste(), []);
  for (const inhalt of ['', 'kein json', '[]', '{"eintraege": 5}', '{"eintraege": [1, null, {"id": 7}]}']) {
    fs.writeFileSync(f, inhalt);
    assert.deepEqual(v.liste(), [], inhalt);
  }
  const id = v.beginne({ seit: T0, ziele: ['a'] });
  assert.deepEqual(v.liste().map((e) => e.id), [id]);
});

test('entries of the file with wrong field types are cleaned on read, good ones stay', (t) => {
  const f = datei(t);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify({ eintraege: [
    { id: 'gut', seit: T0, ende: T1, grund: null, ziele: ['a'], abbrueche: { a: 1 }, aufnahme: null, offen: false },
    { id: 'schief', seit: T0, ende: 5, grund: 7, ziele: 'a', abbrueche: [], aufnahme: 'x', offen: 'ja' },
    { seit: T0 },
  ] }));
  const l = new Verlauf(f).liste();
  assert.deepEqual(l.map((e) => e.id), ['schief', 'gut']);
  const s = l[0];
  assert.deepEqual([s.ende, s.grund, s.ziele, s.abbrueche, s.aufnahme, s.offen], [null, null, [], {}, null, true]);
});
