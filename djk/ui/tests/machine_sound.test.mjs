// The sounds of a TAKT-16 (POST /maschine/klang, /maschine/kit, GET /maschine/klang): a sample lands on a track without touching its notes, knobs or
// strip, in one undo step; the cut is made again from the source on every trim; the arrows step through the folder; a kit fills all sixteen tracks.
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { liveAufbau } from './support/live_module.mjs';
import { maschinenGraphen } from './support/machine_graphs.mjs';
import { tmpOrdner } from './support/project.mjs';
import { maschinenBereich } from '../areas/live/machine.ts';
import { alsAntwort } from '../areas/proj/area.ts';
import { TAKT_KICK_PARAMETER } from '../project/model_types.ts';
import { factoryKits } from '../sampler/bar_kits.ts';

// a mono 48 kHz float WAV of `frames` samples: a decaying tone, different per file
function wav(datei, frames, hz = 200) {
  const d = Buffer.alloc(frames * 4);
  for (let i = 0; i < frames; i++) d.writeFloatLE(0.8 * Math.sin((2 * Math.PI * hz * i) / 48000 + 1) * (1 - i / frames), i * 4);
  const k = Buffer.alloc(44);
  k.write('RIFF', 0); k.writeUInt32LE(36 + d.length, 4); k.write('WAVEfmt ', 8); k.writeUInt32LE(16, 16); k.writeUInt16LE(3, 20); k.writeUInt16LE(1, 22);
  k.writeUInt32LE(48000, 24); k.writeUInt32LE(48000 * 4, 28); k.writeUInt16LE(4, 32); k.writeUInt16LE(32, 34); k.write('data', 36); k.writeUInt32LE(d.length, 40);
  fs.mkdirSync(path.dirname(datei), { recursive: true });
  fs.writeFileSync(datei, Buffer.concat([k, d]));
  return datei;
}

async function aufbau(t, { standardKit = null } = {}) {
  const bk = maschinenGraphen(t);
  fs.copyFileSync(new URL('../../instruments/modular_dsp/demos/takt-stimme.json', import.meta.url), path.join(bk, 'takt-stimme.json'));
  fs.mkdirSync(path.join(bk, 'samples'), { recursive: true });
  fs.writeFileSync(path.join(bk, 'samples', 'amiga-rauschen.f32'), Buffer.alloc(4800 * 8));   // the placeholder's noise (djk-starter renders it)
  const z = await liveAufbau(t);
  const kern = { gesendet: [], id: 1000 };
  const ctx = { ...z.ctx,
    sende(adresse, felder) { const id = ++kern.id; kern.gesendet.push({ id, adresse, felder: { ...felder } }); return id; },
    async warteQuittung() { return { status: 1, grund: '' }; }, kiGestoppt: () => false, quelle: () => 'andreas' };
  ctx.verteile = () => {};
  const tmp = tmpOrdner(t);
  const sampler = path.join(tmp, 'sampler'), toene = path.join(tmp, 'toene');
  const bereich = maschinenBereich(ctx, z.zugang, { jetzt: () => 5000, deckLaeuft: () => false, kanalOffen: () => false,
    samplerOrdner: () => sampler, erlaubt: () => [{ name: 't', pfad: tmp }], standardKit });
  for (const n of ['neu', 'zelle', 'kanal', 'klang', 'kit', 'klangLesen', 'modul', 'insStudio']) {
    const orig = bereich[n].bind(bereich);
    bereich[n] = async (d, q) => { try { return await orig(d, q); } catch (e) { return alsAntwort(e, ctx); } };
  }
  const spuren = () => { const g = z.projekt().gruppen.find((x) => x.maschine); return z.projekt().spuren.filter((s) => s.ausgang?.id === g?.id).sort((a, b) => a.nr - b.nr); };
  const graph = (nr) => spuren()[nr - 1].geraet.graph;
  const neu = async () => { const a = await bereich.neu({ platz: 1, typ: 'takt16' }, 'andreas'); assert.equal(a.code, 200, JSON.stringify(a.j)); return a; };
  const klang = async (d) => bereich.klang({ platz: 1, ...d }, 'andreas');
  const ok = async (d) => { const a = await klang(d); assert.equal(a.code, 200, JSON.stringify(a.j)); return a.j; };
  const lesen = async (spur) => { const a = await bereich.klangLesen(new URL(`http://x/maschine/klang?platz=1&spur=${spur}`)); assert.equal(a.code, 200, JSON.stringify(a.j)); return a.j; };
  const audio = (nr) => {
    const g = JSON.parse(fs.readFileSync(path.join(bk, `${graph(nr)}.json`), 'utf8'));
    const datei = g.knoten.find((k) => k.art === 'takt').datei;
    return fs.statSync(path.join(bk, 'samples', datei)).size / 8;
  };
  const undo = async () => { const r = await z.s.umkehr('undo', { rev: z.projekt().rev }, 'andreas'); assert.equal(r.code, 200, JSON.stringify(r.j)); };
  return { ...z, bk, tmp, sampler, toene, bereich, kern, spuren, graph, neu, klang, ok, lesen, audio, undo };
}
const Z = { name: 'A01', farbe: 3, art: 'midi', laenge_beats: 4, noten: [{ beat: 0, laenge: 0.25, ton: 60, vel: 100 }, { beat: 2, laenge: 0.25, ton: 60, vel: 100 }] };

