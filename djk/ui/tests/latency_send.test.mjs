// Rollslip task 12: the page server sends /k/latenz for every MIDI stream whose target sits on an instrument host that declares a plugin latency
// (`latenz_samples` in wirt-<gruppe>.json, written by hosts/carla/instrument_host.py). Against the core stand-in, which receipts the command by the contract.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { TMP, stapel, bis } from './server_test_help.mjs';
import { LatenzSender } from '../areas/live/latency.ts';
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

// ---------- the pure part: what is wanted, what is sent ----------
const baue = (o = {}) => {
  const gesendet = [];
  const zustand = { verbunden: true, ziele: { 2: 'midi:1:1', 3: 'midi:2:1' },
    hosts: { bass: { bereit: true, latenz_samples: 64 }, melodie: { bereit: true } }, ...o };
  const s = new LatenzSender({
    verbunden: () => zustand.verbunden,
    ziel: (strom) => zustand.ziele[strom] ?? null,
    host: (gruppe) => zustand.hosts[gruppe] ?? null,
    sende: (ziel, samples) => { gesendet.push([ziel, samples]); return true; },
  });
  return { s, gesendet, zustand };
};

test('LatenzSender: a stream on the bass host (port 1) gets the declared samples, a host without a declaration gets 0, once each', () => {
  const { s, gesendet } = baue();
  s.pruefe();
  assert.deepEqual(gesendet, [['erz/2', 64], ['erz/3', 0]]);
  s.pruefe();
  assert.equal(gesendet.length, 2, 'unchanged: nothing is sent again');
});

test('LatenzSender: a change is sent, a repeat of the same value is not', () => {
  const { s, gesendet, zustand } = baue();
  s.pruefe();
  zustand.hosts.bass = { bereit: true, latenz_samples: 128 };
  s.pruefe();
  s.pruefe();
  assert.deepEqual(gesendet.slice(2), [['erz/2', 128]]);
});

test('LatenzSender: no host status, an unready host, a kit target and a port without host send nothing', () => {
  const { s, gesendet } = baue({ hosts: { bass: { bereit: false, latenz_samples: 64 } },
    ziele: { 1: 'kit:x', 2: 'midi:1:1', 5: 'midi:3:1', 6: 'bk:graph', 7: 'midi:9:1' } });
  s.pruefe();
  assert.deepEqual(gesendet, []);
});

test('LatenzSender: a stream that leaves its host goes back to 0; a host that is not connected sends and remembers nothing', () => {
  const a = baue();
  a.s.pruefe();
  a.zustand.ziele = { 2: 'midi:3:1' };
  a.s.pruefe();
  assert.deepEqual(a.gesendet.slice(2), [['erz/2', 0]], 'stream 2 no longer plays the bass host');
  const b = baue({ verbunden: false });
  b.s.pruefe();
  assert.deepEqual(b.gesendet, []);
  b.zustand.verbunden = true;
  b.s.pruefe();
  assert.equal(b.gesendet.length, 2, 'not remembered while the core was away');
});

test('LatenzSender: neuSenden forgets what the core was told (a new core counts 0) and sends the stand again', () => {
  const { s, gesendet } = baue();
  s.pruefe();
  s.neuSenden();
  assert.equal(gesendet.length, 4);
  assert.deepEqual(gesendet.slice(2), [['erz/2', 64], ['erz/3', 0]]);
});

test('LatenzSender: a rejected send is tried again at the next check; samples are whole numbers inside 0..48000', () => {
  let nimmt = false;
  const gesendet = [];
  const s = new LatenzSender({ verbunden: () => true, ziel: (st) => (st === 2 ? 'midi:1:1' : null),
    host: () => ({ bereit: true, latenz_samples: 99999.7 }), sende: (z, n) => { gesendet.push([z, n]); return nimmt; } });
  s.pruefe();
  nimmt = true;
  s.pruefe();
  s.pruefe();
  assert.deepEqual(gesendet, [['erz/2', 48000], ['erz/2', 48000]]);
});

