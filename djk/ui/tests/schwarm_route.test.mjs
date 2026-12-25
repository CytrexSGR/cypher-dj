// Pattern swarm task T2: POST/GET /schwarm against the real page server (own temp folders and ports of the test instance, see support/echter_server.mjs)
// with a real check child; the stream processes are stand-ins that answer every new group like a process that lands it. The core is a log,
// the clock is set by hand and stands (see STEHT) except in the landing check (see LANGSAM). The leader pattern and the foreign write are written into the stream folder directly,
// which is what POST /strudel does at the end.
// It also measures how long one generation step takes (`dauer_ms`, printed with t.diagnostic): the number behind VORLAUF_BEATS in schwarm.ts.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { belegeTestInstanz } from './support/instance.mjs';
import { echterServer } from './support/echter_server.mjs';
import { VORLAUF_BEATS } from '../areas/live/schwarm.ts';

belegeTestInstanz();
process.env.CYPHERDJ_STRUDEL_ZEITLIMIT_MS = '30000';   // the check child limit is a load limit, not what these tests examine
const T = { timeout: 300_000 };
const CYPHER = { 'x-djk-quelle': 'cypher' };
const BPM = 120;   // the tempo of the lead time figure below: the step (about 0.5 s) fits 4 beats; at 240 BPM the group lands a bar late when the step starts at the first moment of the window (measured, see schwarm.ts)
// The clock stands (almost no beats pass in a test): a running one reached the next boundary by itself while a loaded machine was still between two lines
// of a test, so a step ran that no line had asked for (generation 3 instead of 2).
const STEHT = 0.001;
// The one step test that checks the landing needs a running clock, or a late step could not be seen: 0.2 beats per second make the 3.75 beats of lead
// time 19 s, so a loaded runner still lands on the boundary (CI 724 took longer than 1.9 s) and a step slower than that lands a bar late.
const LANGSAM = 12;
const tackt = (o, beat, bpm = STEHT) => { o.kern.uhr = { sample: 0, mono_ns: Number(process.hrtime.bigint()), beat, bpm, bpm_pro_s: 0 }; };
const schlafe = (ms) => new Promise((f) => setTimeout(f, ms));
const bis = async (f, ms = 30000) => { const t0 = Date.now(); while (!(await f())) { if (Date.now() - t0 > ms) return false; await schlafe(20); } return true; };
const liesJson = (d) => { try { return JSON.parse(fs.readFileSync(d, 'utf8')); } catch { return null; } };

const HAT = { name: 'hat', strom: 5, heim: 'x.x.x.x.x.x.x.x.', note: 'c5' };
const RIM = { name: 'rim', strom: 5, heim: '....x.......x...', note: 'd4' };
const BASS = { name: 'bass', strom: 6, heim: 'x..x..x...x..x..', note: 'c2', meidet_fuehrer: true };
const STIMMEN = [HAT, RIM, BASS];

// the stand-in of a stream process: answers every new group of its folder as landed, until stopped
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

async function aufbau(t, name, versatz) {
  const s = await echterServer(t, name, versatz);
  await s.o.proj.sitzung.liveOeffnen('andreas');
  tackt(s.o, 100);
  const ordner = (st) => (st === 1 ? s.muster : `${s.muster}${st}`);
  for (const st of [1, 5, 6]) fs.mkdirSync(ordner(st), { recursive: true });
  for (const st of [5, 6]) fs.writeFileSync(path.join(ordner(st), 'lebt.json'), JSON.stringify({ zeit: Date.now(), strom: st, ziel: null }));
  fs.writeFileSync(path.join(ordner(1), 'strom1.js'), 's("bd*4")\n');   // the human's drums: the leader
  const stopps = [1, 5, 6].map((st) => attrappe(ordner(st)));
  t.after(() => stopps.forEach((f) => f()));
  const lage = async () => (await fetch(`${s.url}/schwarm`)).json();
  const text = (st) => fs.readFileSync(path.join(ordner(st), 'strom1.js'), 'utf8');
  const start = (extra = {}) => s.post('/schwarm', { aktion: 'start', fuehrer: { strom: 1 }, stimmen: STIMMEN, takte: 1, seed: 7, ...extra }, CYPHER);
  // put the clock into the lead time of the next boundary
  const vorGrenze = (rest = 0.25, bpm) => tackt(s.o, s.o.schwarm.naechsteGrenze - VORLAUF_BEATS + rest, bpm);
  return { ...s, ordner, lage, text, start, vorGrenze };
}
const sechzehn = /note\("\[(?:\S+ ){15}\S+\]"\)\.velocity\("\[(?:\S+ ){15}\S+\]"\)/;

