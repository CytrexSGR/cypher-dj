// Studio jam stage 3, task S1: one resolver for the controls of a Strudel text (project/pattern_targets.ts): cutoff and resonance on the filter knobs of a
// Baukasten graph, a refusal with a reason instead of a silent drop, the same envelopes in the jam and in PRODUCTION.
import test from 'node:test';
import assert from 'node:assert/strict';
import { neuesProjekt } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { vorlageBefehle, vorlageVon } from '../project/werkbank.ts';
import { wendeMusterAn } from '../project/pattern_clip.ts';
import { musterZiele } from '../project/pattern_targets.ts';
import { JAM_TAKTE } from '../project/jam_loop.ts';
import { musterZuEreignissen } from '../../generator/src/pattern_ereignisse.mjs';
import { specProjekt } from './support/project.mjs';

// the real ranges of the demo graphs (graphs.ts reglerBereiche): knob 1 Cutoff log, knob 2 Resonance
const BEREICHE = {
  'synth-mono': { namen: { 1: 'Cutoff', 2: 'Resonance' }, bereiche: { 1: { min: 40, max: 12000, log: true, vorgabe: 0.5 }, 2: { min: 0, max: 1, log: false, vorgabe: 0.5 } } },
  'synth-poly': { namen: { 1: 'Cutoff', 2: 'Resonance' }, bereiche: { 1: { min: 30, max: 12000, log: true, vorgabe: 0.5 }, 2: { min: 0, max: 0.88, log: false, vorgabe: 0.5 } } },
  'drums-909': { namen: { 1: 'Tune', 2: 'Decay' }, bereiche: { 1: { min: 0, max: 1, log: false, vorgabe: 0.5 }, 2: { min: 0, max: 1, log: false, vorgabe: 0.5 } } },
  'lin-filter': { namen: { 1: 'cutoff ' }, bereiche: { 1: { min: 0, max: 1, log: false, vorgabe: 0.5 } } },
};
const bkRegler = (g) => BEREICHE[g] ?? null;
const ctx = { musterUebersetze: musterZuEreignissen, bkRegler };
const auswerten = (code, takte = 1) => { const r = musterZuEreignissen({ code, takte }); assert.ok(r.ok, JSON.stringify(r)); return r; };
const runde6 = (x) => Math.round(x * 1e6) / 1e6;
const nah = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

function spurBk(graph, parameter = {}) {
  return { id: 'sb', nr: 9, name: 'BK', farbe: '#3b8de0', art: 'instrument', geraet: { art: 'intern', name: 'bk', graph, parameter },
    fader_db: 0, pan: 0, mute: false, solo: false, clips: [] };
}
const basis = (spur) => (ziel) => (ziel.startsWith('geraet.k') ? (spur.geraet.parameter[ziel.slice(7)] ?? 0.5) : 0);
const wende = (spur, code, klaenge = null) => wendeMusterAn(auswerten(code), spur, klaenge, null, basis(spur), undefined, musterZiele(null, spur, bkRegler));

test('cutoff on synth-mono is knob 1: log position of the Strudel value minus the track knob', () => {
  const spur = spurBk('synth-mono', { k1: 0.25 });
  const r = wende(spur, 'note("c2").cutoff(800)');
  assert.deepEqual(r.ohne_ziel, []);
  assert.equal(r.huellkurven.length, 1);
  assert.equal(r.huellkurven[0].ziel, 'geraet.k1');
  const soll = runde6(Math.log(800 / 40) / Math.log(12000 / 40) - 0.25);
  nah(r.huellkurven[0].punkte[0].wert, soll);
});

test('cutoff is clamped into the range of the knob before the log', () => {
  const r = wende(spurBk('synth-mono', { k1: 0.5 }), 'note("c2").cutoff(20)');
  nah(r.huellkurven[0].punkte[0].wert, -0.5);
});

test('resonance 20 on synth-poly is knob 2 at 0.5 minus the knob', () => {
  const r = wende(spurBk('synth-poly', { k2: 0.2 }), 'note("c2").resonance(20)');
  assert.equal(r.huellkurven[0].ziel, 'geraet.k2');
  nah(r.huellkurven[0].punkte[0].wert, 0.3);
});

test('the label is matched trimmed and without case', () => {
  const z = musterZiele(null, spurBk('lin-filter'), bkRegler);
  assert.equal(z('cutoff').grund, 'kein_filter', 'a linear Cutoff knob is no range in Hz');
});

