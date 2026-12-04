// Wave 22 E1: a Baukasten graph whose sample file (a `datei` node such as the spring impulse of fx-texture) is not in <graph folder>/samples makes the
// core refuse the whole playback (receipt 6 format). The page server refuses it at the command, naming the graph and the file.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { graphDateien, graphDateiFehlt } from '../graphs.ts';
import { fuehreListeAus, BefehlFehler } from '../project/commands.ts';
import { neuesProjekt } from '../project/model.ts';

const ordner = fs.mkdtempSync(path.join(process.env.TMPDIR ?? os.tmpdir(), 'bkdatei-'));
const graph = (knoten) => JSON.stringify({ format: 'cypher-modular/1', name: 'x', knoten, kanten: [] });
fs.writeFileSync(path.join(ordner, 'mit-ir.json'), graph([{ id: 'note', art: 'note' }, { id: 'f', art: 'faltung', datei: 'feder-ir.f32' }, { id: 'aus', art: 'ausgang' }]));
fs.writeFileSync(path.join(ordner, 'ohne.json'), graph([{ id: 'note', art: 'note' }, { id: 'aus', art: 'ausgang' }]));
fs.writeFileSync(path.join(ordner, 'zwei.json'), graph([{ id: 'a', art: 'sampler', datei: 'a.f32' }, { id: 'b', art: 'faltung', datei: 'b.f32' }, { id: 'aus', art: 'ausgang' }]));
fs.mkdirSync(path.join(ordner, 'samples'));

test('graphDateien lists the sample files of a graph; unknown or plain graphs list none', () => {
  assert.deepEqual(graphDateien('mit-ir', ordner), ['feder-ir.f32']);
  assert.deepEqual(graphDateien('ohne', ordner), []);
  assert.deepEqual(graphDateien('gibt-es-nicht', ordner), []);
});

test('graphDateiFehlt names the files that are not in samples/ (negative control: present file is not named)', () => {
  assert.deepEqual(graphDateiFehlt('mit-ir', ordner), ['feder-ir.f32']);
  assert.deepEqual(graphDateiFehlt('ohne', ordner), []);
  fs.writeFileSync(path.join(ordner, 'samples', 'a.f32'), 'x');
  assert.deepEqual(graphDateiFehlt('zwei', ordner), ['b.f32']);
  fs.writeFileSync(path.join(ordner, 'samples', 'feder-ir.f32'), 'x');
  assert.deepEqual(graphDateiFehlt('mit-ir', ordner), []);
  fs.rmSync(path.join(ordner, 'samples', 'feder-ir.f32'));
});

test('spur_neu and spur_aendern refuse a graph with a missing sample file as graph_datei_fehlt, with graph and file in the detail', () => {
  const ctx = { graphArt: () => 'instrument', graphDatei: (n) => graphDateiFehlt(n, ordner) };
  const bk = (g) => ({ art: 'intern', name: 'bk', graph: g, parameter: {} });
  const lehntAb = (fn) => assert.throws(fn, (e) => e instanceof BefehlFehler && e.grund === 'graph_datei_fehlt' && /mit-ir/.test(e.detail) && /feder-ir\.f32/.test(e.detail), 'graph_datei_fehlt');
  lehntAb(() => fuehreListeAus(neuesProjekt('N'), [{ befehl: 'spur_neu', art: 'instrument', geraet: bk('mit-ir') }], ctx));
  const p = fuehreListeAus(neuesProjekt('N'), [{ befehl: 'spur_neu', art: 'instrument', geraet: bk('ohne') }], ctx).projekt;
  lehntAb(() => fuehreListeAus(p, [{ befehl: 'spur_aendern', spur_id: 's1', geraet: bk('mit-ir') }], ctx));
  // without the lookup (an in-process caller that does not inject it) nothing changes
  assert.ok(fuehreListeAus(neuesProjekt('N'), [{ befehl: 'spur_neu', art: 'instrument', geraet: bk('mit-ir') }], { graphArt: () => 'instrument' }).projekt);
});
