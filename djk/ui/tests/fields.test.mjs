// Spec regler-ueberall strand P: the page server writes felder.json (the field table of fields_table.mjs, with the huelle of the graph's regler nodes) into every
// stream folder that holds a pattern, and says at the write which fields of a pattern the instrument of the stream does not answer (pruefeFelder).
// Pure part (felderTabelleVon, LiveFelder with temp folders), the write-time hints and the real server: start, a graph on a channel (POST /graph), a Surge host status file.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { echterServer } from './support/echter_server.mjs';
import { belegeTestInstanz } from './support/instance.mjs';
import { schreibeLebt } from '../../generator/src/pattern_state.mjs';
import { felderVon } from '../../generator/src/fields_table.mjs';
import { filterzielVon, felderTabelleVon, LiveFelder, FELDER_DATEI, FILTERZIEL_DATEI_ALT, leseFelder, leseSurgeZeilen } from '../areas/live/fields.ts';
import { taubHinweiseVon } from '../areas/live/schritte_hints.ts';

belegeTestInstanz();
const REGLER = (nr, min, max, log) => ({ id: `r${nr}`, art: 'regler', nr, min, max, log: log ? 1 : 0, vorgabe: 0.5 });
const FILT = { format: 'baukasten/2', name: 'filt', stimmen: 1, regler_namen: { 1: 'Cutoff', 2: 'Resonance', 3: 'Drive' }, knoten: [
  { id: 'n', art: 'note' }, REGLER(1, 150, 1350, true), REGLER(2, 0, 1, false), REGLER(3, 0, 1, false), { id: 'o', art: 'ausgang' }], kanten: [] };
const OHNE = { format: 'baukasten/2', name: 'ohne', stimmen: 1, regler_namen: { 1: 'Tune' }, knoten: [{ id: 'n', art: 'note' }, REGLER(1, 0, 1, false), { id: 'o', art: 'ausgang' }], kanten: [] };
// 'bass-acid' is in regler_klassen.json: knob 5 is classed wirkt_nicht there; here it is named Release
const ACID = { format: 'baukasten/2', name: 'bass-acid', stimmen: 1, regler_namen: { 1: 'Cutoff', 5: 'Release' }, knoten: [
  { id: 'n', art: 'note' }, REGLER(1, 150, 1350, true), REGLER(5, 0, 1, false), { id: 'o', art: 'ausgang' }], kanten: [] };
const bkRegler = (g) => (g === 'filt' ? { namen: FILT.regler_namen, bereiche: { 1: { min: 150, max: 1350, log: true, vorgabe: 0.5 }, 2: { min: 0, max: 1, log: false, vorgabe: 0.5 }, 3: { min: 0, max: 1, log: false, vorgabe: 0.5 } } }
  : g === 'ohne' ? { namen: OHNE.regler_namen, bereiche: { 1: { min: 0, max: 1, log: false, vorgabe: 0.5 } } } : null);

test('felderTabelleVon: a graph gives the table of felderVon with a huelle of its regler nodes, which changes when a range does; an unknown graph has no fields', () => {
  const t = felderTabelleVon({ graph: 'filt' }, bkRegler);
  assert.equal(t.v, 1);
  assert.equal(t.instrument.art, 'graph');
  assert.equal(t.instrument.id, 'filt');
  assert.match(t.instrument.huelle, /^[0-9a-f]{16,64}$/);
  assert.equal(t.felder.cutoff.knopf, 1);
  assert.deepEqual(t.felder.cutoff.umrechnung, { art: 'log', min: 150, max: 1350 });
  assert.equal(t.felder.drive.knopf, 3);
  const gleich = felderTabelleVon({ graph: 'filt' }, bkRegler);
  assert.equal(gleich.instrument.huelle, t.instrument.huelle, 'the same nodes: the same huelle');
  const anders = felderTabelleVon({ graph: 'filt' }, (g) => { const b = bkRegler(g); b.bereiche[1] = { ...b.bereiche[1], max: 2000 }; return b; });
  assert.notEqual(anders.instrument.huelle, t.instrument.huelle);
  const unbekannt = felderTabelleVon({ graph: 'unbekannt' }, bkRegler);
  assert.equal(unbekannt.instrument.art, 'graph');
  assert.deepEqual(unbekannt.felder, {});
});

