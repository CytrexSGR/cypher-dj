// Studio jam stage 3, task F1: the ride collector writes `fahrt` and `fahrt_aus` lines (plan I-F) into jam.jsonl. Pure: a JamAufnahme with a fake
// clock and hand-written kern events; 120 BPM, 4/4, the take starts at kern beat 100 (so a take beat b is the kern beat 100 + b).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { JamAufnahme } from '../areas/proj/jam_recording.ts';
import { neuesProjekt } from '../project/model.ts';
import { setzeVorgabenQuelle } from '../project/modular.ts';

const K0 = 100;
const bk = (graph, parameter = {}) => ({ art: 'intern', name: 'bk', graph, parameter });
const spur = (id, nr, extra = {}) => ({ id, nr, name: id, art: 'instrument', fader_db: -10, pan: 0, mute: false, solo: false, clips: [], ...extra });
const ret = (id, nr) => ({ id, nr, name: id, farbe: '#fff', fader_db: 0, pan: 0, mute: false, solo: false, hall: { an: true } });
const projekt = (spuren, returns = []) => ({ ...neuesProjekt('M'), tempo_bpm: 120, spuren, ...(returns.length ? { returns } : {}) });

function aufbau(t, p) {
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-jam-fahrt-'));
  t.after(() => fs.rmSync(ordner, { recursive: true, force: true }));
  const lage = { uhr: { beat: K0, bpm: 120 }, zielLage: () => ({ offset: K0 }), reglerWert: () => null };
  const a = new JamAufnahme({ lage, verteile: () => {}, log: () => {}, ueberspringen: () => false });
  const zeilen = (art) => {
    let text = '';
    try { text = fs.readFileSync(path.join(ordner, 'jam.jsonl'), 'utf8'); } catch { return []; }
    return text.split('\n').filter((l) => l !== '').map((l) => JSON.parse(l)).filter((z) => art === undefined || z.art === art);
  };
  const ev = (pfad, wert, beat, halter = 'mensch') => a.regler({ pfad, wert, halter, sample: 0, beat: K0 + beat }, p);
  return { a, ordner, zeilen, ev, play: () => assert.ok(a.beginne({ projekt_beat: 0, start_beat: 0 }, p, ordner)) };
}
// a linear ride of a row from take beat `von` to `bis`, an event every 20 ms (0.04 beat at 120 BPM)
function fahre(ev, pfad, von, bis, w0, w1) {
  const n = Math.round((bis - von) / 0.04);
  for (let i = 0; i <= n; i++) ev(pfad, w0 + ((w1 - w0) * i) / n, von + i * 0.04);
}

test('a fader ride becomes one line per bar', (t) => {
  const p = projekt([spur('s1', 1, { fader_db: -30 })]);
  const { a, zeilen, ev, play } = aufbau(t, p);
  play();
  fahre(ev, 'spur/1/fader', 4.5, 10.1, -20, 0);
  a.beiUhr(K0 + 4, p); a.beiUhr(K0 + 8, p);   // bar 2 and bar 3 begin
  a.beende();
  const f = zeilen('fahrt');
  assert.equal(f.length, 2, JSON.stringify(f));
  assert.deepEqual([f[0].take, f[0].spur, f[0].ziel, f[0].wer], [1, 's1', 'fader', 'andreas']);
  assert.equal(f[0].start, -30);
  assert.equal('start' in f[1], false);
  // the hold point before the ride, then the ride: a straight ramp keeps only its ends
  assert.deepEqual(f[0].punkte[0], [4.46, -30]);
  assert.ok(f[0].punkte.length <= 4, JSON.stringify(f[0].punkte));
  assert.ok(f[0].punkte.every(([b]) => b >= 0 && b < 8));
  assert.ok(f[1].punkte.every(([b]) => b >= 8 && b <= 10.1));
  assert.deepEqual(f[1].punkte.at(-1), [10.1, 0]);
  for (const [b, w] of f.flatMap((x) => x.punkte)) { assert.equal(b, Math.round(b * 1000) / 1000); assert.equal(w, Math.round(w * 100) / 100); }
});

test('a hold point after a pause', (t) => {
  const p = projekt([spur('s1', 1, { fader_db: -10 })]);
  const { a, zeilen, ev, play } = aufbau(t, p);
  play();
  ev('spur/1/fader', -4, 16.5);
  a.beende();
  const f = zeilen('fahrt');
  assert.equal(f.length, 1);
  assert.equal(f[0].start, -10);
  assert.deepEqual(f[0].punkte, [[16.46, -10], [16.5, -4]]);
});

test('across the flush: no step, no duplicate point, the anchor is not written twice', (t) => {
  const p = projekt([spur('s1', 1, { fader_db: -30 })]);
  const { a, zeilen, ev, play } = aufbau(t, p);
  play();
  fahre(ev, 'spur/1/fader', 7, 9, -20, -10);   // bar 2 beat 3 to bar 3 beat 1, the line is cut at take beat 8
  a.beiUhr(K0 + 4, p); a.beiUhr(K0 + 8, p);
  a.beende();
  const f = zeilen('fahrt');
  assert.equal(f.length, 2, JSON.stringify(f));
  const alle = f.flatMap((x) => x.punkte);
  for (let i = 1; i < alle.length; i++) assert.ok(alle[i][0] > alle[i - 1][0], `beats rise: ${JSON.stringify(alle)}`);
  assert.ok(f[0].punkte.at(-1)[0] < 8 && f[1].punkte[0][0] >= 8);
  assert.deepEqual(f[1].punkte, [[9, -10]], 'the straight rest of the ramp is one point, the anchor is not repeated');
  assert.equal('start' in f[1], false);
});

