// Rack W2-D: the Strudel fields of a kit sound reach the core 1:1 (tail codes 80..107), the gain/velocity split on a kit stream, deaf fields with a reason,
// pairs dropped by priority when one beat is too big for a bundle, and the quick wins for instrument streams (pan, high-pass, crush, shape, sustain, glide,
// vibrato roles; gain(0), n().s(), notes outside 0..127).
// All patterns go through real Strudel (kompiliere).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StromLauf } from '../src/stream_run.mjs';
import { kompiliere } from '../src/compile.mjs';
import { ereignisse, evGroesse, passeAn, midiNote, midiNoteRoh, EV_BUDGET } from '../src/window.mjs';
import { Planer } from '../src/planner.mjs';
import { felderVon, pruefeFelder, rolleVon } from '../src/fields_table.mjs';
import { feldParameter } from '../src/fields_file.mjs';
import { taubeFelder, taubGruende, SENDS_AKTIV, KIT_FELDER, PRIORITAET } from '../src/fields_bekannt.mjs';
import { EIGENE_CONTROLS } from '../src/strudel.mjs';
import { dekodiere } from '../../contract/mock_core/osc.mjs';
import { ERZ_PARAMETER as P } from '../../contract/osc_addresses.ts';

const KIT = { name: 't', note: new Map([['bd:0', 0], ['hh:0', 1], ['sd:0', 2]]), bank: new Map([['bd', 1], ['hh', 1], ['sd', 1]]) };
const MIDI = { midi: true };
const plan = (text) => [{ ab: 0, nr: 1, muster: kompiliere(text).muster }];
const kitEvs = (text, a = 0, b = 4) => ereignisse(plan(text), KIT, a, b, 4);
const mitCode = (e, code) => e.param.filter((p) => p[0] === code);
const nah = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);

// --- the field table of the plan (section 1) ----------------------------------------------------------------------------------------------

test('s("hh*8").pan(sine): every hap carries code 80 with its own value', () => {
  const { evs, felder } = kitEvs('s("hh*8").pan(sine)');
  assert.equal(evs.length, 8);
  for (const e of evs) {
    assert.equal(mitCode(e, P.pan).length, 1);
    assert.ok(mitCode(e, P.pan)[0][1] >= 0 && mitCode(e, P.pan)[0][1] <= 1);
  }
  assert.ok(new Set(evs.map((e) => mitCode(e, P.pan)[0][1])).size > 4, 'a signal gives a different pan per hap');
  assert.equal(felder.size, 0, 'pan is not deaf on a kit stream');
});

test('a hap without a key sends no pair for it (an absent key means: the pad default applies in the core)', () => {
  const { evs } = kitEvs('s("hh*4")');
  assert.deepEqual(evs.map((e) => e.param), [[], [], [], []]);
  const { evs: mit } = kitEvs('s("hh*2").pan("0.5 0.5")');
  assert.deepEqual(mit.map((e) => e.param), [[[P.pan, 0.5]], [[P.pan, 0.5]]], 'pan 0.5 is sent although it equals the usual centre: the generator never infers pad defaults');
  const { evs: ohne } = kitEvs('s("hh*2").lpf(800)');
  assert.ok(ohne.every((e) => mitCode(e, P.pan).length === 0));
});

test('.lpf(800) arrives as cutoff and goes as code 81; .hpf, .bpf, .lpq, .hpq and the filter envelope map too', () => {
  const { evs } = kitEvs('s("hh").lpf(800).lpq(3).hpf(300).hpq(2).bpf(500).bpq(4).lpenv(2).lpa(.1).lpd(.2).lps(.3).lpr(.4)');
  const p = Object.fromEntries(evs[0].param);
  assert.deepEqual(p, { [P.cutoff]: 800, [P.resonance]: 3, [P.hcutoff]: 300, [P.hresonance]: 2, [P.bandf]: 500, [P.bandq]: 4, [P.lpenv]: 2,
    [P.lpattack]: .1, [P.lpdecay]: .2, [P.lpsustain]: .3, [P.lprelease]: .4 });
});

