// Studio S5.1 T4: MIDI-Ziel. note("c2 eb2 g2") → MIDI 36 39 43 mit Dauer; n().scale() mit @strudel/tonal; Velocity =
// velocity (Vorgabe 0,9) × gain wie Strudels MIDI-Ausgabe; Kit-Ziel unverändert (Negativ-Kontrolle).
import test from 'node:test';
import assert from 'node:assert/strict';
import { kompiliere } from '../src/compile.mjs';
import { ereignisse, midiNote } from '../src/window.mjs';
import { felderVon } from '../src/fields_table.mjs';

const MIDI = { midi: true };
const plan = (text) => [{ ab: 0, nr: 1, muster: kompiliere(text).muster }];

test('note("c2 eb2 g2 bb1") → 36 39 43 34, Dauer 1 Beat, Velocity 0,9', () => {
  const { evs, unbekannt } = ereignisse(plan('note("c2 eb2 g2 bb1")'), MIDI, 0, 4);
  assert.deepEqual(evs.map((e) => [e.beat, e.note, e.dauer]), [[0, 36, 1], [1, 39, 1], [2, 43, 1], [3, 34, 1]]);
  assert.ok(evs.every((e) => Math.abs(e.velocity - 0.9) < 1e-9));
  assert.equal(unbekannt.size, 0);
});

test('n("0 2 4").scale("C2:minor") → 36 39 43; gain 0.5 → Velocity 0,45', () => {
  const { evs } = ereignisse(plan('n("0 2 4").scale("C2:minor").gain(0.5)'), MIDI, 0, 4);
  assert.deepEqual(evs.map((e) => e.note), [36, 39, 43]);
  assert.ok(Math.abs(evs[0].velocity - 0.45) < 1e-9);
});

test('midiNote: Zahl, Name, freq, außerhalb → null', () => {
  assert.equal(midiNote({ note: 60 }), 60);
  assert.equal(midiNote({ note: 'a4' }), 69);
  assert.equal(midiNote({ freq: 440 }), 69);
  assert.equal(midiNote({ note: 200 }), null);
  assert.equal(midiNote({ s: 'bd' }), null);
});

test('Negativ-Kontrolle: Kit-Ziel wie bisher (note ohne s → unbekannt)', () => {
  const kit = { note: new Map([['bd:0', 0]]), bank: new Map([['bd', 1]]) };
  const { evs } = ereignisse(plan('note("c2")'), kit, 0, 4);
  assert.equal(evs.length, 0);
});

// Wave 26 V5: clip and legato on an instrument stream set the length of the note (the core ends the note at beat + dauer); before, the field was named deaf
// (status.taub) and the note ran one full event length. A kit stream already did this (see window_kitklang.test.mjs).
test('clip / legato on an instrument stream shorten the note to that part of the event; the field is no longer deaf', () => {
  const r = ereignisse(plan('note("c2 eb2 g2 bb1").clip(0.5)'), MIDI, 0, 4);
  assert.deepEqual(r.evs.map((e) => [e.beat, e.note, e.dauer]), [[0, 36, 0.5], [1, 39, 0.5], [2, 43, 0.5], [3, 34, 0.5]]);
  assert.equal(r.felder.size, 0, 'clip is carried, so it is not named deaf');
  assert.deepEqual(ereignisse(plan('note("c2 e2").legato(0.25)'), MIDI, 0, 4).evs.map((e) => e.dauer), [0.5, 0.5], 'legato: a quarter of an event of 2 beats');
  assert.deepEqual(ereignisse(plan('note("c2*4").clip(2)'), MIDI, 0, 4).evs.map((e) => e.dauer), [2, 2, 2, 2], 'clip above 1 lets the note ring past its event');
});

test('clip that is zero, negative or not a number leaves the length alone; the other fields are unchanged', () => {
  for (const c of ['0', '-1']) assert.deepEqual(ereignisse(plan(`note("c2*4").clip(${c})`), MIDI, 0, 4).evs.map((e) => e.dauer), [1, 1, 1, 1], c);
  const r = ereignisse(plan('note("c2*4").room(0.5).lpf(300)'), MIDI, 0, 4);
  assert.deepEqual([...r.felder].sort(), ['cutoff', 'room'], 'lpf is the field cutoff');
  assert.ok(r.evs.every((e) => e.dauer === 1));
});

test('fields_bekannt.mjs: the rule of the deaf fields has no imports (the page server reads it) and names what each kind carries', async () => {
  const fs = await import('node:fs');
  const quelle = fs.readFileSync(new URL('../src/fields_bekannt.mjs', import.meta.url), 'utf8');
  // the only import is the pure field table (JSON data, no Strudel): the page server must not load Strudel
  assert.deepEqual(quelle.match(/^\s*import\s.*$/gm).map((l) => /from '([^']+)'/.exec(l)[1]), ['./fields_table.mjs']);
  const { taubeFelder, BEKANNT_MIDI, BEKANNT_KIT } = await import('../src/fields_bekannt.mjs');
  assert.ok(BEKANNT_MIDI.has('clip') && BEKANNT_MIDI.has('legato') && BEKANNT_KIT.has('clip'));
  assert.deepEqual(taubeFelder(['room', 'clip', 'lpf', 'room', '_slices', 's'], true), ['lpf', 'room']);
  assert.deepEqual(taubeFelder(['unit', 'speed', 'delay', 'roomsize'], false), ['roomsize'], 'unit belongs to a kit sound; speed is a kit field; delay is a send since W2-G');
  assert.deepEqual(taubeFelder(['speed', 'unit'], true), ['speed', 'unit'], 'on an instrument stream speed and unit are deaf');
});

