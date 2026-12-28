// WAVETABLE from a recording: the analysis (sampler/wavetable.ts) on synthetic sources with a known pitch and a known change of timbre, the refusals, and the
// route POST /sampler/wavetable (server with the kern stand-in; every folder is a temp folder, never ~/.config).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stapel } from './support/media_library.mjs';
import { ruf, CYPHER } from './support/proj_stack.mjs';
import { innen } from './support/inside.mjs';
import { baueKatalog, ksha } from './support/catalog.mjs';
import { analysiere } from '../sampler/wavetable.ts';
import { listeGraphen } from '../graphs.ts';

const SR = 48000;
const A = [1, 0.5, 0.33, 0.25, 0.2, 0.16, 0.14, 0.125, 0.11, 0.1, 0.09, 0.083, 0.077, 0.071, 0.066, 0.062, 0.058, 0.055, 0.052, 0.05];   // saw
const B = [1, 0.02, 0.8, 0.02, 0.6, 0.02, 0.5, 0.02, 0.4, 0.02, 0.3, 0.02, 0.25, 0.02, 0.2, 0.02, 0.15, 0.02, 0.1, 0.02];               // hollow
const misch = (t) => A.map((a, i) => a + (B[i] - a) * t);
/** A tone at `hz` whose harmonics go linearly from A to B over `sek` seconds, with a random phase per harmonic (the analysis must not depend on phase). */
function ton(hz, sek = 2, { vibrato = 0, start = 0 } = {}) {
  const n = Math.round(sek * SR), x = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    phase += hz * 2 ** (vibrato * Math.sin(2 * Math.PI * 5 * i / SR) / 1200) / SR;
    const a = misch(i / (n - 1));
    let s = 0;
    for (let h = 0; h < a.length; h++) if ((h + 1) * hz < SR / 2) s += a[h] * Math.sin(2 * Math.PI * (h + 1) * phase + h * h * 1.7);
    x[i] = i < start * SR ? 0 : 0.2 * s;
  }
  return x;
}
const zufall = (saat) => () => { saat = (saat * 16807) % 2147483647; return saat / 1073741823.5 - 1; };
/** Two bars of kick (falling sine), snare (noise) and hats at 128 BPM. */
function drums() {
  const beat = 60 / 128 * SR, x = new Float32Array(Math.round(8 * beat)), r = zufall(7);
  const schlag = (at, len, f) => { for (let i = 0; i < len && at + i < x.length; i++) x[at + i] += f(i / SR); };
  for (let b = 0; b < 8; b++) {
    schlag(Math.round(b * beat), 14000, (t) => 0.8 * Math.exp(-t / 0.08) * Math.sin(2 * Math.PI * (48 * t + 110 * 0.03 * (1 - Math.exp(-t / 0.03)))));
    if (b % 2) schlag(Math.round(b * beat), 9000, (t) => 0.4 * r() * Math.exp(-t / 0.05));
    schlag(Math.round((b + 0.5) * beat), 3000, (t) => 0.2 * r() * Math.exp(-t / 0.015));
  }
  return x;
}
const cent = (a, b) => 1200 * Math.log2(a / b);

test('pitch within 5 cents and every frame spectrum equals the source cycle within 1 dB up to the 20th harmonic', () => {
  for (const [hz, opt] of [[41.3, {}], [110.7, {}], [261.63, { vibrato: 8 }], [987.8, {}], [1396.9, {}]]) {
    const a = analysiere(ton(hz, 2, opt));
    assert.ok(a.spektren.length >= 32 && a.spektren.length <= 64, `${hz}: ${a.spektren.length} frames`);
    assert.equal(a.zeiten.length, a.spektren.length);
    assert.ok(a.zeiten.every((t, i) => i === 0 || t > a.zeiten[i - 1]), 'ordered in time');
    for (let n = 0; n < a.spektren.length; n++) {
      const t = a.zeiten[n];
      const soll = hz * 2 ** ((opt.vibrato ?? 0) * Math.sin(2 * Math.PI * 5 * t) / 1200);
      assert.ok(Math.abs(cent(a.hz[n], soll)) < ((opt.vibrato ?? 0) ? 10 : 5), `${hz} frame ${n}: ${a.hz[n]} Hz`);
      const q = misch(t / 2), s = a.spektren[n];
      for (let h = 0; h < 20 && (h + 1) * hz < 19000; h++) {
        const ist = (s[h] ?? 0) / s[0], erwartet = q[h] / q[0];
        if (erwartet < 0.03) assert.ok(ist < 0.05, `${hz} frame ${n} h${h + 1}: ${ist} where the source has ${erwartet}`);
        else assert.ok(Math.abs(20 * Math.log10(ist / erwartet)) < 1, `${hz} frame ${n} h${h + 1}: ${(20 * Math.log10(ist / erwartet)).toFixed(2)} dB`);
      }
      assert.ok(Math.max(...s.map(Math.abs)) <= 1);
    }
  }
});

