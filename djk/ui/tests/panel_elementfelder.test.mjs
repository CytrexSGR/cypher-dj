// allowed panel control fields (ADR 046): the optional element description fields `steps`, `display`, `role`, `prio`, `short` on a control and `role`,
// `with` on a section pass pruefePanel, a wrong value is reported, and a stricter validator cannot silently drop them: the shipped panels of the three
// pattern voices carry them and still pass.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { reglerBereiche, pruefePanel, STEUER_FELDER, SEKTION_FELDER } from '../graphs.ts';

const HIER = path.dirname(fileURLToPath(import.meta.url));
const MODULAR = path.join(HIER, '..', '..', 'instruments', 'modular_dsp');
const GRAPH = {
  format: 'baukasten/2', name: 'g', stimmen: 1, regler_namen: {},
  knoten: [1, 2, 3, 4].map((nr) => ({ id: `r${nr}`, art: 'regler', nr, min: 0, max: 1 })),
  kanten: [],
};
const B = reglerBereiche(GRAPH);
const LABELS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l'];
const panel = (controls, sektion = {}, extra = []) => ({
  format: 'cypherdj-panel/2', geraet: { art: 'bk', graph: 'g' }, title: 'G',
  sections: [{ id: 's1', controls, ...sektion }, ...extra],
});
const knob = (o = {}) => ({ id: 'c1', type: 'knob', label: 'Cutoff', bind: { param: 'k1' }, default: 0.5, ...o });
const fehler = (c, s, extra) => pruefePanel(panel(c, s, extra), 'g', B);

test('the exported field lists are the fields of ADR 046 and ADR 047', () => {
  assert.deepEqual(STEUER_FELDER, ['steps', 'display', 'role', 'prio', 'short', 'note', 'readout', 'sync']);
  assert.deepEqual(SEKTION_FELDER, ['role', 'with', 'schema']);
});

test('allowed panel control fields: pruefePanel reads every field of the description, accepts it where it belongs and drops none', () => {
  // 1. a wrong value of each field is reported with the name of the field: the validator looks at it, it does not skip it
  const falsch = { steps: 0, display: 'dial', role: 'live', prio: -1, short: '', note: '', readout: 'furlongs', sync: 'x' };
  assert.deepEqual(Object.keys(falsch), STEUER_FELDER, 'the test covers every allowed control field');
  for (const fld of STEUER_FELDER) assert.ok(fehler([knob({ [fld]: falsch[fld] })]).some((m) => m.includes(`${fld} must`)), `${fld}: a wrong value is reported`);
  // 2. every field, with a valid value, passes on every control type that may carry it
  const alle = { knob: knob({ steps: 49, display: 'knob', role: 'play', prio: 1, short: 'TRANSPOSE', note: 'Shifts the pitch in semitones; use it to fit the key' }),
    select: knob({ steps: 3, display: 'select', role: 'setup', prio: 2, short: 'TYPE' }),
    selector: { id: 'c1', type: 'selector', label: 'T', bind: { param: 'k1' }, options: ['a', 'b', 'c'], default: 1, steps: 3, display: 'select', role: 'play', prio: 3, short: 'TYPE' },
    switch: { id: 'c1', type: 'switch', label: 'S', bind: { param: 'k1' }, default: 0, steps: 2, display: 'select', role: 'play', prio: 4, short: 'ON' } };
  for (const [art, c] of Object.entries(alle)) assert.deepEqual(fehler([c]), [], art);
  // 3. a field on a control that cannot have it is reported, not ignored
  assert.ok(fehler([{ id: 'c1', type: 'label', text: 'x', display: 'knob' }]).some((m) => m.includes('display is only for')));
  // 4. the shipped panels use every field of the list, and they pass (a stricter validator would reject them or drop the fields)
  const benutzt = new Set(), sektionBenutzt = new Set();
  for (const g of ['rawline-stimme', 'lowline-stimme', 'takt-stimme']) {
    const p = JSON.parse(fs.readFileSync(path.join(MODULAR, 'paneele', `${g}.json`), 'utf8'));
    assert.deepEqual(pruefePanel(p, g, reglerBereiche(JSON.parse(fs.readFileSync(path.join(MODULAR, 'demos', `${g}.json`), 'utf8')))), [], g);
    for (const s of p.sections) { for (const f of SEKTION_FELDER) if (f in s) sektionBenutzt.add(f); for (const c of s.controls) for (const f of STEUER_FELDER) if (f in c) benutzt.add(f); }
  }
  assert.deepEqual([...benutzt].sort(), [...STEUER_FELDER].sort());
  assert.deepEqual([...sektionBenutzt].sort(), [...SEKTION_FELDER].sort());
});

