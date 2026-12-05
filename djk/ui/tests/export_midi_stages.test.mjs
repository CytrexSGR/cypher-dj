// Wave 27 P1: the MIDI export applies the deterministic stages of a track's MIDI chain (chord, scale, synced arp, velocity, groove swing) and names the
// ones it cannot apply (random arp, free arp, velocity zufall, chance, groove humanise) in nicht_angewandt; opt.stufen false writes the notes as stored.
import test from 'node:test';
import assert from 'node:assert/strict';
import { midiTeile } from '../project/export_midi.ts';

const klip = (noten, o = {}) => ({ id: 'c', art: 'midi', name: 'c', start_beat: 0, laenge_beats: 4, noten, ...o });
const n = (id, beat, laenge, ton, vel = 100) => ({ id, beat, laenge, ton, vel });
const spur = (midi, noten, o = {}) => ({ id: 's1', nr: 1, name: 'A', art: 'instrument', mute: false, solo: false, clips: [klip(noten)], ...(midi ? { midi } : {}), ...o });
const teil = (midi, noten, p = {}, opt = {}) => midiTeile({ spuren: [spur(midi, noten, { clips: [klip(noten, { laenge_beats: 8 })] })], ...p }, 0, 8, undefined, opt)[0];
const form = (t) => t.noten.map((x) => [x.beat, x.laenge, x.ton, x.vel]);

test('no chain, `aus`, and stufen false: the notes as stored', () => {
  const noten = [n('a', 0, 1, 60)];
  const roh = [[0, 1, 60, 100]];
  assert.deepEqual(form(teil(undefined, noten)), roh);
  assert.deepEqual(form(teil({ aus: true, akkord: { intervalle: [4] } }, noten)), roh);
  const aus = teil({ akkord: { intervalle: [4, 7] }, chance: 50 }, noten, {}, { stufen: false });
  assert.deepEqual(form(aus), roh);
  assert.equal(aus.nicht_angewandt, undefined);
});

test('chord: every input gets its intervals, outside 0..127 dropped, the input first', () => {
  const t = teil({ akkord: { intervalle: [4, 7, 70] } }, [n('a', 0, 1, 60)]);
  assert.deepEqual(form(t), [[0, 1, 60, 100], [0, 1, 64, 100], [0, 1, 67, 100]]);
  assert.equal(t.nicht_angewandt, undefined);
});

test('scale: the nearest pitch in the scale, a tie goes down; a chord is bent through it and deduplicated', () => {
  const dur = { grundton: 0, skala: 'major' };   // C D E F G A B
  assert.deepEqual(form(teil({ skala: dur }, [n('a', 0, 1, 61), n('b', 1, 1, 66)])), [[0, 1, 60, 100], [1, 1, 65, 100]]);   // C# -> C (tie down), F# -> F (tie down)
  assert.deepEqual(form(teil({ skala: dur, akkord: { intervalle: [1] } }, [n('a', 0, 1, 60)])), [[0, 1, 60, 100]]);   // 61 -> 60 is the same pitch
});

test('scale of the project key and of the harmony lane', () => {
  const noten = [n('a', 0, 1, 61), n('b', 5, 1, 61)];
  const t = teil({ skala: { quelle: 'projekt' } }, noten, { tonart: { grundton: 0, skala: 'major' } });
  assert.deepEqual(t.noten.map((x) => x.ton), [60, 60]);
  // no key: no stage
  assert.deepEqual(teil({ skala: { quelle: 'projekt' } }, noten).noten.map((x) => x.ton), [61, 61]);
  // a lane: from beat 4 on C# major holds 61 as it is
  const lane = { eintraege: [{ beat: 0, grundton: 0, skala: 'major' }, { beat: 4, grundton: 1, skala: 'major' }] };
  assert.deepEqual(teil({ skala: { quelle: 'projekt' } }, noten, { tonart: { grundton: 0, skala: 'major' }, harmonie: lane }).noten.map((x) => x.ton), [60, 61]);
});

test('velocity: fixed value and curve; chance, zufall and humanise are named, not applied', () => {
  assert.deepEqual(form(teil({ velocity: { kurve: 0, zufall: 0, fest: 90 } }, [n('a', 0, 1, 60, 30)])), [[0, 1, 60, 90]]);
  const k = teil({ velocity: { kurve: 1, zufall: 0 } }, [n('a', 0, 1, 60, 64)]);   // 127 * (64/127) ** 2^-2 = 127 * 0.8425 = 107
  assert.equal(k.noten[0].vel, Math.round(127 * Math.pow(64 / 127, 0.25)));
  assert.equal(k.nicht_angewandt, undefined);
  const z = teil({ velocity: { kurve: 0, zufall: 10 }, chance: 50, groove: { swing: 50, raster: '1/8', humanise: 5 } }, [n('a', 0, 1, 60)]);
  assert.deepEqual(z.nicht_angewandt, ['velocity.zufall', 'chance', 'groove.humanise']);
  assert.deepEqual(form(z), [[0, 1, 60, 100]]);
});

