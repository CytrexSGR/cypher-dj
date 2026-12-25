// Spec regler-ueberall strand B (live generator): felder.json (fields_file.mjs) replaces filterziel.json (read as an alias for one build), window.mjs turns
// every field of the table (role names, k1..k64, surge.<param>) into tail pairs, more than 4 are counted (ueberzaehlig), the deaf report carries a reason.
// Kept from spec stromfilter: D1 (an event without the control carries no pair = the core releases the hold), D3/D4 (a mapping change replaces from the
// next beat), D5 (Surge: only the CCs the table names, which the page writer filters by the host's cc_zuordnung).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { kompiliere } from '../src/compile.mjs';
import { musterZuEreignissen } from '../src/pattern_ereignisse.mjs';
import { ereignisse } from '../src/window.mjs';
import { Planer } from '../src/planner.mjs';
import { StromLauf } from '../src/stream_run.mjs';
import { leseFelder, feldParameter, FELDER_DATEI, FILTERZIEL_ALIAS } from '../src/fields_file.mjs';
import { felderVon, EXTRA_ROLLEN } from '../src/fields_table.mjs';
import { taubeFelder, taubGruende } from '../src/fields_bekannt.mjs';
import { EIGENE_CONTROLS } from '../src/strudel.mjs';
import { dekodiere } from '../../contract/mock_core/osc.mjs';
import { ERZ_PARAMETER } from '../../contract/osc_addresses.ts';
import { strudelOrdner } from '../../contract/orte.ts';

const HIER = path.dirname(fileURLToPath(import.meta.url));
const MIDI = { midi: true };
const plan = (text) => [{ ab: 0, nr: 1, muster: kompiliere(text).muster }];
const bereich = (min, max, log = false) => ({ min, max, log, vorgabe: 0.5 });
// a graph with Cutoff 1, Resonance 2, Drive 3, Attack 4, Decay 5, Release 6 (Release measured inaudible)
const GRAPH = felderVon({ art: 'graph', id: 'g',
  namen: { 1: 'Cutoff', 2: 'Resonance', 3: 'Drive', 4: 'Attack', 5: 'Decay', 6: 'Release' },
  bereiche: { 1: bereich(150, 1350, true), 2: bereich(0, 40), 3: bereich(0, 1), 4: bereich(0, 1), 5: bereich(0, 1), 6: bereich(0, 1) },
  klassen: { 6: 'wirkt_nicht' } });
const SURGE = felderVon({ art: 'surge', zeilen: JSON.parse(fs.readFileSync(path.join(HIER, '../../hosts/carla/surge_cc.json'), 'utf8')).zeilen });
// the mappings of spec stromfilter (filterziel.json), read as an alias: the golden inputs
const ALT_BK = { art: 'bk', graph: 'bass-acid', felder: {
  cutoff: { regler: 1, umrechnung: { art: 'log', min: 150, max: 1350 } },
  resonance: { regler: 2, umrechnung: { art: 'linear', von: [0, 40], nach: [0, 1] } } } };
const ALT_SURGE = { art: 'midi', klang: 'Sawteeth', felder: {
  cutoff: { cc: 74, umrechnung: { art: 'log', min: 13.75, max: 25087.7 } },
  resonance: { cc: 71, umrechnung: { art: 'linear', von: [0, 40], nach: [0, 1] } } } };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'fz-'));
const schreibe = (o, j, datei = FELDER_DATEI) => fs.writeFileSync(path.join(o, datei), typeof j === 'string' ? j : JSON.stringify(j));
const nah = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);
const leseStatus = (o) => JSON.parse(fs.readFileSync(path.join(o, 'status.json'), 'utf8'));
const codes = (e) => e.param.map((p) => p[0]);

// --- the five tests of the spec (8 B) ---------------------------------------------------------------------------------------------------