test('every optional control field passes on a control that may carry it', () => {
  assert.deepEqual(fehler([knob({ role: 'play', prio: 3, short: 'CUTOFF' })]), []);
  assert.deepEqual(fehler([knob({ steps: 49, display: 'knob' })]), [], 'a detented knob may have many stages');
  assert.deepEqual(fehler([{ id: 'c1', type: 'selector', label: 'Type', bind: { param: 'k1' }, options: ['a', 'b', 'c'], default: 1, steps: 3, display: 'select' }]), []);
  assert.deepEqual(fehler([{ id: 'c1', type: 'switch', label: 'On', bind: { param: 'k1' }, default: 0, steps: 2 }]), []);
  assert.deepEqual(fehler([knob({ steps: 12, display: 'select', einheitlos: true, scale: { labels: LABELS } })]), [], 'a long list as a knob with labels, drawn as select');
  assert.deepEqual(fehler([knob({ steps: 10, display: 'knob', scale: { labels: LABELS.slice(0, 10) } })]), []);
});

test('a wrong value of an optional control field is reported, not dropped', () => {
  const f = (o) => fehler([knob(o)]).join('|');
  assert.match(f({ steps: 1 }), /steps must be an integer/);
  assert.match(f({ steps: 2.5 }), /steps must be an integer/);
  assert.match(f({ steps: 'x' }), /steps must be an integer/);
  assert.match(f({ steps: 200 }), /steps must be an integer/);
  assert.match(f({ display: 'dial' }), /display must be one of knob, select/);
  assert.match(f({ role: 'live' }), /role must be one of play, setup/);
  assert.match(f({ prio: 'high' }), /prio must be a number/);
  assert.match(f({ prio: -1 }), /prio must be a number/);
  assert.match(f({ short: '' }), /short must be a text/);
  assert.match(f({ short: 'THIRTEEN CHARS' }), /short must be a text/);
});

test('a select needs a stage count that a button can step (2..16) and that agrees with its options and labels', () => {
  assert.match(fehler([knob({ display: 'select' })]).join('|'), /needs steps 2\.\.16/);
  assert.match(fehler([knob({ display: 'select', steps: 30 })]).join('|'), /needs steps 2\.\.16/);
  assert.match(fehler([knob({ display: 'select', steps: 10, scale: { labels: LABELS } })]).join('|'), /steps 10 but scale\.labels names 12/);
  assert.match(fehler([{ id: 'c1', type: 'selector', label: 'T', bind: { param: 'k1' }, options: ['a', 'b'], steps: 3 }]).join('|'), /steps 3 but the selector has 2 options/);
  assert.match(fehler([{ id: 'c1', type: 'selector', label: 'T', bind: { param: 'k1' }, options: ['a', 'b'], display: 'knob' }]).join('|'), /a selector is drawn as select/);
  assert.match(fehler([{ id: 'c1', type: 'switch', label: 'T', bind: { param: 'k1' }, steps: 3 }]).join('|'), /a switch has steps 2/);
});

test('steps and display are not for a control without a stage (a label, a display)', () => {
  assert.match(fehler([{ id: 'c1', type: 'label', text: 'x', steps: 3 }]).join('|'), /steps is only for/);
  assert.match(fehler([{ id: 'c1', type: 'label', text: 'x', role: 'play' }]).join('|'), /role is only for a control with a bind/);
});

test('section fields: role, with and schema', () => {
  const extra = [{ id: 's2', controls: [{ id: 'c2', type: 'knob', label: 'B', bind: { param: 'k2' }, default: 0 }] }];
  assert.deepEqual(fehler([knob()], { role: 'play', with: ['s2'] }, extra), []);
  assert.match(fehler([knob()], { role: 'x' }, extra).join('|'), /role must be one of/);
  assert.match(fehler([knob()], { with: ['s9'] }, extra).join('|'), /unknown section "s9"/);
  assert.match(fehler([knob()], { with: ['s1'] }, extra).join('|'), /the section itself/);
  assert.match(fehler([knob()], { with: ['s2', 's2'] }, extra).join('|'), /twice/);
  assert.match(fehler([knob()], { with: 's2' }, extra).join('|'), /with must be a list/);
  for (const ok of ['filter', 'rawline.filter', 'takt.base_width']) assert.deepEqual(fehler([knob()], { schema: ok }, extra), [], ok);
  for (const falsch of ['', 'Filter', 'a b', 'a.b.c.d', 7, 'x'.repeat(30)]) assert.match(fehler([knob()], { schema: falsch }, extra).join('|'), /schema must be a box schema id/, String(falsch));
});

test('the shipped panels of RAWLINE, LOWLINE and TAKT pass with their description fields', () => {
  for (const g of ['rawline-stimme', 'lowline-stimme', 'takt-stimme']) {
    const graph = JSON.parse(fs.readFileSync(path.join(MODULAR, 'demos', `${g}.json`), 'utf8'));
    const p = JSON.parse(fs.readFileSync(path.join(MODULAR, 'paneele', `${g}.json`), 'utf8'));
    assert.deepEqual(pruefePanel(p, g, reglerBereiche(graph)), [], g);
  }
});
