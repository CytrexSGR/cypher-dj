// SFZ import and export on files: an .sfz in a sample root becomes a zone instrument (pack, graph, panel, store entry), a zone instrument becomes an .sfz with
// WAV files next to it, and import(export(x)) equals x. Small generated WAVs in temp folders; every folder (roots, store, graph folder) is injected.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { sinusWav } from './support/sinus_wav.mjs';
import { wavMitSchleife } from './support/schleifen_files.mjs';
import { baueInstrument, instrumentGraph, instrumentLauf, liesInstrument } from '../sampler/instrument.ts';
import { importiereSfz, exportiereSfz } from '../sampler/sfz_instrument.ts';
import { baukastenRender, fehlt } from './support/render_example.mjs';
import { lufsFenster, packLautheit, ZIEL_LUFS } from '../sampler/loudness.ts';

function aufbau(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'smp-sfz-'));
  const o = { ordner: path.join(root, 'sampler'), bk: path.join(root, 'bk') };
  const lib = path.join(root, 'lib');
  fs.mkdirSync(o.ordner); fs.mkdirSync(o.bk); fs.mkdirSync(lib);
  fs.writeFileSync(path.join(o.ordner, 'wurzeln.json'), JSON.stringify([{ name: 'Lib', pfad: lib }]));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return { root, o, lib };
}
const schreibe = (lib, rel, text) => { fs.mkdirSync(path.dirname(path.join(lib, rel)), { recursive: true }); fs.writeFileSync(path.join(lib, rel), text); };
const sinus = (lib, rel, hz, sekunden = 0.5, rate = 48000) => sinusWav(path.join(lib, rel), { hz, sekunden, rate, kanaele: 1 });
const packVon = (i, o) => { const b = fs.readFileSync(path.join(o.bk, 'samples', `ins-${i.id}.f32`)); return new Float32Array(b.buffer, b.byteOffset, b.length / 4); };
const r6 = (x) => Math.round(x * 1e6) / 1e6;
/** What an instrument plays, independent of where its samples sit in the pack: per zone the length, root, ranges, level, pan, loop relative to the zone, kind, label, take and a hash of the audio. */
const kanon = (i, o) => {
  const f = packVon(i, o);
  return {
    huelle: i.huelle ?? null,
    zonen: i.zonen.map((z) => ({ len: z.b - z.a, grund: r6(z.grund), lo: z.lo, hi: z.hi, vlo: z.vlo, vhi: z.vhi, gain_db: r6(z.gain_db), pan: r6(z.pan),
      loop: z.loop ? [z.loop[0] - z.a, z.loop[1] - z.a] : null, art: z.art ?? 'attack', lage: z.lage ?? null, rr: z.rr ?? null,
      audio: crypto.createHash('sha256').update(Buffer.from(f.buffer, f.byteOffset + z.a * 8, (z.b - z.a) * 8)).digest('hex') })),
  };
};

