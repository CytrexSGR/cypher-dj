// W26 N1: the single stream write of `strudel` answers `klingt`: what the hand measured on the stream after the new pattern took effect.
// Fake page server: /lage (clock, fader, AUTO), /proj/aktuell (stream -> track), /graphen, GET /strudel, POST /strudel/ereignisse, POST /strudel, /pegel.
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

// bpm 240: one bar lasts 1 s; beat 100 is a bar line (bar 26 starts at beat 100), so the new pattern takes effect at once and the window is 1 s
async function verbinde(t, o = {}) {
  const z = { lesungen: [], schreibt: [], pegelCode: 200, schreibCode: 200, ...o };
  const lage = { uhr: { beat: 100, bpm: 240, naechster_takt: 26 }, regler: { 'erz/3/fader': -6, 'erz/9/fader': -6, 'erz/5/fader': -6 }, studio: { stroeme: [] }, ...(z.lage ?? {}) };
  const s = http.createServer((q, a) => {
    let roh = '';
    q.on('data', (b) => { roh += b; });
    q.on('end', () => {
      z.lesungen.push(`${q.method} ${q.url}`);
      const ende = (code, j) => { a.writeHead(code, { 'content-type': 'application/json' }); a.end(JSON.stringify(j)); };
      if (q.url.startsWith('/lage')) return ende(200, lage);
      if (q.url.startsWith('/proj/aktuell')) return ende(200, { projekt: { spuren: z.spuren ?? [{ art: 'strom', strom: 3, nr: 12, id: 'a' }, { art: 'strom', strom: 9, nr: 14, id: 'b' }, { art: 'strom', strom: 5, nr: 15, id: 'c' }] } });
      if (q.url.startsWith('/graphen')) return ende(200, { geladen: z.geladen ?? {} });
      if (q.url.startsWith('/strudel/ereignisse')) return ende(200, { ok: true, ereignisse: z.ereignisse ?? [{ beat: 0 }] });
      if (q.method === 'GET' && q.url.startsWith('/strudel')) return ende(200, { ziel: z.ziel ?? null });
      if (q.url.startsWith('/strudel')) { z.schreibt.push(JSON.parse(roh)); return ende(z.schreibCode, z.schreibCode === 200 ? { ok: true, strom_spur: 'x', hinweise: z.hinweise ?? [] } : { fehler: 'auto_aus' }); }
      if (q.url.startsWith('/pegel')) return ende(z.pegelCode, z.pegelCode === 200 ? { sek: 1, kanaele: z.pegel } : { fehler: 'kaputt' });
      return ende(200, { ok: true });
    });
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.close(); });
  return { c, z };
}
const rufe = async (c, args) => JSON.parse((await c.callTool({ name: 'strudel', arguments: args })).content[0].text);

test('a stream that sounds: klingt carries the level after the fader, no hint is added', async (t) => {
  const { c, z } = await verbinde(t, { pegel: { 'spur/12': kanal(-14), 'strom/3': kanal(-8) } });
  const j = await rufe(c, { code: 'note("c3")', strom: 3 });
  assert.equal(j.ok, true);
  assert.deepEqual(j.klingt, { strom: 3, pegel_db: -14 });
  assert.deepEqual(j.hinweise, []);
  assert.ok(z.lesungen.some((l) => l.startsWith('GET /pegel?sek=1')));
});

test('a fader at -60 dB lets a trace through (-78 dBFS after it): that is still, with the fader as the reason, not a level', async (t) => {
  const { c } = await verbinde(t, { lage: { regler: { 'erz/3/fader': -60 } }, pegel: { 'spur/12': kanal(-77.7), 'strom/3': kanal(-17.7) } });
  const j = await rufe(c, { code: 'note("c3")', strom: 3 });
  assert.equal(j.klingt.still, true, JSON.stringify(j.klingt));
  assert.equal(j.klingt.pegel_db, undefined);
  assert.match(j.klingt.grund, /the fader is closed \(erz\/3\/fader at -60 dB\) and the generator sounds at -17\.7 dBFS before the fader: open the fader/);
});

test('behind a closed fader with a hot generator: still, the level before the fader, the first hint says do not announce it', async (t) => {
  const { c } = await verbinde(t, { lage: { regler: { 'erz/3/fader': -70 } }, hinweise: ['Strudel: something'], pegel: { 'spur/12': kanal(-200), 'strom/3': kanal(-12) } });
  const j = await rufe(c, { code: 'note("c3")', strom: 3 });
  assert.equal(j.klingt.still, true);
  assert.equal(j.klingt.strom, 3);
  assert.match(j.klingt.grund, /generator sounds at -12 dBFS before the fader: open the fader/);
  assert.match(j.hinweise[0], /^this stream does not sound: do not announce it; check .*erz\/3\/fader/);
  assert.equal(j.hinweise[1], 'Strudel: something', 'the hints of the page server stay, behind the first');
});

test('behind a closed fader and nothing before it either', async (t) => {
  const { c } = await verbinde(t, { lage: { regler: { 'erz/3/fader': -70 } }, pegel: { 'spur/12': kanal(-200), 'strom/3': kanal(-200) } });
  const j = await rufe(c, { code: 'note("c3")', strom: 3 });
  assert.equal(j.klingt.still, true);
  assert.match(j.klingt.grund, /nothing arrives before the fader either/);
});

test('a stream without an instrument: still, the reason names the instrument', async (t) => {
  const { c } = await verbinde(t, { geladen: {}, ziel: null, pegel: { 'spur/14': kanal(-200), 'strom/9': kanal(-200) } });
  const j = await rufe(c, { code: 'note("c3")', strom: 9 });
  assert.equal(j.klingt.still, true);
  assert.match(j.klingt.grund, /no instrument/);
  assert.match(j.hinweise[0], /^this stream does not sound: do not announce it; check .*instrument/);
});