const CC_OK = { 74: 'a_filter1_cutoff', 71: 'a_filter1_resonance' };
const SURGE_ZEILEN = [{ zeile: 0, cc: 74, param: 'a_filter1_cutoff', rolle: 'cutoff' }, { zeile: 1, cc: 71, param: 'a_filter1_resonance', rolle: 'resonance' },
  { zeile: 3, cc: 103, param: 'a_ws_drive', rolle: 'drive' }, { zeile: 12, cc: 112, param: 'a_env1_decay', rolle: 'decay' }];
const surgeT = (o) => felderTabelleVon({ surge: { klang: 'K', ...o } }, bkRegler, SURGE_ZEILEN);

test('felderTabelleVon (Surge, D5 handshake): only the CCs the host reports get into the table, the rest of surge_cc.json stays out', () => {
  const t = surgeT({ cc_zuordnung: { ...CC_OK, 103: 'a_ws_drive' } });
  assert.equal(t.instrument.art, 'surge');
  assert.equal(t.instrument.klang, 'K');
  assert.deepEqual(Object.keys(t.felder).sort(), ['cutoff', 'drive', 'resonance']);
  assert.equal(t.felder.drive.cc, 103);
  assert.equal(t.felder.drive.zeile, 3);
  assert.equal(t.felder.decay, undefined, 'cc 112 was not reported');
  assert.equal(t.benannt.a_env1_decay, undefined);
  assert.deepEqual(t.felder.cutoff.umrechnung, { art: 'log', min: 13.75, max: 25087.7 });
  const nur = surgeT({ cc_zuordnung: { 74: 'a_filter1_cutoff' } });
  assert.deepEqual(Object.keys(nur.felder), ['cutoff'], 'one reported CC: one field');
});

test('felderTabelleVon D5: Surge without a cc_zuordnung, with none of the table CCs or on another MIDI channel than 1 is "keins" with a reason', () => {
  const keins = (z) => { assert.equal(z.instrument.art, 'keins'); assert.deepEqual(z.felder, {}); assert.equal(typeof z.grund, 'string'); assert.ok(z.grund.length > 10); return z; };
  keins(surgeT({}));                                                                    // an old host: the key was never written
  keins(surgeT({ cc_zuordnung: null }));
  keins(surgeT({ cc_zuordnung: {} }));
  keins(surgeT({ cc_zuordnung: { 74: '' } }));
  keins(surgeT({ cc_zuordnung: { 50: 'a_unknown' } }));
  assert.match(keins(surgeT({ cc_zuordnung: CC_OK, ziel: 'midi:1:5' })).grund, /channel 1/);
  keins(surgeT({ cc_zuordnung: CC_OK, ziel: 'midi:2:2' }));
  keins(surgeT({ cc_zuordnung: CC_OK, ziel: 'kit:x' }));
  assert.equal(surgeT({ cc_zuordnung: CC_OK, ziel: 'midi:1:1' }).instrument.art, 'surge');
  assert.equal(surgeT({ cc_zuordnung: CC_OK, ziel: 'midi:2:1' }).instrument.art, 'surge', 'the port does not matter, the channel does');
  assert.equal(surgeT({ cc_zuordnung: CC_OK, ziel: null }).instrument.art, 'surge', 'no generator announced a target yet: the studio default is channel 1');
  assert.deepEqual(felderTabelleVon({}, bkRegler), { v: 1, instrument: { art: 'keins' }, felder: {} });
  assert.deepEqual(felderTabelleVon({ graph: null, surge: null }, bkRegler), { v: 1, instrument: { art: 'keins' }, felder: {} });
});

test('filterzielVon (the form of today, golden reference of fields_table.test.mjs): cutoff / resonance of a graph and of Surge', () => {
  assert.deepEqual(filterzielVon({ graph: 'filt' }, bkRegler), { art: 'bk', graph: 'filt', felder: {
    cutoff: { regler: 1, umrechnung: { art: 'log', min: 150, max: 1350 } },
    resonance: { regler: 2, umrechnung: { art: 'linear', von: [0, 40], nach: [0, 1] } } } });
  assert.deepEqual(filterzielVon({ surge: { klang: 'Sawteeth', cc_zuordnung: CC_OK } }, bkRegler), { art: 'midi', klang: 'Sawteeth', felder: {
    cutoff: { cc: 74, umrechnung: { art: 'log', min: 13.75, max: 25087.7 } },
    resonance: { cc: 71, umrechnung: { art: 'linear', von: [0, 40], nach: [0, 1] } } } });
  assert.deepEqual(filterzielVon({}, bkRegler), { art: 'keins' });
});

