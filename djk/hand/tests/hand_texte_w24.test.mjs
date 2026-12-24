// Wave 24 lane TEXTE: hand tool texts that said something wrong (warte, AUTO refusals, stille alles, files in memory, regler ranges, the owner's name).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { bereichVon } from '../hand_areas.ts';
import { autoAusText } from '../../ui/auto_off_text.ts';
import { voll } from './support/proj_change_full.mjs';

const HIER = path.dirname(fileURLToPath(import.meta.url));
const HAND = path.resolve(HIER, '..', 'hand.ts');

async function aufbau(t, antworten = () => undefined) {
  const gesehen = [];
  const s = http.createServer((q, a) => {
    let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => {
      const koerper = b ? JSON.parse(b) : null;
      gesehen.push({ methode: q.method, pfad: q.url, koerper });
      const x = antworten(q.method, q.url, koerper) ?? [200, { ok: true }];
      a.writeHead(x[0], { 'content-type': 'application/json' }); a.end(JSON.stringify(x[1]));
    });
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.closeAllConnections(); s.close(); });
  return { c, gesehen };
}
const rufe = async (c, name, args) => { const r = await c.callTool({ name, arguments: args ?? {} }); return { fehler: r.isError === true, j: JSON.parse(r.content[0].text) }; };

