// W26 N2: `regler` with an immediate RAISE of a stream or container fader reads pegel once and says when that channel is now the loudest by 3 dB or more.
// Fake page server: /lage (old value, clock), /proj/aktuell (stream -> track), POST /regler, /pegel (counted).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { voll } from './support/proj_change_full.mjs';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');
const kanal = (db) => ({ n: 9, max_db: db, median_db: db });

async function verbinde(t, o = {}) {
  const z = { pegelLesungen: 0, regler: [], pegelCode: 200, ...o };
  const lage = z.lage ?? { uhr: { beat: 100, bpm: 240 }, regler: { 'erz/3/fader': -20, 'pad/1/fader': -12 } };
  const s = http.createServer((q, a) => {
    q.resume();
    const ende = (code, j) => { a.writeHead(code, { 'content-type': 'application/json' }); a.end(JSON.stringify(j)); };
    if (q.url.startsWith('/lage')) return ende(200, lage);
    if (q.url.startsWith('/proj/aktuell')) return ende(200, { projekt: { spuren: z.spuren ?? [{ art: 'strom', strom: 3, nr: 12, id: 'a' }, { art: 'strom', strom: 5, nr: 14, id: 'b' }] } });
    if (q.url.startsWith('/pegel')) { z.pegelLesungen++; return ende(z.pegelCode, z.pegelCode === 200 ? { sek: 1, kanaele: z.pegel } : { fehler: 'kaputt' }); }
    if (q.url.startsWith('/regler')) return ende(200, { ok: true, felder: { ab_beat: 101 }, quittung: { status: 3 }, ...(z.serverHinweise ? { hinweise: z.serverHinweise } : {}) });
    return ende(200, { ok: true });
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.close(); });
  return { c, z };
}
const rufe = async (c, args) => JSON.parse((await c.callTool({ name: 'regler', arguments: args })).content[0].text);

test('a raise that makes the stream the loudest by 3 dB or more: a hint with the level and the margin', async (t) => {
  const { c, z } = await verbinde(t, { pegel: { master: kanal(-6), 'spur/12': kanal(-9), 'spur/14': kanal(-14), 'strom/3': kanal(-3), 'pad/1': kanal(-30) } });
  const j = await rufe(c, { pfad: 'erz/3/fader', nach: -6 });
  assert.equal(j.ok, true);
  assert.equal(z.pegelLesungen, 1);
  assert.equal(j.hinweise.length, 1);
  assert.match(j.hinweise[0], /stream 3 is now the loudest channel at -9 dB, 5 dB above the next \(spur\/14 at -14 dB\)/);
  assert.match(j.hinweise[0], /more/);
});

test('less than 3 dB above the next channel: no hint, but the level was read', async (t) => {
  const { c, z } = await verbinde(t, { pegel: { 'spur/12': kanal(-9), 'spur/14': kanal(-11) } });
  const j = await rufe(c, { pfad: 'erz/3/fader', nach: -6 });
  assert.ok(!('hinweise' in j));
  assert.equal(z.pegelLesungen, 1);
});

test('not the loudest at all: no hint', async (t) => {
  const { c } = await verbinde(t, { pegel: { 'spur/12': kanal(-20), 'spur/14': kanal(-8) } });
  assert.ok(!('hinweise' in await rufe(c, { pfad: 'erz/3/fader', nach: -6 })));
});

test('a lowering or an unchanged value: no extra read of the levels', async (t) => {
  const { c, z } = await verbinde(t, { pegel: { 'spur/12': kanal(-20) } });
  const j = await rufe(c, { pfad: 'erz/3/fader', nach: -30 });
  assert.equal(j.ok, true);
  assert.equal(z.pegelLesungen, 0);
  assert.ok(!('hinweise' in j));
});

test('a ramp (takte > 0): no read, no hint', async (t) => {
  const { c, z } = await verbinde(t, { pegel: { 'spur/12': kanal(-3) } });
  const j = await rufe(c, { pfad: 'erz/3/fader', nach: -6, takte: 4 });
  assert.equal(z.pegelLesungen, 0);
  assert.ok(!('hinweise' in j));
});

