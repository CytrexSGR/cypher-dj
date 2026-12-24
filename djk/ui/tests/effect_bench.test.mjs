// Effects on the listening bench: which material a preset is judged on, the two-sided preview (dry and through the effect, equally loud, in one
// file), drafts of the plugin effects, and the dry/wet switch of the bench and its previewer. The renderer and the loudness meter are fakes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { materialFor, MATERIALS, LOOP_FRAMES, GUARD_FRAMES, EFFECT_BEATS } from '../presets/effect_preview.ts';
import { PresetVorhoerer } from '../presets/prelisten.ts';
import { PresetSpeicher } from '../presets/store.ts';
import { EntwurfLager } from '../presets/hoerbank_entwuerfe.ts';
import { Hoerbank, HoerbankFehler } from '../presets/hoerbank.ts';
import { HoerbankUrteile } from '../presets/hoerbank_urteile.ts';
import { Vorhoeren } from '../prelisten.ts';
import { ausgangAttrappe, rendererAttrappe, DEMO_GRAPHEN } from './support/hoerbank_attrappen.mjs';

const DJK = path.join(import.meta.dirname, '..', '..');
const LOOPS = path.join(DJK, 'starter', 'loops.json');
const L = LOOP_FRAMES, G = GUARD_FRAMES;
const db = (x) => 20 * Math.log10(x);
const description = (art, unterart, text = 'An effect test sound.') => ({ art, unterart, charakter: ['warm'], genre: ['techno'], einsatz: ['drop'], energie: 3, text });
const EQ = description('eq', 'tonal'), KOMP = description('compressor', 'channel'), SAETT = description('saturation', 'tape');

// ---- float WAV helpers ----------------------------------------------------------------------------------------------------------
function writeWav(file, mono) {   // the same samples on both channels
  const data = Buffer.alloc(mono.length * 8);
  for (let i = 0; i < mono.length; i++) { data.writeFloatLE(mono[i], i * 8); data.writeFloatLE(mono[i], i * 8 + 4); }
  const k = Buffer.alloc(44);
  k.write('RIFF', 0, 'latin1'); k.writeUInt32LE(36 + data.length, 4); k.write('WAVEfmt ', 8, 'latin1'); k.writeUInt32LE(16, 16);
  k.writeUInt16LE(3, 20); k.writeUInt16LE(2, 22); k.writeUInt32LE(48000, 24); k.writeUInt32LE(48000 * 8, 28); k.writeUInt16LE(8, 32); k.writeUInt16LE(32, 34);
  k.write('data', 36, 'latin1'); k.writeUInt32LE(data.length, 40);
  fs.writeFileSync(file, Buffer.concat([k, data]));
}
function readWav(file) {
  const b = fs.readFileSync(file), n = (b.length - 44) / 8, x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = b.readFloatLE(44 + i * 8);
  return x;
}
const rms = (x) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
const peakOf = (x) => x.reduce((s, v) => Math.max(s, Math.abs(v)), 0);
// the fake loudness meter: "LUFS" is the RMS level in dB, the true peak the sample peak
const meter = async (file) => { const x = readWav(file); return { lufs_i: rms(x) > 0 ? db(rms(x)) : -200, true_peak_dbtp: peakOf(x) > 0 ? db(peakOf(x)) : -200 }; };
const sine = (n, amp, hz = 220) => Float32Array.from({ length: n }, (_, i) => amp * Math.sin(2 * Math.PI * hz * i / 48000));

