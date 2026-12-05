// Plan strudel-common-bar task 3: POST /strudel/gruppe against the real page server with a real check child; the stream processes are
// stand-ins: the test writes their status.json.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { belegeTestInstanz } from './support/instance.mjs';
import { echterServer } from './support/echter_server.mjs';

belegeTestInstanz();
process.env.CYPHERDJ_STRUDEL_ZEITLIMIT_MS = '30000';   // the 2 s wall-clock check child loses on a starved core (CI 392: a 400 time limit); the cap only bounds a hang
const T = { timeout: 300_000 };
const CYPHER = { 'x-djk-quelle': 'cypher' };
const BPM = 240;   // 4 beats per second: a landing bar is one second away at most
const tackt = (o, beat = 100) => { o.kern.uhr = { sample: 0, mono_ns: Number(process.hrtime.bigint()), beat, bpm: BPM, bpm_pro_s: 0 }; };
const live = async (t, name) => {
  const s = await echterServer(t, name, 20);
  await s.o.proj.sitzung.liveOeffnen('andreas');
  tackt(s.o);
  const ordner = (st) => (st === 1 ? s.muster : `${s.muster}${st}`);
  return { ...s, ordner };
};
const liesJson = (d) => { try { return JSON.parse(fs.readFileSync(d, 'utf8')); } catch { return null; } };
const schlafe = (ms) => new Promise((f) => setTimeout(f, ms));
// the stand-in of a stream process: waits for the group pair, then writes the status of the chosen outcome
function attrappe(ordner, modus, nr = 1) {
  let aus = false;
  (async () => {
    while (!aus) {
      const v = liesJson(path.join(ordner, 'strom1.von.json'));
      if (v?.gruppe && typeof v.ziel_beat === 'number') {
        const basis = { fehler: null, taub: [], taub_muster: null };
        const status = modus === 'landet' ? { nr: nr + 1, ab_beat: v.ziel_beat, ...basis, gruppe: v.gruppe }
          : { nr, ab_beat: 0, ...basis, verpasst: { gruppe: v.gruppe, ziel_beat: v.ziel_beat, beat: 1 } };
        if (modus !== 'nie') fs.writeFileSync(path.join(ordner, 'status.json'), JSON.stringify(status));
        return;
      }
      await schlafe(10);
    }
  })();
  return () => { aus = true; };
}
const liste = (wurzel) => {   // every file of every stream folder with content and mtime
  const r = {};
  for (const d of fs.readdirSync(path.dirname(wurzel))) {
    const voll = path.join(path.dirname(wurzel), d);
    if (!voll.startsWith(wurzel) || !fs.statSync(voll).isDirectory()) continue;
    for (const f of fs.readdirSync(voll)) { const p = path.join(voll, f); r[p] = `${fs.readFileSync(p, 'utf8')}@${fs.statSync(p).mtimeMs}`; }
  }
  return r;
};
const MUSTER = (strom, text) => ({ strom, text });

test('three good patterns: equal ziel_beat and gruppe in all folders, one answer with the same ab_beat and the bar', T, async (t) => {
  const s = await live(t, 'sg1');
  const stopps = [1, 2, 5].map((st) => attrappe(s.ordner(st), 'landet'));
  const r = await s.post('/strudel/gruppe', { muster: [MUSTER(1, 's("bd*4")'), MUSTER(2, 'note("c2")'), MUSTER(5, 'note("c3")')] });
  stopps.forEach((f) => f());
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.ok, true);
  const von = [1, 2, 5].map((st) => liesJson(`${s.ordner(st)}/strom1.von.json`));
  assert.ok(von.every((v) => v.ziel_beat === von[0].ziel_beat && v.gruppe === von[0].gruppe && v.gruppe === r.j.gruppe));
  assert.equal(r.j.ab_beat, von[0].ziel_beat);
  assert.equal(r.j.ab_beat % 4, 0);
  assert.equal(r.j.takt, r.j.ab_beat / 4 + 1);
  assert.ok(r.j.ab_beat > 100.25, 'past the bound');
  assert.deepEqual(r.j.stroeme.map((x) => [x.strom, x.nr, x.ab_beat]), [[1, 2, r.j.ab_beat], [2, 2, r.j.ab_beat], [5, 2, r.j.ab_beat]]);
  assert.equal(fs.readFileSync(`${s.ordner(2)}/strom1.js`, 'utf8'), 'note("c2")\n');
  assert.ok(s.log.some((z) => z.typ === 'muster_gruppe' && z.gruppe === r.j.gruppe && z.verpasst.length === 0));
});

