// Browser plan 5, task 4: a new kit from a folder of sound files. The decoder is injected (files hold raw stereo float32), no ffmpeg.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { klasseAusName, legeKitAusDateien, legeKitAusOrdner } from '../sampler/kit_ordner.ts';
import { pruefeKitOrdner } from '../project/kit_storage.ts';
import { tmpOrdner } from './support/kit_build.mjs';

const dekodiere = async (p) => {
  const b = fs.readFileSync(p);
  if (b.length === 0 || b.length % 8) throw new Error('broken');
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
};
const klang = (ordner, name, { frames = 200, wert = 0.3, tief = false } = {}) => {
  const f = new Float32Array(frames * 2);
  for (let i = 0; i < frames; i++) { const v = tief ? Math.sin(i / 60) * wert : (i % 2 ? wert : -wert); f[2 * i] = v; f[2 * i + 1] = v; }
  fs.writeFileSync(path.join(ordner, name), Buffer.from(f.buffer));
};
const aufbau = (t) => {
  const d = tmpOrdner(t, 'kit-ordner-');
  const quelle = path.join(d, 'quelle'), kits = path.join(d, 'kits');
  fs.mkdirSync(quelle); fs.mkdirSync(kits);
  const o = { kitsOrdner: kits, erlaubt: () => [{ name: 'd', pfad: fs.realpathSync(d) }], dekodiere };
  return { d, quelle, kits, o };
};
const lies = (ordner) => JSON.parse(fs.readFileSync(path.join(ordner, 'kit.json'), 'utf8'));
const bank = (k) => k.name.split(':')[0];

test('file names classify', () => {
  assert.equal(klasseAusName('My_Kick-01.wav'), 'bd');
  assert.equal(klasseAusName('snare2.flac'), 'sd');
  assert.equal(klasseAusName('Clap.wav'), 'cp');
  assert.equal(klasseAusName('closed hat.wav'), 'hh');
  assert.equal(klasseAusName('tom_low.wav'), 'perc');
  assert.equal(klasseAusName('kickstart.wav'), null);
  assert.equal(klasseAusName('zap.wav'), null);
});

test('folder becomes a valid kit with the kick first', async (t) => {
  const { quelle, kits, o } = aufbau(t);
  klang(quelle, 'a_snare.wav'); klang(quelle, 'z_kick.wav'); klang(quelle, 'hat.wav');
  fs.writeFileSync(path.join(quelle, 'notes.txt'), 'x');
  const r = await legeKitAusOrdner({ pfad: quelle, name: 'neu' }, o);
  assert.deepEqual([r.name, r.pads, r.uebrig], ['neu', 3, []]);
  assert.equal((await pruefeKitOrdner(path.join(kits, 'neu'))).ok, true);
  const j = lies(path.join(kits, 'neu'));
  assert.equal(bank(j.klaenge[0]), 'bd');
  assert.deepEqual(j.klaenge.map(bank).sort(), ['bd', 'hh', 'sd']);
});

test('without a kick name the deepest file becomes the kick', async (t) => {
  const { quelle, kits, o } = aufbau(t);
  klang(quelle, 'zap.wav'); klang(quelle, 'boom.wav', { tief: true, frames: 2000 });
  await legeKitAusOrdner({ pfad: quelle, name: 'k' }, o);
  assert.equal(bank(lies(path.join(kits, 'k')).klaenge[0]), 'bd');
});

test('at most 128 pads, the rest is listed; broken and silent files are listed', async (t) => {   // W4-A: the cap was 16
  const { quelle, o } = aufbau(t);
  for (let i = 0; i < 130; i++) klang(quelle, `s${String(i).padStart(3, '0')}.wav`);
  klang(quelle, 'a_silent.wav', { wert: 0 });
  fs.writeFileSync(path.join(quelle, 'b_broken.wav'), 'abc');
  const r = await legeKitAusOrdner({ pfad: quelle, name: 'viel' }, o);
  assert.equal(r.pads, 128);
  assert.ok(r.uebrig.includes('a_silent.wav') && r.uebrig.includes('b_broken.wav'));
  assert.equal(r.uebrig.length, 4, '2 failed plus 2 beyond 128');
});

