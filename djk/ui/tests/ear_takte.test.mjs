// takteMessen: the envelope ring condensed per bar (pure function), and GET /ohr/takte plus the stream channels erz/5..7, 9 of the ring.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { takteMessen, ringKanal } from '../ear.ts';
import { huellkurve, sinus, saege, treffer, mische, rauschen } from './support/envelope.mjs';
import { stapel } from './support/media_library.mjs';
import { schreibeRing } from './support/ring.mjs';

const BPM = 120;   // one bar = 4 beats = 2 s
const db = (x) => 20 * Math.log10(x);

test('takteMessen: only whole bars, counted by the master beat, newest last; a bar cut by the window edges is dropped', () => {
  const sig = sinus(9, 60, 0.5);                       // 9 s = 4.5 bars at 120 bpm
  const s = huellkurve(sig, { bpm: BPM, beat0: 0.6 }); // starts inside bar 1 (beat 0.6 of 4)
  const t = takteMessen(s, { proTakt: 4, takte: 8 });
  // beats 0.6 .. 18.6: whole bars are beats 4-8, 8-12, 12-16 (bar numbers 2, 3, 4); bar 5 (16-20) is cut
  assert.deepEqual(t.map((x) => x.takt), [2, 3, 4]);
  assert.ok(t.every((x) => x.n >= 1990 && x.n <= 2010));
  const zwei = takteMessen(s, { proTakt: 4, takte: 2 });
  assert.deepEqual(zwei.map((x) => x.takt), [3, 4], 'asking for 2 bars gives the newest two');
  assert.ok(Math.abs(t[0].spitze_db - db(0.5)) < 0.3, String(t[0].spitze_db));
  // a 60 Hz sine sits in the sub band (30..90 Hz)
  assert.ok(t[0].baender_db[0] > t[0].baender_db[4] + 30);
});

test('takteMessen: a beat jump backwards (clock restart) drops the older bars', () => {
  const a = huellkurve(sinus(5, 60, 0.5), { bpm: BPM, beat0: 40 });
  const b = huellkurve(sinus(5, 60, 0.5), { bpm: BPM, beat0: 0 });
  const t = takteMessen([...a, ...b], { proTakt: 4, takte: 8 });
  assert.deepEqual(t.map((x) => x.takt), [1, 2], 'only the bars after the restart: 5 s = beats 0..10, bars 1 and 2 are whole');
});

test('takteMessen: onsets per bar (transient density) are counted against the whole series, so a hit on the bar line counts once, in its own bar', () => {
  // kick-like hits every beat (0.5 s), the first exactly at the start of a bar: 4 per bar. 16th hats (125 ms) are denser: 16 per bar.
  const kick = huellkurve(treffer(9, 0.5, 60, 0.6, 0.05, 0), { bpm: BPM, beat0: 0 });
  const hat = huellkurve(treffer(9, 0.125, 5000, 0.3, 0.01, 0), { bpm: BPM, beat0: 0 });
  const k = takteMessen(kick, { proTakt: 4, takte: 3 });   // 4 whole bars in the ring: the first one is the lead-in, 3 are reported
  const h = takteMessen(hat, { proTakt: 4, takte: 3 });
  assert.deepEqual(k.map((x) => x.einsaetze), [4, 4, 4], JSON.stringify(k.map((x) => x.einsaetze)));
  assert.ok(h.every((x) => x.einsaetze >= 14 && x.einsaetze <= 17), JSON.stringify(h.map((x) => x.einsaetze)));
});

test('takteMessen (W25 F5): einsatz_ms says where the onsets lie in the bar, ms after its first record; a bar without onsets has no field', () => {
  const kick = huellkurve(treffer(9, 0.5, 60, 0.6, 0.05, 0), { bpm: BPM, beat0: 0 });
  const k = takteMessen(kick, { proTakt: 4, takte: 3 });
  for (const x of k) {
    assert.equal(x.einsatz_ms.length, x.einsaetze);
    assert.ok(x.einsatz_ms.every((ms, i) => ms >= 0 && ms < x.n && (i === 0 || ms > x.einsatz_ms[i - 1])), JSON.stringify(x.einsatz_ms));
    assert.ok(x.einsatz_ms.every((ms, i) => Math.abs(ms - i * 500) <= 20), `on the beats: ${JSON.stringify(x.einsatz_ms)}`);
  }
  const still = takteMessen(huellkurve(new Float32Array(48000 * 9), { bpm: BPM }), { proTakt: 4, takte: 2 });
  assert.ok(still.length > 0 && still.every((x) => !('einsatz_ms' in x)));
});

test('takteMessen: presence against body, sustained and in the loudest 100 ms (synthetic: harsh 3 kHz saw versus a calm bass)', () => {
  const harsch = takteMessen(huellkurve(mische(saege(9, 3000, 0.3), sinus(9, 200, 0.1)), { bpm: BPM }), { proTakt: 4, takte: 8 });
  const ruhig = takteMessen(huellkurve(mische(sinus(9, 55, 0.4), sinus(9, 220, 0.2), sinus(9, 440, 0.05)), { bpm: BPM }), { proTakt: 4, takte: 8 });
  for (const x of harsch) assert.ok(x.praesenz_rel_db > 0 && x.praesenz_rel_spitze_db >= x.praesenz_rel_db, JSON.stringify(x));
  for (const x of ruhig) assert.ok(x.praesenz_rel_db < -25, JSON.stringify(x));
});

