// Instrument window task 1: GET /sampler/instrument/zonen answers the zone table of a stored instrument (no sample data, zone-relative loops).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stapel } from './support/media_library.mjs';
import { ruf } from './support/proj_stack.mjs';
import { sinusWav } from './support/sinus_wav.mjs';
import { wavMitSchleife } from './support/schleifen_files.mjs';
import { liesInstrument, dateienVon } from '../sampler/instrument.ts';
import { neuerSpitzenSpeicher } from '../sampler/instrument_map.ts';

const HZ = { C: 261.6256, D: 293.6648, E: 329.6276, G: 391.9954 };

async function aufbau(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'smp-insr-'));
  const d = { root, loops: path.join(root, 'loops'), module: path.join(root, 'module'), sampler: path.join(root, 'sampler'), bk: path.join(root, 'bk'), lib: path.join(root, 'lib') };
  for (const p of Object.values(d)) if (p !== root) fs.mkdirSync(p);
  fs.writeFileSync(path.join(d.sampler, 'wurzeln.json'), JSON.stringify([{ name: 'Lib', pfad: d.lib }]));
  const alt = { bk: process.env.CYPHERDJ_BK_ORDNER, sampler: process.env.CYPHERDJ_SAMPLER };
  process.env.CYPHERDJ_BK_ORDNER = d.bk;
  process.env.CYPHERDJ_SAMPLER = d.sampler;
  t.after(() => {
    for (const [k, v] of [['CYPHERDJ_BK_ORDNER', alt.bk], ['CYPHERDJ_SAMPLER', alt.sampler]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    fs.rmSync(root, { recursive: true, force: true });
  });
  for (const n of ['C', 'D', 'E', 'G']) sinusWav(path.join(d.lib, 'Piano', `Pia ${n}3 f.wav`), { hz: HZ[n], sekunden: 0.6, rate: 48000, kanaele: 1 });
  sinusWav(path.join(d.lib, 'Piano', 'Pia G3 p.wav'), { hz: HZ.G, sekunden: 0.5, rate: 48000, kanaele: 1 });
  sinusWav(path.join(d.lib, 'Piano', 'Pia G3 f Alt.wav'), { hz: HZ.G, sekunden: 0.5, rate: 48000, kanaele: 1 });
  sinusWav(path.join(d.lib, 'Piano', 'Pia G3 f Alt2.wav'), { hz: HZ.G, sekunden: 0.5, rate: 48000, kanaele: 1 });
  sinusWav(path.join(d.lib, 'Zwei', 'Pia C3.wav'), { hz: HZ.C, sekunden: 0.5, rate: 48000, kanaele: 1 });
  sinusWav(path.join(d.lib, 'Zwei', 'Pia E3.wav'), { hz: HZ.E, sekunden: 0.5, rate: 48000, kanaele: 1 });
  const s = await stapel(t, { loops: d.loops });
  s.optionen.modulOrdner = d.module;
  s.optionen.samplerOrdner = d.sampler;
  const oeffne = async (name = 'Mod', tempo) => {
    const r = await ruf(s.url, 'POST', '/proj/neu', { name, werkbank: true });
    assert.equal(r.code, 200, JSON.stringify(r.j));
    if (tempo !== undefined) assert.equal((await ruf(s.url, 'POST', '/proj/aendern', { rev: r.j.projekt.rev, label: 'Tempo', befehle: [{ befehl: 'tempo_setzen', bpm: tempo }] })).code, 200);
  };
  const projekt = async () => (await ruf(s.url, 'GET', '/proj/aktuell')).j.projekt;
  const verlauf = async () => (await ruf(s.url, 'GET', '/proj/verlauf')).j;
  const spuren = async () => (await projekt()).spuren;
  const alleDateien = () => { const aus = []; const geh = (p) => { for (const e of fs.readdirSync(p, { withFileTypes: true })) e.isDirectory() ? geh(path.join(p, e.name)) : aus.push(path.relative(root, path.join(p, e.name))); }; geh(d.bk); geh(d.sampler); return aus.filter((x) => !x.endsWith('wurzeln.json') && !WERKS_SAMPLES.includes(x)).sort(); };   // the server installs the four factory samples at start (sichereWerksProben); they are not part of what a route leaves behind
  return { ...s, d, oeffne, projekt, verlauf, spuren, alleDateien };
}

const bauePiano = async (z) => {
  const r = await ruf(z.url, 'POST', '/sampler/instrument', { wurzel: 'Lib', ordner: 'Piano', name: 'Test Piano' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  return r.j.instrument.id;
};

test('the zone table: one zone per stored zone in stored order, length instead of pack offsets', async (t) => {
  const z = await aufbau(t);
  const id = await bauePiano(z);
  const r = await ruf(z.url, 'GET', `/sampler/instrument/zonen?id=${encodeURIComponent(id)}`);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const i = liesInstrument(id, { ordner: z.d.sampler, bk: z.d.bk });
  assert.equal(r.j.id, id);
  assert.equal(r.j.name, 'Test Piano');
  assert.equal(r.j.frames, i.frames);
  assert.equal(r.j.zonen.length, i.zonen.length);
  assert.ok(i.zonen.length >= 5);
  r.j.zonen.forEach((k, n) => {
    const s = i.zonen[n];
    assert.equal(k.nr, n);
    assert.equal(k.laenge, s.b - s.a);
    assert.equal('a' in k, false);
    assert.equal('b' in k, false);
    assert.deepEqual([k.datei, k.grund, k.lo, k.hi, k.vlo, k.vhi, k.gain_db, k.pan], [s.datei, s.grund, s.lo, s.hi, s.vlo, s.vhi, s.gain_db, s.pan]);
    assert.equal('loop' in k, false);
  });
  assert.equal('blenden' in r.j, false);
});

test('blenden is answered only when on', async (t) => {
  const z = await aufbau(t);
  const id = await bauePiano(z);
  let r = await ruf(z.url, 'POST', '/sampler/instrument/blenden', { id, vel_blende: 20 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  r = await ruf(z.url, 'GET', `/sampler/instrument/zonen?id=${id}`);
  assert.equal(r.code, 200);
  assert.deepEqual(r.j.blenden, { taste_blende: 0, vel_blende: 20, frei_halte: 0 });
});

test('a looped zone answers its loop relative to the zone start', async (t) => {
  const z = await aufbau(t);
  const loop = { C: [[22050, 33074]], E: [[20000, 30000]] };
  for (const n of ['C', 'E', 'G']) wavMitSchleife(path.join(z.d.lib, 'Horn', `Hrn ${n}3 f.wav`), { rate: 48000, frames: 44100, hz: HZ[n], stille: 0, schleifen: loop[n] ?? null });
  let r = await ruf(z.url, 'POST', '/sampler/instrument', { wurzel: 'Lib', ordner: 'Horn' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const id = r.j.instrument.id;
  const i = liesInstrument(id, { ordner: z.d.sampler, bk: z.d.bk });
  r = await ruf(z.url, 'GET', `/sampler/instrument/zonen?id=${id}`);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const mit = i.zonen.map((s, n) => [s, r.j.zonen[n]]).filter(([s]) => s.loop);
  assert.ok(mit.length >= 2);
  for (const [s, k] of mit) assert.deepEqual(k.loop, [s.loop[0] - s.a, s.loop[1] - s.a]);
  assert.ok(mit.some(([s]) => s.a > 0), 'at least one zone does not start at pack frame 0');
  for (const [s, k] of i.zonen.map((s, n) => [s, r.j.zonen[n]])) if (!s.loop) assert.equal('loop' in k, false);
});

test('refusals: no id is 400, an unknown id is 404', async (t) => {
  const z = await aufbau(t);
  let r = await ruf(z.url, 'GET', '/sampler/instrument/zonen');
  assert.equal(r.code, 400);
  assert.equal(r.j.fehler, 'argument_ungueltig');
  r = await ruf(z.url, 'GET', '/sampler/instrument/zonen?id=');
  assert.equal(r.code, 400);
  r = await ruf(z.url, 'GET', '/sampler/instrument/zonen?id=nix');
  assert.equal(r.code, 404);
  assert.equal(r.j.fehler, 'instrument_unbekannt');
});

// ---- task 5: GET /sampler/instrument/spitzen ----

const spitzen = (z, id, zone, punkte) => ruf(z.url, 'GET', `/sampler/instrument/spitzen?id=${encodeURIComponent(id)}&zone=${zone}${punkte === undefined ? '' : `&punkte=${punkte}`}`);

test('peaks: a sine zone answers min and max near its amplitude, as many points as asked', async (t) => {
  const z = await aufbau(t);
  const id = await bauePiano(z);
  const i = liesInstrument(id, { ordner: z.d.sampler, bk: z.d.bk });
  const r = await spitzen(z, id, 0, 64);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.id, id);
  assert.equal(r.j.zone, 0);
  assert.equal(r.j.laenge, i.zonen[0].b - i.zonen[0].a);
  assert.equal(r.j.punkte, 64);
  assert.equal(r.j.min.length, 64);
  assert.equal(r.j.max.length, 64);
  assert.ok(Math.max(...r.j.max) >= 0.45 && Math.max(...r.j.max) <= 1.0001, `max ${Math.max(...r.j.max)}`);
  assert.ok(Math.min(...r.j.min) <= -0.45 && Math.min(...r.j.min) >= -1.0001, `min ${Math.min(...r.j.min)}`);
  assert.equal('loop' in r.j, false);
  for (const v of [...r.j.min, ...r.j.max]) assert.equal(v, Math.round(v * 1e4) / 1e4);
  const d = await spitzen(z, id, 0);
  assert.equal(d.j.punkte, 800);
});

test('peaks: refusals for punkte, zone, id', async (t) => {
  const z = await aufbau(t);
  const id = await bauePiano(z);
  for (const q of [[id, 0, 5000], [id, 0, 15], [id, 0, 'x'], [id, 99, 100], [id, -1, 100], [id, 'a', 100], [id, 1.5, 100]]) {
    const r = await spitzen(z, ...q);
    assert.equal(r.code, 400, JSON.stringify(q));
    assert.equal(r.j.fehler, 'argument_ungueltig');
  }
  let r = await ruf(z.url, 'GET', `/sampler/instrument/spitzen?id=${id}`);
  assert.equal(r.code, 400);
  assert.match(r.j.text, /zone/);
  r = await ruf(z.url, 'GET', '/sampler/instrument/spitzen?zone=0');
  assert.equal(r.code, 400);
  r = await spitzen(z, 'nix', 0, 100);
  assert.equal(r.code, 404);
  assert.equal(r.j.fehler, 'instrument_unbekannt');
});

test('peaks: a zone shorter than punkte answers punkte = laenge', async (t) => {
  const z = await aufbau(t);
  fs.mkdirSync(path.join(z.d.lib, 'Kurz'), { recursive: true });
  for (const n of ['C', 'E', 'G']) sinusWav(path.join(z.d.lib, 'Kurz', `Kur ${n}3.wav`), { hz: HZ[n], sekunden: 0.0015, rate: 48000, kanaele: 1 });
  let r = await ruf(z.url, 'POST', '/sampler/instrument', { wurzel: 'Lib', ordner: 'Kurz' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const id = r.j.instrument.id;
  const i = liesInstrument(id, { ordner: z.d.sampler, bk: z.d.bk });
  const n = i.zonen[0].b - i.zonen[0].a;
  assert.ok(n < 500, `zone length ${n}`);
  r = await spitzen(z, id, 0, 500);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.laenge, n);
  assert.equal(r.j.punkte, n);
  assert.equal(r.j.min.length, n);
});

test('peaks: a looped zone answers its loop relative to the zone start', async (t) => {
  const z = await aufbau(t);
  const loop = { C: [[22050, 33074]], E: [[20000, 30000]] };
  for (const n of ['C', 'E', 'G']) wavMitSchleife(path.join(z.d.lib, 'Horn', `Hrn ${n}3 f.wav`), { rate: 48000, frames: 44100, hz: HZ[n], stille: 0, schleifen: loop[n] ?? null });
  let r = await ruf(z.url, 'POST', '/sampler/instrument', { wurzel: 'Lib', ordner: 'Horn' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const id = r.j.instrument.id;
  const i = liesInstrument(id, { ordner: z.d.sampler, bk: z.d.bk });
  const nr = i.zonen.findIndex((s) => s.loop);
  assert.ok(nr >= 0);
  r = await spitzen(z, id, nr, 100);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.loop, [i.zonen[nr].loop[0] - i.zonen[nr].a, i.zonen[nr].loop[1] - i.zonen[nr].a]);
  const o = i.zonen.findIndex((s) => !s.loop);
  if (o >= 0) assert.equal('loop' in (await spitzen(z, id, o, 100)).j, false);
});

test('peaks: a missing pack answers 404 pack_fehlt; a cached answer needs no pack', async (t) => {
  const z = await aufbau(t);
  const id = await bauePiano(z);
  const gleich = await spitzen(z, id, 1, 100);
  assert.equal(gleich.code, 200);
  fs.rmSync(dateienVon(id, { ordner: z.d.sampler, bk: z.d.bk }).pack);
  const nochmal = await spitzen(z, id, 1, 100);       // same key: served from the cache, the pack is not read
  assert.equal(nochmal.code, 200);
  assert.deepEqual(nochmal.j, gleich.j);
  const r = await spitzen(z, id, 1, 101);             // other key: reads the pack
  assert.equal(r.code, 404);
  assert.equal(r.j.fehler, 'pack_fehlt');
  assert.match(r.j.text, /missing/);
});

test('the peaks cache keeps at most 64 entries, drops the oldest, a hit renews', () => {
  const c = neuerSpitzenSpeicher();
  for (let k = 0; k < 64; k++) c.lege(`k${k}`, k);
  assert.equal(c.hole('k0'), 0);                       // renews k0
  c.lege('k64', 64);                                   // drops k1, not k0
  assert.equal(c.hole('k1'), undefined);
  assert.equal(c.hole('k0'), 0);
  for (let k = 65; k < 130; k++) c.lege(`k${k}`, k);
  assert.equal(c.groesse(), 64);
  assert.equal(c.hole('k129'), 129);
  assert.equal(c.hole('k66'), 66);
  assert.equal(c.hole('k65'), undefined);
  assert.equal(c.hole('k64'), undefined);
});