test('sound limit is 60 s: a sound of 2 880 000 frames goes in, one frame more goes to uebrig', async (t) => {
  const { quelle, o } = aufbau(t);
  klang(quelle, 'a_lang.wav', { frames: 2_880_000 });
  klang(quelle, 'b_zu_lang.wav', { frames: 2_880_001 });
  const r = await legeKitAusOrdner({ pfad: quelle, name: 'lang' }, o);
  assert.equal(r.pads, 1);
  assert.deepEqual(r.uebrig, ['b_zu_lang.wav']);
});

test('refusals: outside roots, empty folder, bad name, existing kit, not a folder', async (t) => {
  const { d, quelle, kits, o } = aufbau(t);
  const aus = tmpOrdner(t, 'kit-aus-');
  klang(aus, 'kick.wav');
  await assert.rejects(legeKitAusOrdner({ pfad: aus, name: 'x' }, o), (e) => e.code === 403 && e.grund === 'pfad_verboten');
  await assert.rejects(legeKitAusOrdner({ pfad: quelle, name: 'x' }, o), (e) => e.code === 400 && e.grund === 'ordner_leer');
  await assert.rejects(legeKitAusOrdner({ pfad: quelle, name: '../x' }, o), (e) => e.grund === 'kit_name_ungueltig');
  await assert.rejects(legeKitAusOrdner({ pfad: 'rel/path', name: 'x' }, o), (e) => e.grund === 'argument_ungueltig');
  await assert.rejects(legeKitAusOrdner({ pfad: path.join(d, 'nix'), name: 'x' }, o), (e) => e.code === 404 && e.grund === 'pfad_fehlt');
  klang(quelle, 'kick.wav');
  await assert.rejects(legeKitAusOrdner({ pfad: path.join(quelle, 'kick.wav'), name: 'x' }, o), (e) => e.grund === 'kein_ordner');
  await legeKitAusOrdner({ pfad: quelle, name: 'x' }, o);
  await assert.rejects(legeKitAusOrdner({ pfad: quelle, name: 'x' }, o), (e) => e.code === 409 && e.grund === 'kit_vorhanden');
  assert.deepEqual(fs.readdirSync(kits), ['x']);
});

test('a link that leaves the roots is not read', async (t) => {
  const { quelle, o } = aufbau(t);
  const aus = tmpOrdner(t, 'kit-aus-');
  klang(aus, 'geheim.wav'); klang(quelle, 'kick.wav');
  fs.symlinkSync(path.join(aus, 'geheim.wav'), path.join(quelle, 'link.wav'));
  const r = await legeKitAusOrdner({ pfad: quelle, name: 'l' }, o);
  assert.deepEqual([r.pads, r.uebrig], [1, ['link.wav']]);
});

// ---- 8E-2b: aus_dateien and normieren_db ----
const f32 = (ordner, kit, note) => { const b = fs.readFileSync(path.join(ordner, kit, `${note}.f32`)); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };
const spitze = (f) => f.reduce((m, v) => Math.max(m, Math.abs(v)), 0);

test('normieren_db -3: every pad peaks at 0.7079 (peaks 0.3 and 0.9), aus_ordner and aus_dateien', async (t) => {
  const { quelle, kits, o } = aufbau(t);
  klang(quelle, 'kick.wav', { frames: 4000, wert: 0.3 }); klang(quelle, 'snare.wav', { frames: 4000, wert: 0.9 });
  const r = await legeKitAusOrdner({ pfad: quelle, name: 'n1', normieren_db: -3 }, o);
  assert.deepEqual(r.begrenzt, []);
  assert.equal(r.gain_db.length, 2);
  for (const note of [36, 37]) assert.ok(Math.abs(spitze(f32(kits, 'n1', note)) - 0.7079) < 1e-4, `pad ${note}`);
  const r2 = await legeKitAusDateien({ dateien: [path.join(quelle, 'snare.wav'), path.join(quelle, 'kick.wav')], name: 'n2', normieren_db: -3 }, o);
  for (const note of [36, 37]) assert.ok(Math.abs(spitze(f32(kits, 'n2', note)) - 0.7079) < 1e-4);
  assert.ok(Math.abs(r2.gain_db[0] - (-3 - 20 * Math.log10(0.9))) < 0.01 && r2.gain_db[0] > -0.3 - 3 && r2.gain_db[1] > r2.gain_db[0]);
});

