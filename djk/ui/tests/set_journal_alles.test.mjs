// The set journal writes everything: clock lines, machine knob values, machine runs, machine content and marks (areas/mitschnitt/set_buch.ts),
// and the converter reads old and new journals alike.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SetBuch } from '../areas/mitschnitt/set_buch.ts';
import { journalLeser, ordneZeilen } from '../project/set_project.ts';

function aufbau(extra = {}) {
  const wurzel = fs.mkdtempSync(path.join(os.tmpdir(), 'setalles-'));
  let uhr = { beat: 100, bpm: 120, sample: 48000 };
  let ms = 1_000_000;
  const zeilen = [];
  const buch = new SetBuch({
    uhr: () => uhr, jetztMs: () => ms, stroeme: () => [], musterOrdner: () => wurzel, kopfStand: () => ({}),
    schreibe: (d, t) => { for (const z of t.trim().split('\n')) zeilen.push(JSON.parse(z)); },
    ...extra,
  });
  return { buch, zeilen, uhr: (u) => { uhr = u; }, tick: (d) => { ms += d; }, art: (a) => zeilen.filter((z) => z.art === a) };
}
const takt = (t, beat, bpm = 120) => { t.tick(250); t.uhr(beat === null ? null : { beat, bpm, sample: beat * 24000 }); t.buch.pruefeUhr(); t.buch.flush(); };

test('uhr: a tempo move of 0.05 or more writes a line with beat, bpm and sample; a smaller one does not', () => {
  const t = aufbau();
  t.buch.beginne('/a/s.wav');
  takt(t, 101, 120.04);
  assert.equal(t.art('uhr').length, 0);
  takt(t, 102, 121);
  assert.deepEqual(t.art('uhr'), [{ art: 'uhr', beat: 102, bpm: 121, sample: 102 * 24000 }]);
});

test('uhr: at least every 16 beats; no clock writes nothing and does not throw', () => {
  const t = aufbau();
  t.buch.beginne('/a/s.wav');
  takt(t, 108);
  assert.equal(t.art('uhr').length, 0);
  takt(t, 116);
  assert.equal(t.art('uhr').length, 1);
  takt(t, 117);
  assert.equal(t.art('uhr').length, 1);
  takt(t, null);
  assert.equal(t.art('uhr').length, 1);
});

test('uhr: at most 4 lines a second, however often it is asked during a ramp', () => {
  const t = aufbau();
  t.buch.beginne('/a/s.wav');
  for (let i = 1; i <= 100; i++) { t.tick(10); t.uhr({ beat: 100 + i * 0.02, bpm: 120 + i * 0.1, sample: i }); t.buch.pruefeUhr(); }
  t.buch.flush();
  assert.ok(t.art('uhr').length <= 5 && t.art('uhr').length >= 3, `lines: ${t.art('uhr').length}`);
});

test('maschine_wert: a line carries place, track id, unit number and values', () => {
  const t = aufbau();
  t.buch.maschineWert(1, 's9', 1, { cutoff: 0.5 });   // nothing is written while nothing is recorded
  t.buch.beginne('/a/s.wav');
  t.buch.maschineWert(2, 's9', 1, { cutoff: 0.5, resonanz: 0.2 });
  t.buch.flush();
  assert.deepEqual(t.art('maschine_wert'), [{ art: 'maschine_wert', beat: 100, platz: 2, spur: 's9', nr: 1, werte: { cutoff: 0.5, resonanz: 0.2 } }]);
});

test('maschine_wert: a ride is thinned to 20 ms per track and parameter and keeps the last value; the same value twice writes once', () => {
  const t = aufbau();
  t.buch.beginne('/a/s.wav');
  for (let i = 0; i < 100; i++) {
    t.tick(10);
    t.uhr({ beat: 100 + i * 0.02, bpm: 120, sample: i });
    for (const p of ['k1', 'k2']) t.buch.maschineWert(1, 's1', 1, { [p]: i / 100 });
    if (i % 25 === 0) t.buch.flush();
  }
  t.buch.flush();
  for (const p of ['k1', 'k2']) {
    const l = t.art('maschine_wert').filter((z) => p in z.werte);
    assert.ok(l.length <= 56 && l.length >= 40, `${p}: ${l.length}`);
    assert.equal(l.at(-1).werte[p], 0.99);
  }
  const n = t.art('maschine_wert').length;
  t.tick(100);
  t.uhr({ beat: 110, bpm: 120, sample: 0 });
  t.buch.maschineWert(1, 's1', 1, { k1: 0.99 });
  t.buch.flush();
  assert.equal(t.art('maschine_wert').length, n);
});

test('maschine_wert: a thinned value that returns to the written one is not left as the last line', () => {
  const t = aufbau();
  t.buch.beginne('/a/s.wav');
  t.buch.maschineWert(1, 's1', 1, { k1: 0.5 });
  t.uhr({ beat: 100.01, bpm: 120, sample: 0 });
  t.buch.maschineWert(1, 's1', 1, { k1: 0.6 });
  t.buch.maschineWert(1, 's1', 1, { k1: 0.5 });
  t.buch.flush();
  assert.equal(t.art('maschine_wert').at(-1).werte.k1, 0.5);
});

test('maschine_wert counts against the line cap', () => {
  const t = aufbau({ zeilenMax: 3 });
  t.buch.beginne('/a/s.wav');
  for (let i = 0; i < 10; i++) { t.uhr({ beat: 100 + i, bpm: 120, sample: 0 }); t.buch.maschineWert(1, 's1', 1, { k1: i / 10 }); }
  t.buch.flush();
  assert.equal(t.art('maschine_wert').length, 3);
  assert.equal(t.art('voll').length, 1);
});

