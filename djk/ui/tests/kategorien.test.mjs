// kategorien.json: category and one-line description of every instrument graph; served on GET /graphen entries.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { listeGraphen, ladeKategorien, pruefeKategorien, KATEGORIE_IDS, PRINZIP_IDS } from '../graphs.ts';
import { pfadeVon } from '../devices_parameter.ts';
import { REPO } from '../paths.ts';

const P = pfadeVon(REPO);
const kat = JSON.parse(fs.readFileSync(P.kategorien, 'utf8'));

test('kategorien.json covers every instrument graph of beispiele/ and of beispiele/recipes/ with a valid category and a text of at most 90 characters', () => {
  const inst = [...listeGraphen(P.beispiele).graphen, ...listeGraphen(P.rezepte).graphen].filter((g) => g.art === 'instrument').map((g) => g.name);
  assert.ok(inst.length >= 100, `${inst.length} instrument graphs`);
  for (const n of inst) {
    assert.ok(kat[n], `${n} has no entry`);
    assert.ok(KATEGORIE_IDS.includes(kat[n].kategorie), `${n}: ${kat[n].kategorie}`);
    assert.ok(typeof kat[n].text === 'string' && kat[n].text.length > 0 && kat[n].text.length <= 90, `${n}: text length ${kat[n].text?.length}`);
    assert.ok(!kat[n].text.includes('—'), `${n}: no em dash`);
  }
  // fm-glocke-hoch is a user-made graph (its panel ships in the repo, its graph lives in the user's graph folder): the only entry without a demo graph
  assert.deepEqual(Object.keys(kat).filter((n) => !inst.includes(n)), ['fm-glocke-hoch'], 'no entry for a graph that is not an instrument');
  assert.deepEqual(pruefeKategorien(kat).fehler, []);
});