test('without normieren_db the pads are byte-identical to the decoded sound, no gain keys in the answer', async (t) => {
  const { quelle, kits, o } = aufbau(t);
  klang(quelle, 'kick.wav', { frames: 3000, wert: 0.3 });
  const orig = await dekodiere(path.join(quelle, 'kick.wav'));
  const r = await legeKitAusOrdner({ pfad: quelle, name: 'plain' }, o);
  assert.equal('gain_db' in r, false);
  const f = f32(kits, 'plain', 36);
  assert.equal(f.length, orig.length);
  const kopf = 1000;   // the 5 ms end fade touches only the tail
  assert.deepEqual(Buffer.from(f.buffer, 0, kopf * 4), Buffer.from(orig.buffer.slice(0, kopf * 4)));
});

test('aus_dateien keeps the order: pad 36 is the first file even when it is not a kick', async (t) => {
  const { quelle, kits, o } = aufbau(t);
  klang(quelle, 'zap.wav', { frames: 500, wert: 0.2 }); klang(quelle, 'kick.wav', { frames: 700, wert: 0.4 });
  const r = await legeKitAusDateien({ dateien: [path.join(quelle, 'zap.wav'), path.join(quelle, 'kick.wav')], name: 'ord' }, o);
  assert.equal(r.pads, 2);
  const k = lies(path.join(kits, 'ord')).klaenge;
  assert.deepEqual(k.map((x) => [x.note, x.frames]), [[36, 500], [37, 700]]);
  assert.equal(bank(k[1]), 'bd');
  assert.equal((await pruefeKitOrdner(path.join(kits, 'ord'))).ok, true);
});

test('aus_dateien refusals: outside the roots, 129 files, duplicate, silent file, bad normieren_db', async (t) => {
  const { d, quelle, kits, o } = aufbau(t);
  klang(quelle, 'a.wav'); klang(quelle, 'stumm.wav', { wert: 0 });
  const a = path.join(quelle, 'a.wav');
  const grund = async (arg) => legeKitAusDateien({ name: 'x', ...arg }, o).then(() => 'ok', (e) => e.grund);
  assert.equal(await grund({ dateien: ['/etc/hostname'] }), 'pfad_verboten');
  assert.equal(await grund({ dateien: Array.from({ length: 129 }, () => a) }), 'argument_ungueltig');
  assert.equal(await grund({ dateien: [a, a] }), 'argument_ungueltig');
  assert.equal(await grund({ dateien: [path.join(quelle, 'stumm.wav')] }), 'argument_ungueltig');
  assert.equal(await grund({ dateien: [a], normieren_db: 3 }), 'argument_ungueltig');
  assert.equal(await grund({ dateien: [] }), 'argument_ungueltig');
  assert.equal(fs.readdirSync(kits).length, 0, 'nothing written');
  void d;
});

test('a near-silent file hits the +24 dB cap and is named in begrenzt', async (t) => {
  const { quelle, kits, o } = aufbau(t);
  klang(quelle, 'leise.wav', { frames: 3000, wert: 0.001 }); klang(quelle, 'laut.wav', { frames: 3000, wert: 0.5 });
  const r = await legeKitAusDateien({ dateien: [path.join(quelle, 'leise.wav'), path.join(quelle, 'laut.wav')], name: 'cap', normieren_db: -3 }, o);
  assert.deepEqual(r.begrenzt, ['leise.wav']);
  assert.ok(Math.abs(r.gain_db[0] - 24) < 0.01);
  assert.ok(Math.abs(spitze(f32(kits, 'cap', 36)) - 0.001 * 10 ** (24 / 20)) < 1e-4);
});

test('begrenzt names only pads that are written: a capped file beyond 128 pads is not reported', async (t) => {
  const { quelle, o } = aufbau(t);
  for (let i = 0; i < 128; i++) klang(quelle, `s${String(i).padStart(3, '0')}.wav`, { wert: 0.5 });
  klang(quelle, 'z_leise.wav', { wert: 0.001 });
  const r = await legeKitAusOrdner({ pfad: quelle, name: 'ueber', normieren_db: -3 }, o);
  assert.equal(r.pads, 128);
  assert.ok(r.uebrig.includes('z_leise.wav'), 'the quiet file is not in the kit');
  assert.deepEqual(r.begrenzt, []);
  assert.equal(r.gain_db.length, 128);
});
