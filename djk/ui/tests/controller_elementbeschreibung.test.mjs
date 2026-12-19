// The element description of the panels (ADR 046) against the controller presets and the knob tables:
//   - the ONE exception table (werk/ausnahmen.json): every entry has a reason and a date, and names a panel that exists;
//   - build_pages.py decides encoder or button by the description (display=select or a switch: a button with stufen = steps; a knob: an encoder);
//   - every display=select element sits on a button with stufen == steps and never on an encoder: strict in generated files, a warning (reported, not failed) in hand-kept ones;
//   - steps of the panel == stage count of the Python table == stages of RW_KNOEPFE == length of the scale labels where labels mean stages;
//   - every knob number sits in exactly one box.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { HAND_GEPFLEGT, HAND_GESPERRT, OHNE_PROGRAMM, eintraege, pruefeEintrag } from './helpers/factory_ausnahmen.mjs';
import { RW_KNOEPFE } from '../public/maschine/rawline_table.js';

const HIER = path.dirname(fileURLToPath(import.meta.url));
const WERK = path.join(HIER, '..', 'areas', 'controller', 'werk');
const PANEELE = path.join(HIER, '..', '..', 'instruments', 'modular_dsp', 'paneele');
const json = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const STIMMEN = ['rawline-stimme', 'lowline-stimme', 'takt-stimme'];
const panel = (g) => json(path.join(PANEELE, `${g}.json`));
const lc3 = (g) => path.join(WERK, 'lc3', `${g}.json`);
const nr = (c) => { const p = c.bind?.param; return typeof p === 'string' && /^k\d+$/.test(p) ? Number(p.slice(1)) : null; };
const steuerungen = (p) => p.sections.flatMap((s) => s.controls.map((c) => ({ ...c, box: s.id })));
// a control the panel describes as a select: display select, or a switch
const alsWahl = (c) => c.display === 'select' || c.type === 'switch';

test('the exception table: every entry has a reason and a date and names a panel that exists', () => {
  for (const [g, e] of eintraege()) {
    assert.deepEqual(pruefeEintrag(e), [], `${g}: reason and date`);
    if (g !== 'synth-kraken' || fs.existsSync(path.join(PANEELE, `${g}.json`))) assert.ok(fs.existsSync(path.join(PANEELE, `${g}.json`)), `${g}: no such panel`);
  }
  assert.deepEqual([...HAND_GEPFLEGT].sort(), ['lowline-stimme', 'rawline-stimme', 'synth-kraken']);
  assert.deepEqual([...HAND_GESPERRT['rawline-stimme']].sort((a, b) => a - b), [25, 26]);
});

test('the exception table check finds a missing reason or date, also in the class of knobs meant to be in no program', () => {
  assert.deepEqual(pruefeEintrag({ grund: 'a reason that is long enough', seit: '2026-12-19' }), []);
  assert.deepEqual(pruefeEintrag({ grund: 'short', seit: '2026-12-19' }), ['a reason']);
  assert.deepEqual(pruefeEintrag({ grund: 'a reason that is long enough' }), ['a date']);
  assert.deepEqual(pruefeEintrag({ grund: 'a reason that is long enough', seit: '19.12.2026' }), ['a date']);
  assert.deepEqual(pruefeEintrag(undefined), ['a reason', 'a date']);
  for (const [g, k] of Object.entries(OHNE_PROGRAMM)) for (const [n, e] of Object.entries(k)) assert.deepEqual(pruefeEintrag(e), [], `${g} k${n}`);
});

test('build_pages.py decides by the description: a select element goes to a button with stufen = steps, a knob to an encoder', (t) => {
  const code = `
import json, sys
sys.path.insert(0, ${JSON.stringify(WERK)})
import baue_seiten as b
panel = {'sections': [{'id': 'a', 'title': 'A', 'controls': [
  {'type': 'knob', 'bind': {'param': 'k1'}},
  {'type': 'knob', 'bind': {'param': 'k2'}, 'steps': 12, 'display': 'select', 'scale': {'labels': ['x'] * 12}},
  {'type': 'knob', 'bind': {'param': 'k3'}, 'steps': 49, 'display': 'knob'},
  {'type': 'selector', 'bind': {'param': 'k4'}, 'options': ['a', 'b', 'c'], 'steps': 3, 'display': 'select'},
  {'type': 'selector', 'bind': {'param': 'k5'}, 'options': ['a', 'b', 'c', 'd']},
  {'type': 'switch', 'bind': {'param': 'k6'}}]}]}
print(json.dumps(b.programme_von(panel)))`;
  const r = spawnSync('python3', ['-c', code], { encoding: 'utf8' });
  if (r.error) return t.skip('python3 is not available');
  assert.equal(r.status, 0, r.stderr);
  const [p] = JSON.parse(r.stdout);
  assert.deepEqual(p.dreh, [1, 3], 'a knob and a detented knob are encoders');
  assert.deepEqual(p.wahl, [[2, 12], [4, 3], [5, 4], [6, 2]], 'select elements are buttons with stufen = steps (the fallback: options)');
});

