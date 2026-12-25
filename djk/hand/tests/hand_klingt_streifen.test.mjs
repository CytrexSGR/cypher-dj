// W31 G6 follow-up: the field `klingt` of a stream write says so when the strip of the place that holds the stream is closed, whatever else the master plays.
// Same fake page server as hand_strudel_klingt.test.mjs. The wording is the one of `ueberblick` (streifenZuHinweis).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { streifenZuHinweis } from '../hand_ueberblick.ts';
import { streifenZuSatz } from '../hand_klingt.ts';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');
const kanal = (db) => ({ n: 9, max_db: db, median_db: db });
// place C (pad/1) holds the Strudel group g-s; stream 3 has track 12 that plays into g-s; place D holds a nested group g-n inside g-m
const projekt = {
  plaetze: [{ typ: 'leer' }, { typ: 'leer' }, { typ: 'strudel', gruppe: 'g-s' }, { typ: 'loops', gruppe: 'g-m' }],
  gruppen: [{ id: 'g-s', nr: 1 }, { id: 'g-m', nr: 2 }, { id: 'g-n', nr: 3, ausgang: { art: 'gruppe', id: 'g-m' } }],
  spuren: [{ art: 'strom', strom: 3, nr: 12, id: 'a', ausgang: { art: 'gruppe', id: 'g-s' } }, { art: 'strom', strom: 9, nr: 14, id: 'b', ausgang: { art: 'gruppe', id: 'g-n' } }],
};
const SATZ = (db) => `the master is silent, so this level is not heard: ${streifenZuHinweis('C', 'pad/1', 'strudel', db)}`;
const OTHERS = (letter, strip, type, db) => `this stream is not heard on the master: ${streifenZuHinweis(letter, strip, type, db)}`;

async function verbinde(t, o) {
  const lage = { uhr: { beat: 100, bpm: 240, naechster_takt: 26 }, regler: { 'erz/3/fader': -6, 'erz/9/fader': -6, ...o.regler }, studio: { stroeme: [] } };
  const s = http.createServer((q, a) => {
    q.resume();
    q.on('end', () => {
      const ende = (j) => { a.writeHead(200, { 'content-type': 'application/json' }); a.end(JSON.stringify(j)); };
      if (q.url.startsWith('/lage')) return ende(lage);
      if (q.url.startsWith('/proj/aktuell')) return ende({ projekt });
      if (q.url.startsWith('/graphen')) return ende({ geladen: {} });
      if (q.url.startsWith('/strudel/ereignisse')) return ende({ ok: true, ereignisse: [{ beat: 0 }] });
      if (q.method === 'GET' && q.url.startsWith('/strudel')) return ende({ ziel: null });
      if (q.url.startsWith('/strudel')) return ende({ ok: true, strom_spur: 'x', hinweise: [] });
      if (q.url.startsWith('/pegel')) return ende({ sek: 1, kanaele: o.pegel });
      return ende({ ok: true });
    });
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.close(); });
  return c;
}
const rufe = async (c, args) => JSON.parse((await c.callTool({ name: 'strudel', arguments: args })).content[0].text);

test('master silent, the strip of the Strudel place at -90 dB: klingt keeps its level and adds the sentence with the ramp call', async (t) => {
  const c = await verbinde(t, { regler: { 'pad/1/fader': -90 }, pegel: { master: kanal(-200), 'spur/12': kanal(-14), 'strom/3': kanal(-8) } });
  const j = await rufe(c, { code: 'note("c3")', strom: 3 });
  assert.equal(j.klingt.pegel_db, -14, 'the level stays as it was');
  assert.equal(j.klingt.streifen_zu, SATZ(-90));
  assert.match(j.klingt.streifen_zu, /regler pad\/1\/fader -8 4/);
});

test('the strip is closed while something else is on the master: the sentence names the closed place', async (t) => {
  const laut = await verbinde(t, { regler: { 'pad/1/fader': -200 }, pegel: { master: kanal(-12), 'spur/12': kanal(-14), 'strom/3': kanal(-8) } });
  const j = await rufe(laut, { code: 'note("c3")', strom: 3 });
  assert.equal(j.klingt.pegel_db, -14, 'the level stays as it was');
  assert.equal(j.klingt.streifen_zu, OTHERS('C', 'pad/1', 'strudel', -200));
  const ohneMaster = await verbinde(t, { regler: { 'pad/1/fader': -90 }, pegel: { 'spur/12': kanal(-14), 'strom/3': kanal(-8) } });
  assert.equal((await rufe(ohneMaster, { code: 'note("c3")', strom: 3 })).klingt.streifen_zu, OTHERS('C', 'pad/1', 'strudel', -90), 'the fader says it, with or without a master reading');
});

test('the strip is open: no sentence, silent master or not', async (t) => {
  const offen = await verbinde(t, { regler: { 'pad/1/fader': -6 }, pegel: { master: kanal(-200), 'spur/12': kanal(-14), 'strom/3': kanal(-8) } });
  assert.deepEqual((await rufe(offen, { code: 'note("c3")', strom: 3 })).klingt, { strom: 3, pegel_db: -14 });
  const laut = await verbinde(t, { regler: { 'pad/1/fader': -6 }, pegel: { master: kanal(-12), 'spur/12': kanal(-14), 'strom/3': kanal(-8) } });
  assert.deepEqual((await rufe(laut, { code: 'note("c3")', strom: 3 })).klingt, { strom: 3, pegel_db: -14 });
});

test('the pure function: a nested group is followed up to its place; a stream in no place says nothing', () => {
  const lage = { regler: { 'pad/2/fader': -80, 'pad/1/fader': -80 } };
  const stumm = { master: kanal(-200) };
  assert.equal(streifenZuSatz(9, stumm, lage, projekt), `the master is silent, so this level is not heard: ${streifenZuHinweis('D', 'pad/2', 'loops', -80)}`);
  assert.equal(streifenZuSatz(5, stumm, lage, projekt), null);
  assert.equal(streifenZuSatz(3, stumm, lage, null), null);
});