test('.ftype: the strings 12db, ladder, 24db map to 0, 1, 2; a number passes through', () => {
  for (const [text, code] of [['"12db"', 0], ['"ladder"', 1], ['"24db"', 2], ['2', 2]]) {
    const { evs } = kitEvs(`s("hh").ftype(${text})`);
    assert.deepEqual(mitCode(evs[0], P.ftype), [[P.ftype, code]], `ftype ${text}`);
  }
  assert.deepEqual(kitEvs('s("hh").ftype("nonsense")').evs[0].param, [], 'a string outside the list sends nothing');
});

test('shape, distort, crush, coarse, decay, sustain, accelerate, loop, loopBegin, loopEnd, nudge map to their codes', () => {
  const { evs, felder } = kitEvs('s("hh").shape(.3).distort(.4).crush(8).coarse(4).decay(.2).sustain(.5).accelerate(1).loop(1).loopBegin(.1).loopEnd(.6).nudge(.01)');
  assert.deepEqual(Object.fromEntries(evs[0].param), { [P.shape]: .3, [P.distort]: .4, [P.crush]: 8, [P.coarse]: 4, [P.decay]: .2, [P.sustain]: .5,
    [P.accelerate]: 1, [P.loop]: 1, [P.loop_begin]: .1, [P.loop_end]: .6, [P.nudge]: .01 });
  assert.equal(felder.size, 0);
});

test('an explicit n gives the wire flag 107 (explicit variant); no n gives none', () => {
  assert.deepEqual(mitCode(kitEvs('s("hh").n(0)').evs[0], P.variante), [[P.variante, 1]]);
  assert.deepEqual(mitCode(kitEvs('s("hh")').evs[0], P.variante), []);
});

// --- gain and velocity are separate fields on a kit stream ---------------------------------------------------------------------------------

test('.gain(1.5).velocity(.5): velocity 0.5 and the pair [gain, 1.5]; gain no longer replaces velocity', () => {
  const { evs } = kitEvs('s("hh").gain(1.5).velocity(.5)');
  assert.equal(evs[0].velocity, 0.5);
  assert.deepEqual(mitCode(evs[0], P.gain), [[P.gain, 1.5]]);
});

test('.gain(.8) alone: velocity 1 and gain 0.8; no gain and no velocity: velocity 1 and no pair; postgain multiplies into the gain pair', () => {
  const a = kitEvs('s("hh").gain(.8)').evs[0];
  assert.equal(a.velocity, 1);
  assert.deepEqual(mitCode(a, P.gain), [[P.gain, .8]]);
  const b = kitEvs('s("hh")').evs[0];
  assert.equal(b.velocity, 1);
  assert.deepEqual(mitCode(b, P.gain), []);
  nah(mitCode(kitEvs('s("hh").gain(2).postgain(.5)').evs[0], P.gain)[0][1], 1);
  nah(mitCode(kitEvs('s("hh").postgain(.25)').evs[0], P.gain)[0][1], .25);
});

test('.gain(0) on a kit stream keeps the event and sends the pair [gain, 0]; a velocity above 1 is clamped, as before', () => {
  const { evs } = kitEvs('s("hh").gain(0)');
  assert.equal(evs.length, 1);
  assert.deepEqual(mitCode(evs[0], P.gain), [[P.gain, 0]]);
  assert.equal(kitEvs('s("hh").velocity(3)').evs[0].velocity, 1);
});

test('instrument stream: velocity (default 0.9) times gain, unchanged', () => {
  const { evs } = ereignisse(plan('note("c2 e2").gain(.5)'), MIDI, 0, 4);
  nah(evs[0].velocity, .45);
  assert.deepEqual(evs[0].param, []);
});

// --- deaf fields with a reason -------------------------------------------------------------------------------------------------------------