test('silence before the sound is left out; the frames still run through the recording', () => {
  const a = analysiere(ton(220, 2, { start: 0.8 }));
  assert.ok(a.zeiten[0] > 0.75, `first frame at ${a.zeiten[0]} s`);
  assert.ok(a.zeiten.at(-1) > 1.85, `last frame at ${a.zeiten.at(-1)} s`);
});

test('a weak fundamental is not read an octave up, a detuned pair is a pitch', () => {
  const schwach = Float32Array.from({ length: SR }, (_, i) => [0.2, 1, 0.1, 0.5].reduce((s, a, h) => s + 0.2 * a * Math.sin(2 * Math.PI * (h + 1) * 146.8 * i / SR + h), 0));
  const a = analysiere(schwach);
  assert.ok(a.hz.every((f) => Math.abs(cent(f, 146.8)) < 5), `${a.hz[0]}`);
  assert.ok(Math.abs(a.spektren[0][0] - 0.2) < 0.02, `${a.spektren[0][0]}`);
  const saege = (f, i) => { let s = 0; for (let h = 1; h <= 30; h++) s += Math.sin(2 * Math.PI * h * f * i / SR + h * h) / h; return s; };
  const reese = Float32Array.from({ length: 2 * SR }, (_, i) => 0.1 * (saege(55 * 2 ** (-12 / 1200), i) + saege(55 * 2 ** (12 / 1200), i)));
  assert.ok(analysiere(reese).hz.every((f) => Math.abs(cent(f, 55)) < 30));
});

test('a chord or interval is refused: its common period is not a note that sounds in it', () => {
  const n = (m) => 440 * 2 ** ((m - 69) / 12);
  const saege = (hz, t) => { let s = 0; for (let h = 1; h <= 8; h++) s += Math.sin(2 * Math.PI * h * hz * t) / h; return s; };
  const sinus = (hz, t) => Math.sin(2 * Math.PI * hz * t);
  for (const [name, noten] of [['fifth', [48, 55]], ['power chord', [36, 43, 48]], ['major', [60, 64, 67]], ['minor', [57, 60, 64]], ['dom7', [60, 64, 67, 70]],
    ['sus4', [60, 65, 67]], ['fourth', [60, 65]], ['major third', [60, 64]], ['major sixth', [60, 69]], ['tritone', [60, 66]], ['open voicing', [48, 55, 64]]]) {
    for (const [form, f] of [['saw', saege], ['sine', sinus]]) {
      const x = Float32Array.from({ length: SR }, (_, i) => noten.reduce((s, m) => s + 0.1 * f(n(m), i / SR), 0));
      assert.throws(() => analysiere(x), (e) => e.grund === 'keine_tonhoehe' && e.text.length > 20, `${name} ${form}`);
    }
  }
});

test('a source above the range of the coarse pitch search is read at its own pitch, not octaves below', () => {
  for (const hz of [1760, 2093, 2637, 3000, 4000, 4800]) {
    for (const harmonische of [1, 3]) {
      const x = Float32Array.from({ length: SR }, (_, i) => {
        let s = 0;
        for (let h = 1; h <= harmonische && h * hz < 19000; h++) s += 0.2 * Math.sin(2 * Math.PI * h * hz * i / SR) / h;
        return s;
      });
      const a = analysiere(x);
      assert.ok(a.hz.every((f) => Math.abs(cent(f, hz)) < 5), `${hz} with ${harmonische}: read as ${a.hz[0]}`);
      assert.ok(a.spektren.every((s) => s[0] === 1), `${hz} with ${harmonische}: the fundamental is the strongest partial`);
    }
  }
});

test('unpitched or too short material is refused with a sentence', () => {
  const r = zufall(3);
  for (const [name, x, grund] of [
    ['drum loop', drums(), 'keine_tonhoehe'], ['noise', Float32Array.from({ length: SR }, () => 0.3 * r()), 'keine_tonhoehe'],
    ['silence', new Float32Array(SR), 'keine_tonhoehe'], ['a click of 50 ms', ton(220, 0.05), 'zu_kurz'],
  ]) {
    assert.throws(() => analysiere(x), (e) => e.grund === grund && e.text.length > 20, name);
  }
});

function wav(pfad, x) {
  const b = Buffer.alloc(44 + x.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + x.length * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(x.length * 2, 40);
  for (let i = 0; i < x.length; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x[i])) * 32767), 44 + i * 2);
  fs.writeFileSync(pfad, b);
}

