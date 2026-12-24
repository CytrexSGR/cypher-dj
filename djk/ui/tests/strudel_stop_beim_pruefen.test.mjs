// QH-4: Stop Cypher pressed while a pattern of Cypher is still being checked: nothing is written. Real in-process page server, real check process.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { echterServer } from './support/echter_server.mjs';
import { belegeTestInstanz } from './support/instance.mjs';

belegeTestInstanz();
process.env.CYPHERDJ_STRUDEL_ZEITLIMIT_MS = '60000';
const CYPHER = { 'x-djk-quelle': 'cypher' };

const offen = async (t, name, versatz) => {
  const s = await echterServer(t, name, versatz);
  s.o.kern.uhr = { beat: 16, bpm: 128, mono_ns: 0 };
  assert.equal((await s.post('/live/oeffnen', {})).code, 200);
  return s;
};
const datei = (s, strom) => path.join(s.o.musterOrdner(strom), 'strom1.js');

test('a single write: Stop Cypher while the check runs, nothing is written; released, the next write goes through', async (t) => {
  const s = await offen(t, 'sbp1', 27);
  assert.equal(fs.existsSync(s.o.musterOrdner(7)), false, 'the folder is made right before the check starts');
  const lauf = s.post('/strudel', { strom: 7, text: 'note("c2")' }, CYPHER);
  while (!fs.existsSync(s.o.musterOrdner(7))) await new Promise((ok) => setImmediate(ok));
  s.o.setzeHandBremse(true);
  const r = await lauf;
  assert.deepEqual([r.code, r.j.fehler], [409, 'ki_gestoppt'], JSON.stringify(r.j));
  assert.equal(fs.existsSync(datei(s, 7)), false);
  s.o.setzeHandBremse(false);
  const n = await s.post('/strudel', { strom: 7, text: 'note("d2")' }, CYPHER);
  assert.equal(n.code, 200, JSON.stringify(n.j));
  assert.match(fs.readFileSync(datei(s, 7), 'utf8'), /d2/, 'the marker of the earlier stop blocks nothing');
});

test('a group: Stop Cypher while the patterns are checked, or while a strom track is made, nothing is written', async (t) => {
  const s = await offen(t, 'sbp2', 28);
  const gruppe = (a, b) => ({ muster: [{ strom: 2, text: a }, { strom: 3, text: b }] });
  // single writes: they give the streams their strom tracks (no stream process runs here, a group write would be taken back)
  for (const [strom, text] of [[2, 'note("a1")'], [3, 'note("a2")']]) assert.equal((await s.post('/strudel', { strom, text })).code, 200);
  const spielt = () => [2, 3].map((n) => fs.readFileSync(datei(s, n), 'utf8').trim());
  for (const haken of ['gewissenSehen', 'sorgeFuerStromSpur']) {   // after the check, and between the two awaits of the write itself
    const alt = s.o[haken].bind(s.o);
    s.o[haken] = (...x) => { s.o.setzeHandBremse(true); return alt(...x); };
    const r = await s.post('/strudel/gruppe', gruppe('note("c2")', 'note("e3")'), CYPHER);
    s.o[haken] = alt;
    assert.deepEqual([r.code, r.j.fehler], [409, 'ki_gestoppt'], `${haken}: ${JSON.stringify(r.j)}`);
    assert.deepEqual(spielt(), ['note("a1")', 'note("a2")'], haken);
    s.o.setzeHandBremse(false);
  }
});
