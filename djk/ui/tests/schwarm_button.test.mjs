// The two knobs of the pattern swarm: POST/GET /schwarm/knopf against the real page server with a real check child. Stream processes are stand-ins that
// land every group, the core is a log, the clock stands (set by hand), and the graph load is a stand-in too (the core would have to answer it).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { belegeTestInstanz } from './support/instance.mjs';
import { echterServer } from './support/echter_server.mjs';

belegeTestInstanz();
process.env.CYPHERDJ_STRUDEL_ZEITLIMIT_MS = '30000';
const T = { timeout: 300_000 };
const CYPHER = { 'x-djk-quelle': 'cypher' };
const tackt = (o, beat, bpm = 0.001) => { o.kern.uhr = { sample: 0, mono_ns: Number(process.hrtime.bigint()), beat, bpm, bpm_pro_s: 0 }; };
const schlafe = (ms) => new Promise((f) => setTimeout(f, ms));
const bis = async (f, ms = 30000) => { const t0 = Date.now(); while (!(await f())) { if (Date.now() - t0 > ms) return false; await schlafe(20); } return true; };
const liesJson = (d) => { try { return JSON.parse(fs.readFileSync(d, 'utf8')); } catch { return null; } };

function attrappe(ordner) {
  let aus = false, zuletzt = null, nr = 1;
  (async () => {
    while (!aus) {
      const v = liesJson(path.join(ordner, 'strom1.von.json'));
      if (v?.gruppe && typeof v.ziel_beat === 'number' && v.gruppe !== zuletzt) {
        zuletzt = v.gruppe;
        fs.writeFileSync(path.join(ordner, 'status.json'), JSON.stringify({ nr: ++nr, ab_beat: v.ziel_beat, fehler: null, taub: [], taub_muster: null, gruppe: v.gruppe }));
      }
      await schlafe(10);
    }
  })();
  return () => { aus = true; };
}

async function aufbau(t, name, versatz, lebende = [5, 6]) {
  const s = await echterServer(t, name, versatz);
  await s.o.proj.sitzung.liveOeffnen('andreas');
  tackt(s.o, 100);
  const ordner = (st) => (st === 1 ? s.muster : `${s.muster}${st}`);
  for (const st of [1, 5, 6]) fs.mkdirSync(ordner(st), { recursive: true });
  for (const st of lebende) fs.writeFileSync(path.join(ordner(st), 'lebt.json'), JSON.stringify({ zeit: Date.now(), strom: st, ziel: null }));
  fs.writeFileSync(path.join(ordner(1), 'strom1.js'), 's("bd*4")\n');
  const stopps = [1, 5, 6].map((st) => attrappe(ordner(st)));
  t.after(() => stopps.forEach((f) => f()));
  const graphen = [];
  s.o.graphSetzen = async (d) => { graphen.push([d.kanal, d.name]); s.o.stand.graphen_geladen[d.kanal] = d.name; return { code: 200, j: {} }; };
  const lage = async () => (await fetch(`${s.url}/schwarm/knopf`)).json();
  const text = (st) => { try { return fs.readFileSync(path.join(ordner(st), 'strom1.js'), 'utf8'); } catch { return ''; } };
  const knopf = (d, kopf) => s.post('/schwarm/knopf', d, kopf);
  const spur = (st) => s.o.proj.zugang.offen().projekt.spuren.find((x) => x.art === 'strom' && x.strom === st);
  const geschrieben = () => s.log.filter((x) => x.typ === 'schwarm_knopf').length;
  const drehe = async (d, kopf) => { const n = geschrieben(); const r = await knopf(d, kopf); assert.equal(r.code, 200, JSON.stringify(r.j)); assert.ok(await bis(() => geschrieben() > n), 'the knob was written'); };
  return { ...s, ordner, lage, text, knopf, spur, drehe, graphen };
}
const schritte = (text) => [...text.matchAll(/note\("\[([^\]]*)\]"\)/g)].flatMap((m) => m[1].split(' ').flatMap((x, i) => (x === '~' ? [] : [i])));