async function aufbau(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'smp-wt-'));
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
  wav(path.join(d.lib, 'Organ Swell.wav'), ton(220, 2));
  wav(path.join(d.lib, 'Kit.wav'), drums());
  const katalog = baueKatalog(path.join(root, 'kat'), [
    { n: 1, typ: 'oneshot', name: 'Swell', pfad: path.join(d.lib, 'Organ Swell.wav') },
    { n: 2, typ: 'oneshot', name: 'Prot', schutz: 'ableton', pfad: path.join(d.lib, 'Organ Swell.wav') },
  ]);
  const s = await stapel(t, { loops: d.loops, katalog });
  s.optionen.modulOrdner = d.module;
  s.optionen.samplerOrdner = d.sampler;
  return { ...s, d, sha: ksha };
}

test('POST /sampler/wavetable stores a playable copy of the factory wavetable graph, named after the source', async (t) => {
  const z = await aufbau(t);
  const quelle = { art: 'datei', ref: 'Lib/Organ Swell.wav' };
  let r = await ruf(z.url, 'POST', '/sampler/wavetable', { quelle });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.match(r.j.graph, /^wt-organ-swell-[0-9a-f]{4}$/);
  assert.equal(r.j.name, 'Organ Swell');
  assert.ok(Math.abs(cent(r.j.hz, 220)) < 5, `${r.j.hz}`);
  assert.ok(r.j.text.includes('Organ Swell'));
  const g = JSON.parse(fs.readFileSync(path.join(z.d.bk, `${r.j.graph}.json`), 'utf8'));
  const osz = g.knoten.find((k) => k.art === 'wavetable');
  assert.equal(osz.tabelle, undefined);
  assert.equal(osz.spektren.length, r.j.frames);
  assert.equal(g.name, r.j.graph);
  assert.equal(g.stimmen, 8);
  assert.equal(g.regler_namen['1'], 'Position');
  const panel = JSON.parse(fs.readFileSync(path.join(z.d.bk, 'panels', `${r.j.graph}.json`), 'utf8'));
  assert.equal(panel.geraet.graph, r.j.graph);
  assert.ok(!/vowel/i.test(JSON.stringify(panel)), 'no label of the vowel table is left');
  const e = listeGraphen(z.d.bk, { ordner: z.d.sampler }).graphen.find((x) => x.name === r.j.graph);
  assert.equal(e.art, 'instrument');
  assert.equal(e.prinzip, 'wavetable');
  assert.equal(e.anzeige, 'Wavetable · Organ Swell');

  // a catalog row by its sha
  r = await ruf(z.url, 'POST', '/sampler/wavetable', { quelle: { art: 'katalog', ref: z.sha(1) } });
  assert.equal(r.code, 200, JSON.stringify(r.j));

  // a stretch of the file, onto a new note track of the open module
  assert.equal((await ruf(z.url, 'POST', '/proj/neu', { name: 'Mod', werkbank: true })).code, 200);
  r = await ruf(z.url, 'POST', '/sampler/wavetable', { quelle, von_s: 0.5, bis_s: 1.5, name: 'Middle', spur: true });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const spur = r.j.projekt.spuren.find((x) => x.id === r.j.spur_id);
  assert.equal(spur.geraet.graph, r.j.graph);
  assert.equal(spur.name, 'Middle');
});

test('POST /sampler/wavetable refuses with a sentence and leaves nothing behind', async (t) => {
  const z = await aufbau(t);
  const quelle = { art: 'datei', ref: 'Lib/Organ Swell.wav' };
  const faelle = [
    [{ quelle: { art: 'datei', ref: 'Lib/Kit.wav' } }, 422, 'keine_tonhoehe'],
    [{ quelle: { art: 'datei', ref: 'Lib/nix.wav' } }, 404, 'quelle_unbekannt'],
    [{ quelle, von_s: 1, bis_s: 1 }, 400, 'argument_ungueltig'],
    [{ quelle, von_s: 5 }, 400, 'argument_ungueltig'],
    [{ quelle, frames: 4 }, 400, 'argument_unbekannt'],
    [{ quelle, spur: true }, 409, 'kein_projekt'],
    [{}, 400, 'argument_ungueltig'],
    [{ quelle: { art: 'katalog', ref: z.sha(2) } }, 422, 'format_falsch'],
    [{ quelle: { art: 'katalog', ref: z.sha(9) } }, 404, 'quelle_unbekannt'],
  ];
  for (const [d, code, fehler] of faelle) {
    const r = await ruf(z.url, 'POST', '/sampler/wavetable', d);
    assert.deepEqual([r.code, r.j.fehler], [code, fehler], JSON.stringify([d, r.j]));
    assert.ok(typeof (r.j.text ?? r.j.fehler) === 'string');
  }
  assert.deepEqual(fs.readdirSync(z.d.bk).filter((f) => f.startsWith('wt-') || f === 'panels'), []);
  await innen(z.o).kiStopp(true);
  const r = await ruf(z.url, 'POST', '/sampler/wavetable', { quelle }, CYPHER);
  assert.deepEqual([r.code, r.j.fehler], [409, 'ki_gestoppt']);
});
