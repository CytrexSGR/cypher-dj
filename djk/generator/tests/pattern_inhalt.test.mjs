// Wave 26 lane GEWISSEN W1: the content fingerprint of a pattern, taken from the evaluation (the events of 16 bars), so that writing the same music
// again in other words is not a change of material and a changed note, rest or sound is.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { musterInhalt } from '../src/pattern_inhalt.mjs';

const WERKZEUG = path.join(path.dirname(fileURLToPath(import.meta.url)), '../djk-muster');

test('the same events written in other words give the same fingerprint', () => {
  const a = musterInhalt('s("hh*4")');
  assert.match(a, /^[0-9a-f]{16}$/);
  assert.equal(musterInhalt('s("hh hh hh hh")'), a);
  assert.equal(musterInhalt('  s( "hh*4" )  '), a);
  assert.equal(musterInhalt('stack(s("hh*4"))'), a);
});
test('a moved onset, another sound, another pitch and another control value each change it', () => {
  const a = musterInhalt('s("hh*4")');
  assert.notEqual(musterInhalt('s("hh*4 ~")'), a);
  assert.notEqual(musterInhalt('s("hh hh ~ hh")'), a);
  assert.notEqual(musterInhalt('s("oh*4")'), a);
  assert.notEqual(musterInhalt('s("hh*4").gain(0.5)'), a);
  assert.notEqual(musterInhalt('note("c3*4")'), musterInhalt('note("e3*4")'));
});
test('a change that only shows after the eighth bar still changes it (16 bars are asked)', () => {
  assert.notEqual(musterInhalt('cat(s("hh*4"), s("hh*4"), s("hh*4"), s("hh*4"), s("hh*4"), s("hh*4"), s("hh*4"), s("hh*4"), s("oh*4"))'),
    musterInhalt('cat(s("hh*4"), s("hh*4"), s("hh*4"), s("hh*4"), s("hh*4"), s("hh*4"), s("hh*4"), s("hh*4"), s("hh*4"))'));
});
test('a pattern with randomness gives the same fingerprint every time', () => {
  assert.equal(musterInhalt('s("hh*8").degradeBy(0.4)'), musterInhalt('s("hh*8").degradeBy(0.4)'));
});
test('silence is a fingerprint of its own; a pattern that does not evaluate gives null', () => {
  assert.match(musterInhalt('silence'), /^[0-9a-f]{16}$/);
  assert.notEqual(musterInhalt('silence'), musterInhalt('s("hh*4")'));
  assert.equal(musterInhalt('s("bd'), null);
});
test('djk-muster prints one "inhalt" line next to the facts and still writes the pattern', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'inhalt-'));
  const ziel = path.join(d, 'strom1.js');
  const r = spawnSync(process.execPath, [WERKZEUG, '--ziel', ziel, '--text', 's("hh*4")'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const z = r.stdout.split('\n').find((l) => l.startsWith('djk-muster: inhalt: '));
  assert.equal(z.slice('djk-muster: inhalt: '.length), musterInhalt('s("hh*4")'));
  assert.equal(fs.readFileSync(ziel, 'utf8'), 's("hh*4")\n');
});
test('muster_pruefen (the group check child) reports the fingerprint per stream, next to the facts', () => {
  const r = spawnSync(process.execPath, [path.join(path.dirname(WERKZEUG), 'pattern_pruefen.mjs')], { input: JSON.stringify([{ strom: 5, text: 's("hh*4")' }, { strom: 6, text: 'note("c3")' }]), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.deepEqual(j.inhalt, { 5: musterInhalt('s("hh*4")'), 6: musterInhalt('note("c3")') });
  assert.deepEqual(Object.keys(j.fakten[5]).sort(), ['ereignisse', 'klaenge', 'mit_ton'], 'the facts keep their shape');
});
