// Wave 28 G2: a graph that plays ONE pitch until a key-follow knob is opened says so (`tonhoehe: {folgt_noten: false, knopf}`), read from the graph file by
// evaluating the pitch inputs at two notes. Nothing is claimed for a graph that follows the notes or that the evaluation cannot read.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tonhoeheVon } from '../graphs_tonhoehe.ts';

const REZEPTE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'instruments', 'modular_dsp', 'demos', 'recipes');
const lies = (n) => JSON.parse(fs.readFileSync(path.join(REZEPTE, `${n}.json`), 'utf8'));
const G = (knoten, kanten, namen = {}) => ({ format: 'baukasten/2', name: 'g', stimmen: 1, regler_namen: namen, knoten: [{ id: 'note', art: 'note' }, ...knoten, { id: 'aus', art: 'ausgang' }], kanten });

test('the four factory percussion graphs with a Key follow knob play one pitch until it is opened; the knob is named with its default 0', () => {
  assert.deepEqual(tonhoeheVon(lies('percussion-conga')), { folgt_noten: false, knopf: { nr: 5, name: 'Key follow', vorgabe: 0 } });
  assert.deepEqual(tonhoeheVon(lies('percussion-tom')), { folgt_noten: false, knopf: { nr: 6, name: 'Key follow', vorgabe: 0 } });
  assert.deepEqual(tonhoeheVon(lies('percussion-metallic')), { folgt_noten: false, knopf: { nr: 5, name: 'Key follow', vorgabe: 0 } });
  assert.deepEqual(tonhoeheVon(lies('percussion-rim')), { folgt_noten: false, knopf: { nr: 5, name: 'Key follow', vorgabe: 0 } }, 'a noise graph: the knob moves the cutoff with the key');
});

test('graphs that follow the keys say nothing (lead-fm, bass-sub, pad-atmosphere)', () => {
  for (const n of ['lead-fm', 'bass-sub', 'pad-atmosphere', 'keys-organ']) assert.equal(tonhoeheVon(lies(n)), null, n);
});

test('the same graph with the knob open by default follows: nothing to say', () => {
  const g = lies('percussion-conga');
  g.knoten.find((k) => k.id === 'k_key_follow').vorgabe = 1;
  assert.equal(tonhoeheVon(g), null);
});

test('an oscillator on a fixed pitch without any knob: folgt_noten false and no knob', () => {
  const fest = G([{ id: 'o', art: 'puls', hz: 100 }], [{ von: 'o.aus', nach: 'aus.l' }]);
  assert.deepEqual(tonhoeheVon(fest), { folgt_noten: false });
  const konst = G([{ id: 'k', art: 'konst', wert: 80 }, { id: 'o', art: 'sinus' }], [{ von: 'k.aus', nach: 'o.hz' }, { von: 'o.aus', nach: 'aus.l' }]);
  assert.deepEqual(tonhoeheVon(konst), { folgt_noten: false });
});

test('note.hz straight to an oscillator, through a transpose block or through a glide follows', () => {
  const d = G([{ id: 'o', art: 'saege' }], [{ von: 'note.hz', nach: 'o.hz' }, { von: 'o.aus', nach: 'aus.l' }]);
  assert.equal(tonhoeheVon(d), null);
  const t = G([{ id: 't', art: 'transponiere', st: 7 }, { id: 'o', art: 'saege' }], [{ von: 'note.hz', nach: 't.hz' }, { von: 't.aus', nach: 'o.hz' }, { von: 'o.aus', nach: 'aus.l' }]);
  assert.equal(tonhoeheVon(t), null);
  const gl = G([{ id: 'g', art: 'glatt' }, { id: 'o', art: 'saege' }], [{ von: 'note.hz', nach: 'g.x' }, { von: 'g.aus', nach: 'o.hz' }, { von: 'o.aus', nach: 'aus.l' }]);
  assert.equal(tonhoeheVon(gl), null);
});

test('a note that reaches the pitch only through a block the evaluation cannot read says nothing (no guess)', () => {
  const g = G([{ id: 'x', art: 'trommeln' }, { id: 'o', art: 'saege' }], [{ von: 'note.hz', nach: 'x.hz' }, { von: 'x.l', nach: 'o.hz' }, { von: 'o.aus', nach: 'aus.l' }]);
  assert.equal(tonhoeheVon(g), null);
});

