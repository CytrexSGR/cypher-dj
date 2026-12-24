// Wave 26 V3: POST /strudel and POST /strudel/gruppe carry the findings of the step map that the NEW pattern takes part in, as hints, after the hints of
// wave 25. Real page server, real check children; the stream processes are stand-ins. The pure part (hints per stream of a map) is pinned in schritte_befunde.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { belegeTestInstanz } from './support/instance.mjs';
import { echterServer } from './support/echter_server.mjs';
process.env.CYPHERDJ_STRUDEL_ZEITLIMIT_MS = '60000';   // the 2 s limit of the pattern check child is a load limit, not what these tests examine

belegeTestInstanz();
const T = { timeout: 300_000 };
const live = async (t, name, versatz) => {
  const s = await echterServer(t, name, versatz);
  assert.equal((await s.o.proj.sitzung.liveOeffnen('andreas')).code, 200);
  return s;
};
const hinweise = async (s, strom, text) => {
  const r = await s.post('/strudel', { strom, text });
  assert.equal(r.code, 200, JSON.stringify(r));
  return r.j.hinweise;
};
const NOTEN = (nr, ton) => Array.from({ length: 16 }, (_, i) => (nr.includes(i + 1) ? ton : '~')).join(' ');
const BASS = `note("${NOTEN([2, 5, 8, 11, 14], 'g1')}")`;
const CONGA = `note("${NOTEN([13], 'c2')}")`;

test('a bass written on the kick names the clash; the first write of the kick alone says nothing', T, async (t) => {
  const s = await live(t, 'ss1', 40);
  assert.deepEqual(await hinweise(s, 1, 's("bd*4")'), []);
  const h = await hinweise(s, 2, BASS);
  assert.equal(h.length, 1, JSON.stringify(h));
  assert.match(h[0], /^Low hits together on step 5: stream 1 bd and stream 2 g1 49 Hz\. Move the note off that step or raise it to c3 or above/);
});

test('the kick written over a playing bass takes part in the same clash, so it names it too', T, async (t) => {
  const s = await live(t, 'ss2', 41);
  await hinweise(s, 2, BASS);
  const h = await hinweise(s, 1, 's("bd*4")');
  assert.equal(h.length, 1, JSON.stringify(h));
  assert.match(h[0], /^Low hits together on step 5: stream 1 bd and stream 2 g1 49 Hz\./);
});

test('writing silence gives none, and a write that is not in a clash does not carry the clash between the others', T, async (t) => {
  const s = await live(t, 'ss3', 42);
  await hinweise(s, 1, 's("bd*4")');
  assert.equal((await hinweise(s, 2, BASS)).length, 1);
  assert.deepEqual(await hinweise(s, 2, 'silence'), [], 'silence takes part in nothing');
  await hinweise(s, 2, BASS);
  assert.deepEqual(await hinweise(s, 3, 'note("c4 ~ ~ ~")'), [], 'the clash is between stream 1 and 2; stream 3 is not in it');
});

test('a heavy write gets at most three hints of wave 26: the clashes first, then the density', T, async (t) => {
  const s = await live(t, 'ss4', 43);
  s.o.setzeGraphenGeladen({ 'erz/9': 'conga' });
  await hinweise(s, 2, BASS);
  await hinweise(s, 9, CONGA);
  const h = await hinweise(s, 1, 's("bd*4, hh*16, cp*16, rim*16")');
  assert.equal(h.length, 3, JSON.stringify(h));
  assert.match(h[0], /^Low hits together on step 5: stream 1 bd and stream 2 g1 49 Hz\./);
  assert.match(h[1], /^Low hits together on step 13: stream 1 bd and stream 9 c2 65 Hz\./);
  assert.match(h[2], /^\d+ hits per bar above the low end \(limit 28\)/, 'dense above the low end comes before the voices without a hole');
});

test('a stream that cannot sound the pattern gets the hint of wave 25 and no map hint', T, async (t) => {
  const s = await live(t, 'ss5', 44);
  await hinweise(s, 1, 's("bd*4")');
  const h = await hinweise(s, 6, `note("${NOTEN([5], 'g1')}")`);
  assert.equal(h.length, 1, JSON.stringify(h));
  assert.match(h[0], /^stream 6 has no instrument: nothing will sound\./);
});