test('.size(.9) is deaf on a kit stream with the reason nur_strom_fx (the hap key is roomsize); so are delaytime, delayfeedback and orbit, but room and delay sound since W2-G', () => {
  const { felder } = kitEvs('s("hh").size(.9).delaytime(.2).delayfeedback(.4).orbit(2).room(.3).delay(.5)');
  assert.deepEqual([...felder].sort(), ['delayfeedback', 'delaytime', 'orbit', 'roomsize']);   // room and delay are known fields now
  const g = taubGruende([...felder], false);
  assert.deepEqual(g, { delayfeedback: 'nur_strom_fx', delaytime: 'nur_strom_fx', orbit: 'nur_strom_fx', roomsize: 'nur_strom_fx' });
  assert.equal(SENDS_AKTIV, true);
});

test('room and delay send their pairs 99 and 100 and are not deaf on a kit stream (W2-G wired them into fx/3 and fx/4)', () => {
  const { evs } = kitEvs('s("hh").room(.3).delay(.5)');
  assert.deepEqual(Object.fromEntries(evs[0].param), { [P.room]: .3, [P.delay]: .5 });
});

test('the other deaf fields keep the reason kein_weg: hpenv, bpenv, vowel, phaser, tremolo, bank, shapevol, distortvol', () => {
  const namen = ['hpenv', 'bpenv', 'vowel', 'phaser', 'tremolo', 'bank', 'shapevol', 'distortvol'];
  assert.deepEqual(taubeFelder(namen, false), [...namen].sort());
  assert.ok(Object.values(taubGruende(namen, false)).every((g) => g === 'kein_weg'));
});

test('pruefeFelder on a kit stream names nur_strom_fx too (the editor hints use it)', () => {
  const f = pruefeFelder(['roomsize', 'pan', 'room'], null, 'kit');
  assert.deepEqual(f.map((x) => [x.feld, x.grund]), [['roomsize', 'nur_strom_fx']]);
  assert.ok(f[0].text.includes('stream'));
});

test('the known kit fields are not deaf: every key of KIT_FELDER, room and delay included since W2-G, is known to taubeFelder', () => {
  const namen = KIT_FELDER.map(([k]) => k);
  assert.ok(namen.includes('room') && namen.includes('delay'));
  assert.deepEqual(taubeFelder(namen, false), []);
});

// --- a beat that is too big: pairs of lowest priority drop, counted, never thrown -------------------------------------------------------------

const ZWOELF = 's("hh").pan(.1).lpf(900).hpf(300).gain(.9).decay(.2).crush(8).shape(.3).distort(.2).coarse(4).sustain(.5).resonance(5).lpenv(2)';
const sechzehn = `stack(${Array(16).fill(ZWOELF).join(',')})`;

test('16 hats on one beat with 12 pairs each: passeAn drops the lowest priority pairs until the beat fits, pan and cutoff stay', () => {
  const { evs } = kitEvs(sechzehn);
  const bei0 = evs.filter((e) => e.beat === 0);
  assert.equal(bei0.length, 16);
  assert.ok(bei0.every((e) => e.param.length === 12));
  assert.ok(bei0.reduce((s, e) => s + evGroesse(e), 0) > EV_BUDGET, 'precondition: the beat is too big');
  const weg = passeAn(evs, []);
  assert.ok(weg > 0);
  assert.ok(evs.filter((e) => e.beat === 0).reduce((s, e) => s + evGroesse(e), 0) <= EV_BUDGET);
  assert.ok(evs.every((e) => mitCode(e, P.pan).length === 1 && mitCode(e, P.cutoff).length === 1), 'pan and cutoff are the last to go');
  assert.equal(weg, 16 * 12 - evs.reduce((s, e) => s + e.param.length, 0), 'the count is the number of pairs dropped');
});

