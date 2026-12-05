// W28 B5: the pattern moves of an arc or track move the material age of the counter (GET /gewissen) exactly as a single stream write does: a move that brings other
// music moves it to the bar the move was written in, a move with the same music (the same text, or other words for the same events) does not.
// Real in-process page server, the core is a log, the clock is set by hand (128 BPM, 4 beats per bar). The timer writes a move two beats before its bar.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { echterServer } from './support/echter_server.mjs';
import { belegeTestInstanz } from './support/instance.mjs';
import { schreibeLebt, setzeAutonom } from '../../generator/src/pattern_state.mjs';

belegeTestInstanz();
process.env.CYPHERDJ_STRUDEL_ZEITLIMIT_MS = '60000';
const CYPHER = { 'x-djk-quelle': 'cypher' };
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
const bis = async (f, ms = 60000) => { for (let i = 0; i < ms / 20 && !(await f()); i++) await warte(20); return f(); };
const A = 'note("c2 ~ e2 ~ g2 ~ e2 ~")', A_ANDERS = 'note("c2 ~ e2 ~ g2 ~ e2 ~").slow(1)', B = 'note("c2 g2 e2 g2 c2 g2 e2 b1")';
const alter = (s, strom) => s.o.gewissen.material().find((z) => z.strom === strom)?.seit_takt;
const gespielt = (s) => s.log.filter((z) => z.typ === 'spur_muster' && z.code === 200).length;

test('a pattern move of an arc: other music moves the age to its write bar, the same music leaves it', async (t) => {
  const s = await echterServer(t, 'bg', 60);
  s.o.kern.uhr = { beat: 16, bpm: 128, mono_ns: 0 };   // bar 5
  assert.equal((await s.post('/live/oeffnen', {})).code, 200);
  fs.mkdirSync(`${s.muster}2`, { recursive: true });
  schreibeLebt(`${s.muster}2`, { strom: 2, ziel: 'x' }, Date.now());
  setzeAutonom(`${s.muster}2`, true);
  assert.equal((await s.post('/strudel', { text: A, strom: 2 }, CYPHER)).code, 200);
  assert.equal(alter(s, 2), 5, 'the single write counts from its bar');
  // control: the identical single write leaves it, as it should
  s.o.kern.uhr = { beat: 24, bpm: 128, mono_ns: 0 };   // bar 7
  assert.equal((await s.post('/strudel', { text: A, strom: 2 }, CYPHER)).code, 200);
  assert.equal(alter(s, 2), 5);
  const sp = await s.post('/spur', { spur: { name: 'bg', fahrten: [{ ziel: 'strom:2', ab_takt: 1, muster: A }, { ziel: 'strom:2', ab_takt: 2, muster: B }, { ziel: 'strom:2', ab_takt: 3, muster: A_ANDERS }] }, anker_takt: 10 }, CYPHER);
  assert.equal(sp.code, 200, JSON.stringify(sp.j));
  // move 1: the same text as now: no change
  s.o.kern.uhr = { beat: 34, bpm: 128, mono_ns: 0 };   // bar 9, two beats before bar 10
  assert.ok(await bis(() => gespielt(s) >= 1), 'move 1 written');
  assert.equal(alter(s, 2), 5);
  // move 2: other music: the age moves to the bar of the write (bar 10, two beats before the move's bar 11)
  s.o.kern.uhr = { beat: 38, bpm: 128, mono_ns: 0 };
  assert.ok(await bis(() => gespielt(s) >= 2), 'move 2 written');
  assert.equal(alter(s, 2), 10);
  // move 3: A's music again (in other words), which is not what plays now (B): a change, at the bar of its write
  s.o.kern.uhr = { beat: 42, bpm: 128, mono_ns: 0 };
  assert.ok(await bis(() => gespielt(s) >= 3), 'move 3 written');
  assert.equal(alter(s, 2), 11);
});

test('other words for the same events as the stream plays now are no change, written by an arc', async (t) => {
  const s = await echterServer(t, 'bg', 61);
  s.o.kern.uhr = { beat: 16, bpm: 128, mono_ns: 0 };
  assert.equal((await s.post('/live/oeffnen', {})).code, 200);
  fs.mkdirSync(`${s.muster}2`, { recursive: true });
  schreibeLebt(`${s.muster}2`, { strom: 2, ziel: 'x' }, Date.now());
  setzeAutonom(`${s.muster}2`, true);
  assert.equal((await s.post('/strudel', { text: A, strom: 2 }, CYPHER)).code, 200);
  assert.equal((await s.post('/spur', { spur: { name: 'bg2', fahrten: [{ ziel: 'strom:2', ab_takt: 1, muster: A_ANDERS }] }, anker_takt: 10 }, CYPHER)).code, 200);
  s.o.kern.uhr = { beat: 34, bpm: 128, mono_ns: 0 };
  assert.ok(await bis(() => gespielt(s) >= 1), 'move written');
  assert.equal(alter(s, 2), 5, 'the music is the same, the words differ: the age stays');
});
