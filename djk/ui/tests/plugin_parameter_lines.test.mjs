import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parameterZeilen } from '../plugins/parameter_lines.ts';

test('description fields are added by index and never overwrite the info fields', () => {
  const info = [{ index: 0, name: 'Time', min: 1, max: 8000, vorgabe: 100, einheit: 'ms' }, { index: 1, name: 'Mix', min: 0, max: 1, vorgabe: 0.5, einheit: '' }];
  const beschr = [{ index: 0, symbol: 'time', art: 'stetig', kurve: 'log', name: 'WRONG' }, { index: 7, art: 'schalter' }];
  const r = parameterZeilen(info, beschr, { 0: 0.25 });
  assert.equal(r.length, 2);
  assert.equal(r[0].name, 'Time');
  assert.equal(r[0].symbol, 'time');
  assert.equal(r[0].kurve, 'log');
  assert.equal(r[0].wert, 0.25);
  assert.equal(r[1].wert, null);
  assert.equal(r[1].art, undefined);
});

test('a host without a description gives plain rows', () => {
  const r = parameterZeilen([{ index: 3, name: 'x' }], undefined, {});
  assert.deepEqual(r, [{ index: 3, name: 'x', wert: null }]);
});

test('joins the recorded ACE Delay fixture', () => {
  const f = JSON.parse(readFileSync(new URL('../../hosts/carla/tests/data/plugins_beschreibung/ace-delay.json', import.meta.url), 'utf8'));
  const info = f.zeilen.map((z) => ({ index: z.index, name: 'n' + z.index }));
  const r = parameterZeilen(info, f.zeilen, {});
  assert.equal(r.length, f.zeilen.length);
  assert.ok(r.some((z) => z.art === 'liste' && Array.isArray(z.stufen)));
});
