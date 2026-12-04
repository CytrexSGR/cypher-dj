// Sample player, SFZ import and export routes: POST /sampler/instrument/sfz and /sampler/instrument/sfz/export. Server with the kern stand-in; roots, store and graph folder
// are temp folders, never ~/.config.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stapel } from './support/media_library.mjs';
import { ruf } from './support/proj_stack.mjs';
import { sinusWav } from './support/sinus_wav.mjs';

async function aufbau(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'smp-sfzr-'));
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
  sinusWav(path.join(d.lib, 'k/Samples/A.WAV'), { hz: 300, sekunden: 0.5, rate: 48000, kanaele: 1 });
  sinusWav(path.join(d.lib, 'k/Samples/b.wav'), { hz: 500, sekunden: 0.5, rate: 44100, kanaele: 1 });
  fs.writeFileSync(path.join(d.lib, 'k/kit.sfz'), '<control> default_path=samples\\\n<group> ampeg_release=0.3 cutoff=800\n<region> sample=a.wav key=36\n<region> sample=B.wav lokey=37 hikey=40 pitch_keycenter=38 fil_type=lpf_2p\n');
  const s = await stapel(t, { loops: d.loops });
  s.optionen.modulOrdner = d.module;
  s.optionen.samplerOrdner = d.sampler;
  return { ...s, d };
}

test('POST /sampler/instrument/sfz: an instrument with what was ignored; listed; exported; refusals', async (t) => {
  const z = await aufbau(t);
  let r = await ruf(z.url, 'POST', '/sampler/instrument/sfz', { wurzel: 'Lib', datei: 'k/kit.sfz' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.instrument.name, 'kit');
  assert.equal(r.j.instrument.zonen, 2);
  assert.deepEqual(r.j.ignoriert.map((x) => x.opcode).sort(), ['cutoff', 'fil_type'].sort());
  assert.ok(r.j.ignoriert.find((x) => x.opcode === 'cutoff').anzahl === 2);
  assert.deepEqual(r.j.uebersprungen, []);
  assert.ok(Array.isArray(r.j.hinweise));
  assert.equal((await ruf(z.url, 'GET', '/sampler/instrumente')).j.instrumente.length, 1);
  // export
  const e = await ruf(z.url, 'POST', '/sampler/instrument/sfz/export', { id: r.j.instrument.id, wurzel: 'Lib', ordner: 'out/kit' });
  assert.equal(e.code, 200, JSON.stringify(e.j));
  assert.equal(e.j.sfz, 'out/kit/kit.sfz');
  assert.ok(fs.existsSync(path.join(z.d.lib, 'out/kit/kit.sfz')));
  assert.equal((await ruf(z.url, 'POST', '/sampler/instrument/sfz/export', { id: r.j.instrument.id, wurzel: 'Lib', ordner: 'out/kit' })).j.fehler, 'ziel_vorhanden');
  // refusals
  r = await ruf(z.url, 'POST', '/sampler/instrument/sfz', { wurzel: 'Lib', datei: 'k/nix.sfz' });
  assert.deepEqual([r.code, r.j.fehler], [404, 'quelle_unbekannt']);
  r = await ruf(z.url, 'POST', '/sampler/instrument/sfz', { wurzel: 'Lib', datei: 'k/Samples/b.wav' });
  assert.deepEqual([r.code, r.j.fehler], [400, 'argument_ungueltig']);
  r = await ruf(z.url, 'POST', '/sampler/instrument/sfz', { wurzel: 'Lib' });
  assert.deepEqual([r.code, r.j.fehler], [400, 'argument_ungueltig']);
  r = await ruf(z.url, 'POST', '/sampler/instrument/sfz', { wurzel: 'Lib', datei: 'k/kit.sfz', foo: 1 });
  assert.deepEqual([r.code, r.j.fehler], [400, 'argument_unbekannt']);
  r = await ruf(z.url, 'POST', '/sampler/instrument/sfz', { wurzel: 'Lib', datei: 'k/kit.sfz', spur: true });
  assert.deepEqual([r.code, r.j.fehler], [409, 'kein_projekt']);
  r = await ruf(z.url, 'POST', '/sampler/instrument/sfz/export', { id: 'nix-0000', wurzel: 'Lib' });
  assert.deepEqual([r.code, r.j.fehler], [404, 'instrument_unbekannt']);
  assert.equal((await ruf(z.url, 'GET', '/sampler/instrumente')).j.instrumente.length, 1, 'refusals left no instrument behind');
});

test('POST /sampler/instrument/sfz with spur: one history step on a new track', async (t) => {
  const z = await aufbau(t);
  const o = await ruf(z.url, 'POST', '/proj/neu', { name: 'Mod', werkbank: true });
  assert.equal(o.code, 200, JSON.stringify(o.j));
  const v0 = (await ruf(z.url, 'GET', '/proj/verlauf')).j.length;
  const r = await ruf(z.url, 'POST', '/sampler/instrument/sfz', { wurzel: 'Lib', datei: 'k/kit.sfz', name: 'Kit Spur', spur: true });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.ok(r.j.spur_id);
  assert.ok(Array.isArray(r.j.ignoriert));
  const v = (await ruf(z.url, 'GET', '/proj/verlauf')).j;
  assert.equal(v.length, v0 + 1);
  assert.equal(v[v.length - 1].label, 'Instrument Kit Spur');
});
