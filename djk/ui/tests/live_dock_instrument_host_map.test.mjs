// Live dock: the host plate registry (first-row rule, one load per channel and host, shared adapter, drop on a changed host).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ersteReiheKnoepfe, neueHostKarten, knopfListe } from '../public/live_dock/instrument_host_map.js';
import { pfadeVon } from '../devices_parameter.ts';
import { vergesseGesendet } from '../public/surge_adapter.js';

const datei = (n) => JSON.parse(fs.readFileSync(path.join(pfadeVon().paneele, n), 'utf8'));
const params = (ctrls) => ersteReiheKnoepfe(ctrls).map((c) => c.bind.param);
const knopf = (id) => ({ id, type: 'knob', label: id.toUpperCase(), bind: { param: id } });
const zeitgeber = () => { const f = []; return { setTimeout: (fn) => { f.push(fn); return f.length; }, lauf: async () => { for (const x of f.splice(0)) await x(); } }; };

test('first row: bass-acid gives the knobs of filter then out (layout.rows[0])', () => {
  const p = datei('bass-acid.json');
  const soll = ['filter', 'out'].flatMap((id) => p.sections.find((s) => s.id === id).controls.filter((c) => c.type === 'knob').map((c) => c.bind.param));
  assert.deepEqual(params(p), soll);
  assert.ok(soll.length >= 2);
});

test('first row: a panel with front keeps front; a first row with 11 knobs gives 8; no layout means section order', () => {
  const mitFront = { front: ['b', 'a'], layout: { rows: [['s1']] }, sections: [{ id: 's1', controls: [knopf('a'), knopf('b'), knopf('c')] }] };
  assert.deepEqual(params(mitFront), ['b', 'a']);
  const viele = { layout: { rows: [['s1', 's2']] }, sections: [
    { id: 's1', controls: Array.from({ length: 6 }, (_, i) => knopf(`a${i}`)) },
    { id: 's2', controls: Array.from({ length: 5 }, (_, i) => knopf(`b${i}`)) },
    { id: 's3', controls: [knopf('z')] }] };
  assert.equal(ersteReiheKnoepfe(viele).length, 8);
  assert.deepEqual(ersteReiheKnoepfe(viele, 3).map((c) => c.bind.param), ['a0', 'a1', 'a2']);
  const ohne = { sections: [{ id: 'x', controls: [{ id: 'sel', type: 'selector', bind: { param: 'w' } }, knopf('k1')] }, { id: 'y', controls: [knopf('k2')] }] };
  assert.deepEqual(params(ohne), ['k1', 'k2']);
  assert.deepEqual(knopfListe(ohne), [{ param: 'k1', name: 'K1', vorgabe: 0.5 }, { param: 'k2', name: 'K2', vorgabe: 0.5 }]);
  assert.deepEqual(params(null), []);
});

function aufbau(klangAntwort = { bass: { art: 'vst3:rb338', klang: 'x' }, melodie: { art: 'lv2', klang: 'A' } }) {
  const rb = datei('rb338.json');
  const z = zeitgeber(), posts = [], zaehler = { klang: 0, rb: 0 };
  let antwort = klangAntwort;
  const karten = neueHostKarten({
    klang: async () => { zaehler.klang += 1; return antwort; },
    post: async (pfad, body) => {
      posts.push([pfad, body]);
      if (body.aktion === 'params') return { ok: true, code: 200, j: { params: { Cutoff: 0.25, Volume: 0.8 } } };
      return { ok: true, code: 200, j: { ok: true } };
    },
    holeRb338: async () => { zaehler.rb += 1; return { panel: rb, parameter: [{ name: 'cutoff' }] }; },
    holePanel: async () => null, graphen: () => [], timer: z,
  });
  return { karten, posts, z, zaehler, setzeKlang: (a) => { antwort = a; } };
}

