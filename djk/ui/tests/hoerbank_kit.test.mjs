// The listening-bench phrase of a drum kit (presets/hoerbank_kit.ts): every sound of the kit is played, taken from the note list
// of its graph, for factory and user presets alike.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { kitNotes, kitPhrase } from '../presets/hoerbank_kit.ts';
import { PresetVorhoerer } from '../presets/prelisten.ts';
import { PresetSpeicher } from '../presets/store.ts';
import { vorhoerSchluessel } from '../presets/prelisten_source.ts';

const DSP = path.join(import.meta.dirname, '..', '..', 'instruments', 'modular_dsp');
const DEMOS = path.join(DSP, 'demos');
const LOOPS = path.join(import.meta.dirname, '..', '..', 'starter', 'loops.json');
const graph = (name) => JSON.parse(fs.readFileSync(path.join(DEMOS, `${name}.json`), 'utf8'));
const KITS = ['drums-909', 'drums-808', 'drum-synth'];

/** Every sound but the kick is struck at least once with nothing but the kick beside it, so that it is heard by itself. */
function heard(phrase, notes) {
  for (const n of notes) {
    const own = phrase.noten.filter((x) => x.ton === n);
    assert.ok(own.length > 0, `note ${n} is not played`);
    assert.ok(n === 36 || own.some((x) => x.vel >= 80 && phrase.noten.every((y) => y === x || y.ton === 36 || y.ton === n || Math.abs(y.beat - x.beat) > 1e-6)),
      `note ${n} never stands out`);
  }
  for (const x of phrase.noten) {
    assert.ok(notes.includes(x.ton), `note ${x.ton} is no sound of the kit`);
    assert.ok(x.beat >= 0 && x.beat + x.laenge_beats <= phrase.beats + 1e-9 && x.laenge_beats > 0, JSON.stringify(x));
    assert.ok(Number.isInteger(x.vel) && x.vel >= 1 && x.vel <= 127, JSON.stringify(x));
  }
  assert.ok(phrase.takte >= 2 && phrase.takte <= 4 && phrase.beats === phrase.takte * 4);
}

test('the note list comes from the graph, as the breed program reads it', () => {
  assert.deepEqual(kitNotes(graph('drums-909')), [36, 38, 42, 46, 39, 37, 41, 45, 48, 49, 51]);
  assert.deepEqual(kitNotes(graph('drums-808')), [36, 38, 42, 46, 39, 37, 41, 45, 48, 49, 51, 35, 56, 75]);
  assert.deepEqual(kitNotes(graph('drum-synth')), [36, 37, 38, 39, 41, 42, 46, 49]);
  assert.equal(kitNotes(graph('kick-synth')), null);   // one sound: no kit
  assert.equal(kitNotes(graph('synth-phoenix')), null);
  assert.equal(kitNotes(null), null);
});

test('the phrase of each shipped kit plays every sound, on a groove with a backbeat and a fill at the end', () => {
  for (const name of KITS) {
    const notes = kitNotes(graph(name)), phrase = kitPhrase(notes);
    heard(phrase, notes);
    const at = (beat) => phrase.noten.filter((x) => Math.abs(x.beat - beat) < 1e-6).map((x) => x.ton);
    for (const beat of [0, 1, 2, 3, 4, 8, 12]) assert.ok(at(beat).includes(36), `${name}: kick on beat ${beat}`);
    for (const beat of [1, 3]) assert.ok(at(beat).includes(38), `${name}: snare on beat ${beat}`);
    assert.ok(phrase.noten.some((x) => x.ton === 41 && x.beat >= 14), `${name}: the fill at the end`);
  }
});

test('a new kit with its own pad notes is heard without a change here', () => {
  for (const notes of [[60, 61, 62], Array.from({ length: 16 }, (_, i) => 60 + i), [36, 38, 42, 70, 71], [42, 46, 56]]) {
    heard(kitPhrase(notes), notes);
  }
});

test('the phrase id follows the notes it plays', () => {
  const a = kitPhrase([36, 38, 42]);
  assert.match(a.loop, /^hb-kit-[0-9a-f]{12}$/);
  assert.equal(kitPhrase([36, 38, 42]).loop, a.loop);
  assert.notEqual(kitPhrase([36, 38, 42, 46]).loop, a.loop);
});

