// node --test tests/arr_tempo_map.test.mjs: the hand wins over the tempo map in the stand-in (INTERFACES 4.11 /k/arr/tempo_karte, 5.13 /zustand/arr/tempo_karte; tempo map task 3, D7).
// Like the core: while a playback with a map plays (or waits for its start) in the state aktiv, /k/tempo/rampe of andreas takes the ramp and sets uebersteuert, any other source is
// refused with 6 tempo_karte; /k/arr/tempo_karte an 0 sets aus, an 1 aktiv; without a map or while stopped nothing is overridden or refused.
// The stand-in reads the map from <arr_ordner>/wiedergabe-<nr>.json at a load.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { neuerKern } from '../module.mjs';
import { kodiere } from '../osc.mjs';
import { arbeitsbestand } from './help.mjs';

function kern() {
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'attrappe-tk-'));
  const karte = { basis_bpm: 128, punkte: [[24, 140, 1]] };
  fs.writeFileSync(path.join(ordner, 'wiedergabe-1.json'), JSON.stringify({ format: 'cypherdj-arr/2', nr: 1, tempo_karte: karte, spuren: [] }));
  fs.writeFileSync(path.join(ordner, 'wiedergabe-2.json'), JSON.stringify({ format: 'cypherdj-arr/2', nr: 2, tempo_karte: karte, spuren: [] }));
  fs.writeFileSync(path.join(ordner, 'wiedergabe-3.json'), JSON.stringify({ format: 'cypherdj-arr/2', nr: 3, spuren: [] }));
  const log = [];
  const K = neuerKern({ cfg: { arbeitsbestand: arbeitsbestand(), arr_ordner: ordner }, mutationen: [], sende: (m) => { if (m.ports.includes(1)) log.push(m); } });
  K.empfange(kodiere('/k/hallo', 'sii', ['t', 1, 1]), { port: 1 });
  const bis = (s) => { while (K.jetzt <= s) K.block(); };
  const cmd = (adr, typen, werte) => K.empfange(kodiere(adr, typen, werte), { port: 1 });
  const laden = (id, nr) => { cmd('/k/arr/laden', 'hsi', [BigInt(id), 'andreas', nr]); bis(K.jetzt + 2000); };
  const spielen = () => { cmd('/k/arr/start', 'hsdi', [900n, 'andreas', 0, 0]); bis(K.jetzt + 4000); };
  const rampe = (id, quelle, ab = 8) => { cmd('/k/tempo/rampe', 'hsddd', [BigInt(id), quelle, K.uhr.beat(K.jetzt) + ab, 110, 4]); bis(K.jetzt + 2000); };
  const schalter = (id, an) => { cmd('/k/arr/tempo_karte', 'hsi', [BigInt(id), 'leitstand', an]); bis(K.jetzt + 2000); };
  const zustaende = () => log.filter((m) => m.adresse === '/zustand/arr/tempo_karte').map((m) => m.werte[0]);
  const grund = (id) => log.filter((m) => m.adresse === '/q' && m.werte[0] === BigInt(id)).map((m) => `${m.werte[2]}${m.werte[5] ? '/' + m.werte[5] : ''}`);
  return { K, log, bis, cmd, laden, spielen, rampe, schalter, zustaende, grund, ordner };
}

test('arr_tempo_karte: a map starts aktiv; another source is refused while it plays, nothing is queued', () => {
  const t = kern();
  t.laden(10, 1);
  assert.deepEqual(t.zustaende(), [1]);
  t.rampe(20, 'cypher');   // stopped: nothing is armed, so nothing is refused
  assert.deepEqual(t.grund(20), ['1']);
  t.spielen();
  t.rampe(21, 'cypher');
  t.rampe(22, 'leitstand');
  assert.deepEqual(t.grund(21), ['6/tempo_karte']);
  assert.deepEqual(t.grund(22), ['6/tempo_karte']);
  assert.deepEqual(t.zustaende(), [1]);
  fs.rmSync(t.ordner, { recursive: true, force: true });
});

test('arr_tempo_karte: andreas overrides (state 2), then everybody may ramp; an 1 refuses others again, an 0 is aus', () => {
  const t = kern();
  t.laden(10, 1);
  t.spielen();
  t.rampe(30, 'andreas');
  assert.deepEqual(t.grund(30), ['1']);
  assert.deepEqual(t.zustaende(), [1, 2]);
  t.rampe(31, 'cypher', 20);
  assert.deepEqual(t.grund(31), ['1']);
  t.schalter(32, 1);
  assert.deepEqual(t.grund(32), ['1', '2']);
  assert.deepEqual(t.zustaende(), [1, 2, 1]);
  t.rampe(33, 'cypher', 32);
  assert.deepEqual(t.grund(33), ['6/tempo_karte']);
  t.schalter(34, 0);
  assert.deepEqual(t.zustaende(), [1, 2, 1, 3]);
  t.rampe(35, 'cypher', 44);
  assert.deepEqual(t.grund(35), ['1']);
  fs.rmSync(t.ordner, { recursive: true, force: true });
});

test('arr_tempo_karte: a swap that keeps a map keeps 2 and 3, a playback without a map reports 0, a map after it 1; an outside 0 and 1 is refused', () => {
  const t = kern();
  t.laden(10, 1);
  t.schalter(40, 0);
  t.laden(11, 2);
  assert.deepEqual(t.zustaende(), [1, 3]);
  t.laden(12, 3);
  assert.deepEqual(t.zustaende(), [1, 3, 0]);
  t.schalter(41, 1);   // no map: acknowledged, nothing changes
  assert.deepEqual(t.grund(41), ['1', '2']);
  t.laden(13, 1);
  assert.deepEqual(t.zustaende(), [1, 3, 0, 1]);
  t.cmd('/k/arr/tempo_karte', 'hsi', [42n, 'andreas', 2]);
  t.bis(t.K.jetzt + 1000);
  assert.deepEqual(t.grund(42), ['6/ausserhalb_bereich']);
  fs.rmSync(t.ordner, { recursive: true, force: true });
});
