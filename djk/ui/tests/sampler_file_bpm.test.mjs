// A file as a cut source takes its tempo from an explicit `bpm`, else from "<n> bpm" in the file name (factory loop naming), else 120.
// POST /sampler/schnitt takes `bpm` for a file source only. Temp folders only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stapel } from './support/media_library.mjs';
import { ruf } from './support/proj_stack.mjs';
import { sinusWav } from './support/sinus_wav.mjs';
import { ladeDatei, bpmAusName } from '../sampler/file.ts';

async function aufbau(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'smp-bpm-'));
  const d = { root, loops: path.join(root, 'loops'), sampler: path.join(root, 'sampler'), bk: path.join(root, 'bk'), lib: path.join(root, 'lib') };
  for (const p of Object.values(d)) if (p !== root) fs.mkdirSync(p);
  fs.writeFileSync(path.join(d.sampler, 'wurzeln.json'), JSON.stringify([{ name: 'Lib', pfad: d.lib }]));
  const alt = { bk: process.env.CYPHERDJ_BK_ORDNER, sampler: process.env.CYPHERDJ_SAMPLER };
  process.env.CYPHERDJ_BK_ORDNER = d.bk;
  process.env.CYPHERDJ_SAMPLER = d.sampler;
  t.after(() => {
    for (const [k, v] of [['CYPHERDJ_BK_ORDNER', alt.bk], ['CYPHERDJ_SAMPLER', alt.sampler]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    fs.rmSync(root, { recursive: true, force: true });
  });
  const sek4 = 4 * 60 / 174;   // four beats at 174 BPM
  sinusWav(path.join(d.lib, 'Break Scatty 174 bpm.wav'), { hz: 220, sekunden: sek4, rate: 48000, kanaele: 2 });
  sinusWav(path.join(d.lib, 'Plain.wav'), { hz: 220, sekunden: 2, rate: 48000, kanaele: 2 });
  sinusWav(path.join(d.lib, 'Weird 999 bpm.wav'), { hz: 220, sekunden: 2, rate: 48000, kanaele: 2 });
  const s = await stapel(t, { loops: d.loops });
  s.optionen.samplerOrdner = d.sampler;
  return { ...s, d };
}

test('ladeDatei: bpm from an explicit tempo, else the file name, else 120; an implausible name is ignored', async (t) => {
  const z = await aufbau(t);
  const o = { ordner: z.d.sampler };
  const a = ladeDatei('Lib/Break Scatty 174 bpm.wav', o);
  assert.deepEqual([a.bpm, a.beats], [174, 4]);
  const b = ladeDatei('Lib/Break Scatty 174 bpm.wav', { ...o, tempo: 128 });
  assert.equal(b.bpm, 128, 'an explicit tempo wins over the name');
  assert.equal(ladeDatei('Lib/Plain.wav', o).bpm, 120);
  assert.equal(ladeDatei('Lib/Weird 999 bpm.wav', o).bpm, 120);
});

test('POST /sampler/schnitt: a file cut takes the tempo of its name or of bpm, bpm is refused for a loop and out of range', async (t) => {
  const z = await aufbau(t);
  const neu = (koerper) => ruf(z.url, 'POST', '/sampler/schnitt', koerper);
  const r = await neu({ quelle: { art: 'datei', ref: 'Lib/Break Scatty 174 bpm.wav' }, name: 'Scatty Break', scheiben: 8 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual([r.j.schnitt.bpm, r.j.schnitt.beats, r.j.schnitt.grenzen.length - 1], [174, 4, 8]);
  const m = await neu({ quelle: { art: 'datei', ref: 'Lib/Plain.wav' }, bpm: 90, scheiben: 4 });
  assert.equal(m.code, 200, JSON.stringify(m.j));
  assert.equal(m.j.schnitt.bpm, 90);
  assert.equal(m.j.schnitt.beats, 3);   // 2 s at 90 BPM
  const nein = async (koerper) => { const x = await neu(koerper); assert.deepEqual([x.code, x.j.fehler], [400, 'argument_ungueltig'], JSON.stringify(x.j)); };
  await nein({ quelle: { art: 'datei', ref: 'Lib/Plain.wav' }, bpm: 20 });
  await nein({ quelle: { art: 'datei', ref: 'Lib/Plain.wav' }, bpm: 'x' });
  await nein({ quelle: { art: 'loop', ref: 'egal' }, bpm: 170 });
});

test('bpmAusName: the number before or after the word bpm, separated by space, underscore, dash or nothing', () => {
  const b = (n) => bpmAusName(`/x/${n}`);
  for (const n of ['Break Scatty 174 bpm.wav', 'Break_174_BPM.wav', 'break-174-bpm.wav', 'Break174bpm.wav', 'BPM 174.wav', 'bpm_174_break.wav', 'x-BPM174.aif']) assert.equal(b(n), 174, n);
  assert.equal(b('Loop 87.5 bpm.aif'), 87.5);
  assert.equal(b('Loop_87.5_bpm.aif'), 87.5);
  for (const n of ['Plain.wav', 'Weird 999 bpm.wav', 'BPM 20.wav', 'x1740 bpm.wav', 'bpmx 174.wav', 'mybpm 174.wav']) assert.equal(b(n), null, n);
});