test('LiveFelder: writes felder.json into every folder that holds a pattern, again only when the content changed, deletes an old filterziel.json, a failing folder does not stop the others', () => {
  const wurzel = fs.mkdtempSync(path.join(os.tmpdir(), 'fz-srv-'));
  const ordner = [2, 3, 5].map((strom) => ({ strom, ordner: path.join(wurzel, `m${strom}`) }));
  for (const st of [2, 3]) muster(path.join(wurzel, `m${st}`));
  fs.writeFileSync(path.join(wurzel, 'm2', FILTERZIEL_DATEI_ALT), '{"art":"keins"}');   // an orphan of the old build: the alias must not win over felder.json
  fs.writeFileSync(path.join(wurzel, 'm3', FILTERZIEL_DATEI_ALT), '{"art":"keins"}');
  let inst = { 2: { surge: { klang: 'A', cc_zuordnung: CC_OK } }, 3: {}, 5: {} };
  const schreibe = [], fehler = [];
  const f = new LiveFelder({ ordner: () => ordner, instrument: (s) => inst[s], bkRegler, surgeZeilen: () => SURGE_ZEILEN,
    schreibe: (d, text) => { if (d.includes('m3')) throw new Error('kaputt'); schreibe.push(d); fs.writeFileSync(d, text); }, fehler: (o) => fehler.push(o) });
  f.veroeffentliche();
  assert.equal(JSON.parse(fs.readFileSync(path.join(ordner[0].ordner, FELDER_DATEI), 'utf8')).instrument.art, 'surge');
  assert.equal(fs.existsSync(path.join(ordner[0].ordner, FILTERZIEL_DATEI_ALT)), false, 'orphan filterziel.json removed');
  assert.equal(fehler.length, 1, 'folder m3 failed');
  assert.equal(fs.existsSync(path.join(wurzel, 'm5')), false, 'a stream without a pattern: no folder, no file');
  f.veroeffentliche();
  assert.equal(schreibe.length, 1, 'unchanged: m2 not written again');
  inst = { 2: { graph: 'filt' }, 3: {}, 5: {} };
  f.veroeffentliche();
  assert.equal(schreibe.length, 2);
  const l = JSON.parse(fs.readFileSync(path.join(ordner[0].ordner, FELDER_DATEI), 'utf8'));
  assert.equal(l.instrument.art, 'graph');
  assert.ok(l.instrument.huelle);
  assert.deepEqual(leseFelder(ordner[0].ordner), l);
  assert.equal(leseFelder(path.join(wurzel, 'm5')), null);
});

// a stream folder in use: it holds a pattern (strom1.js); only those get felder.json
function muster(ordner) { fs.mkdirSync(ordner, { recursive: true }); fs.writeFileSync(path.join(ordner, 'strom1.js'), 'silence\n'); }

const warte = (ms) => new Promise((r) => setTimeout(r, ms));
async function bis(f, ms = 5000) { const ende = Date.now() + ms; for (;;) { const v = f(); if (v) return v; if (Date.now() > ende) return v; await warte(100); } }
const fakten = (taub) => ({ ereignisse: 4, mit_ton: 4, klaenge: [], taub: { midi: taub } });

