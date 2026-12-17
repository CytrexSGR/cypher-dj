// RAWLINE: the knob names of the page server (areas/live/rawline_knopfnamen.ts) and of the sender page (sende/szenen/rawline_names.js) are derived from
// the ONE knob table (public/maschine/rawline_table.js), which the housing re-exports (rawline_knoepfe.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { RAWLINE_KNOPF_NAMEN } from '../areas/live/rawline_knopfnamen.ts';
import fs from 'node:fs';
import { RW_KNOEPFE } from '../public/maschine/rawline_table.js';

test('the server names are the panel names of the knob table, row by row', () => {
  assert.ok(RW_KNOEPFE.length >= 60, `rows: ${RW_KNOEPFE.length}`);
  assert.deepEqual(Object.entries(RAWLINE_KNOPF_NAMEN).map(([k, n]) => [Number(k), n]), RW_KNOEPFE.map((r) => [r[0], r[2]]));
  assert.equal(RAWLINE_KNOPF_NAMEN[31], undefined, 'knob 31 stays free');
});

test('the sender page names equal the server names, and the housing re-exports the same table', async () => {
  const { RAWLINE_NAMEN } = await import('../public/sende/szenen/rawline_names.js');
  assert.deepEqual(RAWLINE_NAMEN, RAWLINE_KNOPF_NAMEN);
  const k = fs.readFileSync(new URL('../public/maschine/rawline_knoepfe.js', import.meta.url), 'utf8');
  assert.match(k, /import \{ RW_KNOEPFE \} from '\.\/rawline_tabelle\.js'/);
  assert.doesNotMatch(k, /\[1, 'wave'/, 'the table is not copied back into the housing');
});
