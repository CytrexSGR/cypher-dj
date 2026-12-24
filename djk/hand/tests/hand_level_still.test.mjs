// W26 N3: `pegel {nur_hoerbar: true}` in a silent studio says so (still, kanaele_gesamt, text) and tells a dead level route from a silent studio. Fake page server.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { voll } from './support/proj_change_full.mjs';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');

async function verbinde(t, pegel, code = 200) {
  const s = http.createServer((q, a) => {
    q.resume();
    a.writeHead(q.url.startsWith('/pegel') ? code : 200, { 'content-type': 'application/json' });
    a.end(JSON.stringify(q.url.startsWith('/pegel') ? pegel : { ok: true }));
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.close(); });
  return c;
}
const rufe = async (c, name, args = {}) => JSON.parse((await c.callTool({ name, arguments: args })).content[0].text);
const still = (n) => ({ sek: 3, kanaele: Object.fromEntries(Array.from({ length: n }, (_, i) => [i === 0 ? 'master' : `strom/${i}`, { n: 9, max_db: -200, median_db: null }])) });

test('nur_hoerbar in a silent studio: still true, the channel count and a text that says the studio runs', async (t) => {
  const c = await verbinde(t, still(5));
  const j = await rufe(c, 'pegel', { nur_hoerbar: true });
  assert.deepEqual(j.kanaele, {});
  assert.equal(j.still, true);
  assert.equal(j.kanaele_gesamt, 5);
  assert.equal(j.text, 'all 5 channels are silent: the studio runs, nothing plays');
});

test('nur_hoerbar with something audible: no still, no text, the count is still given when channels were dropped', async (t) => {
  const p = still(3);
  p.kanaele.master = { n: 9, max_db: -12, median_db: -14 };
  const j = await rufe(await verbinde(t, p), 'pegel', { nur_hoerbar: true });
  assert.deepEqual(Object.keys(j.kanaele), ['master']);
  assert.ok(!('still' in j) && !('text' in j));
  assert.equal(j.kanaele_gesamt, 3);
});

test('without nur_hoerbar the answer stays as the page server gave it', async (t) => {
  const j = await rufe(await verbinde(t, still(2)), 'pegel');
  assert.ok(!('still' in j) && !('kanaele_gesamt' in j) && !('text' in j));
  assert.equal(Object.keys(j.kanaele).length, 2);
});

test('nur_hoerbar when the level route has no channel at all: a different text, no still', async (t) => {
  const j = await rufe(await verbinde(t, { sek: 3, kanaele: {} }), 'pegel', { nur_hoerbar: true });
  assert.deepEqual(j.kanaele, {});
  assert.ok(!('still' in j), 'a route without data does not say the studio is silent');
  assert.equal(j.keine_daten, true);
  assert.equal(j.kanaele_gesamt, 0);
  assert.match(j.text, /no channel has reported a level in the last 3 s/);
  assert.match(j.text, /not a silent studio/);
  assert.match(j.text, /lage/);
});

test('the tool text names still and kanaele_gesamt', async (t) => {
  const c = await verbinde(t, still(1));
  const w = (await c.listTools()).tools.find((x) => x.name === 'pegel');
  assert.ok(voll(w).includes('still') && voll(w).includes('kanaele_gesamt') && voll(w).includes('graph_late_blocks'));
});

test('a stream whose graph was not computed in time is named in words, also in a silent studio; nothing is said without', async (t) => {
  const p = still(3);
  p.kanaele['strom/1'].graph_late_blocks = 12;
  const c = await verbinde(t, p);
  const j = await rufe(c, 'pegel');
  assert.match(j.text, /graph overload: strom\/1 was silent for 12 audio blocks in the last 3 s/);
  assert.ok(!j.text.includes('strom/2'));
  const nur = await rufe(c, 'pegel', { nur_hoerbar: true });
  assert.equal(nur.still, true);
  assert.match(nur.text, /all 3 channels are silent.*graph overload: strom\/1/);
});
