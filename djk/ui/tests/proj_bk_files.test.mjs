// FIND SOUND fix round, point 3: what the offline render cannot play is refused up front and says why (project/bk_files.ts, Ausgabe.pruefeOfflineSpielbar),
// instead of the generic render_fehler "the render could not load or play the arrangement".
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { aufbau } from './support/output_setup.mjs';
import { alsAntwort } from '../areas/proj/output.ts';
import { fehlendeProben, maschinenSpuren, nichtRenderbareMaschinen, probenSatz } from '../project/bk_files.ts';
// Hermetic graphs: the shipped demo graphs of the repo; they have no samples/ folder, so space-kammer.f32 is missing there.
const DEMOS = path.resolve(import.meta.dirname, '..', '..', 'instruments', 'modular_dsp', 'demos');
process.env.CYPHERDJ_BK_ORDNER = DEMOS;

const ruf = async (f) => { try { return { code: 200, body: await f() }; } catch (e) { return alsAntwort(e); } };
const bkSpur = (graph) => ({ id: 's1', name: 'Pad', geraet: { art: 'intern', name: 'bk', graph, parameter: {} } });

test('fehlendeProben names the graph file reference that is not in <folder>/samples', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bkd-'));
  try {
    fs.writeFileSync(path.join(dir, 'halle.json'), JSON.stringify({ knoten: [{ id: 'f', art: 'faltung', datei: 'space-halle.f32' }], kanten: [] }));
    const p = { spuren: [bkSpur('halle')] };
    const fehlt = fehlendeProben(p, dir);
    assert.deepEqual(fehlt, [{ graph: 'halle', datei: 'space-halle.f32' }]);
    assert.match(probenSatz(fehlt, dir), /space-halle\.f32 \(graph halle\) not found in .*samples/);
    fs.mkdirSync(path.join(dir, 'samples'));
    fs.writeFileSync(path.join(dir, 'samples', 'space-halle.f32'), '');
    assert.deepEqual(fehlendeProben(p, dir), [], 'with the file in place nothing is missing');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('fehlendeProben finds an insert stage graph and ignores a graph without file nodes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bkd-'));
  try {
    fs.writeFileSync(path.join(dir, 'a.json'), JSON.stringify({ knoten: [{ id: 'n', art: 'osz' }] }));
    fs.writeFileSync(path.join(dir, 'fx.json'), JSON.stringify({ knoten: [{ id: 'f', art: 'faltung', datei: 'x.f32' }] }));
    const p = { spuren: [{ ...bkSpur('a'), inserts: [{ id: 'i1', art: 'bk', graph: 'fx', werte: {} }] }] };
    assert.deepEqual(fehlendeProben(p, dir), [{ graph: 'fx', datei: 'x.f32' }]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('maschinenSpuren: only the machine tracks of a workbench module count', () => {
  const m = { id: 'g1', maschine: {} };
  const spur = { id: 's1', name: 'Bass', mzellen: [], ausgang: { art: 'gruppe', id: 'g1' } };
  const modul = { werkbank: {}, gruppen: [m], spuren: [spur, { id: 's2', name: 'Pad' }] };
  assert.deepEqual(maschinenSpuren(modul), ['Bass']);
  assert.deepEqual(maschinenSpuren({ ...modul, live: true }), [], 'a live project carries machines in /4');
  const ohneModul = { ...modul }; delete ohneModul.werkbank;
  assert.deepEqual(maschinenSpuren(ohneModul), []);
});

test('nichtRenderbareMaschinen: a module with an RB-338 or a TAKT-16 renders, a foreign device or missing launch data does not', () => {
  const baue = (typ) => {
    const p = { werkbank: {}, gruppen: [{ id: 'g1', maschine: { typ } }],
      spuren: [{ id: 's1', name: 'A', mzellen: [], ausgang: { art: 'gruppe', id: 'g1' }, geraet: { art: 'intern', name: typ === 'rb338' ? 'rb338' : 'bk' } }] };
    return p;
  };
  for (const typ of ['rb338', 'takt16']) {
    const p = baue(typ);
    assert.deepEqual(maschinenSpuren(p), ['A'], 'the tracks are still listed');
    assert.deepEqual(nichtRenderbareMaschinen(p), []);
  }
  const fremd = baue('rb338'); fremd.spuren[0].geraet.name = 'plugin';
  assert.deepEqual(nichtRenderbareMaschinen(fremd), ['A']);
  assert.deepEqual(nichtRenderbareMaschinen({ ...baue('rb338'), werkbank: undefined }), [], 'not a module');
  assert.deepEqual(nichtRenderbareMaschinen({ ...baue('rb338'), live: true }), [], 'a live project is no module');
});

test('rendereKlangVarianten refuses a project whose graph needs a missing file and names the file; nothing renders', async (t) => {
  const a = await aufbau(t, { tempo: 120 });
  await a.aendern([
    { befehl: 'spur_neu', art: 'instrument', name: 'Pad', geraet: { art: 'intern', name: 'bk', graph: 'juno-pad', parameter: { k1: 0.3 } } },
    { befehl: 'insert_setzen', strang_id: 's4', pos: 0, art: 'bk', graph: 'space-kammer' },
    { befehl: 'clip_neu', spur_id: 's4', art: 'midi', start_beat: 0, laenge_beats: 16, noten: [{ beat: 0, laenge: 1, ton: 48, vel: 100 }] },
  ], 'Pad');
  const r = await ruf(() => a.ausgabe.rendereKlangVarianten('s4', [{}, { k1: 0.5 }], 0, 8, async (x) => x));
  assert.equal(r.code, 409, JSON.stringify(r.body));
  assert.equal(r.body.fehler, 'probe_datei_fehlt');
  assert.match(r.body.text, /space-kammer\.f32 is missing in the sample folder/);
  assert.match(r.body.detail, /space-kammer\.f32 \(graph space-kammer\) not found in .*samples/);
  assert.equal(fs.existsSync(path.join(a.tmp, 'render.jsonl')), false, 'no render process was started');
});