test('GET /graphen entries carry kategorie and text for instruments from <graph folder>/panels/kategorien.json; none without the file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kat-'));
  try {
    const inst = { knoten: [{ id: 'a', art: 'note' }] }, fx = { knoten: [{ id: 'e', art: 'eingang' }] };
    fs.writeFileSync(path.join(dir, 'x-inst.json'), JSON.stringify(inst));
    fs.writeFileSync(path.join(dir, 'x-fx.json'), JSON.stringify(fx));
    fs.writeFileSync(path.join(dir, 'y-inst.json'), JSON.stringify(inst));
    assert.deepEqual(listeGraphen(dir).graphen.map((g) => Object.keys(g)), [['name', 'art', 'regler_namen', 'latenz', 'titel'], ['name', 'art', 'regler_namen', 'latenz', 'titel'], ['name', 'art', 'regler_namen', 'latenz', 'titel']]);
    fs.mkdirSync(path.join(dir, 'panels'));
    fs.writeFileSync(path.join(dir, 'panels', 'kategorien.json'), JSON.stringify({ 'x-inst': { kategorie: 'bass', text: 'A bass.' }, 'x-fx': { kategorie: 'bass', text: 'ignored for effects' }, 'y-inst': { kategorie: 'nope', text: 'bad category' } }));
    const g = Object.fromEntries(listeGraphen(dir).graphen.map((e) => [e.name, e]));
    assert.equal(g['x-inst'].kategorie, 'bass');
    assert.equal(g['x-inst'].text, 'A bass.');
    assert.equal(g['x-fx'].kategorie, undefined, 'effects have no category');
    assert.equal(g['y-inst'].kategorie, undefined, 'an invalid entry is left out');
    assert.deepEqual(Object.keys(ladeKategorien(dir)), ['x-inst', 'x-fx']);
    fs.writeFileSync(path.join(dir, 'panels', 'kategorien.json'), '{kaputt');
    assert.deepEqual(ladeKategorien(dir), {});
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('djk-start installs kategorien.json into the panels folder with the cmp rule', () => {
  const sh = fs.readFileSync(path.join(REPO, 'djk', 'start', 'djk-start'), 'utf8');
  assert.match(sh, /kategorien\.json/);
  assert.match(sh, /installiere "\$kat" "\$BK_ORDNER\/panels\/kategorien\.json"/);
  assert.match(sh, /cmp -s -- "\$quelle" "\$ziel" && return 0/);   // the cmp rule lives in installiere() (a test instance never overwrites: audit C23)
});

test('recipe graphs: the category follows the name prefix (bass, lead, pad, keys; pluck is keys; drums and percussion are drums; fx is textur)', () => {
  const soll = { bass: 'bass', lead: 'lead', pad: 'pad', keys: 'keys', pluck: 'keys', drums: 'drums', percussion: 'drums', fx: 'textur' };
  const namen = listeGraphen(P.rezepte).graphen.map((g) => g.name);
  assert.equal(namen.length, 46);
  for (const n of namen) assert.equal(kat[n].kategorie, soll[n.split('-')[0]], n);
});

test('djk-start installs the recipe graphs of demos/recipes/ (MANIFEST.json) under their own names with the cmp rule', () => {
  const sh = fs.readFileSync(path.join(REPO, 'djk', 'start', 'djk-start'), 'utf8');
  assert.match(sh, /demos\/recipes/);
  assert.match(sh, /MANIFEST\.json/);
  assert.match(sh, /installiere "\$quelle" "\$BK_ORDNER\/\$g\.json"/);
});

// ---- prinzip: the synthesis type of an instrument (the picker groups by it as well as by role) ----

// The decided values of the instrument demos (57 of the picker plan plus amiga, the five CC0 acoustic keys, the three chip voices of the tracker work, Kraken, the Drum Synth, the modulation-matrix wobble bass and, of 2026-12-24, Glide Sub, Engine Room and Ping) (plan 2026-11-18-instrument-picker-by-type, Task 1), written out so a change is a visible edit.
const DEMO_PRINZIP = {
  analog: ['bassmusik', 'diode-acid-bass', 'diode-goa-linie', 'ms20-bass', 'ms20-goa-lead', 'goa-blubber-lead', 'roehre-lead', 'saege-ladder', 'lead', 'hartsync-bass',
    'hartsync-lead', 'hartsync-pad', 'juno-pad', 'juno-pad-dyn', 'juno-pad-echo', 'juno-pad-hall', 'pad-jitter', 'sem-pad', 'sem-house-akkord', 'synth-mono', 'synth-poly', 'synth-neuro', 'synth-kraken',
    'formant-neuro-bass', 'mseg-neuro-bass', 'falter-demo', 'synth-brass-player', 'synth-brass-section', 'chip-puls', 'chip-dreieck', 'chip-rauschen', 'lowline-stimme', 'rawline-stimme', 'dub-siren',
    'glide-sub', 'engine-room'],
  wavetable: ['wavetable-chor', 'wavetable-reese', 'wavetable-supersaw', 'synth-greif', 'synth-greif2', 'bass-banddrive', 'bass-wobble-mod', 'stab'],
  fm: ['fm-bass', 'fm-epiano', 'fm-glocke', 'fm-lead', 'synth-hydra', 'ping'],
  physik: ['saite', 'saite-gitarre', 'saite-harfe', 'saite-klavier', 'saite-karplus', 'resonator-glocke', 'resonator-marimba', 'resonator-metall', 'kamm-goa-zupf', 'synth-golem', 'synth-backline', 'synth-backline-solo'],
  granular: ['granular-pad', 'granular-textur', 'granular-drone', 'synth-sylphe'],
  sampler: ['sampler-fairlight', 'amiga', 'vcsl-grand-piano', 'vcsl-upright-piano', 'vcsl-harpsichord', 'vcsl-pipe-organ', 'vcsl-vibraphone', 'takt-stimme', 'synth-phoenix', 'drums-loft'],
  drums: ['drums-808', 'drums-909', 'drum-synth', 'kick-synth', 'gated-hall-snare', 'metall-hihat', 'metall-crash', 'metall-ride', 'resonator-conga', 'rumble-kick'],
  feedback: ['labor', 'rueckkopplung'],
};

test('PRINZIP_IDS lists the eight synthesis types', () => {
  assert.deepEqual([...PRINZIP_IDS], ['analog', 'wavetable', 'fm', 'physik', 'granular', 'sampler', 'drums', 'feedback']);
});

test('every instrument graph of beispiele/ and beispiele/recipes/ has a prinzip from PRINZIP_IDS, and a clean kategorien.json reports no error', () => {
  const inst = [...listeGraphen(P.beispiele).graphen, ...listeGraphen(P.rezepte).graphen].filter((g) => g.art === 'instrument').map((g) => g.name);
  for (const n of inst) assert.ok(PRINZIP_IDS.includes(kat[n].prinzip), `${n}: prinzip ${kat[n].prinzip}`);
  assert.deepEqual(pruefeKategorien(kat).fehler, []);
});

test('the demo instruments carry the decided prinzip values', () => {
  const soll = Object.fromEntries(Object.entries(DEMO_PRINZIP).flatMap(([p, namen]) => namen.map((n) => [n, p])));
  const demos = listeGraphen(P.beispiele).graphen.filter((g) => g.art === 'instrument').map((g) => g.name).sort();
  assert.deepEqual(demos, Object.keys(soll).sort(), 'the table covers exactly the demo instruments');
  for (const n of demos) assert.equal(kat[n].prinzip, soll[n], n);
});

test('recipe graphs: drums category is drums, a wavetable node is wavetable, the rest is analog; bass-fm, lead-fm and keys-bell (FM from sine operators) are decided fm by hand', () => {
  const fest = { 'bass-fm': 'fm', 'lead-fm': 'fm', 'keys-bell': 'fm' };
  const quellen = new Set(['fm', 'granular', 'sampler', 'saite', 'resonator', 'kamm']);
  for (const g of listeGraphen(P.rezepte).graphen) {
    const arten = new Set(JSON.parse(fs.readFileSync(path.join(P.rezepte, `${g.name}.json`), 'utf8')).knoten.map((k) => k.art));
    assert.ok(![...arten].some((a) => quellen.has(a)), `${g.name}: the rule of the plan has a node type this test does not cover`);
    const soll = fest[g.name] ?? (kat[g.name].kategorie === 'drums' ? 'drums' : arten.has('wavetable') ? 'wavetable' : 'analog');
    assert.equal(kat[g.name].prinzip, soll, g.name);
  }
});

test('GET /graphen entries carry prinzip; a file without it gives entries without it; an invalid one keeps the entry and reports the error', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prinzip-'));
  try {
    const inst = { knoten: [{ id: 'a', art: 'note' }] }, fx = { knoten: [{ id: 'e', art: 'eingang' }] };
    for (const n of ['a-inst', 'b-inst', 'c-inst', 'smp-x', 'ton-x-1', 'ins-x', 'u-sonst']) fs.writeFileSync(path.join(dir, `${n}.json`), JSON.stringify(inst));
    fs.writeFileSync(path.join(dir, 'fx-x.json'), JSON.stringify(fx));
    fs.mkdirSync(path.join(dir, 'panels'));
    const schreibe = (o) => fs.writeFileSync(path.join(dir, 'panels', 'kategorien.json'), JSON.stringify(o));
    schreibe({ 'a-inst': { kategorie: 'bass', prinzip: 'fm', text: 'A.' }, 'b-inst': { kategorie: 'lead', text: 'Old install, no prinzip.' }, 'c-inst': { kategorie: 'pad', prinzip: 'laser', text: 'Bad prinzip.' }, 'fx-x': { kategorie: 'bass', prinzip: 'fm', text: 'ignored' } });
    const g = Object.fromEntries(listeGraphen(dir).graphen.map((e) => [e.name, e]));
    assert.equal(g['a-inst'].prinzip, 'fm');
    assert.equal(g['b-inst'].prinzip, undefined);
    assert.equal(g['b-inst'].kategorie, 'lead', 'the old entry still loads');
    assert.ok(!('prinzip' in g['b-inst']), 'no key without a value');
    assert.equal(g['c-inst'].prinzip, undefined, 'an invalid prinzip is dropped');
    assert.equal(g['c-inst'].kategorie, 'pad', 'but the entry stays');
    assert.equal(g['c-inst'].text, 'Bad prinzip.');
    assert.equal(g['fx-x'].prinzip, undefined, 'effects have none');
    assert.equal(g['u-sonst'].prinzip, undefined, 'a graph without any entry has none (the page files it under Other)');
    for (const n of ['smp-x', 'ton-x-1', 'ins-x']) assert.equal(g[n].prinzip, 'sampler', n);
    const k = ladeKategorien(dir);
    assert.deepEqual(Object.keys(k).sort(), ['a-inst', 'b-inst', 'c-inst', 'fx-x']);
    assert.equal(k['c-inst'].prinzip, undefined);
    assert.deepEqual(pruefeKategorien({ 'c-inst': { kategorie: 'pad', prinzip: 'laser', text: 'x.' } }).fehler, [`c-inst: prinzip must be one of ${PRINZIP_IDS.join(', ')}`]);
    assert.deepEqual(pruefeKategorien({ 'b-inst': { kategorie: 'lead', text: 'x.' } }).fehler, []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('verborgen: optional flag; true is carried, false or absent is not hidden, a non-boolean keeps the entry without the flag and reports', () => {
  const e = (extra) => ({ kategorie: 'lead', text: 'x.', ...extra });
  const r = pruefeKategorien({ a: e({ verborgen: true }), b: e({ verborgen: false }), c: e({}), d: e({ verborgen: 'yes' }), f: e({ verborgen: 1 }) });
  assert.equal(r.gueltig.a.verborgen, true);
  for (const n of ['b', 'c', 'd', 'f']) assert.ok(!('verborgen' in r.gueltig[n]), n);
  assert.deepEqual(r.fehler, ['d: verborgen must be true or false', 'f: verborgen must be true or false']);
  assert.ok(r.gueltig.d && r.gueltig.f, 'the entries stay');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verborgen-'));
  try {
    for (const n of ['h-inst', 'v-inst']) fs.writeFileSync(path.join(dir, `${n}.json`), JSON.stringify({ knoten: [{ id: 'a', art: 'note' }] }));
    fs.mkdirSync(path.join(dir, 'panels'));
    fs.writeFileSync(path.join(dir, 'panels', 'kategorien.json'), JSON.stringify({ 'h-inst': e({ verborgen: true }), 'v-inst': e({}) }));
    const g = Object.fromEntries(listeGraphen(dir).graphen.map((x) => [x.name, x]));
    assert.equal(g['h-inst'].verborgen, true);
    assert.ok(!('verborgen' in g['v-inst']));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('kategorien.json hides exactly the five duplicates and the wavefolder demo, nothing else', () => {
  const versteckt = Object.entries(kat).filter(([, v]) => v.verborgen !== undefined).map(([n, v]) => [n, v.verborgen]);
  assert.deepEqual(versteckt.sort(), ['falter-demo', 'juno-pad-dyn', 'juno-pad-echo', 'juno-pad-hall', 'lead', 'synth-greif2'].map((n) => [n, true]));
  assert.deepEqual(pruefeKategorien(kat).fehler, []);
});

test('stufe: kategorien.json marks exactly the twelve flagships; GET /graphen passes it through; any other value is reported and dropped', () => {
  const kat = JSON.parse(fs.readFileSync(path.join(REPO, 'djk/instruments/modular_dsp/kategorien.json'), 'utf8'));
  const flag = Object.keys(kat).filter((n) => kat[n].stufe !== undefined);
  assert.deepEqual(flag.sort(), ['drum-synth', 'drums-808', 'drums-909', 'synth-golem', 'synth-greif', 'synth-hydra', 'synth-kraken', 'synth-mono', 'synth-neuro', 'synth-phoenix', 'synth-poly', 'synth-sylphe']);
  for (const n of flag) assert.equal(kat[n].stufe, 'flagship', n);
  assert.deepEqual(pruefeKategorien(kat).fehler, []);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stufe-'));
  try {
    for (const n of ['a-inst', 'b-inst', 'c-inst']) fs.writeFileSync(path.join(dir, `${n}.json`), JSON.stringify({ knoten: [{ id: 'a', art: 'note' }] }));
    fs.mkdirSync(path.join(dir, 'panels'));
    fs.writeFileSync(path.join(dir, 'panels', 'kategorien.json'), JSON.stringify({ 'a-inst': { kategorie: 'bass', prinzip: 'fm', stufe: 'flagship', text: 'A.' }, 'b-inst': { kategorie: 'lead', text: 'B.' }, 'c-inst': { kategorie: 'pad', stufe: 'pro', text: 'C.' } }));
    const g = Object.fromEntries(listeGraphen(dir).graphen.map((e) => [e.name, e]));
    assert.equal(g['a-inst'].stufe, 'flagship');
    assert.ok(!('stufe' in g['b-inst']), 'absent = simple, no key');
    assert.ok(!('stufe' in g['c-inst']) && g['c-inst'].text === 'C.', 'an invalid value is dropped, the entry stays');
    assert.deepEqual(pruefeKategorien({ 'c-inst': { kategorie: 'pad', stufe: 'pro', text: 'x.' } }).fehler, ['c-inst: stufe must be "flagship" or absent']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---- picker fields: sample, anzeige, tags; every instrument is filed; generated sample devices carry readable names ----

const PRINZIP_BEKANNT = [...PRINZIP_IDS];
test('every instrument of the repo catalog has a known prinzip and a known kategorie', () => {
  const inst = [...listeGraphen(P.beispiele).graphen, ...listeGraphen(P.rezepte).graphen].filter((g) => g.art === 'instrument');
  assert.ok(inst.length >= 100);
  for (const g of inst) {   // the demo folders carry no panels/kategorien.json of their own: the repo file is the catalog
    assert.ok(PRINZIP_BEKANNT.includes(kat[g.name]?.prinzip), `${g.name}: prinzip ${kat[g.name]?.prinzip}`);
    assert.ok(KATEGORIE_IDS.includes(kat[g.name]?.kategorie), `${g.name}: kategorie ${kat[g.name]?.kategorie}`);
  }
  assert.ok(PRINZIP_BEKANNT.includes(kat['fm-glocke-hoch'].prinzip) && KATEGORIE_IDS.includes(kat['fm-glocke-hoch'].kategorie));
});

test('vcsl-* carry sample and a readable name; keys-bell is FM; the effect graphs carry no instrument field', () => {
  const vcsl = Object.keys(kat).filter((n) => n.startsWith('vcsl-'));
  assert.equal(vcsl.length, 5);
  for (const n of vcsl) { assert.equal(kat[n].sample, true, n); assert.match(kat[n].anzeige, /\(VCSL\)$/, n); }
  assert.equal(kat['keys-bell'].prinzip, 'fm');
  for (const g of [...listeGraphen(P.beispiele).graphen, ...listeGraphen(P.rezepte).graphen].filter((x) => x.art === 'effekt')) {
    for (const f of ['kategorie', 'prinzip', 'stufe', 'text', 'sample', 'anzeige', 'tags', 'verborgen']) assert.ok(!(f in g), `${g.name} (effect) has ${f}`);
  }
});

test('sample, anzeige and tags: right types are carried, wrong ones are reported and dropped, the entry stays', () => {
  const e = (extra) => ({ kategorie: 'keys', text: 'x.', ...extra });
  const r = pruefeKategorien({ a: e({ sample: true, anzeige: 'Grand', tags: ['piano', 'acoustic'] }), b: e({ sample: 'yes', anzeige: 7, tags: 'piano' }), c: e({ anzeige: 'x'.repeat(41), tags: ['ok', ''] }), d: e({ anzeige: '' }) });
  assert.deepEqual(r.gueltig.a, { kategorie: 'keys', text: 'x.', sample: true, anzeige: 'Grand', tags: ['piano', 'acoustic'] });
  for (const n of ['b', 'c', 'd']) for (const f of ['sample', 'anzeige', 'tags']) assert.ok(!(f in r.gueltig[n]), `${n}.${f}`);
  assert.deepEqual(r.fehler, ['b: sample must be true or false', 'b: anzeige must be 1..40 characters', 'b: tags must be a list of words of 1..20 characters',
    'c: anzeige must be 1..40 characters', 'c: tags must be a list of words of 1..20 characters', 'd: anzeige must be 1..40 characters']);
  assert.deepEqual(pruefeKategorien(kat).fehler, []);
});

test('catalog sources are named by their catalog row; no catalog: the time of the cut; equal names are told apart by that time, never by a bare count', () => {
  const sha = (c) => c.repeat(64);
  const sampler = schnittAblage([
    { id: 'perc-3-aa37', name: 'Perc 3', quelle: { art: 'katalog', ref: sha('a') }, erstellt: '2026-12-03T10:36:40.034Z' },
    { id: 'perc-3-e1c0', name: 'Perc 3', quelle: { art: 'katalog', ref: sha('b') }, erstellt: '2026-12-03T10:33:40.973Z' },
    { id: 'clap-79f6', name: 'Clap', quelle: { art: 'katalog', ref: sha('c') }, erstellt: '2026-12-03T10:33:41.000Z' },
    { id: 'clap-8116', name: 'Clap', quelle: { art: 'katalog', ref: sha('d') }, erstellt: '2026-12-03T10:36:41.000Z' },
  ]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'anzeige-kat-'));
  try {
    for (const n of ['smp-perc-3-aa37', 'smp-perc-3-e1c0', 'smp-clap-79f6', 'smp-clap-8116']) fs.writeFileSync(path.join(dir, `${n}.json`), JSON.stringify({ knoten: [{ id: 'a', art: 'note' }] }));
    const zeilen = { [sha('a')]: 'Perc Hardfist', [sha('b')]: 'Perc Plastic 1', [sha('c')]: 'Clap Trap Layer', [sha('d')]: 'Clap Trap Layer' };
    const an = (o) => Object.fromEntries(listeGraphen(dir, { ordner: sampler, ...o }).graphen.map((e) => [e.name, e.anzeige]));
    const mit = an({ katalogName: (s) => zeilen[s] ?? null });
    assert.equal(mit['smp-perc-3-aa37'], 'Perc 3 \u00b7 Perc Hardfist');
    assert.equal(mit['smp-perc-3-e1c0'], 'Perc 3 \u00b7 Perc Plastic 1');
    assert.equal(mit['smp-clap-79f6'], 'Clap \u00b7 Clap Trap Layer \u00b7 12-03 10:33', 'the same sample cut twice: told apart by the time');
    assert.equal(mit['smp-clap-8116'], 'Clap \u00b7 Clap Trap Layer \u00b7 12-03 10:36');
    const ohne = an({});
    assert.equal(ohne['smp-perc-3-aa37'], 'Perc 3 \u00b7 12-03 10:36', 'no catalog: the time of the cut');
    assert.equal(ohne['smp-perc-3-e1c0'], 'Perc 3 \u00b7 12-03 10:33');
    const wirft = an({ katalogName: () => { throw new Error('catalog damaged'); } });
    assert.equal(wirft['smp-perc-3-aa37'], 'Perc 3 \u00b7 12-03 10:36', 'an unreadable catalog does not break the list');
    for (const a of [mit, ohne, wirft]) { assert.ok(!Object.values(a).some((v) => /\(\d\)$/.test(v)), 'no bare count'); assert.equal(new Set(Object.values(a)).size, 4); }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(sampler, { recursive: true, force: true }); }
});

function schnittAblage(schnitte) {
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'schnitte-'));
  for (const s of schnitte) {
    fs.mkdirSync(path.join(ordner, s.id));
    fs.writeFileSync(path.join(ordner, s.id, 'schnitt.json'), JSON.stringify({ schema: 1, bpm: 120, beats: 4, frames: 96000, methode: 'raster', grenzen: [0, 48000, 96000], guete: [{}, {}], erstellt: '2026-12-01T00:00:00Z', ...s }));
  }
  return ordner;
}

test('generated sample devices: sample flag, readable anzeige (two cuts of one name from different sources stay apart), tk hidden', () => {
  const sampler = schnittAblage([
    { id: 'perc-3-aa37', name: 'Perc 3', quelle: { art: 'katalog', ref: 'a'.repeat(64) } },
    { id: 'perc-3-e1c0', name: 'Perc 3', quelle: { art: 'katalog', ref: 'b'.repeat(64) } },
    { id: 'kick-1111', name: 'Kick', quelle: { art: 'datei', ref: 'Battery 4/Kits/Wobble Kit.wav' } },
    { id: 'kick-2222', name: 'Kick', quelle: { art: 'loop', ref: 'sr-brk-c' } },
  ]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'anzeige-'));
  try {
    const inst = { knoten: [{ id: 'a', art: 'note' }] };
    for (const n of ['smp-perc-3-aa37', 'smp-perc-3-e1c0', 'smp-kick-1111', 'smp-kick-2222', 'tk-kick-1111', 'smp-weg-0000', 'ton-x-1', 'ins-nirgends', 'normal']) fs.writeFileSync(path.join(dir, `${n}.json`), JSON.stringify(inst));
    const g = Object.fromEntries(listeGraphen(dir, { ordner: sampler }).graphen.map((e) => [e.name, e]));
    assert.equal(g['smp-perc-3-aa37'].anzeige, 'Perc 3 \u00b7 12-01 00:00', 'a catalog source without a catalog: the time of the cut');
    assert.equal(g['smp-perc-3-e1c0'].anzeige, 'Perc 3 \u00b7 12-01 00:00 (2)', 'equal in every respect: the last resort is a count');
    assert.equal(g['smp-kick-1111'].anzeige, 'Kick \u00b7 Wobble Kit');
    assert.equal(g['smp-kick-2222'].anzeige, 'Kick \u00b7 sr-brk-c');
    assert.equal(g['tk-kick-1111'].anzeige, 'Kick \u00b7 Wobble Kit (TAKT)');
    assert.equal(g['smp-weg-0000'].anzeige, 'Sliced sample \u00b7 weg-0000', 'a missing cut still gets a name');
    for (const n of ['smp-perc-3-aa37', 'smp-kick-1111', 'tk-kick-1111', 'ton-x-1', 'ins-nirgends']) assert.equal(g[n].sample, true, n);
    assert.ok(!('sample' in g.normal) && !('anzeige' in g.normal));
    assert.equal(g['tk-kick-1111'].verborgen, true);
    for (const n of Object.keys(g)) { if (g[n].anzeige) assert.ok(g[n].anzeige.length <= 40, n); if (n.startsWith('smp-')) assert.ok(!g[n].verborgen, n); }
    const namen = Object.values(g).map((e) => e.anzeige).filter(Boolean);
    assert.equal(new Set(namen).size, namen.length, 'every anzeige is unique');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(sampler, { recursive: true, force: true }); }
});

test('kategorien.json fields sample, anzeige and tags reach the GET /graphen entry of an instrument', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'felder-'));
  try {
    for (const n of ['a-inst', 'b-inst']) fs.writeFileSync(path.join(dir, `${n}.json`), JSON.stringify({ knoten: [{ id: 'a', art: 'note' }] }));
    fs.mkdirSync(path.join(dir, 'panels'));
    fs.writeFileSync(path.join(dir, 'panels', 'kategorien.json'), JSON.stringify({ 'a-inst': { kategorie: 'keys', text: 'A.', sample: true, anzeige: 'A (lib)', tags: ['x', 'y'] }, 'b-inst': { kategorie: 'bass', text: 'B.' } }));
    const g = Object.fromEntries(listeGraphen(dir).graphen.map((e) => [e.name, e]));
    assert.equal(g['a-inst'].sample, true); assert.equal(g['a-inst'].anzeige, 'A (lib)'); assert.deepEqual(g['a-inst'].tags, ['x', 'y']);
    assert.ok(!('sample' in g['b-inst']) && !('tags' in g['b-inst']));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