test('start: generation 1, both streams carry the rendered patterns, the leader is read', T, async (t) => {
  const s = await aufbau(t, 'sw1', 30);
  const r = await s.start();
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.laeuft, true);
  assert.equal(r.j.generation, 1);
  assert.deepEqual(r.j.fuehrer, { strom: 1, raster: 'x...x...x...x...', still: false });
  assert.deepEqual(r.j.stimmen.map((v) => [v.name, v.strom, v.raster, v.heim]), [['hat', 5, HAT.heim, HAT.heim], ['rim', 5, RIM.heim, RIM.heim], ['bass', 6, BASS.heim, BASS.heim]]);
  assert.deepEqual(r.j.verlauf, [1]);
  assert.match(s.text(5), /^stack\(/);
  assert.equal(s.text(5).match(new RegExp(sechzehn, 'g')).length, 2, 'two voices on stream 5');
  assert.match(s.text(6), sechzehn);
  assert.match(s.text(6), /^note\("\[~ /, 'the bass hit on step 1 (a leader kick step) is silent');
  assert.ok(fs.existsSync(path.join(s.o.wirtBasis(), 'schwarm.json')), 'state file written');
  assert.equal(s.o.schwarm.ankerBeat % 4, 0);
  assert.equal(s.o.schwarm.naechsteGrenze, s.o.schwarm.ankerBeat + 4);
});

test('one generation step: generation 2 sounds from the boundary, the step takes dauer_ms', T, async (t) => {
  const s = await aufbau(t, 'sw2', 31);
  assert.equal((await s.start()).code, 200);
  const vorher = [s.text(5), s.text(6)];
  const grenze = s.o.schwarm.naechsteGrenze;
  s.log.length = 0;
  s.vorGrenze(0.25, LANGSAM);
  assert.ok(await bis(() => s.log.some((x) => x.typ === 'schwarm_schritt')), 'the step finished');   // the generation number moves before the write, the log line comes after it
  assert.equal((await s.lage()).generation, 2);
  const z = s.log.find((x) => x.typ === 'schwarm_schritt');
  assert.ok(z, 'log line schwarm_schritt');
  t.diagnostic(`dauer_ms=${z.dauer_ms} (one whole step at ${BPM} BPM = ${(z.dauer_ms / 1000 * BPM / 60).toFixed(2)} beats; VORLAUF_BEATS=${VORLAUF_BEATS})`);
  assert.equal(z.grenze_beat, grenze);
  assert.equal(z.ab_beat, z.grenze_beat, 'the group landed on the boundary, not a bar late');
  assert.ok(z.geschrieben.length > 0);
  assert.notDeepEqual([s.text(5), s.text(6)], vorher, 'a pattern changed');
  const l = await s.lage();
  assert.equal(l.verpasst, 0);
  assert.deepEqual(l.verlauf, [1, 2]);
  assert.equal(s.o.schwarm.naechsteGrenze, grenze + 4);
});

test('a foreign write lets that stream go; the rest plays on', T, async (t) => {
  const s = await aufbau(t, 'sw3', 32);
  assert.equal((await s.start()).code, 200);
  fs.writeFileSync(path.join(s.ordner(6), 'strom1.js'), 'note("c1")\n');   // someone else wrote stream 6
  s.log.length = 0;
  s.vorGrenze();
  assert.ok(await bis(() => s.log.some((x) => x.typ === 'schwarm_schritt')), 'the step finished');   // the generation number moves before the write, the log line comes after it
  assert.equal((await s.lage()).generation, 2);
  const l = await s.lage();
  assert.equal(l.stimmen.find((v) => v.name === 'bass').losgelassen, 'fremd_geschrieben');
  assert.equal(l.stimmen.find((v) => v.name === 'hat').losgelassen, undefined);
  assert.equal(s.text(6), 'note("c1")\n', 'the foreign pattern is left alone');
  assert.deepEqual(s.log.find((x) => x.typ === 'schwarm_schritt').geschrieben, [5], 'only stream 5 was written');
  assert.equal(l.laeuft, true);
});

test('stop: ok, the streams keep their pattern, a second stop says false, the state file is gone', T, async (t) => {
  const s = await aufbau(t, 'sw4', 33);
  assert.equal((await s.start()).code, 200);
  const texte = [s.text(5), s.text(6)];
  let r = await s.post('/schwarm', { aktion: 'stopp' }, CYPHER);
  assert.deepEqual([r.code, r.j.ok, r.j.gestoppt], [200, true, true]);
  r = await s.post('/schwarm', { aktion: 'stopp' }, CYPHER);
  assert.deepEqual([r.code, r.j.ok, r.j.gestoppt], [200, true, false]);
  assert.deepEqual([s.text(5), s.text(6)], texte);
  assert.deepEqual(await s.lage(), { laeuft: false });
  assert.equal(fs.existsSync(path.join(s.o.wirtBasis(), 'schwarm.json')), false);
  assert.ok(s.log.some((x) => x.typ === 'schwarm_stopp' && x.grund === 'stopp'));
});

test('restore: a second server on the state file resumes the swarm and skips the boundaries that passed', T, async (t) => {
  const s = await aufbau(t, 'sw5', 34);
  assert.equal((await s.start()).code, 200);
  s.vorGrenze();
  assert.ok(await bis(() => s.log.some((x) => x.typ === 'schwarm_schritt')), 'the step finished (and saved)');
  await s.o.stoppe();   // a stop of the server keeps the state file
  const datei = path.join(s.o.wirtBasis(), 'schwarm.json');
  assert.ok(fs.existsSync(datei), 'the file survives the stop of the server');
  const gespeichert = liesJson(datei);
  const s2 = await aufbau(t, 'sw5b', 35);
  fs.copyFileSync(datei, path.join(s2.o.wirtBasis(), 'schwarm.json'));
  tackt(s2.o, gespeichert.naechste_grenze_beat + 9);   // two bars and more past the boundary
  s2.o.schwarmLaden();   // what lebenslauf start does right after spurenLaden
  const l = await s2.lage();
  assert.equal(l.laeuft, true);
  assert.equal(l.generation, 2);
  assert.deepEqual(l.stimmen.map((v) => v.raster), gespeichert.modell.stimmen.map((v) => v.jetzt.map((b) => (b ? 'x' : '.')).join('')));
  assert.equal(s2.o.schwarm.geschrieben[5], gespeichert.geschrieben[5], 'the written text comes from the file');
  assert.ok(await bis(() => s2.o.schwarm.nachLaden === false), 'first tick with a clock');
  assert.ok(s2.o.schwarm.naechsteGrenze > gespeichert.naechste_grenze_beat + 9, 'boundaries skipped');
  assert.equal((await s2.lage()).generation, 2, 'a missed boundary is skipped, not computed');
});

test('refusals name what would have worked', T, async (t) => {
  const s = await aufbau(t, 'sw6', 36);
  let r = await s.post('/schwarm', { aktion: 'setze', unruhe_alle: 2 }, CYPHER);
  assert.deepEqual([r.code, r.j.fehler], [409, 'kein_schwarm']);
  r = await s.start({ stimmen: [{ ...HAT, strom: 1 }] });
  assert.deepEqual([r.code, r.j.fehler], [400, 'strom_ist_fuehrer']);
  r = await s.start({ stimmen: [{ ...HAT, heim: 'x.x' }] });
  assert.deepEqual([r.code, r.j.fehler, r.j.stimme], [400, 'raster_ungueltig', 'hat']);
  r = await s.start({ stimmen: Array.from({ length: 9 }, (_, i) => ({ ...HAT, name: `v${i}` })) });
  assert.deepEqual([r.code, r.j.fehler], [400, 'zu_viele_stimmen']);
  r = await s.start({ tonart: 'F-moll' });
  assert.deepEqual([r.code, r.j.fehler], [400, 'tonart_ungueltig']);
  assert.match(r.j.text, /F:minor/);
  r = await s.start({ takte: 3 });
  assert.deepEqual([r.code, r.j.fehler], [400, 'aktion']);
  assert.equal((await s.post('/strudel/autonom', { an: false, strom: 6 })).code, 200);
  r = await s.start();
  assert.deepEqual([r.code, r.j.fehler, r.j.strom], [409, 'auto_aus', 6], JSON.stringify(r.j));
  assert.deepEqual(await s.lage(), { laeuft: false }, 'no swarm left behind by a refusal');
});

test('a clock that begins again: the next boundary is anchored anew and the swarm goes on, also after a server restart', T, async (t) => {
  const s = await aufbau(t, 'sw7', 37);
  assert.equal((await s.start()).code, 200);
  await schlafe(200);   // the swarm has seen the old clock
  tackt(s.o, 8.5);
  assert.ok(await bis(() => s.o.schwarm.naechsteGrenze === 16, 5000), `anchored anew, not ${s.o.schwarm.naechsteGrenze}`);
  assert.equal((await s.lage()).generation, 1, 'no step for the jump itself');
  s.vorGrenze();
  assert.ok(await bis(() => s.log.some((x) => x.typ === 'schwarm_schritt')), 'the step finished');
  assert.equal((await s.lage()).generation, 2);

  const datei = path.join(s.o.wirtBasis(), 'schwarm.json');
  await s.o.stoppe();
  fs.writeFileSync(datei, JSON.stringify({ ...liesJson(datei), naechste_grenze_beat: 4000 }));   // saved under the old clock
  const s2 = await aufbau(t, 'sw7b', 38);
  fs.copyFileSync(datei, path.join(s2.o.wirtBasis(), 'schwarm.json'));
  tackt(s2.o, 8.5);
  s2.o.schwarmLaden();
  assert.ok(await bis(() => s2.o.schwarm.naechsteGrenze === 16, 5000), `anchored anew, not ${s2.o.schwarm.naechsteGrenze}`);
});
