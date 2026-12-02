// Break chops are findable: a cut that reads as a chopped break says so in the graph catalogue (text and role), in the cut row and in the cut search.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { listeGraphen } from '../graphs.ts';
import { legeSchnitt } from '../sampler/schnitt.ts';
import { breakText, istBreakSchnitt } from '../sampler/schnitt_kind.ts';
import { schnittKurz } from '../areas/sampler/area.ts';
import { baueQuellen, suche } from '../suche.ts';

const wurzeln = [];
function neueDirs() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'smp-brk-'));
  wurzeln.push(root);
  const d = { root, ordner: path.join(root, 'sampler'), bk: path.join(root, 'bk'), loops: path.join(root, 'loops'), module: path.join(root, 'module') };
  for (const p of [d.ordner, d.bk, d.loops, d.module]) fs.mkdirSync(p);
  return d;
}
after(() => { for (const r of wurzeln) fs.rmSync(r, { recursive: true, force: true }); });
function schreibeLoop(d, name, beats) {
  const frames = beats * 22500, roh = new Float32Array(frames * 2);
  for (let i = 0; i < frames; i++) { roh[i * 2] = i % 7000 < 200 ? 0.8 : 0.01; roh[i * 2 + 1] = roh[i * 2]; }
  fs.mkdirSync(path.join(d.loops, name));
  fs.writeFileSync(path.join(d.loops, name, 'loop.f32'), Buffer.from(roh.buffer));
  fs.writeFileSync(path.join(d.loops, name, 'loop.json'), JSON.stringify({ schema: 1, name, bpm: 128, beats, frames, datei: 'loop.f32', quelle: 'cypher' }));
}
const mitStore = (d, f) => {
  const alt = process.env.CYPHERDJ_SAMPLER;
  process.env.CYPHERDJ_SAMPLER = d.ordner;
  try { return f(); } finally { if (alt === undefined) delete process.env.CYPHERDJ_SAMPLER; else process.env.CYPHERDJ_SAMPLER = alt; }
};
const s = (name, extra = {}) => ({ schema: 1, id: 'x-1', name, quelle: { art: 'loop', ref: name }, bpm: 174, beats: 16, frames: 1, methode: 'anschlag',
  grenzen: [0, 1, 2, 3, 4], guete: [], erstellt: '', ...extra });

test('a cut reads as a break by its name or its source, with at least two slices', () => {
  for (const n of ['sr-brk-c', 'Break Scatty 174 bpm', 'amen_chop', 'DnB Breakbeat 2', 'Brk1']) assert.equal(istBreakSchnitt(s(n)), true, n);
  for (const n of ['komp-roh-drums', 'acid-groove-1', 'broken-piano', 'breaker', 'cypher-stimme']) assert.equal(istBreakSchnitt(s(n)), false, n);
  assert.equal(istBreakSchnitt(s('x', { quelle: { art: 'datei', ref: 'Live Core Library/Loops/Drums/Full/Break Scatty 174 bpm.wav' } })), true, 'the source file name counts');
  assert.equal(istBreakSchnitt(s('Break', { grenzen: [0, 1] })), false, 'one slice is a hit, not a chopped break');
});

test('the break text names the slices and the note rule and stays within the 90 characters of a category text', () => {
  const t = breakText(s('sr-brk-c', { grenzen: Array.from({ length: 34 }, (_, i) => i) }));
  assert.equal(t, 'Break chops: sr-brk-c, 33 slices, note n-1 = slice n');
  const lang = breakText(s('Break '.padEnd(60, 'x')));
  assert.ok(lang.length <= 90, lang);
  assert.match(lang, /4 slices, note n-1 = slice n$/);
});

test('graphen lists a break cut as a drums-role sampler instrument with the break text; any other cut stays as it was', () => {
  const d = neueDirs();
  schreibeLoop(d, 'sr-brk-x', 8); schreibeLoop(d, 'pad-x', 8);
  const brk = legeSchnitt({ quelle: { art: 'loop', ref: 'sr-brk-x' }, methode: 'raster', optionen: { scheiben: 16 } }, d);
  const pad = legeSchnitt({ quelle: { art: 'loop', ref: 'pad-x' } }, d);
  mitStore(d, () => {
    const l = listeGraphen(d.bk, { ordner: d.ordner }).graphen;
    const b = l.find((x) => x.name === `smp-${brk.id}`), p = l.find((x) => x.name === `smp-${pad.id}`);
    assert.deepEqual([b.kategorie, b.prinzip, b.text], ['drums', 'sampler', 'Break chops: sr-brk-x, 16 slices, note n-1 = slice n']);
    assert.deepEqual([p.kategorie, p.prinzip, p.text], ['sampler', 'sampler', 'Slices of pad-x']);
  });
});

test('the cut row carries art and text for a break only; the search finds a break by the word break', async () => {
  const d = neueDirs();
  schreibeLoop(d, 'sr-brk-x', 8); schreibeLoop(d, 'pad-x', 8);
  const brk = legeSchnitt({ quelle: { art: 'loop', ref: 'sr-brk-x' }, methode: 'raster', optionen: { scheiben: 16 } }, d);
  const pad = legeSchnitt({ quelle: { art: 'loop', ref: 'pad-x' } }, d);
  const zb = schnittKurz(brk), zp = schnittKurz(pad);
  assert.deepEqual([zb.art, zb.text], ['break', 'Break chops: sr-brk-x, 16 slices, note n-1 = slice n']);
  assert.equal('art' in zp || 'text' in zp, false);
  const q = baueQuellen({ katalog: null, fehlend: () => [], rang: () => 0, zeile: (z) => z, graphen: () => [], instrumente: () => [], schnitte: () => [zb, zp], presets: () => [], module: () => [] });
  const r = await suche(q, { q: 'break', je: 5, passt: null }, ['schnitte']);
  assert.deepEqual(r.gruppen[0].treffer.map((x) => x.id), [brk.id]);
  const r2 = await suche(q, { q: 'pad', je: 5, passt: null }, ['schnitte']);
  assert.deepEqual(r2.gruppen[0].treffer.map((x) => x.id), [pad.id]);
});
