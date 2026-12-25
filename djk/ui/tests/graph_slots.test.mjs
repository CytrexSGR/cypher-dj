// Wave 4 lane A (D1): the pure builder of the graph slot table. No server: inputs are built by hand.
import { pultChainExtraSlots, pultContainerPfad } from '../../contract/pult.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { baueGraphPlaetze, parsePlatzId, knopfPraefix, plaetzeVonStrang, KONSOLE_PLAETZE, LATENZ_INSERT_MAX, latenzMaxVonKanal } from '../graph_slots.ts';
import { neuesProjekt, BK_LIVE_SLOTS } from '../project/model.ts';

const GRAPHEN = {
  inst: { art: 'instrument', regler_namen: { 1: 'Rate', 3: 'Tone' } },
  eff: { art: 'effekt', regler_namen: { 2: 'Mix' } },
};
const graph = (n) => GRAPHEN[n] ?? null;
const leer = (extra = {}) => ({ projekt: null, geladen: {}, regler: {}, graph, ...extra });
const KONSOLE = [...pultContainerPfad, 'fx/3', 'fx/4', 'master', ...pultChainExtraSlots];   // the further slots of the effect chains follow the strips
const STROEME = ['strom/1', 'strom/2', 'strom/3', 'strom/5', 'strom/6', 'strom/7', 'strom/9', 'strom/10'];
const nach = (liste, id) => liste.find((p) => p.id === id);
const spur = (id, nr, extra = {}) => ({ id, nr, name: id, farbe: '#fff', art: 'instrument', fader_db: 0, pan: 0, mute: false, solo: false, clips: [], ...extra });
const bk = (graphName, parameter = {}) => ({ art: 'intern', name: 'bk', graph: graphName, parameter });
const insert = (id, slot, graphName, werte = {}) => ({ id, art: 'bk', slot, an: true, werte, graph: graphName });

test('empty project: console and stream slots only, ids in table order', () => {
  const l = baueGraphPlaetze(leer());
  assert.deepEqual(l.map((p) => p.id), [...KONSOLE, ...STROEME]);
  assert.deepEqual(KONSOLE_PLAETZE.map((p) => p.id), l.slice(0, KONSOLE.length).map((p) => p.id));
  assert.ok(l.every((p) => p.graph === null && p.knoepfe.length === 0));
});

test('console slots: effect only, latency bound 128 (master 0), kern owned, native knob prefix', () => {
  const l = baueGraphPlaetze(leer());
  for (const id of ['deck/1', 'deck/2', 'pad/1', 'pad/2', 'fx/3', 'fx/4', 'master']) {
    const p = nach(l, id);
    assert.deepEqual(p.arten, ['effekt'], id);
    assert.equal(p.latenz_max, id === 'master' ? 0 : 128, id);   // D4: a series insert takes a small fixed latency, uncompensated; the master sum stays sample exact
    assert.equal(p.besitzer, 'kern', id);
    assert.equal(p.ebene, 'pult', id);
    assert.equal(p.knopf_praefix, `${id}/bk/`, id);
  }
  assert.deepEqual(nach(l, 'deck/1').ort, { art: 'container', ref: 'A' });
  assert.deepEqual(nach(l, 'pad/2').ort, { art: 'container', ref: 'D' });
  assert.deepEqual(nach(l, 'fx/3').ort, { art: 'send', ref: 'fx/3' });
  assert.deepEqual(nach(l, 'master').ort, { art: 'master', ref: 'master' });
});

test('console graph and knob values come from the loaded map and the kern mirror (only named knobs, value only where mirrored)', () => {
  const l = baueGraphPlaetze(leer({ geladen: { 'deck/1': 'eff' }, regler: { 'deck/1/bk/2': 0.7, 'deck/1/bk/5': 0.1 } }));
  const p = nach(l, 'deck/1');
  assert.equal(p.graph, 'eff');
  assert.deepEqual(p.knoepfe, [{ k: 2, name: 'Mix', wert: 0.7 }]);
  const q = baueGraphPlaetze(leer({ geladen: { 'deck/1': 'eff' } }));
  assert.deepEqual(nach(q, 'deck/1').knoepfe, [{ k: 2, name: 'Mix' }], 'no mirrored value: no wert');
  const u = baueGraphPlaetze(leer({ geladen: { 'deck/1': 'gibt-es-nicht' } }));
  assert.equal(nach(u, 'deck/1').graph, 'gibt-es-nicht');
  assert.deepEqual(nach(u, 'deck/1').knoepfe, [], 'graph file unknown: no knob names');
});