test('a graph without a Cutoff knob: ohne_ziel with the reason kein_filter and a text naming graph', () => {
  const r = wende(spurBk('drums-909'), 'note("c2").cutoff(800)');
  assert.deepEqual(r.ohne_ziel, ['cutoff']);
  assert.deepEqual(r.ohne_ziel_gruende, { cutoff: 'kein_filter' });
  assert.equal(r.huellkurven.length, 0);
  assert.ok(r.hinweise.some((h) => h.includes('drums-909')), r.hinweise.join('|'));
});

test('a linear Cutoff knob gives kein_filter', () => {
  const r = wende(spurBk('lin-filter'), 'note("c2").cutoff(800)');
  assert.deepEqual(r.ohne_ziel_gruende, { cutoff: 'kein_filter' });
});

test('an unknown graph gives kein_filter', () => {
  const r = wende(spurBk('nope'), 'note("c2").cutoff(800).resonance(10)');
  assert.deepEqual(r.ohne_ziel_gruende, { cutoff: 'kein_filter', resonance: 'kein_filter' });
});

test('a kit track gives kein_filter; a Surge track takes cutoff on the CC row (strand F)', () => {
  const kit = { id: 'sk', nr: 4, name: 'Kit', farbe: '#fff', art: 'instrument', geraet: { art: 'intern', name: 'kit', kit: 'k' }, fader_db: 0, pan: 0, mute: false, solo: false, clips: [] };
  const klaenge = [{ name: 'bd:0', note: 0 }];
  const rk = wende(kit, 's("bd").cutoff(800)', klaenge);
  assert.deepEqual(rk.ohne_ziel_gruende, { cutoff: 'kein_filter' });
  const surge = specProjekt().spuren[2];
  const rs = wende(surge, 'note("c2").cutoff(800)');
  assert.equal(rs.ohne_ziel_gruende, undefined);
  assert.deepEqual(rs.huellkurven.map((h) => h.ziel), ['geraet.cc74'], 'absolute 0..1, no base');
});

test('RB-338 keeps its rows: the cutoff envelope is the one of the table', () => {
  const spur = specProjekt().spuren[1];
  const mit = wendeMusterAn(auswerten('note("c2").cutoff(800)'), spur, null, null, () => 0, undefined, musterZiele(null, spur, bkRegler));
  const ohne = wendeMusterAn(auswerten('note("c2").cutoff(800)'), spur, null, null, () => 0);
  assert.equal(mit.huellkurven[0].ziel, 'geraet.cutoff');
  assert.deepEqual(mit, ohne);
  assert.equal(mit.ohne_ziel_gruende, undefined);
});

test('a text without the controls keeps its result (no ohne_ziel_gruende)', () => {
  const r = wende(spurBk('synth-mono'), 'note("c2 e2")');
  assert.equal(r.ohne_ziel_gruende, undefined);
});

test('a field without any table row stays in ohne_ziel alone', () => {
  const r = wende(spurBk('synth-mono'), 'note("c2").orbit(2)');
  assert.deepEqual(r.ohne_ziel, ['orbit']);
  assert.equal(r.ohne_ziel_gruende, undefined);
});

test('the jam and PRODUCTION give the same envelope for one text on one bk track', () => {
  const code = 'note("c2 e2").cutoff("<400 2000>").resonance(10)';
  const modul = fuehreListeAus({ ...neuesProjekt('M'), werkbank: { schema: 1 } }, vorlageBefehle(vorlageVon('techno-130-start'))).projekt;
  const leer = modul.spuren.find((s) => s.clips[0] && s.clips[0].noten.length === 0) ?? modul.spuren[1];
  leer.geraet = { art: 'intern', name: 'bk', graph: 'synth-mono', parameter: { k1: 0.3 } };
  const jam = fuehreListeAus(modul, [{ befehl: 'clip_aus_muster', clip_id: leer.clips[0].id, code, jam: true, ueberschreiben: true }], ctx);
  const cj = jam.projekt.spuren.find((s) => s.id === leer.id).clips[0];
  assert.ok(cj.huellkurven?.length === 2, JSON.stringify(cj.huellkurven));
  const prod = fuehreListeAus(modul, [{ befehl: 'clip_aus_muster', spur_id: leer.id, start_beat: 64, code, takte: 2 }], ctx);
  const cp = prod.projekt.spuren.find((s) => s.id === leer.id).clips.at(-1);
  assert.deepEqual(cp.huellkurven, cj.huellkurven);
  assert.deepEqual(cp.huellkurven.map((h) => h.ziel).sort(), ['geraet.k1', 'geraet.k2']);
  assert.ok(JAM_TAKTE > 0);
});