test('a knob on slot 2 is track 3, and its start value', (t) => {
  setzeVorgabenQuelle((g) => (g === 'g-alt' ? [0.5, 0.8] : null));
  t.after(() => setzeVorgabenQuelle(null));
  const p = projekt([spur('sa', 1, { geraet: bk('g-alt') }), spur('sk', 2, { geraet: { art: 'intern', name: 'kit', kit: 'x' } }),
    spur('sb', 3, { geraet: bk('g-neu', { k1: 0.3 }) })]);
  const { a, zeilen, ev, play } = aufbau(t, p);
  play();
  ev('spur/2/bk/1', 0.6, 1);
  ev('spur/1/bk/2', 0.9, 1);
  ev('spur/1/bk/65', 0.9, 1);   // out of range: ignored
  ev('spur/3/bk/1', 0.9, 1);    // slot 3 does not exist
  a.beende();
  const f = zeilen('fahrt');
  assert.deepEqual(f.map((x) => [x.spur, x.ziel, x.start]).sort(), [['sa', 'geraet.k2', 0.8], ['sb', 'geraet.k1', 0.3]]);
  assert.deepEqual(f.find((x) => x.spur === 'sb').punkte.at(-1), [1, 0.6]);
});

test('a send rides under the id of its return; an unknown return is ignored', (t) => {
  const p = projekt([spur('s1', 1, { sends: [{ id: 'r5', db: -12 }] })], [ret('r5', 2)]);
  const { a, zeilen, ev, play } = aufbau(t, p);
  play();
  ev('spur/1/send/2', -6, 1);
  ev('spur/1/send/3', -6, 1);
  ev('spur/9/fader', -6, 1);
  a.beende();
  const f = zeilen('fahrt');
  assert.equal(f.length, 1);
  assert.deepEqual([f[0].spur, f[0].ziel, f[0].start], ['s1', 'send.r5', -12]);
});

test('a send without an entry starts at -200', (t) => {
  const p = projekt([spur('s1', 1)], [ret('r5', 1)]);
  const { a, zeilen, ev, play } = aufbau(t, p);
  play();
  ev('spur/1/send/1', -20, 0.5);
  a.beende();
  assert.equal(zeilen('fahrt')[0].start, -200);
});

test('huelle, an unchanged value and a bad value are ignored; the author follows the holder', (t) => {
  const p = projekt([spur('s1', 1, { fader_db: -10 }), spur('s2', 2, { fader_db: -10 })]);
  const { a, zeilen, ev, play } = aufbau(t, p);
  play();
  ev('spur/1/fader', -5, 1, 'huelle');
  ev('spur/1/fader', -10, 1.1);
  ev('spur/1/fader', Number.NaN, 1.2);
  ev('spur/1/fader', -9, Number.NaN);
  ev('spur/1/fader', -9, -3);   // before the take
  ev('spur/2/fader', -8, 1, 'mensch'); ev('spur/2/fader', -7, 1.04, 'cypher'); ev('spur/2/fader', -6, 1.08, 'frei');
  ev('spur/3/fader', -6, 1.08);
  a.beende();
  const f = zeilen('fahrt');
  assert.deepEqual(f.map((x) => x.spur), ['s2']);
  assert.equal(f[0].wer, 'cypher', 'frei keeps the author of the previous event');
  const { a: a2, zeilen: z2, ev: e2, play: p2 } = aufbau(t, p);
  p2();
  e2('spur/1/fader', -5, 1, 'andreas'); e2('spur/1/fader', -4, 1.04, 'plan:x');
  a2.beende();
  assert.equal(z2('fahrt')[0].wer, 'cypher');
});

test('a target with a module lane writes one fahrt_aus line and no fahrt line', (t) => {
  const p = projekt([spur('s1', 1, { automation: [{ id: 'l1', ziel: 'fader', punkte: [{ beat: 0, wert: -10 }] }] })]);
  const { a, zeilen, ev, play } = aufbau(t, p);
  play();
  ev('spur/1/fader', -5, 1); ev('spur/1/fader', -4, 1.04); ev('spur/1/fader', -3, 1.08);
  a.beiUhr(K0 + 4, p);
  a.beende();
  assert.equal(zeilen('fahrt').length, 0);
  const aus = zeilen('fahrt_aus');
  assert.deepEqual(aus, [{ art: 'fahrt_aus', take: 1, spur: 's1', ziel: 'fader', grund: 'lane_vorhanden',
    text: 'the module track has a lane on this target; its moves are not recorded' }]);
});

test('stop flushes the last bar; no take, no line', (t) => {
  const p = projekt([spur('s1', 1, { fader_db: -10 })]);
  const { a, zeilen, ev, play } = aufbau(t, p);
  ev('spur/1/fader', -5, 1);   // before PLAY
  play();
  ev('spur/1/fader', -7, 2);
  assert.equal(zeilen('fahrt').length, 0, 'nothing is written before the bar ends');
  a.beende();
  ev('spur/1/fader', -3, 3);   // after STOP
  const art = zeilen().map((z) => z.art);
  assert.deepEqual(art, ['take', 'fahrt', 'ende'], 'the ride line comes before the end line');
  assert.equal(zeilen('fahrt').length, 1);
});

test('a bar without a move writes nothing', (t) => {
  const p = projekt([spur('s1', 1)]);
  const { a, zeilen, play } = aufbau(t, p);
  play();
  a.beiUhr(K0 + 4, p); a.beiUhr(K0 + 8, p);
  a.beende();
  assert.equal(zeilen('fahrt').length, 0);
});