test('registry: RB-338 in the bass host gives the plate knobs and the name after one load; two calls start one load', async () => {
  const { karten, zaehler } = aufbau();
  assert.equal(karten.eintrag('erz/2'), null, 'a miss answers null at once');
  assert.equal(karten.eintrag('erz/2'), null);
  const e = await karten.lade('erz/2');
  assert.equal(zaehler.klang, 1);
  assert.equal(zaehler.rb, 1);
  assert.equal(karten.eintrag('erz/2'), e);
  assert.equal(e.name, 'RB-338');
  assert.deepEqual(e.liste.map((x) => x.param), ['cutoff', 'resonanz', 'env_mod', 'decay', 'accent', 'tune', 'lautstaerke']);
  assert.equal(e.adapter.get('cutoff'), 0.25, 'the host reading of the load');
  assert.equal(karten.eintrag('erz/4'), null, 'a channel that is no host channel');
  assert.equal(zaehler.klang, 1);
});

test('registry: an unknown art gives null, and the answer is cached (no refetch in the tick)', async () => {
  const { karten, zaehler } = aufbau({ bass: { art: 'vst3:rb338', klang: 'x' }, melodie: { art: 'sfz:grand', klang: 'A' } });
  assert.equal(await karten.lade('erz/3'), null);
  assert.equal(karten.eintrag('erz/3'), null);
  assert.equal(karten.eintrag('erz/3'), null);
  assert.equal(zaehler.klang, 1);
});

test('registry: wirt() with another art drops the entry, the same art keeps it, a card never keeps RB-338 for Surge', async () => {
  const { karten, zaehler, setzeKlang } = aufbau();
  const e = await karten.lade('erz/2');
  karten.wirt('erz/2', { art: 'vst3:rb338', klang: 'x' });
  assert.equal(karten.eintrag('erz/2'), e);
  karten.wirt('erz/2', { art: 'lv2' });
  setzeKlang({ bass: { art: 'lv2', klang: 'A' } });
  assert.equal(karten.eintrag('erz/2'), null, 'dropped; the next load starts');
  await karten.lade('erz/2');
  assert.equal(zaehler.klang, 2);
  assert.equal(karten.eintrag('erz/2'), null, 'no holeSurge in this stub: Surge has no entry');
});

test('registry: another klang of the same art drops the entry too', async () => {
  const { karten } = aufbau();
  const e = await karten.lade('erz/2');
  karten.wirt('erz/2', { art: 'vst3:rb338', klang: 'y' });
  assert.notEqual(karten.eintrag('erz/2'), e);
});

test('registry: a card knob posts the same /klang param as the face adapter would; frisch() takes the new host reading', async () => {
  const { karten, posts, z } = aufbau();
  const e = await karten.lade('erz/2');
  e.adapter.set('cutoff', 0.7);
  await z.lauf();
  assert.deepEqual(posts.at(-1), ['/klang', { gruppe: 'bass', aktion: 'param', name: 'Cutoff', wert: 0.7 }]);
  assert.equal(e.adapter.get('cutoff'), 0.7);
  await karten.frisch();
  assert.equal(e.adapter.get('cutoff'), 0.25);
});

test('registry: Cypher Modular in the host shows the auto panel knobs and the name Cypher Modular', async () => {
  const j = { params: { 'Knob 1': 0.1, 'Knob 2': 0.2, 'Knob 9': 0.3 }, namen: { 'Knob 1': 'Cut' } };
  const karten = neueHostKarten({
    klang: async () => ({ melodie: { art: 'vst3:baukasten', klang: 'k' } }),
    post: async () => ({ ok: true, code: 200, j }), holeRb338: async () => null, holePanel: async () => null, graphen: () => [],
  });
  const e = await karten.lade('erz/3');
  assert.equal(e.name, 'Cypher Modular');
  assert.deepEqual(e.liste.map((x) => x.param), ['k1', 'k2', 'k9']);
  assert.equal(e.liste[0].name, 'Cut');
  assert.equal(e.adapter.get('k2'), 0.2);
});

