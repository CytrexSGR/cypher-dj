// The stem keys of a deck: the page model (mute, solo, slider law), the server area (/deck/stems, MAKE STEMS, the separation queue, loading without
// stems when the memory budget refuses) and the library list that hides a version a later stem version repeats. No GPU, no core: plain seams.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { OFF, isMuted, toggle, solo, isSolo, dbOfSlider, sliderOfDb, levelAt } from '../public/deck_stems_model.js';
import { StemJobs, deckStemsBereich, withoutSuperseded, peaksOf, versionsOf } from '../areas/live/deck_stems.ts';
import { DECK_STEMS_GPU_TEXT } from '../workshop_text.ts';

const MID = 'aaaaaaaaaaaaaaaa';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-deckstems-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const until = async (f, ms = 3000) => { for (let i = 0; i < ms / 10 && !f(); i++) await new Promise((r) => setTimeout(r, 10)); };

const ALL_OPEN = { drums: 0, bass: 0, vocals: 0, other: 0 };

test('a key mutes and opens again at the level it had', () => {
  const memory = {};
  let w = toggle({ ...ALL_OPEN, vocals: -7 }, 'vocals', memory);
  assert.deepEqual(w, { vocals: OFF });
  w = toggle({ ...ALL_OPEN, vocals: OFF }, 'vocals', memory);
  assert.deepEqual(w, { vocals: -7 });
  assert.equal(isMuted(OFF), true);
  assert.equal(isMuted(-30), false);
  assert.deepEqual(toggle({ ...ALL_OPEN, bass: OFF }, 'bass', {}), { bass: 0 }, 'muted by somebody else: opens at unity');
});

test('solo leaves one stem open, a second press on the soloed one opens all again', () => {
  const memory = {};
  const first = solo({ drums: -3, bass: 0, vocals: OFF, other: -12 }, 'vocals', memory);
  assert.deepEqual(first, { drums: OFF, bass: OFF, vocals: 0, other: OFF });
  assert.equal(isSolo(first, 'vocals'), true);
  assert.deepEqual(solo(first, 'vocals', memory), { drums: -3, bass: 0, other: -12 });
  assert.equal(isSolo(ALL_OPEN, 'vocals'), false);
  assert.deepEqual(solo(first, 'drums', memory), { drums: -3, vocals: OFF }, 'solo moves over to another stem');
});

test('the slider: top is unity, bottom is off, the two directions agree', () => {
  assert.equal(dbOfSlider(1), 0);
  assert.equal(dbOfSlider(0), OFF);
  assert.ok(Math.abs(dbOfSlider(sliderOfDb(-12)) - -12) < 0.05);
  assert.equal(sliderOfDb(6), 1);
  assert.equal(sliderOfDb(OFF), 0);
});

test('the level at the play position is the peak of the file times the key', () => {
  const levels = { rate: 20, bytes: { drums: Uint8Array.from([0, 255, 128]) } };
  assert.equal(levelAt(levels, 'drums', 0.05, 0), 1);
  assert.equal(levelAt(levels, 'drums', 0.0, 0), 0);
  assert.equal(levelAt(levels, 'drums', 0.05, OFF), 0);
  assert.ok(Math.abs(levelAt(levels, 'drums', 0.05, -12) - 0.75) < 0.01);
  assert.equal(levelAt(levels, 'drums', 9, 0), 0, 'past the end');
  assert.equal(levelAt(null, 'drums', 0, 0), 0);
});

function store(name, versions) {
  const s = path.join(tmp, name);
  for (const [r, source] of versions) {
    const v = path.join(s, MID, 'fassungen', `128000_r${r}`);
    fs.mkdirSync(path.join(v, 'stems'), { recursive: true });
    fs.writeFileSync(path.join(v, 'fassung.json'), JSON.stringify({ analyse_quelle: source }));
    if (source === 'stems') for (const n of ['drums', 'bass', 'vocals', 'other']) fs.writeFileSync(path.join(v, 'stems', `${n}.f32`), Buffer.alloc(19_200));
  }
  return s;
}

test('the library list hides the version a later stem version repeats', () => {
  const e = (fassung, stems, material_id = MID) => ({ material_id, basis_bpm: 128, fassung, stems });
  assert.deepEqual(withoutSuperseded([e(1, false), e(2, true), e(1, false, 'b')]), [e(2, true), e(1, false, 'b')]);
  assert.deepEqual(withoutSuperseded([e(1, false), e(2, true), e(3, false)]), [e(2, true), e(3, false)], 'a later correction stays');
});

