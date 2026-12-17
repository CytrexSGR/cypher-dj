// Wave 26 V1: the hand tool `schritte` (the step map of the streams that play), against a stub page server over stdio.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { voll } from './support/proj_change_full.mjs';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');
const KARTE = { takt: 5, takte: 1, raster: 16, stroeme: [{ strom: 1, stimmen: [{ name: 'bd', schritte: [1, 5, 9, 13], raster: 'x...x...x...x...', tief: true }], einsaetze: 4 }],
  gesamt: { einsaetze_je_takt: 4, belegte_16tel: 4, je_schritt: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0] }, text: 'step ...' };

async function aufbau(t, antworten) {
  const gesehen = [];
  const s = http.createServer((q, a) => {
    let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => {
      const koerper = b ? JSON.parse(b) : null;
      gesehen.push({ methode: q.method, pfad: q.url, koerper, werkzeug: q.headers['x-djk-werkzeug'] });
      const [code, j] = antworten(q.method, q.url, koerper) ?? [404, { fehler: 'unbekannt' }];
      a.writeHead(code, { 'content-type': 'application/json' }); a.end(JSON.stringify(j));
    });
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.close(); });
  return { c, gesehen };
}
const rufe = async (c, name, args) => { const r = await c.callTool({ name, arguments: args ?? {} }); return { fehler: r.isError === true, text: r.content[0].text, j: JSON.parse(r.content[0].text) }; };

test('schritte without arguments posts an empty body and returns the map unchanged', async (t) => {
  const { c, gesehen } = await aufbau(t, (m, u) => (m === 'POST' && u === '/schritte' ? [200, KARTE] : null));
  const r = await rufe(c, 'schritte');
  assert.equal(r.fehler, false);
  assert.deepEqual(r.j, KARTE);
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper, g.werkzeug]), [['POST', '/schritte', {}, 'schritte']]);
});

test('takte and kandidat go to the page; the candidate is {strom, muster}', async (t) => {
  const { c, gesehen } = await aufbau(t, () => [200, KARTE]);
  await rufe(c, 'schritte', { takte: 4, kandidat: { strom: 2, muster: 'note("g1*4")' } });
  assert.deepEqual(gesehen[0].koerper, { takte: 4, kandidat: { strom: 2, muster: 'note("g1*4")' } });
});

test('a page error comes back as a tool error with its reason', async (t) => {
  const { c } = await aufbau(t, () => [400, { fehler: 'Line 1: boom' }]);
  const r = await rufe(c, 'schritte', { kandidat: { strom: 2, muster: 'x(' } });
  assert.equal(r.fehler, true);
  assert.equal(r.j.fehler, 'Line 1: boom');
});

test('the tool is listed, closed to unknown fields, and its text names the answer fields', async (t) => {
  const { c } = await aufbau(t, () => [200, KARTE]);
  const w = (await c.listTools()).tools.find((x) => x.name === 'schritte');
  assert.ok(w, 'listed');
  assert.match(voll(w), /^Read before you add a low or dense part/);
  for (const f of ['stroeme', 'stimmen', 'schritte', 'raster', 'tief', 'gesamt', 'je_schritt', 'kandidat', 'takte', 'text', 'tief_auf_tief', 'ohne_loch', 'oben_dicht', 'schwellen']) assert.match(voll(w), new RegExp(f), f);
  assert.doesNotMatch(voll(w), /—/, 'no em dash');
  assert.equal(w.inputSchema.additionalProperties, false);
  assert.deepEqual(Object.keys(w.inputSchema.properties).sort(), ['kandidat', 'takte']);
  const r = await rufe(c, 'schritte', { takt: 2 });
  assert.equal(r.fehler, true);
  assert.equal(r.j.fehler, 'argument_ungueltig');
});

test('wave 26 V4: strudel forwards pruefen: true (probe: true is the same word), a plain call does not, and the tool text names the dry run', async (t) => {
  const { c, gesehen } = await aufbau(t, (m, u) => (u === '/strudel' ? [200, { ok: true, pruefen: true, geschrieben: false, hinweise: [] }] : null));
  await rufe(c, 'strudel', { code: 's("bd")', strom: 2, pruefen: true });
  await rufe(c, 'strudel', { code: 's("bd")', strom: 2, probe: true });
  await rufe(c, 'strudel', { code: 's("bd")', strom: 2 });
  await rufe(c, 'strudel', { code: 's("bd")', strom: 2, pruefen: false });
  assert.deepEqual(gesehen.filter((g) => g.pfad === '/strudel').map((g) => g.koerper.pruefen), [true, true, undefined, undefined]);
  const werkzeug = (await c.listTools()).tools.find((x) => x.name === 'strudel');
  assert.deepEqual(werkzeug.inputSchema.properties.pruefen.type, 'boolean');
  assert.match(voll(werkzeug), /Check a new low or dense part with pruefen: true before it goes live/);
});
