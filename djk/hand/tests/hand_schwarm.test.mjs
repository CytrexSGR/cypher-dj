// Pattern swarm, slice A: the hand tool `schwarm` and the swarm stop in `stille`, against a stub page server over stdio.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { voll } from './support/proj_change_full.mjs';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');
const LAGE = { laeuft: true, generation: 1, takte: 4, naechste_in_takten: 4, seed: 7, verpasst: 0, fuehrer: { strom: 1, raster: 'x...x...x...x...', still: false },
  stimmen: [{ name: 'hat', strom: 5, raster: '..x...x...x...x.', heim: '..x...x...x...x.', fern: 0, neu: [], dichte: 4, ferne: 3, unruhe: 1 }], verlauf: [1] };
const START = { aktion: 'start', fuehrer: 1, takte: 2, seed: 7, stimmen: [{ name: 'hat', strom: 5, heim: '..x...x...x...x.', note: 'c3', dichte: 4, ferne: 3, unruhe: 1, meidet_fuehrer: false }] };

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


test('start posts the body unchanged with the tool header and returns the state', async (t) => {
  const { c, gesehen } = await aufbau(t, (m, u) => (m === 'POST' && u === '/schwarm' ? [200, LAGE] : null));
  const r = await rufe(c, 'schwarm', START);
  assert.equal(r.fehler, false);
  assert.deepEqual(r.j, LAGE);
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper, g.werkzeug]), [['POST', '/schwarm', START, 'schwarm']]);
});

test('lage reads with GET /schwarm and sends no body', async (t) => {
  const { c, gesehen } = await aufbau(t, (m, u) => (m === 'GET' && u === '/schwarm' ? [200, LAGE] : null));
  const r = await rufe(c, 'schwarm', { aktion: 'lage' });
  assert.deepEqual(r.j, LAGE);
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper]), [['GET', '/schwarm', null]]);
});

test('setze, heim, zurueck and stopp are posted as they are', async (t) => {
  const { c, gesehen } = await aufbau(t, () => [200, LAGE]);
  const aufrufe = [{ aktion: 'setze', stimme: 'hat', dichte: 6, ferne: 2, unruhe: 0 }, { aktion: 'setze', unruhe_alle: 2, takte: 8, fuehrer: 2 },
    { aktion: 'heim', stimmen: ['hat'] }, { aktion: 'zurueck', generation: 3 }, { aktion: 'stopp' }];
  for (const a of aufrufe) await rufe(c, 'schwarm', a);
  assert.deepEqual(gesehen.map((g) => g.koerper), aufrufe);
});

test('a 409 schwarm_laeuft comes back as a tool error with its reason', async (t) => {
  const { c } = await aufbau(t, () => [409, { fehler: 'schwarm_laeuft', text: 'a swarm runs: stopp first, or setze' }]);
  const r = await rufe(c, 'schwarm', START);
  assert.equal(r.fehler, true);
  assert.equal(r.j.fehler, 'schwarm_laeuft');
});

test('the tool is listed, closed to unknown fields and bad values, and its text names the rules', async (t) => {
  const { c, gesehen } = await aufbau(t, () => [200, LAGE]);
  const w = (await c.listTools()).tools.find((x) => x.name === 'schwarm');
  assert.ok(w, 'listed');
  for (const f of ['fuehrer', 'heim', 'zurueck', 'setze', 'unruhe', 'meidet_fuehrer', 'ferne', 'dichte', 'schwarm_laeuft', 'auto_aus', 'stille', 'verlauf']) assert.match(voll(w), new RegExp(f), f);
  assert.doesNotMatch(voll(w), /—/, 'no em dash');
  assert.equal(w.inputSchema.additionalProperties, false);
  assert.deepEqual(w.inputSchema.properties.aktion.enum, ['start', 'setze', 'heim', 'zurueck', 'stopp', 'lage', 'knopf']);
  assert.deepEqual(w.inputSchema.required, ['aktion']);
  // the hand refuses an unknown top-level field itself; value ranges are in the schema the client sees
  const r = await rufe(c, 'schwarm', { aktion: 'start', tempo: 1 });
  assert.equal(r.fehler, true);
  assert.equal(r.j.fehler, 'argument_ungueltig');
  const e = w.inputSchema.properties.stimmen.items;
  assert.equal(e.additionalProperties, false);
  assert.deepEqual(e.required, ['name', 'strom', 'heim']);
  assert.equal(e.properties.heim.pattern, '^[x.]{16}$');
  assert.deepEqual([e.properties.unruhe.minimum, e.properties.unruhe.maximum], [0, 3]);
  assert.deepEqual(w.inputSchema.properties.takte.enum, [1, 2, 4, 8]);
  assert.deepEqual([w.inputSchema.properties.stimmen.minItems, w.inputSchema.properties.stimmen.maxItems], [1, 8]);
  assert.equal(gesehen.filter((g) => g.pfad === '/schwarm').length, 0, 'nothing reached the page');
});

