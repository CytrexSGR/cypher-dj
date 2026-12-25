// Studio jam stage 3, task F3: the rides of a take become lanes in the draft (legeFahrtenAn). Pure: logs written by the real collector, read by the
// real reader, built by the real builder.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { JamAufnahme } from '../areas/proj/jam_recording.ts';
import { leseTake } from '../areas/proj/jam_read.ts';
import { baueEntwurf } from '../project/jam_draft.ts';
import { legeFahrtenAn } from '../project/jam_ride_lanes.ts';
import { neuesProjekt } from '../project/model.ts';
import { pruefeProjekt } from '../project/model_check_project.ts';
import { laneWert } from '../project/lane.ts';
import { HALL_VORGABE } from '../project/model_types.ts';
import { setzeVorgabenQuelle } from '../project/modular.ts';

const K0 = 100;
const bk = (graph, parameter = {}) => ({ art: 'intern', name: 'bk', graph, parameter });
const spur = (id, nr, extra = {}) => ({ id, nr, name: id, farbe: '#ffffff', art: 'instrument', geraet: bk('synth-mono'), fader_db: -10, pan: 0, mute: false, solo: false, clips: [], ...extra });
const ret = (id, nr) => ({ id, nr, name: id, farbe: '#ffffff', fader_db: 0, pan: 0, mute: false, solo: false, hall: HALL_VORGABE });
const projekt = (spuren, returns = []) => ({ ...neuesProjekt('M'), tempo_bpm: 120, spuren, ...(returns.length ? { returns } : {}) });
const keineNoten = () => [];

function aufnahme(t, p, takte = 4) {
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-jam-lanen-'));
  t.after(() => fs.rmSync(ordner, { recursive: true, force: true }));
  const lage = { uhr: { beat: K0, bpm: 120 }, zielLage: () => ({ offset: K0 }), reglerWert: () => null };
  const a = new JamAufnahme({ lage, verteile: () => {}, log: () => {}, ueberspringen: () => false });
  assert.ok(a.beginne({ projekt_beat: 0, start_beat: 0 }, p, ordner));
  const ev = (pfad, wert, beat, halter = 'mensch') => a.regler({ pfad, wert, halter, sample: 0, beat: K0 + beat }, p);
  const bar = (n) => a.beiUhr(K0 + 4 * n, p);   // bar n+1 begins
  const fahre = (pfad, von, bis, w0, w1) => {
    const n = Math.round((bis - von) / 0.04);
    for (let i = 0; i <= n; i++) ev(pfad, w0 + ((w1 - w0) * i) / n, von + i * 0.04);
  };
  const fertig = () => { for (let i = 1; i < takte; i++) bar(i); a.beende(); return leseTake(ordner, 1, takte); };
  return { ev, fahre, bar, fertig, ordner };
}
const passt = (g) => { const r = pruefeProjekt(JSON.parse(JSON.stringify(g))); assert.ok(!('fehler' in r), r.fehler); };
const entwurf = (p, q) => { const g = baueEntwurf(p, q, keineNoten); return { g, hinweise: legeFahrtenAn(g, q) }; };
const lane = (p, id, ziel) => p.spuren.find((s) => s.id === id).automation?.find((l) => l.ziel === ziel);

test('round trip log to lane', (t) => {
  setzeVorgabenQuelle?.(() => null);
  const p = projekt([spur('s1', 1, { fader_db: -30 }), spur('s2', 2, { geraet: bk('synth-mono', { k1: 0.2 }) })]);
  const { ev, fahre, fertig } = aufnahme(t, p);
  fahre('spur/1/fader', 1, 6, -20, 0);
  const knopf = [[2, 0.2], [3, 0.4], [4, 0.9], [6, 0.9], [7, 0.1]];
  for (let i = 0; i < knopf.length; i++) {
    const [b, w] = knopf[i];
    ev('spur/2/bk/1', w, b);
    if (i + 1 < knopf.length) for (let x = b + 0.04; x < knopf[i + 1][0] - 1e-9; x += 0.04) ev('spur/2/bk/1', w + (knopf[i + 1][1] - w) * (x - b) / (knopf[i + 1][0] - b), x);
  }
  const q = fertig();
  assert.ok(q.fahrten.length >= 2, JSON.stringify(q.fahrten));
  const { g, hinweise } = entwurf(p, q);
  assert.deepEqual(hinweise, []);
  const lf = lane(g, 's1', 'fader'), lk = lane(g, 's2', 'geraet.k1');
  assert.ok(lf && lk, 'both lanes exist');
  assert.equal(laneWert(lf.punkte, 0, 'fader'), -30);
  assert.equal(laneWert(lk.punkte, 0, 'geraet.k1'), 0.2);
  for (const [b, w] of [[1, -20], [3.5, -20 + 20 * 2.5 / 5], [6, 0], [7, 0]]) assert.ok(Math.abs(laneWert(lf.punkte, b, 'fader') - w) <= 0.31, `fader ${b}`);
  for (const [b, w] of [[2, 0.2], [3, 0.4], [4, 0.9], [5, 0.9], [7, 0.1]]) assert.ok(Math.abs(laneWert(lk.punkte, b, 'geraet.k1') - w) <= 0.005, `knob ${b}`);
  passt(g);
});