test('the real server: no file in a folder without a pattern, keins in every folder with one, a graph on erz/5 writes felder.json with its huelle, taking it off writes keins again, a Surge host file writes the surge form', async (t) => {
  const s = await echterServer(t, 'fzs', 91);
  const dir = process.env.CYPHERDJ_BK_ORDNER;
  for (const g of [FILT, OHNE]) fs.writeFileSync(path.join(dir, `${g.name}.json`), JSON.stringify(g));
  const datei = (st) => path.join(s.o.musterOrdner(st), FELDER_DATEI);
  const lies = (st) => { try { return JSON.parse(fs.readFileSync(datei(st), 'utf8')); } catch { return null; } };
  for (const st of [2, 3, 5, 6, 7, 9, 10]) assert.equal(fs.existsSync(datei(st)), false, `stream ${st} at start: no pattern, no file`);
  for (const st of [1, 2, 3, 5, 6, 7, 9, 10]) muster(s.o.musterOrdner(st));
  s.o.felderDatei.veroeffentliche();   // what a pattern write does right after the pattern landed
  for (const st of [1, 2, 3, 5, 6, 7, 9, 10]) assert.deepEqual(lies(st), { v: 1, instrument: { art: 'keins' }, felder: {} }, `stream ${st} with a pattern`);
  // a graph on the channel of stream 5 (the page server's own load path: the core answers are not needed, merkeGraph is the core's word)
  s.o.merkeGraph('strom/5', 'filt');
  assert.equal(lies(5).instrument.art, 'graph');
  assert.equal(lies(5).instrument.id, 'filt');
  assert.match(lies(5).instrument.huelle, /^[0-9a-f]{16,64}$/, 'a graph change writes felder.json with a huelle');
  assert.equal(lies(5).felder.cutoff.knopf, 1);
  assert.equal(lies(5).felder.drive.knopf, 3);
  assert.equal(lies(6).instrument.art, 'keins', 'another stream is untouched');
  const huelleFilt = lies(5).instrument.huelle;
  s.o.merkeGraph('strom/5', 'ohne');
  assert.equal(lies(5).instrument.id, 'ohne');
  assert.notEqual(lies(5).instrument.huelle, huelleFilt);
  assert.equal(lies(5).felder.cutoff, undefined, 'a graph without a Cutoff knob maps no cutoff');
  assert.equal(fs.existsSync(path.join(s.o.musterOrdner(5), FILTERZIEL_DATEI_ALT)), false, 'no filterziel.json is written any more');
  s.o.merkeGraph('strom/5', '');
  assert.deepEqual(lies(5), { v: 1, instrument: { art: 'keins' }, felder: {} });
  // Surge on the melody host (stream 3): the host status file changes, the page server notices
  fs.writeFileSync(path.join(s.o.wirtBasis(), 'wirt-melodie.json'), JSON.stringify({ bereit: true, klang: 'Sawteeth', art: 'lv2', plugin: 'Surge XT', cc_zuordnung: CC_OK }));
  assert.ok(await bis(() => lies(3)?.instrument.art === 'surge'), 'wirt-melodie.json (Surge): surge form');
  assert.equal(lies(3).instrument.klang, 'Sawteeth');
  assert.equal(lies(3).felder.cutoff.cc, 74);
  assert.equal(lies(2).instrument.art, 'keins', 'stream 2 has no host');
  // the grand piano on the melody host: no filter
  fs.writeFileSync(path.join(s.o.wirtBasis(), 'wirt-melodie.json'), JSON.stringify({ bereit: true, klang: 'sfz:fluegel', art: 'sfz:fluegel' }));
  assert.ok(await bis(() => lies(3)?.instrument.art === 'keins'), 'piano: keins');
});

test('the real server (D5): a Surge host without cc_zuordnung is keins with a reason, with it the surge form with the reported CCs only; a generator target on channel 5 turns it off, channel 1 on again', async (t) => {
  const s = await echterServer(t, 'fzc', 92);
  const datei = (st) => path.join(s.o.musterOrdner(st), FELDER_DATEI);
  const lies = (st) => { try { return JSON.parse(fs.readFileSync(datei(st), 'utf8')); } catch { return null; } };
  const wirt = path.join(s.o.wirtBasis(), 'wirt-bass.json');
  const lebt = (ziel) => schreibeLebt(s.o.musterOrdner(2), { strom: 2, ziel });
  muster(s.o.musterOrdner(2));
  // an old host (plugin Surge, no mapping key): not announced
  fs.writeFileSync(wirt, JSON.stringify({ bereit: true, klang: 'Bass', art: 'lv2', plugin: 'Surge XT' }));
  assert.ok(await bis(() => lies(2)?.grund), 'a host without cc_zuordnung: keins with a grund');
  assert.equal(lies(2).instrument.art, 'keins');
  // the host mapped both CCs
  fs.writeFileSync(wirt, JSON.stringify({ bereit: true, klang: 'Bass', art: 'lv2', plugin: 'Surge XT', cc_zuordnung: CC_OK }));
  assert.ok(await bis(() => lies(2)?.instrument.art === 'surge'), 'cc_zuordnung: surge form');
  assert.deepEqual(Object.keys(lies(2).felder).sort(), ['cutoff', 'resonance'], 'only the reported CCs');
  // the generator of stream 2 runs on midi:1:5: the mapping does not answer there
  lebt('midi:1:5');
  assert.ok(await bis(() => lies(2)?.instrument.art === 'keins'), 'channel 5: keins');
  assert.match(lies(2).grund, /channel 1/);
  lebt('midi:1:1');
  assert.ok(await bis(() => lies(2)?.instrument.art === 'surge'), 'channel 1 again: surge form');
});

