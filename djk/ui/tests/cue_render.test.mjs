// The material of a CUE (areas/cue/render.ts): a loop cell at the live tempo and its transpose (rubberband, the offline stretch of the loop import),
// a SEQ pattern and a machine pattern as the second pass of an offline render (the tail folded into the loop), and the capped cache.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { tmpOrdner, livePlayer } from './support/project.mjs';
import { fuehreListeAus } from '../project/commands.ts';
import { wavKopf } from '../project/recording.ts';
import { rendereProjektDatei } from '../project/render_file.ts';
import { leseWavF32 } from '../sampler/wav.ts';
import { CueCache, CueFehler, loopMaterial, machineMaterial, seqMaterial } from '../areas/cue/render.ts';

const SHA = 'c'.repeat(64);
const hasRubberband = (() => { try { execFileSync('rubberband', ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
// stereo sine of `hz`, `frames` frames, as the decode folder holds a cell
function sine(dir, frames, hz = 500) {
  const b = Buffer.alloc(frames * 8);
  for (let i = 0; i < frames; i++) { const x = Math.sin((2 * Math.PI * hz * i) / 48000) * 0.5; b.writeFloatLE(x, i * 8); b.writeFloatLE(x, i * 8 + 4); }
  const f = path.join(dir, `${SHA}.f32`);
  fs.writeFileSync(f, b);
  return f;
}
const zelle = (o = {}) => ({ id: 'z1', name: 'Break', farbe: 1, art: 'loop', sha256: SHA, beats: 4, bpm: 120, gain_db: 0, ...o });
const bar = (bpm, beats = 4) => Math.round((beats * 60 / bpm) * 48000);
// a loop file holds one pass of `frames` and then its first 64 frames again: the pre-listener blends over those at the loop end
const GUARD = 64;
function assertGuard(w, frames) {
  assert.equal(w.frames, frames + GUARD);
  assert.deepEqual([...w.daten.slice(frames * 2)], [...w.daten.slice(0, GUARD * 2)], 'what follows the loop end is the loop start');
}
function frequency(daten) {   // rising zero crossings per second of the left channel, away from the edges
  let n = 0; const von = 4800, bis = daten.length / 2 - 4800;
  for (let i = von + 1; i < bis; i++) if (daten[2 * (i - 1)] < 0 && daten[2 * i] >= 0) n++;
  return n / ((bis - von) / 48000);
}
function setup(t) {
  const dir = tmpOrdner(t, 'djk-cue-');
  return { dir, cache: new CueCache(path.join(dir, 'cache')), f32: (frames, hz) => sine(dir, frames, hz) };
}

test('a loop cell at its own tempo is copied, with the cell gain', async (t) => {
  const z = setup(t);
  const f32 = z.f32(bar(120));
  const m = await loopMaterial(z.cache, { zelle: zelle({ gain_db: -6 }), f32, bpm: 120, projektBpm: 120, rubberband: ['/no/such/tool'] });
  assert.equal(m.beats, 4);
  const w = leseWavF32(m.datei);
  assertGuard(w, bar(120));
  assert.equal(m.frames, bar(120));
  assert.ok(Math.abs(m.peak_db - (20 * Math.log10(0.5) - 6)) < 0.1, String(m.peak_db));
});

test('a loop cell at another tempo is stretched to the live tempo, the pitch stays; a transpose shifts it', { skip: !hasRubberband }, async (t) => {
  const z = setup(t);
  const f32 = z.f32(bar(120), 500);
  const m = await loopMaterial(z.cache, { zelle: zelle(), f32, bpm: 170, projektBpm: 120 });
  const w = leseWavF32(m.datei);
  assertGuard(w, bar(170));   // one bar at the live tempo, to the sample
  assert.ok(Math.abs(frequency(w.daten) - 500) < 10, `key lock keeps 500 Hz: ${frequency(w.daten)}`);
  const up = await loopMaterial(z.cache, { zelle: zelle({ transponieren: 12 }), f32, bpm: 170, projektBpm: 120 });
  assert.notEqual(up.key, m.key);
  assert.ok(Math.abs(frequency(leseWavF32(up.datei).daten) - 1000) < 25, `an octave up: ${frequency(leseWavF32(up.datei).daten)}`);
});

test('a loop without key lock follows the tempo as re-pitch', async (t) => {
  const z = setup(t);
  const m = await loopMaterial(z.cache, { zelle: zelle({ keylock: false }), f32: z.f32(bar(120), 500), bpm: 150, projektBpm: 120, rubberband: ['/no/such/tool'] });
  const w = leseWavF32(m.datei);
  assertGuard(w, bar(150));
  assert.ok(Math.abs(frequency(w.daten) - 625) < 10, String(frequency(w.daten)));
});

test('a one-shot plays unstretched and does not loop', async (t) => {
  const z = setup(t);
  const m = await loopMaterial(z.cache, { zelle: zelle({ art: 'einmal', beats: undefined }), f32: z.f32(12345), bpm: 170, projektBpm: 120, rubberband: ['/no/such/tool'] });
  assert.equal(m.beats, null);
  assert.equal(leseWavF32(m.datei).frames, 12345);
});

test('reverse and a gain envelope are part of what is heard', async (t) => {
  const z = setup(t);
  const frames = bar(120), f32 = path.join(z.dir, `${SHA}.f32`), b = Buffer.alloc(frames * 8);
  for (let i = 0; i < frames; i++) { b.writeFloatLE(i < frames / 2 ? 0.5 : 0, i * 8); b.writeFloatLE(i < frames / 2 ? 0.5 : 0, i * 8 + 4); }
  fs.writeFileSync(f32, b);
  const rueck = await loopMaterial(z.cache, { zelle: zelle({ rueckwaerts: true }), f32, bpm: 120, projektBpm: 120 });
  const r = leseWavF32(rueck.datei).daten;
  assert.equal(r[2 * 100], 0);
  assert.ok(r[2 * (frames - 1000)] > 0.4);
  const leise = await loopMaterial(z.cache, { zelle: zelle({ huellen: [{ ziel: 'gain', punkte: [{ beat: 0, wert: -20 }] }] }), f32, bpm: 120, projektBpm: 120 });
  assert.ok(Math.abs(leseWavF32(leise.datei).daten[2 * 100] - 0.05) < 1e-4);
});

test('the same cell at the same tempo comes from the cache; a missing decoded file is zelle_laedt', async (t) => {
  const z = setup(t);
  const f32 = z.f32(bar(120));
  const a = await loopMaterial(z.cache, { zelle: zelle(), f32, bpm: 120, projektBpm: 120 });
  fs.rmSync(f32);
  const b = await loopMaterial(z.cache, { zelle: zelle(), f32, bpm: 120, projektBpm: 120 });
  assert.equal(b.datei, a.datei);
  await assert.rejects(loopMaterial(z.cache, { zelle: zelle(), f32, bpm: 130, projektBpm: 120 }), (e) => e instanceof CueFehler && e.grund === 'zelle_laedt');
});

test('the cache is capped: the oldest files go, the one just written stays', async (t) => {
  const z = setup(t);
  const frames = bar(120), cache = new CueCache(path.join(z.dir, 'klein'), frames * 8 * 2);
  const f32 = z.f32(frames);
  const dateien = [];
  for (const gain_db of [-1, -2, -3]) {
    const m = await loopMaterial(cache, { zelle: zelle({ gain_db }), f32, bpm: 120, projektBpm: 120 });
    dateien.push(m.datei);
    const alt = new Date(Date.now() - (10 - dateien.length) * 1000);
    fs.utimesSync(m.datei, alt, alt);
  }
  assert.equal(fs.existsSync(dateien[0]), false);
  assert.equal(fs.existsSync(dateien[2]), true);
  assert.ok(fs.readdirSync(path.join(z.dir, 'klein')).length <= 2);
});

// ---- SEQ and machine patterns: the offline render (a fake that writes two passes: pass 1 = 0.25, pass 2 = 0.5) ------------------------------
function fake(aufrufe) {
  return async (x) => {
    aufrufe.push(x);
    const n = Math.round((x.bisBeat * 60 / x.projekt.tempo_bpm) * 48000);
    const daten = Buffer.alloc(n * 8);
    for (let i = 0; i < n * 2; i++) daten.writeFloatLE(i < Math.floor(n / 2) * 2 ? 0.25 : 0.5, i * 4);
    fs.mkdirSync(path.dirname(x.ziel), { recursive: true });
    fs.writeFileSync(x.ziel, Buffer.concat([wavKopf(n), daten]));
    return { datei: x.ziel, frames: n, spitze_db: -6, rms_db: -10 };
  };
}
const lauf = (p, ...b) => fuehreListeAus(p, b).projekt;
const NOTE = { id: 'n1', beat: 0, laenge: 1, ton: 36, vel: 100 };
function seqProjekt() {
  let p = livePlayer([{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }]);
  p = lauf(p, { befehl: 'seq_anlegen', platz: 2 });
  const gruppe = p.gruppen.find((g) => g.seq).id;
  for (const name of ['kick', 'bass']) p = lauf(p, { befehl: 'seq_folge_neu', gruppe_id: gruppe, name, geraet: { art: 'intern', name: 'bk', graph: 'synth-mono', parameter: {} } });
  p.tempo_bpm = 120;
  for (const s of p.spuren.filter((x) => x.ausgang?.id === gruppe)) Object.assign(s.clips[0], { loop_beats: 8, noten: [NOTE] });
  return p;
}

test('a SEQ pattern: only that pattern, muted or not, at the live tempo, the second pass is the loop', async (t) => {
  const z = setup(t);
  const p = seqProjekt();
  const bass = p.spuren.find((s) => s.name === 'bass');
  bass.mute = true;
  const vorher = JSON.stringify(p), aufrufe = [];
  const m = await seqMaterial(z.cache, { projekt: p, platz: 2, spurId: bass.id, bpm: 170, render: fake(aufrufe), arbeit: path.join(z.dir, 'arbeit') });
  const r = aufrufe[0];
  assert.deepEqual(r.projekt.spuren.map((s) => [s.name, s.mute]), [['bass', false]]);
  assert.equal(r.projekt.tempo_bpm, 170);
  assert.deepEqual([r.vonBeat, r.bisBeat], [0, 16]);
  assert.equal(m.beats, 8);
  const w = leseWavF32(m.datei);
  assertGuard(w, bar(170, 8));
  assert.equal(w.daten[0], 0.5, 'the second pass: the tail of the first one is in it');
  assert.equal(JSON.stringify(p), vorher, 'the project is only read');
  assert.ok(!fs.existsSync(path.join(z.dir, 'arbeit')) || fs.readdirSync(path.join(z.dir, 'arbeit')).length === 0, 'the work folder is gone');
  await seqMaterial(z.cache, { projekt: p, platz: 2, spurId: bass.id, bpm: 170, render: fake(aufrufe), arbeit: path.join(z.dir, 'arbeit') });
  assert.equal(aufrufe.length, 1, 'unchanged: from the cache');
  p.wiedergabe_rev = (p.wiedergabe_rev ?? 0) + 3; p.naechste_noten_id += 5; p.naechste_id.spur += 1;   // an edit elsewhere in the set moves these
  await seqMaterial(z.cache, { projekt: p, platz: 2, spurId: bass.id, bpm: 170, render: fake(aufrufe), arbeit: path.join(z.dir, 'arbeit') });
  assert.equal(aufrufe.length, 1, 'counters are not part of the sound: no render while the owner works elsewhere');
  bass.clips[0].noten = [{ ...NOTE, ton: 40 }];
  await seqMaterial(z.cache, { projekt: p, platz: 2, spurId: bass.id, bpm: 170, render: fake(aufrufe), arbeit: path.join(z.dir, 'arbeit') });
  assert.equal(aufrufe.length, 2, 'an edited pattern is rendered again');
});

test('a SEQ pattern without notes is refused', async (t) => {
  const z = setup(t);
  const p = seqProjekt();
  const kick = p.spuren.find((s) => s.name === 'kick');
  kick.clips[0].noten = [];
  await assert.rejects(seqMaterial(z.cache, { projekt: p, platz: 2, spurId: kick.id, bpm: 170, render: fake([]), arbeit: z.dir }),
    (e) => e instanceof CueFehler && e.grund === 'seq_leer');
});

test('a machine pattern: the render launches that pattern, at the live tempo, the second pass is the loop', async (t) => {
  const z = setup(t);
  const modul = { name: 'cue', werkbank: { schema: 1 }, tempo_bpm: 128, taktart: [4, 4], spuren: [], gruppen: [], loop: { an: true, von_beat: 0, bis_beat: 16 } };
  const aufrufe = [];
  const m = await machineMaterial(z.cache, { modul, muster: 3, beats: 4, bpm: 170, render: fake(aufrufe), arbeit: path.join(z.dir, 'arbeit') });
  assert.deepEqual(aufrufe[0].maschinenLauf, { muster: 3 });
  assert.equal(aufrufe[0].projekt.tempo_bpm, 170);
  assert.equal(aufrufe[0].projekt.loop.an, false);
  assert.deepEqual([aufrufe[0].vonBeat, aufrufe[0].bisBeat], [0, 8]);
  assert.equal(m.beats, 4);
  assertGuard(leseWavF32(m.datei), bar(170));
});

test('a full disk: a CueFehler with a sentence, and no half file stays behind', async (t) => {
  const z = setup(t);
  const f32 = z.f32(bar(120));
  const write = fs.writeFileSync.bind(fs);
  t.mock.method(fs, 'writeFileSync', (f, data, o) => {
    if (!String(f).endsWith('.tmp')) return write(f, data, o);
    write(f, data.subarray(0, 100), o);
    throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
  });
  await assert.rejects(loopMaterial(z.cache, { zelle: zelle(), f32, bpm: 120, projektBpm: 120 }),
    (e) => e instanceof CueFehler && e.grund === 'speicher_voll' && e.code === 507 && e.text === 'No space left on the disk for the preview. Nothing was started.');
  assert.deepEqual(fs.readdirSync(z.cache.ordner), []);
});

test('a render that runs out of time: the refusal is an English sentence, not the log line of the render', async (t) => {
  const z = setup(t);
  const p = seqProjekt();
  const bass = p.spuren.find((s) => s.name === 'bass');
  process.env.CYPHERDJ_RENDER = path.join(import.meta.dirname, 'support', 'render_mock.mjs');
  process.env.RENDER_ATTRAPPE_SCHLAF_MS = '5000';
  t.after(() => { delete process.env.CYPHERDJ_RENDER; delete process.env.RENDER_ATTRAPPE_SCHLAF_MS; });
  await assert.rejects(seqMaterial(z.cache, { projekt: p, platz: 2, spurId: bass.id, bpm: 170, arbeit: path.join(z.dir, 'arbeit'),
    render: (x) => rendereProjektDatei({ ...x, timeoutMs: 1000 }) }),
    (e) => e instanceof CueFehler && e.grund === 'render_fehlgeschlagen' && e.text === 'The render failed: it took too long (no result within 1 s).');
});

test('a silent render is refused, nothing is cached', async (t) => {
  const z = setup(t);
  const modul = { name: 'cue', werkbank: { schema: 1 }, tempo_bpm: 128, taktart: [4, 4], spuren: [], gruppen: [], loop: { an: false, von_beat: 0, bis_beat: 16 } };
  const still = async (x) => ({ ...(await fake([])(x)), rms_db: -200 });
  await assert.rejects(machineMaterial(z.cache, { modul, muster: 1, beats: 4, bpm: 170, render: still, arbeit: path.join(z.dir, 'arbeit') }),
    (e) => e instanceof CueFehler && e.grund === 'cue_still');
});
