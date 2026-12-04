// Plan time signature phase 2, T5: the page server tells the core the project meter (/k/taktart), counts count-in and quant waits in bars of n, offers the loop REC
// and Beat FX lengths per meter. The 4/4 side of all of this is pinned by taktart_4_core.test.mjs (no /k/taktart, the same OSC).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stapel } from './support/media_library.mjs';
import { ruf, anKern, warte, bis as bisKurz } from './support/proj_stack.mjs';

// Waits for the CONDITION; the cap only bounds a real hang (a loaded runner delays the stand-in core and the page server by seconds), and a timeout fails here.
const bis = async (pruef, ms = 30000) => { const ok = await bisKurz(pruef, ms); assert.ok(ok, `timed out after ${ms} ms waiting for: ${pruef}`); return ok; };
import { quittungsFristMs } from '../areas/proj/recording_deadline.ts';

async function aufbau(t, opt = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-tk3-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const s = await stapel(t, { proj: { arbeitsordner: path.join(d, 'arr') }, attrappe: { toml: 'start_bpm = 200\n' }, ...opt });
  await bis(() => s.o.generation !== null);   // the stand-in core's own hello is in before a test plays a restart (a late hello of generation 0 would count as a brake start)
  s.neustart = (generation) => s.o.vomKern({ adresse: '/e/neustart', felder: { generation, sample: 0 } });
  s.oeffne = async () => { const r = await ruf(s.url, 'POST', '/proj/neu', { name: 'Drei' }); assert.equal(r.code, 200, JSON.stringify(r.j)); return r.j.projekt.rev; };
  s.meter = async (taktart) => {
    const p = (await ruf(s.url, 'GET', '/proj/aktuell')).j.projekt;
    const r = await ruf(s.url, 'POST', '/proj/aendern', { rev: p.rev, label: 'meter', befehle: [{ befehl: 'taktart_setzen', taktart }] });
    assert.equal(r.code, 200, JSON.stringify(r.j));
  };
  s.undo = async () => { const r = (await ruf(s.url, 'GET', '/proj/aktuell')).j.projekt.rev; const u = await ruf(s.url, 'POST', '/proj/undo', { rev: r }); assert.equal(u.code, 200, JSON.stringify(u.j)); };
  s.beats = () => anKern(s.log, '/k/taktart').map((z) => Number(z.felder.beats));
  return s;
}

test('taktart_setzen [3,4] sends /k/taktart beats 3 once; undo sends 4; a change that keeps the meter sends nothing; no project sends nothing', async (t) => {
  const s = await aufbau(t);
  await s.oeffne();
  await warte(200);
  assert.deepEqual(s.beats(), [], 'a new 4/4 project: nothing');
  await s.meter([3, 4]);
  await bis(() => s.beats().length >= 1);
  assert.deepEqual(s.beats(), [3]);
  const p = (await ruf(s.url, 'GET', '/proj/aktuell')).j.projekt;
  const r = await ruf(s.url, 'POST', '/proj/aendern', { rev: p.rev, label: 'tempo', befehle: [{ befehl: 'tempo_setzen', bpm: 150 }] });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  await warte(200);
  assert.deepEqual(s.beats(), [3], 'a change that keeps 3/4 sends nothing');
  await s.undo();
  await warte(200);
  assert.deepEqual(s.beats(), [3], 'undo of the tempo keeps 3/4: nothing');
  await s.undo();
  await bis(() => s.beats().length >= 2);
  assert.deepEqual(s.beats(), [3, 4], 'undo of the meter sends 4');
  const q = anKern(s.log, '/k/taktart')[0].felder;
  assert.equal(q.quelle, 'andreas');
});

