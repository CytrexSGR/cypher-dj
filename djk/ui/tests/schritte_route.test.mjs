// Wave 26 V1: GET/POST /schritte on a real page server with the real check child: the onsets come from the evaluation of the patterns that are written,
// a candidate is evaluated and never written. The stream processes are not running: the kind of a stream comes from the table and the graphs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { belegeTestInstanz } from './support/instance.mjs';
import { echterServer, hol } from './support/echter_server.mjs';

process.env.CYPHERDJ_STRUDEL_ZEITLIMIT_MS = '60000';   // the 2 s wall-clock limit of the pattern check child loses on a starved core and then answers its time limit (a 400) instead of what is examined here; the cap only bounds a hang
belegeTestInstanz();
const T = { timeout: 300_000 };
const live = async (t, name, versatz) => {
  const s = await echterServer(t, name, versatz);
  assert.equal((await s.o.proj.sitzung.liveOeffnen('andreas')).code, 200);
  return s;
};
const schreibe = async (s, strom, text) => { const r = await s.post('/strudel', { strom, text }); assert.equal(r.code, 200, JSON.stringify(r)); };
const FUENFZEHN = (nr) => Array.from({ length: 16 }, (_, i) => (nr.includes(i + 1) ? 'g1' : '~')).join(' ');
const BASS = `note("${FUENFZEHN([2, 5, 8, 11, 14])}")`;
const CONGA = `note("${Array.from({ length: 16 }, (_, i) => (i === 12 ? 'c2' : '~')).join(' ')}")`;

test('the case of the session: kick and hats on the kit, a bass on stream 2, a conga graph note on stream 9', T, async (t) => {
  const s = await live(t, 'sr1', 30);
  s.o.setzeGraphenGeladen({ 'erz/9': 'conga' });
  await schreibe(s, 1, 's("bd*4, hh*16")');
  await schreibe(s, 2, BASS);
  await schreibe(s, 9, CONGA);
  const r = await s.post('/schritte', {});
  assert.equal(r.code, 200, JSON.stringify(r));
  const j = r.j;
  assert.equal(j.takte, 1);
  assert.equal(j.raster, 16);
  assert.deepEqual(j.stroeme.map((x) => x.strom), [1, 2, 9]);
  const [k, b, c] = j.stroeme;
  assert.deepEqual(k.stimmen.find((v) => v.name === 'bd'), { name: 'bd', schritte: [1, 5, 9, 13], raster: 'x...x...x...x...', tief: true });
  assert.equal(k.stimmen.find((v) => v.name === 'hh').raster, 'xxxxxxxxxxxxxxxx');
  assert.deepEqual(b.stimmen, [{ name: 'surge-bass', schritte: [2, 5, 8, 11, 14], raster: '.x..x..x..x..x..', tief: true, ton: 'g1', hz: 49 }]);
  assert.deepEqual(c.stimmen, [{ name: 'conga', schritte: [13], raster: '............x...', tief: true, ton: 'c2', hz: 65 }]);
  assert.equal(j.gesamt.einsaetze_je_takt, 4 + 16 + 5 + 1);
  assert.match(j.text, /s2 surge-bass +\.x\.\.x\.\.x\.\.x\.\./);
  assert.ok(JSON.stringify(j).length < 3072, `${JSON.stringify(j).length} bytes`);
  // V2: the findings on that map
  assert.deepEqual(j.tief_auf_tief, [{ schritt: 5, wer: ['strom 1 bd', 'strom 2 g1 49 Hz'] }, { schritt: 13, wer: ['strom 1 bd', 'strom 9 c2 65 Hz'] }]);
  assert.deepEqual(j.ohne_loch, [{ strom: 1, name: 'hh', schritte: 16 }]);
  assert.equal(j.oben_dicht, undefined, '16 hats are 16 hits above the low end: under the limit');
  assert.deepEqual(j.schwellen, { oben_dicht_je_takt: 28, oben_dicht_je_schritt: 4 });
  assert.equal(j.hinweise.length, 3);
  assert.match(j.hinweise[0], /^Low hits together on step 5: stream 1 bd and stream 2 g1 49 Hz\./);
});

test('GET /schritte?takte=n answers the same map; takte is a whole number from 1 to 8', T, async (t) => {
  const s = await live(t, 'sr2', 31);
  await schreibe(s, 1, 's("bd*4")');
  const g = await (await hol(`${s.url}/schritte?takte=2`)).json();
  assert.equal(g.takte, 2);
  assert.deepEqual(g.stroeme[0].stimmen[0].schritte, [1, 5, 9, 13]);
  for (const takte of [0, 9, 1.5, '2', -1]) {
    const r = await s.post('/schritte', { takte });
    assert.equal(r.code, 400, JSON.stringify([takte, r]));
    assert.equal(r.j.fehler, 'takte');
  }
  assert.equal((await s.post('/schritte', { takte: 8 })).code, 200);
});

test('a candidate is in the map, marked, and never written; silence as candidate takes the stream out', T, async (t) => {
  const s = await live(t, 'sr3', 32);
  await schreibe(s, 1, 's("bd*4")');
  await schreibe(s, 2, 'note("c4*4")');
  const vorher = fs.readFileSync(path.join(`${s.muster}2`, 'strom1.js'), 'utf8');
  const r = await s.post('/schritte', { kandidat: { strom: 2, muster: BASS } });
  assert.equal(r.code, 200, JSON.stringify(r));
  const b = r.j.stroeme.find((x) => x.strom === 2);
  assert.equal(b.kandidat, true);
  assert.deepEqual(b.stimmen[0].schritte, [2, 5, 8, 11, 14], 'the candidate replaces the pattern of its stream');
  assert.match(r.j.text, /\(candidate\)/);
  assert.equal(fs.readFileSync(path.join(`${s.muster}2`, 'strom1.js'), 'utf8'), vorher, 'nothing was written');
  const still = await s.post('/schritte', { kandidat: { strom: 2, muster: 'silence' } });
  assert.deepEqual(still.j.stroeme.map((x) => x.strom), [1]);
  // a candidate on a stream that plays nothing yet is added
  const neu = await s.post('/schritte', { kandidat: { strom: 3, muster: 'note("c4 ~ ~ ~")' } });
  assert.deepEqual(neu.j.stroeme.map((x) => x.strom), [1, 2, 3]);
});