// The fake renderer. An effect project (audio track): the input file the clip names, and with an insert times 10^(out/20), so that the level
// change of a preset is its `out`; an EQ preset with band 1 at 4321 Hz adds loud single samples. An instrument project: a sine.
function fakeRender(calls) {
  return async (a) => {
    calls.push(a);
    const track = a.projekt.spuren[0];
    const n = Math.round((a.bisBeat - a.vonBeat) * 48000 * 60 / a.projekt.tempo_bpm);
    let x;
    if (track.art === 'audio') {
      const input = fs.readFileSync(path.join(a.arbeitsOrdner, 'audio', `${track.clips[0].quelle.sha256}.f32`));
      const stage = track.inserts?.[0];
      const f = stage ? 10 ** ((stage.werte.out ?? 0) / 20) : 1;
      x = Float32Array.from({ length: n }, (_, i) => (i * 8 + 4 <= input.length ? input.readFloatLE(i * 8) * f : 0));
      if (stage && stage.werte['b1/freq'] === 4321) for (let i = 1000; i < n; i += 48000) x[i] = 4;
      // an effect that does not repeat with the loop (a tail, a slow sweep): a ramp over the whole render
      if (stage && stage.werte['b1/freq'] === 1234) for (let i = 0; i < n; i++) x[i] += 0.1 * i / (2 * L);
    } else x = sine(n, 0.05);
    writeWav(a.ziel, x);
    return { datei: a.ziel, frames: n, spitze_db: db(peakOf(x)), rms_db: db(rms(x)) };
  };
}

function setup(t, o = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-fx-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const store = new PresetSpeicher({ nutzer: path.join(d, 'nutzer') });   // werk = the factory presets (material and duplicates)
  fs.mkdirSync(path.join(d, 'wav'));
  for (const l of JSON.parse(fs.readFileSync(LOOPS, 'utf8'))) writeWav(path.join(d, 'wav', `${l.name}_128bpm.wav`), sine(l.beats * 22500, 0.2, 330));
  const calls = [], logs = [];
  const v = new PresetVorhoerer({ speicher: store, cacheOrdner: path.join(d, 'cache'), loopsDatei: LOOPS, starterWavOrdner: path.join(d, 'wav'), graphenOrdner: o.graphs ?? DEMO_GRAPHEN,
    kitOrdner: path.join(d, 'kits'), render: fakeRender(calls), messe: meter, rendererVersion: () => 'r1', log: (z) => logs.push(z) });
  const save = (name, geraet, werte, beschreibung) => `nutzer:${geraet}/${store.speichere({ name, geraet, werte, beschreibung }).slug}`;
  const ofKind = (art) => calls.filter((a) => a.projekt.spuren[0].art === art);
  return { d, v, store, calls, logs, save, effects: () => ofKind('audio'), instruments: () => ofKind('instrument') };
}

// ---- material -------------------------------------------------------------------------------------------------------------------

test('the material follows the kind of the effect, and words in the preset name say more', () => {
  const m = (name, art, unterart) => materialFor({ name, beschreibung: description(art, unterart) });
  assert.equal(m('Mix Bus Tilt', 'eq', 'tilt'), 'groove');
  assert.equal(m('Bus Glue', 'compressor', 'glue'), 'groove');
  assert.equal(m('Kick Sidechain', 'compressor', 'sidechain'), 'kick');
  assert.equal(m('Lead', 'compressor', 'channel'), 'lead');
  assert.equal(m('Bass Audibility', 'saturation', 'tape'), 'bass');
  assert.equal(m('Acid Bite x Tame Lead', 'saturation', 'distortion'), 'bass');
  assert.equal(m('Pad Warmth', 'saturation', 'tube'), 'pad');
  assert.equal(m('Echo / Dub Throw', 'delay', 'dub'), 'lead');
  assert.equal(m('Nine Rooms / drum room', 'reverb', 'plate'), 'groove');
  assert.equal(m('Nine Rooms / big hall', 'reverb', 'hall'), 'lead');
  assert.equal(m('Shimmer Hall / dark sub wash', 'reverb', 'shimmer'), 'pad', 'a reverb is not judged on a sub line');
  assert.equal(m('Triple Chorus / wide shimmer', 'modulation', 'chorus'), 'pad');
  assert.equal(m('Filter Voices / Dub Fade', 'delay', 'dub'), 'lead', 'the name of the graph before the slash does not count');
  assert.equal(m('Chaos Filter / roaming bass', 'filter', 'sweep'), 'bass');
  assert.equal(m('Sub Cleanup', 'eq', 'highpass'), 'sub');
  assert.equal(m('Time Align / Kick In Out', 'utility', 'phase'), 'kick');
  assert.equal(m('Breite / weit', 'utility', 'stereo'), 'pad');
});

