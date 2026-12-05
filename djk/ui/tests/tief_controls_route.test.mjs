// Wave 31 G5 on the real page server: a pattern written to a stream whose graph has a sub level knob above 0, while another stream holds the bass or plays low
// voices, gets one hint with the call that closes the knob. Once per stream until the graph or the knob changes; quiet for the human's writes, silence, a knob at 0
// and a mix without anything low on another stream. The group write says it per stream. The stream processes of the group write are stand-ins.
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

const graph = (name, knoepfe) => fs.writeFileSync(path.join(process.env.CYPHERDJ_BK_ORDNER, `${name}.json`), JSON.stringify({ format: 'baukasten/2', name, stimmen: 1,
  regler_namen: Object.fromEntries(knoepfe.map(([nr, n]) => [nr, n])), knoten: [...knoepfe.map(([nr, , v]) => ({ id: `k${nr}`, art: 'regler', nr, min: 0, max: 1, vorgabe: v })), { id: 'aus', art: 'ausgang' }], kanten: [] }));
const TIEF = (strom, name, nr, wert, anderer, wie, graphName = 'pad-sub') => `stream ${strom} plays ${graphName} with its ${name} knob (${nr}) at ${wert} while stream ${anderer} ${wie}: `
  + `the graph adds low content that the kick and the bass already own. Close it with regler erz/${strom}/bk/${nr} 0.`;
const nur = (h) => (h ?? []).filter((x) => /adds low content/.test(x));
async function aufbau(t, name, versatz, bass = true) {
  const s = await live(t, name, versatz);
  graph('pad-sub', [[3, 'Cutoff', 0.5], [7, 'Sub', 0.25]]);
  graph('pad-sub2', [[4, 'Sub level', 0.5]]);
  graph('pad-nosub', [[3, 'Cutoff', 0.5], [5, 'Sub Octave', 0.5]]);
  s.o.stand.graphen_geladen = { ...s.o.stand.graphen_geladen, 'erz/3': 'pad-sub' };
  if (bass) { s.bar(10); await s.schreib(2, 'note("c2 ~ c2 ~")'); }
  s.bar(20);
  return s;
}

test('G5 the pad with a Sub knob at its default, written while stream 2 holds the bass: one hint with the knob, its value and the call; the next write is quiet', T, async (t) => {
  const s = await aufbau(t, 'tr1', 130);
  assert.deepEqual(nur(await s.schreib(3, 'note("c4 e4 g4 c5")')), [TIEF(3, 'Sub', 7, 0.25, 2, 'holds the bass')]);
  s.bar(21);
  assert.deepEqual(nur(await s.schreib(3, 'note("d4 f4 a4 d5")')), [], 'once per stream');
});

test('G5 the running knob position counts: at 0 nothing is said, and opening it again speaks again; another graph speaks again', T, async (t) => {
  const s = await aufbau(t, 'tr2', 131);
  s.o.stand.regler['erz/3/bk/7'] = 0;
  assert.deepEqual(nur(await s.schreib(3, 'note("c4 e4 g4 c5")')), [], 'the knob stands at 0');
  s.o.stand.regler['erz/3/bk/7'] = 0.5;
  s.bar(21);
  assert.deepEqual(nur(await s.schreib(3, 'note("d4 f4 a4 d5")')), [TIEF(3, 'Sub', 7, 0.5, 2, 'holds the bass')]);
  s.bar(22);
  assert.deepEqual(nur(await s.schreib(3, 'note("e4 g4 b4 e5")')), []);
  s.o.stand.regler['erz/3/bk/7'] = 0;
  s.bar(23);
  await s.schreib(3, 'note("f4 a4 c5 f5")');
  s.o.stand.regler['erz/3/bk/7'] = 0.4;
  s.bar(24);
  assert.deepEqual(nur(await s.schreib(3, 'note("g4 b4 d5 g5")')), [TIEF(3, 'Sub', 7, 0.4, 2, 'holds the bass')], 'closed and opened again: the knob changed');
  s.o.stand.graphen_geladen['erz/3'] = 'pad-sub2';
  s.bar(25);
  assert.deepEqual(nur(await s.schreib(3, 'note("a4 c5 e5 a5")')), [TIEF(3, 'Sub level', 4, 0.5, 2, 'holds the bass', 'pad-sub2')], 'another graph');
});

test('G5 quiet: the human, silence, a graph without a sub level knob (Sub Octave shapes), and a mix with nothing low on another stream', T, async (t) => {
  const s = await aufbau(t, 'tr3', 132);
  assert.deepEqual(nur(await s.schreib(3, 'note("c4 e4 g4 c5")', {})), [], 'the human is not hinted and does not use it up');
  assert.deepEqual(nur(await s.schreib(3, 'silence')), [], 'silence');
  s.o.stand.graphen_geladen['erz/3'] = 'pad-nosub';
  s.bar(21);
  assert.deepEqual(nur(await s.schreib(3, 'note("d4 f4 a4 d5")')), [], 'Sub Octave adds nothing');
  s.o.stand.graphen_geladen['erz/3'] = 'pad-sub';
  s.bar(22);
  assert.deepEqual(nur(await s.schreib(3, 'note("e4 g4 b4 e5")')).length, 1, 'none of the quiet writes used it up');
  const s2 = await aufbau(t, 'tr3b', 133, false);
  assert.deepEqual(nur(await s2.schreib(3, 'note("c4 e4 g4 c5")')), [], 'no other stream plays anything');
});

test('G5 another stream that is no bass but plays only low voices counts', T, async (t) => {
  const s = await aufbau(t, 'tr4', 134, false);
  graph('synth-low', [[1, 'Cutoff', 0.5]]);
  s.o.stand.graphen_geladen['erz/2'] = 'synth-low';   // a figure by its name: the role is not bass
  s.bar(10);
  await s.schreib(2, 'note("c1 ~ c1 ~")');
  s.bar(20);
  assert.deepEqual(nur(await s.schreib(3, 'note("c4 e4 g4 c5")')), [TIEF(3, 'Sub', 7, 0.25, 2, 'plays low voices')]);
});

test('G5 a pattern on a Baukasten stream without a graph plays nothing: it is not another low stream; with a graph on it, it is', T, async (t) => {
  const s = await aufbau(t, 'tr6', 136, false);
  s.bar(10);
  await s.schreib(5, 'note("c1 ~ c1 ~")');
  s.bar(20);
  assert.deepEqual(nur(await s.schreib(3, 'note("c4 e4 g4 c5")')), [], 'stream 5 has no instrument');
  graph('synth-low', [[1, 'Cutoff', 0.5]]);
  s.o.stand.graphen_geladen['erz/5'] = 'synth-low';
  s.bar(30);
  assert.deepEqual(nur(await s.schreib(3, 'note("c4 e4 g4 c5 e5")')), [TIEF(3, 'Sub', 7, 0.25, 5, 'plays low voices')]);
});

test('G5 the group write says it per stream', T, async (t) => {
  const s = await aufbau(t, 'tr5', 135);
  const h = await s.gruppe([{ strom: 3, text: 'note("c4 e4 g4 c5")' }, { strom: 1, text: 's("bd*4")' }]);
  assert.deepEqual(nur(h[3]), [TIEF(3, 'Sub', 7, 0.25, 2, 'holds the bass')]);
  assert.deepEqual(nur(h[1]), []);
  s.bar(22);
  assert.deepEqual(nur((await s.gruppe([{ strom: 3, text: 'note("d4 f4 a4 d5")' }]))[3]), [], 'once per stream');
});
