// Graph names in the hand: a tool takes the title a person reads ("Tape Dub", any case) where it takes a graph id, an unknown or ambiguous name is refused
// with the three nearest names, and an answer that names a graph shows the title beside the id.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { listeGraphen } from '../../ui/graphs.ts';
import { stockFolder } from '../../ui/tests/support/stock_graphs.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { resolveName, resolveArgs, withTitles, hasGraphArgs } from '../hand_graph_names.ts';
import { graphenForm } from '../hand_graphs_knoepfe.ts';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');
const LIST = [
  { name: 'fx-tape-dub', titel: 'Tape Dub', art: 'effekt' },
  { name: 'fx-space', titel: 'Cypher Space', art: 'effekt' },
  { name: 'space-raum', titel: 'Cypher Space Room', art: 'effekt' },
  { name: 'bass-wobble', titel: 'Saw Wobble Bass', art: 'instrument' },
  { name: 'bass-sub', titel: 'bass-sub', art: 'instrument' },   // a graph the user saved: its name is its title
];

test('an id stays, a title and a short title in any case give the id, an empty name stays', () => {
  for (const [given, id] of [['fx-tape-dub', 'fx-tape-dub'], ['Tape Dub', 'fx-tape-dub'], ['tape dub', 'fx-tape-dub'], ['  TAPE DUB ', 'fx-tape-dub'],
    ['Cypher Space', 'fx-space'], ['space', 'fx-space'], ['Space Room', 'space-raum'], ['BASS-SUB', 'bass-sub'], ['', '']]) {
    assert.deepEqual(resolveName(LIST, given), { name: id }, given);
  }
});

test('an unknown name is refused with the three nearest names', () => {
  const r = resolveName(LIST, 'Tape Dup');
  assert.equal(r.refusal.fehler, 'graph_unbekannt');
  assert.match(r.refusal.text, /^no graph named Tape Dup; nearest: Tape Dub \(fx-tape-dub\), /);
  assert.equal(r.refusal.nearest.length, 3);
});

test('"sync lead" means the visible lead, not the hidden older graph lead', () => {
  const folder = stockFolder('hand-leads-');
  try {
    const list = listeGraphen(folder, { ordner: path.join(folder, 'no-sampler-store') }).graphen;
    for (const said of ['Sync Lead', 'sync lead']) assert.deepEqual(resolveName(list, said), { name: 'lead-sync' }, said);
    assert.deepEqual(resolveName(list, 'Classic Sync Lead'), { name: 'lead' });
  } finally { fs.rmSync(folder, { recursive: true, force: true }); }
});

test('a name two graphs answer to is refused', () => {
  const r = resolveName([...LIST, { name: 'tape dub', titel: 'tape dub' }], 'TAPE DUB');
  assert.equal(r.refusal.fehler, 'graph_mehrdeutig');
  assert.match(r.refusal.text, /Tape Dub \(fx-tape-dub\)/);
});

test('arguments: graph fields anywhere, bk: strings and the name of the graph tools; other fields stay', () => {
  const given = { kanal: 'fx/3', name: 'Tape Dub' };
  assert.equal(hasGraphArgs('graph', given), true);
  assert.deepEqual(resolveArgs('graph', given, LIST), { args: { kanal: 'fx/3', name: 'fx-tape-dub' } });
  assert.deepEqual(resolveArgs('proj_aendern', { name: 'Tape Dub', befehle: [{ befehl: 'insert_setzen', graph: 'tape dub' }, { geraet: { graph: 'Saw Wobble Bass' } }] }, LIST),
    { args: { name: 'Tape Dub', befehle: [{ befehl: 'insert_setzen', graph: 'fx-tape-dub' }, { geraet: { graph: 'bass-wobble' } }] } });
  assert.deepEqual(resolveArgs('jam', { instrument: 'bk:Saw Wobble Bass', text: 'bk:Tape Dub is loud' }, LIST), { args: { instrument: 'bk:bass-wobble', text: 'bk:Tape Dub is loud' } });
  assert.equal(hasGraphArgs('regler', { pfad: 'fx/3/bk/1', nach: 0.5 }), false);
  assert.equal(hasGraphArgs('graph', { kanal: 'fx/3', name: '' }), false);
  assert.equal(resolveArgs('loopdeck', { graph: 'gibt es nicht' }, LIST).refusal.fehler, 'graph_unbekannt');
  assert.deepEqual(resolveArgs('graph', given, []), { args: given }, 'no list: the page server answers for itself');
});

test('answers: the title stands beside the id', () => {
  const j = { kanal: 'fx/3', name: 'fx-tape-dub', plaetze: [{ id: 'fx/3', graph: 'fx-tape-dub' }, { id: 'fx/4', graph: null }, { id: 'master', graph: 'bass-sub' }], belegt: { 'fx/3': 'fx-tape-dub' } };
  assert.deepEqual(withTitles('graph', j, LIST), { kanal: 'fx/3', name: 'fx-tape-dub', titel: 'Tape Dub',
    plaetze: [{ id: 'fx/3', graph: 'fx-tape-dub', graph_titel: 'Tape Dub' }, { id: 'fx/4', graph: null }, { id: 'master', graph: 'bass-sub' }],
    belegt: { 'fx/3': 'fx-tape-dub' }, belegt_titel: { 'fx/3': 'Tape Dub' } });
});

test('graphen: the short list shows the title, the search and the name lookup find it', () => {
  const r = { code: 200, j: { graphen: LIST } };
  assert.equal(graphenForm(r, {}).j.graphen[0].titel, 'Tape Dub');
  assert.deepEqual(graphenForm(r, { text: 'space room' }).j.graphen.map((g) => g.name), ['fx-space', 'space-raum']);   // the card of fx-space names rooms too
  assert.equal(graphenForm(r, { name: 'Tape Dub' }).j.graphen[0].name, 'fx-tape-dub');
  const nicht = graphenForm(r, { name: 'Tape Dup' });
  assert.equal(nicht.code, 404); assert.match(nicht.j.text, /nearest: Tape Dub \(fx-tape-dub\)/);
});

test('hand: graph takes a title and answers with it; an unknown name never reaches the page server', async (t) => {
  const posted = [];
  const s = http.createServer((q, a) => {
    let body = '';
    q.on('data', (b) => { body += b; });
    q.on('end', () => {
      if (q.method === 'POST') posted.push([q.url, JSON.parse(body)]);
      a.writeHead(200, { 'content-type': 'application/json' });
      a.end(JSON.stringify(q.method === 'POST' ? { ok: true, kanal: 'fx/3', name: JSON.parse(body).name } : { graphen: LIST, geladen: {} }));
    });
  });
  await new Promise((done) => s.listen(0, '127.0.0.1', done));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.close(); });
  const ok = JSON.parse((await c.callTool({ name: 'graph', arguments: { kanal: 'fx/3', name: 'tape dub' } })).content[0].text);
  assert.deepEqual(posted, [['/graph', { kanal: 'fx/3', name: 'fx-tape-dub' }]]);
  assert.equal(ok.name, 'fx-tape-dub'); assert.equal(ok.titel, 'Tape Dub');
  const no = await c.callTool({ name: 'graph', arguments: { kanal: 'fx/3', name: 'Tape Dup' } });
  assert.equal(no.isError, true); assert.match(no.content[0].text, /nearest: Tape Dub/); assert.equal(posted.length, 1);
});
