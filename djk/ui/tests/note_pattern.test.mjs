// POST /pattern/notes_from_audio (areas/live/drum_pattern.ts) and project/note_pattern.ts: the notes of chords and melody become a muted SEQ
// pattern. The live container is the real proj session; the first test runs the real reader (python, the weights of the repository) on a generated
// loop of known chords, the others a double.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { liveAufbau } from './support/live_module.mjs';
import { maschinenBereich } from '../areas/live/machine.ts';
import { SeqBereich } from '../areas/live/seq.ts';
import { DrumPatternArea, deckPatternInput, noteWeights } from '../areas/live/drum_pattern.ts';
import { alsAntwort } from '../areas/proj/area.ts';
import { camelotTones, keyShare, NOTES_CAVEAT } from '../project/note_pattern.ts';
import { seqGruppe } from '../project/seq.ts';
import { baueModul } from '../project/live.ts';

const WORKSHOP = fileURLToPath(new URL('../../workshop', import.meta.url));
const PYTHON = process.env.CYPHERDJ_PYTHON || 'python3';
const noTorch = spawnSync(PYTHON, ['-c', 'import torch, scipy']).status !== 0 && 'python without torch';
const CHORDS = [[60, 64, 67], [57, 60, 64]];             // C major, A minor: one bar each at 120 BPM

// two bars, a chord on every beat (by default the chord of the bar), as 48 kHz stereo float32
function writeLoop(file, chord = (beat) => CHORDS[beat < 4 ? 0 : 1]) {
  const sr = 48000, out = new Float32Array(4 * sr * 2);
  for (let beat = 0; beat < 8; beat++) {
    for (const midi of chord(beat)) {
      const f = 440 * 2 ** ((midi - 69) / 12);
      for (let i = 0; i < 0.4 * sr; i++) {
        const t = i / sr, env = Math.min(1, t / 0.004) * Math.exp(-3 * t) * Math.min(1, (0.4 - t) / 0.02);
        const v = 0.12 * env * [1, 0.3, 0.15].reduce((s, a, h) => s + a * Math.sin(2 * Math.PI * f * (h + 1) * t), 0);
        const at = 2 * (beat * sr / 2 + i);
        out[at] += v; out[at + 1] += v;
      }
    }
  }
  fs.writeFileSync(file, Buffer.from(out.buffer));
}

async function setup(t, options = {}, input = {}) {
  const z = await liveAufbau(t);
  const bk = path.join(z.tmp, 'baukasten');
  fs.mkdirSync(bk);
  fs.copyFileSync(new URL('../../instruments/modular_dsp/demos/fm-epiano.json', import.meta.url), path.join(bk, 'fm-epiano.json'));
  const before = process.env.CYPHERDJ_BK_ORDNER;
  process.env.CYPHERDJ_BK_ORDNER = bk;
  t.after(() => { if (before === undefined) delete process.env.CYPHERDJ_BK_ORDNER; else process.env.CYPHERDJ_BK_ORDNER = before; });
  const loop = path.join(z.tmp, 'other.f32');
  writeLoop(loop);
  const ctx = { ...z.ctx, verteile: () => {}, kiGestoppt: () => false, quelle: () => 'andreas', async warteQuittung() { return { status: 1, grund: '' }; }, sende: () => 1 };
  const deck = { deckLaeuft: () => false, kanalOffen: () => false };
  const maschine = maschinenBereich(ctx, z.zugang, deck);
  const seq = new SeqBereich(ctx, z.zugang, deck);
  const area = new DrumPatternArea(ctx, z.zugang, { maschine: () => maschine, seq: () => seq, ...deck, python: PYTHON, cwd: WORKSHOP,
    deckInput: (n) => ({ file: loop, harmonyFiles: [loop], f0: 0, bpm: 120, beats: 8, separate: false, cyclic: true, title: `Deck ${n}`, kind: 'deck', ...input }),
    ...options });
  const call = async (d) => { try { return await area.notesFromAudio(d, 'andreas'); } catch (e) { return alsAntwort(e, ctx); } };
  const patterns = () => z.projekt().spuren.filter((s) => s.ausgang?.id === seqGruppe(z.projekt(), 3)?.id);
  return { ...z, call, patterns, steps: () => z.offen().verlauf.liste().length };
}

