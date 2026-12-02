// Plan time signature phase 2, T5, golden: what the page server sends to the core in a session that stays at 4/4 (and in one with no project) equals the recording
// from the unchanged server (fixtures/taktart_4_kern.json), and it holds no /k/taktart: a 4/4 core is never told the meter.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { lauf } from './fixtures/taktart_4_core_run.mjs';

const golden = JSON.parse(fs.readFileSync(fileURLToPath(new URL('./fixtures/taktart_4_kern.json', import.meta.url)), 'utf8'));

for (const [name, mitProjekt] of [['ohne_projekt', false], ['projekt_4_4', true]]) {
  test(`taktart 4/4 kern golden: ${name} sends the recorded OSC and no /k/taktart`, async (t) => {
    const ist = await lauf(t, mitProjekt);
    assert.equal(ist.filter((z) => z.adresse === '/k/taktart').length, 0, 'no /k/taktart at 4/4');
    assert.deepEqual(ist, golden[name]);
    assert.equal(JSON.stringify(ist), JSON.stringify(golden[name]), 'byte-wise equal');
  });
}
