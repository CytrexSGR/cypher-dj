// Strudel common bar task 2: the per-read decision both stream processes share, and the status objects.
import test from 'node:test';
import assert from 'node:assert/strict';
import { entscheide, ankerBeat, standNach, standGelandet, standVerpasst } from '../src/landung.mjs';

const ziel = { ziel_beat: 16, gruppe: 'g1' };

test('entscheide: no landing is today, a landing while running is ziel', () => {
  assert.equal(entscheide({ landung: null, erstesLesen: false, nr: 3 }), 'heute');
  assert.equal(entscheide({ landung: null, erstesLesen: true, nr: 0 }), 'heute');
  assert.equal(entscheide({ landung: ziel, erstesLesen: false, nr: 3 }), 'ziel');
});

test('entscheide: the first read after start applies at once, never missed', () => {
  assert.equal(entscheide({ landung: ziel, erstesLesen: true, nr: 0 }), 'heute');
  assert.equal(entscheide({ landung: { bleibt_nr: 0 }, erstesLesen: true, nr: 0 }), 'heute');
});

test('entscheide: bleibt_nr equal to the playing nr is ignored, unequal applies at once', () => {
  assert.equal(entscheide({ landung: { bleibt_nr: 3 }, erstesLesen: false, nr: 3 }), 'ignorieren');
  assert.equal(entscheide({ landung: { bleibt_nr: 0 }, erstesLesen: false, nr: 0 }), 'ignorieren');
  assert.equal(entscheide({ landung: { bleibt_nr: 2 }, erstesLesen: false, nr: 3 }), 'heute');
});

test('ankerBeat: the landing beat for ziel, the switch bar otherwise', () => {
  assert.equal(ankerBeat({ art: 'ziel', zielBeat: 16, vorab: 8 }), 16);
  assert.equal(ankerBeat({ art: 'heute', zielBeat: 16, vorab: 8 }), 8);
  assert.equal(ankerBeat({ art: 'heute', zielBeat: undefined, vorab: -Infinity }), -Infinity);
});

test('status objects', () => {
  assert.deepEqual(standGelandet(4, 16, 'g1'), { nr: 4, ab_beat: 16, fehler: null, taub: [], taub_muster: null, gruppe: 'g1' });
  const letzter = { nr: 3, ab_beat: 8, fehler: null, taub: [], taub_muster: null };
  assert.deepEqual(standVerpasst(letzter, { gruppe: 'g1', ziel_beat: 16, beat: 15.87654 }),
    { ...letzter, verpasst: { gruppe: 'g1', ziel_beat: 16, beat: 15.877 } });
  assert.equal(standVerpasst(letzter, { gruppe: 'g1', ziel_beat: 16, beat: null }).verpasst.beat, null);
  assert.equal(standVerpasst(letzter, { gruppe: 'g1', ziel_beat: 16, beat: -Infinity }).verpasst.beat, null);
});

test('standNach: group status for ziel, today object otherwise, -Infinity reads as null', () => {
  assert.deepEqual(standNach('ziel', ziel, 4, 16), standGelandet(4, 16, 'g1'));
  assert.deepEqual(standNach('heute', null, 2, 8), { nr: 2, ab_beat: 8, fehler: null, taub: [], taub_muster: null });
  assert.equal(standNach('heute', null, 1, -Infinity).ab_beat, null);
});