test('takteMessen: silence and an empty ring are clean numbers, never NaN or Infinity', () => {
  assert.deepEqual(takteMessen([], { proTakt: 4, takte: 4 }), []);
  const stumm = takteMessen(huellkurve(new Float32Array(48000 * 9), { bpm: BPM }), { proTakt: 4, takte: 4 });
  assert.ok(stumm.length >= 3);
  const endlich = (o) => { if (typeof o === 'number') assert.ok(Number.isFinite(o), String(o)); else if (o && typeof o === 'object') Object.values(o).forEach(endlich); };
  stumm.forEach(endlich);
  assert.equal(stumm[0].spitze_db, -200);
});

test('ringKanal: the stream slots come from the kern capability file; an old kern is never mislabelled', (t) => {
  const ordner = fs.mkdtempSync('/dev/shm/djk-ringkanal-');
  t.after(() => fs.rmSync(ordner, { recursive: true, force: true }));
  const pfad = path.join(ordner, 'huellen');
  // no capability file = an old kern: erz/6 and erz/7 sit one or two slots up, erz/5 and erz/9 are not in the ring at all
  assert.deepEqual(ringKanal('master', pfad), { slot: 14 });
  assert.deepEqual(ringKanal('erz/5', pfad), { fehler: 'kein_ring_kanal' });
  assert.deepEqual(ringKanal('erz/9', pfad), { fehler: 'kein_ring_kanal' });
  assert.deepEqual(ringKanal('erz/10', pfad), { fehler: 'kein_ring_kanal' });
  assert.deepEqual(ringKanal('gibts/nicht', pfad), { fehler: 'kanal' });
  fs.writeFileSync(path.join(ordner, 'kern-faehigkeiten.json'), JSON.stringify({ pid: 1, nur_cue: 'vorhoer', huellen_slots: { 'erz/5': 8, 'erz/6': 9, 'erz/7': 10, 'erz/9': 11 } }));
  assert.deepEqual(ringKanal('erz/5', pfad), { slot: 8 });
  assert.deepEqual(ringKanal('erz/9', pfad), { slot: 11 });
  assert.deepEqual(ringKanal('erz/10', pfad), { fehler: 'kein_ring_kanal' }, 'a kern of before the extension channel has no slot for stream 10');
  assert.deepEqual(ringKanal('erz/2', pfad), { slot: 5 });
});

test('GET /ohr/takte: per-bar measurements of several channels from one ring read; /oszi answers the new stream channels', async (t) => {
  const { url, optionen } = await stapel(t);
  const hol = async (q, p = '/ohr/takte') => { const r = await fetch(`${url}${p}${q}`); return { code: r.status, j: await r.json() }; };
  assert.deepEqual(await hol('?kanaele=master&takte=0'), { code: 400, j: { fehler: 'takte' } });
  assert.deepEqual(await hol('?takte=2'), { code: 400, j: { fehler: 'kanaele' } });
  assert.deepEqual(await hol('?kanaele=gibts/nicht&takte=2'), { code: 400, j: { fehler: 'kanal' } });
  assert.deepEqual(await hol('?kanaele=erz/5&takte=2'), { code: 409, j: { fehler: 'kein_ring_kanal', kanal: 'erz/5' } }, 'no capability file in the test stand = old kern');
  assert.equal((await hol('?kanaele=master&takte=2')).code, 409, 'ring without data: the kern is off');   // the stand-in writes an empty ring
  fs.writeFileSync(path.join(path.dirname(optionen.huellen), 'kern-faehigkeiten.json'), JSON.stringify({ huellen_slots: { 'erz/5': 8, 'erz/6': 9, 'erz/7': 10, 'erz/9': 11 } }));
  const lage = await (await fetch(`${url}/lage`)).json();
  const bpm = lage.uhr.bpm;
  // 9 s of two channels with the master beat of the running clock: slot 8 (erz/5) harsh, slot 9 (erz/6) calm
  const ms = 9000;
  const harsch = huellkurve(mische(saege(9, 3000, 0.3), sinus(9, 200, 0.1)), { bpm, beat0: lage.uhr.beat - 9 * bpm / 60 });
  const ruhig = huellkurve(sinus(9, 55, 0.4), { bpm, beat0: lage.uhr.beat - 9 * bpm / 60 });
  schreibeRing(optionen.huellen, { 8: harsch.slice(0, ms), 9: ruhig.slice(0, ms) }, {});
  const r = await hol('?kanaele=erz/5,erz/6&takte=2');
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.bpm, bpm);
  assert.equal(r.j.pro_takt, 4);
  assert.equal(r.j.takte_geliefert, 2);
  assert.deepEqual(Object.keys(r.j.kanaele), ['erz/5', 'erz/6']);
  assert.equal(r.j.kanaele['erz/5'].length, 2);
  assert.ok(r.j.kanaele['erz/5'][0].praesenz_rel_db > 0 && r.j.kanaele['erz/6'][0].praesenz_rel_db < -25);
  // /oszi reads the same channels
  const o = await hol('?kanal=erz/5&sek=2', '/oszi');
  assert.equal(o.code, 200);
  assert.ok(Math.abs(o.j.spitze_db - db(0.4)) < 3, String(o.j.spitze_db));
  assert.deepEqual(await hol('?kanal=erz/10&sek=2', '/oszi'), { code: 409, j: { fehler: 'kein_ring_kanal', kanal: 'erz/10' } });
});