test('new generation in a 3/4 project: /k/taktart 3 again; the same generation said again: nothing; in a 4/4 project: nothing', async (t) => {
  const s = await aufbau(t);
  await s.oeffne();
  await s.meter([3, 4]);
  await bis(() => s.beats().length >= 1);
  s.neustart(31);
  await bis(() => s.beats().length >= 2);
  // the stand-in answers a re-subscription with its own hello of generation 0, which the page server takes for a brake start and says 3 once more. The
  // server holds generation 31 from the line above, so generation 0 is that hello, handled in the same step that sends the second extra 3: wait for it
  await bis(() => s.o.generation === 0);   // the stand-in hello of generation 0 came
  await bis(() => s.beats().length >= 3);
  const bisher = s.beats();
  assert.deepEqual(bisher, [3, 3, 3], `the restarted core counts 4 again, the page server tells it 3 (new generation, then the brake start): ${bisher}`);
  s.neustart(s.o.generation);   // the generation the page server holds now
  await warte(300);
  assert.deepEqual(s.beats(), bisher, 'the same generation: nothing');
  await s.meter([4, 4]);
  await bis(() => s.beats().length > bisher.length);
  assert.deepEqual(s.beats(), [...bisher, 4]);
  s.neustart(32);
  await warte(400);
  assert.deepEqual(s.beats(), [...bisher, 4], 'a new generation in a 4/4 project: nothing');
});

test('a 3/4 project closed: the core is told 4', async (t) => {
  const s = await aufbau(t);
  await s.oeffne();
  await s.meter([3, 4]);
  await bis(() => s.beats().length >= 1);
  const z = await ruf(s.url, 'POST', '/proj/schliessen', {});
  assert.equal(z.code, 200, JSON.stringify(z.j));
  await bis(() => s.beats().length >= 2);
  assert.deepEqual(s.beats(), [3, 4]);
});

test('quittungsFristMs counts bars of n: 3/4 count-in 2 bars waits 6 beats, quant 2 waits 3, a running start 3', () => {
  const a = (o = {}) => ({ bpm: 60, quant: 0, vorzaehlerTakte: 0, laufend: false, loopBeats: null, ...o });
  assert.equal(quittungsFristMs(a({ proTakt: 3, quant: 2, vorzaehlerTakte: 2 })), (3 + 6) * 1000 + 4000);
  assert.equal(quittungsFristMs(a({ proTakt: 3, laufend: true })), 3 * 1000 + 4000);
  assert.equal(quittungsFristMs(a({ proTakt: 3, laufend: true, loopBeats: 6 })), (3 + 6) * 1000 + 4000);
  assert.equal(quittungsFristMs(a({ proTakt: 7, quant: 2, vorzaehlerTakte: 1 })), (7 + 7) * 1000 + 4000);
  assert.equal(quittungsFristMs(a({ quant: 2, vorzaehlerTakte: 2 })), (4 + 8) * 1000 + 4000, 'no proTakt = 4');
});

test('3/4: a recording with a count-in of 2 bars asks the core for the count-in and the transport for 6 beats; the HTTP route refuses vorzaehl_beats', async (t) => {
  const s = await aufbau(t);
  await s.oeffne();
  const p0 = (await ruf(s.url, 'GET', '/proj/aktuell')).j.projekt;
  const a = await ruf(s.url, 'POST', '/proj/aendern', { rev: p0.rev, label: 'Spur', befehle: [{ befehl: 'tempo_setzen', bpm: 200 }, { befehl: 'spur_neu', art: 'audio', name: 'Gitarre' }, { befehl: 'taktart_setzen', taktart: [3, 4] }] });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const p1 = (await ruf(s.url, 'GET', '/proj/aktuell')).j.projekt;
  const b = await ruf(s.url, 'POST', '/proj/aendern', { rev: p1.rev, label: 'Arm', befehle: [{ befehl: 'spur_aendern', spur_id: p1.spuren[0].id, eingang: { art: 'intern', name: 'erz/1' }, arm: true }, { befehl: 'aufnahme_setzen', vorzaehler_takte: 2 }] });
  assert.equal(b.code, 200, JSON.stringify(b.j));
  const zugang = s.o.proj.zugang, echt = zugang.transport.bind(zugang), aufrufe = [];
  zugang.transport = (d, q) => { aufrufe.push(d); return echt(d, q); };
  const st = await ruf(s.url, 'POST', '/proj/aufnahme', { aktion: 'start', von_beat: 0 });
  assert.equal(st.code, 200, JSON.stringify(st.j));
  assert.equal(anKern(s.log, '/k/rec/start')[0].felder.vorzaehler_takte, 2);
  assert.equal(aufrufe[0].vorzaehl_beats, 6, 'two bars of 3 beats (4/4 would give 8)');
  await warte(300);
  const stop = await ruf(s.url, 'POST', '/proj/aufnahme', { aktion: 'stopp' });
  assert.equal(stop.code, 200, JSON.stringify(stop.j));
  const z = await ruf(s.url, 'POST', '/proj/transport', { aktion: 'start', beat: 0, vorzaehl_beats: 8 });
  assert.equal(z.code, 400, 'the HTTP route refuses vorzaehl_beats as ever');
});