test('aktion knopf turns the two knobs of the human over its own route', async (t) => {
  const { c, gesehen } = await aufbau(t, () => [200, { ok: true, an: true }]);
  const r = await rufe(c, 'schwarm', { aktion: 'knopf', menge: 0.4 });
  assert.equal(r.fehler, false);
  const g = gesehen.filter((x) => x.pfad === '/schwarm/knopf');
  assert.equal(g.length, 1);
  assert.equal(g[0].methode, 'POST');
  assert.match(JSON.stringify(g[0].koerper), /menge/);
});

const STILLE = (schwarm) => (m, u) => {
  if (u === '/schwarm') return schwarm;
  if (u === '/szene') return [200, { ok: true }];
  if (u === '/strudel' && m === 'POST') return [200, { ok: true }];
  return null;
};

test('stille stops the swarm before the first strudel write and reports it', async (t) => {
  const { c, gesehen } = await aufbau(t, STILLE([200, { ok: true, gestoppt: true }]));
  const r = await rufe(c, 'stille');
  assert.equal(r.fehler, false);
  assert.equal(r.j.schwarm_gestoppt, true);
  const pfade = gesehen.map((g) => g.pfad);
  assert.deepEqual(gesehen.find((g) => g.pfad === '/schwarm').koerper, { aktion: 'stopp' });
  assert.ok(pfade.indexOf('/schwarm') >= 0 && pfade.indexOf('/schwarm') < pfade.indexOf('/strudel'), pfade.join(' '));
});

test('stille still silences when /schwarm answers 404, and says nothing about a swarm', async (t) => {
  const { c, gesehen } = await aufbau(t, STILLE([404, { fehler: 'unbekannt' }]));
  const r = await rufe(c, 'stille');
  assert.equal(r.fehler, false);
  assert.equal(r.j.schwarm_gestoppt, undefined);
  assert.ok(gesehen.some((g) => g.pfad === '/strudel' && g.koerper.text === 'silence'), 'silence was sent');
});

test('stille without a running swarm does not claim to have stopped one', async (t) => {
  const { c } = await aufbau(t, STILLE([200, { ok: true, gestoppt: false }]));
  const r = await rufe(c, 'stille');
  assert.equal(r.j.schwarm_gestoppt, undefined);
});

test('slice B fields: tonart, tonweite, tonvorrat and setze tonweite are posted as they are, tonart_ungueltig comes back', async (t) => {
  const { c, gesehen } = await aufbau(t, (m, u, k) => (k && k.tonart === 'F-moll' ? [400, { fehler: 'tonart_ungueltig', text: 'write "F:minor"' }] : [200, LAGE]));
  const start = { aktion: 'start', fuehrer: 1, tonart: 'F:minor', stimmen: [
    { name: 'melodie', strom: 10, heim: 'x.x.x.x.x.x.x.x.', toene: ['f3', 'ab3', 'c4', 'ab3', 'f3', 'ab3', 'c4', 'eb4'], unruhe: 0, tonweite: 3 },
    { name: 'bass', strom: 9, heim: '..x...x..x....x.', note: 'f1', meidet_fuehrer: true, tonweite: 2, tonvorrat: [-3, -1, 0, 2, 4] }] };
  assert.equal((await rufe(c, 'schwarm', start)).fehler, false);
  assert.equal((await rufe(c, 'schwarm', { aktion: 'setze', stimme: 'melodie', tonweite: 2 })).fehler, false);
  assert.deepEqual(gesehen.map((g) => g.koerper), [start, { aktion: 'setze', stimme: 'melodie', tonweite: 2 }]);
  const r = await rufe(c, 'schwarm', { ...start, tonart: 'F-moll' });
  assert.equal(r.fehler, true);
  assert.equal(r.j.fehler, 'tonart_ungueltig');
  const w = (await c.listTools()).tools.find((x) => x.name === 'schwarm');
  assert.match(voll(w), /tonart_ungueltig/);
  assert.equal(w.inputSchema.properties.stimmen.items.properties.tonweite.maximum, 7);
});