// imported before the first test: node ends a file whose registered tests are done while a later top-level import is still under way (seen under load)
const core = await import(`${process.env.STRUDEL_PAKETE ?? `${strudelOrdner()}/packages`}/core/index.mjs`);
const tonal = await import(`${process.env.STRUDEL_PAKETE ?? `${strudelOrdner()}/packages`}/tonal/index.mjs`);
const mini = await import(`${process.env.STRUDEL_PAKETE ?? `${strudelOrdner()}/packages`}/mini/index.mjs`);

test('B1: .drive("0 1") on a graph with Drive on knob 3 gives the tail [18,0] / [18,1] and is not deaf', () => {
  const r = ereignisse(plan('note("c2 c2").drive("0 1")'), MIDI, 0, 4, 4, GRAPH);
  assert.equal(r.evs.length, 2);
  assert.deepEqual(r.evs.map((e) => e.param), [[[18, 0]], [[18, 1]]]);
  assert.equal(r.felder.size, 0, 'drive is not taub');
});

test('B2: .k5(...) compiles, .k65 is a muster_fehler (also k0 and k100)', () => {
  assert.ok(kompiliere('note("c2").k5(sine.range(.2,.8).segment(8))').muster);
  assert.ok(kompiliere('note("c2").k64(.5)').muster);
  assert.ok(kompiliere('note("c2").k65(.5)').fehler, 'k65 does not exist');
  for (const code of ['note("c2").k65(.5)', 'note("c2").k0(.5)', 'note("c2").k100(.5)']) {
    const r = musterZuEreignissen({ code, takte: 1 });
    assert.equal(r.ok, false, code);
    assert.equal(r.grund, 'muster_fehler', code);
  }
  const ok = musterZuEreignissen({ code: 'note("c2").k5(.4)', takte: 1 });
  assert.equal(ok.ok, true);
  const r = ereignisse(plan('note("c2").k5(.25)'), MIDI, 0, 4, 4, GRAPH);
  assert.deepEqual(r.evs[0].param, [[ERZ_PARAMETER.regler + 4, 0.25]], 'k5 = knob 5, the value is the knob position');
});

test('B3: five fields in one event give 4 pairs (in the order of the text) and ueberzaehlig = 1; the planer and status.json carry it', () => {
  const text = 'note("c2").cutoff(500).resonance(5).drive(.5).attack(.1).decay(.2)';
  const r = ereignisse(plan(text), MIDI, 0, 4, 4, GRAPH);
  assert.equal(r.evs[0].param.length, 4);
  assert.deepEqual(codes(r.evs[0]), [16, 17, 18, 19], 'cutoff, resonance, drive, attack: first appearance first');
  assert.equal(r.ueberzaehlig.size, 1);
  assert.deepEqual([...r.ueberzaehlig], ['decay']);
  assert.equal(r.felder.size, 0, 'an over-count field is counted, not deaf');
  const p = new Planer({ strom: 5, kit: MIDI, sende: () => {}, tabelle: GRAPH });
  p.setze(kompiliere(text).muster, -Infinity);
  p.takt(0);
  assert.equal(p.ueberzaehlig.size, 1);
  const o = tmp();
  fs.writeFileSync(path.join(o, 'strom1.js'), text);
  schreibe(o, GRAPH);
  const l = new StromLauf({ strom: 5, ziel: 'bk:x', ordner: o, sende: () => {}, beatJetzt: () => null, log: () => {} });
  l.musterLesen();
  l.takt(0);
  const st = leseStatus(o);
  assert.equal(st.ueberzaehlig, 1);
  assert.deepEqual(st.taub, []);
});

