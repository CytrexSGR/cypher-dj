// Settings plan task 6: pruefeWert per type, on temp folders only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pruefeWert } from '../einstellungen/pruefen.ts';

const base = { id: 'x.y', gruppe: 'orte', titel: 'T', hilfe: 'H', vorgabe: null, speicher: { art: 'env', name: 'CYPHERDJ_X' }, leser: ['seite'], wirkung: 'neustart_seite', sicht: 'nutzer' };
const E = (typ, grenzen) => ({ ...base, typ, ...(grenzen ? { grenzen } : {}) });

function welt(t) {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pruef-')));
  t.after(() => { try { fs.chmodSync(path.join(d, 'ro'), 0o755); } catch { /* absent */ } fs.rmSync(d, { recursive: true, force: true }); });
  const home = path.join(d, 'home'); fs.mkdirSync(home);
  return { d, umwelt: { home, heim: path.join(home, 'cypherdj'), konfig: path.join(home, '.config', 'cypherdj') } };
}
const ok = (r, wert) => { assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.wert, wert); };
const nein = (r, grund) => { assert.equal(r.ok, false); assert.equal(r.grund, grund, JSON.stringify(r)); assert.ok(r.detail.length > 0); };

test('ordner: ~ and placeholders resolve to absolute, trailing slash and dots normalised', (t) => {
  const { umwelt } = welt(t);
  ok(pruefeWert(E('ordner'), '~/musik', umwelt), path.join(umwelt.home, 'musik'));
  ok(pruefeWert(E('ordner'), '~', umwelt), umwelt.home);
  ok(pruefeWert(E('ordner'), '{HOME}/a b/', umwelt), path.join(umwelt.home, 'a b'));
  ok(pruefeWert(E('ordner'), '{HEIM}/x', umwelt), path.join(umwelt.heim, 'x'));
  ok(pruefeWert(E('ordner'), '{KONFIG}/y', umwelt), path.join(umwelt.konfig, 'y'));
  ok(pruefeWert(E('ordner'), '/a/b/../c//d/', umwelt), '/a/c/d');
});

test('ordner: spaces, quote and dollar survive; relative, empty, non-string and newline are ungueltig', (t) => {
  const { umwelt } = welt(t);
  ok(pruefeWert(E('ordner'), '/x/a"b $c', umwelt), '/x/a"b $c');
  nein(pruefeWert(E('ordner'), 'rel/path', umwelt), 'ungueltig');
  nein(pruefeWert(E('ordner'), '', umwelt), 'ungueltig');
  nein(pruefeWert(E('ordner'), 5, umwelt), 'ungueltig');
  nein(pruefeWert(E('ordner'), '/a\n/b', umwelt), 'ungueltig');
  nein(pruefeWert(E('ordner'), '~other/x', umwelt), 'ungueltig');
});

test('ordner: muss_existieren and beschreibbar', (t) => {
  const { d, umwelt } = welt(t);
  fs.mkdirSync(path.join(d, 'da'));
  fs.writeFileSync(path.join(d, 'datei'), '');
  nein(pruefeWert(E('ordner', { muss_existieren: true }), path.join(d, 'fehlt'), umwelt), 'ordner_fehlt');
  ok(pruefeWert(E('ordner', { muss_existieren: true }), path.join(d, 'da'), umwelt), path.join(d, 'da'));
  nein(pruefeWert(E('ordner', { muss_existieren: true }), path.join(d, 'datei'), umwelt), 'ungueltig');
  ok(pruefeWert(E('ordner'), path.join(d, 'neu', 'tief'), umwelt), path.join(d, 'neu', 'tief'));
  ok(pruefeWert(E('ordner', { beschreibbar: true }), path.join(d, 'neu', 'tief'), umwelt), path.join(d, 'neu', 'tief'));
  if (process.getuid && process.getuid() !== 0) {
    fs.mkdirSync(path.join(d, 'ro'), { mode: 0o555 });
    nein(pruefeWert(E('ordner', { beschreibbar: true }), path.join(d, 'ro'), umwelt), 'nicht_beschreibbar');
    nein(pruefeWert(E('ordner', { beschreibbar: true }), path.join(d, 'ro', 'sub'), umwelt), 'nicht_beschreibbar');
  }
});

test('datei and programm', (t) => {
  const { d, umwelt } = welt(t);
  const f = path.join(d, 'f.txt'), x = path.join(d, 'tool'), nx = path.join(d, 'nonexec');
  fs.writeFileSync(f, ''); fs.writeFileSync(x, '#!/bin/sh\n', { mode: 0o755 }); fs.writeFileSync(nx, '', { mode: 0o644 });
  ok(pruefeWert(E('datei'), f, umwelt), f);
  nein(pruefeWert(E('datei'), path.join(d, 'nope'), umwelt), 'ungueltig');
  nein(pruefeWert(E('datei'), d, umwelt), 'ungueltig');
  ok(pruefeWert(E('programm'), x, umwelt), x);
  nein(pruefeWert(E('programm'), nx, umwelt), 'ungueltig');
  nein(pruefeWert(E('programm'), path.join(d, 'nope'), umwelt), 'ungueltig');
  const sh = pruefeWert(E('programm'), 'sh', umwelt);
  assert.equal(sh.ok, true);
  assert.match(sh.wert, /^\/.*\/sh$/);
  nein(pruefeWert(E('programm'), 'no-such-program-xyz', umwelt), 'ungueltig');
});

