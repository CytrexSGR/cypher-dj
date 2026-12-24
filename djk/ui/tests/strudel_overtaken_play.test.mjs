// A PLAY of the human that arrives while the behaviour layer or the swarm writes a bar step stays: the step derived its text from the older pattern
// and checks for half a second before it writes. Real page server, the stream processes are stand-ins that report every group write as landed.
// The PLAY is placed after the step's check and before its write (no race in the test).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { belegeTestInstanz } from './support/instance.mjs';
import { echterServer } from './support/echter_server.mjs';
import { VORLAUF_BEATS } from '../areas/live/verhalten.ts';

belegeTestInstanz();
process.env.CYPHERDJ_STRUDEL_ZEITLIMIT_MS = '30000';
const T = { timeout: 600_000 };
const CYPHER = { 'x-djk-quelle': 'cypher' };
const tackt = (o, beat) => { o.kern.uhr = { sample: 0, mono_ns: Number(process.hrtime.bigint()), beat, bpm: 6, bpm_pro_s: 0 }; };
const schlafe = (ms) => new Promise((f) => setTimeout(f, ms));
const bis = async (f, ms = 240000) => { const t0 = Date.now(); while (!(await f())) { if (Date.now() - t0 > ms) return false; await schlafe(20); } return true; };
const liesJson = (d) => { try { return JSON.parse(fs.readFileSync(d, 'utf8')); } catch { return null; } };

function attrappe(ordner) {
  let aus = false, zuletzt = null, nr = 1;
  (async () => {
    while (!aus) {
      const v = liesJson(path.join(ordner, 'strom1.von.json'));
      if (v?.gruppe && typeof v.ziel_beat === 'number' && v.gruppe !== zuletzt) {
        zuletzt = v.gruppe;
        fs.writeFileSync(path.join(ordner, 'status.json'), JSON.stringify({ nr: ++nr, ab_beat: v.ziel_beat, fehler: null, taub: [], taub_muster: null,
          gruppe: v.gruppe }));
      }
      await schlafe(10);
    }
  })();
  return () => { aus = true; };
}

async function aufbau(t, name, versatz) {
  const s = await echterServer(t, name, versatz);
  await s.o.proj.sitzung.liveOeffnen('andreas');
  tackt(s.o, 100);
  const ordner = (st) => (st === 1 ? s.muster : `${s.muster}${st}`);
  for (const st of [1, 5]) fs.mkdirSync(ordner(st), { recursive: true });
  fs.writeFileSync(path.join(ordner(5), 'lebt.json'), JSON.stringify({ zeit: Date.now(), strom: 5, ziel: null }));
  const stopps = [1, 5].map((st) => attrappe(ordner(st)));
  t.after(() => stopps.forEach((f) => f()));
  const text = () => fs.readFileSync(path.join(ordner(5), 'strom1.js'), 'utf8').trim();
  const schreibe = (st, x) => {
    fs.writeFileSync(path.join(ordner(st), 'strom1.von.json'), JSON.stringify({ von: 'andreas', zeit: Date.now() }));
    fs.writeFileSync(path.join(ordner(st), 'strom1.js'), `${x}\n`);
  };
  return { ...s, text, schreibe };
}

// Runs bar steps until one writes stream 5; the human's pattern lands between that step's check and its write.
async function playDuringStep(s, typ, lauf) {
  const schritte = () => s.log.filter((x) => x.typ === typ);
  const sehen = s.o.gewissenSehen;   // the group write calls it right between its check and its write
  let gespielt = false;
  s.o.gewissenSehen = function (x) { if (!gespielt) { gespielt = true; s.schreibe(5, 's("cp*2")'); } return sehen.call(this, x); };
  for (let i = 0; i < 30 && !gespielt; i++) {
    const vorher = schritte().length;
    tackt(s.o, lauf().naechsteGrenze - VORLAUF_BEATS + 0.25);
    assert.ok(await bis(() => schritte().length > vorher), 'the step ran');
  }
  s.o.gewissenSehen = sehen;
  assert.ok(gespielt, 'no step with a write was hit');
}

async function nextStep(s, typ, lauf, fertig) {
  tackt(s.o, lauf().naechsteGrenze - VORLAUF_BEATS + 0.25);
  assert.ok(await bis(fertig), typ);
}

test('behaviour layer: a PLAY during a bar step stays and becomes the new base', T, async (t) => {
  const s = await aufbau(t, 'ovv', 80);
  s.schreibe(5, 's("hh*8")');
  assert.equal((await s.post('/verhalten', { aktion: 'setze', stroeme: [{ strom: 5, rolle: 'folgt', eigensinn: 1 }], kopplung: 0, seed: 7, an: true },
    CYPHER)).code, 200);
  await playDuringStep(s, 'verhalten_schritt', () => s.o.verhalten);
  assert.equal(s.text(), 's("cp*2")');
  const vorher = s.log.filter((x) => x.typ === 'verhalten_schritt').length;
  await nextStep(s, 'verhalten_schritt', () => s.o.verhalten, () => s.log.filter((x) => x.typ === 'verhalten_schritt').length > vorher);
  assert.equal(Object.values(s.o.verhalten.stroeme)[0].basis, 's("cp*2")');   // the one stream the layer holds
  assert.ok(s.text().includes('cp*2'), s.text());
});

test('behaviour layer stopped: a PLAY during the write-back of the base stays', T, async (t) => {
  const s = await aufbau(t, 'ovb', 82);
  s.schreibe(5, 's("hh*8")');
  assert.equal((await s.post('/verhalten', { aktion: 'setze', stroeme: [{ strom: 5, rolle: 'folgt', eigensinn: 1 }], kopplung: 0, seed: 7, an: true },
    CYPHER)).code, 200);
  const marke = () => liesJson(path.join(`${s.muster}5`, 'strom1.von.json'))?.schreiber === 'verhalten';
  for (let i = 0; i < 30 && !marke(); i++) {
    const vorher = s.log.filter((x) => x.typ === 'verhalten_schritt').length;
    await nextStep(s, 'verhalten_schritt', () => s.o.verhalten, () => s.log.filter((x) => x.typ === 'verhalten_schritt').length > vorher);
  }
  assert.ok(marke(), 'the layer has written the stream');
  const sehen = s.o.gewissenSehen;
  s.o.gewissenSehen = function (x) { s.schreibe(5, 's("cp*2")'); return sehen.call(this, x); };
  assert.equal((await s.post('/verhalten', { aktion: 'stopp' }, CYPHER)).code, 200);
  s.o.gewissenSehen = sehen;
  assert.equal(s.text(), 's("cp*2")');
});

test('swarm: a PLAY during a generation step stays and the swarm lets the stream go', T, async (t) => {
  const s = await aufbau(t, 'ovs', 81);
  s.schreibe(1, 's("bd*4")');
  const r = await s.post('/schwarm', { aktion: 'start', fuehrer: { strom: 1 }, takte: 1, seed: 7,
    stimmen: [{ name: 'hat', strom: 5, heim: 'x.x.x.x.x.x.x.x.', note: 'c5', unruhe: 3, ferne: 8 }] }, CYPHER);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const lauf = s.o.schwarm;
  await playDuringStep(s, 'schwarm_schritt', () => lauf);
  assert.equal(s.text(), 's("cp*2")');
  // the only stream of the swarm is let go at its next step, so the swarm stops
  await nextStep(s, 'schwarm_schritt', () => lauf, () => s.o.schwarm === null);
  assert.equal(s.text(), 's("cp*2")');
});