test('a file from disk lands on a track: notes, knobs and strip stay, the placeholder kick preset goes, one undo step', async (t) => {
  const z = await aufbau(t);
  await z.neu();
  assert.equal(z.graph(1), 'takt-stimme');
  assert.equal((await z.bereich.zelle({ platz: 1, spur: 1, slot: 1, zelle: Z }, 'andreas')).code, 200);
  assert.equal((await z.bereich.kanal({ platz: 1, ziel: 1, fader_db: -7, pan: 0.25 }, 'andreas')).code, 200);
  const kick = wav(path.join(z.toene, 'Big Kick.wav'), 12000);
  const vor = structuredClone(z.spuren()[0]);
  const j = await z.ok({ spur: 1, path: kick });
  assert.match(z.graph(1), /^tk-big-kick-[0-9a-f]{8}$/);
  assert.equal(j.sounds[0].name, 'Big Kick');
  const nach = z.spuren()[0];
  assert.deepEqual(nach.mzellen, vor.mzellen, 'the notes');
  assert.equal(nach.fader_db, -7);
  assert.equal(nach.pan, 0.25);
  assert.deepEqual(nach.geraet.parameter, {}, 'the knobs that made a kick out of noise are gone');
  assert.equal(z.audio(1), 12000);
  assert.ok(!fs.readdirSync(z.bk).some((f) => f.startsWith('smp-') && f.endsWith('.json')), 'no sampler device appears in the pickers for a drum sound');
  assert.equal(z.bereich.stand().j[1].spuren[0].sample, 'Big Kick');
  await z.undo();
  assert.equal(z.graph(1), 'takt-stimme');
  assert.deepEqual(z.spuren()[0].geraet.parameter, { ...TAKT_KICK_PARAMETER });
});

test('knobs the hand turned survive a sound change, also a kick preset value it changed', async (t) => {
  const z = await aufbau(t);
  await z.neu();
  const g = structuredClone(z.spuren()[0].geraet);
  g.parameter = { ...g.parameter, k23: 0.4, k20: 0.9 };
  await z.aendern([{ befehl: 'spur_aendern', spur_id: z.spuren()[0].id, geraet: g }]);
  await z.ok({ spur: 1, path: wav(path.join(z.toene, 'a.wav'), 4800) });
  assert.deepEqual(z.spuren()[0].geraet.parameter, { k20: 0.9, k23: 0.4 });
  await z.ok({ spur: 1, path: wav(path.join(z.toene, 'b.wav'), 4800) });
  assert.deepEqual(z.spuren()[0].geraet.parameter, { k20: 0.9, k23: 0.4 }, 'a second sound keeps every knob');
});

test('the arrows step through the folder of the file and wrap; the same file is cut once', async (t) => {
  const z = await aufbau(t);
  await z.neu();
  for (const [f, n] of [['k1.wav', 4800], ['k2.wav', 9600], ['k10.wav', 14400]]) wav(path.join(z.toene, f), n);
  await z.ok({ spur: 3, path: path.join(z.toene, 'k1.wav') });
  const erster = z.graph(3);
  await z.ok({ spur: 3, step: 1 });
  assert.equal(z.audio(3), 9600, 'k2 before k10: natural order');
  await z.ok({ spur: 3, step: 1 });
  assert.equal(z.audio(3), 14400);
  await z.ok({ spur: 3, step: 1 });
  assert.equal(z.graph(3), erster, 'wraps to the first and reuses its cut');
  await z.ok({ spur: 3, step: -1 });
  assert.equal(z.audio(3), 14400);
  const l = await z.lesen(3);
  assert.deepEqual([l.sample.step.index, l.sample.step.count], [3, 3]);
});