function bench(t, meter = { lufs_i: -18, true_peak_dbtp: -6 }) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-kit-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const speicher = new PresetSpeicher({ nutzer: path.join(d, 'nutzer') });
  const calls = [];
  const render = async (a) => {
    calls.push(a);
    const frames = 48_000, data = Buffer.alloc(frames * 8);
    for (let i = 0; i < frames; i++) { const x = 0.3 * Math.sin(i / 30); data.writeFloatLE(x, i * 8); data.writeFloatLE(x, i * 8 + 4); }
    const h = Buffer.alloc(44);
    h.write('RIFF', 0, 'latin1'); h.writeUInt32LE(36 + data.length, 4); h.write('WAVEfmt ', 8, 'latin1'); h.writeUInt32LE(16, 16);
    h.writeUInt16LE(3, 20); h.writeUInt16LE(2, 22); h.writeUInt32LE(48000, 24); h.writeUInt32LE(48000 * 8, 28); h.writeUInt16LE(8, 32); h.writeUInt16LE(32, 34);
    h.write('data', 36, 'latin1'); h.writeUInt32LE(data.length, 40);
    fs.writeFileSync(a.ziel, Buffer.concat([h, data]));
    return { datei: a.ziel, frames, spitze_db: -10, rms_db: -13 };
  };
  const v = new PresetVorhoerer({ speicher, cacheOrdner: path.join(d, 'cache'), loopsDatei: LOOPS, starterWavOrdner: path.join(d, 'wav'), graphenOrdner: DEMOS,
    kitOrdner: path.join(d, 'kits'), render, messe: async () => ({ ...meter, loudness_fehler: null }), ffmpeg: ['false'] });   // no limiter can run here
  const played = () => calls.at(-1).projekt.spuren[0].clips[0].noten.map((n) => n.ton);
  return { v, speicher, calls, played };
}

test('the bench renders the kit phrase for factory and user drum presets; the short library preview keeps its two bars', async (t) => {
  const { v, speicher, calls, played } = bench(t);
  const user = speicher.speichere({ name: 'My Kit', geraet: 'baukasten', graph: 'drum-synth', werte: { knob1: 0.4 },
    beschreibung: { art: 'drums', unterart: 'kit', charakter: ['warm'], genre: ['techno'], einsatz: ['drop'], energie: 3, text: 'A kit of my own.' } });
  assert.ok(user);
  for (const [id, name] of [['werk:baukasten/drums-909-goa', 'drums-909'], ['werk:baukasten/drums-808-classic-808', 'drums-808'], ['nutzer:baukasten/my-kit', 'drum-synth']]) {
    const r = await v.vorhoer(id, { bank: true });
    assert.equal(r.takte, 4, id);
    assert.deepEqual([...new Set(played())].sort(), [...kitNotes(graph(name))].sort(), id);
    assert.equal(calls.at(-1).bisBeat, 16);
    const short = await v.vorhoer(id);
    assert.notEqual(short.schluessel, r.schluessel);
    assert.deepEqual([...new Set(played())].sort(), [36, 39, 42], `${id}: the library preview is as before`);
    assert.equal(calls.at(-1).bisBeat, 8);
  }
});

test('the bench never limits a kit: a peaky one is turned up to the true peak ceiling and stays quieter than the target', async (t) => {
  const { v } = bench(t, { lufs_i: -26, true_peak_dbtp: -5 });
  const r = await v.vorhoer('werk:baukasten/drums-909-goa', { bank: true });
  assert.equal(r.lufs_i, -22.02);
  assert.equal(r.true_peak_dbtp, -1.02);
});

test('a kit preview that an earlier bench limited is not played again: its cache key says linear', () => {
  const preset = { geraet: 'baukasten', graph: 'drum-synth', werte: { knob1: 0.4 } };
  const old = { loop: 'hb-kit-0', modus: 'bank' };
  assert.notEqual(vorhoerSchluessel(preset, { ...old, linear: true }, null), vorhoerSchluessel(preset, old, null));
});
