// Wave 31 G4: what counts as a filter or tone control, decided by name (the knob names of a graph file, the Surge parameter names), and the memory of
// "told once per stream". The counter is untouched by all of it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { istFilterKnopf, istFilterSurge } from '../areas/live/filter_ritt.ts';
import { Gewissen } from '../areas/live/gewissen.ts';

test('knob names that open or colour the sound are filter or tone controls', () => {
  for (const n of ['Cutoff', 'Filter cutoff', 'LP cut', 'Low pass', 'Highpass', 'Tone', 'Brightness', 'Damping', 'Colour', 'Filter', 'Resonance', 'Reso', 'LP']) assert.equal(istFilterKnopf(n), true, n);
});

test('the times, the type, the lock, the key follow and the depth of a modulator are not rides of the filter', () => {
  for (const n of ['Filter Attack', 'Filter Decay', 'Filter Release', 'Filter Type', 'Filter lock', 'Filter Key', 'Cutoff LFO', 'Cutoff mod', 'Filter Env', 'Filter Chaos', 'Low kill']) {
    assert.equal(istFilterKnopf(n), false, n);
  }
});

test('names that say nothing about a filter stay unclassified: drive, width, feedback, the envelope amount, the volume, an EQ band', () => {
  for (const n of ['Drive', 'Width', 'Feedback', 'Env amount', 'Volume', 'Sub', 'Low freq', 'Mix', 'Knob 3', '']) assert.equal(istFilterKnopf(n), false, n);
});

test('Surge parameters: every filter, low cut and high cut value; drive, feedback and the macros stay unclassified', () => {
  for (const n of ['a_filter1_cutoff', 'a_filter1_resonance', 'a_filter1_envmod', 'a_filter2_cutoff', 'b_filter1_cutoff', 'a_lowcut', 'b_highcut']) assert.equal(istFilterSurge(n), true, n);
  for (const n of ['a_ws_drive', 'a_feedback', 'makro_1', 'volume', 'a_osc1_pitch', 'a_amp_attack']) assert.equal(istFilterSurge(n), false, n);
});

test('the book remembers the stream that was told, per stream; the role it gives is the one set, else the suggestion', () => {
  const g = new Gewissen({ takt: () => 100 });
  assert.equal(g.rittSchonGesagt(2), false);
  g.rittVermerken(2);
  assert.equal(g.rittSchonGesagt(2), true);
  assert.equal(g.rittSchonGesagt(3), false);
  assert.equal(g.rolleVon(2, () => 'bass'), 'bass');
  assert.equal(g.rolleVon(3, () => 'figur'), 'figur');
});