test('a rest holds', (t) => {
  const p = projekt([spur('s1', 1, { fader_db: -10 })]);
  const { ev, fertig } = aufnahme(t, p, 20);
  for (const [b, w] of [[1, -10], [1.04, -8], [1.08, -6]]) ev('spur/1/fader', w, b);
  ev('spur/1/fader', -20, 66);   // after 16 bars of rest (64 beats)
  ev('spur/1/fader', -22, 66.04);
  const { g } = entwurf(p, fertig());
  const l = lane(g, 's1', 'fader').punkte;
  assert.equal(laneWert(l, 1.08, 'fader'), -6);
  for (const b of [10, 30, 60, 65.9]) assert.ok(Math.abs(laneWert(l, b, 'fader') + 6) < 0.01, `holds at ${b}: ${laneWert(l, b, 'fader')}`);
  assert.equal(laneWert(l, 66.04, 'fader'), -22);
});

test('a send lane adds the send entry', (t) => {
  const p = projekt([spur('s1', 1)], [ret('r1', 1)]);
  const { ev, fertig } = aufnahme(t, p);
  for (const [b, w] of [[1, -40], [1.04, -30], [1.08, -20]]) ev('spur/1/send/1', w, b);
  const { g, hinweise } = entwurf(p, fertig());
  assert.deepEqual(hinweise, []);
  assert.ok(lane(g, 's1', 'send.r1'));
  const s = g.spuren[0].sends.find((x) => x.id === 'r1');
  assert.equal(s?.db, -40, JSON.stringify(g.spuren[0].sends));
  passt(g);
});

test('a send to a vanished return is dropped with a hint; an all -200 send lane is dropped silently', () => {
  const p = projekt([spur('s1', 1)], [ret('r1', 1)]);
  const q = { takte: 4, tempo_bpm: 120, staende: [], szenen: [], hinweise: [], fahrten: [
    { spur: 's1', ziel: 'send.r9', start: -10, punkte: [{ beat: 1, wert: -5 }] },
    { spur: 's1', ziel: 'send.r1', start: -200, punkte: [{ beat: 1, wert: -200 }] },
  ] };
  const { g, hinweise } = entwurf(p, q);
  assert.equal(hinweise.length, 1);
  assert.match(hinweise[0], /s1 send\.r9/);
  assert.match(hinweise[0], /return/);
  assert.equal(g.spuren[0].automation, undefined);
});

test('too many points: thinned under the limit with a hint', () => {
  const p = projekt([spur('s1', 1)]);
  const punkte = Array.from({ length: 20000 }, (_, i) => ({ beat: 1 + i * 0.001, wert: i % 2 ? -20 : -10 }));
  const q = { takte: 400, tempo_bpm: 120, staende: [], szenen: [], fahrten: [{ spur: 's1', ziel: 'fader', start: -10, punkte }] };
  const { g, hinweise } = entwurf(p, q);
  assert.ok(lane(g, 's1', 'fader').punkte.length <= 8192);
  assert.equal(hinweise.length, 1);
  assert.match(hinweise[0], /s1 fader.*tolerance/);
});

test('too many lanes: fader first, one hint names the dropped rides', () => {
  const p = projekt([spur('s1', 1, { geraet: bk('synth-mono') })]);
  const fahrten = [];
  for (let k = 1; k <= 14; k++) fahrten.push({ spur: 's1', ziel: `geraet.k${k}`, start: 0, punkte: Array.from({ length: k + 2 }, (_, i) => ({ beat: 1 + i, wert: i % 2 ? 0.9 : 0.1 })) });
  fahrten.push({ spur: 's1', ziel: 'fader', start: -10, punkte: [{ beat: 1, wert: -3 }] });
  const { g, hinweise } = entwurf(p, { takte: 40, tempo_bpm: 120, staende: [], szenen: [], fahrten });
  const lanen = g.spuren[0].automation;
  assert.equal(lanen.length, 12);
  assert.ok(lanen.some((l) => l.ziel === 'fader'));
  assert.equal(hinweise.length, 1);
  for (const k of ['geraet.k1', 'geraet.k2', 'geraet.k3']) assert.ok(hinweise[0].includes(k), hinweise[0]);
  assert.ok(!lanen.some((l) => l.ziel === 'geraet.k1' || l.ziel === 'geraet.k2' || l.ziel === 'geraet.k3'));
  passt(g);
});

test('a take without rides gives no lane and no hint', () => {
  const p = projekt([spur('s1', 1)]);
  const { g, hinweise } = entwurf(p, { takte: 4, tempo_bpm: 120, staende: [], szenen: [] });
  assert.deepEqual(hinweise, []);
  assert.equal(g.spuren[0].automation, undefined);
});
