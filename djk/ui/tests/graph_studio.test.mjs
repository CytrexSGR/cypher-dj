// Wave 4 (D5): the pure derivations of the studio graph (graph_studio.ts): pult, modul, block. No server; projects are built by hand,
// the block level reads a real Baukasten graph of the repo (djk/instruments/modular_dsp/demos/recipes/bass-fm.json).
import { pultPlaceIds } from '../../contract/pult.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BK_LIVE_SLOTS } from '../project/model.ts';
import { studioPult, studioModul, studioBlock, graphVonPlatz, liesGraphDatei, istStudioFehler } from '../graph_studio.ts';

const REZEPTE = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../instruments/modular_dsp/demos/recipes');
const strang = (o) => ({ fader_db: 0, pan: 0, mute: false, solo: false, clips: [], farbe: '#fff', ...o });
const gruppe = (id, name, o = {}) => ({ id, nr: 1, name, farbe: '#fff', fader_db: 0, pan: 0, mute: false, solo: false, gefaltet: false, ...o });
const spur = (id, nr, name, o = {}) => strang({ id, nr, name, art: 'instrument', ...o });
const ret = (id, nr, name, o = {}) => ({ id, nr, name, farbe: '#fff', fader_db: 0, pan: 0, mute: false, solo: false, hall: {}, ...o });
const bkInsert = (id, slot, graph) => ({ id, art: 'bk', slot, an: true, werte: {}, graph });
const projekt = (o) => ({ format: 'cypherdj-projekt/4',name: 'p', rev: 1, live: true, spuren: [], gruppen: [], returns: [], master: { fader_db: 0 },
  plaetze: [{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }], ...o });
const knoten = (a, id) => a.knoten.find((k) => k.id === id);
const hat = (a, von, nach, art) => a.kanten.some((k) => k.von === von && k.nach === nach && k.art === art);

// ---- pult
test('pult: nodes A..D, buses, sends, master, cue; module names from plaetze', () => {
  const p = projekt({ gruppen: [gruppe('g1', 'SEQ 1', { seq: {} })], plaetze: [{ typ: 'track' }, { typ: 'seq', gruppe: 'g1' }, { typ: 'leer' }, { typ: 'leer' }] });
  const a = studioPult(p, {});
  assert.equal(a.ebene, 'pult');
  assert.deepEqual(a.knoten.map((k) => k.id), [...pultPlaceIds, 'bus/1', 'bus/2', 'bus/3', 'bus/4', 'fx/1', 'fx/2', 'fx/3', 'fx/4', 'master', 'cue']);
  assert.deepEqual([knoten(a, 'A').name, knoten(a, 'B').name, knoten(a, 'C').name], ['track', 'seq SEQ 1', 'empty']);
  assert.deepEqual(knoten(a, 'B').platz_ids, ['deck/2']);
  assert.deepEqual(knoten(a, 'fx/3').platz_ids, ['fx/3']);
  assert.equal(knoten(a, 'fx/1').platz_ids, undefined);
  assert.deepEqual(knoten(a, 'master').platz_ids, ['master']);
});

test('pult: without a project every container is leer and the fixed edges stay', () => {
  const a = studioPult(null, {});
  assert.deepEqual(['A', 'B', 'C', 'D'].map((c) => knoten(a, c).name), ['empty', 'empty', 'empty', 'empty']);
  assert.ok(hat(a, 'bus/1', 'master', 'signal') && hat(a, 'fx/4', 'master', 'signal'));
  assert.ok(hat(a, 'A', 'master', 'signal'), 'ziel unknown: master');
  assert.equal(a.kanten.filter((k) => k.art === 'send').length, 0, 'unknown send rows are off');
});

test('pult: live ziel, sends and pfl from the kern mirror', () => {
  const regler = { 'deck/1/ziel': 2, 'deck/2/ziel': 0, 'pad/1/ziel': 4, 'deck/1/send/3': -12.5, 'deck/1/send/1': -200, 'pad/1/send/2': -6, 'pad/2/pfl': 1, 'deck/1/pfl': 0 };
  const a = studioPult(projekt(), regler);
  assert.ok(hat(a, 'A', 'bus/2', 'signal') && !hat(a, 'A', 'master', 'signal'));
  assert.ok(hat(a, 'B', 'master', 'signal'));
  assert.ok(hat(a, 'C', 'bus/4', 'signal'));
  assert.deepEqual(a.kanten.filter((k) => k.art === 'send'), [{ von: 'C', nach: 'fx/2', art: 'send', wert: -6 }, { von: 'A', nach: 'fx/3', art: 'send', wert: -12.5 }]);   // table order: by send path
  assert.deepEqual(a.kanten.filter((k) => k.nach === 'cue'), [{ von: 'D', nach: 'cue', art: 'signal' }]);
  assert.equal(a.kanten.filter((k) => k.von.startsWith('bus') && k.nach === 'master').length, 4);
});

