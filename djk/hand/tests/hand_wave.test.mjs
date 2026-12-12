// The hand tool `wave`, the extended actions (markers, slices, stutter, kit by `schnitt`) and the sampler option `transkript`. A stub page records every request.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { werkzeugVoll } from './support/proj_change_full.mjs';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');
async function verbinde(t, antwort = () => [200, { ok: true, text: 'fine' }]) {
  const gesehen = [];
  const s = http.createServer((q, a) => {
    let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => {
      gesehen.push({ methode: q.method, pfad: q.url, koerper: b ? JSON.parse(b) : null });
      const [code, j] = antwort(q.method, q.url);
      a.writeHead(code, { 'content-type': 'application/json' }); a.end(JSON.stringify(j));
    });
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.close(); });
  return { c, gesehen };
}
const wave = (c, args) => c.callTool({ name: 'wave', arguments: args });

test('wave schema names the new actions and fields', async (t) => {
  const { c } = await verbinde(t);
  const x = (await c.listTools()).tools.find((y) => y.name === 'wave');
  assert.deepEqual(x.inputSchema.properties.aktion.enum, ['lies', 'anwenden', 'bereich_clip', 'bereich_kit', 'marker', 'scheiben', 'stotter', 'batch', 'batch_stand']);
  assert.deepEqual(x.inputSchema.properties.schnitt.properties.art.enum, ['wort', 'silbe', 'anschlag', 'pause', 'hand', 'raster']);
  assert.match(werkzeugVoll('wave', x.description), /WITHOUT a transcript/);
});

test('wave marker goes to POST /wave/marker with the settings and nothing else', async (t) => {
  const { c, gesehen } = await verbinde(t);
  const r = await wave(c, { aktion: 'marker', quelle: { pfad: '/home/x/a.wav' }, arten: ['wort', 'pause'], pause_ms: 200, schwelle_db: -35, transkript: 'auto' });
  assert.ok(!r.isError, JSON.stringify(r.content));
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad]), [['POST', '/wave/marker']]);
  assert.deepEqual(gesehen[0].koerper, { quelle: { pfad: '/home/x/a.wav' }, arten: ['wort', 'pause'], pause_ms: 200, schwelle_db: -35, transkript: 'auto' });
});

test('wave marker, scheiben and stotter refuse a bad request locally', async (t) => {
  const { c, gesehen } = await verbinde(t);
  for (const a of [{ aktion: 'marker' }, { aktion: 'marker', quelle: { sha: 'a' }, arten: ['quatsch'] }, { aktion: 'marker', quelle: { sha: 'a' }, transkript: 'vielleicht' },
    { aktion: 'scheiben', frames: 100, art: 'wort' }, { aktion: 'scheiben', art: 'raster' }, { aktion: 'stotter', clip_id: 'c' }, { aktion: 'stotter', rev: 1, clip_id: 'c', notenwert: '1/7' },
    { aktion: 'bereich_kit', quelle: { sha: 'a' }, neu: 'k' }, { aktion: 'bereich_kit', quelle: { sha: 'a' }, neu: 'k', schnitt: { art: 'wort' }, scheiben: [{ von: 0, bis: 10 }] },
    { aktion: 'bereich_kit', quelle: { sha: 'a' }, neu: 'k', schnitt: { art: 'quatsch' } }]) {
    const r = await wave(c, a);
    assert.equal(r.isError, true, JSON.stringify(a));
  }
  assert.equal(gesehen.length, 0, 'no request was sent');
});

test('wave bereich_kit with schnitt, scheiben and stotter reach their routes', async (t) => {
  const { c, gesehen } = await verbinde(t);
  assert.ok(!(await wave(c, { aktion: 'bereich_kit', quelle: { pfad: '/home/x/a.wav' }, neu: 'rede', schnitt: { art: 'wort' } })).isError);
  assert.ok(!(await wave(c, { aktion: 'scheiben', frames: 1000, art: 'raster', raster: 4 })).isError);
  assert.ok(!(await wave(c, { aktion: 'stotter', rev: 3, clip_id: 'c1', wiederholungen: 6, notenwert: '1/32', start_beat: 8 })).isError);
  assert.deepEqual(gesehen.map((g) => g.pfad), ['/wave/bereich_kit', '/wave/scheiben', '/wave/stotter']);
  assert.deepEqual(gesehen[0].koerper, { quelle: { pfad: '/home/x/a.wav' }, schnitt: { art: 'wort' }, neu: 'rede' });
  assert.deepEqual(gesehen[2].koerper, { rev: 3, clip_id: 'c1', wiederholungen: 6, notenwert: '1/32', start_beat: 8 });
});

test('sampler neu with methode wort passes transkript; it is refused for other methods', async (t) => {
  const { c, gesehen } = await verbinde(t);
  const ok = await c.callTool({ name: 'sampler', arguments: { aktion: 'neu', quelle: { art: 'pfad', ref: '/home/x/a.wav' }, methode: 'wort', transkript: 'nein' } });
  assert.ok(!ok.isError, JSON.stringify(ok.content));
  assert.equal(gesehen[0].koerper.transkript, 'nein');
  const falsch = await c.callTool({ name: 'sampler', arguments: { aktion: 'neu', quelle: { art: 'pfad', ref: '/home/x/a.wav' }, methode: 'pause', transkript: 'auto' } });
  assert.equal(falsch.isError, true);
  assert.equal(gesehen.length, 1);
});
