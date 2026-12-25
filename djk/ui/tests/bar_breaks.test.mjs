// The factory breaks as a list: djk/starter/takt/breaks/breaks.json read by sampler/bar_breaks.ts, answered by GET /maschine/kits, loaded onto a
// track of a free box by POST /maschine/spur, named on the track and stepped through with the arrows. The test files are its own short FLACs.
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { liveAufbau } from './support/live_module.mjs';
import { maschinenGraphen } from './support/machine_graphs.mjs';
import { tmpOrdner } from './support/project.mjs';
import { maschinenBereich } from '../areas/live/machine.ts';
import { alsAntwort } from '../areas/proj/area.ts';
import { kitsLesen } from '../areas/live/machine_sound_route.ts';
import { factoryBreaks } from '../sampler/bar_breaks.ts';
import { factoryFolder } from '../sampler/bar_kits.ts';

const DEMOS = new URL('../../instruments/modular_dsp/demos/', import.meta.url);

/** A mono 16 bit FLAC of two bars at `bpm`: a decaying tone on every beat, at `hz` so that two files differ. */
function flac(datei, bpm, hz) {
  const beat = (48000 * 60) / bpm, frames = Math.round(8 * beat);
  const d = Buffer.alloc(frames * 4);
  for (let i = 0; i < frames; i++) {
    const t = i - Math.floor(i / beat) * beat;
    d.writeFloatLE(0.8 * Math.sin((2 * Math.PI * hz * t) / 48000 + 1) * Math.exp(-t / 2000), i * 4);
  }
  fs.mkdirSync(path.dirname(datei), { recursive: true });
  const r = spawnSync('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-f', 'f32le', '-ar', '48000', '-ac', '1', '-i', '-', '-c:a', 'flac', '-sample_fmt', 's16', datei], { input: d });
  assert.equal(r.status, 0, String(r.stderr));
  return datei;
}
const entry = (file, name, more = {}) => ({ file, name, bpm: 170, bars: 2, slices: 32, genre: 'dnb', part: 'A', feel: 'A test loop.', ...more });
/** A factory folder with these entries; `missing` names files that are listed but not written. */
function factory(t, entries, { missing = [] } = {}) {
  const werk = tmpOrdner(t), dir = path.join(werk, 'breaks');
  fs.mkdirSync(dir, { recursive: true });
  entries.forEach((e, i) => { if (!missing.includes(e.file) && /^[a-z0-9-]+\.flac$/.test(e.file)) flac(path.join(dir, e.file), e.bpm || 170, 100 + 60 * i); });
  fs.writeFileSync(path.join(dir, 'breaks.json'), JSON.stringify({ schema: 1, breaks: entries }));
  return werk;
}
const logs = () => { const l = []; return { l, log: (x) => l.push(x) }; };

test('the list is read in its order; an entry without its file or with a name it must not have is left out', (t) => {
  const werk = factory(t, [entry('one.flac', 'One'), entry('gone.flac', 'Gone'), entry('two-b.flac', 'Two', { part: 'B', genre: 'jungle', bpm: 165 }),
    entry('../one.flac', 'Escape'), entry('Bad Name.flac', 'Bad'), entry('long.flac', 'a name that is longer than the contract allows'),
    entry('slices.flac', 'Seven', { slices: 7 }), entry('tempo.flac', 'Slow', { bpm: 0 }), entry('one.flac', 'Twice')], { missing: ['gone.flac'] });
  const { l, log } = logs();
  assert.deepEqual(factoryBreaks(werk, log), [entry('one.flac', 'One'), entry('two-b.flac', 'Two', { part: 'B', genre: 'jungle', bpm: 165 })]);
  assert.deepEqual(l, [], 'a single entry that is left out is no broken list');
});

test('a broken list gives an empty one and a log line; a folder without a list is silently empty', (t) => {
  const werk = tmpOrdner(t), dir = path.join(werk, 'breaks');
  const { l, log } = logs();
  assert.deepEqual(factoryBreaks(werk, log), []);
  assert.equal(l.length, 0);
  fs.mkdirSync(dir);
  for (const broken of ['{ not json', JSON.stringify({ schema: 2, breaks: [] }), JSON.stringify({ schema: 1, breaks: 'all' }), 'null']) {
    fs.writeFileSync(path.join(dir, 'breaks.json'), broken);
    l.length = 0;
    assert.deepEqual(factoryBreaks(werk, log), [], broken);
    assert.equal(l.length, 1, broken);
    assert.equal(l[0].ereignis, 'takt_breaks_kaputt');
  }
});

test('GET /maschine/kits answers the breaks beside the kits, each with the factory reference a track takes', (t) => {
  const werk = factory(t, [entry('one.flac', 'One')]);
  const r = kitsLesen(werk);
  assert.equal(r.code, 200);
  assert.deepEqual(r.j.kits, []);
  assert.deepEqual(r.j.breaks, [{ factory: 'breaks/one.flac', label: 'One', ...entry('one.flac', 'One') }]);
  const pair = factory(t, [entry('dust-a.flac', 'Dust Step'), entry('dust-b.flac', 'Dust Step', { part: 'B' }), entry('lone-a.flac', 'Lone')]);
  assert.deepEqual(kitsLesen(pair).j.breaks.map((b) => b.label), ['Dust Step A', 'Dust Step B', 'Lone'], 'two parts of one name say which they are');
  const { l, log } = logs();
  fs.writeFileSync(path.join(werk, 'breaks', 'breaks.json'), '{');
  assert.deepEqual(kitsLesen(werk, log).j.breaks, []);
  assert.equal(l.length, 1);
});