const lauf = (start, ...muster) => ({ start_beat: start, eintraege: muster.map((m, i) => ({ muster: m, ab_beat: start + i * 4 })), fill: [] });

test('maschine_lauf: a run entry is written when it changes, at most once a second per place, the last state always', () => {
  const t = aufbau();
  t.buch.beginne('/a/s.wav');
  t.buch.maschineLauf(1, lauf(104, 1));
  t.buch.flush();
  t.buch.maschineLauf(1, lauf(104, 1));   // unchanged
  t.tick(2000); t.buch.flush();
  assert.equal(t.art('maschine_lauf').length, 1);
  assert.deepEqual(t.art('maschine_lauf')[0], { art: 'maschine_lauf', beat: 100, platz: 1, lauf: lauf(104, 1) });
  t.buch.maschineLauf(1, lauf(104, 1, 2));
  t.tick(250); t.buch.flush();
  t.buch.maschineLauf(1, lauf(104, 1, 2, 3));
  t.tick(250); t.buch.flush();
  assert.equal(t.art('maschine_lauf').length, 2, 'the second change waits');
  t.buch.maschineLauf(1, { ...lauf(104, 1, 2, 3), stopp_beat: 120 });
  t.buch.maschineLauf(1, lauf(124, 4));   // a new run: the old one is written first
  t.buch.beende();
  const l = t.art('maschine_lauf').map((z) => z.lauf);
  assert.equal(l.at(-2).stopp_beat, 120);
  assert.equal(l.at(-1).start_beat, 124);
  assert.equal(t.zeilen.at(-1).art, 'ende');
});

test('marke: a line with the beat and the text; false without a running recording', () => {
  const t = aufbau();
  assert.equal(t.buch.marke('x'), false);
  t.buch.beginne('/a/s.wav');
  assert.equal(t.buch.marke('that was good'), true);
  assert.equal(t.buch.marke(), true);
  t.buch.flush();
  assert.deepEqual(t.art('marke'), [{ art: 'marke', beat: 100, text: 'that was good' }, { art: 'marke', beat: 100, text: '' }]);
});

test('the converter reads the new lines without keeping the rides in memory and without a restart hint', () => {
  const l = journalLeser();
  const kopf = { art: 'kopf', uhr: { beat: 0, bpm: 120, sample: 0 } };
  const neu = [{ art: 'uhr', beat: 16, bpm: 120, sample: 1 }, { art: 'maschine_wert', beat: 17, platz: 1, spur: 's1', nr: 1, werte: { k1: 1 } },
    { art: 'maschine_lauf', beat: 17, platz: 1, lauf: null }, { art: 'marke', beat: 17, text: '' }];
  for (const z of [kopf, ...neu]) l.zeile(JSON.stringify(z));
  const j = l.fertig();
  assert.equal(j.kaputt, 0);
  assert.ok(!j.zeilen.some((z) => z.art === 'maschine_wert' || z.art === 'maschine_lauf'));
  const spaet = [{ art: 'muster', beat: 40 }, { art: 'uhr', beat: 16 }, { art: 'marke', beat: 16 }, { art: 'maschine_inhalt', beat: 16 }, { art: 'muster', beat: 41 }];
  assert.equal(ordneZeilen(spaet, 4).verworfen, 0);
  assert.equal(ordneZeilen([{ art: 'uhr', beat: 400 }, { art: 'muster', beat: 16 }], 4).verworfen, 0, 'a clock line does not push the order forward');
});

test('maschine_lauf: LIFE and replaced cells grow with the run; a line carries only what was added since the last one', () => {
  const t = aufbau();
  t.buch.beginne('/a/s.wav');
  const basis = { start_beat: 104, eintraege: [{ muster: 1, ab_beat: 104 }], fill: [] };
  const l = [{ beat: 104, state: null }, { beat: 108, state: { amount: 40 } }, { beat: 112, state: { amount: 60 } }];
  const r = [{ muster: 1, bis_beat: 110, zellen: [null] }];
  t.buch.maschineLauf(1, { ...basis, life: l.slice(0, 2), rows: r });
  t.buch.flush();
  t.tick(2000);
  t.buch.maschineLauf(1, { ...basis, life: l, rows: r });
  t.buch.flush();
  assert.deepEqual(t.art('maschine_lauf').map((z) => [z.lauf.life, z.lauf.rows]), [[l.slice(0, 2), r], [[l[2]], undefined]]);
  t.tick(2000);
  t.buch.maschineLauf(1, { ...basis, life: l, rows: r });   // nothing new
  t.buch.flush();
  assert.equal(t.art('maschine_lauf').length, 2);
});

test('maschine_lauf: what the head tells of an open run is not repeated by the first line', () => {
  const life = [{ beat: 90, state: { amount: 50 } }], rows = [{ muster: 1, bis_beat: 92, zellen: [null] }];
  const lauf = { start_beat: 80, eintraege: [{ muster: 1, ab_beat: 80 }], fill: [], life, rows };
  const t = aufbau({ kopfStand: () => ({ maschinen: [{ platz: 1, lauf }] }) });
  t.buch.beginne('/a/s.wav');
  t.buch.maschineLauf(1, lauf);
  t.buch.flush();
  assert.equal(t.art('maschine_lauf').length, 0, 'the run of the head, unchanged');
  t.tick(2000);
  const neu = { beat: 100, state: { amount: 70 } };
  t.buch.maschineLauf(1, { ...lauf, life: [...life, neu] });
  t.buch.flush();
  assert.deepEqual(t.art('maschine_lauf').map((z) => [z.lauf.life, z.lauf.rows]), [[[neu], undefined]]);
});
