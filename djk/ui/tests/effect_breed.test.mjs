// BREED for effects (presets/effect_breed.ts behind presets/zucht.ts and the BREED control): which effects can be bred and how (crossing where
// many presets are kept, varying one where few are), what the program is asked, how the children become drafts and what the user is told.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { HoerbankUrteile, klangHash } from '../presets/hoerbank_urteile.ts';
import { EntwurfLager } from '../presets/hoerbank_entwuerfe.ts';
import { Zucht, ELTERN_MIN } from '../presets/zucht.ts';
import { INSERT_ARTEN } from '../project/insert_key.ts';
import { presetBreedPfad } from '../wave/programme.ts';
import { baueZucht, zuchtOptionen, zuchtVaried } from '../public/browser/zucht.js';
import { element } from './support/dom_mock.mjs';
import { speicherMit, DEMO_GRAPHEN } from './support/hoerbank_attrappen.mjs';

const B = (art, unterart, text) => ({ art, unterart, charakter: ['warm'], genre: ['techno'], einsatz: ['drop'], energie: 3, text });
const KIND = { eq: ['eq', 'tonal'], komp: ['compressor', 'bus'], saett: ['saturation', 'tape'], echo: ['delay', 'dub'] };

/** A small effect graph with a selector, a knob that only one of its stops uses, a feedback, an output and a mix. */
function graphFolder(d) {
  const ordner = path.join(d, 'graphen');
  fs.mkdirSync(path.join(ordner, 'panels'), { recursive: true });
  const regler = (nr, min, max, vorgabe, rest = {}) => ({ id: `r${nr}`, art: 'regler', nr, min, max, vorgabe, ...rest });
  fs.writeFileSync(path.join(ordner, 'fx-test.json'), JSON.stringify({ format: 'cypherdj-graph/2', stimmen: 1,
    knoten: [{ id: 'ein', art: 'eingang' }, regler(1, 0, 1, 0, { rastet: 1 }), regler(2, 10, 2000, 0.4), regler(3, 0, 0.95, 0.5), regler(4, -24, 12, 0.6), regler(5, 0, 1, 0.5), { id: 'aus', art: 'ausgang' }], kanten: [] }));
  const c = (id, type, label, nr, rest = {}) => ({ id, type, label, bind: { param: `k${nr}` }, ...rest });
  fs.writeFileSync(path.join(ordner, 'panels', 'fx-test.json'), JSON.stringify({ format: 'cypherdj-panel/2', geraet: { art: 'bk', graph: 'fx-test' }, title: 'Test Echo', sections: [
    { id: 'time', title: 'TIME', controls: [c('time', 'selector', 'Time', 1, { options: ['1/8', '1/4', 'Free'] }), c('free', 'knob', 'Free time', 2, { wirkt: { ist: ['time', [2]] } })] },
    { id: 'feedback', title: 'FEEDBACK', controls: [c('fb', 'knob', 'Feedback', 3, { wirkt: { ueber: ['mix', 0.02] } })] },
    { id: 'out', title: 'OUT', controls: [c('outp', 'knob', 'Output', 4, { wirkt: { ueber: ['mix', 0.02] } }), c('mix', 'knob', 'Mix', 5)] }] }));
  return ordner;
}

/** A store with kept effects: `n` saturation presets, five compressors (one of them ducking itself), two echo presets of the test graph. */
function lager(t, n = ELTERN_MIN) {
  const s = speicherMit(t, []), urteile = new HoerbankUrteile(s.speicher.nutzer), ordner = graphFolder(s.d), starter = path.join(s.d, 'starter');
  fs.mkdirSync(starter);
  for (const loop of ['starter-909-groove', 'starter-neuro-bass', 'starter-poly-chords']) fs.writeFileSync(path.join(starter, `${loop}_128bpm.wav`), 'x');
  const lege = (name, geraet, werte, art, rest = {}, urteil = 'behalten') => {
    const r = s.speicher.speichere({ name, geraet, werte, beschreibung: B(...KIND[art], `${name} test effect for breeding.`), ...rest });
    if (urteil) urteile.setze(`nutzer:${geraet}/${r.slug}`, klangHash(r.preset), urteil, '');
  };
  for (let i = 0; i < n; i++) lege(`Glue ${i}`, 'saett', { drive: 4 + 3 * i, out: -2 - i, mix: 1 }, 'saett');
  lege('Unheard Sat', 'saett', { drive: 30 }, 'saett', {}, null);
  for (let i = 0; i < 4; i++) lege(`Comp ${i}`, 'komp', { thresh: -12 - 4 * i, ratio: 2 + i }, 'komp');
  lege('Ducker', 'komp', { thresh: -30, ratio: 4, extsc: true }, 'komp');
  lege('Dub Tail', 'baukasten', { knob1: 0.5, knob3: 0.7 }, 'echo', { graph: 'fx-test' });
  lege('Slap', 'baukasten', { knob1: 1, knob2: 0.2, knob5: 0.3 }, 'echo', { graph: 'fx-test' });
  const entwuerfe = new EntwurfLager({ speicher: s.speicher, graphenOrdner: ordner });
  return { ...s, urteile, entwuerfe, ordner, starter };
}
const GRAPHEN = () => [{ name: 'fx-test', art: 'effekt', anzeige: 'Test Echo' }, { name: 'fx-hidden', art: 'effekt', verborgen: true }, { name: 'poly', art: 'instrument', kategorie: 'poly' }];
const zucht = (s, effects, o = {}) => new Zucht({ speicher: s.speicher, urteile: s.urteile, lager: s.entwuerfe, graphenOrdner: s.ordner, graphen: GRAPHEN, starterWavOrdner: s.starter, effectBreeder: effects, ...o });
const answer = (children, rest = {}) => ({ effect: true, mode: 'vary', tried: 40, clean: 11, min_distance: 1.5, timed_out: false, children, ...rest });
const child = (values, o = {}) => ({ a: 0, b: null, near: 0, pins_of: 0, distance: 3, values, ...o });
const draft = (s, id) => s.entwuerfe.speicher.lies('nutzer', ...id.replace('entwurf:', '').split('/'));

