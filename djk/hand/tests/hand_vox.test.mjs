// Plan P3-vox task 2: the hand tool `vox` (transkript, regionen, woerter, loop). A stub page records every request; the tool answers the compact text of the route and refuses bad input locally.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { voll } from './support/proj_change_full.mjs';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');

async function verbinde(t, antwort = () => [200, { ok: true }]) {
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
const vox = (c, args) => c.callTool({ name: 'vox', arguments: args });
const text = (r) => r.content[0].text;

test('vox schema: aktion enum of four, takes with region/von_s/bis_s/takt/dehnen, beats enum', async (t) => {
  const { c } = await verbinde(t);
  const x = (await c.listTools()).tools.find((y) => y.name === 'vox');
  assert.ok(x, 'tool vox is listed');
  const p = x.inputSchema.properties;
  assert.deepEqual(p.aktion.enum, ['transkript', 'regionen', 'woerter', 'loop']);
  assert.deepEqual(p.beats.enum, [4, 8, 16, 32]);
  assert.deepEqual(p.schneiden.enum, ['wort', 'pause', 'raster']);
  assert.deepEqual(Object.keys(p.takes.items.properties).sort(), ['bis_s', 'dehnen', 'region', 'takt', 'von_s']);
  assert.deepEqual(x.inputSchema.required, ['aktion']);
  assert.match(voll(x), /transkript_fehlt/);
});

test('vox transkript: POST /vox/transkript, the answer is the compact text of the route', async (t) => {
  const kopf = 'vocals.wav 360 s · en 0.97 · 214 words (6 doubtful) · 31 regions · large-v3 21 s · cache no';
  const { c, gesehen } = await verbinde(t, () => [200, { sha: 'ab'.repeat(32), woerter: 214, text: `${kopf}\n#0  0.45-1.45  1.00s  -14dB  "hold me?"` }]);
  const r = await vox(c, { aktion: 'transkript', pfad: '/mnt/x/vocals.wav', sprache: 'en', neu: true });
  assert.ok(!r.isError);
  assert.equal(text(r), `${kopf}\n#0  0.45-1.45  1.00s  -14dB  "hold me?"`);
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper]), [['POST', '/vox/transkript', { pfad: '/mnt/x/vocals.wav', sprache: 'en', neu: true }]]);
});

test('vox regionen and woerter: GET with the query, by pfad or sha', async (t) => {
  const { c, gesehen } = await verbinde(t, (m, u) => [200, { text: u.startsWith('/vox/woerter') ? '91.45-91.80  hold  0.99' : '#7  91.45-96.70  5.25s  -14dB  "hold me through the night"' }]);
  let r = await vox(c, { aktion: 'regionen', pfad: '/mnt/x/v.wav', suche: 'hold me', max: 5, von_s: 90, bis_s: 100 });
  assert.equal(text(r), '#7  91.45-96.70  5.25s  -14dB  "hold me through the night"');
  r = await vox(c, { aktion: 'woerter', sha: 'ab'.repeat(32), von_s: 91, bis_s: 92 });
  assert.equal(text(r), '91.45-91.80  hold  0.99');
  assert.deepEqual(gesehen.map((g) => g.pfad), [
    '/vox/regionen?pfad=%2Fmnt%2Fx%2Fv.wav&von_s=90&bis_s=100&suche=hold%20me&max=5',
    `/vox/woerter?sha=${'ab'.repeat(32)}&von_s=91&bis_s=92`]);
});

test('vox loop: the takes go to POST /vox/loop unchanged, the answer is the route text', async (t) => {
  const { c, gesehen } = await verbinde(t, () => [200, { loop: 'hold1', text: 'loop hold1 · 16 beats · 2 takes · 5 words' }]);
  const takes = [{ region: 3, takt: 1 }, { von_s: 10, bis_s: 11.5, takt: 3, dehnen: 1.2 }];
  const r = await vox(c, { aktion: 'loop', pfad: '/mnt/x/v.wav', name: 'hold1', beats: 16, takes, spitze_db: -6, schneiden: 'wort' });
  assert.equal(text(r), 'loop hold1 · 16 beats · 2 takes · 5 words');
  assert.deepEqual(gesehen[0].koerper, { pfad: '/mnt/x/v.wav', name: 'hold1', beats: 16, takes, spitze_db: -6, schneiden: 'wort' });
});

test('vox refusals of the server come as tool errors with the reason', async (t) => {
  const { c } = await verbinde(t, () => [404, { fehler: 'transkript_fehlt', text: 'there is no transcript for this file yet: run vox transkript on it first' }]);
  const r = await vox(c, { aktion: 'regionen', pfad: '/mnt/x/v.wav' });
  assert.equal(r.isError, true);
  assert.equal(JSON.parse(text(r)).fehler, 'transkript_fehlt');
});

test('vox local refusals: nothing is sent', async (t) => {
  const { c, gesehen } = await verbinde(t);
  const g = { aktion: 'loop', pfad: '/mnt/x/v.wav', name: 'a', beats: 8, takes: [{ region: 0, takt: 1 }] };
  const schlecht = [
    { aktion: 'transkript' }, { aktion: 'transkript', pfad: '' }, { aktion: 'transkript', pfad: '/x.wav', neu: 'ja' },
    { aktion: 'regionen' }, { aktion: 'regionen', pfad: '/x.wav', von_s: 1 }, { aktion: 'regionen', pfad: '/x.wav', max: 0 },
    { aktion: 'woerter', pfad: '/x.wav', von_s: 1 }, { aktion: 'woerter', pfad: '/x.wav', von_s: 5, bis_s: 4 }, { aktion: 'woerter', pfad: '/x.wav', von_s: 0, bis_s: 121 },
    { ...g, name: 'Gross' }, { ...g, beats: 12 }, { ...g, takes: [] }, { ...g, takes: [{ region: 0, takt: 3 }] }, { ...g, takes: [{ takt: 1 }] },
    { ...g, takes: [{ region: 0, von_s: 1, bis_s: 2, takt: 1 }] }, { ...g, takes: [{ von_s: 2, bis_s: 1, takt: 1 }] }, { ...g, takes: [{ region: 0, takt: 1, dehnen: 3 }] },
    { ...g, spitze_db: 3 }, { ...g, schneiden: 'nix' },
  ];
  for (const a of schlecht) {
    const r = await vox(c, a);
    assert.equal(r.isError, true, JSON.stringify(a));
    assert.equal(JSON.parse(text(r)).fehler, 'argument_ungueltig', JSON.stringify(a));
  }
  assert.equal(gesehen.length, 0, 'no request left the tool');
});
