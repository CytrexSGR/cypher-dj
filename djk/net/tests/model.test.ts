import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fromFile, shuffled, DAY_MS } from '../feeds/replay.ts';
import type { QuakeEvent } from '../feeds/quakes.ts';
import { Journey, toPattern, soundOf, announceText, VOICES, CHANGES_PER_VOICE, GEN_BARS, LIFE_BARS, GHOST_BARS, BREAK_BARS, BUILD_BARS, STEPS, type BarPlan } from '../model.ts';
import { piece } from '../pieces/dub-techno.ts';

const day = fromFile(path.join(import.meta.dirname, 'data', 'quakes_day.geojson'));
const endMs = day[day.length - 1].time + 1;
const make = (events: readonly QuakeEvent[] = day) => new Journey({ piece, events, endMs });
const plans = (j: Journey): BarPlan[] => Array.from({ length: j.bars }, (_, i) => j.bar(i));
const quake = (o: Partial<QuakeEvent> = {}): QuakeEvent => ({ id: 'q', time: endMs - DAY_MS / 2, mag: 3, depth_km: 30, lat: 10, lon: 20, place: 'somewhere', ...o });

test('the same day gives the same journey', () => {
  assert.deepEqual(plans(make()), plans(make()));
});

test('every onset sits on the grid and every pitched note in the key', () => {
  for (const events of [day, shuffled(day, 3)]) {
    const j = make(events);
    for (const p of plans(j)) for (const v of VOICES) for (const h of p.hits[v]) {
      assert.ok(Number.isInteger(h.step) && h.step >= 0 && h.step < STEPS, `step ${h.step}`);
      if (h.note !== undefined) {
        const root = v === 'bass' ? piece.bassRoot : piece.stabRoot;
        assert.ok(piece.scale.includes((((h.note - root - j.keyShift) % 12) + 12) % 12), `${v} note ${h.note} in bar ${p.bar}`);
      }
    }
  }
});

test('the bass never sits on the kick, nor do low tones', () => {
  for (const p of plans(make(shuffled(day, 5)))) {
    for (const h of p.hits.bass) assert.ok(h.step % 4 !== 0 && !p.hits.kick.some((k) => k.step === h.step), `bass on the kick in bar ${p.bar}`);
    for (const h of p.hits.perc) if (piece.lowSounds.includes(h.sound!)) assert.notEqual(h.step % 4, 0);
  }
});

test('without data the groove stands: kick, bass and one hat', () => {
  const p = make([]).bar(20);
  assert.ok(p.hits.kick.length >= 4 && p.hits.bass.length >= 4 && p.hits.hat.length >= 3);
  assert.equal(p.hits.stab.length + p.hits.perc.length, 0);
  assert.equal(make([]).drop, null);
});

test('at most two changes per voice and generation', () => {
  const j = make(Array.from({ length: 40 }, (_, i) => quake({ id: `e${i}`, depth_km: 30, time: endMs - DAY_MS / 2 + i * 1000 })));
  for (let bar = 0; bar < j.bars; bar += GEN_BARS) assert.ok(j.soundsAt(bar).filter((s) => s.born === bar && s.voice === 'stab').length <= CHANGES_PER_VOICE);
});

test('a sound stays 16 bars, is a ghost for 4 and goes', () => {
  const j = make([quake({ id: 'one' })]);
  const born = j.soundsAt(Math.floor(j.barOfTime(endMs - DAY_MS / 2) / 4) * 4)[0].born;
  assert.equal(j.soundsAt(born + LIFE_BARS + GHOST_BARS - 1).length, 1);
  assert.equal(j.soundsAt(born + LIFE_BARS + GHOST_BARS).length, 0);
});

test('depth chooses the voice, longitude the tone, latitude the register, strength the echo', () => {
  assert.equal(soundOf(piece, quake({ depth_km: 3 }), 0, 0).voice, 'perc');
  assert.equal(soundOf(piece, quake({ depth_km: 40 }), 0, 0).voice, 'stab');
  assert.equal(soundOf(piece, quake({ depth_km: 300 }), 0, 0).voice, 'low');
  assert.equal(soundOf(piece, quake({ lat: 50 }), 0, 0).octave, 12);
  assert.notEqual(soundOf(piece, quake({ lon: -170 }), 0, 0).degree, soundOf(piece, quake({ lon: 170 }), 0, 0).degree);
  assert.ok(soundOf(piece, quake({ mag: 5 }), 0, 0).repeats > soundOf(piece, quake({ mag: 1 }), 0, 0).repeats);
});