test('effects are listed after the instruments: crossed with enough kept presets, varied with fewer; a preset an insert cannot play is no parent', (t) => {
  const l = zucht(lager(t)).liste();
  assert.deepEqual(l, [
    { graph: 'saett', titel: 'Cypher Saturation', eltern: ELTERN_MIN, bereit: true, fx: true },
    { graph: 'komp', titel: 'Cypher Comp', eltern: 4, bereit: true, fx: true, vary: true },
    { graph: 'fx-test', titel: 'Test Echo', eltern: 2, bereit: true, fx: true, vary: true },
  ]);
});

test('two effects with one title are told apart by their graph', (t) => {
  const s = lager(t);
  const r = s.speicher.speichere({ name: 'Room', geraet: 'baukasten', graph: 'space-room', werte: { knob1: 0.4 }, beschreibung: B(...KIND.echo, 'A second graph of the same name.') });
  s.urteile.setze(`nutzer:baukasten/${r.slug}`, klangHash(r.preset), 'behalten', '');
  const graphs = () => [{ name: 'fx-test', art: 'effekt', anzeige: 'Test Echo' }, { name: 'space-room', art: 'effekt', anzeige: 'Test Echo' }];
  assert.deepEqual(zucht(s, undefined, { graphen: graphs }).liste().filter((z) => z.titel.startsWith('Test Echo')).map((z) => z.titel), ['Test Echo (fx-test)', 'Test Echo (space-room)']);
});

test('a plugin effect is asked for with every value, its ranges, the level value and the material of the bench', async (t) => {
  const s = lager(t); let order;
  const r = await zucht(s, async (o) => { order = o; return answer([], { mode: 'cross' }); }).zuechte({ graph: 'saett', anzahl: 5, saat: 9 });
  const e = order.effect;
  assert.deepEqual([order.count, order.seed, order.threads, e.device, e.mode, e.level], [5, 9, 4, 'saett', 'cross', 'out']);
  assert.ok(order.limit_ms > 60_000);
  assert.deepEqual(e.units, [['drive'], ['mix']]);
  const byName = Object.fromEntries(e.params.map((p) => [p.name, p]));
  assert.deepEqual(Object.keys(byName), INSERT_ARTEN.saett.parameter.filter((p) => p.geraet).map((p) => p.geraet));
  assert.deepEqual([byName.out.min, byName.out.max], [-24, 12]);
  assert.equal(e.parents.length, ELTERN_MIN); assert.equal(e.known.length, 1);
  assert.deepEqual(Object.keys(e.parents[0].values).sort(), ['drive', 'mix', 'out']);
  assert.deepEqual(e.material.map((m) => m.name), ['kick', 'sub', 'groove', 'pad', 'quiet']);
  assert.ok(e.material[0].wav.endsWith('starter-909-groove_128bpm.wav'), 'no factory kick in this store: the starter loop stands in');
  assert.deepEqual(e.material[4], { name: 'quiet', of: 'pad', lufs: -31 });
  assert.deepEqual([r.weise, r.probiert, r.sauber, r.short], ['cross', 40, 11, 'nothing_new']);
});

