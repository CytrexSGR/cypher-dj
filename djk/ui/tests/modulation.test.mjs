// Modulation matrix, page-server side: read and write the `modulation` slots of a graph file (modulation.ts). Temporary folder, no server.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { liesModulation, schreibeModulation, modulationFehler } from '../modulation.ts';

const GRAPH = { format: 'baukasten/2', name: 'g', stimmen: 1, knoten: [{ id: 'lfo', art: 'lfo' }, { id: 'f', art: 'svf' }, { id: 'o', art: 'ausgang' }], kanten: [] };
const SLOT = { quelle: 'lfo.aus', ziel: 'f.cutoff', tiefe: 0.4 };
const ordner = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mod-')); fs.writeFileSync(path.join(d, 'g.json'), JSON.stringify(GRAPH)); return d; };
const ids = new Set(['lfo', 'f', 'o']);

test('a graph without modulation reads as an empty list', () => {
  const r = liesModulation('g', ordner());
  assert.equal(r.code, 200);
  assert.deepEqual(r.j.slots, []);
});

test('writing makes the graph baukasten/3 and the slots read back with mod_id', () => {
  const d = ordner();
  const w = schreibeModulation('g', [SLOT, { ...SLOT, quelle: 'regler:k3', tiefe: -0.2 }], undefined, d);
  assert.equal(w.code, 200); assert.equal(w.j.anzahl, 2); assert.equal(w.j.format, 'baukasten/3');
  const r = liesModulation('g', d);
  assert.deepEqual(r.j.slots.map((s) => s.mod_id), [1, 2]);
  assert.equal(r.j.slots[1].quelle, 'regler:k3');
  assert.equal(JSON.parse(fs.readFileSync(path.join(d, 'g.json'), 'utf8')).knoten.length, 3);
});

test('als writes a copy and leaves the original; an existing name is refused', () => {
  const d = ordner();
  const w = schreibeModulation('g', [SLOT], 'g2', d);
  assert.equal(w.code, 200); assert.equal(w.j.kopie_von, 'g');
  assert.equal(JSON.parse(fs.readFileSync(path.join(d, 'g.json'), 'utf8')).modulation, undefined);
  assert.equal(JSON.parse(fs.readFileSync(path.join(d, 'g2.json'), 'utf8')).name, 'g2');
  assert.equal(schreibeModulation('g', [SLOT], 'g2', d).code, 409);
});

test('an empty list removes the modulation', () => {
  const d = ordner();
  schreibeModulation('g', [SLOT], undefined, d);
  schreibeModulation('g', [], undefined, d);
  assert.equal(JSON.parse(fs.readFileSync(path.join(d, 'g.json'), 'utf8')).modulation, undefined);
});

test('errors name slot index, field and reason', () => {
  assert.match(modulationFehler([SLOT, { ...SLOT, tiefe: 2 }], ids), /^slots\[1\]\.tiefe: a number from -1 to 1/);
  assert.match(modulationFehler([{ ...SLOT, ziel: 'x.cutoff' }], ids), /^slots\[0\]\.ziel: 'x\.cutoff': unknown block 'x'/);
  assert.match(modulationFehler([{ ...SLOT, quelle: 'regler:k65' }], ids), /^slots\[0\]\.quelle: .*regler:k64/);
  assert.match(modulationFehler([{ ...SLOT, kurve: 'zack' }], ids), /^slots\[0\]\.kurve: /);
  assert.match(modulationFehler([{ ...SLOT, via_tiefe: 0.5 }], ids), /^slots\[0\]\.via_tiefe: via_tiefe needs via/);
  assert.match(modulationFehler([{ ...SLOT, zufall: 1 }], ids), /^slots\[0\]\.zufall: unknown field/);
  assert.match(modulationFehler(new Array(65).fill(SLOT), ids), /at most 64/);
  assert.equal(modulationFehler([SLOT], ids), null);
});

test('the takt source takt:<beats>[:form] is accepted on a voice and a scene slot, a bad one is named', () => {
  for (const q of ['takt:1', 'takt:0.25', 'takt:4:sinus', 'takt:1:saege', 'takt:2:dreieck', 'takt:256:quadrat']) assert.equal(modulationFehler([{ ...SLOT, quelle: q }], ids), null, q);
  assert.equal(modulationFehler([{ ...SLOT, quelle: 'takt:1:saege', ebene: 'szene' }], ids), null);
  assert.equal(modulationFehler([{ ...SLOT, quelle: 'regler:k1', via: 'takt:1' }], ids), null);
  for (const q of ['takt:0', 'takt:-1', 'takt:257', 'takt:', 'takt', 'takt:abc', 'takt:1:rauschen', 'takt:1:saege:x', 'takt:1e2', 'takt:.5', 'takt:1.']) {
    assert.match(modulationFehler([{ ...SLOT, quelle: q }], ids), /^slots\[0\]\.quelle: .*takt/, q);
  }
  assert.match(modulationFehler([{ ...SLOT, quelle: 'takt:0' }], null), /takt:<beats>/);
});

test('refused writes leave the file untouched; unknown graph is 404, bad name 400', () => {
  const d = ordner();
  const vorher = fs.readFileSync(path.join(d, 'g.json'), 'utf8');
  const w = schreibeModulation('g', [{ ...SLOT, tiefe: 'viel' }], undefined, d);
  assert.equal(w.code, 400); assert.match(String(w.j.text), /^slots\[0\]\.tiefe/);
  assert.equal(fs.readFileSync(path.join(d, 'g.json'), 'utf8'), vorher);
  assert.equal(liesModulation('nix', d).code, 404);
  assert.equal(liesModulation('../g', d).code, 400);
});

test('review R10: takt beats are judged as the engine does (parsed as f32): a value that rounds to 0 is refused, one that rounds to 256 is accepted', () => {
  assert.match(modulationFehler([{ ...SLOT, quelle: 'takt:0.00000000000000000000000000000000000000000000001' }], ids), /^slots\[0\]\.quelle: .*takt/);
  assert.equal(modulationFehler([{ ...SLOT, quelle: 'takt:256.00000001' }], ids), null);
  assert.match(modulationFehler([{ ...SLOT, quelle: 'takt:256.01' }], ids), /^slots\[0\]\.quelle: .*takt/);
});
