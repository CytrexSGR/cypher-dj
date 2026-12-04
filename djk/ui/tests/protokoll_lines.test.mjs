// The shared reader of a stand-in protocol (support/protokoll.mjs): a poll may meet the file missing, existing but still empty, or with a line
// that is only half written; none of these may throw or count as a line.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { protokollZeilen, protokollRoh, jsonDatei } from './support/protokoll.mjs';

const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'protokoll-'));
test.after(() => fs.rmSync(ordner, { recursive: true, force: true }));
const datei = (name, text) => { const d = path.join(ordner, name); if (text !== null) fs.writeFileSync(d, text); return d; };

test('a missing file, an empty file and a file of blank lines hold no lines', () => {
  assert.deepEqual(protokollZeilen(datei('fehlt.jsonl', null)), []);
  assert.deepEqual(protokollZeilen(datei('leer.jsonl', '')), []);
  assert.deepEqual(protokollZeilen(datei('blank.jsonl', '\n\n')), []);
});

test('complete lines come back parsed, in order', () => {
  assert.deepEqual(protokollZeilen(datei('zwei.jsonl', '{"n":1}\n{"n":2}\n')), [{ n: 1 }, { n: 2 }]);
});

test('a last line without its newline is still being written and is not read', () => {
  assert.deepEqual(protokollZeilen(datei('halb.jsonl', '{"n":1}\n{"n":')), [{ n: 1 }]);
  assert.deepEqual(protokollZeilen(datei('halb2.jsonl', '{"n":1}')), []);
});

test('a broken complete line is a real error and still throws', () => {
  assert.throws(() => protokollZeilen(datei('kaputt.jsonl', '{"n":1}\nnicht json\n')), SyntaxError);
});

test('the raw reader gives the complete lines unparsed and an empty list for a missing file', () => {
  assert.deepEqual(protokollRoh(datei('roh.jsonl', 'a\n\nb\nc')), ['a', 'b']);
  assert.deepEqual(protokollRoh(datei('roh_fehlt.jsonl', null)), []);
});

test('jsonDatei is undefined while the file is missing, empty or cut, and the document once it is whole', () => {
  assert.equal(jsonDatei(datei('j_fehlt.json', null)), undefined);
  assert.equal(jsonDatei(datei('j_leer.json', '')), undefined);
  assert.equal(jsonDatei(datei('j_halb.json', '{"spuren":[{"clips"')), undefined);
  assert.deepEqual(jsonDatei(datei('j_ganz.json', '{"spuren":[]}')), { spuren: [] });
});