test('every material can be built from what the repository ships', () => {
  const loops = JSON.parse(fs.readFileSync(LOOPS, 'utf8')).map((l) => l.name);
  const factory = new PresetSpeicher({ nutzer: path.join(os.tmpdir(), 'djk-fx-none') });
  assert.ok(Object.keys(MATERIALS).length >= 5);
  for (const [id, m] of Object.entries(MATERIALS)) {
    assert.ok(m.title, id);
    if (m.starter) { assert.ok(loops.includes(m.starter), `${id}: ${m.starter}`); continue; }
    const p = factory.lies('werk', 'baukasten', m.preset);
    assert.ok(fs.existsSync(path.join(DEMO_GRAPHEN, `${p.graph}.json`)), `${id}: graph ${p.graph}`);
    assert.ok(m.notes.length > 0 && m.notes.every(([beat, , length]) => beat + length <= EFFECT_BEATS), id);
    assert.ok(MATERIALS[m.instead]?.starter, `${id} needs a starter loop to fall back to`);
  }
});

// ---- the two-sided preview ------------------------------------------------------------------------------------------------------

test('a bench preview of an effect holds dry and wet in one file, equally loud, each with a guard that continues its loop', async (t) => {
  const x = setup(t);
  const r = await x.v.vorhoer(x.save('Plus Six', 'eq', { out: 6 }, EQ), { bank: true });
  assert.equal(r.effect.material, 'groove'); assert.equal(r.effect.title, MATERIALS.groove.title);
  assert.equal(r.effect.loop_s, 7.5); assert.equal(r.effect.wet_s, (L + G) / 48000);
  assert.ok(Math.abs(r.effect.vs_dry_lu - 6) < 0.05, `vs dry ${r.effect.vs_dry_lu}`);
  assert.ok(Math.abs(r.effect.vs_dry_peak_db - 6) < 0.05);
  assert.equal(r.bpm, 128); assert.equal(r.takte, 4);
  const s = readWav(r.datei);
  assert.equal(s.length, 2 * (L + G));
  const dry = s.subarray(0, L), wet = s.subarray(L + G, L + G + L);
  assert.ok(Math.abs(db(rms(dry)) - db(rms(wet))) < 0.05, 'equally loud');
  assert.ok(Math.abs(db(rms(dry)) + 18) < 0.05, `at the level of the bench, is ${db(rms(dry))}`);
  assert.ok(Math.abs(r.lufs_i + 18) < 0.05);
  assert.deepEqual([...s.subarray(L, L + G)], [...dry.subarray(0, G)], 'the guard behind dry is its own start');
  assert.deepEqual([...s.subarray(2 * L + G)], [...wet.subarray(0, G)], 'the guard behind wet is its own start');
  // the effect hears the material twice and the second turn is kept (tails wrap around)
  // one beat more than that: what follows the loop closes its seam
  assert.deepEqual(x.effects().map((a) => a.bisBeat), [2 * EFFECT_BEATS + 1, 2 * EFFECT_BEATS + 1]);
  assert.equal(x.effects().length, 2, 'one dry and one wet render');
  assert.equal(x.effects().filter((a) => !a.projekt.spuren[0].inserts?.length).length, 1);
});

test('the wet loop wraps into what the effect plays next, then returns to its own turn', async (t) => {
  const x = setup(t);
  const r = await x.v.vorhoer(x.save('Drift', 'eq', { out: 0, freq_1: 1234 }, EQ), { bank: true });
  const s = readWav(r.datei), wet = s.subarray(L + G, L + G + L);
  const step = Math.abs(wet[0] - wet[L - 1]);
  assert.ok(step < 0.012, `step at the wrap ${step}`);
  // past the blend it is the second turn again, sample for sample (times its one gain)
  const input = (i) => 0.2 * Math.sin(2 * Math.PI * 330 * (i % 180_000) / 48000);
  const second = (i) => input(i) + 0.1 * (L + i) / (2 * L);
  const gain = wet[L - 1] / second(L - 1);
  for (const i of [G, G + 1, 5000, 100_000]) assert.ok(Math.abs(wet[i] - gain * second(i)) < 1e-4, `frame ${i}: ${wet[i]} is not ${gain * second(i)}`);
});