// ---- modul
test('modul: errors', () => {
  assert.deepEqual(studioModul(null, 'A'), { code: 409, fehler: 'kein_liveprojekt' });
  assert.equal(studioModul(projekt({ live: undefined }), 'A').fehler, 'kein_liveprojekt');
  assert.equal(studioModul(projekt(), 'Z').fehler, 'argument_ungueltig');
  assert.equal(studioModul(projekt(), 'C').fehler, 'leerer_container');
  const track = studioModul(projekt({ plaetze: [{ typ: 'track' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }] }), 'A');
  assert.equal(track.fehler, 'leerer_container');
});

const seqProjekt = () => projekt({
  gruppen: [gruppe('g1', 'SEQ 1', { seq: {} })],
  spuren: [spur('s1', 1, 'Drums', { ausgang: { art: 'gruppe', id: 'g1' }, sends: [{ id: 'r1', db: -16 }], geraet: { art: 'intern', name: 'kit', kit: 'k' } }),
    spur('s2', 2, 'Sub', { ausgang: { art: 'gruppe', id: 'g1' }, geraet: { art: 'intern', name: 'bk', graph: 'bass-fm', parameter: {} }, inserts: [bkInsert('i1', 3, 'eff')] }),
    spur('s9', 3, 'Other', { ausgang: { art: 'gruppe', id: 'gX' } })],
  returns: [ret('r1', 1, 'Hall', { gruppe: 'g1' }), ret('r2', 2, 'Elsewhere', { gruppe: 'gX' })],
  plaetze: [{ typ: 'leer' }, { typ: 'seq', gruppe: 'g1' }, { typ: 'leer' }, { typ: 'leer' }],
});

test('modul: SEQ module with tracks, send to its return, slots on the strips, output in the container node', () => {
  const a = studioModul(seqProjekt(), 'B');
  assert.equal(a.ebene, 'modul');
  assert.deepEqual(a.knoten.map((k) => k.id), ['g1', 's1', 's2', 'r1', 'B'], 'foreign tracks and returns stay out');
  assert.deepEqual(knoten(a, 's2').platz_ids, ['ins/bk/3', 'spur/2/bk']);
  assert.equal(knoten(a, 's1').platz_ids, undefined);
  assert.equal(knoten(a, 's2').info.graph, 'bass-fm');
  assert.equal(knoten(a, 'g1').info.modul, 'seq');
  assert.deepEqual(a.kanten, [
    { von: 's1', nach: 'g1', art: 'signal' }, { von: 's2', nach: 'g1', art: 'signal' },
    { von: 'g1', nach: 'B', art: 'signal' }, { von: 'r1', nach: 'B', art: 'signal' },
    { von: 's1', nach: 'r1', art: 'send', wert: -16 }]);
});

test('modul: strudel module with strom tracks (slots strom/<n>), returns and sends', () => {
  const p = projekt({
    gruppen: [gruppe('g5', 'STRUDEL', { strudel: {} })],
    spuren: [spur('s5', 1, 'STR 2', { art: 'strom', strom: 2, ausgang: { art: 'gruppe', id: 'g5' }, sends: [{ id: 'r5', db: -10 }, { id: 'r6', db: -200 }] }),
      spur('s6', 2, 'STR 5', { art: 'strom', strom: 5, ausgang: { art: 'gruppe', id: 'g5' }, inserts: [bkInsert('i2', 1, 'eff')] })],
    returns: [ret('r5', 1, 'HALL', { gruppe: 'g5', strudel: { art: 'hall' } }), ret('r6', 2, 'DELAY', { gruppe: 'g5', strudel: { art: 'delay' } })],
    plaetze: [{ typ: 'leer' }, { typ: 'leer' }, { typ: 'strudel', gruppe: 'g5' }, { typ: 'leer' }],
  });
  const a = studioModul(p, 'C');
  assert.deepEqual(knoten(a, 's5').platz_ids, ['strom/2']);
  assert.deepEqual(knoten(a, 's6').platz_ids, ['ins/bk/1', 'strom/5']);
  assert.equal(knoten(a, 'r5').info.fx, 'hall');
  assert.deepEqual(a.kanten.filter((k) => k.art === 'send'), [{ von: 's5', nach: 'r5', art: 'send', wert: -10 }], 'a send at -200 is off');
  assert.ok(hat(a, 'g5', 'C', 'signal') && hat(a, 'r6', 'C', 'signal'));
});

test('modul: loop module, nested group, empty strudel module', () => {
  const p = projekt({
    gruppen: [gruppe('g2', 'LOOP 1', { loopdeck: { raster: 'takt' } }), gruppe('g3', 'Sub', { ausgang: { art: 'gruppe', id: 'g2' } }), gruppe('g4', 'STRUDEL', { strudel: {} })],
    spuren: [spur('l1', 1, 'L1.1', { art: 'audio', ausgang: { art: 'gruppe', id: 'g2' } }), spur('l2', 2, 'L1.2', { art: 'audio', ausgang: { art: 'gruppe', id: 'g3' } })],
    plaetze: [{ typ: 'loops', gruppe: 'g2' }, { typ: 'leer' }, { typ: 'strudel', gruppe: 'g4' }, { typ: 'leer' }],
  });
  const a = studioModul(p, 'A');
  assert.deepEqual(a.knoten.map((k) => k.id), ['g2', 'g3', 'l1', 'l2', 'A']);
  assert.deepEqual(a.kanten, [{ von: 'l1', nach: 'g2', art: 'signal' }, { von: 'l2', nach: 'g3', art: 'signal' },
    { von: 'g2', nach: 'A', art: 'signal' }, { von: 'g3', nach: 'g2', art: 'signal' }]);
  assert.equal(knoten(a, 'g2').info.modul, 'loops');
  const leer = studioModul(p, 'C');
  assert.deepEqual(leer.knoten.map((k) => k.id), ['g4', 'C'], 'a strudel module without tracks: the group and the container');
});

