// Modulation view, server side: the target/source catalog read route (GET /graphen/modulation_katalog, modulation_catalog.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { liesKatalog } from '../modulation_catalog.ts';
import { stapel } from './support/media_library.mjs';
import { ruf } from './support/proj_stack.mjs';

const GRAPH = { format: 'baukasten/2', name: 'g', stimmen: 1, regler_namen: { 1: 'Cutoff' },
  knoten: [{ id: 'n', art: 'note' }, { id: 'k', art: 'regler', nr: 1, min: 0, max: 1 }, { id: 'l', art: 'lfo' }, { id: 'f', art: 'svf' }, { id: 'o', art: 'ausgang' }],
  kanten: [{ von: 'k.aus', nach: 'f.cutoff' }] };
const ordner = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'modkat-')); fs.writeFileSync(path.join(d, 'g.json'), JSON.stringify(GRAPH)); fs.writeFileSync(path.join(d, 'kaputt.json'), '{ nein'); return d; };

test('catalog: sources and engine targets of a graph, the feeding knob named', () => {
  const r = liesKatalog('g', ordner());
  assert.equal(r.code, 200);
  assert.ok(r.j.quellen.some((q) => q.id === 'l.aus' && q.bipolar === true));
  assert.ok(r.j.quellen.some((q) => q.id === 'regler:k1'));
  const z = r.j.ziele.find((x) => x.id === 'f.cutoff');
  assert.equal(z.knopf, 1);
  assert.equal(r.j.ziele.some((x) => x.id === 'f.x'), false);
});

test('catalog: bad name 400, unknown or broken graph 404', () => {
  const d = ordner();
  assert.equal(liesKatalog('../g', d).code, 400);
  assert.equal(liesKatalog('nix', d).code, 404);
  assert.equal(liesKatalog('kaputt', d).code, 404);
});

test('route GET /graphen/modulation_katalog answers from the graph folder', async (t) => {
  const alt = process.env.CYPHERDJ_BK_ORDNER;
  process.env.CYPHERDJ_BK_ORDNER = ordner();
  t.after(() => { if (alt === undefined) delete process.env.CYPHERDJ_BK_ORDNER; else process.env.CYPHERDJ_BK_ORDNER = alt; });
  const { url } = await stapel(t);
  const ja = await ruf(url, 'GET', '/graphen/modulation_katalog?name=g');
  assert.equal(ja.code, 200);
  assert.equal(ja.j.name, 'g');
  assert.ok(ja.j.ziele.length > 0);
  assert.equal((await ruf(url, 'GET', '/graphen/modulation_katalog?name=nix')).code, 404);
});

test('catalog: the takt source (bar-locked, phase from the host beat) is described and pinned to the Rust parser', () => {
  const r = liesKatalog('g', ordner());
  assert.deepEqual(r.j.takt_quelle.formen, ['sinus', 'dreieck', 'saege', 'quadrat']);
  assert.equal(r.j.takt_quelle.beats_max, 256);
  assert.equal(r.j.takt_quelle.bipolar, true);
  const rust = fs.readFileSync(new URL('../../instruments/modular_dsp/src/modmatrix.rs', import.meta.url), 'utf8');
  const formen = /const TAKT_FORMEN: \[&str; \d+\] = \[([^\]]*)\]/.exec(rust)[1].split(',').map((s) => s.trim().replace(/"/g, ''));
  assert.deepEqual(r.j.takt_quelle.formen, formen, 'order = the lfo form number');
  assert.equal(r.j.takt_quelle.beats_max, Number(/const TAKT_MAX: f32 = ([\d.]+);/.exec(rust)[1]));
});