test('the dry side is rendered once per material, and a finished preview comes from the cache', async (t) => {
  const x = setup(t);
  const a = x.save('Plus Six', 'eq', { out: 6 }, EQ), b = x.save('Minus Six', 'eq', { out: -6 }, EQ);
  const ra = await x.v.vorhoer(a, { bank: true });
  const rb = await x.v.vorhoer(b, { bank: true });
  assert.equal(x.effects().length, 3, 'dry once, wet twice');
  assert.ok(Math.abs(rb.effect.vs_dry_lu + 6) < 0.05);
  assert.notEqual(ra.schluessel, rb.schluessel);
  const c = await x.v.vorhoer(a, { bank: true });
  assert.equal(c.aus_cache, true); assert.equal(x.effects().length, 3);
  assert.deepEqual(c.effect, ra.effect);
});

test('a wet side with peaks lowers both sides together: equally loud, nothing over -1 dBFS', async (t) => {
  const x = setup(t);
  const r = await x.v.vorhoer(x.save('Spiky', 'eq', { out: 0, freq_1: 4321 }, EQ), { bank: true });
  const s = readWav(r.datei), dry = s.subarray(0, L), wet = s.subarray(L + G, L + G + L);
  assert.ok(peakOf(s) <= 10 ** (-1 / 20) + 1e-4, `peak ${db(peakOf(s))}`);
  assert.ok(Math.abs(db(rms(dry)) - db(rms(wet))) < 0.05);
  assert.ok(db(rms(dry)) < -18.5, 'both are lower than the bench level');
});

test('a preset material is played from its factory preset once, at its level, and falls back to a starter loop without its graph', async (t) => {
  const x = setup(t);
  const a = x.save('Kick Sidechain', 'komp', { thresh: -20 }, KOMP), b = x.save('Kick Tight', 'komp', { thresh: -10 }, KOMP);
  const r = await x.v.vorhoer(a, { bank: true });
  assert.equal(r.effect.material, 'kick');
  await x.v.vorhoer(b, { bank: true });
  assert.equal(x.instruments().length, 1, 'the material is rendered once');
  const track = x.instruments()[0].projekt.spuren[0];
  assert.equal(track.geraet.preset, 'werk:baukasten/drums-909-berlin-techno');
  assert.equal(track.clips[0].noten.length, 16); assert.equal(track.clips[0].noten[0].ton, 36);

  const y = setup(t, { graphs: fs.mkdtempSync(path.join(os.tmpdir(), 'djk-fx-empty-')) });
  const s = await y.v.vorhoer(y.save('Kick Sidechain', 'komp', { thresh: -20 }, KOMP), { bank: true });
  assert.equal(s.effect.material, 'groove', 'what is heard is named, not what was wanted');
  assert.equal(y.instruments().length, 0);
});

test('the library preview of an effect stays one-sided', async (t) => {
  const x = setup(t);
  const r = await x.v.vorhoer(x.save('Plus Six', 'eq', { out: 6 }, EQ));
  assert.equal(r.effect, undefined);
  assert.equal(x.calls.length, 1); assert.equal(x.calls[0].bisBeat, 8);
});

// ---- drafts ---------------------------------------------------------------------------------------------------------------------

