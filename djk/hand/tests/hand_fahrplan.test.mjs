// The hand tool `fahrplan` (the visible plan) and the plan halt in `stille`, against a stub page server over stdio.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');

async function aufbau(t, antworten) {
  const gesehen = [];
  const s = http.createServer((q, a) => {
    let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => {
      const koerper = b ? JSON.parse(b) : null;
      gesehen.push({ methode: q.method, pfad: q.url, koerper });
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
const rufe = async (c, args, name = 'fahrplan') => { const r = await c.callTool({ name, arguments: args }); return { fehler: r.isError === true, j: JSON.parse(r.content[0].text) }; };
const lage = (mehr = {}) => ({ zustand: 'laeuft', halt_grund: null, offen: 3, offen_takte: 48, ereignis_nr: 4, ereignisse: [], voraus: [], ...mehr });

test('dazu, weg, los, halt and leer post their body; lies reads', async (t) => {
  const { c, gesehen } = await aufbau(t, () => [200, lage()]);
  const rufe1 = [{ aktion: 'dazu', eintraege: [{ text: 'open the hats', takte: 16, energie: 2, spur: 'hats' }] }, { aktion: 'weg', nr: 3 }, { aktion: 'los' }, { aktion: 'halt' }, { aktion: 'leer' }];
  for (const a of rufe1) assert.equal((await rufe(c, a)).fehler, false);
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper]), rufe1.map((a) => ['POST', '/fahrplan', a]));
  gesehen.length = 0;
  await rufe(c, { aktion: 'lies', seit: 4, alle: true });
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad]), [['GET', '/fahrplan?seit=4&alle=1']]);
});

test('warte comes back with the NOT, with a queue running low, with a halt, or after its time', async (t) => {
  let n = 0, antwort = () => lage();
  const { c, gesehen } = await aufbau(t, () => [200, antwort(++n)]);
  antwort = (i) => (i < 2 ? lage() : lage({ ereignis_nr: 5, ereignisse: [{ n: 5, art: 'not', nr: 2, text: 'bring the bass' }] }));
  let r = await rufe(c, { aktion: 'warte', seit: 4, sek: 20 });
  assert.deepEqual([r.j.grund, r.j.ereignisse[0].text], ['ereignis', 'bring the bass']);
  assert.ok(gesehen.every((g) => g.methode === 'GET' && g.pfad === '/fahrplan?seit=4'));
  antwort = () => lage({ offen: 1 });
  assert.equal((await rufe(c, { aktion: 'warte', seit: 4, sek: 20 })).j.grund, 'wenig');
  antwort = () => lage({ zustand: 'gehalten', halt_grund: 'stopp_cypher' });
  assert.equal((await rufe(c, { aktion: 'warte', seit: 4, sek: 20 })).j.grund, 'gehalten');
  antwort = () => lage();
  assert.equal((await rufe(c, { aktion: 'warte', seit: 4, sek: 1 })).j.grund, 'zeit');
});

test('stille halts the plan before it silences anything', async (t) => {
  const { c, gesehen } = await aufbau(t, (m, u) => [200, u === '/lage' ? { regler: {}, decks: [], loops: [] } : { ok: true }]);
  await c.callTool({ name: 'stille', arguments: {} });
  const i = gesehen.findIndex((g) => g.methode === 'POST' && g.pfad === '/fahrplan');
  assert.ok(i >= 0, JSON.stringify(gesehen.map((g) => g.pfad)));
  assert.deepEqual(gesehen[i].koerper, { aktion: 'halt', grund: 'stille' });
  assert.ok(gesehen.findIndex((g) => g.pfad === '/verhalten') > i);
});