// Rollslip Task 10: ccn/ccv on an instrument stream become /erz/cc entries (wert = ccv / 127); a hap with only ccn/ccv is no longer deaf.
test('stack(note, ccn.ccv(segment(8))) over one bar: 4 notes and 8 CCs, wert = ccv / 127, no deaf field', () => {
  const r = ereignisse(plan('stack(note("c2*4"), ccn(74).ccv(sine.range(0,127).segment(8)))'), MIDI, 0, 4);
  assert.equal(r.evs.length, 4);
  assert.equal(r.ccs.length, 8);
  assert.deepEqual(r.ccs.map((c) => c.beat), [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5]);
  assert.ok(r.ccs.every((c) => c.cc === 74 && c.wert >= 0 && c.wert <= 1));
  assert.ok(Math.abs(r.ccs[0].wert - 63.5 / 127) < 1e-9, `first value ${r.ccs[0].wert}`);
  assert.equal(r.felder.size, 0, 'ccn and ccv are known on an instrument stream');
  assert.equal(r.unbekannt.size, 0, 'a hap with only ccn/ccv is not an unknown sound');
});

test('a note with ccn/ccv in one hap gives the note and the CC on the same beat', () => {
  const r = ereignisse(plan('note("c2 e2").ccn(74).ccv("0 127")'), MIDI, 0, 4);
  assert.deepEqual(r.evs.map((e) => [e.beat, e.note]), [[0, 36], [2, 40]]);
  assert.deepEqual(r.ccs.map((c) => [c.beat, c.cc, c.wert]), [[0, 74, 0], [2, 74, 1]]);
});

test('out-of-range ccv is clamped to 0..1, a ccn outside 0..127 or not a number makes no CC (the core would refuse the bundle)', () => {
  const r = ereignisse(plan('ccn(74).ccv("200 -5")'), MIDI, 0, 4);
  assert.deepEqual(r.ccs.map((c) => c.wert), [1, 0]);
  assert.equal(ereignisse(plan('ccn(128).ccv(64)'), MIDI, 0, 4).ccs.length, 0);
  assert.equal(ereignisse(plan('ccn(-1).ccv(64)'), MIDI, 0, 4).ccs.length, 0);
  assert.equal(ereignisse(plan('ccn(74)'), MIDI, 0, 4).ccs.length, 0, 'ccn without ccv is nothing to send');
});

test('a ccn/ccv that yields no CC is named deaf, not swallowed (ccn alone, ccv alone, ccn outside 0..127, not a number)', () => {
  const taub = (code) => { const r = ereignisse(plan(code), MIDI, 0, 4); return { ccs: r.ccs.length, felder: [...r.felder].sort() }; };
  assert.deepEqual(taub('note("c2").ccn(74)'), { ccs: 0, felder: ['ccn'] });
  assert.deepEqual(taub('note("c2").ccv(10)'), { ccs: 0, felder: ['ccv'] });
  assert.deepEqual(taub('note("c2").ccn(200).ccv(3)'), { ccs: 0, felder: ['ccn', 'ccv'] });
  assert.deepEqual(taub('ccn("x").ccv(3)'), { ccs: 0, felder: ['ccn', 'ccv'] });
  assert.deepEqual(taub('note("c2").ccn(74).ccv(3)'), { ccs: 1, felder: [] }, 'a valid pair stays known');
});

test('negative control: on a kit stream and on a graph stream ccn/ccv stay deaf and send no CC', () => {
  const kit = { note: new Map([['bd:0', 0]]), bank: new Map([['bd', 1]]) };
  const rk = ereignisse(plan('stack(s("bd"), ccn(74).ccv(64))'), kit, 0, 4);
  assert.equal(rk.ccs.length, 0);
  assert.ok(rk.felder.has('ccn') || rk.felder.has('ccv') || rk.unbekannt.size > 0, 'named, not swallowed');
  const graph = felderVon({ art: 'graph', id: 'g', namen: { 1: 'Cutoff' }, bereiche: { 1: { min: 150, max: 1350, log: true, vorgabe: 0.5 } }, klassen: {} });
  const rg = ereignisse(plan('note("c2").ccn(74).ccv(64)'), MIDI, 0, 4, 4, graph);
  assert.equal(rg.ccs.length, 0);
  assert.deepEqual([...rg.felder].sort(), ['ccn', 'ccv']);
});