test('a generated loop of known chords arrives as a muted SEQ pattern `notes`', { skip: noTorch, timeout: 120000 }, async (t) => {
  const z = await setup(t, { noteWeights: noteWeights(WORKSHOP) }, { key: '8B' });
  const a = await z.call({ deck: 1, to: 'seq', place: 3, bars: 2 });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual(a.j.written, { to: 'seq', place: 3, letter: 'C', pattern: 'notes' });
  assert.equal(a.j.separated, false);
  assert.equal(a.j.caveat, NOTES_CAVEAT);
  assert.equal(a.j.key.camelot, '8B');
  assert.ok(a.j.key.share >= 0.8 && !a.j.key_warning, JSON.stringify(a.j.key));
  const track = z.patterns().find((s) => s.name === 'notes');
  assert.equal(track.geraet.graph, 'fm-epiano');
  const clip = track.clips[0];
  const truth = new Set(Array.from({ length: 8 }, (_, beat) => CHORDS[beat < 4 ? 0 : 1].map((m) => `${beat}:${m}`)).flat());
  const hit = clip.noten.filter((n) => truth.has(`${n.beat}:${n.ton}`)).length;
  assert.ok(hit / truth.size >= 0.8 && hit / clip.noten.length >= 0.8, JSON.stringify(clip.noten.map((n) => [n.beat, n.ton])));
  assert.equal(track.mute, true, 'muted');
});

const double = (notes) => ({ noteRun: async (input) => ({ bars: 1, notes, separated: input.separate }) });
const NOTES = [{ step: 0, len: 4, midi: 61, vel: 100 }, { step: 4, len: 4, midi: 63, vel: 90 }, { step: 8, len: 2, midi: 60, vel: 80 }];

test('notes outside the known key are said, not corrected; a transposed source is written transposed', async (t) => {
  const z = await setup(t, double(NOTES), { key: '8B', transpose: 2 });
  const a = await z.call({ deck: 1, to: 'seq', place: 3 });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual(a.j.key, { camelot: '8B', share: 0.33 });
  assert.match(a.j.key_warning, /Only 33 % .*8B/);
  const notes = z.patterns().find((s) => s.name === 'notes').clips[0].noten;
  assert.deepEqual(notes.map((n) => [n.beat, n.laenge, n.ton, n.vel]), [[0, 1, 63, 100], [1, 1, 65, 90], [2, 0.5, 62, 80]]);
  const n = z.steps();
  const b = await z.call({ deck: 1, to: 'seq', place: 3 });
  assert.equal(b.j.written.pattern, 'notes 2');
  assert.equal(z.steps(), n + 1, 'one undo step');
});

test('show writes nothing, no note is said, refusals come before the run', async (t) => {
  const z = await setup(t, double([]));
  const n = z.steps();
  const a = await z.call({ deck: 1 });
  assert.deepEqual([a.code, a.j.empty, a.j.count, a.j.key], [200, true, 0, undefined]);
  assert.equal((await z.call({ deck: 1, to: 'seq', place: 3 })).j.written, undefined);
  assert.equal(z.steps(), n);
  assert.equal((await z.call({ deck: 1, to: 'machine', place: 3 })).code, 400);
  const none = await setup(t, { ...double(NOTES), noteWeights: '/nonexistent/note_poly.npz' });
  assert.equal((await none.call({ deck: 1 })).j.fehler, 'note_model_missing');
});

test('a key has the tones of its scale; minor shares them with its relative major', () => {
  assert.deepEqual([...camelotTones('8B')].sort((a, b) => a - b), [0, 2, 4, 5, 7, 9, 11]);
  assert.deepEqual(camelotTones('8A'), camelotTones('8B'));
  assert.ok(camelotTones('9B').has(6), 'G major has F#');
  assert.equal(camelotTones('Am'), null);
  assert.equal(keyShare([], '8B'), null);
});

