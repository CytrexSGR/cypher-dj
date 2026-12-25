// Factory presets: every file valid and described, presets/register.json without drift, compressor presets equal to the VST3
// presets.json (plugin parameter names) and, through the kern mapping of the page, to KOMP_PRESETS (presets/DECISIONS.md P-R3, D5)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PresetSpeicher, WERK_VORGABE } from '../presets/store.ts';
import { bauen, pruefe, liesRegister, WERK_REGISTER } from '../presets/register.ts';
import { KOMP_PRESETS } from '../public/effects.js';
import { kernKompAusPreset } from '../public/presets.js';

function werkSpeicher(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'presets-w-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return new PresetSpeicher({ werk: WERK_VORGABE, nutzer: path.join(d, 'nutzer') });
}

test('factory presets: all valid, all described, no duplicate sound', (t) => {
  const { register, ungueltig, doppelt } = bauen(werkSpeicher(t), ['werk']);
  assert.deepEqual(ungueltig, []);
  assert.deepEqual(doppelt, []);
  const je = {};
  for (const e of register.eintraege) je[e.geraet] = (je[e.geraet] ?? 0) + 1;
  const files = fs.readdirSync(WERK_VORGABE, { recursive: true }).filter((f) => f.endsWith('.preset.json')).length;
  assert.equal(register.eintraege.length, files, 'every preset file is an entry');
  assert.ok(je.baukasten >= 688 && je.rb338 >= 13, 'none got lost');
});

test('factory register is up to date (after changing a factory preset: node presets/tool.ts bauen)', (t) => {
  const s = werkSpeicher(t);
  const d = pruefe(liesRegister(WERK_REGISTER), s, ['werk']);
  assert.deepEqual(d, { sauber: true, fehlend: [], verwaist: [], doppelt: [], geaendert: [], ungueltig: [], vokabular_veraltet: false });
  assert.deepEqual(liesRegister(WERK_REGISTER), bauen(s, ['werk']).register);
});

test('compressor factory presets equal the VST3 presets.json and, mapped to the kern compressor, KOMP_PRESETS of the page', (t) => {
  const s = werkSpeicher(t);
  const werk = Object.fromEntries(s.liste({ herkunft: 'werk', geraet: 'komp' }).map((e) => [e.name, s.lies('werk', 'komp', e.slug).werte]));
  const { _quelle, ...vst } = JSON.parse(fs.readFileSync(new URL('../../instruments/comp/presets/presets.json', import.meta.url), 'utf8'));
  assert.deepEqual(werk, vst);
  assert.deepEqual(Object.keys(werk).sort(), Object.keys(KOMP_PRESETS).sort());
  for (const [name, w] of Object.entries(werk)) {
    const { sc, ...kern } = KOMP_PRESETS[name];
    assert.deepEqual(kernKompAusPreset(w).felder, kern, name);
    assert.equal(w.extsc, sc !== 0, `${name}: external sidechain in the plugin ↔ a key channel on the kern compressor`);
  }
});

test('compressor factory presets are described as compressors with the matching sub-kind', (t) => {
  const { register } = bauen(werkSpeicher(t), ['werk']);
  const komp = Object.fromEntries(register.eintraege.filter((e) => e.geraet === 'komp').map((e) => [e.name, `${e.art}/${e.unterart}`]));
  assert.deepEqual(komp, {
    Bass: 'compressor/channel', 'Bus Glue': 'compressor/glue', 'Drum Bus': 'compressor/bus',
    'Kick Sidechain': 'compressor/sidechain', Lead: 'compressor/channel', Parallel: 'compressor/parallel',
  });
});

test('factory register ids stay werk:<device>/<slug> while the folders are English', (t) => {
  const { register } = bauen(werkSpeicher(t), ['werk']);
  assert.ok(register.eintraege.some((e) => e.id === 'werk:komp/drum-bus' && e.pfad === 'komp/drum-bus.preset.json'));
  assert.ok(fs.existsSync(path.join(WERK_VORGABE, 'comp', 'drum-bus.preset.json')));
  assert.equal(fs.existsSync(path.join(WERK_VORGABE, 'komp')), false);
  assert.ok(fs.readdirSync(WERK_VORGABE).includes('modular'));
});

// The five duplicate instruments left the pickers (kategorien.json `verborgen`); their sounds keep them reachable.
test('hidden duplicates stay reachable as sounds: Greif 2 sounds are named "... II", the four others have one default-position sound each', async (t) => {
  const { vorgabenVon } = await import('../graphs.ts');
  const s = werkSpeicher(t);
  const bk = s.liste({ herkunft: 'werk', geraet: 'baukasten' });
  const namen = bk.map((e) => e.name);
  assert.equal(new Set(namen).size, namen.length, 'no display name appears twice in the sound list');
  const g2 = bk.filter((e) => s.lies('werk', 'baukasten', e.slug).graph === 'synth-greif2');
  assert.equal(g2.length, 12);
  assert.ok(g2.every((e) => e.name.endsWith(' II') && e.slug.startsWith('synth-greif2-')), 'only the display name changed, the slug stays');
  const BK = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..', 'instruments', 'modular_dsp', 'demos');
  for (const [graph, name] of [['juno-pad-dyn', 'Juno Pad Dyn'], ['juno-pad-echo', 'Juno Pad Echo'], ['juno-pad-hall', 'Juno Pad Hall'], ['lead', 'Classic Sync Lead']]) {
    const e = bk.filter((x) => s.lies('werk', 'baukasten', x.slug).graph === graph);
    assert.equal(e.length, 1, graph);
    assert.equal(e[0].name, name);
    const p = s.lies('werk', 'baukasten', e[0].slug);
    const soll = vorgabenVon(graph, BK);
    const knoepfe = Object.keys(p.werte);
    assert.ok(knoepfe.length > 0 && knoepfe.every((k) => /^knob\d+$/.test(k)));
    for (const k of knoepfe) assert.equal(p.werte[k], soll[Number(k.slice(4)) - 1], `${graph} ${k} sits at the graph's own default`);
  }
});
