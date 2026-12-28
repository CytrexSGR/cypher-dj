// POST /pattern/from_audio (areas/live/drum_pattern.ts) and project/drum_pattern.ts: what a read drum pattern becomes. The live container is the real
// proj session of support/live_module.mjs with the real machine and SEQ areas; the detector (python) is a double.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { liveAufbau } from './support/live_module.mjs';
import { maschinenBereich } from '../areas/live/machine.ts';
import { SeqBereich } from '../areas/live/seq.ts';
import { DrumPatternArea, deckPatternInput, pythonPatternRun } from '../areas/live/drum_pattern.ts';
import { alsAntwort } from '../areas/proj/area.ts';
import { strudelText, voiceTracks, freeSlot, VOICES, BOX_TRACKS } from '../project/drum_pattern.ts';
import { musterZuEreignissen } from '../../generator/src/pattern_ereignisse.mjs';
import { MAX_BK_SPUREN } from '../project/model.ts';
import { seqGruppe } from '../project/seq.ts';
import { playerOf } from '../areas/live/loop_view.ts';

const hits = (...steps) => steps.map((step) => ({ step, vel: 127, off: 0 }));
const PATTERN = { bars: 1, anchor_ms: 0, voices: { kick: hits(0, 10), snare: hits(4, 12),
  hat: [{ step: 0, vel: 127, off: 0 }, { step: 1, vel: 64, off: 20 }, { step: 2, vel: 127, off: 0 }, { step: 3, vel: 64, off: 20 }] } };

test('strudel text: the pattern plays where it was heard, swing and accents kept, two bars alternate', () => {
  const two = { bars: 2, anchor_ms: 0, voices: { ...PATTERN.voices, kick: hits(0, 10, 16, 18), snare: hits(4, 12, 20, 28) } };
  const code = strudelText(two, 'A Track');
  const r = musterZuEreignissen({ code, takte: 2 });
  assert.ok(r.ok, JSON.stringify(r) + code);
  const at = (s) => r.ereignisse.filter((e) => e.werte.s === s).map((e) => Math.round(e.beat * 1000) / 1000).sort((a, b) => a - b);
  assert.deepEqual(at('bd'), [0, 2.5, 4, 4.5], JSON.stringify(r.ereignisse.slice(0, 4)));
  assert.equal(r.ereignisse.filter((e) => e.werte.s === 'hh').map((e) => e.werte.velocity).some((v) => Math.abs(v - 64 / 127) < 0.01), true);
  assert.deepEqual(at('sd'), [1, 3, 5, 7]);
  assert.deepEqual(at('hh'), [0, 0.3, 0.5, 0.8], 'the second bar has no hats: it rests');
});

test('a pattern made only of euclid rows is taken: the drum pattern from audio goes into the next one', () => {
  const euclid = { noten: [], zeilen: { 36: { euklid: { treffer: 4, schritte: 16 } } } };
  const tracks = [{ mzellen: [euclid, null, null] }, { mzellen: [null, { noten: [], zeilen: { 42: {} } }, null] }];
  assert.equal(freeSlot({}, tracks, 3), 1);
  assert.equal(freeSlot({}, tracks, 1), -1);
});

test('voice tracks: only the own box of drums is a drum box; a TAKT-16 is none, its tracks past the kick hold placeholder noise', () => {
  const box = BOX_TRACKS.map((t) => ({ geraet: { art: 'intern', name: 'bk', graph: t.slice(3) } }));
  assert.deepEqual(Object.keys(voiceTracks('frei', box)), [...VOICES]);
  assert.equal(voiceTracks('takt16', Array.from({ length: 16 }, () => ({ geraet: { art: 'intern', name: 'bk', graph: 'takt-stimme' } }))), null);
  assert.equal(voiceTracks('frei', box.slice(1)), null);
  assert.equal(voiceTracks('rawline', box), null);
});

