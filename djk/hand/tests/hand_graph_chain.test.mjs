// Effect chains in the hand: the tool `graph` takes the slot names and order, on and mix; `graph_plaetze` shows the chains and leaves out the empty
// further slots. A stub page records every request.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { voll } from './support/proj_change_full.mjs';
import { CHAIN_SLOT_NAMES } from '../../ui/chain.ts';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');
const KETTE = { ok: true, strip: 'deck/1', order: [2, 1, 3, 4], latency: 0, latency_max: 128, slots: [] };

async function verbinde(t, antwort) {
  const gesehen = [];
  const s = http.createServer((q, a) => {
    let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => {
      const koerper = b ? JSON.parse(b) : null;
      gesehen.push({ methode: q.method, pfad: q.url, koerper });
      const [code, j] = antwort?.(q.url, koerper) ?? (q.url === '/graph/chain' ? [200, KETTE] : [200, { ok: true, kanal: koerper?.kanal, name: koerper?.name, quittung: { status: 3, grund: '' } }]);
      a.writeHead(code, { 'content-type': 'application/json' }); a.end(JSON.stringify(j));
    });
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.close(); });
  const posts = () => gesehen.filter((g) => g.methode === 'POST' && g.pfad.startsWith('/graph')).map((g) => [g.pfad, g.koerper]);
  const rufe = async (name, args) => {
    const r = await c.callTool({ name, arguments: args });
    return { fehler: Boolean(r.isError), j: JSON.parse(r.content[0].text) };
  };
  return { c, gesehen, posts, rufe };
}

test('graph takes every chain slot name and order, on, mix; only the channel is required', async (t) => {
  const { c } = await verbinde(t);
  const w = (await c.listTools()).tools.find((x) => x.name === 'graph');
  for (const slot of CHAIN_SLOT_NAMES) assert.ok(w.inputSchema.properties.kanal.enum.includes(slot), slot);
  assert.deepEqual(w.inputSchema.required, ['kanal']);
  assert.deepEqual([w.inputSchema.properties.on.type, w.inputSchema.properties.mix.type, w.inputSchema.properties.order.type], ['boolean', 'number', 'array']);
  assert.match(w.description, /dub chain/i);
  assert.match(w.description, /deck\/1\.2/);
  assert.match(voll(w), /order/);
});

test('graph loads into a slot and then sets mix of that slot; order alone and on alone send no load', async (t) => {
  const { posts, rufe } = await verbinde(t);
  const a = await rufe('graph', { kanal: 'deck/1.2', name: 'fx-bandecho', mix: 0.5 });
  assert.equal(a.fehler, false, JSON.stringify(a.j));
  assert.deepEqual(a.j.chain.order, [2, 1, 3, 4]);
  await rufe('graph', { kanal: 'deck/1', order: [2, 1, 3, 4] });
  await rufe('graph', { kanal: 'deck/1', on: false });
  await rufe('graph', { kanal: 'deck/1.3', on: true });
  assert.deepEqual(posts(), [
    ['/graph', { kanal: 'deck/1.2', name: 'fx-bandecho' }],
    ['/graph/chain', { channel: 'deck/1', slot: 2, mix: 0.5 }],
    ['/graph/chain', { channel: 'deck/1', order: [2, 1, 3, 4] }],
    ['/graph/chain', { channel: 'deck/1', slot: 1, on: false }],
    ['/graph/chain', { channel: 'deck/1', slot: 3, on: true }],
  ]);
});

test('graph refuses order, on and mix on a stream channel and a call without anything to do; nothing is sent', async (t) => {
  const { posts, rufe } = await verbinde(t);
  for (const args of [{ kanal: 'erz/2', on: false }, { kanal: 'erz/2', name: 'x', mix: 0.5 }, { kanal: 'deck/1' }]) {
    const r = await rufe('graph', args);
    assert.deepEqual([r.fehler, r.j.fehler], [true, 'argument_ungueltig'], JSON.stringify([args, r.j]));
  }
  const one = await rufe('graph', { kanal: 'deck/2.1', on: false });
  assert.match(one.j.text, /slot 1 is the strip name itself \(kanal "deck\/2"\)/);
  assert.deepEqual(posts(), []);
});

test('graph: a refused load sends no chain call; a load without an answer yet says that order, on and mix were not sent', async (t) => {
  let status = { status: 6, grund: 'pruefung' };
  const { posts, rufe } = await verbinde(t, (u, k) => (u === '/graph' ? [200, { ok: true, kanal: k.kanal, name: k.name, quittung: status }] : null));
  const nein = await rufe('graph', { kanal: 'deck/1', name: 'x', on: false });
  assert.equal(nein.fehler, true);
  status = null;
  const offen = await rufe('graph', { kanal: 'deck/1', name: 'x', on: false });
  assert.equal(offen.fehler, false, JSON.stringify(offen.j));
  assert.match(offen.j.chain_not_sent, /still loading/);
  assert.deepEqual(posts().map(([p]) => p), ['/graph', '/graph']);
});

test('graph: a refused chain call after a load says what is loaded and keeps the reason', async (t) => {
  const { rufe } = await verbinde(t, (u) => (u === '/graph/chain' ? [409, { fehler: 'ki_gestoppt' }] : null));
  const r = await rufe('graph', { kanal: 'deck/1', name: 'x', on: false });
  assert.deepEqual([r.fehler, r.j.fehler], [true, 'ki_gestoppt']);
  assert.match(r.j.text, /x is on deck\/1/);
});

test('graph_plaetze leaves out the empty further slots and hands the chains on', async (t) => {
  const platz = (id, slot, graph) => ({ id, ebene: 'pult', graph, ...(slot ? { strip: 'deck/1', slot } : {}) });
  const plaetze = [platz('deck/1', 1, null), platz('master', 1, null), platz('deck/1.2', 2, 'fx-bandecho'), platz('deck/1.3', 3, null)];
  const { c, rufe } = await verbinde(t, () => [200, { plaetze, chains: [KETTE] }]);
  const r = await rufe('graph_plaetze', {});
  assert.deepEqual(r.j.plaetze.map((p) => p.id), ['deck/1', 'master', 'deck/1.2']);
  assert.deepEqual(r.j.chains, [KETTE]);
  // the state of the rows is at the front: behind fifty thousand characters of knobs nobody finds which effect is off
  assert.equal(Object.keys(r.j)[0], 'chains');
  const state = await rufe('graph', { kanal: 'deck/1' });
  assert.match(state.j.text, /graph_plaetze/, 'a call that only asks is told where the state of a chain is read');
  const d = (await c.listTools()).tools.find((x) => x.name === 'graph_plaetze').description;
  for (const wort of ['chains', 'order', 'on', 'mix', 'asleep', 'cost', '<strip>.<n>']) assert.ok(d.includes(wort), `description names ${wort}`);
});
