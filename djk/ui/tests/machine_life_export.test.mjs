// LIFE in the launch history and in the arrangement export: the export writes what was played, pass by pass from the launch, with the setting that was
// in force; at 0 (and without LIFE) the written notes are those of the stored pattern.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fensterNoten } from '../project/machine_arrangement.ts';
import { rolleZeileAus } from '../project/machine_ausrollen.ts';
import { lifeEintrag, startEintrag, laufZuAbschnitten } from '../project/machine_history.ts';
import { lifeTracks, rowLife, filledRows } from '../project/machine_life_row.ts';

const takt = { typ: 'takt16', raster: 'takt' };
const info = { rastend: () => new Set() };
const note = (beat, ton, vel, i) => ({ id: `n${ton}_${i}`, beat, laenge: 0.25, ton, vel });
const cell = (notes) => ({ id: 'c1', name: 'c', farbe: 1, art: 'midi', laenge_beats: 4, noten: notes });
const track = (id, z) => { const mzellen = Array(16).fill(null); mzellen[0] = z; return { id, name: id, mzellen, geraet: { art: 'intern' } }; };
const kick = () => cell([0, 1, 2, 3].map((b, i) => note(b, 36, 110, i)));
const hats = () => cell(Array.from({ length: 16 }, (_, i) => note(i / 4, 42, i % 4 === 2 ? 110 : 70, i)));
const tracks = () => [track('s1', kick()), track('s2', hats())];
const clip = (window) => window.noten.map((n) => [Math.round(n.beat * 960), n.ton, n.vel, Math.round(n.laenge * 960)]);
const state = { amount: 80 };

test('the history holds LIFE from the launch of a run and every change of it', () => {
  let runs = startEintrag([], 1, 8);
  assert.deepEqual(lifeEintrag(runs, null, 8), runs, 'without LIFE nothing is added');
  runs = lifeEintrag(runs, state, 9);
  assert.deepEqual(runs[0].life, [{ beat: 8, state }], 'the first entry holds from the launch');
  runs = lifeEintrag(runs, state, 20);
  assert.equal(runs[0].life.length, 1);
  runs = lifeEintrag(runs, { amount: 30 }, 24);
  runs = lifeEintrag(runs, null, 32);
  assert.deepEqual(runs[0].life.map((x) => [x.beat, x.state?.amount ?? null]), [[8, 80], [24, 30], [32, null]]);
  runs[0].stopp_beat = 40;
  assert.deepEqual(laufZuAbschnitten(runs[0], () => 4)[0].life, [{ ab: 0, state }, { ab: 16, state: { amount: 30 } }, { ab: 24, state: null }]);
  const plain = startEintrag([], 1, 8);
  plain[0].stopp_beat = 16;
  assert.equal('life' in laufZuAbschnitten(plain[0], () => 4)[0], false);
});

test('the export writes the passes as they played: pass n of the window is pass n of the playback', () => {
  const sp = tracks(), windows = [{ muster: 1, beats: 32, fill: [] }];
  const lt = lifeTracks(takt, sp);
  const out = fensterNoten(takt, sp, windows, info, { tracks: lt, state });
  const row = sp.map((s) => s.mzellen[0]);
  const played = rolleZeileAus(takt, row, { ...info, slot: 1, life: rowLife(state, lt, 1, filledRows(sp)) }).strom[1];
  const beats = [];
  for (let n = 0; n < 8; n++) {
    assert.equal(played.by_beat, 1);
    const pass = played.schleife[n % played.schleife.length];   // a launch on beat 0
    for (const [beat, , , art] of pass.n) if (art === 1) beats.push(Math.round((n * 4 + beat) * 960));
  }
  assert.deepEqual(out[1].fenster[0].noten.map((n) => Math.round(n.beat * 960)), beats);
  assert.equal(out[1].fenster[0].loop_beats, undefined, 'the passes differ: the whole window is written');
  const stored = fensterNoten(takt, sp, windows, info);
  assert.notDeepEqual(clip(out[1].fenster[0]), clip(stored[1].fenster[0]));
  assert.deepEqual(clip(out[0].fenster[0]).filter(([b]) => b % 960 === 0).length, 32, 'the kick stays on every beat');
});

test('a run launched mid song is exported with the variations of its song position', () => {
  const sp = tracks(), lt = lifeTracks(takt, sp);
  let runs = lifeEintrag(startEintrag([], 1, 8), state, 8);
  runs[0].stopp_beat = 24;
  const out = fensterNoten(takt, sp, laufZuAbschnitten(runs[0], () => 4), info, { tracks: lt, state });
  const played = rolleZeileAus(takt, sp.map((s) => s.mzellen[0]), { ...info, slot: 1, life: rowLife(state, lt, 1, filledRows(sp)) }).strom[1];
  const beats = [];
  for (let n = 0; n < 4; n++) {
    for (const [beat, , , art] of played.schleife[(n + 2) % played.schleife.length].n) if (art === 1) beats.push(Math.round((n * 4 + beat) * 960));
  }
  assert.deepEqual(out[1].fenster[0].noten.map((n) => Math.round(n.beat * 960)), beats);
});

test('the export of a run takes the setting in force; 0, null and no LIFE write the stored notes', () => {
  const sp = tracks(), lt = lifeTracks(takt, sp);
  const stored = fensterNoten(takt, sp, [{ muster: 1, beats: 32, fill: [] }], info);
  for (const life of [{ tracks: lt }, { tracks: lt, state: null }, { tracks: lt, state: { amount: 0 } }]) {
    assert.deepEqual(fensterNoten(takt, sp, [{ muster: 1, beats: 32, fill: [] }], info, life), stored);
  }
  // LIFE turned up at beat 16 of the run: the first four passes are the stored pattern
  const turned = fensterNoten(takt, sp, [{ muster: 1, beats: 32, fill: [], life: [{ ab: 0, state: null }, { ab: 16, state }] }], info, { tracks: lt, state });
  const head = (w, to) => clip(w).filter(([b]) => b < to * 960);
  const whole = Array.from({ length: 4 }, (_, n) => head({ noten: stored[1].fenster[0].noten }, stored[1].fenster[0].loop_beats ? 4 : 32)
    .filter(([b]) => b < 3840).map(([b, ...rest]) => [b + n * 3840, ...rest])).flat();
  assert.deepEqual(head(turned[1].fenster[0], 16), whole);
  assert.notDeepEqual(clip(turned[1].fenster[0]).slice(whole.length), Array.from({ length: 4 }, (_, n) => whole.slice(0, 16)
    .map(([b, ...rest]) => [b + (n + 4) * 3840, ...rest])).flat());
});
