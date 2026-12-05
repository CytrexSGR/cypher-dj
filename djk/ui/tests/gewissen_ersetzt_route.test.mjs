// Wave 28 S1 on the real page server: a single stream write that replaces a part that is playing says so (the counter of wave 26 knows both materials);
// not for a correction by the same writer within 4 bars, not for an arc's internal write; the dry run carries the field `ersetzt`. The group write says the same per stream (wave 29 J4, strudel_group_hints_route.test.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { belegeTestInstanz } from './support/instance.mjs';
import { echterServer } from './support/echter_server.mjs';

belegeTestInstanz();
process.env.CYPHERDJ_STRUDEL_ZEITLIMIT_MS = '60000';
const T = { timeout: 300_000 };
const CYPHER = { 'x-djk-quelle': 'cypher' };
const live = async (t, name, versatz) => {
  const s = await echterServer(t, name, versatz);
  assert.equal((await s.o.proj.sitzung.liveOeffnen('andreas')).code, 200);
  s.bar = (n) => { s.o.kern.uhr = { sample: 0, mono_ns: Number(process.hrtime.bigint()), beat: (n - 1) * 4, bpm: 128, bpm_pro_s: 0 }; };
  s.schreib = async (strom, text, kopf = CYPHER) => { const r = await s.post('/strudel', { strom, text }, kopf); assert.equal(r.code, 200, JSON.stringify(r)); return r.j.hinweise; };
  return s;
};
const ERSETZT = /^stream 3 played this material for (\d+) bars: the write replaces it at the next bar\. To add a voice keep the old line and stack the new one; replace a running part only when the human asked for it or after preparing it for 8 to 16 bars\.$/;

test('the write that replaces what stream 3 plays names the bars and what to do; the first write and a rewrite of the same music say nothing', T, async (t) => {
  const s = await live(t, 'er1', 70);
  s.bar(10);
  assert.deepEqual(await s.schreib(3, 'note("c4 ~ ~ ~")'), [], 'a part that was not playing is not replaced');
  s.bar(51);
  assert.deepEqual(await s.schreib(3, 'note("c4 ~ ~ ~")'), [], 'the identical pattern');
  assert.deepEqual(await s.schreib(3, 'note("c4 ~ ~ ~")'), []);
  const h = await s.schreib(3, 'note("e4 ~ ~ ~")');
  assert.equal(h.length, 1, JSON.stringify(h));
  assert.match(h[0], ERSETZT);
  assert.equal(Number(ERSETZT.exec(h[0])[1]), 41);
});

test('a correction by the same writer within 4 bars has no hint; the human writing a stream does not make the agent\'s write a correction', T, async (t) => {
  const s = await live(t, 'er2', 71);
  s.bar(10);
  await s.schreib(3, 'note("c4 ~ ~ ~")');
  s.bar(60);
  assert.equal((await s.schreib(3, 'note("e4 ~ ~ ~")')).length, 1);
  s.bar(62);
  assert.deepEqual(await s.schreib(3, 'note("g4 ~ ~ ~")'), [], 'two bars after the last write: a correction');
  s.bar(80);
  await s.schreib(3, 'note("a4 ~ ~ ~")', {});   // the human writes
  s.bar(82);
  const h = await s.schreib(3, 'note("b4 ~ ~ ~")');
  assert.equal(h.length, 1, JSON.stringify(h));
  assert.match(h[0], /^stream 3 played this material for 2 bars: /);
});

test('writing silence, and the internal write of an arc, carry no hint', T, async (t) => {
  const s = await live(t, 'er3', 72);
  s.bar(10);
  await s.schreib(3, 'note("c4 ~ ~ ~")');
  s.bar(60);
  assert.deepEqual(await s.schreib(3, 'silence'), []);
  await s.schreib(3, 'note("c4 ~ ~ ~")');
  s.bar(100);
  const fang = { code: 0, text: '', writeHead(c) { this.code = c; return this; }, end(x) { this.text = x; } };
  await s.o.strudel({ text: 'note("e4 ~ ~ ~")', strom: 3 }, fang, { abBeat: 8 * 4 + 400 });
  assert.equal(fang.code, 200, fang.text);
  assert.deepEqual(JSON.parse(fang.text).hinweise, [], 'an arc move is no replacement the agent decides now');
});