test('3/4: /loop rec accepts 12 and 3 and the classic 16 and 4, refuses 5 and 13; 4/4 keeps 1, 2, 4, 8, 16, 32 and refuses 3 and 12', async (t) => {
  const s = await aufbau(t);
  const rec = (beats, name) => ruf(s.url, 'POST', '/loop', { aktion: 'rec', beats, name });
  for (const b of [1, 2, 4, 8, 16, 32]) assert.equal((await rec(b, `vier_${b}`)).code, 200, `4/4 beats ${b}`);
  for (const b of [3, 12, 24]) assert.equal((await rec(b, `vier_x${b}`)).code, 400, `4/4 beats ${b}`);
  await s.oeffne();
  await s.meter([3, 4]);
  for (const b of [1, 2, 3, 4, 6, 8, 12, 16, 24, 32]) assert.equal((await rec(b, `drei_${b}`)).code, 200, `3/4 beats ${b}`);
  for (const b of [5, 13, 7, 9]) assert.equal((await rec(b, `drei_x${b}`)).code, 400, `3/4 beats ${b}`);
  assert.deepEqual(anKern(s.log, '/k/loop/rec').map((z) => z.felder.beats), [1, 2, 4, 8, 16, 32, 1, 2, 3, 4, 6, 8, 12, 16, 24, 32]);
});

test('Beat FX beats: the page server accepts the contract set at every meter (3, 6, 12, 14 in 3/4 and in 4/4), refuses 13 and 32', async (t) => {
  const s = await aufbau(t);
  const fx = (beats) => ruf(s.url, 'POST', '/fx', { einheit: 1, art: 1, beats, wet: 0.5, param1: 0.5, param2: 0.5, param3: 0.5, an: true });
  for (const b of [0.25, 0.5, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 16]) assert.equal((await fx(b)).code, 200, `beats ${b}`);
  for (const b of [13, 15, 32, 0]) assert.equal((await fx(b)).code, 400, `beats ${b}`);
});

test('restart gap: the core already counts 3 when the page server starts; a project opened in 4/4 then sends /k/taktart 4 (learned from the first /takt)', async (t) => {
  const s = await aufbau(t);
  // the page server believes the core counts 4 (its own start); the core says it counts 3 (bar 2 starts at beat 3)
  assert.deepEqual(s.beats(), []);
  s.o.vomKern({ adresse: '/takt', felder: { takt: 1, phrase: 1, sample: 0, beat: 0, bpm: 120 } });
  await warte(150);
  assert.deepEqual(s.beats(), [], 'bar 1 says nothing about n, and a project is not open');
  s.o.vomKern({ adresse: '/takt', felder: { takt: 3, phrase: 1, sample: 0, beat: 6, bpm: 120 } });
  await bis(() => s.beats().length >= 1);
  assert.deepEqual(s.beats(), [4], 'the core counts 3, no project open: it is told 4 once');
  s.o.vomKern({ adresse: '/takt', felder: { takt: 5, phrase: 1, sample: 0, beat: 12, bpm: 120 } });
  await warte(150);
  assert.deepEqual(s.beats(), [4], 'learned once: a later /takt (the bar numbers of the change in flight) does not send again');
});

test('restart gap: the core counts 4 at the first /takt: a 4/4 session still sends nothing', async (t) => {
  const s = await aufbau(t);
  await s.oeffne();
  s.o.vomKern({ adresse: '/takt', felder: { takt: 3, phrase: 1, sample: 0, beat: 8, bpm: 120 } });
  await warte(300);
  assert.deepEqual(s.beats(), []);
});