test('a deck loop that starts off the bar line names where its bar line is, so the pattern starts on the one', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-downbeat-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const datei = path.join(tmp, 'basis.f32');
  fs.writeFileSync(datei, Buffer.alloc(48000 * 120 * 8));
  const d = { folder: tmp, datei, basis_bpm: 120, quell_beat: 34.5, eins: 2, grid0: 1000, title: 'Song' };
  const at = (start) => deckPatternInput({ ...d, loop: { start, laenge: 16 } });
  assert.equal(at(18).downbeat, undefined, 'on the bar line: nothing to turn');
  assert.equal(at(19).downbeat, 3 * 24000, 'from beat 2: the next one is three beats on');
  assert.equal(at(21).downbeat, 24000, 'from beat 4');
  assert.equal(at(1).downbeat, 24000, 'before the first downbeat');
  assert.equal(at(18.25).downbeat, 3.75 * 24000, 'a loop off the beat');
  assert.equal(at(19).f0, 1000 + 19 * 24000, 'the range stays the loop');
});

test('the detector is told the bar line of the range', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-argv-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const python = path.join(tmp, 'python');                  // stands in for python: answers its own arguments
  fs.writeFileSync(python, '#!/bin/sh\necho "{\\"status\\": \\"ok\\", \\"args\\": \\"$*\\"}"\n', { mode: 0o755 });
  const input = { file: '/x.f32', f0: 5, bpm: 120, beats: 16, separate: false, cyclic: true, title: '', kind: 'deck' };
  const run = pythonPatternRun(python, tmp);
  assert.match((await run({ ...input, downbeat: 72000 }, 2)).args, /--downbeat 72000/);
  assert.doesNotMatch((await run(input, 2)).args, /--downbeat/);
});

test('the input of a deck: its loop from 4 beats on, else 8 bars from the playhead; a version with stems hands over the drums', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-pattern-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const datei = path.join(tmp, 'basis.f32');
  fs.writeFileSync(datei, Buffer.alloc(48000 * 120 * 8));   // 120 s at 120 bpm = 60 bars
  const d = { folder: tmp, datei, basis_bpm: 120, quell_beat: 34.5, eins: 2, grid0: 1000, loop: null, title: 'Song' };
  const head = deckPatternInput(d);
  assert.deepEqual([head.beats, head.f0, head.separate, head.cyclic, head.file], [32, 1000 + 34 * 24000, true, false, datei]);
  const loop = deckPatternInput({ ...d, loop: { start: 18, laenge: 16 } });
  assert.deepEqual([loop.beats, loop.f0, loop.cyclic], [16, 1000 + 18 * 24000, true]);
  const short = deckPatternInput({ ...d, loop: { start: 66, laenge: 1 } });
  assert.deepEqual([short.beats, short.f0], [32, 1000 + 66 * 24000], 'a loop under 4 beats names the bar, not the length');
  assert.equal(deckPatternInput({ ...d, quell_beat: 500 }).f0, 1000 + (2 + 4 * 51) * 24000, 'near the end: the last 8 whole bars');
  fs.mkdirSync(path.join(tmp, 'stems'));
  fs.writeFileSync(path.join(tmp, 'stems', 'drums.f32'), Buffer.alloc(8));
  fs.writeFileSync(path.join(tmp, 'fassung.json'), JSON.stringify({ analyse_quelle: 'stems' }));
  const stems = deckPatternInput(d);
  assert.deepEqual([stems.file, stems.separate], [path.join(tmp, 'stems', 'drums.f32'), false]);
});

async function setup(t) {
  const z = await liveAufbau(t);
  const bk = path.join(z.tmp, 'baukasten');
  fs.mkdirSync(bk);
  for (const g of ['drums-909', 'fx-delay-sync', 'synth-neuro']) fs.copyFileSync(new URL(`../../instruments/modular_dsp/demos/${g}.json`, import.meta.url), path.join(bk, `${g}.json`));
  const before = process.env.CYPHERDJ_BK_ORDNER;
  process.env.CYPHERDJ_BK_ORDNER = bk;
  t.after(() => { if (before === undefined) delete process.env.CYPHERDJ_BK_ORDNER; else process.env.CYPHERDJ_BK_ORDNER = before; });
  const state = { playing: false, open: false, ai: false, source: 'andreas', asked: [], pattern: PATTERN };
  const ctx = { ...z.ctx, verteile: () => {}, kiGestoppt: () => state.ai, quelle: () => state.source, async warteQuittung() { return { status: 1, grund: '' }; }, sende: () => 1 };
  const maschine = maschinenBereich(ctx, z.zugang, { deckLaeuft: () => state.playing, kanalOffen: () => state.open });
  const seq = new SeqBereich(ctx, z.zugang, { deckLaeuft: () => state.playing, kanalOffen: () => state.open });
  const area = new DrumPatternArea(ctx, z.zugang, { maschine: () => maschine, seq: () => seq, deckLaeuft: () => state.playing, kanalOffen: () => state.open,
    deckInput: (n) => ({ file: '/x', f0: 0, bpm: 174, beats: 32, separate: true, cyclic: false, title: `Deck ${n}`, kind: 'deck' }),
    run: async (input, bars) => { state.asked.push([input, bars]); return { ...state.pattern, separated: input.separate }; } });
  const call = async (d, q = 'andreas') => { try { return await area.fromAudio(d, q); } catch (e) { return alsAntwort(e, ctx); } };
  const steps = () => z.offen().verlauf.liste().length;
  const group = () => z.projekt().gruppen.find((g) => g.maschine);
  const tracks = () => z.projekt().spuren.filter((s) => s.ausgang?.id === group()?.id);
  return { ...z, state, call, steps, group, tracks };
}