test('peaks: one byte per 50 ms, 0 dBFS is 255, silence 0', async () => {
  const x = new Float32Array(4800 * 2);
  x[0] = -1;
  const f = path.join(tmp, 'p.f32');
  fs.writeFileSync(f, Buffer.from(x.buffer));
  assert.deepEqual([...await peaksOf(f)], [255, 0]);
});

const answer = () => ({ code: 0, body: null, writeHead(c) { this.code = c; }, end(t) { this.body = JSON.parse(t); } });
function area(storeFolder, version, more = {}) {
  const sent = [], events = [], copies = [];
  let who = 'andreas';
  const jobs = more.jobs ?? new StemJobs({ command: () => ({ cmd: 'sleep', args: ['30'], cwd: tmp }) });
  const a = deckStemsBereich({ sende: (adr, f) => (sent.push([adr, f]), 1), quelle: () => who, verteile: (e) => events.push(e), log: () => {} },
    { store: storeFolder, deckVersion: () => version, copy: async (...x) => { copies.push(x); }, jobs, missing: more.missing });
  const get = async (deck) => {
    const res = answer();
    await a.routen()[0].handler({}, res, new URL(`http://x/deck/stems?deck=${deck}`));
    return res;
  };
  const post = async (body, from = 'andreas') => {
    const res = answer(), q = Readable.from([Buffer.from(JSON.stringify(body))]);
    q.headers = { 'content-type': 'application/json' };
    who = from;
    await a.routen()[1].handler(q, res, new URL('http://x/deck/stems/make'));
    return res;
  };
  return { a, get, post, sent, events, copies, jobs };
}
const V = (fassung) => ({ material_id: MID, basis_bpm: 128, fassung });

test('GET /deck/stems: a plain version, one with a newer stem version, one with stems and its levels', async () => {
  const s = store('s1', [[1, 'basis']]);
  const plain = await area(s, V(1)).get(1);
  assert.deepEqual([plain.code, plain.body.stems, plain.body.ready, plain.body.levels], [200, false, false, null]);
  const s2 = store('s2', [[1, 'basis'], [2, 'stems']]);
  assert.equal((await area(s2, V(1)).get(1)).body.ready, true);
  const loaded = area(s2, V(2));
  assert.equal((await loaded.get(1)).body.levels, 'pending');
  let body;
  for (let i = 0; i < 300; i++) { body = (await loaded.get(1)).body; if (body.levels !== 'pending') break; await new Promise((r) => setTimeout(r, 10)); }
  assert.equal(body.levels.rate, 20);
  assert.equal(Buffer.from(body.levels.vocals, 'base64').length, 1);
  assert.equal((await area(s2, null).get(1)).body.material_id, null);
  assert.equal((await area(s2, V(1)).get(9)).code, 400);
  assert.deepEqual(versionsOf(s2, MID, 128), [{ fassung: 2, stems: true }, { fassung: 1, stems: false }]);
});

test('MAKE STEMS: only the owner, only for a deck without stems, queued once', async () => {
  const s = store('s3', [[1, 'basis']]);
  const t = area(s, V(1));
  try {
    assert.equal((await t.post({ deck: 1 }, 'cypher')).code, 403);
    const r = await t.post({ deck: 1 });
    assert.deepEqual([r.code, r.body.status], [202, 'queued']);
    assert.equal((await t.get(1)).body.job.state, 'running');
    await t.post({ deck: 1 });
    assert.equal((await t.get(1)).body.job.state, 'running');
    assert.equal((await area(store('s4', [[1, 'stems']]), V(1)).post({ deck: 1 })).body.status, 'exists');
    assert.equal((await area(store('s5', [[1, 'basis'], [2, 'stems']]), V(1)).post({ deck: 1 })).body.status, 'ready');
    assert.equal((await area(s, null).post({ deck: 1 })).code, 409);
  } finally { t.a.stop(); }
});

test('a run that failed after the version was published can be asked for again: the key comes back and the click runs it', async () => {
  const asked = [];
  let job = { state: 'error', reason: 'OperationalError: database is locked', text: '' };
  const jobs = { state: () => job, start: (mid) => asked.push(mid), stop: () => {} };
  const t = area(store('s7', [[1, 'basis'], [2, 'stems']]), V(1), { jobs });
  assert.equal((await t.get(1)).body.ready, false, 'the library may not know the version yet: MAKE STEMS with its reason, not LOAD NOW');
  assert.deepEqual([(await t.post({ deck: 1 })).body.status, asked], ['queued', [MID]]);
  job = null;
  assert.equal((await t.get(1)).body.ready, true);
  assert.deepEqual([(await t.post({ deck: 1 })).body.status, asked.length], ['ready', 1]);
});