test('trim cuts again from the source: the source stays whole, the handles come back, the full range again', async (t) => {
  const z = await aufbau(t);
  await z.neu();
  const f = wav(path.join(z.toene, 'long.wav'), 48000);
  await z.ok({ spur: 2, path: f });
  const ganz = z.graph(2);
  await z.ok({ spur: 2, start: 0.25, end: 0.75 });
  assert.equal(z.audio(2), 24000);
  const l = await z.lesen(2);
  assert.equal(l.sample.frames, 48000, 'the frames of the source');
  assert.deepEqual([l.sample.start, l.sample.end], [0.25, 0.75]);
  assert.equal(l.sample.peaks.length, 400);
  assert.ok(l.sample.peaks[0] > 0.5 && l.sample.peaks[399] < 0.1, 'the waveform of the whole source');
  await z.ok({ spur: 2, start: 0 });
  assert.equal(z.audio(2), 36000, 'the other handle stays');
  await z.ok({ spur: 2, start: 0, end: 1 });
  assert.equal(z.graph(2), ganz);
  assert.equal((await z.klang({ spur: 2, start: 0.5, end: 0.5 })).j.fehler, 'argument_ungueltig');
});

test('a slice of a sampler cut lands on a track and the arrows go slice by slice', async (t) => {
  const z = await aufbau(t);
  await z.neu();
  const { legeSchnitt } = await import('../sampler/schnitt.ts');
  const loop = wav(path.join(z.toene, 'loop.wav'), 48000);
  const s = legeSchnitt({ quelle: { art: 'pfad', ref: loop }, methode: 'raster', optionen: { scheiben: 4 } }, { ordner: z.sampler, erlaubt: () => [{ name: 't', pfad: z.tmp }] });
  await z.ok({ spur: 5, cut: s.id, slice: 2 });
  assert.equal(z.audio(5), 12000);
  await z.ok({ spur: 5, step: 1 });
  assert.equal((await z.lesen(5)).sample.start, 0.75);
  await z.ok({ spur: 5, step: 1 });
  assert.equal((await z.lesen(5)).sample.start, 0, 'wraps to slice 0');
  assert.equal((await z.klang({ spur: 5, cut: s.id, slice: 4 })).j.fehler, 'argument_ungueltig');
});

test('a sound can be copied from another track, and a track without a TAKT voice refuses a sound', async (t) => {
  const z = await aufbau(t);
  await z.neu();
  await z.ok({ spur: 1, path: wav(path.join(z.toene, 'x.wav'), 4800) });
  await z.ok({ spur: 9, from: 1 });
  assert.equal(z.graph(9), z.graph(1));
  assert.equal((await z.klang({ spur: 2, from: 3 })).j.fehler, 'kein_klang', 'track 3 has no sample');
  for (const d of [{ spur: 1 }, { spur: 1, path: '/x.wav', step: 1 }, { spur: 17, step: 1 }, { spur: 1, step: 2 }]) {
    assert.equal((await z.klang(d)).code, 400, JSON.stringify(d));
  }
  assert.equal((await z.klang({ spur: 1, path: path.join(z.toene, 'no.wav') })).code, 404);
  assert.equal((await z.bereich.neu({ platz: 2, typ: 'rb338' }, 'andreas')).code, 200);
  assert.equal((await z.bereich.klang({ platz: 2, spur: 1, step: 1 }, 'andreas')).j.fehler, 'kein_takt_klang', 'an RB-338 unit plays no sample');
});