test('the restart state (findings 7, 13): graphs that play on a channel are in felder.json after the restore, not keins until the next pattern write', async (t) => {
  const s = await echterServer(t, 'fzr', 93);
  const dir = process.env.CYPHERDJ_BK_ORDNER;
  fs.writeFileSync(path.join(dir, `${FILT.name}.json`), JSON.stringify(FILT));
  const datei = (st) => path.join(s.o.musterOrdner(st), FELDER_DATEI);
  const lies = (st) => JSON.parse(fs.readFileSync(datei(st), 'utf8'));
  for (const st of [5, 6]) muster(s.o.musterOrdner(st));
  s.o.felderDatei.veroeffentliche();
  assert.equal(lies(5).instrument.art, 'keins', 'before the restore graphen_geladen is still empty');
  // the first word of the kern: the stand of the old run is adopted (no setzeGraphenGeladen on this path), then the kern names the graph that is already remembered
  s.o.uebernehmeNeustartStand({ generation: 3, fx: [null, null], fxZuweisung: [{}, {}, {}], graphBesitzer: {}, graphen_geladen: { 'erz/5': 'filt' } }, true);
  assert.equal(lies(5).instrument.art, 'graph', 'published by the restore itself');
  assert.equal(lies(5).instrument.id, 'filt');
  assert.equal(lies(5).felder.cutoff.knopf, 1);
  s.o.merkeGraph('strom/5', 'filt');   // fragGraphen answer: vorher === name, nothing published there
  assert.equal(lies(5).instrument.art, 'graph');
  assert.equal(lies(6).instrument.art, 'keins');
});