test('the queue runs one separation after the other, reads the progress and keeps a refusal with its text', async () => {
  const script = path.join(tmp, 'fake.mjs');
  fs.writeFileSync(script, `const [mid] = process.argv.slice(2);
process.stderr.write('@@fortschritt {"name":"trennen","prozent":50}\\n');
setTimeout(() => console.log(JSON.stringify(mid === 'full' ? { status: 'fehler', grund: 'platz_voll', text: 'no room' } : { status: 'new' })), 250);`);
  const done = [];
  const jobs = new StemJobs({ command: (mid) => ({ cmd: process.execPath, args: [script, mid], cwd: tmp }), done: (m) => done.push(m) });
  jobs.start('full');
  jobs.start('fine');
  assert.equal(jobs.state('fine').state, 'waiting');
  await until(() => jobs.state('full')?.part > 0.1);
  assert.equal(jobs.state('full').stage, 'trennen');
  await until(() => done.length === 1, 5000);
  assert.deepEqual([jobs.state('full').state, jobs.state('full').reason, jobs.state('full').text], ['error', 'platz_voll', 'no room']);
  assert.equal(jobs.state('fine'), null);
});

test('a load the memory budget refuses is repeated with the newest version without stems', async () => {
  const s = store('s6', [[1, 'basis'], [2, 'stems']]);
  const t = area(s, V(2));
  const load = { id: 7, quelle: 'andreas', deck: 2, material_id: MID, basis_bpm: 128, fassung: 2, mit_stems: 1 };
  t.a.merke(load);
  t.a.ereignis('/q', { id: 7, status: 6, grund: 'deck_hoerbar' });
  t.a.ereignis('/q', { id: 8, status: 6, grund: 'budget_speicher' });
  assert.equal(t.sent.length, 0);
  t.a.ereignis('/q', { id: 7, status: 6, grund: 'budget_speicher' });
  await until(() => t.sent.length === 1);
  assert.deepEqual(t.copies, [[MID, 128, 1]]);
  assert.deepEqual(t.sent[0], ['/k/deck/laden', { quelle: 'andreas', deck: 2, material_id: MID, basis_bpm: 128, fassung: 1, mit_stems: 0 }]);
  assert.deepEqual(t.events, [{ a: 'stems_fallback', f: { id: 7, deck: 2 } }]);
});

// The deck's stems run on the GPU only: `cypher-dj workshop` sets up PyTorch for the CPU, so neither refusal may send anyone there.
test('MAKE STEMS while preparing is not set up: it says a GPU is needed and does not name cypher-dj workshop; no job', async () => {
  const asked = [];
  const jobs = { state: () => null, start: (mid) => asked.push(mid), stop: () => {} };
  const t = area(store('s8', [[1, 'basis']]), V(1), { jobs, missing: async () => 'run  cypher-dj workshop  in a terminal' });
  const r = await t.post({ deck: 1 });
  assert.deepEqual([r.code, r.body.fehler, r.body.text, asked], [409, 'keine_gpu', DECK_STEMS_GPU_TEXT, []]);
  assert.match(DECK_STEMS_GPU_TEXT, /needs an NVIDIA GPU/);
  assert.match(DECK_STEMS_GPU_TEXT, /PRODUCTION/);
  assert.doesNotMatch(DECK_STEMS_GPU_TEXT, /cypher-dj workshop/);
});

test('a separation that ends without a CUDA device shows the same sentence on the deck', async () => {
  const script = path.join(tmp, 'no_gpu.mjs');
  fs.writeFileSync(script, `console.log(JSON.stringify({ status: 'fehler', grund: 'keine_gpu', text: 'keine_gpu: no CUDA device: stems run on the GPU only' })); process.exit(1);`);
  const jobs = new StemJobs({ command: () => ({ cmd: process.execPath, args: [script], cwd: tmp }) });
  jobs.start(MID);
  await until(() => jobs.state(MID)?.state === 'error', 5000);
  assert.deepEqual([jobs.state(MID).reason, jobs.state(MID).text], ['keine_gpu', DECK_STEMS_GPU_TEXT]);
});