test('T1a warte: the description names bis_takt as an absolute bar from 1, takte up to 64 and that the two exclude each other', async (t) => {
  const { c } = await aufbau(t);
  const d = voll((await c.listTools()).tools.find((x) => x.name === 'warte'));
  assert.match(d, /bis_takt N: wait until absolute bar N begins \(bars count from 1/);
  assert.match(d, /takte N waits N bars from now, N an integer 1-64/);
  assert.match(d, /takte and bis_takt exclude each other/);
  const { c: c2 } = await aufbau(t);
  const r = await rufe(c2, 'warte', { takte: 2, bis_takt: 5 });
  assert.equal(r.fehler, true);
  assert.equal(r.j.fehler, 'bis_takt');
  assert.match(r.j.text, /exclude each other/);
});

test('T1b instrumente: AUTO off on stream 2 or 3 is refused with the shared text that says what to do', async (t) => {
  const stroeme = [{ strom: 2, autonom: false }, { strom: 3, autonom: true }];
  const { c, gesehen } = await aufbau(t, (m, u) => (u === '/lage' ? [200, { ki: { gestoppt: false }, studio: { stroeme } }] : undefined));
  const r = await rufe(c, 'instrumente', {});
  assert.equal(r.fehler, true);
  assert.equal(r.j.fehler, 'auto_aus');
  assert.equal(r.j.text, autoAusText(2));
  assert.match(r.j.text, /only the human can switch it on/);
  assert.equal(gesehen.some((g) => g.methode === 'POST'), false, 'nothing was started');
  const zwei = [{ strom: 2, autonom: false }, { strom: 3, autonom: false }];
  const { c: c2 } = await aufbau(t, (m, u) => (u === '/lage' ? [200, { ki: { gestoppt: false }, studio: { stroeme: zwei } }] : undefined));
  assert.equal((await rufe(c2, 'instrumente', {})).j.text, autoAusText([2, 3]));
});

// T1c: stille alles names only what was running; the project transport is stopped and listed only when it ran (or its state could not be read)
const stilleStub = (transport) => (m, u) => {
  if (m === 'GET' && u === '/lage') return [200, { decks: [], regler: { 'master/pegel': -6 } }];
  // like the real page: the narrow ?nur=rev view answers only {slug, rev}, kern comes with the noten=zahl view
  if (m === 'GET' && u === '/proj/aktuell?nur=rev') return [200, { slug: 'x', rev: 3 }];
  if (m === 'GET' && u === '/proj/aktuell?noten=zahl') return transport;
  return [200, { ok: true }];
};
test('T1c stille alles: a transport that stood is not listed under gestoppt and no stop is sent', async (t) => {
  const { c, gesehen } = await aufbau(t, stilleStub([200, { rev: 3, kern: { status: 0 } }]));
  const r = await rufe(c, 'stille', { alles: true });
  assert.equal(r.fehler, false, JSON.stringify(r.j));
  assert.deepEqual(r.j.gestoppt, []);
  assert.equal(gesehen.some((g) => g.pfad === '/proj/transport'), false);
});
test('T1c stille alles: a transport that ran (waiting or playing) is stopped and listed', async (t) => {
  for (const status of [1, 2]) {
    const { c, gesehen } = await aufbau(t, stilleStub([200, { rev: 3, kern: { status } }]));
    const r = await rufe(c, 'stille', { alles: true });
    assert.deepEqual(r.j.gestoppt, [{ art: 'transport' }], `status ${status}`);
    assert.equal(gesehen.filter((g) => g.pfad === '/proj/transport').length, 1);
  }
});
test('T1c stille alles: with no readable project state the stop is still sent as before, no project is no failure', async (t) => {
  const { c, gesehen } = await aufbau(t, (m, u) => (u === '/proj/aktuell?noten=zahl' ? [409, { fehler: 'kein_projekt' }]
    : u === '/proj/transport' ? [409, { fehler: 'kein_projekt' }] : stilleStub(null)(m, u)));
  const r = await rufe(c, 'stille', { alles: true });
  assert.equal(r.fehler, false, JSON.stringify(r.j));
  assert.deepEqual(r.j.nicht_gestoppt, []);
  assert.equal(gesehen.filter((g) => g.pfad === '/proj/transport').length, 1);
});
test('T1c stille: the description says the transport is listed only when it ran', async (t) => {
  const { c } = await aufbau(t);
  const d = voll((await c.listTools()).tools.find((x) => x.name === 'stille'));
  assert.match(d, /gestoppt \[\{art, nr\? \| name\?\}\] \(names only what was running/);
});

test('T1d no tool text names a /dev/shm path; the files in memory sentence says what happens', async (t) => {
  const { c } = await aufbau(t);
  const werkzeuge = (await c.listTools()).tools;
  for (const w of werkzeuge) assert.equal(JSON.stringify(w).includes('/dev/shm'), false, `${w.name} names a /dev/shm path`);
  for (const n of ['proj_export', 'proj_export_spuren', 'proj_stems', 'mix_aufnahme']) {
    const d = voll(werkzeuge.find((x) => x.name === n));
    assert.ok(d.includes('fluechtig: true') && d.includes('in memory (gone after the studio stops or the machine restarts)'), `${n} says what fluechtig means`);
  }
});

test('T1e regler: the description states the ranges of trim and the fx rows that the table names', async (t) => {
  const { c } = await aufbau(t);
  const d = voll((await c.listTools()).tools.find((x) => x.name === 'regler'));
  assert.match(d, /trim -24\.\.24/);
  assert.match(d, /fx\/1\|2\/\(notenwert 1\/32\.\.4, rueckkopplung 0\.\.0\.95, rueckweg dB -200\.\.0\)/);
});

test('T1e regler ranges: trim, fx, mb and lim rows carry the range the core table enforces', () => {
  const kern = fs.readFileSync(path.resolve(HIER, '../../core/signalbox/include/cypherdj/signalbox/tool_controls.h'), 'utf8');
  let n = 0;
  for (const m of kern.matchAll(/\{WzTool::(multiband|limiter), "([a-z_\/]+)", (-?[\d.]+)f?, (-?[\d.]+)f?,/g)) {
    const b = bereichVon(`bus/2/${m[2]}`);
    assert.ok(b, `bus/2/${m[2]} has a range`);
    assert.deepEqual([b.min, b.max], [Number(m[3]), Number(m[4])], m[2]);
    n++;
  }
  assert.equal(n, 3 + 3 * 7 + 3, 'every multiband and limiter row of the core table was compared');
  for (const p of ['deck/1/trim', 'pad/2/trim', 'bus/3/trim', 'spur/9/trim']) assert.deepEqual(bereichVon(p), { min: -24, max: 24, einheit: 'dB' }, p);
  assert.deepEqual(bereichVon('fx/2/rueckkopplung'), { min: 0, max: 0.95, einheit: '' });
  assert.deepEqual(bereichVon('fx/4/rueckweg'), { min: -200, max: 0, einheit: 'dB' });
  assert.deepEqual(bereichVon('fx/1/notenwert'), { min: 1 / 32, max: 4, einheit: '' });
  assert.deepEqual(bereichVon('bus/1/mb/tief/makeup'), { min: -24, max: 24, einheit: 'dB' });
  assert.deepEqual(bereichVon('bus/4/lim/decke'), { min: -60, max: 0, einheit: 'dBFS' });
  assert.equal(bereichVon('deck/1/transport'), null, 'a row without a stated range stays without');
});

test('T1f no tool text names the owner: the human, except in refusal codes and stored field values', async (t) => {
  const { c } = await aufbau(t);
  const werkzeuge = (await c.listTools()).tools;
  for (const w of werkzeuge) {
    const ohneCodes = JSON.stringify(w).replace(/[a-z_]*andreas[a-z_]*/g, '');   // nur_andreas, nur_andreas_spur, quelle andreas, merge_andreas_spur ...
    assert.equal(/Andreas/.test(ohneCodes), false, `${w.name} names the owner: ${(/.{40}Andreas.{40}/.exec(ohneCodes) ?? [''])[0]}`);
  }
});
