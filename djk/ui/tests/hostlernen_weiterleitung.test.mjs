// Host learn: forwarding of /e/hand on mapped slot rows to the instrument host (fake host, no sockets).
import test from 'node:test';
import assert from 'node:assert/strict';
import { Weiterleitung, normVonAnzeige } from '../areas/hostlernen/weiterleitung.ts';
import { anzeigeWert } from '../devices_parameter.ts';

const CUTOFF = { name: 'a_filter1_cutoff', label: 'Cutoff', min: -60, max: 70, log: false, vorgabe: 0.5, punkte: [-60, -20, 10, 40, 70] };
const still = () => new Promise((r) => setTimeout(r, 15));

function aufbau({ geladen = {}, ziele, antwort } = {}) {
  const befehle = [], log = [];
  const frei = [];   // pending host answers, resolved by the test (a slow host)
  const host = { art: () => 'lv2', setzeRegler: async () => true,
    ruf: (gruppe, b) => { befehle.push([gruppe, b]); return antwort ? antwort(b) : new Promise((ok) => frei.push(() => ok({ ok: true }))); } };
  const zz = ziele ?? { 'erz/2/bk/1': { gruppe: 'bass', art: 'surge', name: 'a_filter1_cutoff' }, 'erz/3/bk/4': { gruppe: 'melodie', art: 'rb338', name: 'Cutoff' } };
  const w = new Weiterleitung({ host: () => host, ziele: () => zz, geladen: () => geladen, surgeParameter: (n) => (n === CUTOFF.name ? CUTOFF : undefined), log: (z) => log.push(z) });
  return { w, befehle, log, frei };
}
const hand = (pfad, wert) => ['/e/hand', { pfad, wert }];

test('a hand event on a mapped Surge slot sends one fahre with von and bis in display units, dauer 0.05', async () => {
  const x = aufbau({ antwort: async () => ({ ok: true }) });
  x.w.merke('erz/2/bk/1', -20);
  x.w.ereignis(...hand('erz/2/bk/1', 0.75));
  await still();
  assert.equal(x.befehle.length, 1);
  assert.deepEqual(x.befehle[0], ['bass', { befehl: 'fahre', name: 'a_filter1_cutoff', bis: anzeigeWert(CUTOFF, 0.75), von: -20, dauer: 0.05, spur: 'klang-bass', form: 'linear' }]);
  assert.equal(anzeigeWert(CUTOFF, 0.75), 40);
  x.w.ereignis(...hand('erz/2/bk/1', 1));
  await still();
  assert.equal(x.befehle[1][1].von, 40, 'von is the value sent last');
  assert.equal(x.befehle[1][1].bis, 70);
});

test('without a known value von is the target itself (von is never left out)', async () => {
  const x = aufbau({ antwort: async () => ({ ok: true }) });
  x.w.ereignis(...hand('erz/2/bk/1', 0.5));
  await still();
  assert.equal(x.befehle[0][1].von, x.befehle[0][1].bis);
  assert.ok('von' in x.befehle[0][1]);
});

test('RB-338 and VST3 slots send param with the normalised value', async () => {
  const x = aufbau({ antwort: async () => ({ ok: true }) });
  x.w.ereignis(...hand('erz/3/bk/4', 0.3));
  await still();
  assert.deepEqual(x.befehle, [['melodie', { befehl: 'param', name: 'Cutoff', wert: 0.3 }]]);
});

test('no forwarding while a graph is loaded on the channel, none for unmapped slots, other addresses or other channels', async () => {
  const x = aufbau({ geladen: { 'erz/2': 'bass-sub' }, antwort: async () => ({ ok: true }) });
  x.w.ereignis(...hand('erz/2/bk/1', 0.5));   // graph on erz/2
  x.w.ereignis(...hand('erz/2/bk/9', 0.5));   // not mapped
  x.w.ereignis('/e/regler', { pfad: 'erz/3/bk/4', wert: 0.5 });
  x.w.ereignis(...hand('erz/5/bk/4', 0.5));
  x.w.ereignis('/e/hand', { pfad: 'erz/3/bk/4', wert: 'x' });
  await still();
  assert.deepEqual(x.befehle, []);
  x.w.ereignis(...hand('erz/3/bk/4', 0.5));   // erz/3 has no graph
  await still();
  assert.equal(x.befehle.length, 1);
});

test('a burst of 100 events costs the first and the last value: one command in flight per parameter, the latest value wins', async () => {
  const x = aufbau();
  for (let i = 1; i <= 100; i++) x.w.ereignis(...hand('erz/2/bk/1', i / 100));
  assert.equal(x.befehle.length, 1, 'only the first goes out while it is in flight');
  x.frei.shift()();
  await still();
  assert.equal(x.befehle.length, 2, 'then the latest value');
  assert.equal(x.befehle[1][1].bis, 70);
  assert.equal(x.befehle[1][1].von, anzeigeWert(CUTOFF, 0.01));
  x.frei.shift()();
  await still();
  assert.equal(x.befehle.length, 2, 'nothing more is waiting');
  x.w.ereignis(...hand('erz/2/bk/1', 0.2));   // idle again: goes out at once
  assert.equal(x.befehle.length, 3);
});