test('W23 M2 the group answer carries the Strudel warnings per landed stream; a clean pattern has an empty list', T, async (t) => {
  const s = await live(t, 'sg1h');
  const stopps = [1, 2].map((st) => attrappe(s.ordner(st), 'landet'));
  const r = await s.post('/strudel/gruppe', { muster: [MUSTER(1, 'n("0 2").add("<0 3>").scale("C3:major")'), MUSTER(2, 'note("c2")')] });
  stopps.forEach((f) => f());
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const eins = r.j.stroeme.find((x) => x.strom === 1), zwei = r.j.stroeme.find((x) => x.strom === 2);
  assert.ok(Array.isArray(eins.hinweise) && eins.hinweise.some((h) => /^Strudel: .*arithmetic on control pattern/.test(h)), JSON.stringify(eins));
  assert.deepEqual(zwei.hinweise, []);
});

test('one broken pattern among three: 400 naming the stream, NO folder changed (content and mtime)', T, async (t) => {
  const s = await live(t, 'sg2');
  fs.mkdirSync(s.ordner(2), { recursive: true });
  fs.writeFileSync(`${s.ordner(2)}/strom1.js`, 'note("c1")\n');
  const vor = liste(s.muster);
  await schlafe(30);
  const r = await s.post('/strudel/gruppe', { muster: [MUSTER(1, 's("bd*4")'), MUSTER(2, 's("bd*4")\n  .gain('), MUSTER(5, 'note("c3")')] });
  assert.equal(r.code, 400, JSON.stringify(r.j));
  assert.equal(r.j.strom, 2);
  assert.match(r.j.fehler, /^Line \d+/);
  assert.deepEqual(liste(s.muster), vor);
  assert.equal(fs.existsSync(`${s.ordner(1)}/strom1.js`), false);
  assert.equal(fs.existsSync(s.ordner(5)), false);
});

test('refusals before any compile: a stream twice, empty and too long lists, bad entries; nothing written', T, async (t) => {
  const s = await live(t, 'sg3');
  let r = await s.post('/strudel/gruppe', { muster: [MUSTER(1, 'a'), MUSTER(1, 'b')] });
  assert.deepEqual([r.code, r.j.fehler], [400, 'gruppe']);
  r = await s.post('/strudel/gruppe', { muster: [] });
  assert.deepEqual([r.code, r.j.fehler], [400, 'gruppe']);
  r = await s.post('/strudel/gruppe', { muster: [1, 2, 3, 5, 6, 7, 9, 10, 1].map((st) => MUSTER(st, 'a')) });
  assert.deepEqual([r.code, r.j.fehler], [400, 'gruppe']);
  r = await s.post('/strudel/gruppe', { muster: [MUSTER(4, 'a')] });
  assert.deepEqual([r.code, r.j.fehler], [400, 'strom']);
  r = await s.post('/strudel/gruppe', { muster: [{ strom: 2 }] });
  assert.deepEqual([r.code, r.j.fehler, r.j.strom], [400, 'kein_text', 2]);
  r = await s.post('/strudel/gruppe', { muster: [{ strom: 2, text: 'a', bezeichnung: '' }] });
  assert.deepEqual([r.code, r.j.fehler, r.j.strom], [400, 'bezeichnung', 2]);
  assert.equal(fs.existsSync(s.ordner(2)), false);
});

test('no clock: 409 keine_uhr and nothing written', T, async (t) => {
  const s = await live(t, 'sg4');
  s.o.kern.uhr = null;
  const r = await s.post('/strudel/gruppe', { muster: [MUSTER(1, 's("bd*4")')] });
  assert.deepEqual([r.code, r.j.fehler], [409, 'keine_uhr']);
  assert.equal(fs.existsSync(`${s.ordner(1)}/strom1.js`), false);
});

test('Cypher with AUTO off on one stream: 409 auto_aus with strom, nothing written; Andreas may write that stream', T, async (t) => {
  const s = await live(t, 'sg5');
  assert.equal((await s.post('/strudel/autonom', { strom: 2, an: false })).code, 200);
  const vor = liste(s.muster);
  let r = await s.post('/strudel/gruppe', { muster: [MUSTER(1, 's("bd*4")'), MUSTER(2, 'note("c2")')] }, CYPHER);
  assert.deepEqual([r.code, r.j.fehler, r.j.strom], [409, 'auto_aus', 2]);
  assert.deepEqual(liste(s.muster), vor);
  assert.equal(fs.existsSync(`${s.ordner(1)}/strom1.js`), false);
  const stopp = attrappe(s.ordner(2), 'landet');
  r = await s.post('/strudel/gruppe', { muster: [MUSTER(2, 'note("c2")')] });
  stopp();
  assert.equal(r.code, 200, JSON.stringify(r.j));
});

