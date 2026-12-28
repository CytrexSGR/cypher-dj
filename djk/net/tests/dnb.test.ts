import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fromFile, shuffled } from '../feeds/replay.ts';
import type { QuakeEvent } from '../feeds/quakes.ts';
import { Journey, partHits, toPattern, windowPattern, VOICES, STEPS, LIFE_BARS, BREAK_BARS, type BarPlan, type Hit } from '../model.ts';
import { piece } from '../pieces/dub-dnb.ts';

const day = fromFile(path.join(import.meta.dirname, 'data', 'quakes_day.geojson'));
const endMs = day[day.length - 1].time + 1;
const make = (events: readonly QuakeEvent[] = day, index = 0) => new Journey({ piece, events, endMs, index });
const plans = (j: Journey): BarPlan[] => Array.from({ length: j.bars }, (_, i) => j.bar(i));
const low = piece.parts!.find((p) => p.name === 'low line')!, growl = piece.parts!.find((p) => p.name === 'growl')!;
const span = (h: Hit) => Array.from({ length: h.len }, (_, i) => h.step + i);
const cut = (p: BarPlan) => p.hits.hat.filter((h) => h.begin !== undefined);

test('every onset on the grid, every note in the key, slices inside the break', () => {
  for (const events of [day, shuffled(day, 3), []]) {
    const j = make(events);
    for (const p of plans(j)) for (const v of VOICES) for (const h of p.hits[v]) {
      assert.ok(Number.isInteger(h.step) && h.step >= 0 && h.step < STEPS);
      if (h.begin !== undefined) assert.ok(h.begin >= 0 && h.end! <= 1 && Number.isInteger(h.begin * piece.breaks!.slices));
      if (h.note !== undefined) {
        const root = v === 'bass' ? piece.bassRoot : piece.stabRoot;
        assert.ok(piece.scale.includes((((h.note - root - j.keyShift) % 12) + 12) % 12), `${v} note ${h.note} in bar ${p.bar}`);
      }
    }
  }
});

test('sub and low line are always together, the growl only sounds in the gaps of the bass', () => {
  let growls = 0;
  for (const p of plans(make())) {
    const sub = partHits(p, 'bass'), line = partHits(p, 'bass', low), voice = partHits(p, 'bass', growl);
    assert.deepEqual(line.map((h) => [h.step, h.note! - 12]), sub.map((h) => [h.step, h.note]));
    const taken = new Set(sub.flatMap(span));
    for (const h of voice) assert.ok(span(h).every((s) => !taken.has(s)), `growl over the bass in bar ${p.bar}`);
    growls += voice.length;
  }
  assert.ok(growls > 100);
});

test('the break is cut anew every 8 bars and repeats its straight bars in between', () => {
  const j = make([]);
  const phrase = (n: number) => JSON.stringify([17, 19, 21, 23].map((b) => cut(j.bar(n * 8 + b - 16))));
  for (let n = 2; n < 8; n++) assert.notEqual(phrase(n), phrase(n + 1));
  assert.deepEqual(cut(j.bar(16)), cut(j.bar(18)));
  assert.notDeepEqual(cut(j.bar(16)), cut(j.bar(17)));
});

test('a valley keeps the full low end and comes neither into a break nor into the bars after a drop', () => {
  const j = make(), all = plans(j), valleys = all.filter((p) => p.section === 'valley');
  assert.ok(valleys.length >= 16);
  for (const p of valleys) {
    assert.ok(partHits(p, 'bass').length > 0 && partHits(p, 'bass', low).length > 0, `no low end in bar ${p.bar}`);
    assert.ok(p.bar < j.drop! - BREAK_BARS || p.bar >= j.drop! + BREAK_BARS, `valley in bar ${p.bar}, drop ${j.drop}`);
  }
  assert.ok(all[j.drop!].section === 'drop' && j.bars >= j.drop! + LIFE_BARS);
});

test('without data the loop stands: kick and snare, break, bass, growl', () => {
  const p = make([]).bar(21);
  assert.ok(p.hits.kick.length >= 4 && cut(p).length === 16 && partHits(p, 'bass').length >= 4 && partHits(p, 'bass', growl).length >= 1);
  assert.equal(p.hits.stab.length + p.hits.perc.length, 0);
});

test('a cut bar as a pattern carries the slice positions', () => {
  assert.equal(toPattern([{ step: 0, sound: 'jfa:0', gain: 1, len: 1, begin: 0.5, end: 0.53125 }, { step: 1, sound: 'jfa:0', gain: 1, len: 1, begin: 0, end: 0.03125 }]),
    's("jfa:0 jfa:0 ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~").begin("0.5 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0").end("0.53125 0.03125 1 1 1 1 1 1 1 1 1 1 1 1 1 1").gain(1)');
});

test('a window of bars sounds each bar in its own bar of the studio', () => {
  assert.equal(windowPattern(['a', 'a'], 7), 'a');
  assert.equal(windowPattern(['b0', 'b1', 'b2', 'b3'], 1), 'cat(b0, b1, b2, b3)');
  assert.equal(windowPattern(['b0', 'b1', 'b2', 'b3'], 7), 'cat(b2, b3, b0, b1)');   // bar 7 is cycle 6, place 2
});

test('the break is 24 bars with its build, and the low end goes on under it', () => {
  const j = make(), drop = j.drop!;
  assert.notEqual(j.sectionOf(drop - 25).section, 'break');
  for (let b = drop - 24; b < drop - 8; b++) {
    assert.equal(j.sectionOf(b).section, 'break');
    assert.ok(partHits(j.bar(b), 'bass').length > 0 && partHits(j.bar(b), 'bass', low).length > 0, `no low end in bar ${b}`);
  }
});
