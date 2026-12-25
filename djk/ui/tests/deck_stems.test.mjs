// The stem keys of a deck: the page model (mute, solo, slider law), the server area (/deck/stems, MAKE STEMS, the separation queue, loading without
// stems when the memory budget refuses) and the library list that hides a version a later stem version repeats. No GPU, no core: plain seams.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { OFF, isMuted, toggle, solo, isSolo, dbOfSlider, sliderOfDb, levelAt } from '../public/deck_stems_model.js';
import { StemJobs, deckStemsBereich, withoutSuperseded, peaksOf, versionsOf, stemsJobCommand } from '../areas/live/deck_stems.ts';
import { versionSwapped } from '../areas/live/deck.ts';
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

function addVersion(s, r, source, mid = MID, sha256 = `base-of-${mid}`) {
  const v = path.join(s, mid, 'fassungen', `128000_r${r}`);
  fs.mkdirSync(path.join(v, 'stems'), { recursive: true });
  fs.writeFileSync(path.join(v, 'fassung.json'), JSON.stringify({ analyse_quelle: source, sha256 }));
  if (source === 'stems') for (const n of ['drums', 'bass', 'vocals', 'other']) fs.writeFileSync(path.join(v, 'stems', `${n}.f32`), Buffer.alloc(19_200));
}
function store(name, versions) {
  const s = path.join(tmp, name);
  for (const [r, source, sha256] of versions) addVersion(s, r, source, MID, sha256);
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

// ---- the keys appear by themselves: separation on load, silent swap in place (the core command is faked here) ----
const [A, B, C] = ['aaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbb', 'cccccccccccccccc'];
const jobScript = path.join(tmp, 'job.mjs');
fs.writeFileSync(jobScript, `import fs from 'node:fs';
const [mid, dir] = process.argv.slice(2);
fs.appendFileSync(dir + '/ran', mid + '\\n');
const go = dir + '/go-' + mid;
const timer = setInterval(() => {
  if (!fs.existsSync(go)) return;
  clearInterval(timer);
  const answer = fs.readFileSync(go, 'utf8');
  fs.unlinkSync(go);
  console.log(answer);
}, 10);`);

/** A stems area with a faked core: `load` is /e/geladen, `ran` lists the separations started, `finish` ends the running one. */
function live(name, more = {}) {
  const dir = path.join(tmp, name), s = path.join(dir, 'store');
  fs.mkdirSync(s, { recursive: true });
  for (const mid of [A, B, C]) addVersion(s, 1, 'basis', mid);
  const jobs = new StemJobs({ command: (mid) => ({ cmd: process.execPath, args: [jobScript, mid, dir], cwd: tmp }), retryMs: more.retryMs });
  const decks = {}, sent = [], copies = [], swapped = [], events = [];
  let id = 100;
  const a = deckStemsBereich({ sende: (adr, f) => { sent.push([adr, f, ++id]); return id; }, quelle: () => 'andreas', verteile: (e) => events.push(e), log: () => {} },
    { store: s, deckVersion: (n) => decks[n] ?? null, copy: async (...x) => { copies.push(x); }, jobs, missing: more.missing, beat: () => 32.4,
      swapped: (...x) => swapped.push(x) });
  const load = (deck, material_id, fassung = 1, mit_stems = 0) => {
    decks[deck] = { material_id, basis_bpm: 128, fassung };
    a.ereignis('/e/geladen', { deck, material_id, basis_bpm: 128, fassung, mit_stems, sample: 0 });
  };
  const ran = () => { try { return fs.readFileSync(path.join(dir, 'ran'), 'utf8').trim().split('\n'); } catch { return []; } };
  const finish = async (mid, answer = { status: 'new' }) => {
    if (answer.status === 'new') addVersion(s, 2, 'stems', mid);
    await until(() => ran().includes(mid), 5000);
    fs.writeFileSync(path.join(dir, `go-${mid}.part`), JSON.stringify(answer));   // in one step: the job must never read half an answer
    fs.renameSync(path.join(dir, `go-${mid}.part`), path.join(dir, `go-${mid}`));
  };
  const get = async (deck) => {
    const res = answer();
    await a.routen()[0].handler({}, res, new URL(`http://x/deck/stems?deck=${deck}`));
    return res.body;
  };
  const settle = () => new Promise((r) => setTimeout(r, 120));
  return { a, s, decks, sent, copies, swapped, events, jobs, load, ran, finish, get, settle };
}
const swap = (deck, fassung = 2) => ({ quelle: 'andreas', deck, basis_bpm: 128, fassung, ab_beat: 33 });
const fields = (sent) => sent.map(([adr, f]) => [adr, f]);

test('a load without stems starts one separation by itself; the finished one is swapped in place, never loaded again', async () => {
  const t = live('l1');
  try {
    t.load(2, A);
    await until(() => t.ran().length === 1, 5000);
    assert.equal((await t.get(2)).job.state, 'running');
    t.a.ereignis('/e/geladen', { deck: 2, material_id: A, basis_bpm: 128, fassung: 1, mit_stems: 0 });
    await t.finish(A);
    await until(() => t.sent.length === 1, 5000);
    await t.settle();
    assert.deepEqual(fields(t.sent), [['/k/deck/basis_tausch', swap(2)]]);
    assert.deepEqual([t.copies, t.ran()], [[[A, 128, 2]], [A]]);
    const during = await t.get(2);
    assert.deepEqual([during.swapping, during.ready], [true, false], 'no LOAD NOW while the swap is on its way');
    const id = t.sent[0][2];
    t.a.ereignis('/q', { id, quelle: 'andreas', status: 1 });
    t.a.ereignis('/q', { id, quelle: 'leitstand', status: 3 });   // another sender counts its own ids
    assert.equal(t.swapped.length, 0);
    const on = 2;
    t.decks[on] = { material_id: A, basis_bpm: 128, fassung: 2 };
    t.a.ereignis('/q', { id, status: 3 });
    assert.deepEqual(t.swapped, [[2, { material_id: A, basis_bpm: 128, fassung: 1 }, { material_id: A, basis_bpm: 128, fassung: 2 }]]);
    assert.deepEqual([(await t.get(2)).stems, (await t.get(2)).swapping], [true, false]);
  } finally { t.a.stop(); }
});

test('a load that finds the stems in the store is swapped at once; one that carries them is left alone', async () => {
  const t = live('l2');
  try {
    addVersion(t.s, 2, 'stems', A);
    t.load(1, A);
    await until(() => t.sent.length === 1);
    assert.deepEqual(fields(t.sent), [['/k/deck/basis_tausch', swap(1)]]);
    t.load(3, A, 2, 1);
    t.load(4, A, 2, 0);
    await t.settle();
    assert.deepEqual([t.sent.length, t.ran()], [1, []]);
  } finally { t.a.stop(); }
});

test('the same track on two decks gets two swaps', async () => {
  const t = live('l3');
  try {
    t.load(1, A);
    t.load(3, A);
    await t.finish(A);
    await until(() => t.sent.length === 2, 5000);
    await t.settle();
    assert.deepEqual(fields(t.sent), [['/k/deck/basis_tausch', swap(1)], ['/k/deck/basis_tausch', swap(3)]]);
    assert.deepEqual(t.ran(), [A]);
  } finally { t.a.stop(); }
});

test('a track that left its deck before the separation ended gets nothing sent', async () => {
  const t = live('l4');
  try {
    t.load(1, A);
    t.load(1, B);
    await t.finish(A);
    await until(() => t.ran().includes(B), 5000);
    await t.settle();
    assert.equal(t.sent.length, 0);
    delete t.decks[1];
    t.a.ereignis('/zustand/deck', { deck: 1, status: 0 });   // unloaded
    await t.finish(B);
    await t.settle();
    assert.equal(t.sent.length, 0);
  } finally { t.a.stop(); }
});

test('stems that belong to another base file are never swapped in', async () => {
  const t = live('l5');
  try {
    addVersion(t.s, 2, 'stems', A, 'a-different-base');
    t.load(1, A);
    await t.finish(A, { status: 'exists' });
    await t.settle();
    assert.equal(t.sent.length, 0);
  } finally { t.a.stop(); }
});

test('the track loaded last is separated next; a waiting automatic job whose track is on no deck is dropped', async () => {
  const t = live('l6');
  try {
    t.load(1, A);
    await until(() => t.ran().length === 1, 5000);
    t.load(2, B);
    t.load(2, C);
    assert.equal(t.jobs.state(B).state, 'waiting');
    await t.finish(A);
    await until(() => t.ran().length === 2, 5000);
    assert.deepEqual(t.ran(), [A, C]);
    await t.finish(C);
    await until(() => t.jobs.state(B) === null && t.jobs.state(C) === null, 5000);
    await t.settle();
    assert.deepEqual(t.ran(), [A, C]);
  } finally { t.a.stop(); }
});

test('a separation asked for with the key is never dropped', async () => {
  const t = live('l7');
  try {
    t.load(1, A);
    await until(() => t.ran().length === 1, 5000);
    t.jobs.start(B);                                  // the key, then the track leaves the deck
    await t.finish(A);
    await until(() => t.ran().length === 2, 5000);
    assert.deepEqual(t.ran(), [A, B]);
  } finally { t.a.stop(); }
});

test('a load of something the store does not hold starts nothing, and a very long recording waits for the key', async () => {
  const t = live('l16');
  try {
    t.load(1, 'dddddddddddddddd');
    const long = 'eeeeeeeeeeeeeeee';
    addVersion(t.s, 1, 'basis', long);
    fs.writeFileSync(path.join(t.s, long, 'fassungen', '128000_r1', 'fassung.json'), JSON.stringify({ analyse_quelle: 'basis', sha256: 'x', frames: 16 * 60 * 48000 }));
    t.load(2, long);
    await t.settle();
    assert.deepEqual([t.ran(), t.jobs.state('dddddddddddddddd'), (await t.get(2)).job], [[], null, null]);
    const res = answer(), q = Readable.from([Buffer.from(JSON.stringify({ deck: 2 }))]);
    q.headers = { 'content-type': 'application/json' };
    await t.a.routen()[1].handler(q, res, new URL('http://x/deck/stems/make'));
    await until(() => t.ran().length === 1, 5000);
    assert.deepEqual([res.code, t.ran()], [202, [long]]);
  } finally { t.a.stop(); }
});

test('without the workshop nothing starts by itself', async () => {
  const t = live('l8', { missing: async () => 'run  cypher-dj workshop  in a terminal' });
  try {
    t.load(1, A);
    await t.settle();
    assert.deepEqual([t.ran(), (await t.get(1)).job], [[], null]);
  } finally { t.a.stop(); }
});

test('after a run that found no CUDA device nothing starts by itself any more', async () => {
  const t = live('l9');
  try {
    t.load(1, A);
    await t.finish(A, { status: 'fehler', grund: 'keine_gpu' });
    await until(() => t.jobs.state(A)?.state === 'error', 5000);
    t.load(2, B);
    await t.settle();
    assert.deepEqual([t.ran(), t.jobs.state(B)], [[A], null]);
  } finally { t.a.stop(); }
});

test('a busy graphics card keeps the job, says so and tries again while the track is on a deck', async () => {
  const t = live('l10', { retryMs: 60 });
  try {
    t.load(1, A);
    await t.finish(A, { status: 'fehler', grund: 'gpu_belegt' });
    await until(() => t.jobs.state(A)?.waiting_gpu === true, 5000);
    const waiting = (await t.get(1)).job;
    assert.deepEqual([waiting.state, waiting.reason, waiting.waiting_gpu], ['waiting', 'gpu_belegt', true]);
    await until(() => t.ran().length === 2, 5000);
    await t.finish(A);
    await until(() => t.sent.length === 1, 5000);
    assert.equal(t.sent[0][0], '/k/deck/basis_tausch');
    t.load(1, B);
    await t.finish(B, { status: 'fehler', grund: 'gpu_belegt' });
    await until(() => t.jobs.state(B)?.waiting_gpu === true, 5000);
    t.decks[1] = { material_id: C, basis_bpm: 128, fassung: 1 };
    await until(() => t.jobs.state(B) === null, 5000);
    assert.deepEqual(t.ran(), [A, A, B]);
  } finally { t.a.stop(); }
});

test('a deck that was loaded without its stems for memory is never swapped', async () => {
  const t = live('l11');
  try {
    addVersion(t.s, 2, 'stems', A);
    t.a.merke({ id: 7, quelle: 'andreas', deck: 2, material_id: A, basis_bpm: 128, fassung: 2, mit_stems: 1 });
    t.a.ereignis('/q', { id: 7, status: 6, grund: 'budget_speicher' });
    await until(() => t.sent.length === 1);
    t.load(2, A);
    await t.settle();
    assert.deepEqual(t.sent.map((x) => x[0]), ['/k/deck/laden']);
    assert.deepEqual(t.ran(), []);
  } finally { t.a.stop(); }
});

test('a refused swap says why, leaves LOAD NOW as the way to the stems and never loads anything by itself', async () => {
  const t = live('l12');
  try {
    addVersion(t.s, 2, 'stems', A);
    t.load(1, A);
    await until(() => t.sent.length === 1);
    t.a.ereignis('/q', { id: t.sent[0][2], status: 6, grund: 'budget_speicher' });
    await t.settle();
    const j = await t.get(1);
    assert.deepEqual([j.swapping, j.swap_failed, j.ready, t.sent.length, t.events, t.swapped], [false, 'budget_speicher', true, 1, [], []]);
    t.load(1, B);
    assert.equal((await t.get(1)).swap_failed, undefined, 'the next load starts clean');
  } finally { t.a.stop(); }
});

test('the separation command: low priority, two threads, on the graphics card only', () => {
  const c = stemsJobCommand('py', A, '/store', tmp);
  const line = [c.cmd, ...c.args].join(' ');
  assert.match(line, /nice -n 19 ionice -c3 py -m vorbereitung stems --material-id a{16} --bestand \/store$/);
  assert.doesNotMatch(line, /--device|--geraet|cpu(?!set)/);
  assert.equal(c.env.OMP_NUM_THREADS, '2');
});

test('after a swap the grid offset, the armed loop and the slip switch follow to the new version', () => {
  const dir = fs.mkdtempSync(path.join(tmp, 'o-'));
  const from = { material_id: A, basis_bpm: 128, fassung: 1 }, to = { ...from, fassung: 2 };
  const key = (v) => `${v.material_id}|${v.basis_bpm}|${v.fassung}`;
  let saved = 0;
  const o = { rasterLive: { 1: { schluessel: key(from), v: 480 }, 2: { schluessel: 'other|128|1', v: 7 } },
    aktiverLoop: { 1: { schluessel: key(from), start: 16, laenge: 4 } }, hotcueOrdner: () => dir, sichereAktiveLoops: () => { saved++; }, opt: {} };
  versionSwapped(o, 1, from, to);
  versionSwapped(o, 2, from, to);
  assert.deepEqual(o.rasterLive, { 1: { schluessel: key(to), v: 480 }, 2: { schluessel: 'other|128|1', v: 7 } });
  assert.deepEqual([o.aktiverLoop, saved], [{ 1: { schluessel: key(to), start: 16, laenge: 4 } }, 1]);
});