// Strudel survives an error while a pattern is queried: it logs it and plays nothing. Such a write is refused, not answered with ok and a hint.
test('a pattern that fails only when queried is refused by the single write, the group write and the dry run, and nothing is written', T, async (t) => {
  const s = await live(t, 'ss7', 46);
  await hinweise(s, 1, 's("bd*4")');
  s.o.kern.uhr = { beat: 16, bpm: 128, mono_ns: 0 };   // the group write picks a bar
  const datei = path.join(s.muster, 'strom1.js');
  const vorher = fs.readFileSync(datei, 'utf8');
  const faelle = [['s("bd").fmap(v => v.x.y)', /^Line 1: .*reading 'y'/], ['s("<bd sd>").when("<0 1>", x => x.nichtda())', /^Line 1: .*nichtda is not a function/],
    ['stack(\n  s("bd*4"),\n  note("c2").fmap(v => v.x.y)\n)', /^Line 3: /], ['n("0 2").scale("nope:zzz")', /^Line 1: .*[Ss]cale/]];
  for (const [text, muster] of faelle) {
    for (const r of [await s.post('/strudel', { strom: 1, text }), await s.post('/strudel', { strom: 1, text, pruefen: true }),
      await s.post('/strudel/gruppe', { muster: [{ strom: 1, text }] })]) {
      assert.equal(r.code, 400, JSON.stringify([text, r.j]));
      assert.match(r.j.fehler, muster, text);
    }
    assert.equal(fs.readFileSync(datei, 'utf8'), vorher, `${text}: nothing written`);
  }
  // what Strudel skips and plays anyway stays a write with a hint
  const r = await s.post('/strudel', { strom: 1, text: 's("bd*4").add("<0 3>")' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.match(r.j.hinweise[0], /^Strudel: \[warn\]/);
});

test('the internal write of a track (abBeat) carries no map hint', T, async (t) => {
  const s = await live(t, 'ss6', 45);
  await hinweise(s, 1, 's("bd*4")');
  const fang = { code: 0, text: '', writeHead(c) { this.code = c; return this; }, end(x) { this.text = x; } };
  await s.o.strudel({ text: BASS, strom: 2 }, fang, { abBeat: 8 });
  assert.equal(fang.code, 200, fang.text);
  assert.deepEqual(JSON.parse(fang.text).hinweise, []);
});

test('the group write carries the hints per stream, with all its patterns in place', T, async (t) => {
  const s = await live(t, 'ss7', 46);
  s.o.kern.uhr = { sample: 0, mono_ns: Number(process.hrtime.bigint()), beat: 100, bpm: 240, bpm_pro_s: 0 };
  let aus = false;
  const attrappe = (ordner) => (async () => {
    while (!aus) {
      try {
        const v = JSON.parse(fs.readFileSync(path.join(ordner, 'strom1.von.json'), 'utf8'));
        if (v.gruppe && typeof v.ziel_beat === 'number') { fs.writeFileSync(path.join(ordner, 'status.json'), JSON.stringify({ nr: 2, ab_beat: v.ziel_beat, fehler: null, taub: [], taub_muster: null, gruppe: v.gruppe })); return; }
      } catch { /* not there yet */ }
      await new Promise((f) => setTimeout(f, 10));
    }
  })();
  attrappe(s.muster); attrappe(`${s.muster}2`); attrappe(`${s.muster}3`);
  const r = await s.post('/strudel/gruppe', { muster: [{ strom: 1, text: 's("bd*4")' }, { strom: 2, text: BASS }, { strom: 3, text: 'note("c4 ~ ~ ~")' }] });
  aus = true;
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const je = Object.fromEntries(r.j.stroeme.map((x) => [x.strom, x.hinweise]));
  assert.match(je[1][0], /^Low hits together on step 5: stream 1 bd and stream 2 g1 49 Hz\./);
  assert.match(je[2][0], /^Low hits together on step 5: stream 1 bd and stream 2 g1 49 Hz\./);
  assert.deepEqual(je[3], []);
});