test('a version with stems hands over other, guitar and piano for the notes', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-notes-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const datei = path.join(tmp, 'basis.f32');
  fs.writeFileSync(datei, Buffer.alloc(48000 * 60 * 8));
  const d = { folder: tmp, datei, basis_bpm: 120, quell_beat: 0, eins: 0, grid0: 0, loop: null, title: 'Song', key: '8A' };
  assert.equal(deckPatternInput(d).harmonyFiles, undefined);
  fs.mkdirSync(path.join(tmp, 'stems'));
  for (const s of ['drums', 'other', 'piano']) fs.writeFileSync(path.join(tmp, 'stems', `${s}.f32`), Buffer.alloc(8));
  fs.writeFileSync(path.join(tmp, 'fassung.json'), JSON.stringify({ analyse_quelle: 'stems' }));
  const i = deckPatternInput(d);
  assert.deepEqual([i.harmonyFiles, i.mixFile, i.key], [[path.join(tmp, 'stems', 'other.f32'), path.join(tmp, 'stems', 'piano.f32')], datei, '8A']);
});

// The stem files of a module start at source beat von_beat; step 0 of a pattern is the bar line the module plays on its beat 0.
test('a module exported off the bar says where its bar one is, to NOTES and BEAT', async (t) => {
  const z = await liveAufbau(t);
  const stem = path.join(z.tmp, 'stem.f32');
  fs.writeFileSync(stem, Buffer.alloc(16 * 24000 * 8));
  const file = { sha256: 'b'.repeat(64), pfad: stem };
  const at = async (von_beat, eins_beat) => {
    const project = baueModul(z.projekt(), 'A', { ...file, beats: 16, frames: 16 * 24000 }, { drums: file, other: file },
      { quelle_sha256: 'c'.repeat(64), titel: 'M', fassung: '1', basis_bpm: 120, bpm: 120, laenge_beats: 16, von_beat, eins_beat, datum: '2026-12-27' });
    const seen = [];
    const run = async (input) => { seen.push(input.downbeat); return { bars: 1, notes: [], voices: {}, separated: false }; };
    const area = new DrumPatternArea(z.ctx, { offen: () => ({ projekt: project }) }, { noteRun: run, run: async (input) => {
      seen.push(input.downbeat);
      throw new Error('seen');
    } });
    await area.notesFromAudio({ module: 'A' }, 'andreas');
    await assert.rejects(area.fromAudio({ module: 'A' }, 'andreas'), /seen/);
    return seen;
  };
  assert.deepEqual(await at(4, 0), [undefined, undefined], 'on the bar line: nothing to turn');
  assert.deepEqual(await at(6, 0), [14 * 24000, 14 * 24000], 'from beat 3: the module starts two beats before the end of its files');
  assert.deepEqual(await at(6, 1), [15 * 24000, 15 * 24000], 'the first downbeat of the source counts');
  assert.deepEqual(await at(0, 0.5), [12.5 * 24000, 12.5 * 24000], 'a grid offset of a loop player cell');
});

test('the notes of a module exported off the bar start where the module starts, bar for bar', { skip: noTorch, timeout: 120000 }, async (t) => {
  const z = await liveAufbau(t);
  const stem = path.join(z.tmp, 'other.f32');
  // the source alternates C major and A minor bar by bar from its beat 0; the 8-beat stem file starts at source beat 6
  writeLoop(stem, (beat) => CHORDS[(beat + 6) % 8 < 4 ? 0 : 1]);
  const file = { sha256: 'b'.repeat(64), pfad: stem };
  const project = baueModul(z.projekt(), 'A', { ...file, beats: 8, frames: 8 * 24000 }, { other: file },
    { quelle_sha256: 'c'.repeat(64), titel: 'M', fassung: '1', basis_bpm: 120, bpm: 120, laenge_beats: 8, von_beat: 6, datum: '2026-12-27' });
  const area = new DrumPatternArea(z.ctx, { offen: () => ({ projekt: project }) }, { python: PYTHON, cwd: WORKSHOP });
  const a = await area.notesFromAudio({ module: 'A' }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  // on its beat 0 the module plays the last two beats of the files and then their first two: the whole A minor bar, then the C major bar
  // the two chords share C and E: A is only in A minor, G only in C major
  const heard = (midi) => [...new Set(a.j.notes.filter((n) => n.midi === midi).map((n) => n.step))];
  assert.deepEqual([heard(57), heard(67)], [[0, 4, 8, 12], [16, 20, 24, 28]], JSON.stringify(a.j.notes.map((n) => [n.step, n.midi])));
});