test('import: Windows paths, default_path, case-insensitive names, rate scaling, ranges, tuning, level and pan', async (t) => {
  const z = aufbau(t);
  sinus(z.lib, 'Piano/SAMPLES/Low/C3.WAV', 220, 0.5, 44100);   // 22050 frames at 44.1 kHz = 24000 at 48 kHz
  sinus(z.lib, 'Piano/SAMPLES/Low/E3.wav', 330, 0.5);
  sinus(z.lib, 'Piano/SAMPLES/G3.wav', 392, 0.25);
  schreibe(z.lib, 'Piano/piano.sfz', `<control> default_path=samples\\low\\
<global> volume=-2
<group> lovel=1 hivel=127
<region> sample=c3.wav lokey=c2 hikey=d3 pitch_keycenter=c3 pan=-100
<region> sample=E3.wav lokey=d#3 hikey=f3 pitch_keycenter=e3 tune=-20 volume=-6
<region> sample=..\\G3.wav key=g3
`);
  const g = await importiereSfz({ wurzel: 'Lib', datei: 'Piano/piano.sfz' }, z.o);
  const i = g.instrument;
  assert.equal(i.name, 'piano');
  assert.equal(i.zonen.length, 3);
  // one uniform loudness offset sits on top of the file's volumes (-2, -6, -2 dB): the differences between the zones stay
  const versatz = i.zonen[0].gain_db + 2;
  assert.deepEqual(i.zonen.map((x) => [x.lo, x.hi, x.vlo, x.vhi, x.grund, r6(x.gain_db - versatz), x.pan]), [
    [36, 50, 1, 127, 48, -2, -1], [51, 53, 1, 127, 52.2, -6, 0], [55, 55, 1, 127, 55, -2, 0]]);
  assert.deepEqual(i.zonen.map((x) => x.b - x.a), [24000, 24000, 12000], 'frames at 48 kHz, nothing trimmed');
  assert.deepEqual(i.zonen.map((x) => x.datei), ['Piano/SAMPLES/Low/C3.WAV', 'Piano/SAMPLES/Low/E3.wav', 'Piano/SAMPLES/G3.wav']);
  assert.equal(i.frames, 60000);
  assert.deepEqual(i.quelle, { wurzel: 'Lib', ordner: 'Piano' });
  assert.deepEqual(g.ignoriert, []);
  assert.equal(fs.statSync(path.join(z.o.bk, 'samples', `ins-${i.id}.f32`)).size, 60000 * 8);
  assert.deepEqual(liesInstrument(i.id, z.o), JSON.parse(JSON.stringify(i)));
  assert.ok(fs.existsSync(path.join(z.o.bk, `ins-${i.id}.json`)) && fs.existsSync(path.join(z.o.bk, 'panels', `ins-${i.id}.json`)));
  assert.equal(instrumentLauf().laeuft, false);
});

test('import: two regions of one file share it in the pack; offset and end cut zones out of it', async (t) => {
  const z = aufbau(t);
  sinus(z.lib, 'k/long.wav', 300, 1, 48000);
  schreibe(z.lib, 'k/k.sfz', '<region> sample=long.wav key=40 offset=0 end=23999\n<region> sample=long.wav key=41 offset=24000 end=47999\n<region> sample=long.wav key=42\n');
  const i = (await importiereSfz({ wurzel: 'Lib', datei: 'k/k.sfz' }, z.o)).instrument;
  assert.equal(i.frames, 48000);
  assert.deepEqual(i.zonen.map((x) => [x.a, x.b]), [[0, 24000], [24000, 48000], [0, 48000]]);
});

test('import: loop modes, loop points scaled to 48 kHz, and the loop points of the file when the region names none', async (t) => {
  const z = aufbau(t);
  wavMitSchleife(path.join(z.lib, 'l/a.wav'), { rate: 24000, frames: 12000, hz: 200, schleifen: [[3000, 8999]] });   // 24 kHz: all frames double
  wavMitSchleife(path.join(z.lib, 'l/b.wav'), { rate: 48000, frames: 12000, hz: 210, schleifen: [[1000, 5999]] });
  wavMitSchleife(path.join(z.lib, 'l/c.wav'), { rate: 48000, frames: 12000, hz: 220, schleifen: null });
  schreibe(z.lib, 'l/l.sfz', `<group> lokey=0 hikey=127
<region> sample=a.wav key=40 loop_mode=loop_sustain loop_start=1000 loop_end=5999
<region> sample=a.wav key=41 loop_mode=loop_continuous
<region> sample=b.wav key=42 loop_mode=no_loop
<region> sample=b.wav key=43
<region> sample=b.wav key=44 loop_mode=one_shot
<region> sample=c.wav key=45 loop_mode=loop_continuous
<region> sample=b.wav key=46 loop_mode=loop_continuous loop_start=11000 loop_end=30000
`);
  const g = await importiereSfz({ wurzel: 'Lib', datei: 'l/l.sfz' }, z.o);
  const rel = g.instrument.zonen.map((x) => x.loop ? [x.loop[0] - x.a, x.loop[1] - x.a] : null);
  assert.deepEqual(rel, [[2000, 12000], [6000, 18000], null, [1000, 6000], null, null, null]);
  // a is 24 kHz = 24000 frames at 48 kHz; the end frame 5999 is inclusive, so the exclusive end is 6000 (x2 = 12000)
  assert.ok(g.hinweise.some((h) => /loop/i.test(h)), g.hinweise.join('|'));   // c.wav: loop_continuous without any loop points; the last one is outside its zone
});