test('the eq sends choices and switches by name, each band one unit, the output as the level value', async (t) => {
  const s = lager(t); let order;
  const r = s.speicher.speichere({ name: 'Thin', geraet: 'eq', werte: { on_1: true, freq_1: 90 }, beschreibung: B(...KIND.eq, 'A thin low cut for breeding.') });
  s.urteile.setze(`nutzer:eq/${r.slug}`, klangHash(r.preset), 'behalten', '');
  await zucht(s, async (o) => { order = o; return answer([]); }).zuechte({ graph: 'eq' });
  const v = order.effect.parents[0].values;
  assert.deepEqual([v.on_1, v.type_1, v.freq_1, v.slope_1, v.place_1, v.on_2, v.propq, v.out], [true, 'Low Cut', 90, '12 dB/oct', 'Stereo', false, false, 0]);
  assert.equal(Object.keys(v).length, 58);
  assert.deepEqual(order.effect.units[0], ['on_1', 'type_1', 'freq_1', 'gain_1', 'q_1', 'slope_1', 'place_1']);
  assert.ok(order.effect.params.find((p) => p.name === 'type_1').stepped && order.effect.params.find((p) => p.name === 'freq_1').log);
  assert.equal(order.effect.level, 'out');
});

test('an effect graph is varied: every knob with its value, a selector is stepped and one unit with the knob it switches on, Output levels', async (t) => {
  const s = lager(t); let order;
  await zucht(s, async (o) => { order = o; return answer([]); }).zuechte({ graph: 'fx-test' });
  const e = order.effect;
  assert.deepEqual([e.device, e.mode, e.level], ['graph', 'vary', 'knob4']);
  assert.equal(e.graph, path.join(s.ordner, 'fx-test.json'));
  assert.deepEqual(e.params.map((p) => [p.name, p.stepped === true]), [['knob1', true], ['knob2', false], ['knob3', false], ['knob4', false], ['knob5', false]]);
  assert.deepEqual(e.units, [['knob1', 'knob2'], ['knob3'], ['knob4'], ['knob5']]);
  assert.deepEqual(e.groups, [['knob1', 'knob2'], ['knob3'], ['knob4', 'knob5']]);
  assert.deepEqual(e.parents.map((p) => p.values), [{ knob1: 0.5, knob2: 0.4, knob3: 0.7, knob4: 0.6, knob5: 0.5 }, { knob1: 1, knob2: 0.2, knob3: 0.5, knob4: 0.6, knob5: 0.3 }]);
});

test('a variation becomes a draft that says what it is; a cross names both parents; a plugin draft lands in its device', async (t) => {
  const s = lager(t);
  const werte = { knob1: 0.5, knob2: 0.4, knob3: 0.55, knob4: 0.62, knob5: 0.5 };
  const r = await zucht(s, async () => answer([child(werte), child({ ...werte, knob3: 0.2 })])).zuechte({ graph: 'fx-test', anzahl: 2 });
  assert.equal(r.weise, 'vary'); assert.equal(r.short, undefined); assert.equal(r.eltern, 2);
  assert.equal(r.entwuerfe.abgelehnt.length, 0, JSON.stringify(r.entwuerfe));
  const [a, b] = r.entwuerfe.angelegt.map((x) => draft(s, x.id));
  assert.match(a.name, /^(Dub Tail|Slap) var$/); assert.match(b.name, / var 2$/); assert.equal(a.graph, 'fx-test'); assert.deepEqual(a.werte, werte);
  assert.match(a.beschreibung.text, /^Variation of (Dub Tail|Slap): .*not a cross/);
  assert.deepEqual(a.tags, ['fx-test', 'bred', 'variation']);
  const x = await zucht(s, async () => answer([child({ drive: 7, mix: 0.8, out: -4 }, { b: 1, near: 1 })], { mode: 'cross' })).zuechte({ graph: 'saett', anzahl: 1 });
  assert.match(x.entwuerfe.angelegt[0].id, /^entwurf:saett\/glue-/);
  const p = draft(s, x.entwuerfe.angelegt[0].id);
  assert.match(p.beschreibung.text, /^Bred from Glue \d and Glue \d\.$/); assert.deepEqual(p.tags, ['saett', 'bred']);
});

test('refusals: nothing kept, an effect that cannot be heard, a program without effects, starter loops missing', async (t) => {
  const s = lager(t);
  const nein = (p, code, fehler) => assert.rejects(p, (e) => { assert.deepEqual([e.code, e.fehler], [code, fehler]); assert.ok(e.text.length > 10); return true; });
  await nein(zucht(s, async () => answer([])).zuechte({ graph: 'eq' }), 409, 'zu_wenig_eltern');
  await nein(zucht(s, async () => answer([])).zuechte({ graph: 'hall' }), 404, 'graph_unbekannt');
  await nein(zucht(s, async () => ({ children: [], tried: 0, clean: 0, min_distance: 0 })).zuechte({ graph: 'fx-test' }), 503, 'preset_breed_alt');
  fs.rmSync(path.join(s.starter, 'starter-909-groove_128bpm.wav'));
  await nein(zucht(s, async () => answer([])).zuechte({ graph: 'fx-test' }), 409, 'starter_fehlt');
  await zucht(s, async () => answer([])).zuechte({ graph: 'saett' }).catch((e) => assert.equal(e.fehler, 'starter_fehlt', 'the lock is free again'));
});