test('the list of the repository has no entry without its file, the plain two-step first', (t) => {
  const file = path.join(factoryFolder(), 'breaks', 'breaks.json');
  if (!fs.existsSync(file)) return t.skip('no list in this checkout yet');
  const all = JSON.parse(fs.readFileSync(file, 'utf8')).breaks;
  const read = factoryBreaks();
  assert.deepEqual(read.map((b) => b.file), all.map((b) => b.file), 'no entry is silently left out');
  assert.equal(read[0].file, 'dust-170-a.flac');
});

async function box(t, werk) {
  const bk = maschinenGraphen(t);
  for (const f of fs.readdirSync(DEMOS).filter((n) => n.endsWith('.json'))) fs.copyFileSync(new URL(f, DEMOS), path.join(bk, f));
  fs.mkdirSync(path.join(bk, 'samples'), { recursive: true });
  fs.writeFileSync(path.join(bk, 'samples', 'amiga-rauschen.f32'), Buffer.alloc(4800 * 8));
  const z = await liveAufbau(t);
  let id = 1000;
  const ctx = { ...z.ctx, sende: () => ++id, async warteQuittung() { return { status: 1, grund: '' }; }, kiGestoppt: () => false, quelle: () => 'andreas', verteile: () => {} };
  const tmp = tmpOrdner(t);
  const bereich = maschinenBereich(ctx, z.zugang, { jetzt: () => 5000, deckLaeuft: () => false, kanalOffen: () => false,
    samplerOrdner: () => path.join(tmp, 'sampler'), erlaubt: () => [], standardKit: null, werkKits: werk });
  const ok = async (name, d) => {
    let a;
    try { a = await bereich[name](d, 'andreas'); } catch (e) { a = alsAntwort(e, ctx); }
    assert.equal(a.code, 200, `${name} ${JSON.stringify(d)}: ${JSON.stringify(a.j)}`);
    return a.j;
  };
  const stand = () => bereich.stand().j[1].spuren;
  await ok('neu', { platz: 1, typ: 'frei' });
  const undo = async () => { const r = await z.s.umkehr('undo', { rev: z.projekt().rev }, 'andreas'); assert.equal(r.code, 200, JSON.stringify(r.j)); };
  return { ...z, bereich, ok, stand, undo };
}

test('a break of the list is a track under its name; the arrows step through the breaks and keep it a break track', async (t) => {
  const werk = factory(t, [entry('one.flac', 'Roller One'), entry('two.flac', 'Stepper Two', { bpm: 165 })]);
  const z = await box(t, werk);
  await z.ok('spur', { platz: 1, aktion: 'neu', factory: 'breaks/one.flac', slices: 32 });
  assert.equal(z.stand()[0].sample, 'Roller One');
  assert.deepEqual(z.stand()[0].face, { kind: 'slice', slices: 32 });
  const read = async () => (await z.bereich.klangLesen(new URL('http://x/maschine/klang?platz=1&spur=1'))).j.sample;
  const first = await read();
  assert.equal(first.source, 'factory breaks');
  assert.deepEqual(first.step, { index: 1, count: 2 });
  await z.ok('klang', { platz: 1, spur: 1, step: 1 });
  assert.equal(z.stand()[0].sample, 'Stepper Two');
  assert.deepEqual(z.stand()[0].face, { kind: 'slice', slices: 32 });
  await z.ok('klang', { platz: 1, spur: 1, step: 1 });
  assert.equal(z.stand()[0].sample, 'Roller One', 'around the end of the list');
});

test('the Jungle set fills an empty box with a break, its variation as the fill, and a sub; one undo step', async (t) => {
  const werk = factory(t, [entry('chop-170-a.flac', 'Chop', { genre: 'jungle' }), entry('chop-170-b.flac', 'Chop', { genre: 'jungle', part: 'B' })]);
  const z = await box(t, werk);
  assert.ok(z.bereich.saetze().j.sets.some((s) => s.id === 'jungle' && s.name === 'Jungle'));
  const r = await z.ok('satz', { platz: 1, satz: 'jungle' });
  assert.equal(r.left_out, undefined, JSON.stringify(r.left_out));
  assert.deepEqual(z.stand().slice(0, 2).map((s) => [s.sample, s.face]), [['Chop A', { kind: 'slice', slices: 32 }], ['Chop B', { kind: 'slice', slices: 32 }]]);
  const g = z.projekt().gruppen.find((x) => x.maschine);
  const tracks = z.projekt().spuren.filter((s) => s.ausgang?.id === g.id).sort((a, b) => a.nr - b.nr);
  assert.equal(tracks.length, 3);
  const steps = (track, slot) => (tracks[track].mzellen[slot - 1]?.noten ?? []).map((n) => Math.round(n.beat * 4));
  // in every pattern the two break tracks share the two bars: no step has both, none is left empty
  for (const slot of [1, 2, 3]) {
    const all = [...steps(0, slot), ...steps(1, slot)].sort((a, b) => a - b);
    assert.deepEqual(all, Array.from({ length: 32 }, (_, k) => k), `pattern ${slot}`);
    assert.ok(steps(2, slot).length > 0, `pattern ${slot} has its sub`);
  }
  await z.undo();
  assert.deepEqual(z.stand(), []);
});