test('import: trigger=release becomes a release zone; seq_position becomes the take', async (t) => {
  const z = aufbau(t);
  for (const n of ['a', 'b', 'c', 'r']) sinus(z.lib, `r/${n}.wav`, 250);
  schreibe(z.lib, 'r/r.sfz', `<group> key=60
<region> sample=a.wav seq_length=2 seq_position=1 group_label=mf
<region> sample=b.wav seq_length=2 seq_position=2 group_label=mf
<region> sample=c.wav key=62
<region> sample=r.wav key=60 trigger=release
`);
  const i = (await importiereSfz({ wurzel: 'Lib', datei: 'r/r.sfz' }, z.o)).instrument;
  assert.deepEqual(i.zonen.map((x) => [x.art, x.rr, x.lage]), [[undefined, 1, 'mf'], [undefined, 2, 'mf'], [undefined, undefined, undefined], ['release', undefined, undefined]]);
  assert.equal(i.zonen[3].loop, undefined);
});

test('import: ignored opcodes come back with counts; regions that were left out do not count', async (t) => {
  const z = aufbau(t);
  sinus(z.lib, 'i/a.wav', 250);
  schreibe(z.lib, 'i/i.sfz', `<global> cutoff=1000 fil_type=lpf_2p
<curve> curve_index=1
<region> sample=a.wav key=60 lfo01_freq=2
<region> sample=a.wav key=61
<region> sample=missing.wav key=62 lfo01_freq=3
`);
  const g = await importiereSfz({ wurzel: 'Lib', datei: 'i/i.sfz' }, z.o);
  assert.deepEqual(Object.fromEntries(g.ignoriert.map((x) => [x.opcode, x.anzahl])), { cutoff: 2, fil_type: 2, lfo01_freq: 1, '<curve>': 1 });
  assert.deepEqual(g.uebersprungen, [{ grund: 'missing_file', anzahl: 1, beispiele: ['missing.wav'] }]);
});

test('import: a sample that is not in the root is left out (not read), all samples missing is kein_instrument', async (t) => {
  const z = aufbau(t);
  sinus(z.lib, 'a/ok.wav', 250);
  fs.writeFileSync(path.join(z.root, 'secret.wav'), fs.readFileSync(path.join(z.lib, 'a/ok.wav')));
  schreibe(z.lib, 'a/a.sfz', `<region> sample=ok.wav key=60\n<region> sample=../../secret.wav key=61\n<region> sample=${path.join(z.root, 'secret.wav')} key=62\n<region> sample=C:\\Samples\\x.wav key=63\n`);
  const g = await importiereSfz({ wurzel: 'Lib', datei: 'a/a.sfz' }, z.o);
  assert.equal(g.instrument.zonen.length, 1);
  assert.equal(g.uebersprungen[0].grund, 'missing_file');
  assert.equal(g.uebersprungen[0].anzahl, 3);
  schreibe(z.lib, 'a/none.sfz', '<region> sample=nope.wav key=60\n');
  await assert.rejects(importiereSfz({ wurzel: 'Lib', datei: 'a/none.sfz' }, z.o), (e) => e.grund === 'kein_instrument' && e.code === 422 && /nope\.wav/.test(e.text));
  await assert.rejects(importiereSfz({ wurzel: 'Lib', datei: 'a/ok.wav' }, z.o), (e) => e.grund === 'argument_ungueltig');
  await assert.rejects(importiereSfz({ wurzel: 'Lib', datei: 'a/nothere.sfz' }, z.o), (e) => e.grund === 'quelle_unbekannt');
  await assert.rejects(importiereSfz({ wurzel: 'Nix', datei: 'a/a.sfz' }, z.o), (e) => e.grund === 'quelle_unbekannt');
  assert.equal(fs.existsSync(path.join(z.o.ordner, 'instrumente')) && fs.readdirSync(path.join(z.o.ordner, 'instrumente')).length > 1, false, 'failed imports left nothing behind');
});

