// Wave 19 S2 at the route: the refusal of POST /strudel and POST /strudel/gruppe carries the sentence of pattern_satz.ts, built from the real
// check child's message (no stand-in): an unclosed quotation mark, an unclosed bracket, a mini-notation error, and an unchanged runtime text.
import test from 'node:test';
import assert from 'node:assert/strict';
import { belegeTestInstanz } from './support/instance.mjs';
import { echterServer } from './support/echter_server.mjs';

belegeTestInstanz();
process.env.CYPHERDJ_STRUDEL_ZEITLIMIT_MS = '60000';   // the 2 s wall-clock limit of the pattern check child loses on a starved core and then answers the time limit instead of what is examined here; the cap only bounds a hang
const T = { timeout: 300_000 };
const live = async (t, name) => {
  const s = await echterServer(t, name, 20);
  await s.o.proj.sitzung.liveOeffnen('andreas');
  s.o.kern.uhr = { sample: 0, mono_ns: Number(process.hrtime.bigint()), beat: 100, bpm: 240, bpm_pro_s: 0 };   // a clock, as strudel_gruppe_route
  return s;
};

test('POST /strudel: quotation mark, bracket and mini-notation refusals are one sentence each; a runtime error keeps its text', T, async (t) => {
  const s = await live(t, 'ms1');
  const fall = async (text) => { const r = await s.post('/strudel', { strom: 1, text }); assert.equal(r.code, 400, JSON.stringify(r.j)); return r.j.fehler; };
  assert.equal(await fall('s("bd*4'), 'Line 1: a quotation mark is not closed');
  assert.equal(await fall('s("bd*4, hh*8"'), 'Line 1: the bracket "(" at column 2 is not closed');
  assert.equal(await fall('note("c3 [e3 g3")'), 'Line 1: mini-notation error: found the end of the string at column 16');
  assert.equal(await fall('notanote(1)'), 'Line 1: notanote is not defined');
});

test('POST /strudel/gruppe: the refusal names the stream and carries the same sentence', T, async (t) => {
  const s = await live(t, 'ms2');
  const r = await s.post('/strudel/gruppe', { muster: [{ strom: 1, text: 's("bd*4")' }, { strom: 2, text: 'stack(\n  s("bd"),\n  s("hh")' }] });
  assert.equal(r.code, 400, JSON.stringify(r.j));
  assert.equal(r.j.strom, 2);
  assert.equal(r.j.fehler, 'Line 3: the bracket "(" at line 1, column 6 is not closed');
});
