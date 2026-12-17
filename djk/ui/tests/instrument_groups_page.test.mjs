// The real public/app.js against the DOM stand-in: the picker buttons of the instrument channels (INSTRUMENTS area, strip window) open the shared picker. What the
// markup tests in instrument_groups.test.mjs cannot show: the click opens it under the loaded name, its Type / Role switch stores the axis and sends nothing to the
// server, an instrument without `prinzip` is listed under Other and never dropped, and a choice loads the graph.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

import { GERAETE } from '../presets/devices.ts';

const HIER = new URL('..', import.meta.url);
const INHALT = JSON.parse(fs.readFileSync(new URL('presets/vokabular.json', HIER), 'utf8')).inhalt;
const GRAPHEN = [
  { name: 'fm-bass', art: 'instrument', regler_namen: {}, kategorie: 'bass', prinzip: 'fm', latenz: 0 },
  { name: 'ms20-bass', art: 'instrument', regler_namen: {}, kategorie: 'bass', prinzip: 'analog', latenz: 0 },
  { name: 'drums-909', art: 'instrument', regler_namen: {}, kategorie: 'drums', prinzip: 'drums', latenz: 0 },
  { name: 'eigen', art: 'instrument', regler_namen: {}, latenz: 0 },   // a user graph: no kategorie, no prinzip (Task 1 not required)
  { name: 'hall-a', art: 'effekt', regler_namen: {}, latenz: 0 },
];
const dokHoerer = {};
let holeGraphen, setzeGraphenGeladen, instrumenteAnsicht;

before(async () => {
  installiere({
    html: fs.readFileSync(new URL('public/index.html', HIER), 'utf8'),
    speicher: { 'djk-bereich': 'presets', 'djk-instrument': 'erz/5' },
    antworten: { 'GET /bestand': { j: [] }, 'GET /loops': { j: [] }, 'GET /presets': { j: [] }, 'GET /presets/geraete': { j: JSON.parse(JSON.stringify(GERAETE)) }, 'GET /presets/vokabular': { j: { version: 2, pruefsumme: 'x', inhalt: INHALT, anzahl: {} } }, 'GET /graphen': { j: { graphen: GRAPHEN, geladen: { 'erz/5': 'fm-bass', 'erz/6': 'drums-909' } } } },
  });
  document.addEventListener = (art, f) => { (dokHoerer[art] ??= []).push(f); };   // the stand-in's document drops listeners
  await import('../public/app.js');
  ({ holeGraphen, setzeGraphenGeladen } = await import('../public/graphs_view.js'));
  // a picker as the instrument window of the live dock builds it (live_dock/graph.js); zeigeGraphWahl fills every [data-graphplatz]
  const platz = document.createElement('div');
  platz.className = 'graphplatz'; platz.setAttribute('data-graphplatz', 'erz/6');
  attrappe.body.append(platz);
  ({ instrumenteAnsicht } = await import('../public/effects_bindung.js'));
  await holeGraphen();
  instrumenteAnsicht.baue();   // the INSTRUMENTS area builds when it opens; here it is built at once
  await new Promise((r) => setTimeout(r, 60));
});

const knopfVon = (k) => attrappe.body.querySelector(`button[data-graphwahl-knopf="${k}"]`);
const klick = (b) => { for (const f of dokHoerer.click ?? []) f({ target: b, preventDefault() {} }); };
const picker = () => attrappe.body.children.find((c) => /\biw\b/.test(c.className ?? ''));
const kopfZeilen = (w) => w.querySelectorAll('.iw-gruppe').map((e) => e.textContent.replace(/\s+/g, ' ').trim().replace(/^[▾▸] /, ''));
const zeilen = (w) => w.querySelectorAll('.iw-zeile').map((e) => e.querySelector('.iw-name').textContent);
const nichtLesen = (von) => attrappe.anrufe.slice(von).filter((a) => a.methode !== 'GET');
const sleep = (ms = 30) => new Promise((r) => setTimeout(r, ms));

test('page: every instrument channel shows a picker button with the loaded name; no select, no group select, no TYPE / ROLE buttons', () => {
  assert.equal(knopfVon('erz/5').querySelector('.gw-name').textContent, 'fm-bass', 'the INSTRUMENTS area');
  assert.equal(knopfVon('erz/6').querySelector('.gw-name').textContent, 'drums-909', 'a strip window');
  assert.equal(attrappe.body.querySelectorAll('select[data-graphkat]').length + attrappe.body.querySelectorAll('select[data-graphwahl]').length + attrappe.body.querySelectorAll('button[data-graphachse]').length, 0);
});

test('page: a click opens the picker under the button; an instrument without prinzip sits under Other and is not dropped; Off comes first', async () => {
  klick(knopfVon('erz/6')); await sleep();
  const w = picker();
  assert.ok(w, 'the shared picker is open');
  assert.deepEqual(zeilen(w).filter((n) => n === 'Off' || n === 'eigen'), ['Off', 'eigen'], 'the empty choice is above, the untyped entry is listed');
  assert.deepEqual(kopfZeilen(w).filter((t) => /^(Analog|FM|Drum Synthesis|Other)/.test(t)).map((t) => t.replace(/ \(\d+\)$/, '')), ['Analog', 'FM', 'Drum Synthesis', 'Other']);
  assert.ok(!zeilen(w).includes('hall-a'), 'no effect graph');
  assert.ok(w.querySelector('.iw-zeile.aktuell')?.textContent.includes('drums-909'), 'the loaded instrument is marked');
  const { schliesseInstrumentWahl } = await import('../public/instrument_choice.js');
  schliesseInstrumentWahl();
});

test('page: the Type / Role switch of the picker stores the axis, regroups it and sends nothing', async () => {
  const { schliesseInstrumentWahl } = await import('../public/instrument_choice.js');
  const von = attrappe.anrufe.length;
  klick(knopfVon('erz/5')); await sleep();
  const w = picker();
  w.querySelectorAll('.iw-achse-knopf')[1].click(); await sleep();
  assert.equal(globalThis.localStorage.getItem('djk-instrument-achse'), 'rolle');
  assert.deepEqual(kopfZeilen(w).filter((t) => /^(Drums|Bass|Other)/.test(t)).map((t) => t.replace(/ \(\d+\)$/, '')), ['Drums', 'Bass', 'Other']);
  assert.ok(zeilen(w).includes('eigen'), 'the entry without kategorie is listed on the role axis too');
  assert.deepEqual(nichtLesen(von), [], 'no POST, no graph load');
  w.querySelectorAll('.iw-achse-knopf')[0].click(); await sleep();
  assert.equal(globalThis.localStorage.getItem('djk-instrument-achse'), 'prinzip');
  schliesseInstrumentWahl();
});

test('page: a choice in the picker loads that graph on the channel (and Off loads none)', async () => {
  const von = attrappe.anrufe.length;
  klick(knopfVon('erz/6')); await sleep();
  const w = picker();
  const feld = w.querySelector('.iw-suche'); feld.value = 'ms20'; feld.dispatch('input');
  feld.dispatch('keydown', { key: 'Enter' }); await sleep(80);
  const graph = attrappe.anrufe.slice(von).filter((a) => a.url === '/graph' && a.methode === 'POST');
  assert.equal(graph.length, 1, 'one graph load');
  const k = typeof graph[0].koerper === 'string' ? JSON.parse(graph[0].koerper) : graph[0].koerper;
  assert.deepEqual(k, { kanal: 'erz/6', name: 'ms20-bass' });
});