// ---------- the page server against the core stand-in ----------
async function stapelMitOrdnern(t) {
  const wurzel = fs.mkdtempSync(path.join(TMP, 'djk-lat-'));
  const muster = path.join(wurzel, 'muster');
  const wirt = path.join(wurzel, 'wirt');
  for (const d of [wirt, muster, `${muster}2`, `${muster}3`]) fs.mkdirSync(d, { recursive: true });
  const st = await stapel(t, [], { musterOrdner: muster, wirtOrdner: wirt });
  const lebt = (strom, ziel) => fs.writeFileSync(path.join(strom === 1 ? muster : `${muster}${strom}`, 'lebt.json'),
    JSON.stringify({ zeit: Date.now(), strom, ziel }));
  const wirtStatus = (gruppe, extra) => fs.writeFileSync(path.join(wirt, `wirt-${gruppe}.json`),
    JSON.stringify({ name: `cypherdj-wirt-${gruppe}`, pid: 1, bereit: true, fehler: [], ...extra }));
  const latenzen = () => st.log.filter((z) => z.typ === 'an_kern' && z.adresse === '/k/latenz');
  return { ...st, lebt, wirtStatus, latenzen };
}

test('a status file with 64 for the bass host sends one /k/latenz erz/2 64, the core receipts it; an unchanged file sends nothing', async (t) => {
  const s = await stapelMitOrdnern(t);
  s.lebt(2, 'midi:1:1');
  s.wirtStatus('bass', { art: 'vst3:rb338', latenz_samples: 64 });
  s.o.latenzSender.pruefe();
  const l = s.latenzen();
  assert.equal(l.length, 1, JSON.stringify(l));
  assert.deepEqual([l[0].felder.ziel, l[0].felder.samples, l[0].felder.quelle], ['erz/2', 64, 'leitstand']);
  await bis(() => (s.o.quittungen.get(Number(l[0].felder.id)) ?? []).some((q) => Number(q.status) === 3));
  assert.ok((s.o.quittungen.get(Number(l[0].felder.id)) ?? []).some((q) => Number(q.status) === 3), 'the core receipted it as done');
  s.wirtStatus('bass', { art: 'vst3:rb338', latenz_samples: 64, klang: 'other' });   // the file was rewritten, the number is the same
  s.o.latenzSender.pruefe();
  assert.equal(s.latenzen().length, 1);
});

test('the watcher on the host status sends without a call: the file changes, a second later the new value is at the core', { timeout: 20000 }, async (t) => {
  const s = await stapelMitOrdnern(t);
  s.lebt(2, 'midi:1:1');
  s.wirtStatus('bass', { latenz_samples: 64 });
  await bis(() => s.latenzen().length >= 1, 4000);
  assert.equal(s.latenzen().length, 1, 'found by the watcher');
  s.wirtStatus('bass', { latenz_samples: 96 });
  await bis(() => s.latenzen().length >= 2, 4000);
  assert.deepEqual(s.latenzen().map((z) => z.felder.samples), [64, 96]);
});

test('/e/neustart makes the page server send the declared latency again (a new core counts 0)', async (t) => {
  const s = await stapelMitOrdnern(t);
  s.lebt(2, 'midi:1:1');
  s.wirtStatus('bass', { latenz_samples: 64 });
  s.o.latenzSender.pruefe();
  assert.equal(s.latenzen().length, 1);
  s.o.vomKern({ adresse: '/e/neustart', felder: { generation: 1, sample: 0 } });
  const l = s.latenzen();
  assert.equal(l.length, 2, JSON.stringify(l.map((z) => z.felder)));
  assert.deepEqual([l[1].felder.ziel, l[1].felder.samples], ['erz/2', 64]);
});

test('the server start with no host status and no heartbeat sends no /k/latenz', async (t) => {
  const s = await stapelMitOrdnern(t);
  s.o.latenzSender.pruefe();
  assert.equal(s.latenzen().length, 0);
});