test('passeAn leaves a beat that fits alone and never touches the structural pairs (speed, halbton, halten, begin, end, cut, laenge_beats, variante)', () => {
  const { evs } = kitEvs('s("hh*4").pan(.2).speed(2)');
  const vorher = JSON.stringify(evs);
  assert.equal(passeAn(evs, []), 0);
  assert.equal(JSON.stringify(evs), vorher);
  const { evs: s } = kitEvs(sechzehn.replace(/s\("hh"\)/g, 's("hh").speed(2).cut(1).begin(.1).end(.9).note("c3").clip(.5)'));
  passeAn(s, []);
  for (const e of s) for (const code of [P.speed, P.cut, P.begin, P.end, P.halbton, P.halten]) assert.equal(mitCode(e, code).length, 1, `code ${code}`);
});

test('the Planer sends the 16 hats without throwing and counts the dropped pairs (status.ueberzaehlig_paare); a new pattern resets the count', () => {
  const bundles = [];
  const p = new Planer({ strom: 1, kit: KIT, sende: (b) => bundles.push(b), jetztUs: () => 0, taktart: 4 });
  p.setze(kompiliere(sechzehn).muster, -Infinity);
  assert.doesNotThrow(() => p.takt(0));
  assert.ok(p.ueberzaehligPaare > 0);
  const evs = bundles.flatMap((b) => dekodiere(b).elemente.slice(1));
  assert.equal(evs.length, 16 * 2, '16 hats on the first beat of each of the two bars sent, none lost');
  p.setze(kompiliere('s("hh")').muster, -Infinity);
  assert.equal(p.ueberzaehligPaare, 0);
});

test('PRIORITAET lists pan, cutoff, gain, decay first and holds every kit code once', () => {
  assert.deepEqual(PRIORITAET.slice(0, 4), ['pan', 'cutoff', 'gain', 'decay']);
  assert.equal(new Set(PRIORITAET).size, PRIORITAET.length);
  for (const n of PRIORITAET) assert.ok(n in P, `${n} is a tail code`);
  for (const [, n] of KIT_FELDER) assert.ok(PRIORITAET.includes(n) || n === 'variante', `${n} has a priority`);
});

// --- instrument streams: roles for pan, high-pass, crush, shape, sustain, glide, vibrato -------------------------------------------------------

const bereich = (min, max, extra = {}) => ({ min, max, log: false, vorgabe: 0.5, ...extra });
const GRAPH = felderVon({ art: 'graph', id: 'g', namen: { 1: 'Cutoff', 2: 'HP Cutoff', 3: 'HP Reso', 4: 'Crush', 5: 'Shape', 6: 'Sustain', 7: 'Glide', 8: 'Vibrato', 9: 'Pan' },
  bereiche: { 1: bereich(150, 1350, { log: true }), 2: bereich(200, 800, { log: true }), 3: bereich(0, 1), 4: bereich(24, 4), 5: bereich(0, 1, { rastet: 1 }), 6: bereich(0, 1),
    7: bereich(0, 500), 8: bereich(0, 100), 9: bereich(-1, 1) } });

test('the new roles resolve to knobs: pan, hcutoff (log Hz), hresonance, crush (its real range), sustain, glide, vibrato; a latched Shape is no waveshaper', () => {
  assert.deepEqual(Object.keys(GRAPH.felder).sort(), ['cutoff', 'crush', 'drive', 'glide', 'hcutoff', 'hresonance', 'pan', 'sustain', 'vibrato'].sort());
  assert.equal(GRAPH.felder.pan.knopf, 9);
  assert.deepEqual(GRAPH.felder.pan.umrechnung, { art: 'position' });
  assert.equal(GRAPH.felder.hcutoff.knopf, 2);
  assert.deepEqual(GRAPH.felder.hcutoff.umrechnung, { art: 'log', min: 200, max: 800 });
  assert.equal(GRAPH.felder.hresonance.knopf, 3);
  assert.equal(GRAPH.felder.crush.knopf, 4);
  assert.deepEqual(GRAPH.felder.crush.umrechnung, { art: 'linear', von: [24, 4], nach: [0, 1] }, 'crush bits 24..4 of the knob map to its position');
  assert.equal(GRAPH.felder.shape, undefined, 'a latched Shape knob (a filter shape) is not a distortion');
  assert.equal(GRAPH.felder.sustain.knopf, 6);
  assert.equal(GRAPH.felder.glide.knopf, 7);
  assert.equal(GRAPH.felder.vibrato.knopf, 8);
});