const arp = (muster, o = {}) => ({ muster, sync: true, rate: '1/4', oktaven: 1, gate: 0.5, ...o });
const halt = [n('a', 0, 4, 64), n('b', 0, 4, 60), n('c', 0, 4, 67)];   // E C G held for 4 beats, steps of a beat

test('arp up, down, updown, downup, chord, played: step order on the project grid, gate 0.5 of the step', () => {
  const tonfolge = (m) => teil({ arp: arp(m) }, halt).noten.map((x) => x.ton);
  assert.deepEqual(tonfolge('up'), [60, 64, 67, 60]);
  assert.deepEqual(tonfolge('down'), [67, 64, 60, 67]);
  assert.deepEqual(tonfolge('updown'), [60, 64, 67, 64]);
  assert.deepEqual(tonfolge('downup'), [67, 64, 60, 64]);
  assert.deepEqual(tonfolge('played'), [64, 60, 67, 64]);
  const c = teil({ arp: arp('chord') }, halt);
  assert.deepEqual(c.noten.filter((x) => x.beat === 0).map((x) => x.ton), [60, 64, 67]);
  assert.equal(c.noten.length, 12);
  const u = teil({ arp: arp('up') }, halt);
  assert.deepEqual(u.noten.map((x) => [x.beat, x.laenge]), [[0, 0.5], [1, 0.5], [2, 0.5], [3, 0.5]]);
});

test('arp: octaves, chord and scale before it, velocity after it; a note held between grid points waits for the next step', () => {
  const o = teil({ arp: arp('up', { oktaven: 2 }) }, [n('a', 0, 2, 60)]);
  assert.deepEqual(o.noten.map((x) => x.ton), [60, 72]);
  const a = teil({ arp: arp('up'), akkord: { intervalle: [4] }, velocity: { kurve: 0, zufall: 0, fest: 80 } }, [n('a', 0, 2, 60)]);
  assert.deepEqual(a.noten.map((x) => [x.beat, x.ton, x.vel]), [[0, 60, 80], [1, 64, 80]]);
  // a note that starts at 0.5 (a half step after the grid point, more than 1/8 of the step): the phrase starts on the next grid point at beat 1
  const spaet = teil({ arp: arp('up') }, [n('a', 0.5, 1.5, 60)]);
  assert.deepEqual(spaet.noten.map((x) => [x.beat, x.ton]), [[1, 60]]);
});

test('arp D5: a note up to 1/8 step after an unused grid point starts the phrase at once', () => {
  const t = teil({ arp: arp('up') }, [n('a', 1.1, 1.9, 60)]);   // grid points 0 and 1 passed unused; 1.1 is within 1/8 of the step after 1
  assert.deepEqual(t.noten.map((x) => [Math.round(x.beat * 100) / 100, x.ton]), [[1.1, 60], [2, 60]]);
});

test('arp: random and free are named and left out (the notes pass on through chord and scale); sync arp alone names nothing', () => {
  const r = teil({ arp: arp('random'), akkord: { intervalle: [7] } }, [n('a', 0, 1, 60)]);
  assert.deepEqual(r.nicht_angewandt, ['arp.random']);
  assert.deepEqual(r.noten.map((x) => x.ton), [60, 67]);
  const f = teil({ arp: { muster: 'up', sync: false, hz: 8, oktaven: 1, gate: 0.5 } }, [n('a', 0, 1, 60)]);
  assert.deepEqual(f.nicht_angewandt, ['arp.frei']);
  assert.deepEqual(f.noten.map((x) => x.ton), [60]);
  assert.equal(teil({ arp: arp('up') }, halt).nicht_angewandt, undefined);
});

test('groove swing: the off-beat of a 1/8 pair moves to swing percent of the pair, length kept; swing 50 changes nothing', () => {
  const noten = [n('a', 0, 0.25, 60), n('b', 0.5, 0.25, 60), n('c', 1, 0.25, 60), n('d', 1.5, 0.25, 60)];
  const t = teil({ groove: { swing: 75, raster: '1/8', humanise: 0 } }, noten);
  assert.deepEqual(t.noten.map((x) => x.beat), [0, 0.75, 1, 1.75]);   // pair = 1 beat, the off-beat 0.5 goes to 0.75
  assert.ok(t.noten.every((x) => x.laenge === 0.25));
  assert.deepEqual(teil({ groove: { swing: 50, raster: '1/8', humanise: 0 } }, noten).noten.map((x) => x.beat), [0, 0.5, 1, 1.5]);
});

test('the swing of an arp step: the groove is the last stage', () => {
  const t = teil({ arp: arp('up', { rate: '1/8' }), groove: { swing: 75, raster: '1/8', humanise: 0 } }, [n('a', 0, 1, 60)]);
  assert.deepEqual(t.noten.map((x) => x.beat), [0, 0.75]);
});

test('a track without notes in the range stays out, also when the chain would drop everything', () => {
  assert.deepEqual(midiTeile({ spuren: [spur({ akkord: { intervalle: [4] } }, [])] }, 0, 8), []);
});