test('import: #include of a file next to the sfz and #define', async (t) => {
  const z = aufbau(t);
  sinus(z.lib, 'd/s/a.wav', 250);
  schreibe(z.lib, 'd/main.sfz', '#define $KEY 50\n<group>\n#include "Regions.sfz"\n');
  schreibe(z.lib, 'd/regions.sfz', '<region> sample=s/a.wav key=$KEY\n');
  const i = (await importiereSfz({ wurzel: 'Lib', datei: 'd/main.sfz' }, z.o)).instrument;
  assert.deepEqual(i.zonen.map((x) => [x.lo, x.hi]), [[50, 50]]);
});

test('import: the envelope of the regions sets the start values of the envelope knobs', async (t) => {
  const z = aufbau(t);
  sinus(z.lib, 'e/a.wav', 250);
  schreibe(z.lib, 'e/e.sfz', '<global> ampeg_attack=0.01 ampeg_decay=0.2 ampeg_sustain=70 ampeg_release=0.5\n<region> sample=a.wav key=60\n<region> sample=a.wav key=61 ampeg_release=1.5\n<region> sample=a.wav key=62\n');
  const g = await importiereSfz({ wurzel: 'Lib', datei: 'e/e.sfz' }, z.o);
  assert.deepEqual(g.instrument.huelle, { attack_ms: 10, decay_ms: 200, sustain: 0.7, release_ms: 500 });
  assert.ok(g.hinweise.some((h) => /ampeg_release/.test(h)), 'a release that differs between regions is said');
  const kn = Object.fromEntries(instrumentGraph(g.instrument).knoten.filter((k) => k.art === 'regler').map((k) => [k.id, k.vorgabe]));
  assert.ok(Math.abs(0.5 * 4000 ** kn.atk - 10) < 0.1, `attack knob ${kn.atk}`);
  assert.ok(Math.abs(1 * 4000 ** kn.dec - 200) < 2, `decay knob ${kn.dec}`);
  assert.equal(kn.sus, 0.7);
  assert.ok(Math.abs(8000 ** kn.rel - 500) < 5, `release knob ${kn.rel}`);
});

test('import: regions that overlap without round robin are layers in SFZ and one-of in this engine: said', async (t) => {
  const z = aufbau(t);
  sinus(z.lib, 'o/a.wav', 250);
  schreibe(z.lib, 'o/o.sfz', '<region> sample=a.wav lokey=40 hikey=60\n<region> sample=a.wav lokey=50 hikey=70\n<region> sample=a.wav key=100\n');
  const g = await importiereSfz({ wurzel: 'Lib', datei: 'o/o.sfz' }, z.o);
  assert.ok(g.hinweise.some((h) => /2 regions overlap/.test(h)), g.hinweise.join('|'));
});

test('import: more regions than the engine holds is refused as zu_viele_zonen', async (t) => {
  const z = aufbau(t);
  sinus(z.lib, 'z/a.wav', 250);
  schreibe(z.lib, 'z/z.sfz', Array.from({ length: 5 }, (_, k) => `<region> sample=a.wav key=${k}\n`).join(''));
  await assert.rejects(importiereSfz({ wurzel: 'Lib', datei: 'z/z.sfz' }, { ...z.o, zonenMax: 4 }), (e) => e.grund === 'zu_viele_zonen' && e.code === 422);
});

// ---- export and the round trip ----

test('export: an .sfz and WAV files next to it, relative paths, refused when the target exists', async (t) => {
  const z = aufbau(t);
  for (const n of ['C', 'E', 'G']) sinus(z.lib, `src/Pia ${n}3 p.wav`, 262);
  const i = (await baueInstrument({ wurzel: 'Lib', ordner: 'src', name: 'My: Piano' }, z.o)).instrument;
  const e = await exportiereSfz({ id: i.id, wurzel: 'Lib', ordner: 'out/piano' }, z.o);
  assert.equal(e.sfz, 'out/piano/My_ Piano.sfz');
  assert.equal(e.samples, 3);
  const text = fs.readFileSync(path.join(z.lib, e.sfz), 'utf8');
  const samples = [...text.matchAll(/sample=(\S+)/g)].map((m) => m[1]);
  assert.equal(samples.length, 3);
  for (const s of samples) { assert.match(s, /^Samples\/[^/]+\.wav$/); assert.ok(fs.existsSync(path.join(z.lib, 'out/piano', s)), s); }
  await assert.rejects(exportiereSfz({ id: i.id, wurzel: 'Lib', ordner: 'out/piano' }, z.o), (er) => er.grund === 'ziel_vorhanden' && er.code === 409);
  await assert.rejects(exportiereSfz({ id: i.id, wurzel: 'Lib', ordner: '../x' }, z.o), (er) => er.grund === 'argument_ungueltig' || er.grund === 'quelle_unbekannt');
  await assert.rejects(exportiereSfz({ id: 'nix-0000', wurzel: 'Lib', ordner: 'o2' }, z.o), (er) => er.grund === 'instrument_unbekannt' && er.code === 404);
});