test('a pattern with rests only is a harmless reason: still true, a grund, but no alarm', async (t) => {
  const { c } = await verbinde(t, { geladen: { 'erz/5': 'juno-pad' }, ereignisse: [], pegel: { 'spur/15': kanal(-200), 'strom/5': kanal(-200) } });
  const j = await rufe(c, { code: 'silence.add(note("~"))', strom: 5 });
  assert.equal(j.klingt.still, true);
  assert.match(j.klingt.grund, /rests only/);
  assert.deepEqual(j.hinweise, []);
});

test('AUTO off: the human holds the stream', async (t) => {
  const { c } = await verbinde(t, { lage: { studio: { stroeme: [{ strom: 3, autonom: false }] } }, pegel: { 'spur/12': kanal(-200), 'strom/3': kanal(-200) } });
  const j = await rufe(c, { code: 'note("c3")', strom: 3 });
  assert.equal(j.klingt.still, true);
  assert.match(j.klingt.grund, /AUTO is off for stream 3/);
});

test('open fader, instrument loaded, notes in the pattern, still silent: an unknown reason that still says do not announce it', async (t) => {
  const { c } = await verbinde(t, { geladen: { 'erz/5': 'juno-pad' }, pegel: { 'spur/15': kanal(-200), 'strom/5': kanal(-200) } });
  const j = await rufe(c, { code: 'note("c3")', strom: 5 });
  assert.equal(j.klingt.still, true);
  assert.match(j.klingt.grund, /no level on stream 5/);
  assert.match(j.hinweise[0], /do not announce it/);
});

test('the generator sounds before the fader but the track after it is silent (fader open): the track is named', async (t) => {
  const { c } = await verbinde(t, { geladen: { 'erz/5': 'juno-pad' }, pegel: { 'spur/15': kanal(-200), 'strom/5': kanal(-9) } });
  const j = await rufe(c, { code: 'note("c3")', strom: 5 });
  assert.equal(j.klingt.still, true);
  assert.match(j.klingt.grund, /sounds at -9 dBFS before the fader but nothing arrives on spur\/15/);
});

test('a stream without a strom track: the level before the fader, marked vor_fader', async (t) => {
  const { c } = await verbinde(t, { spuren: [], pegel: { 'strom/3': kanal(-11) } });
  const j = await rufe(c, { code: 'note("c3")', strom: 3 });
  assert.deepEqual(j.klingt, { strom: 3, pegel_db: -11, vor_fader: true });
});

test('a slow tempo where the pattern takes effect later than a write may wait: ungeprueft, and the level is not read', async (t) => {
  const { c, z } = await verbinde(t, { lage: { uhr: { beat: 97, bpm: 60, naechster_takt: 26 } }, pegel: { 'spur/12': kanal(-14) } });
  const j = await rufe(c, { code: 'note("c3")', strom: 3 });
  assert.equal(j.ok, true);
  assert.equal(j.klingt.ungeprueft, true);
  assert.match(j.klingt.grund, /3 s/);
  assert.ok(!z.lesungen.some((l) => l.startsWith('GET /pegel')));
  assert.deepEqual(j.hinweise, []);
});

test('the level route failing: the write stays ok, klingt says it was not checked', async (t) => {
  const { c } = await verbinde(t, { pegelCode: 500, pegel: {} });
  const j = await rufe(c, { code: 'note("c3")', strom: 3 });
  assert.equal(j.ok, true);
  assert.equal(j.klingt.ungeprueft, true);
  assert.match(j.klingt.grund, /level read/);
});

test('ohne_messung: the answer is the page server answer, no wait, no extra read', async (t) => {
  const { c, z } = await verbinde(t, { pegel: { 'spur/12': kanal(-14) } });
  const t0 = Date.now();
  const j = await rufe(c, { code: 'note("c3")', strom: 3, ohne_messung: true });
  assert.ok(!('klingt' in j));
  assert.deepEqual(z.lesungen.filter((l) => l.startsWith('GET')), []);
  assert.ok(Date.now() - t0 < 900);
});

test('silence is not measured', async (t) => {
  const { c, z } = await verbinde(t, { pegel: {} });
  const j = await rufe(c, { code: 'silence', strom: 3 });
  assert.ok(!('klingt' in j));
  assert.deepEqual(z.lesungen.filter((l) => l.startsWith('GET')), []);
});

test('a refused write is passed on unchanged: no measurement', async (t) => {
  const { c, z } = await verbinde(t, { schreibCode: 409, pegel: {} });
  const r = await c.callTool({ name: 'strudel', arguments: { code: 'note("c3")', strom: 3 } });
  assert.match(r.content[0].text, /auto_aus/);
  assert.deepEqual(z.lesungen.filter((l) => l.startsWith('GET')), []);
});

test('the request body to the page server is unchanged', async (t) => {
  const { c, z } = await verbinde(t, { pegel: { 'spur/12': kanal(-14) } });
  await rufe(c, { code: 'note("c3")', strom: 3, bezeichnung: 'lead', ohne_messung: true });
  assert.deepEqual(z.schreibt, [{ text: 'note("c3")', strom: 3, bezeichnung: 'lead' }]);
});

test('the tool text names klingt and ohne_messung', async (t) => {
  const { c } = await verbinde(t, {});
  const w = (await c.listTools()).tools.find((x) => x.name === 'strudel');
  assert.match(voll(w), /klingt/);
  assert.match(voll(w), /ohne_messung/);
  assert.ok('ohne_messung' in w.inputSchema.properties);
});