test('parameters are independent, and a refused or failing host only logs and does not stop the following moves', async () => {
  const x = aufbau();
  x.w.ereignis(...hand('erz/2/bk/1', 0.5));
  x.w.ereignis(...hand('erz/3/bk/4', 0.5));
  assert.equal(x.befehle.length, 2, 'one in flight per parameter');
  const y = aufbau({ antwort: async (b) => (b.befehl === 'fahre' ? { ok: false, fehler: 'boom' } : (() => { throw new Error('socket'); })()) });
  y.w.ereignis(...hand('erz/2/bk/1', 0.5));
  y.w.ereignis(...hand('erz/3/bk/4', 0.5));
  await still();
  assert.equal(y.log.length, 2);
  y.w.ereignis(...hand('erz/2/bk/1', 0.6));
  await still();
  assert.equal(y.befehle.length, 3);
});

test('normVonAnzeige inverts anzeigeWert over the punkte curve and the linear range', () => {
  for (const n of [0, 0.1, 0.25, 0.5, 0.8, 1]) assert.ok(Math.abs(normVonAnzeige(CUTOFF, anzeigeWert(CUTOFF, n)) - n) < 1e-9, String(n));
  assert.equal(normVonAnzeige(CUTOFF, -100), 0);
  assert.equal(normVonAnzeige(CUTOFF, 100), 1);
  assert.equal(normVonAnzeige({ min: 0, max: 10 }, 5), 0.5);
  assert.equal(normVonAnzeige({ min: 3, max: 3 }, 3), 0);
});

test('the kern reports the stream row strom/<n>/bk/<k>: it moves the host parameter mapped on erz/<n>/bk/<k> (host mode without a graph)', async () => {
  const x = aufbau({ antwort: async () => ({ ok: true }) });
  x.w.merke('erz/2/bk/1', -20);
  x.w.ereignis(...hand('strom/2/bk/1', 0.75));
  x.w.ereignis(...hand('strom/3/bk/4', 0.3));
  await still();
  assert.equal(x.befehle.length, 2);
  assert.equal(x.befehle[0][1].von, -20, 'the value remembered for the slot is the start of the ramp');
  assert.equal(x.befehle[0][1].bis, anzeigeWert(CUTOFF, 0.75));
  assert.deepEqual(x.befehle[1], ['melodie', { befehl: 'param', name: 'Cutoff', wert: 0.3 }]);
});

test('strom rows: no forwarding for unmapped slots, other streams, or while a graph is loaded on the channel', async () => {
  const x = aufbau({ geladen: { 'erz/3': 'lead' }, antwort: async () => ({ ok: true }) });
  x.w.ereignis(...hand('strom/2/bk/9', 0.5));   // not mapped
  x.w.ereignis(...hand('strom/5/bk/1', 0.5));   // stream 5 is no host channel
  x.w.ereignis(...hand('strom/3/bk/4', 0.5));   // graph on erz/3
  x.w.ereignis(...hand('strom/2/komp/ratio', 0.5));
  await still();
  assert.deepEqual(x.befehle, []);
});

test('a burst on the strom row and on the erz row of the same slot shares one command in flight', async () => {
  const x = aufbau();
  x.w.ereignis(...hand('strom/2/bk/1', 0.1));
  x.w.ereignis(...hand('erz/2/bk/1', 0.9));
  assert.equal(x.befehle.length, 1);
});

test('a full 0..1 row sweep on the REAL a_osc1_param0 / a_osc1_param1 entries covers the whole display range (no clamping, no tiny steps)', async () => {
  const { parameterTabelle } = await import('../devices_parameter.ts');
  const tab = new Map(parameterTabelle({ art: 'surge' }).map((p) => [p.name, p]));
  for (const [name, lo, hi] of [['a_osc1_param0', -1, 1], ['a_osc1_param1', 0, 1]]) {
    const p = tab.get(name);
    assert.ok(p, `${name} is in surge_bereiche.json`);
    const befehle = [];
    const host = { art: () => 'lv2', setzeRegler: async () => true, ruf: async (g, b) => { befehle.push(b); return { ok: true }; } };
    const w = new Weiterleitung({ host: () => host, ziele: () => ({ 'erz/2/bk/1': { gruppe: 'bass', art: 'surge', name } }), geladen: () => ({}), surgeParameter: (n) => tab.get(n), log: () => {} });
    for (let cc = 0; cc <= 127; cc++) { w.ereignis('/e/hand', { pfad: 'erz/2/bk/1', wert: cc / 127 }); await still(); }
    const bis = befehle.map((b) => b.bis);
    assert.equal(bis.length, 128);
    assert.equal(Math.min(...bis), lo);
    assert.equal(Math.max(...bis), hi);
    assert.ok(befehle.every((b) => 'von' in b && b.befehl === 'fahre'), 'von is always sent with fahre');
    assert.ok(Math.max(...bis.slice(1).map((v, i) => Math.abs(v - bis[i]))) < (hi - lo) / 100, 'steps stay small and even');
  }
});
