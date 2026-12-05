// The mock core follows E1 (tempo map slice 2): a freeze runs over the duration of the map, not over the base tempo, and a freeze counts as a run of the map
// (a ramp of another source is refused while it runs). No port: the mock core runs in this process.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { neuerKern } from '../../contract/mock_core/module.mjs';
import { kodiere } from '../../contract/mock_core/osc.mjs';
import { tempoKarteFrames } from '../../contract/mock_core/arr.mjs';

// The acceptance map: 120 BPM, a step to 140 at beat 64, a ramp to 100 over 32 beats from beat 96.
const KARTE = { basis_bpm: 120, punkte: [[64, 140, 1], [96, 100, 32]] };

function aufbau(karte) {
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-tk-lauf-'));
  fs.writeFileSync(path.join(ordner, 'wiedergabe-1.json'), JSON.stringify({ format: 'cypherdj-arr/2', nr: 1, ...(karte ? { tempo_karte: karte } : {}), spuren: [] }));
  const log = [];
  const K = neuerKern({ cfg: { arr_ordner: ordner }, mutationen: [], sende: (m) => log.push(m) });
  const cmd = (adr, typen, werte) => K.empfange(kodiere(adr, typen, werte), { port: 1 });
  cmd('/k/hallo', 'sii', ['t', 1, 1]);
  const bis = (s) => { while (K.jetzt <= s) K.block(); };
  cmd('/k/arr/laden', 'hsi', [10n, 'andreas', 1]);
  bis(K.jetzt + 2000);
  const freeze = (id, von, bisBeat, quelle = 'andreas') => {
    cmd('/k/arr/freeze', 'hsiddi', [BigInt(id), quelle, 1, von, bisBeat, 7]);
    for (let i = 0; i < 100 && !log.some((m) => m.adresse === "/e/freeze"); i++) bis(K.jetzt + 48000);
    return log.filter((m) => m.adresse === '/e/freeze').map((m) => Number(m.werte[3]));
  };
  return { K, log, cmd, bis, freeze, ordner };
}

test('a freeze [0, 140) under the map answers the map duration of 142 beats', () => {
  const t = aufbau(KARTE);
  const [frames] = t.freeze(20, 0, 140);
  assert.ok(Math.abs(frames - 3367068) <= 1, `frames ${frames}`);
  fs.rmSync(t.ordner, { recursive: true, force: true });
});

test('a freeze without a map keeps the base tempo frames', () => {
  const t = aufbau(null);
  const [frames] = t.freeze(21, 0, 140);
  assert.equal(frames, 3195000);   // 142 beats at the mock base tempo of 128
  fs.rmSync(t.ordner, { recursive: true, force: true });
});

test('the tap length of the same map over [56, 132) is 36.147 s (no extra beats)', () => {
  const t = aufbau(KARTE);
  assert.ok(Math.abs(tempoKarteFrames(t.K, 56, 132, 0) - 1735068) <= 1);
  assert.ok(Math.abs(tempoKarteFrames(t.K, 0, 140, 2) - 3367068) <= 1);
  const ohne = aufbau(null);
  assert.equal(tempoKarteFrames(ohne.K, 56, 132, 0), null);
  fs.rmSync(t.ordner, { recursive: true, force: true });
  fs.rmSync(ohne.ordner, { recursive: true, force: true });
});

test('a running freeze under a map counts as a run: a ramp of another source is refused tempo_karte', () => {
  const t = aufbau(KARTE);
  t.cmd('/k/arr/freeze', 'hsiddi', [30n, 'andreas', 1, 0, 140, 8]);
  t.bis(t.K.jetzt + 2000);
  t.cmd('/k/tempo/rampe', 'hsddd', [31n, 'cypher', t.K.uhr.beat(t.K.jetzt) + 8, 110, 4]);
  t.bis(t.K.jetzt + 2000);
  const grund = t.log.filter((m) => m.adresse === '/q' && m.werte[0] === 31n).map((m) => `${m.werte[2]}${m.werte[5] ? '/' + m.werte[5] : ''}`);
  assert.deepEqual(grund, ['6/tempo_karte']);
  fs.rmSync(t.ordner, { recursive: true, force: true });
});
