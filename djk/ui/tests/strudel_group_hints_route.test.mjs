// Wave 29 J4 on the real page server: the hints of the group write (POST /strudel/gruppe) that the single write already gave. Wave 28 G2 (several pitches on a
// graph that plays one pitch) and wave 28 S1 (the write replaces a part that is playing), within the limit of three hints per stream. The stream processes
// are stand-ins: the test writes their status.json.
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
  s.ordner = (st) => (st === 1 ? s.muster : `${s.muster}${st}`);
  // the group write: every stream folder gets a stand-in that lands the NEW group pair (the folders keep the pair of the write before)
  s.gruppe = async (muster, kopf = CYPHER) => {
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
    const r = await s.post('/strudel/gruppe', { muster }, kopf);
    aus.forEach((f) => f());
    assert.equal(r.code, 200, JSON.stringify(r.j));
    return Object.fromEntries(r.j.stroeme.map((x) => [x.strom, x.hinweise]));
  };
  return s;
};
const ERSETZT = /^stream 3 played this material for (\d+) bars: the write replaces it at the next bar\. To add a voice keep the old line and stack the new one; replace a running part only when the human asked for it or after preparing it for 8 to 16 bars\.$/;
const M = (strom, text) => ({ strom, text });

test('S1 the group write that replaces what a stream plays names the bars; a stream that was not playing, an identical pattern and a stream not replaced say nothing', T, async (t) => {
  const s = await live(t, 'gh1', 80);
  s.bar(10);
  const erst = await s.gruppe([M(3, 'note("c4 ~ ~ ~")'), M(1, 's("bd*4")')]);
  assert.deepEqual(erst, { 3: [], 1: [] }, 'nothing was playing: nothing is replaced');
  s.bar(60);
  const h = await s.gruppe([M(3, 'note("e4 ~ ~ ~")'), M(1, 's("bd*4")')]);
  assert.equal(h[3].length, 1, JSON.stringify(h));
  assert.match(h[3][0], ERSETZT);
  assert.equal(Number(ERSETZT.exec(h[3][0])[1]), 50);
  assert.deepEqual(h[1], [], 'the same pattern again replaces nothing');
});

test('S1 a correction of the same writer within 4 bars has no hint on the group write; the human writing in between makes the next write a replacement', T, async (t) => {
  const s = await live(t, 'gh2', 81);
  s.bar(10);
  await s.gruppe([M(3, 'note("c4 ~ ~ ~")'), M(2, 'note("c2 ~ ~ ~")')]);
  s.bar(60);
  assert.equal((await s.gruppe([M(3, 'note("e4 ~ ~ ~")'), M(2, 'note("c2 ~ ~ ~")')]))[3].length, 1);
  s.bar(62);
  assert.deepEqual((await s.gruppe([M(3, 'note("g4 ~ ~ ~")'), M(2, 'note("c2 ~ ~ ~")')]))[3], [], 'two bars after the last write: a correction');
  s.bar(80);
  await s.gruppe([M(3, 'note("a4 ~ ~ ~")'), M(2, 'note("c2 ~ ~ ~")')], {});   // the human writes
  s.bar(82);
  const h = (await s.gruppe([M(3, 'note("b4 ~ ~ ~")'), M(2, 'note("c2 ~ ~ ~")')]))[3];
  assert.equal(h.length, 1, JSON.stringify(h));
  assert.match(h[0], /^stream 3 played this material for 2 bars: /);
});

test('S1 writing silence on the group write says nothing', T, async (t) => {
  const s = await live(t, 'gh3', 82);
  s.bar(10);
  await s.gruppe([M(3, 'note("c4 ~ ~ ~")'), M(1, 's("bd*4")')]);
  s.bar(60);
  assert.deepEqual((await s.gruppe([M(3, 'silence'), M(1, 's("bd*4")')]))[3], []);
});