test('B4: .k3(sine...) and the role controls are steady (stetig) exactly like cutoff; a segmented signal is a staircase for k3 as for cutoff today', () => {
  const r = musterZuEreignissen({ code: 'note("c2*8").k3(sine)', takte: 1 });
  assert.equal(r.ok, true, r.fehler);
  assert.deepEqual(r.stetig, ['k3']);
  const s = musterZuEreignissen({ code: 'note("c2*8").drive(sine.slow(2)).reso(saw)', takte: 1 });
  assert.deepEqual(s.stetig, ['drive', 'reso']);
  const stufe = musterZuEreignissen({ code: 'note("c2*8").k3("<.2 .8>")', takte: 1 });
  assert.deepEqual(stufe.stetig, [], 'a mini string is steps, not a ramp');
  // parity with the control that has always worked: .segment(n) quantises a signal into steps (it has a whole), for cutoff and for k3 alike
  for (const [alt, neu] of [['cutoff(sine.segment(8))', 'k3(sine.segment(8))'], ['cutoff(sine.range(200,2000).segment(8))', 'k3(sine.range(.2,.8).segment(8))']]) {
    const a = musterZuEreignissen({ code: `note("c2*8").${alt}`, takte: 1 });
    const n = musterZuEreignissen({ code: `note("c2*8").${neu}`, takte: 1 });
    assert.deepEqual(n.stetig.length, a.stetig.length, `${neu} is judged like ${alt}`);
  }
});

// the Strudel registry before this build adds anything: core, its controls, the tonal functions, the pattern methods
const vorhanden = (n) => Object.hasOwn(core, n) || Object.hasOwn(core.controls, n) || Object.hasOwn(tonal, n) || Object.hasOwn(mini, n);

test('B5: no name this build registers (k1..k64, the extra roles) collides with a control, function or controls alias that Strudel has', () => {
  const eigene = Object.keys(EIGENE_CONTROLS);
  assert.ok(eigene.includes('k1') && eigene.includes('k64') && !eigene.includes('k65'));
  assert.equal(eigene.filter((n) => /^k\d+$/.test(n)).length, 64);
  for (const n of eigene) {
    assert.ok(!vorhanden(n), `${n} collides with an existing Strudel name`);
    assert.equal(typeof core.Pattern.prototype[n], 'function', `${n} is a pattern method`);
  }
  // the native role controls are real Strudel controls (no registration needed): spec 1
  for (const n of ['drive', 'attack', 'decay', 'release', 'lpenv', 'wt', 'room', 'delay', 'detune', 'cutoff', 'resonance']) assert.ok(vorhanden(n), `${n} is a Strudel control`);
});

test('B5b: every extra role is registered or named as a collision (EXTRA_ROLLEN of strand A: `env` is Strudel\'s own envelope function)', async () => {
  const { KOLLIDIERT } = await import('../src/strudel.mjs');
  for (const n of EXTRA_ROLLEN) assert.ok(n in EIGENE_CONTROLS || KOLLIDIERT.includes(n), `${n} is neither registered nor reported`);
  for (const n of KOLLIDIERT) assert.ok(vorhanden(n), `${n} is reported as a collision but Strudel does not have it`);
  assert.ok(!KOLLIDIERT.some((n) => n in EIGENE_CONTROLS), 'a collision is not registered');
});

// --- golden: cutoff / resonance stay as spec stromfilter had them ---------------------------------------------------------------------------

// literals of the old filterParameter (filterziel_datei.mjs on klang/stromfilter) for these fixtures
const GOLD_BK = [
  [{ cutoff: 450, resonance: 10 }, [[16, 0.4999999999999999], [17, 0.25]]],
  [{ cutoff: 300, resonance: 20 }, [[16, 0.3154648767857287], [17, 0.5]]],
  [{ cutoff: 1000, resonance: 40 }, [[16, 0.863416513930421], [17, 1]]],
  [{ cutoff: 20000, resonance: 400 }, [[16, 1], [17, 1]]],
  [{ cutoff: 10, resonance: -3 }, [[16, 0], [17, 0]]],
];
const GOLD_SURGE = [   // the old pairs were not rounded: the same codes, the value within half a 7-bit step (the core rounds to 7 bits itself)
  [{ cutoff: 450, resonance: 10 }, [[202, 0.4645312328126386], [199, 0.25]]],
  [{ cutoff: 300, resonance: 20 }, [[202, 0.41053469201936493], [199, 0.5]]],
  [{ cutoff: 1000, resonance: 40 }, [[202, 0.5708699843608082], [199, 1]]],
  [{ cutoff: 20000, resonance: 400 }, [[202, 0.9698172098555663], [199, 1]]],
  [{ cutoff: 10, resonance: -3 }, [[202, 0], [199, 0]]],
];
const liesAlias = (alt) => { const o = tmp(); schreibe(o, alt, FILTERZIEL_ALIAS); return leseFelder(o, null); };

