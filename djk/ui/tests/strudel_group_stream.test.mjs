// Plan strudel-common-bar, merge check: the files the server side writes (legeGruppeAb / stellWiederHer, task 1) are read by a real
// StromLauf (task 2) and its status.json is judged by the server's auswerten (task 3). Names, types, file order and status fields meet here.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StromLauf } from '../../generator/src/stream_run.mjs';
import { legeGruppeAb, stellWiederHer } from '../../generator/src/group_storage.mjs';
import { auswerten } from '../areas/live/strudel_group_bar.ts';

const stand = (ordner) => JSON.parse(fs.readFileSync(path.join(ordner, 'status.json'), 'utf8'));
function strom(nr, beat) {
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'gruppe-strom-'));
  const lauf = new StromLauf({ strom: nr, ziel: 'midi:test:1', ordner, sende: () => {}, beatJetzt: () => beat, log: () => {}, jetztUs: () => 0 });
  return { ordner, lauf };
}

test('a group pair written by legeGruppeAb lands (gelandet) or is missed (verpasst); the restore keeps the playing pattern', () => {
  const a = strom(1, 10), b = strom(2, 17);
  for (const x of [a, b]) {
    fs.writeFileSync(path.join(x.ordner, 'strom1.js'), 'note("c3 e3")');
    x.lauf.musterLesen(true);   // first read after start: today's path
  }
  const vorher = { 1: stand(a.ordner), 2: stand(b.ordner) };
  for (const x of [a, b]) legeGruppeAb(x.ordner, { text: 'note("g3 b3")', von: 'test', zeit: 1, ziel_beat: 16, gruppe: 'g1' });
  a.lauf.musterLesen();
  b.lauf.musterLesen();
  const aus = auswerten('g1', vorher, { 1: stand(a.ordner), 2: stand(b.ordner) });
  assert.deepEqual(aus, { 1: 'gelandet', 2: 'verpasst' });
  assert.equal(stand(a.ordner).ab_beat, 16);
  assert.equal(stand(a.ordner).nr, vorher[1].nr + 1);
  assert.equal(stand(b.ordner).nr, vorher[2].nr, 'the missed stream keeps its pattern number');

  // the server writes the old pattern back for the missed stream, marked with the nr read from status.json
  const nrB = stand(b.ordner).nr;
  stellWiederHer(b.ordner, { text: 'note("c3 e3")\n', von: 'test', zeit: 1, bleibt_nr: nrB });
  const davor = stand(b.ordner);
  b.lauf.musterLesen();
  assert.deepEqual(stand(b.ordner), davor, 'restore of the playing pattern: no new status, no new pattern');
  assert.equal(b.lauf.planer.nr, nrB);
});

test('the landing check uses the clock after the compile: a target that slipped inside the reserve while compiling is missed', () => {
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'gruppe-strom-'));
  let aufrufe = 0;
  // first read of the clock (before the compile) says beat 15.0 (target 16 is far enough), the second (after it) says 15.9
  const beatJetzt = () => (++aufrufe <= 1 ? 15 : 15.9);
  const lauf = new StromLauf({ strom: 3, ziel: 'midi:test:1', ordner, sende: () => {}, beatJetzt, log: () => {}, jetztUs: () => 0 });
  fs.writeFileSync(path.join(ordner, 'strom1.js'), 'note("c3 e3")');
  lauf.musterLesen(true);
  const nr = lauf.planer.nr;
  legeGruppeAb(ordner, { text: 'note("g3 b3")', von: 'test', zeit: 1, ziel_beat: 16, gruppe: 'g1' });
  aufrufe = 0;
  lauf.musterLesen();
  assert.equal(lauf.planer.nr, nr, 'the old pattern stays');
  assert.ok(stand(ordner).verpasst, 'status says verpasst');
  assert.equal(stand(ordner).verpasst.beat, 15.9);
});

test('a shifted rewrite carries the fade start of its pattern: the stream compiles with it, not with the switch bar', () => {
  const x = strom(5, 10);
  fs.writeFileSync(path.join(x.ordner, 'strom1.js'), 'note("c3 e3")');
  x.lauf.musterLesen(true);
  legeGruppeAb(x.ordner, { text: 'note("c3").rein(4)', von: 'test', zeit: 1, ziel_beat: 16, gruppe: 'g1', anker: 0 });
  x.lauf.musterLesen();
  const [hap] = x.lauf.planer.plan.at(-1).muster.queryArc(4, 5);   // bar 5: four bars after the fade start
  assert.ok((hap.value.gain ?? hap.value.velocity) > 0.5, JSON.stringify(hap.value));
});