test('write-time hints (pruefeFelder): drive on a graph without Drive names the roles it has and the closest name; release classed wirkt_nicht is a hint, not a deaf field', async (t) => {
  const s = await echterServer(t, 'fzh', 94);
  const dir = process.env.CYPHERDJ_BK_ORDNER;
  for (const g of [FILT, OHNE, ACID]) fs.writeFileSync(path.join(dir, `${g.name}.json`), JSON.stringify(g));
  muster(s.o.musterOrdner(5));
  s.o.merkeGraph('strom/5', 'ohne');
  const h = taubHinweiseVon.call(s.o, 5, fakten(['drive']));
  assert.equal(h.length, 1);
  assert.match(h[0], /^drive: graph ohne has no drive \(has /, 'names the graph and the missing role');
  assert.match(h[0], /tune k1/, 'names the roles the graph has');
  assert.match(h[0], /closest: /, 'names the closest name');
  assert.match(h[0], /\.k<n>/);
  // a graph that has Drive: nothing to say
  s.o.merkeGraph('strom/5', 'filt');
  assert.deepEqual(taubHinweiseVon.call(s.o, 5, fakten(['drive', 'cutoff', 'k7'])), [], 'mapped roles and any k<n> are no hint');
  // a role whose knob exists but is measured inaudible (regler_klassen.json): a hint with that reason, no taub sentence
  s.o.merkeGraph('strom/5', 'bass-acid');
  const r = taubHinweiseVon.call(s.o, 5, fakten(['release']));
  assert.equal(r.length, 1);
  assert.match(r[0], /^release: exists \(k5\) but measured inaudible on this graph\.$/);
  assert.doesNotMatch(r[0], /no effect on a stream/);
  // a name outside the role namespace stays a deaf field, with the old sentence
  const t2 = taubHinweiseVon.call(s.o, 5, fakten(['phaser']));
  assert.equal(t2.length, 1);
  assert.match(t2[0], /phaser has no effect on a stream/);
  // a stream without a felder.json (no instrument known yet): the old behaviour, every unknown field is deaf
  s.o.merkeGraph('strom/5', '');
  assert.match(taubHinweiseVon.call(s.o, 5, fakten(['drive']))[0], /drive has no effect on a stream/);
});

// --- review fixes -------------------------------------------------------------------------------------------------------------------------
const VIEL = { format: 'baukasten/2', name: 'bass-acid', stimmen: 1, regler_namen: { 1: 'Cutoff', 2: 'Resonance', 3: 'Drive', 4: 'Attack', 6: 'Decay', 5: 'Release' }, knoten: [
  { id: 'n', art: 'note' }, REGLER(1, 150, 1350, true), REGLER(2, 0, 1, false), REGLER(3, 0, 1, false), REGLER(4, 0, 1, false), REGLER(5, 0, 1, false), REGLER(6, 0, 1, false), { id: 'o', art: 'ausgang' }], kanten: [] };

test('review R1/R12: the write-time hints do not judge the 4-control cap over the alphabetical names of a whole pattern; a wirkt_nicht hint is kept', async (t) => {
  const s = await echterServer(t, 'fzv', 95);
  fs.writeFileSync(path.join(process.env.CYPHERDJ_BK_ORDNER, 'bass-acid.json'), JSON.stringify(VIEL));
  muster(s.o.musterOrdner(5));
  s.o.merkeGraph('strom/5', 'bass-acid');
  // six role names over several events (never more than 3 in one event): no ueberzaehlig hint, release (class wirkt_nicht on bass-acid k5) is still named
  const h = taubHinweiseVon.call(s.o, 5, fakten(['attack', 'cutoff', 'decay', 'drive', 'release', 'resonance']));
  assert.deepEqual(h.map((x) => x.split(':')[0]), ['release'], JSON.stringify(h));
  assert.doesNotMatch(h.join('\n'), /more than 4 controls/);
});

test('review R16: a stream folder without felder.json (no pattern was ever written) still gets the table of its graph in the hints, not "has no effect on a stream"', async (t) => {
  const s = await echterServer(t, 'fzn', 96);
  fs.writeFileSync(path.join(process.env.CYPHERDJ_BK_ORDNER, 'filt.json'), JSON.stringify(FILT));
  s.o.merkeGraph('strom/5', 'filt');   // no strom1.js in the folder: nothing was written
  assert.equal(leseFelder(s.o.musterOrdner(5)), null);
  assert.deepEqual(taubHinweiseVon.call(s.o, 5, fakten(['drive', 'cutoff', 'k7'])), [], 'drive and cutoff are answered by the graph');
  const h = taubHinweiseVon.call(s.o, 5, fakten(['phaser']));
  assert.match(h[0], /phaser has no effect on a stream/);
});

test('review R18: rows of surge_cc.json that are no objects with an integer cc are left out; the file is read once per veroeffentliche call, not once per folder', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'fz-zeilen-'));
  const datei = path.join(d, 'surge_cc.json');
  fs.writeFileSync(datei, JSON.stringify({ zeilen: [null, 5, 'x', { cc: 'a', param: 'p' }, { zeile: 0, cc: 74, param: 'a_filter1_cutoff', rolle: 'cutoff' }] }));
  assert.deepEqual(leseSurgeZeilen(datei), [{ zeile: 0, cc: 74, param: 'a_filter1_cutoff', rolle: 'cutoff' }]);
  const wurzel = fs.mkdtempSync(path.join(os.tmpdir(), 'fz-lese-'));
  const ordner = [2, 3, 5, 6].map((strom) => ({ strom, ordner: path.join(wurzel, `m${strom}`) }));
  for (const o of ordner) muster(o.ordner);
  let gelesen = 0;
  const f = new LiveFelder({ ordner: () => ordner, instrument: () => ({ surge: { klang: 'A', cc_zuordnung: CC_OK } }), bkRegler, surgeZeilen: () => { gelesen++; return SURGE_ZEILEN; } });
  f.veroeffentliche();
  assert.equal(gelesen, 1);
});