test('two knobs open the follow: the one named like a key follow is chosen; two unnamed ones give no knob', () => {
  const g = (namen) => G([{ id: 'k1', art: 'regler', nr: 1, min: 0, max: 1, vorgabe: 0 }, { id: 'k2', art: 'regler', nr: 2, min: 0, max: 1, vorgabe: 0 }, { id: 'm1', art: 'mul' }, { id: 'm2', art: 'mul' },
    { id: 'a', art: 'add' }, { id: 'o', art: 'saege' }],
  [{ von: 'note.hz', nach: 'm1.a' }, { von: 'k1.aus', nach: 'm1.b' }, { von: 'note.hz', nach: 'm2.a' }, { von: 'k2.aus', nach: 'm2.b' }, { von: 'm1.aus', nach: 'a.a' }, { von: 'm2.aus', nach: 'a.b' },
    { von: 'a.aus', nach: 'o.hz' }, { von: 'o.aus', nach: 'aus.l' }], namen);
  assert.deepEqual(tonhoeheVon(g({ 1: 'Wobble', 2: 'Key follow' })), { folgt_noten: false, knopf: { nr: 2, name: 'Key follow', vorgabe: 0 } });
  assert.deepEqual(tonhoeheVon(g({ 1: 'A', 2: 'B' })), { folgt_noten: false });
});

test('an effect graph, a graph without a pitch input and broken input say nothing and never throw', () => {
  assert.equal(tonhoeheVon({ knoten: [{ id: 'e', art: 'eingang' }, { id: 'o', art: 'saege', hz: 100 }, { id: 'a', art: 'ausgang' }], kanten: [] }), null);
  assert.equal(tonhoeheVon(G([{ id: 'r', art: 'rauschen' }], [{ von: 'r.aus', nach: 'aus.l' }])), null);
  for (const x of [null, 3, {}, { knoten: 'x' }, { knoten: [null, { art: 'saege' }], kanten: 'x' }]) assert.doesNotThrow(() => tonhoeheVon(x));
});

test('factory graphs: the four percussion graphs have the knob, the ten others never read note.hz at all (drums, risers, noise, shaker); all other graphs follow', () => {
  const alle = fs.readdirSync(REZEPTE).filter((f) => f.endsWith('.json') && f !== 'MANIFEST.json').map((f) => f.replace(/\.json$/, ''));
  const gemeldet = alle.filter((n) => tonhoeheVon(lies(n)) !== null).sort();
  const mitKnopf = gemeldet.filter((n) => tonhoeheVon(lies(n)).knopf);
  assert.deepEqual(mitKnopf, ['percussion-conga', 'percussion-metallic', 'percussion-rim', 'percussion-tom']);
  const ohne = gemeldet.filter((n) => !mitKnopf.includes(n));
  assert.deepEqual(ohne, ['drums-clap', 'drums-cymbal', 'drums-hihat', 'drums-kick', 'drums-snare', 'fx-downlifter', 'fx-impact', 'fx-noise', 'fx-riser', 'percussion-shaker']);
  for (const n of ohne) assert.equal(lies(n).kanten.some((e) => e.von === 'note.hz'), false, `${n} never reads the note's pitch`);
});

const DEMOS = path.resolve(REZEPTE, '..');
test('demo graphs whose pitch reaches a sound maker outside the table (paula, phoenix) say nothing, whatever their filters do', () => {
  for (const n of ['amiga', 'synth-phoenix']) assert.equal(tonhoeheVon(JSON.parse(fs.readFileSync(path.join(DEMOS, `${n}.json`), 'utf8'))), null, n);
});

test('the running knob position decides: the key follow knob open follows, closed still says it', () => {
  const g = lies('percussion-conga');
  assert.equal(tonhoeheVon(g, new Map([[5, 1]])), null, 'knob 5 open: the graph follows the keys');
  assert.equal(tonhoeheVon(g, new Map([[5, 0]])).folgt_noten, false);
});
