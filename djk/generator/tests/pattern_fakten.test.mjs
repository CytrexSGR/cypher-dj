// Wave 25 S1: the facts of a pattern that the page server needs to say whether a stream can sound it (events, events with a pitch, the sounds named by s(...)).
// Taken from the evaluation (musterZuEreignissen), not from the text. Each expectation was worked out by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { musterFakten } from '../src/pattern_fakten.mjs';

const WERKZEUG = path.join(path.dirname(fileURLToPath(import.meta.url)), '../djk-muster');

test('s("hh*16"): 16 events, no pitch, one sound', () => {
  assert.deepEqual(musterFakten('s("hh*16")'), { ereignisse: 16, mit_ton: 0, klaenge: ['hh'] });
});
test('note("c3*4"): 4 events, all with a pitch, no sound name', () => {
  assert.deepEqual(musterFakten('note("c3*4")'), { ereignisse: 4, mit_ton: 4, klaenge: [] });
});
test('n("0 2") with a scale gives notes; n without a scale and without s is a pitch too (midiNote)', () => {
  assert.equal(musterFakten('n("0 2 4").scale("C3:major")').mit_ton, 3);
  assert.equal(musterFakten('n("0 2")').mit_ton, 2);
});
test('s("sawtooth").note("c3 e3"): pitch and sound name together', () => {
  assert.deepEqual(musterFakten('note("c3 e3").s("sawtooth")'), { ereignisse: 2, mit_ton: 2, toene: 2, klaenge: ['sawtooth'] });
});
test('s("bd*2").n("1 2"): a sound with an index is NOT a pitch (midiNote leaves n alone when s is set)', () => {
  assert.deepEqual(musterFakten('s("bd*2").n("1 2")'), { ereignisse: 2, mit_ton: 0, klaenge: ['bd'] });
});
test('a pattern with a pitch only in a later bar counts as pitched (8 bars are asked)', () => {
  assert.equal(musterFakten('cat(s("hh*4"), s("hh*4"), note("c3"))').mit_ton, 1);
});
test('silence has no events; a pattern that does not evaluate gives null', () => {
  assert.deepEqual(musterFakten('silence'), { ereignisse: 0, mit_ton: 0, klaenge: [] });
  assert.equal(musterFakten('s("bd'), null);
});
test('djk-muster prints one "fakten" line on stdout and still writes the pattern', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'fakten-'));
  const ziel = path.join(d, 'strom1.js');
  const r = spawnSync(process.execPath, [WERKZEUG, '--ziel', ziel, '--text', 's("hh*16")'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const z = r.stdout.split('\n').find((l) => l.startsWith('djk-muster: fakten: '));
  assert.deepEqual(JSON.parse(z.slice('djk-muster: fakten: '.length)), { ereignisse: 16, mit_ton: 0, klaenge: ['hh'] });
  assert.equal(fs.readFileSync(ziel, 'utf8'), 's("hh*16")\n');
});
test('muster_pruefen (the group check child) reports the facts per stream', () => {
  const r = spawnSync(process.execPath, [path.join(path.dirname(WERKZEUG), 'pattern_pruefen.mjs')], { input: JSON.stringify([{ strom: 5, text: 's("hh*4")' }, { strom: 6, text: 'note("c3")' }]), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.deepEqual(j.fakten, { 5: { ereignisse: 4, mit_ton: 0, klaenge: ['hh'] }, 6: { ereignisse: 1, mit_ton: 1, klaenge: [] } });
});

// Wave 26 V5: the fields of the pattern that do nothing on a stream, per kind of stream (the rule of status.taub), only when there are some
test('taub: room is deaf on an instrument stream only (a kit stream sends it since W2-G), roomsize on both, lpf (cutoff) on an instrument stream only (a kit sound has it since W2-D), clip is carried; a plain pattern has no taub', () => {
  assert.deepEqual(musterFakten('note("c3*4").room(0.5).lpf(300)').taub, { midi: ['cutoff', 'room'] });
  assert.deepEqual(musterFakten('note("c3*4").size(0.5)').taub, { midi: ['roomsize'], kit: ['roomsize'] });
  assert.equal(musterFakten('note("c3*4").clip(0.5).legato(1)').taub, undefined, 'clip and legato are carried on both kinds since wave 26');
  assert.equal(musterFakten('s("hh*16")').taub, undefined);
  assert.equal(Object.hasOwn(musterFakten('s("bd*2")'), 'taub'), false);
});
test('taub: a kit field is deaf on an instrument stream only', () => {
  assert.deepEqual(musterFakten('s("bd*2").speed(2)').taub, { midi: ['speed'] });
});

// Wave 28 G2: `toene`, the number of different pitches in the first bars, only when there are two or more (one pitch and no pitch say nothing)
test('toene: counted by pitch, not by event; absent for one pitch, for no pitch and for silence', () => {
  assert.equal(musterFakten('note("c3 e3 g3 c3")').toene, 3);
  assert.equal(musterFakten('n("0 2 4").scale("C3:major")').toene, 3);
  assert.equal(Object.hasOwn(musterFakten('note("c3*8")'), 'toene'), false);
  assert.equal(Object.hasOwn(musterFakten('s("hh*16")'), 'toene'), false);
  assert.equal(Object.hasOwn(musterFakten('silence'), 'toene'), false);
});
test('toene: a second pitch in a later bar of a long cycle counts (8 bars are asked)', () => {
  assert.equal(musterFakten('cat(note("c3*4"), note("c3*4"), note("g3"))').toene, 2);
});
test('toene: a chord counts each of its notes; the same note an octave up is another pitch', () => {
  assert.equal(musterFakten('note("[c3,e3,g3]")').toene, 3);
  assert.equal(musterFakten('note("c3 c4")').toene, 2);
});