test('golden: the cutoff / resonance pairs of the old filterziel fixtures are unchanged (graph: bit for bit, read through the alias file)', () => {
  const bk = liesAlias(ALT_BK);
  for (const [v, soll] of GOLD_BK) assert.deepEqual(feldParameter(bk, v).paare, soll, JSON.stringify(v));
  // the same through a felder.json table of the same knobs
  const neu = felderVon({ art: 'graph', id: 'bass-acid', namen: { 1: 'Cutoff', 2: 'Resonance' }, bereiche: { 1: bereich(150, 1350, true), 2: bereich(0, 40) } });
  for (const [v, soll] of GOLD_BK) assert.deepEqual(feldParameter(neu, v).paare, soll, JSON.stringify(v));
  const surge = liesAlias(ALT_SURGE);
  for (const [v, soll] of GOLD_SURGE) {
    const ist = feldParameter(surge, v).paare;
    assert.deepEqual(ist.map((p) => p[0]), soll.map((p) => p[0]));
    ist.forEach((p, i) => { assert.ok(Math.abs(p[1] - soll[i][1]) <= 0.5 / 127 + 1e-12, `${p[1]} vs ${soll[i][1]}`); assert.equal(p[1] * 127, Math.round(p[1] * 127)); });
  }
});

test('golden: through ereignisse the old fixtures give the old tail on a graph and the old codes on Surge', () => {
  const r = ereignisse(plan('note("c2*2").cutoff("<300 1200>*2").resonance(20)'), MIDI, 0, 4, 4, liesAlias(ALT_BK));
  assert.equal(r.felder.size, 0);
  assert.deepEqual(r.evs.map(codes), [[16, 17], [16, 17]]);
  nah(r.evs[0].param[0][1], Math.log(300 / 150) / Math.log(9));
  nah(r.evs[0].param[1][1], 0.5);
  const l = ereignisse(plan('note("c2").lpf(300).lpq(10)'), MIDI, 0, 4, 4, liesAlias(ALT_BK));
  assert.equal(l.evs[0].param.length, 2, 'lpf / lpq are the fields cutoff / resonance');
  const s = ereignisse(plan('note("c2").cutoff(1000).resonance(40)'), MIDI, 0, 4, 4, liesAlias(ALT_SURGE));
  assert.deepEqual(codes(s.evs[0]), [ERZ_PARAMETER.cc + 74, ERZ_PARAMETER.cc + 71]);
  assert.equal(s.evs[0].param[1][1], 1);
});

// --- reading the file -------------------------------------------------------------------------------------------------------------------

test('leseFelder: missing = no table, broken or invalid keeps the last good one, keins reads as keins, an invalid row is left out', () => {
  const o = tmp();
  assert.equal(leseFelder(o, GRAPH), null, 'ENOENT: the file is gone on purpose');
  schreibe(o, { ...GRAPH, instrument: { ...GRAPH.instrument, huelle: 'abc' } });
  const gut = leseFelder(o, null);
  assert.equal(gut.instrument.art, 'graph');
  assert.equal(gut.instrument.huelle, 'abc');
  assert.deepEqual(gut.felder.drive, GRAPH.felder.drive);
  schreibe(o, '{ not json');
  assert.equal(leseFelder(o, gut), gut, 'broken: keep the last');
  schreibe(o, { v: 1, instrument: { art: 'graph', id: 'g' }, felder: { cutoff: { knopf: 0, umrechnung: { art: 'log', min: 1, max: 2 } }, drive: GRAPH.felder.drive } });
  assert.deepEqual(Object.keys(leseFelder(o, gut).felder), ['drive'], 'knob 0 does not exist: the row is left out');
  schreibe(o, { v: 1, instrument: { art: 'quatsch' }, felder: {} });
  assert.equal(leseFelder(o, gut), gut, 'unknown art: keep the last');
  schreibe(o, { v: 1, instrument: { art: 'keins' }, felder: {} });
  assert.equal(leseFelder(o, gut).instrument.art, 'keins');
});

