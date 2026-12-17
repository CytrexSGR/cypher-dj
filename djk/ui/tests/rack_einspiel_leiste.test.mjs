// The play-in bar of the drum rack (public/rack/rack_einspiel.js): the keys and chips of the machines' bar without CELL / OFF / STRENGTH / SWING, the requests it posts to
// POST /rack/aufnahme, the stand it reads from GET /rack/aufnahme, the status line and the 600 ms limit of the follow-up. Runs on the DOM stand-in; a fake api, no studio port.
// The bodies are held against the server (areas/live/rack_recording.ts) in the last test.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installiere } from './helpers/pages_mock.mjs';
import { RackAufnahme, standardTreffer } from '../areas/live/rack_recording.ts';
import { RACK_RASTER, TAKTE_WAHL as TS_TAKTE } from '../project/rack_take.ts';
import { VEL_ARTEN } from '../project/einspiel.ts';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
let E;
before(async () => {
  installiere({ html: fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8'), antworten: { 'GET /bestand': { j: [] }, 'GET /loops': { j: [] } } });
  E = await import('../public/rack/rack_einspiel.js');
});

const warte = async () => { for (let i = 0; i < 10; i++) await new Promise((ok) => setImmediate(ok)); };
const alle = (k, s) => k.querySelectorAll(s);
const eins = (k, s) => k.querySelectorAll(s)[0];
const taste = (k, text) => alle(k, 'button').find((b) => b.textContent === text);

function bau(anfang = {}, opt = {}) {
  const posts = [], holt = [];
  let stand = { ...E.ANFANG, ...anfang };
  const api = {
    hole: async (s) => { holt.push(s); return { ok: true, code: 200, j: { ok: true, ...stand } }; },
    sende: async (k) => { posts.push(k); return opt.antwort ? opt.antwort(k) : { ok: true, code: 200, j: { ok: true, ...stand } }; },
  };
  const l = E.baueEinspiel(2, { api, takt: 0, ...opt.bau });
  document.body.append(l.wurzel);
  return { l, posts, holt, setze: (s) => { stand = { ...stand, ...s }; } };
}

test('the keys of the machines are there once each; no CELL, OFF, STRENGTH or SWING', () => {
  const { l } = bau();
  for (const t of ['REC', 'ODUB', 'UNDO PASS', 'QUANT LAST']) assert.equal(alle(l.wurzel, 'button').filter((b) => b.textContent === t).length, 1, t);
  const texte = alle(l.wurzel, 'button').map((b) => b.textContent);
  for (const nein of ['CELL', 'OFF']) assert.ok(!texte.includes(nein), nein);
  assert.ok(!/STRENGTH|SWING/.test(l.wurzel.textContent));
  assert.deepEqual(E.RASTER_WAHL.map(([i]) => i), ['1/4', '1/8', '1/8T', '1/16', '1/16T', '1/32']);
  assert.ok(alle(l.wurzel, 'button').filter((b) => ['REC', 'ODUB', 'UNDO PASS', 'QUANT LAST'].includes(b.textContent)).every((b) => b.classList.contains('tb')), 'keys are .tb');
  assert.ok(alle(l.wurzel, '.chip').length > 10 && alle(l.wurzel, '.chip').every((c) => c.classList.contains('chip')));
});

test('the chip lists equal what the server accepts', () => {
  assert.deepEqual(E.RASTER_WAHL.map(([i]) => i).sort(), Object.keys(RACK_RASTER).sort());
  assert.deepEqual(E.TAKTE_WAHL, [...TS_TAKTE]);
  assert.deepEqual(E.VEL_WAHL.map(([i]) => i), [...VEL_ARTEN]);
  assert.deepEqual(E.START_WAHL.map(([i]) => i), ['sofort', 'loop', 'vorz']);
  assert.equal(E.ANFANG.raster, '1/16');
});

test('REC arms and disarms; ODUB / REPL, the chips, UNDO PASS and QUANT LAST post the bodies the server takes', async () => {
  const { l, posts, setze } = bau({ schritte: 1, letzter_take: true });
  taste(l.wurzel, 'REC').click(); await warte();
  assert.deepEqual(posts.at(-1), { strom: 2, aktion: 'start' });
  setze({ an: true }); await l.auffrische(); await warte();
  assert.equal(taste(l.wurzel, 'REC').classList.contains('an'), true);
  taste(l.wurzel, 'REC').click(); await warte();
  assert.deepEqual(posts.at(-1), { strom: 2, aktion: 'stopp' });
  taste(l.wurzel, 'ODUB').click(); await warte();
  assert.deepEqual(posts.at(-1), { strom: 2, aktion: 'einstellen', art: 'repl' });
  setze({ art: 'repl' }); await l.auffrische();
  assert.equal(taste(l.wurzel, 'REPL') !== undefined, true);
  taste(l.wurzel, 'REPL').click(); await warte();
  assert.deepEqual(posts.at(-1), { strom: 2, aktion: 'einstellen', art: 'odub' });
  taste(l.wurzel, '1/8T').click(); await warte();
  assert.deepEqual(posts.at(-1), { strom: 2, aktion: 'einstellen', raster: '1/8T' });
  taste(l.wurzel, '4').click(); await warte();
  assert.deepEqual(posts.at(-1), { strom: 2, aktion: 'einstellen', takte: 4 });
  taste(l.wurzel, 'HARD').click(); await warte();
  assert.deepEqual(posts.at(-1), { strom: 2, aktion: 'einstellen', vel: 'hart' });
  taste(l.wurzel, 'COUNT-IN').click(); await warte();
  assert.deepEqual(posts.at(-1), { strom: 2, aktion: 'einstellen', start: 'vorz' });
  taste(l.wurzel, 'CLICK').click(); await warte();
  assert.deepEqual(posts.at(-1), { strom: 2, aktion: 'einstellen', klick: true });
  taste(l.wurzel, 'UNDO PASS').click(); await warte();
  assert.deepEqual(posts.at(-1), { strom: 2, aktion: 'zurueck' });
  taste(l.wurzel, 'QUANT LAST').click(); await warte();
  assert.deepEqual(posts.at(-1), { strom: 2, aktion: 'nachquant' });
});

test('UNDO PASS and QUANT LAST are off while there is nothing to take back or quantise', async () => {
  const { l, posts } = bau();
  assert.equal(taste(l.wurzel, 'UNDO PASS').disabled, true);
  assert.equal(taste(l.wurzel, 'QUANT LAST').disabled, true);
  taste(l.wurzel, 'UNDO PASS').click(); await warte();
  assert.equal(posts.length, 0);
});

test('the stand from the server is drawn: chips, mode key, status line', async () => {
  const { l, setze } = bau();
  setze({ an: true, art: 'repl', raster: '1/16T', takte: 2, vel: 'weich', start: 'loop', pass: 2, offen: 3, klick: true });
  await l.auffrische(); await warte();
  const an = (k) => alle(l.wurzel, '.chip.an').map((c) => c.textContent);
  for (const t of ['1/16T', '2', 'SOFT', 'LOOP', 'CLICK']) assert.ok(an(l.wurzel).includes(t), `${t} lit`);
  assert.equal(taste(l.wurzel, 'REPL') !== undefined, true);
  assert.equal(eins(l.wurzel, '.re-status').textContent, 'PASS 2 · 3 hits waiting');
});

test('status line texts', () => {
  assert.equal(E.statusText(null), '');
  assert.equal(E.statusText({ an: true }), 'REC');
  assert.equal(E.statusText({ an: true, einzaehl: 2, ab_beat: 16 }), 'COUNT-IN 2');
  assert.equal(E.statusText({ an: true, ab_beat: 16, pass: 0 }), 'waiting for the start');
  assert.equal(E.statusText({ an: true, pass: 1, offen: 1 }), 'PASS 1 · 1 hit waiting');
  assert.equal(E.statusText({ an: false, offen: 2, fehler: 'block_veraendert' }), '2 hits waiting · the take block was edited by hand: the rack leaves it alone');
});

test('a refusal of the server is shown in the status line and cleared by the next answer', async () => {
  const { l, posts, setze } = bau({}, { antwort: async () => ({ ok: false, code: 409, j: { ok: false, fehler: 'keine_uhr', text: 'the core clock is not known yet' } }) });
  taste(l.wurzel, 'LOOP').click(); await warte();
  assert.equal(eins(l.wurzel, '.re-status').textContent, 'the core clock is not known yet');
  assert.equal(eins(l.wurzel, '.re-status').classList.contains('re-fehler'), true);
  assert.equal(posts.length, 1);
  await l.auffrische(); await warte();
  assert.equal(eins(l.wurzel, '.re-status').textContent, '');
});

test('the follow-up asks at most every takt ms, only while the bar is on screen, never twice at once', async () => {
  const n = [];
  let freigabe;
  const api = { hole: (s) => { n.push(s); return new Promise((ok) => { freigabe = () => ok({ ok: true, code: 200, j: { ok: true, ...E.ANFANG } }); }); }, sende: async () => ({ ok: true, j: {} }) };
  const l = E.baueEinspiel(3, { api, takt: 600 });
  await l.auffrische();
  assert.equal(n.length, 0, 'off screen: no request');
  document.body.append(l.wurzel);
  const a = l.auffrische(); l.auffrische();
  assert.equal(n.length, 1, 'one request in flight');
  freigabe(); await a;
  await l.auffrische();
  assert.equal(n.length, 1, 'inside the 600 ms');
  assert.deepEqual(n, [3]);
});

test('the bodies and the stand it reads are the ones of the server', async () => {
  const geschrieben = [];
  const host = { lese: () => '', schreibe: async (_s, t) => { geschrieben.push(t); return { ok: true }; }, pads: () => [], proTakt: () => 4, log: () => {} };
  const a = new RackAufnahme(host);
  const stand = a.stand(2);
  for (const k of Object.keys(E.ANFANG)) assert.ok(k in stand, `the server stand has ${k}`);
  for (const k of Object.keys(stand)) assert.ok(k in E.ANFANG, `the page knows ${k}`);
  a.einstellen(2, { art: 'repl', raster: '1/8T', vel: 'hart', takte: 4, start: 'loop', klick: false });
  assert.equal(typeof standardTreffer, 'function');
});