test('registry: a failed /klang or a missing RB-338 panel gives no entry and does not throw', async () => {
  const k1 = neueHostKarten({ klang: async () => { throw new Error('down'); }, post: async () => ({ ok: false }), holeRb338: async () => null, holePanel: async () => null, graphen: () => [] });
  assert.equal(await k1.lade('erz/2'), null);
  const k2 = neueHostKarten({ klang: async () => ({ bass: { art: 'vst3:rb338' } }), post: async () => ({ ok: false }), holeRb338: async () => null, holePanel: async () => null, graphen: () => [] });
  assert.equal(await k2.lade('erz/2'), null);
});

test('registry: frisch() drops an entry whose host changed since, and vergiss() forgets a channel', async () => {
  const { karten, zaehler, setzeKlang } = aufbau();
  const e = await karten.lade('erz/2');
  setzeKlang({ bass: { art: 'lv2', klang: 'A' } });
  await karten.frisch();
  assert.notEqual(karten.eintrag('erz/2'), e);
  assert.equal(zaehler.klang, 3, 'one load, one frisch, one load after the drop');
  karten.vergiss('erz/2');
  assert.equal(karten.eintrag('erz/2'), null);
});

// ---- Surge XT: macros (task 6) ----
const makroTabelle = () => Array.from({ length: 8 }, (_, i) => ({ name: `makro_${i + 1}`, min: 0, max: 1, punkte: [0, 0.25, 0.5, 0.75, 1], vorgabe: 0 }));
const surgePanel = () => ({ format: 'cypherdj-panel/2', sections: [{ id: 's', controls: ['cutoff', 'reso', 'drive'].map(knopf) }] });
const surgeTabelle = () => ['cutoff', 'reso', 'drive'].map((name) => ({ name, min: 0, max: 100, vorgabe: 50 }));
function surgeAufbau({ tabelle = makroTabelle(), klang = 'A', art = 'lv2' } = {}) {
  vergesseGesendet();
  const z = zeitgeber(), posts = [], zaehler = { klang: 0, surge: 0 };
  let antwort = { bass: { art, klang } };
  const karten = neueHostKarten({
    klang: async () => { zaehler.klang += 1; return antwort; },
    post: async (pfad, body) => {
      posts.push([pfad, body]);
      if (body.aktion === 'ist') {
        return { ok: true, code: 200, j: { ok: true, werte: Object.fromEntries(body.parameter.map((n) => [n, n === 'makro_2' ? 0.5 : 0])) } };
      }
      return { ok: true, code: 200, j: { ok: true } };
    },
    holeSurge: async () => { zaehler.surge += 1; return { panel: surgePanel(), parameter: tabelle }; },
    holeRb338: async () => null, holePanel: async () => null, graphen: () => [], timer: z,
  });
  return { karten, posts, z, zaehler, setzeKlang: (a) => { antwort = a; } };
}

test('surge: erz/2 gives the eight macros M1..M8, named Surge XT, values read once with ist', async () => {
  const { karten, posts, zaehler } = surgeAufbau();
  const e = await karten.lade('erz/2');
  assert.equal(e.name, 'Surge XT');
  assert.deepEqual(e.liste.map((x) => x.name), ['M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M7', 'M8']);
  assert.deepEqual(e.liste.map((x) => x.param), Array.from({ length: 8 }, (_, i) => `makro_${i + 1}`));
  assert.equal(zaehler.surge, 1);
  assert.equal(posts.filter(([, b]) => b.aktion === 'ist').length, 1);
  assert.equal(e.adapter.get('makro_2'), 0.5, 'the host reading');
  assert.equal(karten.eintrag('erz/2'), e);
  assert.equal(posts.filter(([, b]) => b.aktion === 'ist').length, 1, 'no refetch');
});