test('a stream reports verpasst: the answer lists it, its folder holds the previous text with bleibt_nr', T, async (t) => {
  const s = await live(t, 'sg6');
  fs.mkdirSync(s.ordner(2), { recursive: true });
  fs.writeFileSync(`${s.ordner(2)}/strom1.js`, 'note("c1")\n');
  fs.writeFileSync(`${s.ordner(2)}/strom1.von.json`, JSON.stringify({ von: 'cypher', zeit: 5, bezeichnung: 'alt', versatz: 2 }));
  fs.writeFileSync(`${s.ordner(2)}/status.json`, JSON.stringify({ nr: 3, ab_beat: 8, fehler: null }));
  fs.mkdirSync(s.ordner(1), { recursive: true });
  fs.writeFileSync(`${s.ordner(1)}/strom1.von.json`, JSON.stringify({ von: 'andreas', zeit: 4, versatz: 3 }));
  const stopps = [attrappe(s.ordner(1), 'landet'), attrappe(s.ordner(2), 'verpasst', 3)];
  const r = await s.post('/strudel/gruppe', { muster: [MUSTER(1, 's("bd*4")'), MUSTER(2, 'note("c2")')] });
  stopps.forEach((f) => f());
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.ok, true);
  assert.equal(r.j.stroeme[0].strom, 1);
  assert.equal(r.j.stroeme[0].ab_beat, r.j.ab_beat);
  assert.deepEqual(r.j.stroeme[1], { strom: 2, verpasst: 'verpasst' });
  assert.equal(fs.readFileSync(`${s.ordner(2)}/strom1.js`, 'utf8'), 'note("c1")\n');
  assert.deepEqual(liesJson(`${s.ordner(2)}/strom1.von.json`), { von: 'cypher', zeit: 5, bezeichnung: 'alt', versatz: 2, bleibt_nr: 3 }, 'the restore keeps the phase offset');
  assert.equal(fs.readFileSync(`${s.ordner(1)}/strom1.js`, 'utf8'), 's("bd*4")\n', 'the landed stream keeps the group text');
  assert.deepEqual(s.log.find((z) => z.typ === 'muster_gruppe').verpasst, [2]);
});

test('a stream with no previous file that misses: both files are removed', T, async (t) => {
  const s = await live(t, 'sg7');
  const stopp = attrappe(s.ordner(3), 'verpasst', 0);
  const r = await s.post('/strudel/gruppe', { muster: [MUSTER(3, 'note("c2")')] });
  stopp();
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.stroeme, [{ strom: 3, verpasst: 'verpasst' }]);
  assert.equal(fs.existsSync(`${s.ordner(3)}/strom1.js`), false);
  assert.equal(fs.existsSync(`${s.ordner(3)}/strom1.von.json`), false);
});

test('a single POST /strudel sent while the group waits lands after the group writes and is NOT overwritten by a later restore', T, async (t) => {
  const s = await live(t, 'sg8');
  fs.mkdirSync(s.ordner(2), { recursive: true });
  fs.writeFileSync(`${s.ordner(2)}/strom1.js`, 'note("c1")\n');
  const gruppeAntwort = s.post('/strudel/gruppe', { muster: [MUSTER(2, 'note("gruppe")')] });   // no stand-in: stream 2 never answers
  // wait for the CONDITION (the group wrote its pair); the cap only bounds a real hang: the check child of the group needs more than the old 4 s on a starved runner
  for (let i = 0; i < 6000 && !liesJson(`${s.ordner(2)}/strom1.von.json`)?.gruppe; i++) await schlafe(10);
  assert.equal(fs.readFileSync(`${s.ordner(2)}/strom1.js`, 'utf8'), 'note("gruppe")\n');
  const einzel = await s.post('/strudel', { strom: 2, text: 'note("einzeln")' });
  assert.equal(einzel.code, 200, JSON.stringify(einzel.j));
  const r = await gruppeAntwort;
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.stroeme, [{ strom: 2, verpasst: 'keine_antwort' }]);
  assert.equal(fs.readFileSync(`${s.ordner(2)}/strom1.js`, 'utf8'), 'note("einzeln")\n', 'the newer single PLAY stays');
  assert.equal(liesJson(`${s.ordner(2)}/strom1.von.json`).bleibt_nr, undefined);
});

test('POST /strudel is unchanged: one pattern, one answer, no group fields in its file', T, async (t) => {
  const s = await live(t, 'sg9');
  const r = await s.post('/strudel', { strom: 2, text: 'note("c2")' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const v = liesJson(`${s.ordner(2)}/strom1.von.json`);
  assert.equal(v.ziel_beat, undefined);
  assert.equal(v.gruppe, undefined);
});
