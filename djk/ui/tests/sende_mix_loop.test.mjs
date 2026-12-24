import test from 'node:test';
import assert from 'node:assert/strict';
import { mixWill, loopWill, fensterMs, recZiel, recFortschritt, rasterAnsicht } from '../public/sende/szenen/mix_ausloeser.js';

const uhr = { bpm: 120, beat: 0, takt: 0, taktart: [4, 4] };   // 2 bars = 4000 ms
const regie = (f) => ({ a: 'regie', f: { t: 0, quelle: 'cypher', ziel: {}, ...f } });

test('window is two bars from the clock', () => {
  assert.equal(fensterMs(uhr), 4000);
  assert.equal(fensterMs({ bpm: 60, taktart: [3, 4] }), 6000);
  assert.equal(fensterMs(null), 4000);
});

test('mix: announced drop or break wins 95', () => {
  const z = { uhr, letzte: [] };
  assert.equal(mixWill({ a: 'ansage', f: { text: 'Break in 4 bars, then the drop', in_takten: 4 } }, z), 95);
  assert.equal(mixWill({ a: 'ansage', f: { text: 'Drop now' } }, z), 95);
  assert.equal(mixWill({ a: 'ansage', f: { text: 'Adding a piano' } }, z), 0);
  assert.equal(mixWill({ a: 'ansage', f: { text: 'Break soon', ziel: { strom: 3 } } }, z), 0);
  assert.equal(mixWill(regie({ art: 'szene', label: 'Scene change: the drop' }), z), 95);
  assert.equal(mixWill(regie({ art: 'muster', ziel: { strom: 1 }, label: 'x', text: 'stack(s("break"))' }), z), 0);
});

test('mix: three channels within two bars give 40', () => {
  const k = (kanal, t) => regie({ art: 'regler', t, ziel: { kanal } });
  const letzte = [k('erz/2', 3000), k('erz/1', 2000)];
  assert.equal(mixWill(k('erz/3', 3500), { uhr, letzte }), 40);
  assert.equal(mixWill(k('erz/3', 3500), { uhr, letzte: [k('erz/1', 2000)] }), 0);
  assert.equal(mixWill(k('erz/3', 3500), { uhr, letzte: [k('erz/2', 3000), k('erz/2', 2900)] }), 0);
  // too old: outside two bars
  assert.equal(mixWill(k('erz/3', 9000), { uhr, letzte: [k('erz/2', 3000), k('erz/1', 2000)] }), 0);
});

test('mix: loop events and noise stay at 0', () => {
  const z = { uhr, letzte: [] };
  assert.equal(mixWill(regie({ art: 'loop', label: 'Recording' }), z), 0);
  assert.equal(mixWill({ a: '/uhr', f: { bpm: 120 } }, z), 0);
  assert.equal(mixWill(null, z), 0);
});

test('loop: 88 for regie art loop only', () => {
  assert.equal(loopWill(regie({ art: 'loop' })), 88);
  assert.equal(loopWill(regie({ art: 'regler' })), 0);
  assert.equal(loopWill({ a: 'ansage', f: { art: 'loop' } }), 0);
});

test('rec target and fill', () => {
  assert.deepEqual(recZiel({ ziel: 'loopplayer/5/1' }), { track: 5, zelle: 1 });
  assert.equal(recZiel({ ziel: 'x' }), null);
  const rec = { laeuft: true, ziel: 'loopplayer/1/1', takte: 4, ab_beat: 28 };
  assert.equal(recFortschritt(rec, { beat: 20, taktart: [4, 4] }), 0);
  assert.equal(recFortschritt(rec, { beat: 36, taktart: [4, 4] }), 0.5);
  assert.equal(recFortschritt(rec, { beat: 99, taktart: [4, 4] }), 1);
  assert.equal(recFortschritt({ laeuft: false }, uhr), null);
});

test('raster: the eight tracks of the player, recording cell fills, playing cell marked, defensive on empty', () => {
  const leer = rasterAnsicht(undefined, null, uhr);
  assert.equal(leer.length, 8);
  assert.ok(leer.every((s) => s.zellen.length === 8 && s.zellen.every((c) => c.zustand === 'leer')));
  const player = { tracks: [{ track: 1, name: 'L1', zellen: [{ name: 'a' }, null, { name: 'c' }], lauf: { zelle: 3 } }] };
  const rec = { laeuft: true, ziel: 'loopplayer/1/2', takte: 4, ab_beat: 0 };
  const r = rasterAnsicht(player, rec, { beat: 8, taktart: [4, 4] });
  assert.equal(r[0].zellen[0].zustand, 'voll');
  assert.equal(r[0].zellen[1].zustand, 'nimmt');
  assert.equal(r[0].zellen[1].fuell, 0.5);
  assert.equal(r[0].zellen[2].zustand, 'spielt');
});
