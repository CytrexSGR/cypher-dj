// W26 N5: the hand tools spur and bogen take ab "phrase+1" and say what the symbolic anchors are. W26 N4: the bogen text names pegelziele.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');

test('spur and bogen: ab takes takt, phrase, phrase+1 and nach:<name>, and the text names the symbolic anchors', async (t) => {
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', 'http://127.0.0.1:1'] }));
  t.after(() => c.close());
  const werkzeuge = (await c.listTools()).tools;
  for (const name of ['spur', 'bogen']) {
    const w = werkzeuge.find((x) => x.name === name);
    const re = new RegExp(w.inputSchema.properties.ab.pattern);
    for (const ok of ['takt', 'phrase', 'phrase+1', 'nach:intro']) assert.match(ok, re, `${name} ${ok}`);
    for (const nein of ['phrase+2', 'nach:', 'nach:Ab c']) assert.doesNotMatch(nein, re, `${name} ${nein}`);
    assert.match(w.description, /nach:<name>/, name);
    assert.match(w.description, /phrase\+1/, name);
    assert.match(w.description, /anker_vorbei/, name);
  }
  assert.match(werkzeuge.find((x) => x.name === 'bogen').description, /pegelziele/);
});