test('show: the pattern and its Strudel text, nothing written', async (t) => {
  const z = await setup(t);
  const n = z.steps();
  const a = await z.call({ deck: 1 });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual(a.j.counts, { kick: 2, snare: 2, hat: 4 });
  assert.match(a.j.strudel, /^\/\/ drum pattern, 1 bar, from Deck 1\nstack\(/);
  assert.deepEqual(a.j.source, { kind: 'deck', title: 'Deck 1', bars: 8 });
  assert.equal(z.state.asked[0][1], 2, 'two bars unless said otherwise');
  assert.equal(z.steps(), n);
});

test('machine: an empty place gets a drum box with the pattern in one undo step; the next pattern goes into the next empty slot', async (t) => {
  const z = await setup(t);
  const n = z.steps();
  const a = await z.call({ deck: 1, to: 'machine', place: 3, bars: 1 });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual(a.j.written, { to: 'machine', place: 3, letter: 'C', pattern: '1' });
  assert.equal(z.steps(), n + 1, 'one undo takes the box and the pattern');
  assert.equal(z.group().maschine.typ, 'frei');
  assert.equal(z.tracks().length, VOICES.length);
  assert.equal(z.group().name, 'Deck 1', 'the box carries the name of what it was read from, as a box from the shelf carries its own');
  assert.ok(z.tracks().every((s) => s.geraet.graph === 'drums-909'));
  const cell = z.tracks()[3].mzellen[0];
  assert.equal(cell.name, 'Closed Hat');
  assert.deepEqual(cell.noten.map((x) => [x.beat, x.ton, x.vel, x.versatz]), [[0, 42, 127, undefined], [0.25, 42, 64, 20], [0.5, 42, 127, undefined], [0.75, 42, 64, 20]]);
  assert.equal(z.tracks()[2].mzellen[0], null, 'no clap, no cell');
  z.state.playing = true; z.state.open = true;   // the box is there now: writing a pattern into it starts nothing
  const b = await z.call({ deck: 1, to: 'machine', place: 3 });
  assert.equal(b.code, 200, JSON.stringify(b.j));
  assert.equal(b.j.written.pattern, '2');
  assert.equal(z.tracks()[0].mzellen[0].noten.length, 2, 'the first pattern is left alone');
  assert.equal(z.group().name, 'Deck 1', 'a box that was there keeps its name');
});

test('seq: a new deck with one pattern on drums-909, then a second pattern; an open channel keeps the added one muted', async (t) => {
  const z = await setup(t);
  const n = z.steps();
  const a = await z.call({ deck: 1, to: 'seq', place: 4 });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual(a.j.written, { to: 'seq', place: 4, letter: 'D', pattern: 'beat' });
  assert.equal(z.steps(), n + 1);
  const g = seqGruppe(z.projekt(), 4);
  const first = z.projekt().spuren.find((s) => s.ausgang?.id === g.id);
  assert.equal(first.mute, false);
  assert.equal(first.geraet.graph, 'drums-909');
  assert.equal(first.clips[0].loop_beats, 4);
  assert.equal(first.clips[0].noten.length, 8);
  assert.equal(first.clips[0].noten.filter((x) => x.versatz === 20).length, 2);
  z.state.open = true;
  const b = await z.call({ deck: 1, to: 'seq', place: 4 });
  assert.equal(b.j.written?.pattern, 'beat 2', JSON.stringify(b.j));
  assert.equal(z.projekt().spuren.find((s) => s.name === 'beat 2').mute, true);
});

test('refusals come before the long run: no drum box, a playing deck, Stop Cypher, two sources', async (t) => {
  const z = await setup(t);
  await z.call({ deck: 1, to: 'seq', place: 2 });
  z.state.asked.length = 0;
  const inUse = await z.call({ deck: 1, to: 'machine', place: 2 });
  assert.deepEqual([inUse.code, inUse.j.fehler], [409, 'platz_belegt']);
  z.state.playing = true;
  assert.equal((await z.call({ deck: 1, to: 'machine', place: 3 })).j.fehler, 'deck_laeuft');
  z.state.playing = false; z.state.ai = true;
  assert.equal((await z.call({ deck: 1, to: 'machine', place: 3 }, 'cypher')).j.fehler, 'ki_gestoppt');
  assert.equal((await z.call({ deck: 1, module: 1 })).j.fehler, 'argument_ungueltig');
  assert.equal((await z.call({ deck: 1, bars: 3 })).j.fehler, 'argument_ungueltig');
  assert.equal(z.state.asked.length, 0);
});

test('a TAKT-16 takes no drum pattern: nothing is written into it', async (t) => {
  const z = await setup(t);
  const bk = path.join(z.tmp, 'baukasten');
  fs.copyFileSync(new URL('../../instruments/modular_dsp/demos/takt-stimme.json', import.meta.url), path.join(bk, 'takt-stimme.json'));
  fs.mkdirSync(path.join(bk, 'samples'));
  fs.writeFileSync(path.join(bk, 'samples', 'amiga-rauschen.f32'), Buffer.alloc(4096 * 8));
  const made = await z.s.aendern({ rev: z.projekt().rev, label: 'takt', befehle: [{ befehl: 'maschine_neu', platz: 4, typ: 'takt16' }] }, 'andreas');
  assert.equal(made.code, 200, JSON.stringify(made.j));
  const a = await z.call({ deck: 1, to: 'machine', place: 4 });
  assert.deepEqual([a.code, a.j.fehler], [409, 'platz_belegt'], JSON.stringify(a.j));
  assert.match(a.j.text, /no drum box/);
  assert.equal(z.state.asked.length, 0);
});

test('a loop player cell: its decoded audio, its beats, separated as a loop', async (t) => {
  const z = await setup(t);
  const sha = 'b'.repeat(64);
  const audio = path.join(z.zugang.arbeitsordner(), 'audio');
  fs.mkdirSync(audio, { recursive: true });
  fs.writeFileSync(path.join(audio, `${sha}.f32`), Buffer.alloc(16 * 20000 * 8));   // 16 beats of 20000 frames = 144 bpm
  const track = playerOf(z.projekt()).tracks[0];
  const x = await z.s.aendern({ rev: z.projekt().rev, label: 'cell', befehle: [{ befehl: 'zelle_setzen', spur_id: track.id, index: 2,
    zelle: { name: 'break', farbe: 0, art: 'loop', sha256: sha, beats: 16, bpm: 144, gain_db: 0 } }] }, 'andreas');
  assert.equal(x.code, 200, JSON.stringify(x.j));
  const a = await z.call({ loop_track: 1, cell: 2 });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const [input] = z.state.asked.at(-1);
  assert.deepEqual([input.bpm, input.beats, input.separate, input.cyclic, input.title], [144, 16, true, true, 'break']);
  assert.equal((await z.call({ loop_track: 1, cell: 3 })).j.fehler, 'zelle_leer');
});

test('the detector runs with the interpreter of the moment of the call, and without a workshop a failed separation says how to set it up', async (t) => {
  const z = await setup(t);
  const script = (name, out) => { const f = path.join(z.tmp, name); fs.writeFileSync(f, `#!/bin/sh\necho '${out}'\n`, { mode: 0o755 }); return f; };
  const ok = script('workshop-python', JSON.stringify({ status: 'ok', ...PATTERN, separated: true }));
  const broken = script('system-python', JSON.stringify({ status: 'fehler', grund: 'no model libraries' }));
  let python = broken, hint = 'run  cypher-dj workshop';
  const area = new DrumPatternArea(z.ctx, z.zugang, { get python() { return python; }, cwd: z.tmp, missing: async () => hint,
    maschine: () => null, seq: () => null,
    deckInput: () => ({ file: '/x', f0: 0, bpm: 174, beats: 32, separate: true, cyclic: false, title: 'Deck 1', kind: 'deck' }) });
  const call = async () => { try { return await area.fromAudio({ deck: 1 }, 'andreas'); } catch (e) { return alsAntwort(e, z.ctx); } };
  const no = await call();
  assert.deepEqual([no.code, no.j.fehler], [409, 'workshop_missing'], JSON.stringify(no.j));
  assert.match(no.j.text, /cypher-dj workshop/);
  python = ok; hint = null;   // the workshop was set up while the page server ran
  const yes = await call();
  assert.equal(yes.code, 200, JSON.stringify(yes.j));
  assert.deepEqual(yes.j.counts, { kick: 2, snare: 2, hat: 4 });
  python = broken;
  assert.equal((await call()).j.fehler, 'argument_ungueltig', 'with a workshop the detector says itself what failed');
});

// ---------- the bass line beside the beat ----------
const BASS = [{ step: 2, len: 2, midi: 33, vel: 127 }, { step: 6, len: 1, midi: 45, vel: 90 }];
const deckPatterns = (z, place) => {
  const g = seqGruppe(z.projekt(), place);
  return z.projekt().spuren.filter((s) => s.ausgang?.id === g?.id);
};

test('seq: beside the beat a muted bass pattern on synth-neuro with the pitches that were heard; one undo takes both', async (t) => {
  const z = await setup(t);
  z.state.pattern = { ...PATTERN, bass: BASS, bass_state: 'ok' };
  const n = z.steps();
  const a = await z.call({ deck: 1, to: 'seq', place: 4 });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(z.state.asked[0][0].notes, true, 'the detector is asked for the notes');
  assert.deepEqual(a.j.written, { to: 'seq', place: 4, letter: 'D', pattern: 'beat', bass: 'bass' });
  assert.deepEqual([a.j.notes, a.j.bass_state], [{ bass: 2 }, 'ok']);
  assert.equal(z.steps(), n + 1);
  const [beat, bass] = deckPatterns(z, 4);
  assert.deepEqual([beat.name, beat.mute, bass.name, bass.mute, bass.geraet.graph], ['beat', false, 'bass', true, 'synth-neuro']);
  assert.equal(bass.clips[0].loop_beats, 4);
  assert.deepEqual(bass.clips[0].noten.map((x) => [x.beat, x.laenge, x.ton, x.vel]), [[0.5, 0.5, 33, 127], [1.5, 0.25, 45, 90]]);
  const b = await z.call({ deck: 1, to: 'seq', place: 4 });
  assert.deepEqual([b.j.written.pattern, b.j.written.bass], ['beat 2', 'bass 2']);
  await z.s.umkehr('undo', { rev: z.projekt().rev }, 'andreas');
  await z.s.umkehr('undo', { rev: z.projekt().rev }, 'andreas');
  assert.equal(seqGruppe(z.projekt(), 4), undefined, 'two undo steps for two presses');
});

test('seq: no bass is no bass pattern, and the answer says why; a bass without drums is written alone', async (t) => {
  const z = await setup(t);
  z.state.pattern = { ...PATTERN, bass: [], bass_state: 'unsure' };
  const a = await z.call({ deck: 1, to: 'seq', place: 4 });
  assert.deepEqual([a.j.written.bass, a.j.notes, a.j.bass_state], [undefined, { bass: 0 }, 'unsure']);
  assert.deepEqual(deckPatterns(z, 4).map((s) => s.name), ['beat']);
  z.state.pattern = { bars: 1, anchor_ms: 0, voices: {}, bass: BASS, bass_state: 'ok' };
  const b = await z.call({ deck: 1, to: 'seq', place: 4 });
  assert.equal(b.code, 200, JSON.stringify(b.j));
  assert.deepEqual([b.j.empty, b.j.written.pattern, b.j.written.bass], [undefined, undefined, 'bass']);
  assert.deepEqual(deckPatterns(z, 4).map((s) => [s.name, s.mute]), [['beat', false], ['bass', true]]);
});

test('seq without the instrument for the bass writes the beat as before and asks for no notes', async (t) => {
  const z = await setup(t);
  fs.rmSync(path.join(z.tmp, 'baukasten', 'synth-neuro.json'));
  z.state.pattern = { ...PATTERN };
  const a = await z.call({ deck: 1, to: 'seq', place: 4 });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual([z.state.asked[0][0].notes, a.j.notes, a.j.bass_state], [undefined, undefined, undefined]);
  assert.deepEqual(deckPatterns(z, 4).map((s) => s.name), ['beat']);
});

test('machine and show stay drums only: the detector is not asked for notes', async (t) => {
  const z = await setup(t);
  const a = await z.call({ deck: 1, to: 'machine', place: 3 });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const b = await z.call({ deck: 1 });
  assert.deepEqual(z.state.asked.map(([i]) => i.notes), [undefined, undefined]);
  assert.deepEqual([a.j.notes, b.j.notes, b.j.bass_state], [undefined, undefined, undefined]);
});

test('notes: the detector is told, with the bass stem where the version has one; the deck input finds it', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-bass-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const python = path.join(tmp, 'python');
  fs.writeFileSync(python, '#!/bin/sh\necho "{\\"status\\": \\"ok\\", \\"args\\": \\"$*\\"}"\n', { mode: 0o755 });
  const input = { file: '/x.f32', f0: 5, bpm: 120, beats: 16, separate: false, cyclic: true, title: '', kind: 'deck' };
  const run = pythonPatternRun(python, tmp);
  assert.match((await run({ ...input, notes: true, bassFile: '/b.f32' }, 2)).args, /--notes --bass-source \/b\.f32/);
  assert.doesNotMatch((await run({ ...input, bassFile: '/b.f32' }, 2)).args, /--notes|--bass-source/);
  const datei = path.join(tmp, 'basis.f32');
  fs.writeFileSync(datei, Buffer.alloc(48000 * 40 * 8));
  const d = { folder: tmp, datei, basis_bpm: 120, quell_beat: 4, eins: 0, grid0: 0, loop: null, title: 'Song' };
  fs.mkdirSync(path.join(tmp, 'stems'));
  fs.writeFileSync(path.join(tmp, 'stems', 'drums.f32'), Buffer.alloc(8));
  fs.writeFileSync(path.join(tmp, 'fassung.json'), JSON.stringify({ analyse_quelle: 'stems' }));
  assert.equal(deckPatternInput(d).bassFile, undefined, 'a quiet bass went to other: no file, no notes');
  fs.writeFileSync(path.join(tmp, 'stems', 'bass.f32'), Buffer.alloc(8));
  assert.equal(deckPatternInput(d).bassFile, path.join(tmp, 'stems', 'bass.f32'));
});