test('round trip: a folder instrument with layers, takes, loops and release samples, exported and imported again, equals itself', async (t) => {
  const z = aufbau(t);
  const HZ = { C: 261.6256, E: 329.6276, G: 391.9954 };
  for (const n of ['C', 'E', 'G']) {
    wavMitSchleife(path.join(z.lib, 'Horn/Sus', `Hrn ${n}3 p.wav`), { rate: 44100, frames: 44100, hz: HZ[n], stille: 441, schleifen: n === 'G' ? null : [[20000, 30000]] });
    sinusWav(path.join(z.lib, 'Horn/Sus', `Hrn ${n}3 f rr1.wav`), { hz: HZ[n], sekunden: 0.7, rate: 48000, kanaele: 1 });
    sinusWav(path.join(z.lib, 'Horn/Sus', `Hrn ${n}3 f rr2.wav`), { hz: HZ[n] * 1.01, sekunden: 0.8, rate: 48000, kanaele: 1 });
    sinusWav(path.join(z.lib, 'Horn/Rel', `Hrn ${n}3 rel.wav`), { hz: HZ[n], sekunden: 0.3, rate: 48000, kanaele: 1 });
  }
  const x = (await baueInstrument({ wurzel: 'Lib', ordner: 'Horn/Sus', name: 'Horn' }, z.o)).instrument;
  assert.ok(x.zonen.some((q) => q.loop) && x.zonen.some((q) => q.art === 'release') && x.zonen.some((q) => q.rr === 2) && x.zonen.some((q) => q.lage === 'p'));
  const e = await exportiereSfz({ id: x.id, wurzel: 'Lib', ordner: 'exp' }, z.o);
  const y = (await importiereSfz({ wurzel: 'Lib', datei: e.sfz }, z.o)).instrument;
  assert.equal(y.name, 'Horn');
  assert.deepEqual(kanon(y, z.o), kanon(x, z.o));
  assert.equal(y.frames, x.frames, 'the pack of the import holds the same frames');
  // and once more: the second export of the imported instrument is the same text
  const e2 = await exportiereSfz({ id: y.id, wurzel: 'Lib', ordner: 'exp2' }, z.o);
  assert.equal(fs.readFileSync(path.join(z.lib, e2.sfz), 'utf8'), fs.readFileSync(path.join(z.lib, e.sfz), 'utf8'));
});

test('round trip: an SFZ import with tuning, level, pan, envelope, a loop and a release zone, exported and imported again, equals itself', async (t) => {
  const z = aufbau(t);
  wavMitSchleife(path.join(z.lib, 's/a.wav'), { rate: 48000, frames: 20000, hz: 300, schleifen: null });
  sinus(z.lib, 's/b.wav', 400, 0.4, 44100);
  sinus(z.lib, 's/r.wav', 500, 0.2);
  schreibe(z.lib, 's/s.sfz', `<global> ampeg_attack=0.02 ampeg_release=0.8 ampeg_sustain=55
<region> sample=a.wav lokey=0 hikey=59 pitch_keycenter=48 tune=-37 volume=-3.25 pan=33 loop_mode=loop_sustain loop_start=2000 loop_end=15000 group_label=soft
<region> sample=b.wav lokey=60 hikey=127 pitch_keycenter=72 transpose=1 offset=1000 lovel=1 hivel=63
<region> sample=b.wav lokey=60 hikey=127 pitch_keycenter=72 lovel=64 hivel=127 volume=2
<region> sample=r.wav lokey=0 hikey=127 trigger=release volume=-9
`);
  const x = (await importiereSfz({ wurzel: 'Lib', datei: 's/s.sfz' }, z.o)).instrument;
  assert.equal(x.zonen[0].grund, 48.37);
  const e = await exportiereSfz({ id: x.id, wurzel: 'Lib', ordner: 'back' }, z.o);
  const y = (await importiereSfz({ wurzel: 'Lib', datei: e.sfz }, z.o)).instrument;
  assert.deepEqual(kanon(y, z.o), kanon(x, z.o));
  assert.deepEqual(y.huelle, { attack_ms: 20, release_ms: 800, sustain: 0.55 });
});

