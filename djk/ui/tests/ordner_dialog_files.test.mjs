// Settings plan task 9: the pure parts of the picker's files mode (no DOM).
import test from 'node:test';
import assert from 'node:assert/strict';
import { ART_VORGABE, abfragePfad, dateiZeilen, mehrHinweis } from '../public/browser/ordner_dialog.js';

test('default art is ordner and its request carries no dateien parameter', () => {
  assert.equal(ART_VORGABE, 'ordner');
  assert.equal(abfragePfad(undefined, '/x y'), '/dateisystem/ordner?pfad=%2Fx%20y');
  assert.equal(abfragePfad('ordner', ''), '/dateisystem/ordner?pfad=');
});

test('datei and programm requests ask for files', () => {
  assert.equal(abfragePfad('datei', '/h'), '/dateisystem/ordner?pfad=%2Fh&dateien=1');
  assert.equal(abfragePfad('programm', '/h'), '/dateisystem/ordner?pfad=%2Fh&dateien=1&art=programm');
});

test('dateiZeilen: ordner shows no files, datei shows all, programm only executables', () => {
  const d = [{ name: 'a', pfad: '/a', ausfuehrbar: false }, { name: 'b', pfad: '/b', ausfuehrbar: true }];
  assert.deepEqual(dateiZeilen('ordner', d), []);
  assert.deepEqual(dateiZeilen(undefined, d), []);
  assert.deepEqual(dateiZeilen('datei', d).map((x) => x.name), ['a', 'b']);
  assert.deepEqual(dateiZeilen('programm', d).map((x) => x.name), ['b']);
  assert.deepEqual(dateiZeilen('datei', undefined), []);
});

test('mehrHinweis: a note only when the server says more entries exist', () => {
  assert.equal(mehrHinweis({}), null);
  assert.equal(mehrHinweis({ mehr: false }), null);
  assert.match(mehrHinweis({ mehr: true }), /more entries/i);
});