test('a free Shape knob (not latched) is the shape role; the second tier of sustain (amp sustain) is found', () => {
  const t = felderVon({ art: 'graph', id: 'h', namen: { 1: 'Waveshaper', 2: 'Amp Sustain' }, bereiche: { 1: bereich(0, 1), 2: bereich(0, 1) } });
  assert.equal(t.felder.shape.knopf, 1);
  assert.equal(t.felder.sustain.knopf, 2);
});

test('the Strudel texts reach the knobs: .pan(.25) -> pair of knob 9, .hpf(400) -> knob 2 in log position, .crush(4) -> position 1, .vib(.5) -> knob 8, .glide(.2) -> knob 7', () => {
  const { evs, felder } = ereignisse(plan('note("c2").pan(.25).hpf(400).hpq(.5).crush(4).vib(.5).glide(.2).sustain(.6)'), MIDI, 0, 4, 4, GRAPH);
  assert.equal(felder.size, 0, 'none of them is deaf');
  const p = Object.fromEntries(evs[0].param.map(([c, w]) => [c, w]));
  // the core takes four controls per event: the first four texts (pan, hpf, hpq, crush) are sent, vib/glide/sustain are counted
  assert.equal(evs[0].param.length, 4);
  nah(p[P.regler + 8], 0.25);   // pan: position
  nah(p[P.regler + 1], Math.log(400 / 200) / Math.log(4));   // hpf: log
  nah(p[P.regler + 2], 0.5 / 40);   // hpq: linear 0..40 like resonance
  nah(p[P.regler + 3], 1);   // crush 4 bits: the knob's max
});

test('feldParameter: vibrato from .vib and .vibrato, glide as an extra control, crush 16 clamps into the knob range', () => {
  const a = feldParameter(GRAPH, { vib: 0.3 }).paare;
  assert.deepEqual(a, [[P.regler + 7, 0.3]]);   // vib is a name of the role vibrato (position: the text value)
  const g = feldParameter(GRAPH, { glide: .2 }).paare;
  assert.deepEqual(g, [[P.regler + 6, .2]]);
  const c = feldParameter(GRAPH, { crush: 16 }).paare;
  nah(c[0][1], (16 - 24) / (4 - 24));
});

test('rolleVon knows the new names and aliases; glide is registered as an own Strudel control (Strudel has none)', () => {
  for (const n of ['pan', 'hcutoff', 'hresonance', 'crush', 'shape', 'sustain', 'glide', 'vibrato']) assert.equal(rolleVon(n), n);
  assert.equal(rolleVon('vib'), 'vibrato');
  assert.equal(rolleVon('hpf'), 'hcutoff');
  assert.equal(rolleVon('hpq'), 'hresonance');
  assert.ok('glide' in EIGENE_CONTROLS);
});

test('on a stream without those knobs the new roles say kein_knopf, not kein_weg', () => {
  const t = felderVon({ art: 'graph', id: 'x', namen: { 1: 'Cutoff' }, bereiche: { 1: bereich(150, 1350, { log: true }) } });
  const f = pruefeFelder(['pan', 'crush', 'glide'], t, 'graph');
  assert.deepEqual(f.map((x) => [x.feld, x.grund]), [['pan', 'kein_knopf'], ['crush', 'kein_knopf'], ['glide', 'kein_knopf']]);
  assert.deepEqual(pruefeFelder(['glide'], null, 'kit').map((x) => x.grund), ['nur_instrument']);
});

// --- quick wins: gain(0), n().s(), notes outside the range ------------------------------------------------------------------------------------