test('surge: set(makro_3, 0.5) posts fahre with the display value', async () => {
  const { karten, posts, z } = surgeAufbau();
  const e = await karten.lade('erz/2');
  e.adapter.set('makro_3', 0.5);
  await z.lauf();
  assert.deepEqual(posts.at(-1), ['/klang', { gruppe: 'bass', aktion: 'fahre', parameter: 'makro_3', ziel: 0.5, sekunden: 0.03 }]);
  assert.equal(e.adapter.get('makro_3'), 0.5);
});

test('surge: a new klang drops the entry and forgets what was sent; the same klang keeps it', async () => {
  const { karten, z, setzeKlang } = surgeAufbau();
  const e = await karten.lade('erz/2');
  e.adapter.set('makro_1', 0.9);
  await z.lauf();
  karten.wirt('erz/2', { art: 'lv2', klang: 'A' });
  assert.equal(karten.eintrag('erz/2'), e);
  karten.wirt('erz/2', { art: 'lv2', klang: 'B' });
  setzeKlang({ bass: { art: 'lv2', klang: 'B' } });
  const n = await karten.lade('erz/2');
  assert.notEqual(n, e);
  assert.equal(n.adapter.get('makro_1'), 0, 'the value sent for patch A is gone; the host says 0');
});

test('surge: without macro entries in the table the first eight panel knobs come', async () => {
  const { karten, posts } = surgeAufbau({ tabelle: surgeTabelle() });
  const e = await karten.lade('erz/2');
  assert.deepEqual(e.liste.map((x) => x.param), ['cutoff', 'reso', 'drive']);
  assert.deepEqual(e.liste.map((x) => x.name), ['CUTOFF', 'RESO', 'DRIVE']);
  assert.ok(posts.some(([, b]) => b.aktion === 'ist'));
});

test('surge: a table that cannot be loaded gives no entry; a refused ist keeps the defaults', async () => {
  vergesseGesendet();
  const keins = neueHostKarten({ klang: async () => ({ bass: { art: 'lv2', klang: 'A' } }), post: async () => ({ ok: false }), holeSurge: async () => null,
    holeRb338: async () => null, holePanel: async () => null, graphen: () => [] });
  assert.equal(await keins.lade('erz/2'), null);
  const roh = neueHostKarten({ klang: async () => ({ bass: { art: 'lv2', klang: 'A' } }), post: async () => ({ ok: false, code: 400, j: {} }),
    holeSurge: async () => ({ panel: surgePanel(), parameter: makroTabelle() }), holeRb338: async () => null, holePanel: async () => null, graphen: () => [] });
  const e = await roh.lade('erz/2');
  assert.equal(e.adapter.get('makro_1'), 0);
});

test('surge: frisch() and neuLesen() re-read ist and replace the remembered value; an unreadable ist says so', async () => {
  vergesseGesendet();
  const meldungen = [];
  let lesbar = true, wert = 0.5;
  const karten = neueHostKarten({
    klang: async () => ({ bass: { art: 'lv2', klang: 'A' } }),
    post: async (pfad, body) => (!lesbar ? { ok: false, code: 500, j: {} }
      : { ok: true, code: 200, j: { ok: true, werte: Object.fromEntries(body.parameter.map((n) => [n, n === 'makro_2' ? wert : 0])) } }),
    holeSurge: async () => ({ panel: surgePanel(), parameter: makroTabelle() }), holeRb338: async () => null, holePanel: async () => null, graphen: () => [],
    melde: (t, f) => meldungen.push([t, f]),
  });
  const e = await karten.lade('erz/2');
  assert.equal(e.adapter.get('makro_2'), 0.5);
  wert = 0.25;
  await karten.frisch();
  assert.equal(e.adapter.get('makro_2'), 0.25, 'the host knows best');
  wert = 1;
  await karten.neuLesen('erz/2');
  assert.equal(e.adapter.get('makro_2'), 1);
  assert.equal(meldungen.length, 0);
  lesbar = false;
  await karten.neuLesen('erz/2');
  assert.equal(meldungen.length, 1);
  assert.match(meldungen[0][0], /Surge XT values could not be read/);
});