test('stream slots: instrument, strom/<n>/bk/ prefix, graph of the page key erz/<n>; stream 1 (drum kit) takes no graph', () => {
  const l = baueGraphPlaetze(leer({ geladen: { 'erz/5': 'inst', 'erz/1': 'inst' }, regler: { 'strom/5/bk/1': 0.25, 'erz/5/bk/3': 0.9 } }));
  const s5 = nach(l, 'strom/5');
  assert.deepEqual(s5.arten, ['instrument']);
  assert.equal(s5.knopf_praefix, 'strom/5/bk/');
  assert.equal(s5.besitzer, 'kern');
  assert.equal(s5.latenz_max, 0);
  assert.equal(s5.ebene, 'modul');
  assert.deepEqual(s5.ort, { art: 'strom', ref: 5 });
  assert.equal(s5.graph, 'inst');
  assert.deepEqual(s5.knoepfe, [{ k: 1, name: 'Rate', wert: 0.25 }, { k: 3, name: 'Tone' }], 'the native strom/ row counts, the old erz/ alias key does not');
  const s1 = nach(l, 'strom/1');
  assert.deepEqual(s1.arten, []);
  assert.equal(s1.graph, null);
});

test('project without any bk insert or bk track adds no slot; Strudel not placed does not hide the stream slots', () => {
  const p = neuesProjekt('x');
  p.spuren.push(spur('s1', 1, { art: 'audio' }));
  const l = baueGraphPlaetze(leer({ projekt: p }));
  assert.equal(l.length, KONSOLE.length + STROEME.length);
  assert.ok(l.filter((x) => x.id.startsWith('strom/')).length === 8);
});

test('arrangement bk insert slots: ins/bk/<slot>, effect, project owned, latency 128, ort by strip kind, knobs from the stored values', () => {
  const p = neuesProjekt('x');
  p.spuren.push(spur('s1', 4, { art: 'audio', inserts: [insert('i2', 2, 'eff', { k2: 0.3 }), { id: 'i9', art: 'komp', slot: 1, an: true, werte: {} }] }));
  p.gruppen.push({ id: 'g1', nr: 1, name: 'g', farbe: '#fff', fader_db: 0, pan: 0, mute: false, solo: false, gefaltet: false, inserts: [insert('i1', 1, null)] });
  p.returns = [{ id: 'r1', nr: 2, name: 'r', farbe: '#fff', fader_db: 0, pan: 0, mute: false, solo: false, hall: {}, inserts: [insert('i3', 3, 'eff')] }];
  p.master = { fader_db: 0, inserts: [insert('i4', 4, 'eff')] };
  const l = baueGraphPlaetze(leer({ projekt: p }));
  assert.deepEqual(l.slice(KONSOLE.length + STROEME.length).map((x) => x.id), ['ins/bk/1', 'ins/bk/2', 'ins/bk/3', 'ins/bk/4'], 'sorted by slot, the komp insert is no bk slot');
  const i2 = nach(l, 'ins/bk/2');
  assert.deepEqual(i2.arten, ['effekt']);
  assert.equal(i2.latenz_max, 128);
  assert.equal(i2.besitzer, 'projekt');
  assert.equal(i2.ebene, 'modul');
  assert.equal(i2.knopf_praefix, 'ins/bk/2/k');
  assert.deepEqual(i2.ort, { art: 'spur', ref: 4 });
  assert.deepEqual(i2.knoepfe, [{ k: 2, name: 'Mix', wert: 0.3 }]);
  assert.deepEqual(nach(l, 'ins/bk/1').ort, { art: 'gruppe', ref: 'g1' });
  assert.equal(nach(l, 'ins/bk/1').graph, null, 'an insert without a graph is an empty slot');
  assert.deepEqual(nach(l, 'ins/bk/3').ort, { art: 'return', ref: 2 });
  assert.deepEqual(nach(l, 'ins/bk/4').ort, { art: 'arr_master', ref: 'master' });
  assert.deepEqual(nach(l, 'ins/bk/3').knoepfe, [{ k: 2, name: 'Mix', wert: 0.5 }], 'an unstored knob reads as the project default 0.5');
});

