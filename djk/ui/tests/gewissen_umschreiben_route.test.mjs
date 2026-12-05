// Wave 31 G3 on the real page server: the third write to one stream by the agent within 8 bars gets one hint with the count and the span and the one call
// that helps (`pruefen: true`). Quiet for two writes, for the human's writes, for silence, for the dry run and after it spoke; the group write says the same per
// stream. The stream processes of the group write are stand-ins: the test writes their status.json.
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
const liesJson = (d) => { try { return JSON.parse(fs.readFileSync(d, 'utf8')); } catch { return null; } };
const schlafe = (ms) => new Promise((f) => setTimeout(f, ms));
const live = async (t, name, versatz) => {
  const s = await echterServer(t, name, versatz);
  assert.equal((await s.o.proj.sitzung.liveOeffnen('andreas')).code, 200);
  s.bar = (n) => { s.o.kern.uhr = { sample: 0, mono_ns: Number(process.hrtime.bigint()), beat: (n - 1) * 4, bpm: 128, bpm_pro_s: 0 }; };
  s.schreib = async (strom, text, kopf = CYPHER) => { const r = await s.post('/strudel', { strom, text }, kopf); assert.equal(r.code, 200, JSON.stringify(r)); return r.j.hinweise; };
  s.ordner = (st) => (st === 1 ? s.muster : `${s.muster}${st}`);
  s.gruppe = async (muster) => {
    const aus = muster.map((m) => {
      const ordner = s.ordner(m.strom);
      const alt = liesJson(path.join(ordner, 'strom1.von.json'))?.gruppe ?? null;
      let ende = false;
      (async () => {
        while (!ende) {
          const v = liesJson(path.join(ordner, 'strom1.von.json'));
          if (v?.gruppe && v.gruppe !== alt && typeof v.ziel_beat === 'number') {
            fs.writeFileSync(path.join(ordner, 'status.json'), JSON.stringify({ nr: 2, ab_beat: v.ziel_beat, fehler: null, taub: [], taub_muster: null, gruppe: v.gruppe }));
            return;
          }
          await schlafe(10);
        }
      })();
      return () => { ende = true; };
    });
    const r = await s.post('/strudel/gruppe', { muster }, CYPHER);
    aus.forEach((f) => f());
    assert.equal(r.code, 200, JSON.stringify(r.j));
    return Object.fromEntries(r.j.stroeme.map((x) => [x.strom, x.hinweise]));
  };
  return s;
};
const CHURN = (strom, n, takte) => `stream ${strom}: ${n} writes in ${takte} ${takte === 1 ? 'bar' : 'bars'}. Try the next one with pruefen: true (it evaluates and writes nothing) and write once, when it is the one you want.`;
const nur = (h) => h.filter((x) => /writes in \d+ bars?\./.test(x));

test('G3 the third write of one stream within 8 bars carries the hint; the first two and the writes after it are quiet', T, async (t) => {
  const s = await live(t, 'um1', 90);
  s.bar(10);
  assert.deepEqual(nur(await s.schreib(3, 'note("c4 ~ ~ ~")')), []);
  s.bar(13);
  assert.deepEqual(nur(await s.schreib(3, 'note("e4 ~ ~ ~")')), [], 'two writes');
  s.bar(16);
  assert.deepEqual(nur(await s.schreib(3, 'note("g4 ~ ~ ~")')), [CHURN(3, 3, 6)]);
  s.bar(17);
  assert.deepEqual(nur(await s.schreib(3, 'note("a4 ~ ~ ~")')), [], 'the fourth write inside the window is quiet');
  s.bar(60);
  assert.deepEqual(nur(await s.schreib(3, 'note("b4 ~ ~ ~")')), [], 'a lone write much later');
});

test('G3 silence, the human\'s writes, the same music again and the dry run do not count', T, async (t) => {
  const s = await live(t, 'um2', 91);
  s.bar(10);
  await s.schreib(3, 'note("c4 ~ ~ ~")');
  s.bar(11);
  await s.schreib(3, 'note("e4 ~ ~ ~")', {});          // the human writes
  s.bar(12);
  await s.schreib(3, 'note("e4 ~ ~ ~")');              // the same music: no new material, no write
  const still = await s.schreib(3, 'silence');
  assert.deepEqual(nur(still), [], 'silence is never hinted');
  s.bar(13);
  const probe = await s.post('/strudel', { strom: 3, text: 'note("f4 ~ ~ ~")', pruefen: true }, CYPHER);
  assert.deepEqual(nur(probe.j.hinweise), [], 'the dry run writes nothing and is not counted');
  s.bar(14);
  assert.deepEqual(nur(await s.schreib(3, 'note("g4 ~ ~ ~")')), [], 'two counted writes of the agent: the first and this one (restart after silence)');
  s.bar(15);
  assert.deepEqual(nur(await s.schreib(3, 'note("a4 ~ ~ ~")')), [CHURN(3, 3, 5)], 'now the third counted write');
});

test('G3 the group write says it per stream; another stream of the group with fewer writes is quiet', T, async (t) => {
  const s = await live(t, 'um3', 92);
  const M = (strom, text) => ({ strom, text });
  s.bar(10);
  await s.gruppe([M(3, 'note("c4 ~ ~ ~")'), M(1, 's("bd*4")')]);
  s.bar(12);
  await s.gruppe([M(3, 'note("e4 ~ ~ ~")')]);
  s.bar(14);
  const h = await s.gruppe([M(3, 'note("g4 ~ ~ ~")'), M(1, 's("bd*4, hh*8")')]);
  assert.deepEqual(nur(h[3]), [CHURN(3, 3, 4)]);
  assert.deepEqual(nur(h[1]), [], 'stream 1 was written twice');
});