test('leseFelder: filterziel.json is the alias (converted to a table), felder.json wins when both exist', () => {
  const o = tmp();
  schreibe(o, ALT_BK, FILTERZIEL_ALIAS);
  const t = leseFelder(o, null);
  assert.equal(t.instrument.art, 'graph');
  assert.equal(t.felder.cutoff.knopf, 1);
  assert.equal(t.felder.resonance.knopf, 2);
  schreibe(o, GRAPH);
  assert.equal(leseFelder(o, null).felder.drive.knopf, 3);
  fs.unlinkSync(path.join(o, FELDER_DATEI));
  assert.equal(leseFelder(o, null).felder.cutoff.knopf, 1, 'only the alias again');
  schreibe(o, { art: 'keins' }, FILTERZIEL_ALIAS);
  assert.equal(leseFelder(o, null).instrument.art, 'keins');
});

// --- the tail ----------------------------------------------------------------------------------------------------------------------------

test('feldParameter: roles, aliases (reso, pos), k<n>, positions clamped 0..1, a log cutoff needs a value above 0, no table = no pair', () => {
  assert.deepEqual(feldParameter(GRAPH, { drive: 0.3, k5: 2, reso: 20 }).paare, [[18, 0.3], [20, 1], [17, 0.5]]);
  assert.deepEqual(feldParameter(GRAPH, { k5: -1 }).paare, [[20, 0]]);
  assert.deepEqual(feldParameter(GRAPH, { cutoff: 0 }).paare, [], 'log of 0 has no value: the field is skipped');
  assert.deepEqual(feldParameter(GRAPH, { drive: NaN, attack: 'x' }).paare, []);
  assert.deepEqual(feldParameter(GRAPH, { drive: 0.2, k3: 0.9 }).paare, [[18, 0.2]], 'two names for knob 3: the first one in the text wins, one pair');
  assert.deepEqual(feldParameter(GRAPH, { s: 'x', note: 40 }).paare, [], 'fields that are no controls');
  assert.deepEqual(feldParameter({ v: 1, instrument: { art: 'keins' }, felder: {} }, { cutoff: 300 }).paare, []);
  assert.deepEqual(feldParameter(null, { cutoff: 300 }).paare, []);
  assert.deepEqual(feldParameter(GRAPH, null).paare, []);
});

test('Surge: roles become CCs (7-bit rounded), surge.<param> reaches the named parameter, k<n> is deaf with kein_knopf', () => {
  const r = ereignisse(plan('note("c2").drive(0.3).set({"surge.a_fm_depth": 0.4}).cutoff(1000)'), MIDI, 0, 4, 4, SURGE);
  assert.deepEqual(codes(r.evs[0]), [ERZ_PARAMETER.cc + 103, ERZ_PARAMETER.cc + 107, ERZ_PARAMETER.cc + 74]);
  nah(r.evs[0].param[0][1], Math.round(0.3 * 127) / 127);
  nah(r.evs[0].param[1][1], Math.round(0.4 * 127) / 127);
  assert.equal(r.felder.size, 0);
  const k = ereignisse(plan('note("c2").k3(.5)'), MIDI, 0, 4, 4, SURGE);
  assert.deepEqual([...k.felder], ['k3']);
  assert.equal(k.evs[0].param.length, 0);
  // D5: a CC the table does not name (the writer leaves out what the host did not report) is not sent and the field is deaf
  const ohne = felderVon({ art: 'surge', zeilen: JSON.parse(fs.readFileSync(path.join(HIER, '../../hosts/carla/surge_cc.json'), 'utf8')).zeilen.filter((z) => z.cc !== 103) });
  const d = ereignisse(plan('note("c2").drive(0.3).cutoff(1000)'), MIDI, 0, 4, 4, ohne);
  assert.deepEqual(codes(d.evs[0]), [ERZ_PARAMETER.cc + 74]);
  assert.deepEqual([...d.felder], ['drive']);
});

