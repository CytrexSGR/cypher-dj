// The run on the real page server with a stand-in core: the parts of a line become machine launches on their bars through the automation track machinery.
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { echterServer } from './support/echter_server.mjs';
import { belegeTestInstanz } from './support/instance.mjs';
import { RB_EINHEITEN } from '../project/model.ts';

belegeTestInstanz();
const UNITS = Array.from({ length: RB_EINHEITEN }, (_, i) => i + 1);
const CYPHER = { 'x-djk-quelle': 'cypher' };
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
const bis = async (f, ms = 20000) => { const t0 = Date.now(); while (!(await f())) { if (Date.now() - t0 > ms) return false; await warte(20); } return true; };
const Z = { name: 'A01', farbe: 3, art: 'midi', laenge_beats: 4, noten: [{ beat: 0, laenge: 0.125, ton: 36, vel: 100 }] };

async function aufbau(t, versatz) {
  const s = await echterServer(t, 'run', versatz);
  s.o.warteQuittung = async () => ({ status: 1, grund: '' });
  // a very slow clock: the machines reckon the beat on from the last tick, and a loaded test machine may take seconds between two lines
  const uhr = (beat) => { s.o.kern.uhr = { beat, bpm: 2, mono_ns: 0 }; s.o.maschine.ereignis('/uhr', { beat, bpm: 2 }); };
  uhr(16);
  assert.equal((await s.post('/live/oeffnen', {})).code, 200);
  assert.equal((await s.post('/maschine/neu', { platz: 1, typ: 'rb338' })).code, 200);
  for (const spur of UNITS) for (let slot = 1; slot <= 3; slot++) assert.equal((await s.post('/maschine/zelle', { platz: 1, spur, slot, zelle: Z })).code, 200);
  const starts = () => s.log.filter((z) => z.typ === 'an_kern' && z.adresse === '/k/arr/zelle_start').map((z) => `${z.felder.zelle}@${z.felder.ab_beat}`);
  const stand = async () => (await fetch(`${s.url}/run`)).json();
  return { ...s, uhr, starts, stand };
}

test('2x1 1x2: each part starts on its bar, then the run is over', async (t) => {
  const s = await aufbau(t, 0);
  const set = await s.post('/run', { aktion: 'set', line: '2x1 1x2' });
  assert.equal(set.code, 200, JSON.stringify(set.j));
  const go = await s.post('/run', { aktion: 'go' });
  assert.equal(go.code, 200, JSON.stringify(go.j));
  assert.equal(go.j.ab_takt, 6);
  s.uhr(18.1);
  assert.ok(await bis(() => s.starts().length === UNITS.length), s.starts().join());
  assert.deepEqual([...new Set(s.starts())], ['1@20']);
  s.uhr(23.2);
  assert.ok(await bis(async () => (await s.stand()).running?.state === 'playing'));
  await warte(400);
  s.uhr(26.2);
  assert.ok(await bis(() => s.starts().includes('2@28')), s.starts().join());
  s.uhr(28.2);
  assert.ok(await bis(async () => (await s.stand()).running?.part === '2'));
  assert.deepEqual((await s.stand()).running.next, { end: 'hold' });
  s.uhr(32.2);
  assert.ok(await bis(async () => (await s.stand()).running === null));
  assert.equal(s.starts().length, 2 * UNITS.length, 'two parts, two launches, none for the repeat');
});

test('named parts are asked about when they are written, saved beside the live project, and Stop Cypher ends the run Cypher started', async (t) => {
  const s = await aufbau(t, 1);
  const bad = await s.post('/run', { aktion: 'set', parts: { A: { machines: { 1: 9 } } } }, CYPHER);
  assert.equal(bad.code, 409, JSON.stringify(bad.j));
  const set = await s.post('/run', { aktion: 'set', line: 'A 4x', parts: { A: { bars: 1, machines: { 1: 3 }, moves: [{ ziel: 'maschine/1/1/cutoff', nach: 0.5 }] } } }, CYPHER);
  assert.equal(set.code, 200, JSON.stringify(set.j));
  const dir = s.o.proj.zugang.offen().ordner;
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'run.json'), 'utf8')).entries, [{ part: 'A', times: 4 }]);
  const go = await s.post('/run', { aktion: 'go' }, CYPHER);
  assert.equal(go.code, 200, JSON.stringify(go.j));
  assert.equal(go.j.run.running.source, 'cypher');
  s.uhr(18.1);
  assert.ok(await bis(() => s.starts().includes('3@20')), s.starts().join());
  await s.o.cypherSpurenAbbrechen();
  assert.ok(await bis(async () => (await s.stand()).running === null));
});