// ---- block
const liesRezept = (n) => liesGraphDatei(n, REZEPTE);
const kontext = (o = {}) => ({ projekt: seqProjekt(), geladen: {}, regler: {}, liesGraph: liesRezept, ...o });

test('block: a real graph file as nodes and edges, knob names and live values', () => {
  const a = studioBlock('deck/1', kontext({ geladen: { 'deck/1': 'bass-fm' }, regler: { 'deck/1/bk/1': 0.7, 'deck/1/bk/3': 0.1 } }));
  assert.equal(istStudioFehler(a), false, JSON.stringify(a));
  assert.equal(a.ebene, 'block');
  const roh = liesRezept('bass-fm');
  assert.equal(a.knoten.length, roh.knoten.length);
  assert.deepEqual(knoten(a, 'k_fm_depth'), { id: 'k_fm_depth', art: 'regler', name: 'FM depth', info: { nr: 1, min: 0.5, max: 4.5, log: 1, wert: 0.7 } });
  assert.equal(knoten(a, 'k_decay').info.wert, undefined, 'no mirror value: no wert');
  assert.equal(knoten(a, 'k_decay').name, 'Decay');
  assert.equal(knoten(a, 'note').name, 'note');
  assert.ok(a.kanten.length > 10 && a.kanten.every((k) => a.knoten.some((n) => n.id === k.von) && a.knoten.some((n) => n.id === k.nach)), 'ports are stripped, ends exist');
  assert.ok(a.kanten.some((k) => k.von === 'note' && k.art === 'noten'));
  assert.ok(a.kanten.some((k) => k.art === 'signal'));
});

test('block: the slot resolves to its graph for insert, bk track and strom track', () => {
  const p = seqProjekt();
  assert.deepEqual(graphVonPlatz('ins/bk/3', { projekt: p, geladen: {} }), { name: 'eff' });
  assert.deepEqual(graphVonPlatz('spur/2/bk', { projekt: p, geladen: {} }), { name: 'bass-fm' });
  assert.deepEqual(graphVonPlatz('ins/bk/4', { projekt: p, geladen: {} }), { name: null });
  assert.deepEqual(graphVonPlatz('strom/2', { projekt: p, geladen: { 'erz/2': 'bass-fm' } }), { name: 'bass-fm' }, 'streams are keyed erz/<n> in the page server state');
  assert.deepEqual(graphVonPlatz('spur/7/bk', { projekt: p, geladen: {} }), { name: null, unbekannt: true });
  // the knob rows of a bk track are spur/<slot>/bk/<k>, slot = running number among the bk tracks (track 2 is the 1st bk track here), not the track number
  const a = studioBlock('spur/2/bk', kontext({ regler: { 'spur/1/bk/2': 0.4, 'spur/2/bk/2': 0.9 } }));
  assert.equal(knoten(a, 'k_decay').info.wert, 0.4);
  // a bk track beyond BK_LIVE_SLOTS has no live rows: no value, however the mirror looks
  const voll = seqProjekt();
  for (let i = 0; i < BK_LIVE_SLOTS; i++) voll.spuren.push(spur(`x${i}`, 10 + i, `X${i}`, { geraet: { art: 'intern', name: 'bk', graph: 'bass-fm', parameter: {} } }));
  const last = studioBlock(`spur/${10 + BK_LIVE_SLOTS - 1}/bk`, kontext({ projekt: voll, regler: { [`spur/${BK_LIVE_SLOTS + 1}/bk/2`]: 0.3 } }));
  assert.equal(istStudioFehler(last), false);
  assert.equal(knoten(last, 'k_decay').info.wert, undefined);
});

test('block: errors', () => {
  assert.deepEqual(studioBlock('deck/1', kontext()), { code: 404, fehler: 'kein_graph' });
  assert.equal(studioBlock('bus/1', kontext()).fehler, 'unbekannter_platz');
  assert.equal(studioBlock('spur/7/bk', kontext()).fehler, 'unbekannter_platz');
  assert.equal(studioBlock('strom/4', kontext()).fehler, 'unbekannter_platz');
  const fehlt = studioBlock('deck/2', kontext({ geladen: { 'deck/2': 'gibt-es-nicht' } }));
  assert.equal(fehlt.fehler, 'kein_graph', 'a named graph whose file is gone');
  assert.equal(studioBlock('master', { projekt: null, geladen: {}, regler: {}, liesGraph: () => null }).fehler, 'kein_graph');
  assert.equal(liesGraphDatei('../etc/passwd', REZEPTE), null, 'bad names never reach the file system');
});