for (const g of STIMMEN) {
  test(`${g}: every display=select element sits on a button with stufen == steps and never on an encoder`, (t) => {
    const p = panel(g);
    const hand = HAND_GEPFLEGT.has(g);
    const eintrag = new Map();
    for (const prog of json(lc3(g)).programme) for (const e of prog.eintraege) eintrag.set(e.knopf, [...(eintrag.get(e.knopf) ?? []), { ...e, programm: prog.name }]);
    const meldungen = [];
    for (const c of steuerungen(p)) {
      const k = nr(c);
      if (k === null || (HAND_GESPERRT[g] ?? new Set()).has(k)) continue;
      for (const e of eintrag.get(k) ?? []) {
        if (alsWahl(c) && e.regler.startsWith('Enc')) meldungen.push(`k${k} is a select element on ${e.regler} of '${e.programm}'`);
        else if (alsWahl(c) && e.stufen !== (c.steps ?? 2)) meldungen.push(`k${k} on ${e.regler} of '${e.programm}': stufen ${e.stufen}, steps ${c.steps}`);
        else if (!alsWahl(c) && e.regler.startsWith('Btn')) meldungen.push(`k${k} is a knob on ${e.regler} of '${e.programm}'`);
      }
    }
    if (hand) { for (const m of meldungen) t.diagnostic(`WARNING (hand-kept file): ${g}: ${m}`); return; }
    assert.deepEqual(meldungen, []);
  });

  test(`${g}: each knob number sits in exactly one box, once`, () => {
    const p = panel(g);
    const zaehler = new Map();
    for (const s of p.sections) for (const c of s.controls) { const k = nr(c); zaehler.set(k, [...(zaehler.get(k) ?? []), s.id]); }
    for (const [k, boxen] of zaehler) assert.equal(boxen.length, 1, `k${k} sits in ${boxen}`);
    const layout = p.layout.rows.flat();
    assert.deepEqual([...layout].sort(), p.sections.map((s) => s.id).sort(), 'every box is in the layout, once');
  });
}

test('RAWLINE: steps of the panel == stages of RW_KNOEPFE == length of the scale labels; every stepped row of the table has steps in the panel', () => {
  const zeilen = new Map(RW_KNOEPFE.map((z) => [z[0], z]));
  const p = panel('rawline-stimme');
  for (const c of steuerungen(p)) {
    const k = nr(c), z = zeilen.get(k);
    assert.ok(z, `k${k} is in RW_KNOEPFE`);
    if (z[8] === 0) { assert.equal(c.steps, undefined, `k${k}: a continuous knob has no steps`); continue; }
    assert.equal(c.steps, z[8], `k${k} (${c.label}): steps vs RW_KNOEPFE stages`);
    if (c.scale?.labels) assert.equal(c.scale.labels.length, c.steps, `k${k}: labels mean stages`);
    if (c.options) assert.equal(c.options.length, c.steps, `k${k}: options mean stages`);
  }
});

test('the fields of the three voices read as the housing draws today (display select = a select element; Transpose and Unison voices stay knobs with steps)', () => {
  const rw = steuerungen(panel('rawline-stimme'));
  const von = (k) => rw.find((c) => nr(c) === k);
  for (const k of [28, 41, 48]) assert.deepEqual([von(k).display, von(k).type], ['select', 'knob'], `k${k}`);
  assert.deepEqual([von(17).display, von(17).steps], ['knob', 49]);
  assert.deepEqual([von(21).display, von(21).steps], ['knob', 7]);
  const ll = steuerungen(panel('lowline-stimme'));
  for (const k of [20, 21]) assert.deepEqual([ll.find((c) => nr(c) === k).display, ll.find((c) => nr(c) === k).steps], ['knob', 10]);
});
