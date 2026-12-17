// Settings plan task 6: the registry loader, on small fixture registries (never the real file).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ladeRegister, eintragVon } from '../einstellungen/register.ts';

const e = (o) => ({ id: 'orte.heim', gruppe: 'orte', titel: 'Home', hilfe: 'Where it lives.', typ: 'ordner', vorgabe: '{HOME}/cypherdj',
  speicher: { art: 'env', name: 'CYPHERDJ_HEIM' }, leser: ['seite', 'start'], wirkung: 'neustart_studio', sicht: 'nutzer', ...o });
function datei(t, inhalt) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'reg-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const f = path.join(d, 'einstellungen.json');
  fs.writeFileSync(f, typeof inhalt === 'string' ? inhalt : JSON.stringify(inhalt));
  return f;
}

test('loads an array registry and finds entries by id', (t) => {
  const reg = ladeRegister(datei(t, [e({}), e({ id: 'leistung.kerne', typ: 'ganzzahl', vorgabe: null, grenzen: { min: 1, max: 64 }, speicher: { art: 'toml', datei: 'kern.toml', schluessel: 'k' } })]));
  assert.equal(reg.length, 2);
  assert.equal(eintragVon(reg, 'orte.heim')?.speicher.name, 'CYPHERDJ_HEIM');
  assert.equal(eintragVon(reg, 'nope'), undefined);
});

test('also accepts an object with an einstellungen array', (t) => {
  assert.equal(ladeRegister(datei(t, { einstellungen: [e({})] })).length, 1);
});

test('rejects duplicate ids', (t) => {
  assert.throws(() => ladeRegister(datei(t, [e({}), e({ speicher: { art: 'env', name: 'X' } })])), /duplicate id.*orte\.heim/);
});

test('rejects unknown typ, gruppe, storage kind, wirkung, sicht and a missing field', (t) => {
  assert.throws(() => ladeRegister(datei(t, [e({ typ: 'kaese' })])), /typ/);
  assert.throws(() => ladeRegister(datei(t, [e({ gruppe: 'x' })])), /gruppe/);
  assert.throws(() => ladeRegister(datei(t, [e({ speicher: { art: 'wolke' } })])), /speicher/);
  assert.throws(() => ladeRegister(datei(t, [e({ wirkung: 'morgen' })])), /wirkung/);
  assert.throws(() => ladeRegister(datei(t, [e({ sicht: 'geheim' })])), /sicht/);
  assert.throws(() => ladeRegister(datei(t, [e({ titel: undefined })])), /titel/);
});

test('accepts every storage kind of the plan with its fields', (t) => {
  const arten = [{ art: 'env_muster', muster: 'DJK_X_*_MS' }, { art: 'editor', route: '/quellen' }, { art: 'abgeleitet', von: 'orte.heim' },
    { art: 'bau', name: 'CYPHERDJ_DJK' }, { art: 'systemd_enable', unit: 'cypherdj-pult.service' }, { art: 'toml', datei: 'leitstand.toml', schluessel: 'a' }];
  const reg = ladeRegister(datei(t, arten.map((s, i) => e({ id: `orte.x${i}`, speicher: s }))));
  assert.equal(reg.length, arten.length);
  assert.throws(() => ladeRegister(datei(t, [e({ speicher: { art: 'env' } })])), /name/);
  assert.throws(() => ladeRegister(datei(t, [e({ speicher: { art: 'toml', datei: 'kern.toml' } })])), /schluessel/);
});

test('rejects invalid JSON and a non-list top level', (t) => {
  assert.throws(() => ladeRegister(datei(t, '{oops')), /JSON/);
  assert.throws(() => ladeRegister(datei(t, '42')), /list/);
});

test('leser must be a non-empty list of known readers; grenzen.werte needed for auswahl', (t) => {
  assert.throws(() => ladeRegister(datei(t, [e({ leser: [] })])), /leser/);
  assert.throws(() => ladeRegister(datei(t, [e({ leser: ['mond'] })])), /leser/);
  assert.throws(() => ladeRegister(datei(t, [e({ typ: 'auswahl', vorgabe: 'a' })])), /werte/);
});

test('optional fields neu and wirkung_grund pass through', (t) => {
  const r = ladeRegister(datei(t, [e({ neu: true, wirkung_grund: 'reason' })]));
  assert.equal(r[0].neu, true);
  assert.equal(r[0].wirkung_grund, 'reason');
});

test('rejects what einstellungen.schema.json rejects', (t) => {
  const nein = (o, re) => assert.throws(() => ladeRegister(datei(t, [e(o)])), re);
  nein({ speicher: { art: 'bau' } }, /name/);
  nein({ speicher: { art: 'env', name: 'cypherdj_x' } }, /name/);
  nein({ id: '1orte.heim' }, /id/);
  nein({ id: 'orte.1heim' }, /id/);
  nein({ titell: 'typo' }, /titell/);
  nein({ leser: ['seite', 'seite'] }, /leser/);
  nein({ typ: 'auswahl', grenzen: { werte: [1, 2] } }, /werte/);
  nein({ grenzen: { min: '1' } }, /min/);
  nein({ grenzen: { mehr: 1 } }, /mehr/);
  nein({ speicher: { art: 'env', name: 'CYPHERDJ_X', extra: 1 } }, /extra/);
  nein({ speicher: { art: 'editor', route: 'quellen' } }, /route/);
  nein({ neu: 'ja' }, /neu/);
  nein({ wirkung_grund: '' }, /wirkung_grund/);
  nein({ vorgabe: ['x'] }, /vorgabe/);
});

test('werkstatt.toml keys are accepted with any visibility (the service writes that file)', (t) => {
  const w = (sicht) => e({ id: 'leistung.wk', sicht, speicher: { art: 'toml', datei: 'werkstatt.toml', schluessel: 'threads' } });
  assert.equal(ladeRegister(datei(t, [w('intern')])).length, 1);
  assert.equal(ladeRegister(datei(t, [w('experte')])).length, 1);
  assert.equal(ladeRegister(datei(t, [w('nutzer')])).length, 1);
});