test('arrangement bk instrument tracks: spur/<nr>/bk only for tracks with the bk device; slot rows only up to BK_LIVE_SLOTS', () => {
  const p = neuesProjekt('x');
  p.spuren.push(spur('s1', 1, { art: 'audio' }));
  p.spuren.push(spur('s2', 2, { geraet: { art: 'intern', name: 'rb338' } }));
  p.spuren.push(spur('s3', 5, { geraet: bk('inst', { k1: 0.4 }) }));
  p.spuren.push(spur('s4', 3, { geraet: bk('inst') }));
  const mehr = BK_LIVE_SLOTS - 2 + 1;   // enough further bk tracks that the last one is bk track BK_LIVE_SLOTS + 1
  for (let i = 0; i < mehr; i++) p.spuren.push(spur(`t${i}`, 10 + i, { geraet: bk('inst') }));   // bk tracks 3.. by track number order (nr 3, 5, 10..)
  const l = baueGraphPlaetze(leer({ projekt: p }));
  const ids = l.filter((x) => x.id.startsWith('spur/')).map((x) => x.id);
  assert.deepEqual(ids, ['spur/3/bk', 'spur/5/bk', ...Array.from({ length: mehr }, (_, i) => `spur/${10 + i}/bk`)]);
  const a = nach(l, 'spur/5/bk');
  assert.deepEqual(a.arten, ['instrument']);
  assert.equal(a.latenz_max, 4096);
  assert.equal(a.besitzer, 'projekt');
  assert.deepEqual(a.ort, { art: 'spur', ref: 5 });
  assert.equal(a.knopf_praefix, 'spur/2/bk/', 'the row slot is the running number among the bk tracks (track 5 is the 2nd), not the track number');
  assert.deepEqual(a.knoepfe, [{ k: 1, name: 'Rate', wert: 0.4 }, { k: 3, name: 'Tone', wert: 0.5 }]);
  assert.equal(nach(l, `spur/${10 + mehr - 1}/bk`).knopf_praefix, '', 'bk track BK_LIVE_SLOTS + 1 has no live rows');
  assert.equal(nach(l, `spur/${10 + mehr - 2}/bk`).knopf_praefix, `spur/${BK_LIVE_SLOTS}/bk/`);
  // one source: the id based lookup agrees with the record
  for (const x of l) assert.equal(knopfPraefix(x.id, p), x.knopf_praefix, x.id);
});

test('knopfPraefix by id: native prefixes, null for no slot, spur by running slot not by track number', () => {
  const p = neuesProjekt('x');
  p.spuren.push(spur('s3', 5, { geraet: bk('inst') }));
  p.spuren.push(spur('s4', 3, { geraet: bk('inst') }));
  assert.equal(knopfPraefix('deck/1', null), 'deck/1/bk/');
  assert.equal(knopfPraefix('fx/3', null), 'fx/3/bk/');
  assert.equal(knopfPraefix('master', null), 'master/bk/');
  assert.equal(knopfPraefix('strom/5', null), 'strom/5/bk/');
  assert.equal(knopfPraefix('ins/bk/3', null), 'ins/bk/3/k');
  assert.equal(knopfPraefix('spur/5/bk', p), 'spur/2/bk/');
  assert.equal(knopfPraefix('spur/3/bk', p), 'spur/1/bk/');
  assert.equal(knopfPraefix('spur/7/bk', p), null, 'no such bk track');
  assert.equal(knopfPraefix('spur/5/bk', null), null, 'no project: unknown track');
  for (const nein of ['fx/1', 'bus/1', 'strom/4', 'strom/11', 'ins/bk/17', 'ins/bk/0', 'deck/3', 'x']) assert.equal(knopfPraefix(nein, p), null, nein);
});

test('plaetzeVonStrang: ids a strip carries', () => {
  assert.deepEqual(plaetzeVonStrang({ inserts: [insert('i1', 2, 'g'), { id: 'k', art: 'komp', slot: 1 }] }), ['ins/bk/2']);
  assert.deepEqual(plaetzeVonStrang({}, spur('s', 4, { art: 'strom', strom: 5, geraet: bk('inst') })), ['strom/5', 'spur/4/bk']);
});

test('parsePlatzId knows every family and nothing else', () => {
  assert.deepEqual(parsePlatzId('deck/1'), { familie: 'konsole', id: 'deck/1' });
  assert.deepEqual(parsePlatzId('master'), { familie: 'konsole', id: 'master' });
  assert.deepEqual(parsePlatzId('strom/10'), { familie: 'strom', strom: 10 });
  assert.deepEqual(parsePlatzId('ins/bk/3'), { familie: 'insert', slot: 3 });
  assert.deepEqual(parsePlatzId('spur/12/bk'), { familie: 'spur', nr: 12 });
  for (const falsch of ['deck/3', 'fx/1', 'fx/2', 'bus/1', 'strom/4', 'strom/8', 'strom/11', 'erz/2', 'ins/bk/0', 'ins/komp/1', 'spur/1', 'spur/0/bk', '', 'master/x']) {
    assert.equal(parsePlatzId(falsch), null, falsch);
  }
});

test('latenzMaxVonKanal: strips, sends and the effect insert of every stream channel erz/<n> take 128 samples, the master none, an unknown channel none (D4)', () => {
  assert.equal(LATENZ_INSERT_MAX, 128);
  for (const k of ['deck/1', 'deck/2', 'pad/1', 'pad/2', 'fx/3', 'fx/4', 'erz/1', 'erz/2', 'erz/3', 'erz/5', 'erz/6', 'erz/7', 'erz/9', 'erz/10']) assert.equal(latenzMaxVonKanal(k), 128, k);
  assert.equal(latenzMaxVonKanal('master'), 0);
  assert.equal(latenzMaxVonKanal('unbekannt'), 0, 'an unknown channel takes nothing');
  // the table and the function say the same for every console place
  for (const p of baueGraphPlaetze(leer()).filter((x) => x.ebene === 'pult')) assert.equal(latenzMaxVonKanal(p.id), p.latenz_max, p.id);
});