test('gain(0) on an instrument stream is silence: no note (velocity 0 would be clamped to 1 on a MIDI host); a tiny gain that still rounds to velocity 1 plays', () => {
  const { evs } = ereignisse(plan('note("c2 e2 g2").gain("0 1 .01")'), MIDI, 0, 4);
  assert.deepEqual(evs.map((e) => e.note), [40, 43], 'the first note (gain 0) is gone');
  assert.equal(ereignisse(plan('note("c2").velocity(0)'), MIDI, 0, 4).evs.length, 0);
  assert.equal(ereignisse(plan('note("c2").gain(.01)'), MIDI, 0, 4).evs.length, 1);
  assert.equal(ereignisse(plan('note("c2").gain(.003)'), MIDI, 0, 4).evs.length, 0);
});

test('n(5).s("piano") on an instrument stream keeps the note; note still wins; s without n and without note stays no note', () => {
  assert.equal(ereignisse(plan('n("5").s("piano")'), MIDI, 0, 4).evs[0].note, 5);
  assert.equal(midiNote({ n: 5, s: 'x' }, true), 5);
  assert.equal(midiNote({ n: 5, s: 'x', note: 7 }, true), 7);
  assert.equal(midiNote({ s: 'x' }, true), null);
  assert.equal(midiNote({ n: 5, s: 'x' }), null, 'without the flag a sound index stays no pitch (pattern facts, clips)');
});

test('a note outside 0..127 on an instrument stream is reported as ausserhalb, not as an unknown sound of the kit', () => {
  const { evs, unbekannt, ausserhalb } = ereignisse(plan('note("200 60 -3")'), MIDI, 0, 4);
  assert.deepEqual(evs.map((e) => e.note), [60]);
  assert.equal(unbekannt.size, 0);
  assert.deepEqual([...ausserhalb].sort(), ['-3', '200']);
  assert.equal(midiNoteRoh({ note: 200 }), 200);
  assert.equal(midiNote({ note: 200 }), null);
  const k = ereignisse(plan('s("nonsense")'), KIT, 0, 4);
  assert.deepEqual([...k.unbekannt], ['nonsense']);
  assert.equal(k.ausserhalb.size, 0);
});

test('the Planer keeps ausserhalb apart from unbekannt and resets it with the pattern', () => {
  const p = new Planer({ strom: 2, kit: MIDI, sende: () => {}, jetztUs: () => 0, taktart: 4 });
  p.setze(kompiliere('note("200 60")').muster, -Infinity);
  const unbekannt = p.takt(0);
  assert.equal(unbekannt.size, 0);
  assert.deepEqual([...p.ausserhalb], ['200']);
  p.setze(kompiliere('note("60")').muster, -Infinity);
  assert.equal(p.ausserhalb.size, 0);
});

test('StromLauf: status.json carries ausserhalb for a note outside 0..127 and taub_gruende with nur_strom_fx, and drops both with the next pattern', () => {
  const o = fs.mkdtempSync(path.join(os.tmpdir(), 'rack-'));
  fs.writeFileSync(path.join(o, 'strom1.js'), 'note("200 60").size(.5)');
  const l = new StromLauf({ strom: 5, ziel: 'bk:x', ordner: o, sende: () => {}, beatJetzt: () => null, log: () => {} });
  l.musterLesen();
  l.takt(0);
  const st = JSON.parse(fs.readFileSync(path.join(o, 'status.json'), 'utf8'));
  assert.deepEqual(st.ausserhalb, ['200']);
  assert.deepEqual(st.taub, ['roomsize']);
  assert.deepEqual(st.taub_gruende, { roomsize: 'nur_strom_fx' });
  assert.equal(st.unbekannt, undefined);
  fs.writeFileSync(path.join(o, 'strom1.js'), 'note("60")');
  l.musterLesen();
  l.takt(0);
  assert.equal(JSON.parse(fs.readFileSync(path.join(o, 'status.json'), 'utf8')).ausserhalb, undefined);
});