// --- deaf set and reasons -----------------------------------------------------------------------------------------------------------------

test('the deaf set: a role the graph has no knob for is deaf (kein_knopf), the known set follows the table, other fields stay deaf as before', () => {
  const nurCutoff = felderVon({ art: 'graph', id: 'g', namen: { 1: 'Cutoff' }, bereiche: { 1: bereich(150, 1350, true) } });
  const r = ereignisse(plan('note("c2").cutoff(300).resonance(5).room(0.3).drive(.2).k9(.5)'), MIDI, 0, 4, 4, nurCutoff);
  assert.deepEqual([...r.felder].sort(), ['drive', 'resonance', 'room']);
  assert.deepEqual(codes(r.evs[0]), [16, 24], 'cutoff and k9 (any n of 1..64 is valid on a graph)');
  for (const z of [null, { v: 1, instrument: { art: 'keins' }, felder: {} }]) {
    const k = ereignisse(plan('note("c2").cutoff(300).k3(.2)'), MIDI, 0, 4, 4, z);
    assert.deepEqual([...k.felder].sort(), ['cutoff', 'k3']);
    assert.equal(k.evs[0].param.length, 0);
  }
  assert.deepEqual(taubeFelder(['cutoff', 'drive', 'room', 'k3'], true, GRAPH), ['room'], 'taubeFelder with a table (third argument): the table decides');
  assert.deepEqual(taubeFelder(['cutoff', 'room'], true), ['cutoff', 'room'], 'without a table as before');
});

// Rollslip Task 10: ccn/ccv go to /erz/cc on an instrument stream with a host (Surge, no table); a graph stream and a kit stream keep them deaf.
test('taubeFelder: ccn and ccv are known on an instrument stream without a graph table, deaf on a graph table and on a kit stream', () => {
  assert.deepEqual(taubeFelder(['ccn', 'ccv'], true), []);
  assert.deepEqual(taubeFelder(['ccn', 'ccv'], true, SURGE), []);
  assert.deepEqual(taubeFelder(['ccn', 'ccv'], true, GRAPH), ['ccn', 'ccv']);
  assert.deepEqual(taubeFelder(['ccn', 'ccv'], false), ['ccn', 'ccv']);
});

test('a kit stream ignores the table: fields stay deaf and add no pair; an extra role is deaf with the reason nur_instrument (Q8)', () => {
  const kit = { note: new Map([['bd:0', 0]]), bank: new Map([['bd', 1]]) };
  const r = ereignisse(plan('s("bd").cutoff(300).reso(.3).drive(.2)'), kit, 0, 4, 4, GRAPH);
  assert.deepEqual([...r.felder].sort(), ['drive', 'reso']);
  assert.deepEqual(r.evs[0].param, [[81, 300]], 'cutoff is a kit sound field since W2-D (code 81), not a knob of the table');
  assert.deepEqual(taubGruende(['drive', 'reso'], false, GRAPH), { drive: 'kein_weg', reso: 'nur_instrument' });
  const p = new Planer({ strom: 1, kit, sende: () => {} });
  p.setze(kompiliere('s("bd").reso(.3).cutoff(300)').muster, -Infinity);
  p.takt(0);
  assert.deepEqual([...p.felder].sort(), ['reso']);
});

