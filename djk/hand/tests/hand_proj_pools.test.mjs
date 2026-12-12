// The pool sizes the tool text of proj_aendern names for insert_setzen are the pool sizes of the contract (INSERT_ARTEN, insert_module.json).
// A pool that was raised in the core and the contract but not in this text made Cypher plan with the old ceiling (the Baukasten pool: 8 -> 16).
import { projAendernVoll } from './support/proj_change_full.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { WERKZEUGE_PROJ } from '../hand_proj.ts';
import { INSERT_ARTEN } from '../../ui/project/insert_key.ts';

const WORT = { komp: 'compressors', eq: 'EQs', saett: 'saturators', lim: 'limiters', utility: 'utilities', gate: 'gates', mb: 'multibands',
  trans: 'transient shapers', bild: 'imagers', bk: 'effect graphs' };

test('proj_aendern names the pool of every insert kind as the contract has it', () => {
  const d = projAendernVoll(WERKZEUGE_PROJ.find((w) => w.name === 'proj_aendern').description);
  for (const [art, wort] of Object.entries(WORT)) {
    const m = new RegExp(`(\\d+) ${wort}\\b`).exec(d);
    assert.ok(m, `the text names a pool for ${art} (${wort})`);
    assert.equal(Number(m[1]), INSERT_ARTEN[art].instanzen, `pool of ${art} in the tool text`);
  }
});

test('proj_aendern tells what a full Cypher Modular pool costs and to spread dear graphs over strips', () => {
  const d = projAendernVoll(WERKZEUGE_PROJ.find((w) => w.name === 'proj_aendern').description);
  assert.match(d, /a full pool of 16 effects takes about half of the callback block/);
  assert.match(d, /dear graphs piled on a few strips up to 85 %/);
  assert.match(d, /spread dear graphs over strips/);
});

test('AUFRUF.md and its published copy say the 17th Cypher Modular stage is ins_voll, not the ninth', async () => {
  const fs = await import('node:fs');
  for (const f of ['../AUFRUF.md', '../../../docs/veroeffentlichung/englisch/djk/hand/AUFRUF.md']) {
    const t = fs.readFileSync(new URL(f, import.meta.url), 'utf8');
    const z = t.split('\n').find((l) => l.includes('The effect stage and the delay return'));
    assert.ok(z, `${f} has the paragraph`);
    assert.match(z, /a 17th stage is `ins_voll`/, f);
    assert.doesNotMatch(z, /ninth/, f);
  }
});