test('a factory kit fills all sixteen tracks in one undo step', async (t) => {
  const z = await aufbau(t);
  await z.neu();
  const a = await z.bereich.kit({ platz: 1, kit: 'hard' }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(a.j.sounds.length, 16);
  assert.equal(new Set(z.spuren().map((s) => s.geraet.graph)).size, 16);
  assert.ok(z.spuren().every((s) => s.geraet.graph.startsWith('tk-')));
  const hard = factoryKits().find((k) => k.slug === 'hard');
  assert.equal(z.bereich.stand().j[1].spuren[0].sample, hard.sounds[0].name);
  await z.undo();
  assert.equal(z.graph(1), 'takt-stimme');
  assert.equal(z.graph(16), 'takt-stimme');
  assert.equal((await z.bereich.kit({ platz: 1, kit: 'nope' }, 'andreas')).code, 404);
});

test('a factory sound steps through the same role of the other kits', async (t) => {
  const z = await aufbau(t);
  await z.neu();
  await z.bereich.kit({ platz: 1, kit: 'techno' }, 'andreas');
  await z.ok({ spur: 3, step: 1 });
  const namen = factoryKits().map((k) => k.sounds.find((s) => s.role === 'snare').name);
  const snareName = () => z.bereich.stand().j[1].spuren.at(2).sample;   // the snare track
  assert.equal(snareName(), namen[1]);
  await z.ok({ spur: 3, step: -1 });
  assert.equal(snareName(), namen[0]);
});

test('a drum folder fills the tracks by role and leaves the others as they are', async (t) => {
  const z = await aufbau(t);
  await z.neu();
  const dir = path.join(z.tmp, 'pack');
  wav(path.join(dir, 'kick.wav'), 4800); wav(path.join(dir, 'clap.wav'), 4800, 900);
  const a = await z.bereich.kit({ platz: 1, folder: dir }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual(a.j.sounds.map((s) => s.spur), [1, 4]);
  assert.equal(z.graph(3), 'takt-stimme');
  assert.deepEqual(a.j.missing.slice(0, 2), ['kick2', 'snare']);
  assert.equal((await z.bereich.kit({ platz: 1, folder: path.join(z.tmp, 'nothing') }, 'andreas')).code, 404);
});

test('a new TAKT-16 of a studio with a standard kit sounds from the first step', async (t) => {
  const z = await aufbau(t, { standardKit: 'techno' });
  await z.neu();
  assert.ok(z.spuren().every((s) => s.geraet.graph.startsWith('tk-')), 'sixteen sounds');
  assert.ok(z.spuren().every((s) => Object.keys(s.geraet.parameter ?? {}).length === 0), 'no kick preset on a real kick');
  await z.undo();
  assert.equal(z.projekt().gruppen.filter((g) => g.maschine).length, 0, 'the machine and its sounds are one undo step');
});

// the page offers UNDO LOAD only after a load that changed something: the answer says whether it did
test('a load that changes nothing says so', async (t) => {
  const z = await aufbau(t);
  await z.neu();
  const f = wav(path.join(z.toene, 'a.wav'), 4800);
  assert.equal((await z.ok({ spur: 1, path: f })).changed, true);
  assert.equal((await z.ok({ spur: 1, path: f })).changed, false);
  assert.equal((await z.bereich.kit({ platz: 1, kit: 'hard' }, 'andreas')).j.changed, true);
  assert.equal((await z.bereich.kit({ platz: 1, kit: 'hard' }, 'andreas')).j.changed, false);
});

test('over 30 s of a source: the dragged edge stays, the other one follows; the load says that only 30 s play', async (t) => {
  const z = await aufbau(t);
  await z.neu();
  const f = wav(path.join(z.toene, 'forty.wav'), 40 * 48000);
  const j = await z.ok({ spur: 2, path: f });
  assert.match(j.note, /30 s/);
  const griffe = async () => { const s = (await z.lesen(2)).sample; return [s.start, s.end]; };
  assert.deepEqual(await griffe(), [0, 0.75]);
  await z.ok({ spur: 2, end: 1 });
  assert.equal(z.audio(2), 30 * 48000);
  assert.deepEqual(await griffe(), [0.25, 1], 'the window moved: the end is where it was dragged');
  await z.ok({ spur: 2, start: 0 });
  assert.deepEqual(await griffe(), [0, 0.75], 'and back with the start');
  await z.ok({ spur: 2, start: 0, end: 1 });
  assert.deepEqual(await griffe(), [0, 0.75]);
});

test('a file that is too long for a drum track is refused in plain words', async (t) => {
  const z = await aufbau(t);
  await z.neu();
  const a = await z.klang({ spur: 1, path: wav(path.join(z.toene, 'Whole Song.wav'), 63 * 48000) });
  assert.equal(a.j.fehler, 'zu_lang', JSON.stringify(a.j));
  assert.match(a.j.text, /Whole Song.*too long for a drum track/);
  assert.doesNotMatch(a.j.text, /sampler block|frames/);
});

test('a sound the hand loads while a kit is being prepared stays', async (t) => {
  const z = await aufbau(t);
  await z.neu();
  const meins = wav(path.join(z.toene, 'mine.wav'), 4800);
  const kit = z.bereich.kit({ platz: 1, kit: 'hard' }, 'cypher');
  await z.ok({ spur: 1, path: meins });
  const a = await kit;
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(z.bereich.stand().j[1].spuren[0].sample, 'mine');
  assert.ok(z.spuren().slice(1).every((s) => s.geraet.graph.startsWith('tk-')), 'the other fifteen got the kit');
  assert.ok(!a.j.sounds.some((s) => s.spur === 1), 'the answer does not claim track 1');
  await z.bereich.kit({ platz: 1, kit: 'techno' }, 'andreas');
  assert.notEqual(z.bereich.stand().j[1].spuren[0].sample, 'mine', 'a later kit fills every track again');
});

test('a box whose sound is gone still loads: that track plays the placeholder and the answer names it', async (t) => {
  const z = await aufbau(t);
  await z.neu();
  await z.ok({ spur: 1, path: wav(path.join(z.toene, 'Big Kick.wav'), 4800) });
  await z.ok({ spur: 2, path: wav(path.join(z.toene, 'Snap.wav'), 4800) });
  const box = await z.bereich.insStudio({ platz: 1, name: 'My box' }, 'andreas');
  assert.equal(box.code, 200, JSON.stringify(box.j));
  fs.rmSync(path.join(z.bk, `${z.graph(1)}.json`));
  const g2 = JSON.parse(fs.readFileSync(path.join(z.bk, `${z.graph(2)}.json`), 'utf8'));
  fs.rmSync(path.join(z.bk, 'samples', g2.knoten.find((k) => k.art === 'takt').datei));
  const a = await z.bereich.modul({ slug: box.j.slug, platz: 2 }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual(a.j.bericht.missing_sounds, ['track 1: big-kick', 'track 2: snap']);
  const zwei = z.projekt().gruppen.filter((g) => g.maschine).at(-1);
  const graphen = z.projekt().spuren.filter((s) => s.ausgang?.id === zwei.id).map((s) => s.geraet.graph);
  assert.deepEqual(graphen.slice(0, 2), ['takt-stimme', 'takt-stimme']);
});

test('a sound dragged to another track plays there as it plays on its own: slices stay slices, one hit stays one hit', async (t) => {
  const z = await aufbau(t);
  await z.neu();
  await z.ok({ spur: 1, path: wav(path.join(z.toene, 'break.wav'), 48000), slices: 16 });
  await z.ok({ spur: 3, path: wav(path.join(z.toene, 'hit.wav'), 4800) });
  for (const spur of [2, 3]) assert.equal((await z.bereich.zelle({ platz: 1, spur, slot: 1, zelle: Z }, 'andreas')).code, 200);
  const sliced = (nr) => z.spuren()[nr - 1].geraet.parameter.k1 === 1;
  const tones = (nr) => z.spuren()[nr - 1].mzellen[0].noten.map((n) => n.ton);
  await z.ok({ spur: 2, from: 1 });
  assert.deepEqual([sliced(2), tones(2)], [true, [0, 8]], 'the break plays its slices on the new track too');
  await z.ok({ spur: 1, from: 3 });
  assert.equal(sliced(1), false, 'a one-hit on a break track leaves slice mode');
  assert.ok(tones(1).every((ton) => ton === 60), String(tones(1)));
  // between two one-hit tracks the notes, and the pitches he gave them, stay
  const tuned = { ...Z, noten: Z.noten.map((n) => ({ ...n, ton: 48 })) };
  assert.equal((await z.bereich.zelle({ platz: 1, spur: 4, slot: 1, zelle: tuned }, 'andreas')).code, 200);
  await z.ok({ spur: 4, from: 3 });
  assert.deepEqual(tones(4), [48, 48]);
});