test('MENGE from closed starts the swarm by itself: a free stream, a track named SCHWARM at -6 dB, the drum sound, never on the kick', T, async (t) => {
  const s = await aufbau(t, 'sk1', 40);
  let r = await s.knopf({ menge: 0.03 });
  assert.deepEqual([r.code, r.j.an], [200, false]);
  assert.equal(s.spur(5), undefined, 'a closed knob changes nothing');
  r = await s.knopf({ menge: 0.8 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual([r.j.an, r.j.strom, r.j.menge], [true, 5, 0.8], JSON.stringify([r.j, s.log.slice(-4)]));
  assert.ok(r.j.schlaege > 0 && r.j.schlaege <= r.j.budget);
  assert.deepEqual([s.spur(5).name, s.spur(5).fader_db], ['SCHWARM', -6]);
  assert.deepEqual(s.graphen, [['erz/5', 'drums-909']]);
  const h = schritte(s.text(5));
  assert.equal(h.length, r.j.schlaege);
  for (const i of h) assert.ok(i % 4 !== 0, `hit on kick step ${i + 1}`);
  assert.ok(s.o.schwarm.naechsteGrenze > 0);
});

test('a stream with a pattern of his is never taken; without a free stream nothing changes and the answer says why', T, async (t) => {
  const s = await aufbau(t, 'sk2', 41);
  fs.writeFileSync(path.join(s.ordner(5), 'strom1.js'), 's("hh*8")\n');
  let r = await s.knopf({ menge: 0.5 });
  assert.equal(r.j.strom, 6);
  assert.equal(s.text(5), 's("hh*8")\n');
  assert.equal(s.spur(5)?.name === 'SCHWARM', false);
  const s2 = await aufbau(t, 'sk3', 42, [5]);
  fs.writeFileSync(path.join(s2.ordner(5), 'strom1.js'), 's("hh*8")\n');
  r = await s2.knopf({ menge: 0.5 });
  assert.deepEqual([r.code, r.j.an], [200, false]);
  assert.ok(['kein_freier_strom', 'kein_erzeuger'].includes(r.j.hinweis), r.j.hinweis);
  assert.equal(s2.text(5), 's("hh*8")\n');
});

test('the knobs: written at the next bar without a generation, rests at zero, a pulled down stream takes no room, the stream stays his swarm', T, async (t) => {
  const s = await aufbau(t, 'sk4', 43);
  fs.writeFileSync(path.join(s.ordner(6), 'strom1.js'), 's("hh*16")\n');   // his hats fill every step
  assert.equal((await s.knopf({ menge: 1 })).j.strom, 5);
  assert.ok((await s.lage()).frei < 2, 'a full bar');
  assert.ok(schritte(s.text(5)).length <= 2);
  s.o.stand.regler['erz/6/fader'] = -40;
  await s.drehe({ menge: 1 });
  let l = await s.lage();
  assert.equal(l.frei, 12, 'the pulled down stream no longer counts');
  assert.ok(schritte(s.text(5)).length > 2);
  assert.equal(s.o.schwarm.modell.generation, 1, 'no generation step for a knob');
  await s.drehe({ weite: 0 });
  assert.deepEqual(s.o.schwarm.modell.stimmen.map((v) => [v.ferne, v.unruhe]), [[0, 2], [0, 2], [0, 2], [0, 2]]);
  await s.drehe({ menge: 0 });
  assert.deepEqual(schritte(s.text(5)), [], 'amount zero: nothing sounds');
  assert.equal((await s.lage()).schlaege, 0);
  assert.deepEqual(s.o.schwarm.losgelassen, {}, 'its own writes are not foreign');
  tackt(s.o, s.o.schwarm.knopf.nullSeit + 129);
  assert.ok(await bis(() => !s.o.schwarm), '32 bars closed end the swarm');
  assert.ok(s.log.some((x) => x.typ === 'schwarm_stopp' && x.grund === 'ruhe'));
});

test('without a kick the clock stands in; his knob works while the AI is stopped, the AI tool does not; AUTO off holds the stream', T, async (t) => {
  const s = await aufbau(t, 'sk5', 44);
  fs.writeFileSync(path.join(s.ordner(1), 'strom1.js'), 'silence\n');
  s.o.handBremse = true;
  let r = await s.knopf({ menge: 0.5 }, CYPHER);
  assert.deepEqual([r.code, r.j.fehler], [409, 'ki_gestoppt']);
  r = await s.knopf({ menge: 0.5 });
  assert.deepEqual([r.code, r.j.an], [200, true], JSON.stringify([r.j, s.log.slice(-4)]));
  assert.equal(s.o.schwarm.fuehrer, 'uhr');
  for (const i of schritte(s.text(5))) assert.ok(i % 4 !== 0);
  assert.equal((await s.post('/strudel/autonom', { an: false, strom: 5 })).code, 200);
  const vorher = s.text(5);
  r = await s.knopf({ menge: 1 });
  assert.ok(await bis(() => s.o.schwarm.knopf.neu === false && !s.o.schwarm.laeuftSchritt));
  assert.equal(s.text(5), vorher, 'AUTO off: nothing is written');
});

test('a swarm the AI started is taken over: the knob caps its hits, its leader stays', T, async (t) => {
  const s = await aufbau(t, 'sk6', 45);
  const stimmen = [{ name: 'hat', strom: 5, heim: 'x.x.x.x.x.x.x.x.', note: 'c5' }];
  const r = await s.post('/schwarm', { aktion: 'start', fuehrer: { strom: 1 }, stimmen, takte: 1, seed: 7 }, CYPHER);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(schritte(s.text(5)).length, 8);
  await s.drehe({ menge: 0.2 });
  const h = schritte(s.text(5));
  assert.equal(h.length, 2, 'capped');
  for (const i of h) assert.ok(i % 4 !== 0);
  assert.equal(s.o.schwarm.fuehrer, 1);
  assert.equal(s.o.schwarm.modell.stimmen[0].ferne, 3, 'WEITE not turned: the voices keep their own width');
});

test('a bad value is refused', T, async (t) => {
  const s = await aufbau(t, 'sk7', 46);
  for (const d of [{}, { menge: 2 }, { weite: 'x' }]) assert.equal((await s.knopf(d)).code, 400, JSON.stringify(d));
});

test('a pattern of his on the SCHWARM stream is never overwritten, also when it has velocities', T, async (t) => {
  const s = await aufbau(t, 'sk8', 47);
  assert.equal((await s.knopf({ menge: 0.5 })).j.strom, 5);
  await s.o.schwarmStopp('stopp');
  const seins = 'note("c2 eb2 g2 c3").velocity("0.9 0.7 0.8 0.6")\n';
  fs.writeFileSync(path.join(s.ordner(5), 'strom1.js'), seins);
  const r = await s.knopf({ menge: 0.5 });
  assert.equal(r.j.strom, 6, JSON.stringify(r.j));
  assert.equal(s.text(5), seins);
});

test('stopped from outside, the last hits stay, the row says so and MENGE at the bottom silences them', T, async (t) => {
  const s = await aufbau(t, 'sk9', 48);
  assert.equal((await s.knopf({ menge: 0.8 })).j.an, true);
  await s.o.schwarmStopp('abbruch');   // Stop Cypher
  assert.ok(schritte(s.text(5)).length > 0, 'nothing is pulled away from under him');
  let l = await s.lage();
  assert.deepEqual([l.an, l.steht, l.menge], [false, true, 0.8], JSON.stringify(l));
  const r = await s.knopf({ menge: 0 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.ok(await bis(() => schritte(s.text(5)).length === 0), s.text(5));
  l = await s.lage();
  assert.deepEqual([l.an, l.steht ?? false, l.menge], [false, false, 0], JSON.stringify(l));
});

test('a kick on the drum kit stream is a kick too, and the drum notes of the swarm raise no low-end finding', T, async (t) => {
  const s = await aufbau(t, 'sk10', 49);
  fs.writeFileSync(path.join(s.ordner(1), 'strom1.js'), 'silence\n');
  s.o.stand.graphen_geladen['erz/6'] = 'drums-909';
  fs.writeFileSync(path.join(s.ordner(6), 'strom1.js'), 'stack(note("~ ~ ~ 36 ~ ~ ~ ~ ~ 36 ~ ~ ~ ~ ~ ~"), note("42*16"))\n');
  assert.equal((await s.knopf({ menge: 1 })).j.strom, 5);
  const h = schritte(s.text(5));
  assert.ok(h.length > 0);
  for (const i of h) assert.ok(i !== 3 && i !== 9, `hit on his kick, step ${i + 1}: ${h}`);
  assert.equal(s.o.schwarm.fuehrer, 6);
  s.o.stand.graphen_geladen['erz/6'] = 'bass-rolling';
  fs.writeFileSync(path.join(s.ordner(6), 'strom1.js'), 'note("c1*16")\n');
  const k = await (await fetch(`${s.url}/schritte`)).json();
  const tief = (k.tief_auf_tief ?? []).filter((e) => JSON.stringify(e.wer).includes('drums-909'));
  assert.deepEqual(tief, [], JSON.stringify(k.tief_auf_tief));
});

test('a clock that begins again while the knob is closed: the 32 bars count from the new clock and end the swarm', T, async (t) => {
  const s = await aufbau(t, 'sk7', 46);
  assert.equal((await s.knopf({ menge: 0.8 })).j.an, true);
  await s.drehe({ menge: 0 });
  assert.ok(await bis(() => s.o.schwarm.knopf.nullSeit !== null));
  await schlafe(200);
  tackt(s.o, 8);
  assert.ok(await bis(() => s.o.schwarm.knopf.nullSeit < 9, 5000), 'counts from the new clock');
  tackt(s.o, 138);
  assert.ok(await bis(() => !s.o.schwarm), '32 bars closed end the swarm');
});
