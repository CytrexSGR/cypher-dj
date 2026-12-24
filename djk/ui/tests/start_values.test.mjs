// The start values of the control rows (djk/contract/start_values.tsv): the table of an empty project carries exactly them, and startValue answers with them.
// The core is held against the same file by djk/core/tests/test_start_values.cpp. Both together let a project open leave out the rows a fresh core never touched.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { START_VALUES, family, startValueText } from '../../contract/start_values.mjs';
import { alleRegler, startValue } from '../areas/proj/mapping.ts';
import { neuesProjekt } from '../project/model.ts';

test('the file holds the table of an empty project (after a new row: node djk/contract/start_values.mjs)', () => {
  assert.equal(fs.readFileSync(START_VALUES, 'utf8'), startValueText());
});

test('startValue answers for every row of the table with the value of its family, and with null for any other path', () => {
  const datei = new Map(fs.readFileSync(START_VALUES, 'utf8').split('\n').filter((l) => l && !l.startsWith('#')).map((l) => [l.split('\t')[0], Math.fround(Number(l.split('\t')[1]))]));
  const alle = alleRegler(neuesProjekt('x'));
  assert.ok(alle.length > 20000 && datei.size > 200, `${alle.length} rows in ${datei.size} families`);
  assert.deepEqual(alle.filter((r) => startValue(r.pfad) !== datei.get(family(r.pfad))).map((r) => r.pfad), []);
  for (const fremd of ['pad/1/fader', 'keylock', 'spur/129/fader', 'spur/1/bk/3', '']) assert.equal(startValue(fremd), null, fremd);
});