const dekodiereBundle = (buf) => dekodiere(buf).elemente;
const gesendet = (planer) => { const aus = []; planer.sende = (b) => aus.push(dekodiereBundle(b)); return aus; };
const evs = (aus) => aus.flat().filter((x) => x.adresse === '/erz/ev');

test('status.json: taub stays the list of names, taub_gruende says why (kein_knopf, kein_weg, nur_kit); release (wirkt_nicht) is a hint, not deaf', () => {
  const o = tmp();
  fs.writeFileSync(path.join(o, 'strom1.js'), 'note("c2").cutoff(300).release(.2).wt(.4).hcutoff(200).k9(.5)');
  schreibe(o, felderVon({ art: 'graph', id: 'g', namen: { 1: 'Cutoff', 6: 'Release' }, bereiche: { 1: bereich(150, 1350, true), 6: bereich(0, 1) }, klassen: { 6: 'wirkt_nicht' } }));
  const l = new StromLauf({ strom: 5, ziel: 'bk:x', ordner: o, sende: () => {}, beatJetzt: () => null, log: () => {} });
  l.musterLesen();
  l.takt(0);
  const st = leseStatus(o);
  assert.deepEqual([...st.taub].sort(), ['hcutoff', 'wt']);
  assert.deepEqual(st.taub_gruende, { hcutoff: 'kein_knopf', wt: 'kein_knopf' }, 'hcutoff is a role since W2-D: this graph has no high-pass knob');
  const o2 = tmp();
  fs.writeFileSync(path.join(o2, 'strom1.js'), 'note("c2").k3(.5).speed(2)');
  schreibe(o2, SURGE);
  const s = new StromLauf({ strom: 5, ziel: 'midi:1:1', ordner: o2, sende: () => {}, beatJetzt: () => null, log: () => {} });
  s.musterLesen();
  s.takt(0);
  assert.deepEqual(leseStatus(o2).taub_gruende, { k3: 'kein_knopf', speed: 'nur_kit' });
});

// --- planer / StromLauf: D3, D4, D1 --------------------------------------------------------------------------------------------------------

test('Planer.setzeFelder: the window already sent is replaced from the next beat (not the next bar), the pairs follow the table', () => {
  const p = new Planer({ strom: 5, kit: MIDI, sende: () => {} });
  p.setze(kompiliere('note("c2*4").cutoff(500)').muster, -Infinity);
  p.takt(0);   // sends [4, 12)
  const aus = gesendet(p);
  assert.equal(p.setzeFelder(liesAlias(ALT_BK), 5), true);
  const neu = evs(aus);
  assert.ok(neu.length > 0, 'a window was re-sent');
  assert.equal(Math.min(...neu.map((e) => e.werte[4])), 6, 'from the next beat (beat 6 at beat 5), not from the bar line 8');
  assert.ok(neu.every((e) => e.werte.includes(ERZ_PARAMETER.regler)), JSON.stringify(neu[0]));
  assert.equal(p.setzeFelder(liesAlias(ALT_BK), 5), false, 'same table: nothing');
  assert.equal(aus.length > 0 && p.felder.size, 0);
});

test('D3/D4: a change of the mapping (another knob for the same field) replaces from the next beat; no event after it carries the old code', () => {
  const knopf = (n) => felderVon({ art: 'graph', id: 'g', namen: { [n]: 'Cutoff' }, bereiche: { [n]: bereich(150, 1350, true) } });
  const p = new Planer({ strom: 5, kit: MIDI, sende: () => {}, tabelle: knopf(3) });
  p.setze(kompiliere('note("c2*4").cutoff(500)').muster, -Infinity);
  p.takt(0);   // knob 3 (code 16 + 3 - 1)
  const aus = gesendet(p);
  assert.equal(p.setzeFelder(knopf(1), 5.1), true);
  const neu = evs(aus);
  const alt = ERZ_PARAMETER.regler + 2;
  assert.ok(neu.length > 0);
  assert.equal(Math.min(...neu.map((e) => e.werte[4])), 6);
  assert.ok(neu.every((e) => !e.werte.includes(alt) && e.werte.includes(ERZ_PARAMETER.regler)), 'only the new knob code');
  p.setzeFelder(knopf(2), 5.8);
  assert.equal(Math.min(...evs(aus).slice(neu.length).map((e) => e.werte[4])), 7);
});