test('round trip: the cross-fade values are written as cypherdj_* opcodes and read back; a caller\'s values win; an instrument without them writes none', async (t) => {
  const z = aufbau(t);
  for (const [n, hz] of [['C3', 261.63], ['E3', 329.63], ['G3', 392]]) sinus(z.lib, `P/Pno ${n}.wav`, hz, 0.4);
  const x = (await baueInstrument({ wurzel: 'Lib', ordner: 'P', name: 'Pno', blenden: { taste_blende: 4, vel_blende: 12, frei_halte: 1.5 } }, z.o)).instrument;
  const e = await exportiereSfz({ id: x.id, wurzel: 'Lib', ordner: 'b1' }, z.o);
  const text = fs.readFileSync(path.join(z.lib, e.sfz), 'utf8');
  assert.match(text, /^cypherdj_taste_blende=4$/m);
  assert.match(text, /^cypherdj_vel_blende=12$/m);
  assert.match(text, /^cypherdj_frei_halte=1\.5$/m);
  const g = await importiereSfz({ wurzel: 'Lib', datei: e.sfz }, z.o);
  assert.deepEqual(g.instrument.blenden, { taste_blende: 4, vel_blende: 12, frei_halte: 1.5 });
  assert.ok(!g.ignoriert.some((q) => q.opcode.startsWith('cypherdj_')), 'the opcodes are read, not ignored');
  const e2 = await exportiereSfz({ id: g.instrument.id, wurzel: 'Lib', ordner: 'b2' }, z.o);
  assert.equal(fs.readFileSync(path.join(z.lib, e2.sfz), 'utf8'), text, 'second export is the same text');
  const h = (await importiereSfz({ wurzel: 'Lib', datei: e.sfz, blenden: { taste_blende: 2, vel_blende: 0, frei_halte: 0 } }, z.o)).instrument;
  assert.deepEqual(h.blenden, { taste_blende: 2, vel_blende: 0, frei_halte: 0 });
  const ohne = (await baueInstrument({ wurzel: 'Lib', ordner: 'P', name: 'Pno2' }, z.o)).instrument;
  const e3 = await exportiereSfz({ id: ohne.id, wurzel: 'Lib', ordner: 'b3' }, z.o);
  assert.ok(!/cypherdj_/.test(fs.readFileSync(path.join(z.lib, e3.sfz), 'utf8')));
  assert.equal((await importiereSfz({ wurzel: 'Lib', datei: e3.sfz }, z.o)).instrument.blenden, undefined);
});

// ---- the engine ----

const RENDER = baukastenRender();

/** Positive-going zero crossings per second of a 16 bit stereo 48 kHz WAV between two times (left channel). */
function frequenz(wav, von, bis) {
  const daten = wav.subarray(44);
  const links = (k) => daten.readInt16LE(k * 4);
  let n = 0, erste = -1, letzte = -1;
  for (let k = Math.floor(von * 48000) + 1; k < Math.floor(bis * 48000); k++) if (links(k - 1) < 0 && links(k) >= 0) { n++; if (erste < 0) erste = k; letzte = k; }
  return n > 1 ? (n - 1) * 48000 / (letzte - erste) : 0;
}