test('page: effects are marked, a varied one says so, and after a run the user is told what he hears', async () => {
  const graphen = [{ graph: 'saett', titel: 'Cypher Saturation', eltern: 10, bereit: true, fx: true }, { graph: 'fx-echo', titel: 'Echo', eltern: 5, bereit: true, fx: true, vary: true }];
  assert.deepEqual(zuchtOptionen({ mindestens: 8, graphen }).map((o) => o.text), ['FX Cypher Saturation (10 kept)', 'FX Echo (5 kept, variations)']);
  assert.match(zuchtVaried(3, 'FX Echo', 8), /3 variations .*FX Echo.* not crosses.* 8 kept/);
  const said = [], opened = [];
  const host = { holen: async () => ({ code: 200, j: { mindestens: 8, graphen: [graphen[1]] } }),
    senden: async () => ({ code: 200, j: { ok: true, zucht: { weise: 'vary', probiert: 40, entwuerfe: { angelegt: [{ id: 'entwurf:baukasten/a' }, { id: 'entwurf:baukasten/b' }] } } } }) };
  const z = baueZucht(host, { doc: { createElement: (tag) => element(tag) }, melde: (text) => said.push(text), oeffne: (ids) => opened.push(ids) });
  await z.lade();
  assert.match(z.knopf.title, /variations of one preset you kept/i);
  await z.starte();
  assert.equal(opened.length, 1); assert.match(said[0], /2 variations/);
});

// The real program on synthetic starter loops: the whole way from the kept presets to drafts.
const built = path.join(DEMO_GRAPHEN, '../../target/release/preset_breed');
const program = fs.existsSync(built) ? built : presetBreedPfad();
test('the real program breeds a compressor by variation and every draft is taken', { skip: fs.existsSync(program) ? false : 'preset_breed is not built' }, async (t) => {
  const before = process.env.CYPHERDJ_PRESET_BREED;
  process.env.CYPHERDJ_PRESET_BREED = program;
  t.after(() => { if (before === undefined) delete process.env.CYPHERDJ_PRESET_BREED; else process.env.CYPHERDJ_PRESET_BREED = before; });
  const s = lager(t);
  // 8 beats at 128 bpm, 32-bit float stereo: a kick with noise, a low line, a chord
  const wav = (file, f) => {
    const n = 180_000, b = Buffer.alloc(44 + n * 8);
    b.write('RIFF', 0); b.writeUInt32LE(36 + n * 8, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(3, 20); b.writeUInt16LE(2, 22);
    b.writeUInt32LE(48000, 24); b.writeUInt32LE(384000, 28); b.writeUInt16LE(8, 32); b.writeUInt16LE(32, 34); b.write('data', 36); b.writeUInt32LE(n * 8, 40);
    for (let i = 0; i < n; i++) { const x = f(i); b.writeFloatLE(x, 44 + i * 8); b.writeFloatLE(x, 48 + i * 8); }
    fs.writeFileSync(path.join(s.starter, file), b);
  };
  const beat = 22_500, sine = (hz, i) => Math.sin((2 * Math.PI * hz * i) / 48000);
  let seed = 1;
  const noise = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647 - 0.5; };
  wav('starter-909-groove_128bpm.wav', (i) => 0.6 * Math.exp((-(i % beat) / 48000) * 14) * sine(55, i % beat) + ((i + beat / 2) % beat < 1500 ? 0.25 * noise() : 0));
  wav('starter-neuro-bass_128bpm.wav', (i) => (i % (beat / 2) < beat / 3 ? 0.25 * sine(49, i) : 0));
  wav('starter-poly-chords_128bpm.wav', (i) => 0.12 * (sine(220, i) + sine(261.6, i) + sine(329.6, i)));
  let r;
  try { r = await zucht(s, undefined).zuechte({ graph: 'komp', anzahl: 3, saat: 2 }); } catch (e) {
    // an installed program from before effect breeding is a state of the machine until the next install, not a fault of this checkout
    if (program !== built && e.fehler === 'preset_breed_alt') return t.skip('the installed preset_breed is older than effect breeding: djk/instruments/install.sh preset_breed');
    throw e;
  }
  assert.ok(r.probiert >= 8, JSON.stringify(r));
  assert.equal(r.entwuerfe.abgelehnt.length, 0, JSON.stringify(r));
  assert.ok(r.entwuerfe.angelegt.length >= 1, JSON.stringify(r));
});