test('an untouched knob starts at the graph start position: cutoff(800) is 800 Hz, not 800 Hz minus 0.5', () => {
  const reg = (g) => (g === 'synth-vor' ? { namen: { 1: 'Cutoff' }, bereiche: { 1: { min: 40, max: 12000, log: true, vorgabe: 0.8 } } } : null);
  const spur = spurBk('synth-vor');
  const r = wendeMusterAn(auswerten('note("c2").cutoff(800)'), spur, null, null, basis(spur), undefined, musterZiele(null, spur, reg));
  nah(r.huellkurven[0].punkte[0].wert, runde6(Math.log(800 / 40) / Math.log(12000 / 40) - 0.8));
  const beruehrt = spurBk('synth-vor', { k1: 0.25 });
  const r2 = wendeMusterAn(auswerten('note("c2").cutoff(800)'), beruehrt, null, null, basis(beruehrt), undefined, musterZiele(null, beruehrt, reg));
  nah(r2.huellkurven[0].punkte[0].wert, runde6(Math.log(800 / 40) / Math.log(12000 / 40) - 0.25));
});

// --- room and delay on the sends (S3, PD-B3, PD-B4) ---
const ret = (id, nr, extra = {}) => ({ id, nr, name: `R${nr}`, farbe: '#888888', fader_db: 0, pan: 0, mute: false, solo: false,
  hall: { an: true, pre: 0, decay: 0.5, groesse: 0.5, tief: 0.5, highcut: 0.8, fahne: 0.5 }, ...extra });
const delayRet = (id, nr, graph = 'fx-delay-sync') => ret(id, nr, { hall: { an: false, pre: 0, decay: 0.5, groesse: 0.5, tief: 0.5, highcut: 0.8, fahne: 0.5 },
  inserts: [{ id: `i${nr}`, art: 'bk', slot: 1, an: true, werte: { k1: 0.3889, k2: 0.5, k3: 0.5, k4: 0.5, k5: 0.5, k6: 0.5, k7: 0.5, k8: 0.5 }, graph }] });
const mitSends = (spur, ids) => ({ ...spur, sends: ids.map((id) => ({ id, db: -12 })) });
const projektMit = (returns) => ({ ...neuesProjekt('M'), returns });
const wendeS = (p, spur, code) => wendeMusterAn(auswerten(code), spur, null, null, basis(spur), undefined, musterZiele(p, spur, bkRegler));

test('room on a track with a hall send: envelope send.<hall id>, room(0.5) is -6.02 dB', () => {
  const spur = mitSends(spurBk('synth-mono'), ['r1']);
  const r = wendeS(projektMit([ret('r1', 1)]), spur, 'note("c2").room(0.5)');
  assert.deepEqual(r.ohne_ziel, []);
  assert.equal(r.huellkurven[0].ziel, 'send.r1');
  nah(r.huellkurven[0].punkte[0].wert, runde6(20 * Math.log10(0.5)));
});

test('room(0) switches the send off (-200 dB)', () => {
  const spur = mitSends(spurBk('synth-mono'), ['r1']);
  const r = wendeS(projektMit([ret('r1', 1)]), spur, 'note("c2").room(0)');
  assert.equal(r.huellkurven[0].punkte[0].wert, -200);
});

test('delay goes to the delay return (a bk fx-delay stage), the lowest number wins among two hall returns', () => {
  const spur = mitSends(spurBk('synth-mono'), ['r2', 'r3', 'r4']);
  const p = projektMit([ret('r1', 1), ret('r2', 2), ret('r3', 3), delayRet('r4', 4)]);
  const r = wendeS(p, spur, 'note("c2").room(0.3).delay(0.4)');
  assert.deepEqual(r.huellkurven.map((h) => h.ziel).sort(), ['send.r2', 'send.r4']);
  assert.deepEqual(r.ohne_ziel, []);
});

test('a hall return without a send of the track is not used: kein_send with the next step in the text', () => {
  const spur = mitSends(spurBk('synth-mono'), []);
  const r = wendeS(projektMit([ret('r1', 1)]), spur, 'note("c2").room(0.3).delay(0.4)');
  assert.deepEqual(r.ohne_ziel, ['delay', 'room']);
  assert.deepEqual(r.ohne_ziel_gruende, { room: 'kein_send', delay: 'kein_send' });
  assert.ok(r.hinweise.some((h) => /send/.test(h) && /mixer/.test(h)), r.hinweise.join('|'));
});

test('delaytime stays in ohne_ziel without a reason', () => {
  const spur = mitSends(spurBk('synth-mono'), ['r1']);
  const r = wendeS(projektMit([ret('r1', 1)]), spur, 'note("c2").room(0.3).delaytime(0.25)');
  assert.ok(r.ohne_ziel.includes('delaytime'));
  assert.equal(r.ohne_ziel_gruende?.delaytime, undefined);
});