test('seq: with room for only one more Cypher Modular track the beat is written as before and the answer says there is no room for the bass', async (t) => {
  const z = await setup(t);
  z.state.pattern = { ...PATTERN };
  for (let i = 0; i < MAX_BK_SPUREN - 1; i++) assert.equal((await z.call({ deck: 1, to: 'seq', place: 3 })).code, 200);
  z.state.pattern = { ...PATTERN, bass: BASS, bass_state: 'ok' };
  const a = await z.call({ deck: 1, to: 'seq', place: 4 });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual([a.j.written.pattern, a.j.written.bass, a.j.bass_state], ['beat', undefined, 'full']);
  assert.deepEqual(deckPatterns(z, 4).map((s) => s.name), ['beat']);
});

test('without the weights of the detector (the public tree) the route refuses and nothing is read', async (t) => {
  const z = await setup(t);
  let runs = 0;
  const area = new DrumPatternArea(z.ctx, z.zugang, { weights: path.join(z.tmp, 'drum_pattern.npz'), maschine: () => null, seq: () => null,
    run: async (input) => { runs++; return { ...PATTERN, separated: input.separate }; },
    deckInput: () => ({ file: '/x', f0: 0, bpm: 174, beats: 32, separate: true, cyclic: false, title: 'Deck 1', kind: 'deck' }) });
  const call = async () => { try { return await area.fromAudio({ deck: 1 }, 'andreas'); } catch (e) { return alsAntwort(e, z.ctx); } };
  const no = await call();
  assert.deepEqual([no.code, no.j.fehler, runs], [409, 'drum_model_missing', 0], JSON.stringify(no.j));
  assert.match(no.j.text, /drum_pattern\.npz/);
  fs.writeFileSync(path.join(z.tmp, 'drum_pattern.npz'), 'x');   // the file is there: the detector runs
  assert.equal((await call()).code, 200);
  assert.equal(runs, 1);
});