test('ganzzahl with min and max, strings from the page accepted', (t) => {
  const { umwelt } = welt(t);
  const g = E('ganzzahl', { min: 1, max: 64 });
  ok(pruefeWert(g, 8, umwelt), '8');
  ok(pruefeWert(g, '16', umwelt), '16');
  ok(pruefeWert(g, 64, umwelt), '64');
  nein(pruefeWert(g, 0, umwelt), 'ungueltig');
  nein(pruefeWert(g, 65, umwelt), 'ungueltig');
  nein(pruefeWert(g, 1.5, umwelt), 'ungueltig');
  nein(pruefeWert(g, '1e2', umwelt), 'ungueltig');
  nein(pruefeWert(g, '', umwelt), 'ungueltig');
  nein(pruefeWert(g, 'abc', umwelt), 'ungueltig');
  nein(pruefeWert(g, null, umwelt), 'ungueltig');
  ok(pruefeWert(E('ganzzahl'), -3, umwelt), '-3');
});

test('zahl with min and max', (t) => {
  const { umwelt } = welt(t);
  const z = E('zahl', { min: 0, max: 1 });
  ok(pruefeWert(z, 0.25, umwelt), '0.25');
  ok(pruefeWert(z, '0.5', umwelt), '0.5');
  nein(pruefeWert(z, 1.01, umwelt), 'ungueltig');
  nein(pruefeWert(z, Number.NaN, umwelt), 'ungueltig');
  nein(pruefeWert(z, Infinity, umwelt), 'ungueltig');
  nein(pruefeWert(z, 'x', umwelt), 'ungueltig');
});

test('schalter becomes 1 or 0', (t) => {
  const { umwelt } = welt(t);
  for (const v of [true, 1, '1', 'true']) ok(pruefeWert(E('schalter'), v, umwelt), '1');
  for (const v of [false, 0, '0', 'false']) ok(pruefeWert(E('schalter'), v, umwelt), '0');
  nein(pruefeWert(E('schalter'), 'maybe', umwelt), 'ungueltig');
  nein(pruefeWert(E('schalter'), 2, umwelt), 'ungueltig');
  nein(pruefeWert(E('schalter'), null, umwelt), 'ungueltig');
});

test('auswahl must be one of werte', (t) => {
  const { umwelt } = welt(t);
  const a = E('auswahl', { werte: ['a', 'b', '3'] });
  ok(pruefeWert(a, 'a', umwelt), 'a');
  ok(pruefeWert(a, 3, umwelt), '3');
  nein(pruefeWert(a, 'c', umwelt), 'ungueltig');
  nein(pruefeWert(E('auswahl'), 'a', umwelt), 'ungueltig');
});

test('senke: in senken or cypher_stumm', (t) => {
  const { umwelt } = welt(t);
  ok(pruefeWert(E('senke'), 'cypher_stumm', umwelt), 'cypher_stumm');
  ok(pruefeWert(E('senke'), 'alsa_output.x', { ...umwelt, senken: ['alsa_output.x'] }), 'alsa_output.x');
  nein(pruefeWert(E('senke'), 'alsa_output.y', { ...umwelt, senken: ['alsa_output.x'] }), 'ungueltig');
  nein(pruefeWert(E('senke'), 'alsa_output.y', umwelt), 'ungueltig');
});

test('text and geheim: no newline or NUL', (t) => {
  const { umwelt } = welt(t);
  for (const typ of ['text', 'geheim']) {
    ok(pruefeWert(E(typ), 'a b "c" $d', umwelt), 'a b "c" $d');
    nein(pruefeWert(E(typ), 'a\nb', umwelt), 'ungueltig');
    nein(pruefeWert(E(typ), 'a\0b', umwelt), 'ungueltig');
    nein(pruefeWert(E(typ), 3, umwelt), 'ungueltig');
  }
});

test('the detail of a refusal never contains a geheim value', (t) => {
  const { umwelt } = welt(t);
  const r = pruefeWert(E('geheim'), 'tok\nen-secret', umwelt);
  assert.equal(r.ok, false);
  assert.ok(!r.detail.includes('secret'));
});

test('datei honours grenzen.muss_existieren (default true)', (t) => {
  const { d, umwelt } = welt(t);
  const neu = path.join(d, 'lock', 'x.lock');
  nein(pruefeWert(E('datei'), neu, umwelt), 'ungueltig');
  ok(pruefeWert(E('datei', { muss_existieren: false }), neu, umwelt), neu);
  fs.mkdirSync(path.join(d, 'ordner'));
  nein(pruefeWert(E('datei', { muss_existieren: false }), path.join(d, 'ordner'), umwelt), 'ungueltig');
});

test('headphones: off or one of the listed choices', (t) => {
  const { umwelt } = welt(t);
  const u = { ...umwelt, headphones: ['alsa_output.x', 'alsa_output.x:rear'] };
  ok(pruefeWert(E('headphones'), 'off', umwelt), 'off');
  ok(pruefeWert(E('headphones'), 'alsa_output.x', u), 'alsa_output.x');
  ok(pruefeWert(E('headphones'), 'alsa_output.x:rear', u), 'alsa_output.x:rear');
  nein(pruefeWert(E('headphones'), 'alsa_output.y', u), 'ungueltig');
  nein(pruefeWert(E('headphones'), 'cypher_stumm', u), 'ungueltig');
  nein(pruefeWert(E('headphones'), '', u), 'ungueltig');
});