test('a path that is no fader (eq, send): no read', async (t) => {
  const { c, z } = await verbinde(t, { pegel: { 'spur/12': kanal(-3) } });
  await rufe(c, { pfad: 'erz/3/send/1', nach: 0.5 });
  assert.equal(z.pegelLesungen, 0);
});

test('a container fader raise: the strip channel is judged and named by its path', async (t) => {
  const { c } = await verbinde(t, { pegel: { 'pad/1': kanal(-4), 'spur/12': kanal(-12), 'master': kanal(-2) } });
  const j = await rufe(c, { pfad: 'pad/1/fader', nach: -3 });
  assert.match(j.hinweise[0], /pad\/1 is now the loudest channel at -4 dB, 8 dB above the next \(spur\/12 at -12 dB\)/);
});

test('the stream has no track in the project: no hint (the level after the fader is not measurable)', async (t) => {
  const { c, z } = await verbinde(t, { spuren: [], pegel: { 'strom/3': kanal(-3), 'spur/14': kanal(-30) } });
  const j = await rufe(c, { pfad: 'erz/3/fader', nach: -6 });
  assert.equal(j.ok, true);
  assert.equal(z.pegelLesungen, 0);
  assert.ok(!('hinweise' in j));
});

test('a failing level route does not fail the write', async (t) => {
  const { c } = await verbinde(t, { pegelCode: 500, pegel: {} });
  const j = await rufe(c, { pfad: 'erz/3/fader', nach: -6 });
  assert.equal(j.ok, true);
  assert.ok(!('hinweise' in j));
});

test('griffe: the raise inside a list gets the hint on its own entry', async (t) => {
  const { c } = await verbinde(t, { pegel: { 'spur/12': kanal(-9), 'spur/14': kanal(-14) } });
  const j = await rufe(c, { griffe: [{ pfad: 'erz/3/fader', nach: -6 }, { pfad: 'erz/5/send/1', nach: 0.2 }] });
  assert.equal(j.ok, true);
  assert.match(j.griffe[0].hinweise[0], /stream 3 is now the loudest/);
  assert.ok(!('hinweise' in j.griffe[1]));
});

test('the tool text names the hint', async (t) => {
  const { c } = await verbinde(t, { pegel: {} });
  const w = (await c.listTools()).tools.find((x) => x.name === 'regler');
  assert.match(voll(w), /loudest/);
});

// W28 B2/B3: the page server's own hints (a running arc moves the path; the highest fader of a ramp) travel on; the hint of the level read comes after them
test('server hints stay with the answer of regler and of every griff of griffe, next to the loudest-channel hint', async (t) => {
  const { c } = await verbinde(t, { serverHinweise: ['this path is moved by arc bg: its next move in 3 bars sets it to -12'], pegel: { 'spur/12': kanal(-9), 'spur/14': kanal(-14), 'strom/3': kanal(-3) } });
  const j = await rufe(c, { pfad: 'erz/3/fader', nach: -6 });
  assert.equal(j.hinweise.length, 2, JSON.stringify(j));
  assert.match(j.hinweise[0], /moved by arc bg/);
  assert.match(j.hinweise[1], /loudest channel/);
  const g = JSON.parse((await c.callTool({ name: 'regler', arguments: { griffe: [{ pfad: 'erz/3/fader', nach: -6 }, { pfad: 'erz/3/fader', nach: -6, takte: 4 }] } })).content[0].text);
  assert.match(g.griffe[0].hinweise[0], /moved by arc bg/);
  assert.match(g.griffe[0].hinweise.at(-1), /loudest channel/, JSON.stringify(g.griffe[0]));
  assert.deepEqual(g.griffe[1].hinweise, ['this path is moved by arc bg: its next move in 3 bars sets it to -12']);
});