const trackOne = (z) => {
  const g = z.projekt().gruppen.find((x) => x.maschine);
  return z.projekt().spuren.filter((s) => s.ausgang?.id === g.id).sort((a, b) => a.nr - b.nr)[0];
};
const tones = (z) => trackOne(z).mzellen[0].noten.map((n) => n.ton);
/** A chopped cell of four bars: a note on every sixteenth, the slices not in order, one reversed. */
const chopped = { name: 'chop', farbe: 0, art: 'midi', laenge_beats: 16,
  noten: Array.from({ length: 64 }, (_, k) => ({ beat: k / 4, laenge: 0.25, ton: k < 4 ? 12 : k === 6 ? 76 : (k * 5) % 32, vel: 60 + (k % 4) * 10 })) };

test('SWAP from one break to another changes the sound only: the chop and the knobs stay', async (t) => {
  const werk = factory(t, [entry('one.flac', 'Roller One'), entry('two.flac', 'Stepper Two')]);
  const z = await box(t, werk);
  await z.ok('spur', { platz: 1, aktion: 'neu', factory: 'breaks/one.flac', slices: 32 });
  await z.ok('zelle', { platz: 1, spur: 1, slot: 1, zelle: chopped });
  await z.ok('befehle', { platz: 1, befehle: [{ befehl: 'spur_aendern', spur_id: trackOne(z).id,
    geraet: { ...trackOne(z).geraet, parameter: { ...trackOne(z).geraet.parameter, k6: 0.4 } } }] });
  const before = structuredClone(trackOne(z));
  await z.ok('spur', { platz: 1, aktion: 'tauschen', spur: 1, factory: 'breaks/two.flac', slices: 32 });
  assert.equal(z.stand()[0].sample, 'Stepper Two');
  assert.deepEqual(trackOne(z).mzellen, before.mzellen, 'every note where it was, on the slice it had');
  assert.deepEqual(trackOne(z).geraet.parameter, before.geraet.parameter, 'Repitch stays');
  await z.undo();
  assert.equal(z.stand()[0].sample, 'Roller One');
  // the same through the route that puts a sound on a track (the hand tool: klang with a factory sound and slices)
  await z.ok('klang', { platz: 1, spur: 1, factory: 'breaks/two.flac', slices: 32 });
  assert.equal(z.stand()[0].sample, 'Stepper Two');
  assert.deepEqual(trackOne(z).mzellen, before.mzellen, 'klang with the same slicing keeps the chop');
});

test('a break swapped onto another instrument takes the slice of its sixteenth step, the break looping over a longer cell', async (t) => {
  const werk = factory(t, [entry('one.flac', 'Roller One')]);
  flac(path.join(werk, 'hits', 'hat.flac'), 170, 900);   // a factory sound that is no break: a TAKT track that plays one hit
  const z = await box(t, werk);
  const inOrder = Array.from({ length: 64 }, (_, k) => k % 32);
  await z.ok('spur', { platz: 1, aktion: 'neu', geraet: 'bk:synth-mono' });
  await z.ok('zelle', { platz: 1, spur: 1, slot: 1, zelle: chopped });
  await z.ok('spur', { platz: 1, aktion: 'tauschen', spur: 1, factory: 'breaks/one.flac', slices: 32 });
  assert.deepEqual(tones(z), inOrder, 'SWAP');
  await z.undo();
  // the sound route from a TAKT track that plays one hit
  await z.ok('spur', { platz: 1, aktion: 'tauschen', spur: 1, factory: 'hits/hat.flac' });
  await z.ok('zelle', { platz: 1, spur: 1, slot: 1, zelle: chopped });
  await z.ok('klang', { platz: 1, spur: 1, factory: 'breaks/one.flac', slices: 32 });
  assert.deepEqual(tones(z), inOrder, 'klang');
});

test('the track of one part of a break says which part it plays', async (t) => {
  const werk = factory(t, [entry('dust-a.flac', 'Dust Step'), entry('dust-b.flac', 'Dust Step', { part: 'B' })]);
  const z = await box(t, werk);
  await z.ok('spur', { platz: 1, aktion: 'neu', factory: 'breaks/dust-b.flac', slices: 32 });
  assert.equal(z.stand()[0].sample, 'Dust Step B');
  await z.ok('klang', { platz: 1, spur: 1, step: 1 });
  assert.equal(z.stand()[0].sample, 'Dust Step A');
});