test('a stream that played before the page server saw it: the first write says so without a made-up count', T, async (t) => {
  const s = await live(t, 'er4', 73);
  s.bar(30);
  fs.mkdirSync(`${s.muster}3`, { recursive: true });
  fs.writeFileSync(path.join(`${s.muster}3`, 'strom1.js'), 'note("c4 ~ ~ ~")\n');
  const h = await s.schreib(3, 'note("e4 ~ ~ ~")');
  assert.equal(h.length, 1, JSON.stringify(h));
  assert.match(h[0], /^stream 3 was playing another pattern: the write replaces it at the next bar\./);
});

const NOTEN = (nr, ton) => Array.from({ length: 16 }, (_, i) => (nr.includes(i + 1) ? ton : '~')).join(' ');
const BASS = `note("${NOTEN([2, 5, 8, 11, 14], 'g1')}")`;
const CONGA = `note("${NOTEN([13], 'c2')}")`;

test('at most three hints of waves 25 to 28: the clashes of the step map come first, this one takes the place left, and none is the fourth', T, async (t) => {
  const s = await live(t, 'er5', 74);
  s.o.setzeGraphenGeladen({ 'erz/9': 'conga' });
  s.bar(10);
  await s.schreib(2, BASS);
  await s.schreib(9, CONGA);
  await s.schreib(1, 's("bd*4")');
  s.bar(60);
  const zwei = await s.schreib(1, 's("bd*4, hh*8")');
  assert.equal(zwei.length, 3, JSON.stringify(zwei));
  assert.match(zwei[0], /^Low hits together on step 5: /);
  assert.match(zwei[1], /^Low hits together on step 13: /);
  assert.match(zwei[2], /^stream 1 played this material for 50 bars: the write replaces it/);
  s.bar(80);
  const drei = await s.schreib(1, 's("bd*4, hh*16, cp*16, rim*16")');
  assert.equal(drei.length, 3, JSON.stringify(drei));
  assert.equal(drei.some((x) => /the write replaces it/.test(x)), false, 'three findings of the step map fill the three places');
});

test('the dry run names the stream and the bars in `ersetzt` and gives no hint; nothing is written or counted', T, async (t) => {
  const s = await live(t, 'er6', 75);
  s.bar(10);
  await s.schreib(3, 'note("c4 ~ ~ ~")');
  s.bar(60);
  const r = await s.post('/strudel', { strom: 3, text: 'note("e4 ~ ~ ~")', pruefen: true }, CYPHER);
  assert.equal(r.code, 200, JSON.stringify(r));
  assert.deepEqual(r.j.ersetzt, { strom: 3, takte_alt: 50 });
  assert.equal(r.j.hinweise.some((x) => /replaces it at the next bar/.test(x)), false, JSON.stringify(r.j.hinweise));
  assert.equal(fs.readFileSync(path.join(`${s.muster}3`, 'strom1.js'), 'utf8').trim(), 'note("c4 ~ ~ ~")', 'nothing written');
  const gleich = await s.post('/strudel', { strom: 3, text: 'note("c4 ~ ~ ~")', pruefen: true }, CYPHER);
  assert.equal(gleich.j.ersetzt, undefined, 'the same music replaces nothing');
  const still = await s.post('/strudel', { strom: 3, text: 'silence', pruefen: true }, CYPHER);
  assert.equal(still.j.ersetzt, undefined);
  const leer = await s.post('/strudel', { strom: 2, text: 'note("e4 ~ ~ ~")', pruefen: true }, CYPHER);
  assert.equal(leer.j.ersetzt, undefined, 'stream 2 plays nothing');
  // the write after the dry run still counts 50 bars: the dry run changed nothing in the counter
  const h = await s.schreib(3, 'note("e4 ~ ~ ~")');
  assert.equal(Number(ERSETZT.exec(h[0])[1]), 50);
});
