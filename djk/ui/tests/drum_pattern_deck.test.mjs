// The drum pattern of a loaded deck, end to end: a page server with the core double, a library track whose drum stem holds a known two-bar pattern,
// POST /pattern/from_audio with the real detector (python child), and the pattern written into a new drum box. The deck's position, grid and stem come
// from the server's own state (areas/live/deck.ts deckPatternInput).
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { TMP, NIGHTSHIFT, geladenesDeck, postJson } from './server_test_help.mjs';
import { baueBestand } from './support/inventory.mjs';
import { pythonVorgabe } from '../server_kopf.ts';

const BPM = 128, STEP = Math.round(48000 * 15 / BPM), SECONDS = 32;
const PATTERN = { kick: [0, 10, 16, 26], snare: [4, 12, 20, 28], hat: [2, 6, 14, 18, 22, 30] };

// seeded noise, so the stem is the same in every run
let seed = 7;
const noise = () => { seed = (seed * 48271) % 2147483647; return seed / 1073741823.5 - 1; };
function sound(voice) {
  const n = Math.round(48000 * (voice === 'hat' ? 0.05 : 0.18));
  const out = new Float32Array(n);
  let phase = 0, last = 0, last2 = 0;
  for (let i = 0; i < n; i++) {
    const s = i / 48000;
    if (voice === 'kick') {
      phase += 2 * Math.PI * (50 + 120 * Math.exp(-s / 0.02)) / 48000;
      out[i] = Math.sin(phase) * Math.exp(-s / 0.08) * Math.min(1, i / 48);
    } else if (voice === 'snare') {
      out[i] = (0.6 * Math.sin(2 * Math.PI * 190 * s) * Math.exp(-s / 0.05) + 0.7 * noise() * Math.exp(-s / 0.07));
    } else {
      const x = noise(), d = x - 2 * last + last2;       // second difference: high passed noise
      last2 = last; last = x;
      out[i] = 0.2 * d * Math.exp(-s / 0.012);
    }
  }
  return out;
}

function drumStem() {
  const f = new Float32Array(48000 * SECONDS * 2);
  const sounds = Object.fromEntries(Object.keys(PATTERN).map((v) => [v, sound(v)]));
  for (let start = 0; start < 48000 * SECONDS; start += 32 * STEP) {
    for (const [voice, steps] of Object.entries(PATTERN)) {
      for (const step of steps) {
        const at = start + step * STEP;
        for (let i = 0; i < sounds[voice].length && at + i < 48000 * SECONDS; i++) {
          f[2 * (at + i)] += 0.4 * sounds[voice][i];
          f[2 * (at + i) + 1] += 0.4 * sounds[voice][i];
        }
      }
    }
  }
  return Buffer.from(f.buffer);
}

function stock() {
  const dir = path.join(fs.mkdtempSync(path.join(TMP, 'djk-drumstock-')), 'bestand');
  baueBestand(dir, [{ material_id: NIGHTSHIFT, titel: 'drums', frames: 48000 * SECONDS, stems: true }]);
  const folder = path.join(dir, NIGHTSHIFT, 'fassungen', '128000_r1');
  const stem = drumStem();
  fs.writeFileSync(path.join(folder, 'stems', 'drums.f32'), stem);
  const j = JSON.parse(fs.readFileSync(path.join(folder, 'fassung.json'), 'utf8'));
  j.stems.drums.sha256 = crypto.createHash('sha256').update(stem).digest('hex');
  fs.writeFileSync(path.join(folder, 'fassung.json'), JSON.stringify(j));
  return dir;
}

const canDetect = spawnSync(pythonVorgabe(), ['-c', 'import numpy, scipy, soundfile'], { timeout: 120_000 }).status === 0;

test('the pattern of a loaded deck comes back step for step and lands in a new drum box', { skip: !canDetect && 'python has no numpy/scipy/soundfile' },
  async (t) => {
    const graphs = fs.mkdtempSync(path.join(TMP, 'djk-drumbk-'));
    for (const g of ['drums-909', 'fx-delay-sync']) {
      fs.copyFileSync(new URL(`../../instruments/modular_dsp/demos/${g}.json`, import.meta.url), path.join(graphs, `${g}.json`));
    }
    const before = process.env.CYPHERDJ_BK_ORDNER;       // the graph list of the project commands reads this folder
    process.env.CYPHERDJ_BK_ORDNER = graphs;
    t.after(() => { if (before === undefined) delete process.env.CYPHERDJ_BK_ORDNER; else process.env.CYPHERDJ_BK_ORDNER = before; });
    const s = await geladenesDeck(t, { bestand: stock(), live: true, baukastenOrdner: graphs });

    const read = await postJson(s.url, '/pattern/from_audio', { deck: 1, bars: 2 });
    assert.equal(read.code, 200, JSON.stringify(read.j));
    assert.equal(read.j.separated, false, 'a version with stems is read from its drum stem');
    assert.deepEqual(read.j.source, { kind: 'deck', title: '', bars: 8 });
    const steps = Object.fromEntries(Object.entries(read.j.voices).map(([v, hits]) => [v, hits.map((h) => h.step)]));
    assert.deepEqual(steps, PATTERN, JSON.stringify(read.j.voices));
    // within a few percent of a step (a step is 117 ms here): the stem's hits start on the grid
    assert.ok(Object.values(read.j.voices).flat().every((h) => Math.abs(h.off) <= 5), `on the grid: ${JSON.stringify(read.j)}`);

    const opened = await postJson(s.url, '/live/oeffnen', {});
    assert.equal(opened.code, 200, JSON.stringify(opened.j));
    const written = await postJson(s.url, '/pattern/from_audio', { deck: 1, to: 'machine', place: 5 });                 // a free place of a new live project
    assert.equal(written.code, 200, JSON.stringify(written.j));
    assert.deepEqual(written.j.written, { to: 'machine', place: 5, letter: 'E', pattern: '1' });
    const project = s.o.proj.zugang.offen().projekt;
    const group = project.gruppen.find((g) => g.maschine);
    const tracks = project.spuren.filter((x) => x.ausgang?.id === group.id);
    assert.deepEqual(tracks[0].mzellen[0].noten.map((n) => n.beat), PATTERN.kick.map((x) => x / 4), 'kick on its beats');
    assert.deepEqual(tracks[1].mzellen[0].noten.map((n) => n.beat), PATTERN.snare.map((x) => x / 4), 'snare on its beats');
  });