test('the drop is the bar line right after the strongest quake, after break and build', () => {
  const j = make();
  assert.equal(j.drop, Math.floor(j.barOfTime(j.strongest!.time)) + 1);
  const d = j.drop!;
  assert.equal(j.bar(d).section, 'drop');
  assert.equal(j.bar(d - 1).section, 'build');
  assert.equal(j.bar(d - 1).hits.kick.length, 0);
  assert.deepEqual(j.bar(d - 1).hits, j.bar(d - 2).hits);   // nothing to write at the bar before the drop
  assert.ok(j.bar(d).hits.kick.length >= 4 && j.bar(d).hits.bass.length > 0);
  if (d >= BREAK_BARS + 8) { assert.equal(j.bar(d - BREAK_BARS).section, 'break'); assert.equal(j.bar(d - BUILD_BARS - 1).hits.kick.length, 0); }
});

test('a quake that arrives live comes in at the given bar; a big one causes one break, at most one per 64 bars', () => {
  const j = make([quake({ id: 'first', mag: 6, time: endMs - 1000 })]);
  j.add([quake({ id: 'new', mag: 3, place: 'late' })], 21);
  assert.equal(j.soundsAt(20).length, 0);
  assert.ok(j.soundsAt(21).some((s) => s.id === 'new'));
  j.add([quake({ id: 'big', mag: 5.6 })], 34);
  assert.deepEqual(j.drops(), [64, j.drop]);
  j.add([quake({ id: 'big2', mag: 5.8 })], 40);
  assert.equal(j.drops().length, 2);
  const k = make([quake({ id: 'first', mag: 6, time: endMs - DAY_MS + 1000 })]);
  k.add([quake({ id: 'late', mag: 5.6, place: 'the late one' })], 121);
  assert.equal(k.drops()[1], 144);
  assert.ok(k.bars > 144, 'the journey lasts past the extra drop');
  const q = make([]);
  q.add([quake({ id: 'mid', place: 'mid window' })], 21);
  assert.match(q.bar(24).announce!, /mid window/);      // a quake that came in between is named at the next 8-bar line
});

test('at most one announcement per 8 bars, and it names strength, place and time', () => {
  const said = plans(make()).filter((p) => p.announce).map((p) => p.bar);
  assert.ok(said.length > 4);
  for (let i = 1; i < said.length; i++) assert.ok(said[i] - said[i - 1] >= 8, `${said[i - 1]} ${said[i]}`);
  assert.equal(announceText({ mag: 5.1, place: 'south of Tonga', time: Date.UTC(2026, 0, 1, 23, 14) }), 'M 5.1, south of Tonga, 23:14 UTC');
});

test('the next journey changes the key', () => {
  const a = make(), b = new Journey({ piece, events: day, endMs, index: 1 });
  assert.notEqual(a.keyShift, b.keyShift);
});

test('a bar as a pattern: one lane per sound and level, rests elsewhere', () => {
  assert.equal(toPattern([]), 'silence');
  assert.equal(toPattern([{ step: 0, sound: 'bd:1', gain: 1, len: 1 }, { step: 4, sound: 'bd:1', gain: 1, len: 1 }]),
    's("bd:1 ~ ~ ~ bd:1 ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~").gain(1)');
  assert.match(toPattern([{ step: 2, note: 57, gain: 0.5, len: 2, cutoff: 900, echo: 0.4 }]), /^note\("~ ~ 57 .*\.velocity\(0\.5\)\.legato\(2\)\.cutoff\(900\)\.k6\(0\.4\)$/);
});

test('the break takes floor and low end with its first bar, and after the lift the open hat stays', () => {
  const j = make([quake({ mag: 6, time: endMs - DAY_MS / 2 })]), start = j.drop! - BREAK_BARS;
  for (const b of [start, start + 7]) assert.deepEqual([j.bar(b).hits.kick.length, j.bar(b).hits.bass.length], [0, 0], `bar ${b}`);
  assert.ok(j.bar(j.drop! + BREAK_BARS + 2).hits.hat.some((h) => h.sound === 'oh:1'));
});

test('the break says which quake is coming, the drop names it, and the place is short', () => {
  const j = make([quake({ mag: 6, time: endMs - DAY_MS / 2, place: '190 km SSE of Baubau, Indonesia' })]);
  assert.match(j.bar(j.drop! - BREAK_BARS).announce!, /^Coming in 32 bars: M 6\.0, Baubau, Indonesia, /);
  assert.match(j.bar(j.drop!).announce!, /^Drop: M 6\.0, Baubau, Indonesia, /);
});

test('between the countdown and the drop no other quake is named', () => {
  const j = make([quake({ mag: 6, time: endMs - DAY_MS / 2 }), ...Array.from({ length: 200 }, (_, i) => quake({ mag: 2 + (i % 20) / 10, time: endMs - DAY_MS + (i + 1) * (DAY_MS / 202) }))]);
  const said = Array.from({ length: BREAK_BARS - 1 }, (_, i) => j.bar(j.drop! - BREAK_BARS + 1 + i).announce).filter(Boolean);
  assert.deepEqual(said, []);
});