test('G2 the group write says that a graph plays one pitch until a key follow knob is opened; one pitch and a following graph say nothing', T, async (t) => {
  const s = await live(t, 'gh4', 83);
  const rezepte = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..', 'instruments', 'modular_dsp', 'demos', 'recipes');
  for (const n of ['percussion-tom', 'lead-fm']) fs.copyFileSync(path.join(rezepte, `${n}.json`), path.join(process.env.CYPHERDJ_BK_ORDNER, `${n}.json`));
  s.o.stand.graphen_geladen = { ...s.o.stand.graphen_geladen, 'erz/2': 'percussion-tom', 'erz/3': 'lead-fm' };
  s.bar(10);
  const melodie = 'note("c3 e3 g3 c3")';
  const h = await s.gruppe([M(2, melodie), M(3, melodie)]);
  assert.deepEqual(h[2], ['stream 2 carries the graph percussion-tom, which plays every note at one pitch until knob 6 Key follow is opened: this pattern writes 3 different pitches. Open the knob with regler erz/2/bk/6 1, or write one pitch.']);
  assert.deepEqual(h[3], [], 'a graph that follows the keys: nothing');
  const eins = await s.gruppe([M(2, 'note("c3 ~ ~ ~")'), M(3, melodie)]);
  assert.deepEqual(eins[2], [], 'one pitch: nothing');
});

const NOTEN = (nr, ton) => Array.from({ length: 16 }, (_, i) => (nr.includes(i + 1) ? ton : '~')).join(' ');
const BASS = `note("${NOTEN([2, 5, 8, 11, 14], 'g1')}")`;
const CONGA = `note("${NOTEN([13], 'c2')}")`;

test('at most three hints per stream on the group write: the clashes of the step map come first, S1 takes the place left, and none is the fourth', T, async (t) => {
  const s = await live(t, 'gh5', 84);
  s.o.setzeGraphenGeladen({ 'erz/9': 'conga' });
  s.bar(10);
  await s.gruppe([M(2, BASS), M(9, CONGA), M(1, 's("bd*4")')]);
  s.bar(60);
  const h = await s.gruppe([M(2, BASS), M(9, CONGA), M(1, 's("bd*4, hh*8")')]);
  assert.equal(h[1].length, 3, JSON.stringify(h[1]));
  assert.match(h[1][0], /^Low hits together on step 5: /);
  assert.match(h[1][1], /^Low hits together on step 13: /);
  assert.match(h[1][2], /^stream 1 played this material for 50 bars: the write replaces it/);
  assert.equal(h[2].concat(h[9]).some((x) => /the write replaces it/.test(x)), false);
  s.bar(80);
  const drei = await s.gruppe([M(2, BASS), M(9, CONGA), M(1, 's("bd*4, hh*16, cp*16, rim*16")')]);
  assert.ok(drei[1].length <= 3, JSON.stringify(drei[1]));
  assert.equal(drei[1].some((x) => /the write replaces it/.test(x)), false, 'three findings of the step map fill the three places');
});

// Wave 30 R4: since wave 29 the group write passes its writer to the counter, so a single write of the same writer within four bars after a group write is a
// correction (no replace hint); another writer's single write at the same distance is a replacement.
test('R4 a single write by the same writer within 4 bars after a group write is a correction: no replace hint; another writer gets the hint', T, async (t) => {
  const s = await live(t, 'gh4', 84);
  const einzeln = async (strom, text, kopf) => { const r = await s.post('/strudel', { strom, text }, kopf); assert.equal(r.code, 200, JSON.stringify(r.j)); return r.j.hinweise; };
  s.bar(10);
  await s.gruppe([M(3, 'note("c4 ~ ~ ~")')]);
  s.bar(60);
  const ers = await s.gruppe([M(3, 'note("e4 ~ ~ ~")')]);
  assert.equal(ers[3].length, 1, 'the group write replaces material of 50 bars: the hint');
  s.bar(62);
  assert.deepEqual(await einzeln(3, 'note("g4 ~ ~ ~")', CYPHER), [], 'same writer, two bars after the group write: a correction');
  // negative controls: another writer's single write two bars after the agent's group write, and the same writer's write after more than four bars
  s.bar(70);
  await s.gruppe([M(3, 'note("a4 ~ ~ ~")')]);   // the agent's group write (eight bars after its last write: it replaces, the answer is not looked at here)
  s.bar(72);
  const h = await einzeln(3, 'note("b4 ~ ~ ~")', {});   // the human writes two bars later
  assert.equal(h.length, 1, JSON.stringify(h));
  assert.match(h[0], /^stream 3 played this material for 2 bars: /, 'another writer: the write replaces and says so');
  s.bar(74);
  const spaet = await einzeln(3, 'note("c5 ~ ~ ~")', {});
  assert.equal(spaet.length, 0, 'the human again two bars after the human: a correction');
  s.bar(90);
  const lang = await einzeln(3, 'note("d5 ~ ~ ~")', {});
  assert.equal(lang.length, 1, 'more than four bars after the last write by the same writer: a replacement again');
});
