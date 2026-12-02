// INHALT (content lane, C13): geometry of the lane as pure functions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { baueLane, trefferBei, stimmungText, zeilen } from '../public/inhalt/geometrie.js';
import { sicht } from './inhalt_fixture.mjs';

test('ticks sit at beat * px, downbeats are bars numbered by their order', () => {
  const l = baueLane(sicht());
  assert.equal(l.ticks.length, 8);
  assert.deepEqual(l.ticks.filter((t) => t.art === 'takt').map((t) => [t.x, t.nr, t.index]), [[40, 1, 1], [200, 2, 5]]);
  assert.equal(l.ticks[3].x, 120);
  assert.equal(l.breite, 320);
});

test('bar numbers count downbeats left of the view too; ticks outside are dropped', () => {
  const l = baueLane(sicht({ von_beat: 3, bis_beat: 7 }));
  assert.deepEqual(l.ticks.map((t) => t.x), [0, 40, 80, 120, 160]);
  assert.deepEqual(l.ticks.filter((t) => t.art === 'takt').map((t) => t.nr), [2]);
});

test('without beats the bars come from takte', () => {
  const s = sicht(); delete s.arten.beats;
  assert.deepEqual(baueLane(s).ticks.map((t) => [t.art, t.x, t.nr]), [['takt', 40, 1]]);
});

test('key segments run to the next entry, the last to the right edge; grades are kept', () => {
  const l = baueLane(sicht());
  assert.deepEqual(l.tonarten, [{ x0: 0, x1: 160, name: 'C major', grad: 'erkannt', index: 0 }, { x0: 160, x1: 320, name: 'D major', grad: 'justiert', index: 1 }]);
});

test('a chord gap (all intervals 0) is no segment, indices still point into the entry list', () => {
  const l = baueLane(sicht());
  assert.deepEqual(l.akkorde.map((c) => [c.name, c.x0, c.x1, c.index, c.grad]), [['C', 0, 80, 0, 'erkannt'], ['G', 160, 320, 2, 'bestaetigt']]);
});

test('tuning is in cents from 440 Hz', () => {
  assert.equal(stimmungText(440), '+0 ct');
  assert.equal(stimmungText(443.1), '+12 ct');
  assert.equal(stimmungText(436), '-16 ct');
  assert.deepEqual(baueLane(sicht()).stimmung, { text: '+12 ct', grad: 'erkannt' });
  const s = sicht(); delete s.arten.stimmung;
  assert.equal(baueLane(s).stimmung, null);
});

test('rows tile the height', () => {
  const z = zeilen(90);
  assert.deepEqual([z.ticks[0], z.ticks[1], z.tonart[1], z.akkord[1]], [0, 31, 60, 90]);
  assert.equal(z.ticks[1], z.tonart[0]);
});

test('trefferBei: bar line within 4 px, key segment, chord, nothing on a gap or outside', () => {
  const l = baueLane(sicht()), z = l.zeilen;
  assert.deepEqual(trefferBei(l, 42, 5), { art: 'takt', index: 1 });
  assert.deepEqual(trefferBei(l, 204, 5), { art: 'takt', index: 5 });
  assert.equal(trefferBei(l, 46, 5), null, '6 px away from the bar line');
  assert.equal(trefferBei(l, 80, 5), null, 'a plain beat is not clickable');
  assert.deepEqual(trefferBei(l, 100, z.tonart[0] + 3), { art: 'tonart', index: 0 });
  assert.deepEqual(trefferBei(l, 160, z.tonart[0] + 3), { art: 'tonart', index: 1 }, 'boundary belongs to the next segment');
  assert.deepEqual(trefferBei(l, 250, z.akkord[0] + 3), { art: 'akkord', index: 2 });
  assert.equal(trefferBei(l, 100, z.akkord[0] + 3), null, 'the gap');
  assert.equal(trefferBei(l, 500, z.tonart[0] + 3), null);
  assert.equal(trefferBei(l, 100, 200), null);
});

test('empty and missing kinds give an empty lane', () => {
  const l = baueLane({ clip_id: 'c', quelle_sha: 'x', arten: {}, von_beat: 0, bis_beat: 4, px_je_beat: 10, hoehe: 60 });
  assert.deepEqual([l.ticks, l.tonarten, l.akkorde, l.stimmung], [[], [], [], null]);
  assert.equal(trefferBei(l, 5, 5), null);
});

test('a chord with konf under AKKORD_KONF_SCHWELLE is unsure unless corrected; no konf or konf above stays sure (bench M22 part 2)', async () => {
  const { AKKORD_KONF_SCHWELLE } = await import('../public/inhalt/contract.js');
  assert.equal(AKKORD_KONF_SCHWELLE, 0);
  const s = sicht();
  s.arten.akkorde.eintraege[0].konf = -0.05;          // erkannt, under the threshold
  s.arten.akkorde.eintraege[2].konf = -0.2;           // bestaetigt: a corrected chord is never unsure
  let l = baueLane(s);
  assert.deepEqual(l.akkorde.map((c) => c.unsicher ?? false), [true, false]);
  s.arten.akkorde.eintraege[0].konf = 0.1;
  l = baueLane(s);
  assert.deepEqual(l.akkorde.map((c) => 'unsicher' in c), [false, false]);
  s.arten.akkorde.eintraege[0].konf = null;
  assert.equal('unsicher' in baueLane(s).akkorde[0], false);
});
