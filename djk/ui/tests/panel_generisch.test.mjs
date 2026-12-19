// The generic path of the element description (ADR 047) on the page server: a panel whose sections name box schemas is served with the element fields the
// schema library gives it. The Python resolver (element_felder.beschreibe_generisch) and panel_schemata.ts must give the same panel: one golden file.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ladePanel, panelOrdner, SCHEMA_ID, normalisierePanel } from '../graphs.ts';
import { beschreibePanel, elementTafel } from '../panel_schemata.ts';

const HIER = path.dirname(fileURLToPath(import.meta.url));
const MODULAR = path.join(HIER, '..', '..', 'instruments', 'modular_dsp');
const GOLDEN = path.join(HIER, '..', '..', 'tools', 'tests', 'daten', 'element_beschrieben_fx-echo.json');
const DATEN = path.join(HIER, '..', '..', 'tools', 'tests', 'daten');
const lies = (...p) => JSON.parse(fs.readFileSync(path.join(...p), 'utf8'));

test('the page server describes fx-echo exactly as the Python resolver does (one golden file)', () => {
  const golden = lies(GOLDEN);
  assert.deepEqual(beschreibePanel(lies(MODULAR, 'paneele', 'fx-echo.json'), 'fx-echo'), golden);
  assert.deepEqual(beschreibePanel(golden, 'fx-echo'), golden, 'idempotent: a described panel stays as it is');
});

test('the second golden file: labels, a fader, a lever, an own short and a bare instance of a derived schema come out as in Python', () => {
  const golden = lies(DATEN, 'element_beschrieben_synthetisch.json');
  assert.deepEqual(beschreibePanel(lies(DATEN, 'panel_synthetisch.json'), 'synth-x'), golden);
  assert.deepEqual(beschreibePanel(golden, 'synth-x'), golden, 'idempotent');
});

test('the three voices and panels without schemas pass through unchanged (the very same object)', () => {
  for (const g of ['rawline-stimme', 'lowline-stimme', 'takt-stimme', 'synth-mono', 'fx-delay-sync']) {
    const p = lies(MODULAR, 'paneele', `${g}.json`);
    const q = beschreibePanel(p, g);
    assert.deepEqual(q, p, g);
  }
  const p = lies(MODULAR, 'paneele', 'synth-mono.json');
  assert.equal(beschreibePanel(p, 'synth-mono'), p, 'no schema in any section: not even copied');
});

test('what the panel says itself is never overwritten; a section whose schema the library lacks is left alone; the machine file wins over a contradicting section (as in Python)', () => {
  const p = lies(MODULAR, 'paneele', 'fx-echo.json');
  p.sections[0].controls[0].short = 'MINE';
  assert.equal(beschreibePanel(p, 'fx-echo').sections[0].controls[0].short, 'MINE');
  const golden = lies(GOLDEN);
  const q = lies(MODULAR, 'paneele', 'fx-echo.json');
  q.sections[0].schema = 'fx-echo.out';
  q.sections[1].schema = 'fx-echo.nope';
  const r = beschreibePanel(q, 'fx-echo');
  assert.deepEqual(r.sections[0], { ...golden.sections[0], schema: 'fx-echo.out' }, 'schema contradicts the machine file: described from the machine box, like the Python resolver (which reports SCHEMA_MISMATCH)');
  assert.deepEqual(r.sections[1], q.sections[1], 'unknown schema');
  assert.notDeepEqual(r.sections[2], q.sections[2], 'the other sections are described');
  assert.equal(beschreibePanel(lies(MODULAR, 'paneele', 'fx-echo.json'), 'fx-echo', null).sections[0].role, undefined, 'no library: served as it is');
});

test('a bare schema (no machine file of that graph) describes a panel too, a graph named like a prototype key is no machine', () => {
  const t = elementTafel();
  const [id, elemente] = Object.entries(t.schemas).find(([, e]) => e.length > 0);
  const el = elemente[0];
  const p = { format: 'cypherdj-panel/2', geraet: { art: 'bk', graph: 'g' }, title: 'G', sections: [{ id: 's', schema: id, controls: [{ id: el.id, type: 'knob', label: 'X', bind: { param: 'k1' } }] }] };
  for (const g of ['g', 'constructor', '__proto__']) {
    const c = beschreibePanel(p, g).sections[0].controls[0];
    assert.equal(c.role, el.role ?? 'setup', g);
    assert.equal(c.note, el.note, g);
  }
});

test('GET /graphen/panel serves the described panel of a JSON-only panel (ladePanel) and the same panel passes the validator', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'panel-generisch-'));
  fs.copyFileSync(path.join(MODULAR, 'demos', 'fx-echo.json'), path.join(dir, 'fx-echo.json'));
  fs.mkdirSync(panelOrdner(dir));
  fs.copyFileSync(path.join(MODULAR, 'paneele', 'fx-echo.json'), path.join(panelOrdner(dir), 'fx-echo.json'));
  const r = ladePanel('fx-echo', dir);
  assert.deepEqual(r.fehler, []);
  assert.deepEqual(r.panel, normalisierePanel(lies(GOLDEN)));
  assert.equal(r.panel.sections[0].controls[0].steps, 8);
  fs.rmSync(dir, { recursive: true });
});

test('a described panel the validator refuses is served as no panel with its findings, never as the plain panel next to errors', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'panel-generisch-'));
  fs.copyFileSync(path.join(MODULAR, 'demos', 'fx-echo.json'), path.join(dir, 'fx-echo.json'));
  fs.mkdirSync(panelOrdner(dir));
  const p = lies(MODULAR, 'paneele', 'fx-echo.json');
  const time = p.sections[0].controls[0];   // the schema says: 8 stages, drawn as select; a knob with 20 labels cannot be drawn as a select
  Object.assign(time, { type: 'knob', scale: { labels: Array.from({ length: 20 }, (_, i) => `L${i}`) } });
  delete time.options; time.default = 0.5;
  fs.writeFileSync(path.join(panelOrdner(dir), 'fx-echo.json'), JSON.stringify(p));
  const r = ladePanel('fx-echo', dir);
  assert.equal(r.panel, null);
  assert.ok(r.fehler.length > 0 && r.fehler.every((f) => f.startsWith('from the box schemas: ')), JSON.stringify(r.fehler));
  fs.rmSync(dir, { recursive: true });
});

test('the schema id of a panel section may carry a hyphen (a machine named like its graph)', () => {
  for (const s of ['filter', 'rawline.filter', 'fx-echo.time', 'a.b.c']) assert.ok(SCHEMA_ID.test(s), s);
  for (const s of ['', 'Fx.time', 'a b', 'a.b.c.d', '.x']) assert.ok(!SCHEMA_ID.test(s), s);
});
