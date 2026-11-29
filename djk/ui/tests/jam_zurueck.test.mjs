// Studio jam stage 3, task Z1: the states of a take at one bar as an unsaved scene (pure part, hand-written log).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { szeneAmTakt, zurueckSzene } from '../areas/proj/jam_zurueck.ts';
import { JAM_DATEI } from '../areas/proj/jam_log.ts';
import { tmpOrdner } from './support/project.mjs';

const strudel = (code) => ({ quelle: 'strudel', code, loop_takte: 1, phase_takte: 3 });
const STUMM = { quelle: 'stumm' };
const hand = { quelle: 'hand', noten: [{ beat: 0, laenge: 1, ton: 36, vel: 100 }], loop_takte: 2, phase_takte: 1 };
const kopf = (take, spuren) => ({ art: 'take', take, zeit: '2026-11-29T10:00:00Z', tempo: 130, takt_laenge: 4, spuren });
const sp = (id, stand) => ({ id, name: id, instrument: 'kit:x', stand });
const stand = (take, takt, spur, st) => ({ art: 'stand', take, takt, spur, stand: st, quelle: 'andreas' });
const schreibe = (t, zeilen) => {
  const o = tmpOrdner(t);
  fs.writeFileSync(path.join(o, JAM_DATEI), zeilen.map((z) => JSON.stringify(z)).join('\n') + '\n');
  return o;
};
const log = (t) => schreibe(t, [
  kopf(1, [sp('bass', STUMM), sp('drums', hand)]), stand(1, 5, 'bass', strudel('note("c2")')), stand(1, 9, 'drums', STUMM),
  stand(1, 9, 'bass', strudel('note("g2")')), { art: 'ende', take: 1, takte: 12 },
]);

test('the states at bar 9', (t) => {
  const s = szeneAmTakt(log(t), 1, 9, 4);
  assert.deepEqual(s, { id: 'j0', name: 'bar 9', spuren: { bass: { quelle: 'strudel', code: 'note("g2")' }, drums: { quelle: 'stumm' } } });
  const f = szeneAmTakt(log(t), 1, 6, 4);
  assert.deepEqual(f.spuren, { bass: { quelle: 'strudel', code: 'note("c2")' }, drums: { quelle: 'hand', noten: hand.noten, loop_takte: 2 } }, 'no phase');
});

test('bar 0, a bar after the end and a fraction are takt_ungueltig; an unknown take is kein_take', (t) => {
  const o = log(t);
  for (const b of [0, 13, 2.5, -1, NaN]) assert.deepEqual(szeneAmTakt(o, 1, b, 4), 'takt_ungueltig', String(b));
  assert.deepEqual(szeneAmTakt(o, 7, 1, 4), 'kein_take');
  assert.equal(szeneAmTakt(o, 1, 12, 4).name, 'bar 12', 'the last bar of the take is valid');
});

test('no take in the log', (t) => {
  const o = tmpOrdner(t);
  assert.throws(() => zurueckSzene(o, { takt: 1 }, 4), (e) => e.code === 404 && e.fehler === 'kein_take');
});

test('the body: the last take is the default, an unknown field and a bad bar are refused', (t) => {
  const o = log(t);
  assert.equal(zurueckSzene(o, { takt: 2 }, 4).name, 'bar 2');
  assert.equal(zurueckSzene(o, { takt: 2, take: 1 }, 4).name, 'bar 2');
  assert.throws(() => zurueckSzene(o, { takt: 2, x: 1 }, 4), (e) => e.code === 400 && e.fehler === 'argument_ungueltig');
  assert.throws(() => zurueckSzene(o, { takt: 2, take: 'a' }, 4), (e) => e.fehler === 'argument_ungueltig');
  assert.throws(() => zurueckSzene(o, { takt: 99 }, 4), (e) => e.code === 400 && e.fehler === 'takt_ungueltig');
  assert.throws(() => zurueckSzene(o, {}, 4), (e) => e.fehler === 'takt_ungueltig');
  assert.throws(() => zurueckSzene(o, { takt: 1, take: 5 }, 4), (e) => e.code === 404 && e.fehler === 'kein_take');
});
