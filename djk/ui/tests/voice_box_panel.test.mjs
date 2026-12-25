// Voice Box (fx-voice-box): what the panel reads out under its knobs. The page takes the range of the FIRST `regler` node of a knob number, so a
// knob that drives several things must have the node that reads well first: 0 to 100 % rising with the hand, never a drive factor or a frequency
// called percent, never counting backwards.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { reglerBereiche } from '../graphs.ts';
import { wertText } from '../public/panel.js';

const DSP = path.resolve(import.meta.dirname, '../../instruments/modular_dsp');
const read = (f) => JSON.parse(fs.readFileSync(path.join(DSP, f), 'utf8'));
const panel = read('paneele/fx-voice-box.json');
const regler = reglerBereiche(read('demos/fx-voice-box.json'));
const controls = panel.sections.flatMap((s) => s.controls);
const text = (c, k) => wertText(c, c.bind.param, k, regler, null);
const percent = (t) => { const m = /^(\d+) %$/.exec(t); assert.ok(m, `not a percent readout: ${t}`); return Number(m[1]); };
const TRAVEL = Array.from({ length: 21 }, (_, i) => i / 20);

test('every percent knob starts at 0 %, rises with the hand and ends at 100 % (Feedback at its true loop gain)', () => {
  const knobs = controls.filter((c) => c.type === 'knob' && !c.scale?.labels);
  assert.deepEqual(knobs.map((c) => c.label), ['Robot', 'Shadow', 'Dirt', 'Echo', 'Space', 'Pump', 'Level', 'Consonants', 'Band', 'Width', 'Feedback']);
  for (const c of knobs) {
    const values = TRAVEL.map((k) => percent(text(c, k)));
    assert.equal(values[0], 0, `${c.label} at the left end`);
    assert.equal(values.at(-1), c.label === 'Feedback' ? 82 : 100, `${c.label} at the right end`);
    values.forEach((v, i) => assert.ok(i === 0 || v >= values[i - 1], `${c.label} counts backwards: ${values.join(' ')}`));
  }
});

test('the named knobs and switches read their names; the Throw lever reads 0 % at rest and 100 % pulled', () => {
  const by = (label) => controls.find((c) => c.label === label);
  assert.deepEqual([0, 1].map((k) => text(by('Root'), k)), ['C', 'B']);
  assert.deepEqual([0, 0.5, 1].map((k) => text(by('Echo time'), k)), ['1/16', '1/4', '1 bar']);
  assert.deepEqual([0, 0.5, 1].map((k) => text(by('Shadow note'), k)), ['-12', '-7', '-5']);
  assert.deepEqual([0, 0.5, 1].map((k) => text(by('Chord'), k)), ['Minor', 'Octave', 'Fifth']);
  assert.deepEqual([0, 0.5, 0.75, 1].map((k) => text(by('Throw'), k)), ['0 %', '0 %', '50 %', '100 %']);
});
