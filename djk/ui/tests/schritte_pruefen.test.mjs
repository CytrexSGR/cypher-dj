// Wave 26 V4: POST /strudel {strom, text, pruefen: true} evaluates and answers what a write would answer, and writes nothing. Real page server, real check children.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { belegeTestInstanz } from './support/instance.mjs';
import { echterServer } from './support/echter_server.mjs';

process.env.CYPHERDJ_STRUDEL_ZEITLIMIT_MS = '60000';   // the 2 s wall-clock limit of the pattern check child loses on a starved core and then answers its time limit (a 400) instead of what is examined here; the cap only bounds a hang
belegeTestInstanz();
const T = { timeout: 300_000 };
const live = async (t, name, versatz) => {
  const s = await echterServer(t, name, versatz);
  assert.equal((await s.o.proj.sitzung.liveOeffnen('andreas')).code, 200);
  return s;
};
const NOTEN = (nr, ton) => Array.from({ length: 16 }, (_, i) => (nr.includes(i + 1) ? ton : '~')).join(' ');
const BASS = `note("${NOTEN([2, 5, 8, 11, 14], 'g1')}")`;
const spuren = (s) => s.o.proj.zugang.offen().projekt.spuren.filter((x) => x.art === 'strom').map((x) => x.strom);

test('the dry run of a bass over the kick: the clash, the map with the candidate, and nothing written', T, async (t) => {
  const s = await live(t, 'sp1', 50);
  assert.equal((await s.post('/strudel', { strom: 1, text: 's("bd*4")' })).code, 200);
  const vorher = spuren(s);
  const r = await s.post('/strudel', { strom: 2, text: BASS, pruefen: true });
  assert.equal(r.code, 200, JSON.stringify(r));
  assert.equal(r.j.ok, true);
  assert.equal(r.j.pruefen, true);
  assert.equal(r.j.geschrieben, false);
  assert.equal(r.j.hinweise.length, 1, JSON.stringify(r.j.hinweise));
  assert.match(r.j.hinweise[0], /^Low hits together on step 5: stream 1 bd and stream 2 g1 49 Hz\./);
  assert.deepEqual(r.j.tief_auf_tief, [{ schritt: 5, wer: ['strom 1 bd', 'strom 2 g1 49 Hz'] }]);
  assert.deepEqual(r.j.karte.stroeme.map((x) => x.strom), [1, 2]);
  assert.equal(r.j.karte.stroeme[1].kandidat, true);
  assert.deepEqual(r.j.karte.stroeme[1].stimmen[0].schritte, [2, 5, 8, 11, 14]);
  assert.match(r.j.karte.text, /\(candidate\)/);
  assert.deepEqual(r.j.schwellen, { oben_dicht_je_takt: 28, oben_dicht_je_schritt: 4 });
  // nothing changed: no pattern file, no track, no switch bar
  assert.equal(fs.existsSync(path.join(`${s.muster}2`, 'strom1.js')), false);
  assert.deepEqual(spuren(s), vorher);
  assert.equal(s.o.musterAnkerTakt.has(2), false);
});

test('what the dry run says is what the write then says', T, async (t) => {
  const s = await live(t, 'sp2', 51);
  await s.post('/strudel', { strom: 1, text: 's("bd*4, hh*16")' });
  const trocken = await s.post('/strudel', { strom: 2, text: BASS, pruefen: true });
  const echt = await s.post('/strudel', { strom: 2, text: BASS });
  assert.equal(echt.code, 200, JSON.stringify(echt));
  assert.deepEqual(trocken.j.hinweise, echt.j.hinweise);
  assert.equal(echt.j.pruefen, undefined);
});

test('an error is the 400 of the write; a playing pattern is not touched by the dry run, silence as candidate gives no findings', T, async (t) => {
  const s = await live(t, 'sp3', 52);
  await s.post('/strudel', { strom: 1, text: 's("bd*4")' });
  await s.post('/strudel', { strom: 2, text: BASS });
  const vorher = fs.readFileSync(path.join(`${s.muster}2`, 'strom1.js'), 'utf8');
  const bad = await s.post('/strudel', { strom: 2, text: 'note("c3").nichtda(1)', pruefen: true });
  const bad2 = await s.post('/strudel', { strom: 2, text: 'note("c3").nichtda(1)' });
  assert.equal(bad.code, 400, JSON.stringify(bad));
  assert.match(bad.j.fehler, /^Line 1: /);
  assert.equal(bad.j.fehler, bad2.j.fehler, 'the same sentence as the write');
  const still = await s.post('/strudel', { strom: 2, text: 'silence', pruefen: true });
  assert.equal(still.code, 200);
  assert.deepEqual(still.j.hinweise, []);
  assert.equal(still.j.tief_auf_tief, undefined);
  assert.deepEqual(still.j.karte.stroeme.map((x) => x.strom), [1], 'silence takes the stream out of the map');
  assert.equal(fs.readFileSync(path.join(`${s.muster}2`, 'strom1.js'), 'utf8'), vorher);
});

test('a stream that cannot sound the pattern gets the hint of wave 25 and no findings', T, async (t) => {
  const s = await live(t, 'sp4', 53);
  const r = await s.post('/strudel', { strom: 6, text: `note("${NOTEN([5], 'g1')}")`, pruefen: true });
  assert.equal(r.code, 200, JSON.stringify(r));
  assert.equal(r.j.hinweise.length, 1);
  assert.match(r.j.hinweise[0], /^stream 6 has no instrument: nothing will sound\./);
  assert.equal(r.j.tief_auf_tief, undefined);
  assert.equal(r.j.geschrieben, false);
});

test('pruefen is a boolean: anything else is refused and never turns into a write', T, async (t) => {
  const s = await live(t, 'sp5', 54);
  for (const pruefen of ['true', 1, {}]) {
    const r = await s.post('/strudel', { strom: 2, text: BASS, pruefen });
    assert.equal(r.code, 400, JSON.stringify([pruefen, r]));
    assert.equal(r.j.fehler, 'pruefen');
  }
  assert.equal(fs.existsSync(path.join(`${s.muster}2`, 'strom1.js')), false);
  // pruefen: false is a plain write
  assert.equal((await s.post('/strudel', { strom: 2, text: BASS, pruefen: false })).code, 200);
  assert.equal(fs.existsSync(path.join(`${s.muster}2`, 'strom1.js')), true);
});
