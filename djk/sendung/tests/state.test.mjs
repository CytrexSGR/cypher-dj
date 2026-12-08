import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { liesStand, schreibeStand } from '../state.ts';

const beispiel = () => ({
  version: 1, laeuft: true, seit: '2026-12-07T10:00:00.000Z', aktualisiert_ms: 1234,
  abgriff: { zustand: 'liest', luecken: 0, spruenge: 0 }, encoder: [{ profil: 'mp3-192-48000', zustand: 'laeuft' }],
  ziele: { a: { zustand: 'live', abbrueche: 0, abbruch_zeiten: [], titel_moeglich: false } },
});

function ordner(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sendung-stand-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}

test('the state survives a write and a read, the folder is created and no tmp file stays', (t) => {
  const datei = path.join(ordner(t), 'tief', 'stand.json');
  schreibeStand(datei, beispiel());
  assert.deepEqual(liesStand(datei), beispiel());
  assert.deepEqual(fs.readdirSync(path.dirname(datei)), ['stand.json']);
  assert.equal(fs.statSync(datei).mode & 0o777, 0o600);
});

test('a second write replaces the first', (t) => {
  const datei = path.join(ordner(t), 'stand.json');
  schreibeStand(datei, beispiel());
  schreibeStand(datei, { ...beispiel(), laeuft: false, beendet: { grund: 'sendung_encoder_abgebrochen', um: '2026-12-07T10:05:00.000Z' } });
  assert.equal(liesStand(datei).laeuft, false);
  assert.equal(liesStand(datei).beendet.grund, 'sendung_encoder_abgebrochen');
});

test('a missing, empty, damaged or foreign state file reads as null', (t) => {
  const d = ordner(t);
  const datei = path.join(d, 'stand.json');
  assert.equal(liesStand(datei), null);
  fs.writeFileSync(datei, '');
  assert.equal(liesStand(datei), null);
  fs.writeFileSync(datei, '{"version":1,"laeuft":tr');
  assert.equal(liesStand(datei), null);
  fs.writeFileSync(datei, JSON.stringify({ ...beispiel(), version: 2 }));
  assert.equal(liesStand(datei), null);
  fs.writeFileSync(datei, '[1,2]');
  assert.equal(liesStand(datei), null);
});

test('the non-fatal title note of a target survives a write and a read and does not change its state', (t) => {
  const datei = path.join(ordner(t), 'stand.json');
  const s = beispiel();
  s.ziele.a.titel = 'Der Titel';
  s.ziele.a.titel_hinweis = { grund: 'quelle_titel_nicht_moeglich', detail: 'no account was accepted for title updates (2 tried)' };
  schreibeStand(datei, s);
  const z = liesStand(datei).ziele.a;
  assert.deepEqual(z.titel_hinweis, s.ziele.a.titel_hinweis);
  assert.equal(z.zustand, 'live');
  assert.equal(z.fehler, undefined);
});
