// Wave 31 G2 on the real page server: a far overdue voice reaches the agent in the answers it gets anyway: the stream write (single and group) and
// GET /gewissen/ruf (what the hand's `warte` reads). Once per 16 bars per voice; silent for a voice left alone, behind a closed fader, while Stop
// Cypher is on, and for a human's write.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { belegeTestInstanz } from './support/instance.mjs';
import { echterServer, hol } from './support/echter_server.mjs';
import { innen } from './support/inside.mjs';

belegeTestInstanz();
process.env.CYPHERDJ_STRUDEL_ZEITLIMIT_MS = '60000';
const T = { timeout: 300_000 };
const CYPHER = { 'x-djk-quelle': 'cypher' };
const EFF = { format: 'baukasten/2', name: 'eff', stimmen: 1, knoten: [{ id: 'e', art: 'eingang' }, { id: 'o', art: 'ausgang' }], kanten: [] };
const live = async (t, name, versatz) => {
  const s = await echterServer(t, name, versatz);
  fs.writeFileSync(path.join(process.env.CYPHERDJ_BK_ORDNER, 'eff.json'), JSON.stringify(EFF));
  assert.equal((await s.o.proj.sitzung.liveOeffnen('andreas')).code, 200);
  s.bar = (n) => { s.o.kern.uhr = { sample: 0, mono_ns: Number(process.hrtime.bigint()), beat: (n - 1) * 4, bpm: 128, bpm_pro_s: 0 }; };
  s.ruf = async () => (await hol(`${s.url}/gewissen/ruf`)).json();
  s.schreib = async (strom, text, kopf = CYPHER) => { const r = await s.post('/strudel', { strom, text }, kopf); assert.equal(r.code, 200, JSON.stringify(r)); return r.j; };
  return s;
};
const RUF = /^stream 2 \(bass\) has played the same material for \d+ bars \(\d+\), more than twice the 48 bars at which a bass is overdue: its turn is now; a bass is not taken out/;
const PLAIN = /^stream 2 \(bass\) has played the same material for \d+ bars \(\d+\): its turn before a new colour/;

// stream 2 (the bass, default role) plays c3 from bar 1 and is never changed; stream 1 is the one the agent writes
async function sitzung(t, name, versatz) {
  const s = await live(t, name, versatz);
  s.bar(1);
  await s.schreib(2, 'note("c3 c3")');
  await s.schreib(1, 's("bd*4")');
  return s;
}

test('G2 the stream write of the agent carries the line for the far overdue bass, then the plain hint for 16 bars, then the line again', T, async (t) => {
  const s = await sitzung(t, 'gr1', 91);
  s.bar(60);   // 59 x 1.0 x 1.5 = 88: overdue, not far overdue
  let h = (await s.schreib(1, 's("bd*8")')).hinweise;
  assert.match(h.at(-1), PLAIN, 'at 88 the plain hint, as before');
  s.bar(120);  // 119 x 1.5 = 178: far overdue
  h = (await s.schreib(1, 's("bd*6")')).hinweise;
  assert.match(h.at(-1), RUF, JSON.stringify(h));
  assert.equal(h.filter((x) => /^stream 2 \(/.test(x)).length, 1, 'one line about the voice, not two');
  s.bar(130);
  h = (await s.schreib(1, 's("bd*5")')).hinweise;
  assert.match(h.at(-1), PLAIN, '10 bars later the plain hint again (it never went quiet)');
  s.bar(136);  // 16 bars after the call at bar 120
  h = (await s.schreib(1, 's("bd*3")')).hinweise;
  assert.match(h.at(-1), RUF, 'called again after 16 bars');
});

test('G2 a human write gets the plain hint and does not use up the call; the stream itself is not named in its own write', T, async (t) => {
  const s = await sitzung(t, 'gr2', 92);
  s.bar(120);
  const h = (await s.schreib(1, 's("bd*6")', {})).hinweise;   // no x-djk-quelle: the page
  assert.match(h.at(-1), PLAIN);
  assert.match((await s.schreib(1, 's("bd*7")')).hinweise.at(-1), RUF, 'the agent still gets its line');
  const eigen = (await s.schreib(2, 'note("e3 e3")')).hinweise;
  assert.deepEqual(eigen.filter((x) => /^stream 2 \(/.test(x)), [], 'the voice just rewritten is not called');
});

test('G2 GET /gewissen/ruf: the line once, then {zeile: null}; a call is the count of its own 16 bars', T, async (t) => {
  const s = await sitzung(t, 'gr3', 93);
  s.bar(10);
  assert.deepEqual(await s.ruf(), { zeile: null }, 'nothing far overdue');
  s.bar(120);
  const r = await s.ruf();
  assert.match(r.zeile, RUF);
  assert.deepEqual([r.strom, r.rolle, r.grenze_takte], [2, 'bass', 48]);
  assert.deepEqual(await s.ruf(), { zeile: null }, 'called a moment ago');
  s.bar(135);
  assert.deepEqual(await s.ruf(), { zeile: null }, '15 bars later');
  s.bar(136);
  assert.match((await s.ruf()).zeile, RUF);
});

test('G2 silence: a voice left alone, a closed fader, and Stop Cypher say nothing and use up nothing', T, async (t) => {
  const s = await sitzung(t, 'gr4', 94);
  s.bar(120);
  assert.equal((await s.post('/gewissen', { aktion: 'lassen', strom: 2, takte: 30 }, CYPHER)).code, 200);
  assert.deepEqual(await s.ruf(), { zeile: null }, 'left alone');
  s.bar(121);
  assert.match((await s.schreib(1, 's("bd*2")')).hinweise.filter((x) => /^stream 2 \(/.test(x)).join(), /^$/, 'not in a write either');
  s.bar(151);   // the window is over
  innen(s.o).stand.regler['erz/2/fader'] = -80;
  assert.deepEqual(await s.ruf(), { zeile: null }, 'behind a closed fader');
  innen(s.o).stand.regler['erz/2/fader'] = -6;
  s.o.setzeKiGestoppt = () => {};   // pin the state: a core's own report would undo the injected stop
  s.o.kernKiGestoppt = true;
  assert.equal(innen(s.o).kiGestoppt, true);
  assert.deepEqual(await s.ruf(), { zeile: null }, 'Stop Cypher is on');
  s.o.kernKiGestoppt = false;
  assert.match((await s.ruf()).zeile, RUF, 'positive control: nothing of the silences used up the call');
});

test('F1 a far overdue stream without an instrument is not called; with a graph on it, it is', T, async (t) => {
  const s = await live(t, 'gr5', 95);
  s.bar(1);
  await s.schreib(5, 'note("c3 c3")');   // a default pattern on a Baukasten stream without a graph
  s.bar(400);
  // the counter speaks about a Baukasten stream only while its generator lives: keep the heartbeat fresh, so the silence below is the missing instrument
  const lebt = () => fs.writeFileSync(`${s.muster}5/lebt.json`, JSON.stringify({ zeit: Date.now(), strom: 5, ziel: null }));
  lebt();
  assert.equal((await hol(`${s.url}/gewissen`).then((r) => r.json())).stand.some((x) => x.strom === 5), true, 'the counter holds stream 5');
  assert.deepEqual(await s.ruf(), { zeile: null }, 'stream 5 has no instrument');
  innen(s.o).stand.graphen_geladen['erz/5'] = 'synth-low';
  lebt();
  assert.match((await s.ruf()).zeile, /^stream 5 \(/, 'with an instrument it is called');
});