test('drafts of the plugin effects are taken like any draft, checked strictly and kept by a verdict', async (t) => {
  const x = setup(t);
  const drafts = new EntwurfLager({ speicher: x.store, graphenOrdner: DEMO_GRAPHEN });
  const factory = x.store.lies('werk', 'saett', 'acid-bite');
  const tilt = { on_2: true, type_2: 'Bell', freq_2: 900, gain_2: 3, out: 0 };
  const r = await drafts.nimm([
    { name: 'Draft Tilt', geraet: 'eq', werte: tilt, beschreibung: EQ },
    { name: 'Draft Glue', geraet: 'komp', werte: { thresh: -18, ratio: 2 }, beschreibung: KOMP },
    { name: 'Draft Dirt', geraet: 'saett', werte: { drive: 21, out: -3, mix: 0.8 }, beschreibung: SAETT },
    { name: 'Again Acid', geraet: 'saett', werte: factory.werte, beschreibung: SAETT },
    { name: 'Wrong Knob', geraet: 'eq', werte: { knob1: 0.5 }, beschreibung: EQ },
    { name: 'Too Far', geraet: 'komp', werte: { ratio: 900 }, beschreibung: KOMP },
    { name: 'Graph On EQ', geraet: 'eq', graph: 'fx-eq4', werte: { out: 1 }, beschreibung: EQ },
    { name: 'A Hall', geraet: 'hall', werte: { mix: 0.3 }, beschreibung: description('reverb', 'room') },
  ]);
  assert.deepEqual(r.angelegt.map((e) => e.id), ['entwurf:eq/draft-tilt', 'entwurf:komp/draft-glue', 'entwurf:saett/draft-dirt'], JSON.stringify(r.abgelehnt));
  assert.deepEqual(r.doppelt, [{ name: 'Again Acid', id: 'werk:saett/acid-bite' }]);
  assert.deepEqual(r.abgelehnt.map((e) => [e.name, e.grund]), [['Wrong Knob', 'parameter_unbekannt'], ['Too Far', 'wert_ungueltig'], ['Graph On EQ', 'graph_verboten'], ['A Hall', 'vorhoeren_nicht_moeglich']]);
  const later = await drafts.nimm([{ name: 'Tilt Twin', geraet: 'eq', werte: tilt, beschreibung: EQ }]);
  assert.deepEqual(later.doppelt, [{ name: 'Tilt Twin', id: 'entwurf:eq/draft-tilt' }]);

  const bank = new Hoerbank({ speicher: x.store, urteile: new HoerbankUrteile(x.store.nutzer), renderer: rendererAttrappe(), entwuerfe: drafts, kopfhoerer: ausgangAttrappe('kopfhoerer'), lautsprecher: null, klingt: () => false });
  t.after(() => bank.ende());
  await bank.entwurfEinreihen(['entwurf:eq/draft-tilt']);
  const k = await bank.urteil('behalten');
  assert.deepEqual(k.befoerdert, { von: 'entwurf:eq/draft-tilt', nach: 'nutzer:eq/draft-tilt' });
  assert.equal(x.store.lies('nutzer', 'eq', 'draft-tilt').werte.gain_2, 3);
});

// ---- the switch of the bench ----------------------------------------------------------------------------------------------------

const FX = { material: 'groove', title: '909 groove', loop_s: 7.5, wet_s: 7.54, vs_dry_lu: 3.2, vs_dry_peak_db: 4.1 };
const WET = { from_s: 7.54, to_s: 15.04 }, DRY = { from_s: 0, to_s: 7.5 };
function effectBench(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-fx-bank-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const store = new PresetSpeicher({ nutzer: path.join(d, 'nutzer'), werk: path.join(d, 'werk') });
  const save = (name, geraet, werte, beschreibung) => `nutzer:${geraet}/${store.speichere({ name, geraet, werte, beschreibung }).slug}`;
  const ids = [save('One', 'eq', { out: 1 }, EQ), save('Two', 'eq', { out: 2 }, EQ), save('Bass', 'rb338', { cutoff: 700 }, description('bass', 'acid'))];
  const inner = rendererAttrappe();
  const renderer = { ...inner, vorhoer: async (id, opt) => ({ ...(await inner.vorhoer(id, opt)), ...(id.includes(':eq/') ? { effect: FX } : {}) }) };
  const output = ausgangAttrappe('kopfhoerer');
  output.switched = []; output.switchSection = (s) => output.switched.push(s);
  const bank = new Hoerbank({ speicher: store, urteile: new HoerbankUrteile(store.nutzer), renderer, kopfhoerer: output, lautsprecher: null, klingt: () => false });
  t.after(() => bank.ende());
  return { bank, output, ids };
}