test('D1: an event without the control carries no pair (the core releases the hold); a pattern replaced by one without fields re-sends no pair', () => {
  const r = ereignisse(plan('cat(note("c2*2").drive(.3).cutoff(300), note("c2*2"))'), MIDI, 0, 8, 4, GRAPH);
  assert.equal(r.evs.length, 4);
  assert.deepEqual(r.evs.slice(0, 2).map((e) => e.param.length), [2, 2]);
  assert.deepEqual(r.evs.slice(2).map((e) => e.param), [[], []], 'cycle 1 names nothing: no reset pair, no zero');
  const p = new Planer({ strom: 5, kit: MIDI, sende: () => {}, tabelle: GRAPH });
  p.setze(kompiliere('note("c2*4").drive(.5)').muster, -Infinity);
  p.takt(0);
  const aus = gesendet(p);
  p.setze(kompiliere('note("c2*4")').muster, 5);
  const neu = evs(aus);
  assert.ok(neu.length > 0);
  assert.ok(neu.every((e) => e.werte.length === 7), `an event without tail: ${JSON.stringify(neu[0])}`);
});

test('D4 StromLauf: the deaf report follows a table change at once (taub empty once mapped, back when the file is removed), the file name is felder.json', () => {
  const o = tmp();
  fs.writeFileSync(path.join(o, 'strom1.js'), 'note("c2*4").cutoff(500).resonance(5)');
  let beat = null;
  const l = new StromLauf({ strom: 5, ziel: 'bk:x', ordner: o, sende: () => {}, beatJetzt: () => beat, log: () => {} });
  l.musterLesen();
  l.takt(0);
  assert.deepEqual([...leseStatus(o).taub].sort(), ['cutoff', 'resonance'], 'no table: both deaf');
  beat = 5;
  schreibe(o, liesAlias(ALT_BK));
  assert.equal(l.felderLesen(), true);
  assert.deepEqual(leseStatus(o).taub, [], 'mapped: not deaf any more, without waiting for a new pattern');
  l.takt(1);
  assert.deepEqual(leseStatus(o).taub, []);
  fs.unlinkSync(path.join(o, FELDER_DATEI));
  assert.equal(l.felderLesen(), true);
  assert.deepEqual([...leseStatus(o).taub].sort(), ['cutoff', 'resonance'], 'removed: deaf again');
  assert.equal(path.basename(l.filterzielPfad), FELDER_DATEI, 'the watch path of generator_bk.mjs');
});

test('StromLauf: felder.json at construction, a change re-read (true), a broken file keeps the table, a removed file removes it, the alias works', () => {
  const o = tmp();
  schreibe(o, GRAPH);
  const l = new StromLauf({ strom: 5, ziel: 'bk:x', ordner: o, sende: () => {}, beatJetzt: () => null, log: () => {} });
  assert.equal(l.planer.tabelle.instrument.art, 'graph');
  assert.equal(l.felderLesen(), false, 'unchanged');
  schreibe(o, SURGE);
  assert.equal(l.felderLesen(), true);
  assert.equal(l.planer.tabelle.instrument.art, 'surge');
  schreibe(o, '{ broken');
  assert.equal(l.felderLesen(), false);
  assert.equal(l.planer.tabelle.instrument.art, 'surge', 'broken: the last table stays');
  fs.unlinkSync(path.join(o, FELDER_DATEI));
  assert.equal(l.felderLesen(), true);
  assert.equal(l.planer.tabelle, null);
  schreibe(o, ALT_BK, FILTERZIEL_ALIAS);
  assert.equal(l.felderLesen(), true);
  assert.equal(l.planer.tabelle.felder.cutoff.knopf, 1);
});