test('engine: an imported SFZ instrument plays the zone of each key at its own pitch in the offline render', { skip: fs.existsSync(RENDER) ? false : fehlt(RENDER) }, async (t) => {
  const z = aufbau(t);
  // the zone of each of the four keys of the render (A2 = 45, C#3 = 49, E3 = 52, A3 = 57) holds a sine of its own pitch and plays it as recorded (root = key)
  const hz = { 45: 300, 49: 500, 52: 700, 57: 1100 };
  for (const [k, f] of Object.entries(hz)) sinus(z.lib, `x/s${k}.wav`, f, 1);
  const reichweite = { 45: [0, 47], 49: [48, 50], 52: [51, 54], 57: [55, 127] };
  schreibe(z.lib, 'x/x.sfz', Object.keys(hz).map((k) => `<region> sample=s${k}.wav lokey=${reichweite[k][0]} hikey=${reichweite[k][1]} pitch_keycenter=${k}\n`).join(''));
  const i = (await importiereSfz({ wurzel: 'Lib', datei: 'x/x.sfz' }, z.o)).instrument;
  const graph = path.join(z.root, 'g.json'), aus = path.join(z.root, 'aus.wav');
  fs.writeFileSync(graph, JSON.stringify(instrumentGraph(i)));
  const r = spawnSync(RENDER, [graph, aus, '--wurzel', path.join(z.o.bk, 'samples')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const wav = fs.readFileSync(aus);
  Object.values(hz).forEach((f, n) => {
    const gemessen = frequenz(wav, n * 0.5 + 0.1, n * 0.5 + 0.45);
    assert.ok(Math.abs(gemessen - f) / f < 0.02, `note ${n}: ${gemessen} Hz, expected ${f}`);
  });
});

// ---- loudness (instrument loudness plan, task 6) ----

test('loudness: an SFZ of a quiet and one of a loud sine both land at the target, the volumes of the regions keep their differences', async (t) => {
  const z = aufbau(t);
  for (const [ordner, pegel] of [['leise', 0.02], ['laut', 0.8]]) {
    for (const [n, hz] of [['C3', 261.6256], ['C4', 523.2511]]) sinusWav(path.join(z.lib, `${ordner}/${n}.wav`), { hz, sekunden: 2.2, rate: 48000, kanaele: 1, pegel });
    schreibe(z.lib, `${ordner}/${ordner}.sfz`, '<region> sample=C3.wav lokey=0 hikey=65 pitch_keycenter=60 volume=-3\n<region> sample=C4.wav lokey=66 hikey=127 pitch_keycenter=72\n');
  }
  for (const [ordner, pegel] of [['leise', 0.02], ['laut', 0.8]]) {
    const i = (await importiereSfz({ wurzel: 'Lib', datei: `${ordner}/${ordner}.sfz` }, z.o)).instrument;
    assert.equal(r6(i.zonen[1].gain_db - i.zonen[0].gain_db), 3, 'the volume of the first region is 3 dB below the second, as in the file');
    // the phrase rendered by hand from the known sines: note 60 plays the first zone, note 72 the second, each at its level, velocity 100 (curve 0.5 + 0.5 * 100/127), centre pan
    const leistung = ([hz, gdb]) => {
      const amp = pegel * 10 ** (gdb / 20) * (0.5 + 0.5 * 100 / 127);
      const x = Float32Array.from({ length: 96000 }, (_, k) => amp * Math.sin(2 * Math.PI * hz * k / 48000));
      return 10 ** ((lufsFenster(x, x, 0, 96000) + 0.691) / 10);
    };
    const l = -0.691 + 10 * Math.log10((leistung([261.6256, i.zonen[0].gain_db]) + leistung([523.2511, i.zonen[1].gain_db])) / 2);
    // the chord bound (eight notes at velocity 127 in phase, <= -3 dBFS) caps a sine pack at the target or just below it
    const akkord = 20 * Math.log10(8 * pegel * 10 ** (Math.max(...i.zonen.map((x) => x.gain_db)) / 20));
    assert.ok(l <= ZIEL_LUFS + 0.5 && (Math.abs(l - ZIEL_LUFS) <= 0.5 || Math.abs(akkord + 3) < 0.01), `${ordner}: ${l.toFixed(2)} LUFS, chord ${akkord.toFixed(2)} dBFS`);
    assert.ok(Math.abs(packLautheit(i.zonen, (a, b) => packVon(i, z.o).subarray(a * 2, b * 2)) - l) <= 0.1, 'the measure of the page server agrees with the hand render');
  }
});