test('an effect starts on the wet side, dry() switches the running loop, the next preset is wet again', async (t) => {
  const x = effectBench(t);
  let s = await x.bank.start({ ids: x.ids });
  assert.deepEqual(x.output.zuletzt.section, WET);
  assert.deepEqual(s.aktuell.effect, { dry: false, material: '909 groove', vs_dry_lu: 3.2, vs_dry_peak_db: 4.1 });
  s = await x.bank.dry();
  assert.equal(s.aktuell.effect.dry, true); assert.equal(s.spielt, true);
  assert.deepEqual(x.output.switched, [DRY]);
  assert.equal(x.output.gespielt.length, 1, 'no new load: the loop keeps running');
  s = await x.bank.dry();
  assert.equal(s.aktuell.effect.dry, false); assert.deepEqual(x.output.switched, [DRY, WET]);
  await x.bank.dry(true); s = await x.bank.dry(true);
  assert.equal(s.aktuell.effect.dry, true);
  await x.bank.stopp(); await x.bank.spiele();
  assert.deepEqual(x.output.zuletzt.section, DRY, 'stop and play stay on the chosen side');
  s = await x.bank.weiter();
  assert.equal(s.aktuell.effect.dry, false); assert.deepEqual(x.output.zuletzt.section, WET);
  await x.bank.stopp();
  const n = x.output.switched.length;
  s = await x.bank.dry();
  assert.equal(s.aktuell.effect.dry, true); assert.equal(x.output.switched.length, n, 'nothing runs, nothing to switch');
  await x.bank.weiter();
  s = await x.bank.spiele();
  assert.equal(s.aktuell.effect, undefined);
  assert.equal(x.output.zuletzt.section, undefined);
  await assert.rejects(x.bank.dry(), (e) => e instanceof HoerbankFehler && e.grund === 'no_effect');
});

// ---- the previewer wrapper --------------------------------------------------------------------------------------------------------

function fakeClient() {
  const k = new EventEmitter(); k.commands = []; k.spielt = false; k.position = 0;
  k.starte = async () => {};
  k.laden = (p) => setImmediate(() => k.emit('geladen', { pfad: p, dauer_s: 15.08 }));
  k.play = () => { k.spielt = true; k.commands.push('play'); };
  k.pause = () => { k.spielt = false; };
  k.springe = (s) => k.commands.push(`jump ${s}`);
  k.loop = (a, b) => k.commands.push(`loop ${a} ${b}`);
  k.switchLoop = (a, b) => k.commands.push(`switch ${a} ${b}`);
  k.loopAus = () => k.commands.push('loop_off');
  k.geschaetztePosition = () => k.position;
  return k;
}
const previewer = (k) => new Vorhoeren({ kopfhoererDa: async () => true, kernNurCue: () => true, klient: () => k, kantenDatei: '', instanz: '', ohneKanten: true });

test('the previewer loops the given section from its start and switches it in place', async () => {
  const k = fakeClient(), v = previewer(k);
  await v.spiele({ pfad: '/ab.wav', typ: 'loop', sha: 'a', section: WET });
  assert.deepEqual(k.commands, ['loop 7.54 15.04', 'jump 7.54', 'play']);
  k.commands.length = 0;
  v.switchSection(DRY); v.switchSection(WET);
  assert.deepEqual(k.commands, ['switch 0 7.5', 'switch 7.54 15.04']);
});

test('a previewer that does not know the switch is moved by loop and jump instead, at the same place of the loop', async () => {
  const k = fakeClient(), v = previewer(k);
  await v.spiele({ pfad: '/ab.wav', typ: 'loop', sha: 'a', section: WET });
  k.commands.length = 0; k.position = 9.54;   // 2 s into the wet loop
  v.switchSection(DRY);
  k.emit('fehler', 'unbekannt oder falsche Argumente: /v/switch ,dd');
  assert.deepEqual(k.commands, ['switch 0 7.5', 'loop 0 7.5', 'jump 2']);
  k.commands.length = 0; k.position = 3;
  v.switchSection(WET);
  assert.deepEqual(k.commands, ['loop 7.54 15.04', 'jump 10.54'], 'from then on without asking');
});

test('a file without sections is never switched', async () => {
  const k = fakeClient(), v = previewer(k);
  await v.spiele({ pfad: '/l.wav', typ: 'loop', sha: 'l' });
  k.commands.length = 0;
  v.switchSection(DRY);
  assert.deepEqual(k.commands, []);
});
