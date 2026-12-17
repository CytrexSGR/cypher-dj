// Drum rack W2-E: the TypeScript mirror of the kit.json schema 3 limits (project/kit_schema3.ts) against the one source, core/include/cypherdj/kit_param.h,
// and the rules that the writer applies before it puts a schema 3 key into kit.json.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SCHEMA3_FELDER, HUMANIZE_FELDER, SCHEMA3_SCHLUESSEL, FTYPEN, pruefeSchema3Klang, pruefeSchema3Kopf } from '../project/kit_schema3.ts';
import { pruefeKlangParameter, kitSchemaVon } from '../project/kit_storage.ts';

const KOPF = path.join(import.meta.dirname, '..', '..', 'core', 'include', 'cypherdj', 'kit_param.h');

/** The rows of one table of kit_param.h: {"key", code, KP_ART, KP_KOMBI, min, max, default}. */
function zeilen(text, tabelle) {
  const ab = text.indexOf(tabelle);
  assert.ok(ab > 0, `${tabelle} not found in kit_param.h`);
  const ende = text.indexOf('};', ab);
  return [...text.slice(ab, ende).matchAll(/\{"(\w+)",\s*(\d+),\s*KP_(ZAHL|SCHALTER|WAHL),\s*KP_\w+,\s*(-?[\d.]+),\s*(-?[\d.]+),\s*(-?[\d.]+)\}/g)]
    .map((m) => ({ schluessel: m[1], art: m[3].toLowerCase(), min: Number(m[4]), max: Number(m[5]) }));
}

test('the schema 3 table mirrors KIT_PARAM_FELDER and KIT_HUMANIZE_FELDER of kit_param.h row by row', () => {
  const text = fs.readFileSync(KOPF, 'utf8');
  const kern = zeilen(text, 'KIT_PARAM_FELDER[KP_ANZAHL]');
  assert.equal(kern.length, 27, 'the header table has 27 rows');
  assert.deepEqual(SCHEMA3_FELDER.map((f) => ({ ...f })), kern);
  assert.deepEqual(HUMANIZE_FELDER.map((f) => ({ ...f })), zeilen(text, 'KIT_HUMANIZE_FELDER[2]'));
  assert.equal(SCHEMA3_SCHLUESSEL.length, 29);
  assert.deepEqual(FTYPEN, ['12db', 'ladder', '24db']);
});

test('pruefeSchema3Klang: ranges, ftype strings, bools, and the loop rules', () => {
  assert.equal(pruefeSchema3Klang({ cutoff: 800, pan: 0.2, ftype: 'ladder' }, 36, 480), null);
  assert.match(pruefeSchema3Klang({ cutoff: 10 }, 36, 480), /cutoff outside 20\.\.20000/);
  assert.match(pruefeSchema3Klang({ gain: 4.5 }, 36, 480), /gain outside 0\.\.4/);
  assert.match(pruefeSchema3Klang({ pan: 'x' }, 36, 480), /pan is not a number/);
  assert.match(pruefeSchema3Klang({ ftype: 1 }, 36, 480), /ftype must be one of/);
  assert.match(pruefeSchema3Klang({ loop: 1 }, 36, 480), /loop is not a bool/);
  assert.match(pruefeSchema3Klang({ loop: true }, 36, 480), /loop needs halten/);
  assert.equal(pruefeSchema3Klang({ loop: true, halten: true }, 36, 480), null);
  assert.match(pruefeSchema3Klang({ loop: true, halten: true, loop_begin: 0.6, loop_end: 0.4 }, 36, 480), /loop_begin must lie before loop_end/);
  // the loop points are clamped into the pad window first: a window that excludes both points leaves an empty loop
  assert.match(pruefeSchema3Klang({ loop: true, halten: true, loop_begin: 0.1, loop_end: 0.2, start: 240 }, 36, 480), /loop_begin must lie before loop_end/);
  assert.equal(pruefeSchema3Klang({ humanize_ms: 12 }, 36, 480), null);
  assert.match(pruefeSchema3Klang({ humanize_vel: 0.9 }, 36, 480), /humanize_vel outside 0\.\.0\.5/);
});

test('pruefeKlangParameter: a schema 3 key needs schema 3, and a schema 3 file checks them', () => {
  assert.match(pruefeKlangParameter({ cutoff: 800 }, 36, 480, 2), /cutoff exists only in schema 3/);
  assert.match(pruefeKlangParameter({ cutoff: 800 }, 36, 480, 1), /cutoff exists only in schema 3/);
  assert.equal(pruefeKlangParameter({ cutoff: 800, halbton: 2 }, 36, 480, 3), null);
  assert.match(pruefeKlangParameter({ cutoff: 5 }, 36, 480, 3), /cutoff outside/);
  assert.match(pruefeKlangParameter({ halbton: 99 }, 36, 480, 3), /halbton outside/);
});

test('pruefeSchema3Kopf: the kit level humanize keys', () => {
  assert.equal(pruefeSchema3Kopf({ humanize_ms: 3 }), null);
  assert.match(pruefeSchema3Kopf({ humanize_ms: 31 }), /humanize_ms outside 0\.\.30/);
});

test('kitSchemaVon: schema 3 only when a schema 3 key is set, else 2 or 1 (a schema 2 kit stays 2)', () => {
  assert.equal(kitSchemaVon({ klaenge: [{ note: 36 }] }), 1);
  assert.equal(kitSchemaVon({ klaenge: [{ note: 36, halbton: 2 }] }), 2);
  assert.equal(kitSchemaVon({ klaenge: [{ note: 36, halbton: 2 }, { note: 37, room: 0.2 }] }), 3);
  assert.equal(kitSchemaVon({ klaenge: [{ note: 36 }], humanize_ms: 4 }), 3);
  assert.equal(kitSchemaVon({ klaenge: [{ note: 36 }], gruppen: [] }), 3);
  assert.equal(kitSchemaVon({ klaenge: [{ note: 36 }], fassung_von: 'x', gain_db: -3 }), 1);
});