test('a candidate that does not evaluate is a 400 with the line; a playing pattern is not touched by it', T, async (t) => {
  const s = await live(t, 'sr4', 33);
  await schreibe(s, 1, 's("bd*4")');
  const r = await s.post('/schritte', { kandidat: { strom: 2, muster: 'note("c3").nichtda(1)' } });
  assert.equal(r.code, 400, JSON.stringify(r));
  assert.match(r.j.fehler, /^Line 1: /);
  for (const kandidat of [{ strom: 4, muster: 's("bd")' }, { strom: 1 }, { strom: 1, muster: '  ' }, { muster: 's("bd")' }]) {
    const x = await s.post('/schritte', { kandidat });
    assert.equal(x.code, 400, JSON.stringify([kandidat, x]));
  }
});

test('several bars: a pattern that changes from bar to bar names the steps that differ', T, async (t) => {
  const s = await live(t, 'sr5', 34);
  await schreibe(s, 1, 's("<[bd ~ bd ~] [bd ~ bd bd]>")');
  const r = await s.post('/schritte', { takte: 2 });
  assert.equal(r.code, 200, JSON.stringify(r));
  const bd = r.j.stroeme[0].stimmen[0];
  assert.equal(bd.je_takt.length, 2);
  assert.deepEqual(bd.wechselt.length, 1, JSON.stringify(bd));
  assert.notDeepEqual(bd.je_takt[0].schritte, bd.je_takt[1].schritte);
});

test('a stream with a pattern that plays nothing and no pattern at all are left out; the map of no stream is empty', T, async (t) => {
  const s = await live(t, 'sr6', 35);
  const r = await s.post('/schritte', {});
  assert.equal(r.code, 200, JSON.stringify(r));
  assert.deepEqual(r.j.stroeme, []);
  assert.equal(r.j.gesamt.einsaetze_je_takt, 0);
});

test('a sampler device in slot mode: the numbers of a pattern are slots, no pitch is read from them', T, async (t) => {
  const s = await live(t, 'sr9', 38);
  const smp = (datei, noten_wahl) => JSON.stringify({ format: 'baukasten/2', knoten: [{ id: 'note', art: 'note' }, { id: 'smp', art: 'sampler', datei, noten_wahl }] });
  fs.writeFileSync(path.join(process.env.CYPHERDJ_BK_ORDNER, 'smp-stab.json'), smp('smp-stab.f32', 1));
  fs.writeFileSync(path.join(process.env.CYPHERDJ_BK_ORDNER, 'ton-stab.json'), smp('ton-stab.f32', 0));   // a tone device plays the pitch it is given
  s.o.setzeGraphenGeladen({ 'erz/6': 'smp-stab', 'erz/9': 'ton-stab' });
  await schreibe(s, 1, 's("bd*4")');
  await schreibe(s, 6, 'note("11 14")');
  await schreibe(s, 9, 'note("c2 ~ ~ ~")');
  const r = await s.post('/schritte', {});
  const von = (n) => r.j.stroeme.find((x) => x.strom === n).stimmen[0];
  assert.deepEqual([von(6).tief, von(6).ton, von(6).hz], [false, undefined, undefined]);
  assert.deepEqual([von(9).tief, von(9).ton], [true, 'c2']);
  assert.deepEqual(r.j.tief_auf_tief, [{ schritt: 1, wer: ['strom 1 bd', 'strom 9 c2 65 Hz'] }]);
});

test('a kit hit at velocity x gain of -30 dB or lower is no low hit; a louder one is', T, async (t) => {
  const s = await live(t, 'sr10', 39);
  await schreibe(s, 2, BASS);
  for (const [text, clashes] of [['s("bd*4").velocity(0.01)', 0], ['s("bd*4").velocity(0.1).gain(0.3)', 0], ['s("bd*4").velocity(0.3)', 1]]) {
    const r = await s.post('/schritte', { kandidat: { strom: 1, muster: text } });
    assert.equal((r.j.tief_auf_tief ?? []).length, clashes, `${text}: ${JSON.stringify(r.j.tief_auf_tief)}`);
  }
});

test('a Baukasten stream without an instrument is in the map and says it cannot sound', T, async (t) => {
  const s = await live(t, 'sr7', 36);
  await schreibe(s, 6, 'note("c3*4")');
  const r = await s.post('/schritte', {});
  assert.equal(r.j.stroeme[0].strom, 6);
  assert.equal(r.j.stroeme[0].ohne_klang, true);
});

test('the map says what holds a stream: AUTO held by the human, and a closed fader', T, async (t) => {
  const s = await live(t, 'sr8', 37);
  await schreibe(s, 2, BASS);
  fs.writeFileSync(path.join(`${s.muster}2`, 'autonom.json'), JSON.stringify({ an: false, zeit: Date.now() }));
  const r = await s.post('/schritte', {});
  assert.equal(r.j.stroeme[0].auto_aus, true);
  assert.equal(r.j.stroeme[0].fader_db, undefined, 'an open fader says nothing');
  s.o.stand.regler['erz/2/fader'] = -70;
  assert.equal((await s.post('/schritte', {})).j.stroeme[0].fader_db, -70);
});
