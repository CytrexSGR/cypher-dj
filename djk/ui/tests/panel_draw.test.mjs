// Drawing across a row of faders (public/panel_draw.js): one stroke of the mouse sets every bar it passes, at the height where it passes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { strokeValues, strokeGroups } from '../public/panel_draw.js';
import { pruefePanel, reglerBereiche } from '../graphs.ts';

// four bars, 20 wide with 10 between, 100 high from y = 50 down to 150
const bars = [0, 1, 2, 3].map((i) => ({ nr: `k${i + 1}`, left: 30 * i, right: 30 * i + 20, top: 50, height: 100 }));

test('a press sets the bar under the pointer from its height', () => {
  assert.deepEqual(strokeValues(bars, { x: 40, y: 75 }, { x: 40, y: 75 }), [['k2', 0.75]]);
});

test('above the bars is full, below is empty, between two bars nothing', () => {
  assert.deepEqual(strokeValues(bars, { x: 5, y: -10 }, { x: 5, y: -10 }), [['k1', 1]]);
  assert.deepEqual(strokeValues(bars, { x: 5, y: 900 }, { x: 5, y: 900 }), [['k1', 0]]);
  assert.deepEqual(strokeValues(bars, { x: 25, y: 75 }, { x: 25, y: 75 }), []);
});

test('a fast stroke skips no bar: those in between take the height of the line at their middle', () => {
  const got = strokeValues(bars, { x: 10, y: 150 }, { x: 100, y: 60 });
  assert.deepEqual(got.map((x) => x[0]), ['k2', 'k3', 'k4']);
  assert.ok(Math.abs(got[0][1] - 0.3) < 1e-9, `${got[0][1]}`);   // middle of bar 2 is x = 40: a third of the way
  assert.ok(Math.abs(got[1][1] - 0.6) < 1e-9, `${got[1][1]}`);
  assert.equal(got[2][1], 0.9);                                  // the bar under the pointer takes the pointer's height
});

test('a stroke to the left works the same way', () => {
  const got = strokeValues(bars, { x: 100, y: 60 }, { x: 10, y: 150 });
  assert.deepEqual(got.map((x) => x[0]), ['k1', 'k2', 'k3']);
});

test('a group keeps its bars and writes a whole stroke through setze', () => {
  const written = [];
  const groups = strokeGroups((nr, v) => written.push([nr, Math.round(v * 100)]));
  const el = (i) => ({ getBoundingClientRect: () => ({ left: 30 * i, right: 30 * i + 20, top: 50, height: 100 }) });
  const first = groups.join('steps', 'k1', el(0));
  groups.join('steps', 'k2', el(1));
  groups.join('other', 'k9', el(2));   // another group is not painted
  first.start({ clientX: 10, clientY: 100 });
  first.move({ clientX: 70, clientY: 50 });
  assert.deepEqual(written, [['k1', 50], ['k2', 75]]);
});

// steps 1-8 stacked over steps 9-16, as in a narrow plate: both rows share their x places
test('a stroke writes only the row it was pressed in, also above, below and across the other row', () => {
  const written = [];
  const groups = strokeGroups((nr, v) => written.push([nr, Math.round(v * 100)]));
  const el = (i, top) => ({ getBoundingClientRect: () => ({ left: 30 * i, right: 30 * i + 20, top, height: 100 }) });
  const upper = [0, 1].map((i) => groups.join('steps', `a${i}`, el(i, 50)));
  const lower = [0, 1].map((i) => groups.join('steps', `b${i}`, el(i, 200)));
  upper[0].start({ clientX: 10, clientY: 70 });
  upper[0].move({ clientX: 40, clientY: 70 });
  assert.deepEqual(written, [['a0', 80], ['a1', 80]]);
  written.length = 0;
  lower[1].start({ clientX: 40, clientY: 280 });
  lower[1].move({ clientX: 10, clientY: 60 });   // dragged up into the upper row: still the lower one, at full
  assert.deepEqual(written, [['b1', 20], ['b0', 100]]);
});

test('two sections side by side are one row: a stroke runs through both', () => {
  const written = [];
  const groups = strokeGroups((nr) => written.push(nr));
  const el = (left, top) => ({ getBoundingClientRect: () => ({ left, right: left + 20, top, height: 100 }) });
  const first = groups.join('steps', 'k1', el(0, 50));
  groups.join('steps', 'k9', el(200, 51));   // another section, the same line
  first.start({ clientX: 10, clientY: 100 });
  first.move({ clientX: 210, clientY: 100 });
  assert.deepEqual(written, ['k1', 'k9']);
});

test('the Filter Motion panel is drawable and passes the server check', () => {
  const dir = new URL('../../instruments/modular_dsp/', import.meta.url);
  const panel = JSON.parse(fs.readFileSync(new URL('paneele/fx-filter-motion.json', dir), 'utf8'));
  const graph = JSON.parse(fs.readFileSync(new URL('demos/fx-filter-motion.json', dir), 'utf8'));
  assert.deepEqual(pruefePanel(panel, 'fx-filter-motion', reglerBereiche(graph)), []);
  const drawn = panel.sections.flatMap((s) => s.controls).filter((c) => c.draw === 'steps');
  assert.deepEqual(drawn.map((c) => c.bind.param), Array.from({ length: 16 }, (_, i) => `k${17 + i}`));
});
