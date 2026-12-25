// Channel behaviour task T2a: POST/GET /verhalten against the real page server (own temp folders and ports of the test instance, see support/echter_server.mjs)
// with a real check child; the stream processes are stand-ins that answer every new group like a process that lands it. The core is a log, the clock is set
// by hand (6 BPM, so the clock hardly moves between two steps). Base patterns are written into the stream folders directly, which is what POST /strudel does at the end.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { belegeTestInstanz } from './support/instance.mjs';
import { echterServer } from './support/echter_server.mjs';
import { VORLAUF_BEATS } from '../areas/live/verhalten.ts';
import { istHuelle } from '../verhalten_model.ts';

belegeTestInstanz();
process.env.CYPHERDJ_STRUDEL_ZEITLIMIT_MS = '30000';   // the check child limit is a load limit, not what these tests examine
const T = { timeout: 300_000 };
const CYPHER = { 'x-djk-quelle': 'cypher' };
const BPM = 6;   // a slow clock (0.1 beats per second): between two hand-set bars no step starts by itself, also on a loaded runner (CI 725, 726)
const tackt = (o, beat) => { o.kern.uhr = { sample: 0, mono_ns: Number(process.hrtime.bigint()), beat, bpm: BPM, bpm_pro_s: 0 }; };
const schlafe = (ms) => new Promise((f) => setTimeout(f, ms));
const bis = async (f, ms = 30000) => { const t0 = Date.now(); while (!(await f())) { if (Date.now() - t0 > ms) return false; await schlafe(20); } return true; };
const liesJson = (d) => { try { return JSON.parse(fs.readFileSync(d, 'utf8')); } catch { return null; } };

const HAT = 's("hh*8")';
const MELODIE = 'note("c3 e3 g3 b3")';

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
  for (const st of [5, 6]) {
    fs.mkdirSync(ordner(st), { recursive: true });
    fs.writeFileSync(path.join(ordner(st), 'lebt.json'), JSON.stringify({ zeit: Date.now(), strom: st, ziel: null }));
  }
  const schreibe = (st, text, von = 'andreas') => {   // what POST /strudel does at the end
    fs.writeFileSync(path.join(ordner(st), 'strom1.von.json'), JSON.stringify({ von, zeit: Date.now() }));
    fs.writeFileSync(path.join(ordner(st), 'strom1.js'), `${text}\n`);
  };
  schreibe(5, HAT);
  schreibe(6, MELODIE);
  const stopps = [5, 6].map((st) => attrappe(ordner(st)));
  t.after(() => stopps.forEach((f) => f()));
  const lage = async () => (await fetch(`${s.url}/verhalten`)).json();
  const text = (st) => fs.readFileSync(path.join(ordner(st), 'strom1.js'), 'utf8').trim();
  const von = (st) => liesJson(path.join(ordner(st), 'strom1.von.json'));
  const setze = (extra) => s.post('/verhalten', { aktion: 'setze', ...extra }, CYPHER);
  // one bar step: the clock into the lead time of the boundary, wait for the log line
  const takt = async () => {
    const vorher = s.log.filter((x) => x.typ === 'verhalten_schritt').length;
    tackt(s.o, s.o.verhalten.naechsteGrenze - VORLAUF_BEATS + 0.25);
    assert.ok(await bis(() => s.log.filter((x) => x.typ === 'verhalten_schritt').length > vorher), 'the bar step finished');
  };
  return { ...s, ordner, lage, text, von, setze, takt, schreibe };
}
const FOLGT5 = { stroeme: [{ strom: 5, rolle: 'folgt', eigensinn: 1 }], kopplung: 0, seed: 7 };

test('role over a running pattern: the base is taken, nothing is written yet', T, async (t) => {
  const s = await aufbau(t, 'vh1', 40);
  const r = await s.setze({ ...FOLGT5, an: true });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const e = r.j.stroeme.find((x) => x.strom === 5);
  assert.equal(e.basis, HAT);
  assert.deepEqual([e.rolle, e.stufe, e.mikro, e.an], ['folgt', 0, 0, true]);
  assert.equal(r.j.an, true);
  assert.equal(r.j.kopplung, 0);
  assert.equal(r.j.seed, 7);
  assert.equal(s.text(5), HAT, 'the file is untouched');
  assert.equal(s.von(5).schreiber, undefined);
  assert.equal(s.o.verhaltenRolle(5), 'folgt');
  assert.equal(s.o.verhaltenRolle(6), 'aus');
  assert.ok(fs.existsSync(path.join(s.o.wirtBasis(), 'verhalten.json')), 'state file written');
});

test('one offset write: the file holds the wrapper, the marker is set, the model sits at the offset', T, async (t) => {
  const s = await aufbau(t, 'vh2', 41);
  assert.equal((await s.setze({ ...FOLGT5, an: true })).code, 200);
  let l = await s.lage();
  for (let i = 0; i < 8 && l.stroeme[0].stufe === 0 && l.stroeme[0].mikro === 0; i++) { await s.takt(); l = await s.lage(); }
  const e = l.stroeme[0];
  assert.ok(e.stufe !== 0 || e.mikro !== 0, 'the stream drifted within 8 bars');
  assert.ok(istHuelle(s.text(5), HAT), s.text(5));
  assert.equal(s.von(5).schreiber, 'verhalten');
  assert.equal(e.zustand, 'laeuft');
  assert.equal(e.basis, HAT);
  const z = s.log.filter((x) => x.typ === 'verhalten_schritt').pop();
  assert.ok(z.geschrieben.includes(5));
  t.diagnostic(`dauer_ms=${z.dauer_ms} ab_beat=${z.ab_beat} grenze_beat=${z.grenze_beat}`);   // landing on the boundary depends on the load of the machine: not asserted
});

test('a foreign write becomes the new base', T, async (t) => {
  const s = await aufbau(t, 'vh3', 42);
  assert.equal((await s.setze({ ...FOLGT5, an: true })).code, 200);
  let l = await s.lage();
  for (let i = 0; i < 8 && l.stroeme[0].stufe === 0 && l.stroeme[0].mikro === 0; i++) { await s.takt(); l = await s.lage(); }
  assert.equal(s.von(5).schreiber, 'verhalten');
  s.schreibe(5, 's("cp*4")', 'andreas');   // a plain write: no marker
  await s.takt();
  l = await s.lage();
  assert.equal(l.stroeme[0].basis, 's("cp*4")');
  assert.ok(s.text(5) === 's("cp*4")' || istHuelle(s.text(5), 's("cp*4")'), s.text(5));
});

test('stop writes the base back under the base writer; a second stop says false; on continues from the kept state', T, async (t) => {
  const s = await aufbau(t, 'vh4', 43);
  s.schreibe(5, HAT, 'cypher');   // the base was written by Cypher: the write-back runs under that source
  assert.equal((await s.setze({ ...FOLGT5, an: true })).code, 200);
  let l = await s.lage();
  for (let i = 0; i < 8 && l.stroeme[0].stufe === 0 && l.stroeme[0].mikro === 0; i++) { await s.takt(); l = await s.lage(); }
  assert.equal(s.von(5).schreiber, 'verhalten');
  const stufe = [l.stroeme[0].stufe, l.stroeme[0].mikro];
  let r = await s.post('/verhalten', { aktion: 'stopp' }, CYPHER);
  assert.deepEqual([r.code, r.j.ok, r.j.gestoppt], [200, true, true]);
  assert.equal(s.text(5), HAT);
  assert.equal(s.von(5).schreiber, undefined, 'the write-back carries no marker');
  assert.equal(s.von(5).von, 'cypher', 'the write-back keeps the source of the base writer');
  r = await s.post('/verhalten', { aktion: 'stopp' }, CYPHER);
  assert.deepEqual([r.code, r.j.ok, r.j.gestoppt], [200, true, false]);
  assert.equal((await s.lage()).an, false);
  assert.equal(s.o.verhalten.timer, null);
  r = await s.setze({ an: true });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.an, true);
  assert.deepEqual([r.j.stroeme[0].stufe, r.j.stroeme[0].mikro], stufe, 'the phase state was kept');
  assert.equal(r.j.stroeme[0].rolle, 'folgt');
  assert.ok(s.o.verhalten.timer !== null);
});

test('a stream off and on again: base back once, settings stay; role aus drops the stream', T, async (t) => {
  const s = await aufbau(t, 'vh5', 44);
  assert.equal((await s.setze({ ...FOLGT5, an: true })).code, 200);
  let l = await s.lage();
  for (let i = 0; i < 8 && l.stroeme[0].stufe === 0 && l.stroeme[0].mikro === 0; i++) { await s.takt(); l = await s.lage(); }
  let r = await s.setze({ strom: 5, an: false });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(s.text(5), HAT);
  assert.deepEqual([r.j.stroeme[0].rolle, r.j.stroeme[0].eigensinn, r.j.stroeme[0].an, r.j.stroeme[0].zustand], ['folgt', 1, false, 'aus']);
  assert.equal(s.o.verhalten.timer, null, 'no stream takes part: no timer');
  r = await s.setze({ strom: 5, an: true });
  assert.equal(r.j.stroeme[0].zustand, 'laeuft');
  assert.ok(s.o.verhalten.timer !== null);
  r = await s.setze({ strom: 5, rolle: 'aus' });
  assert.equal(r.code, 200);
  assert.equal(r.j.stroeme[0].zustand, 'aus');
  assert.equal(r.j.stroeme[0].basis, '');
  assert.equal(s.o.verhaltenRolle(5), 'aus');
});

test('restore: a second server on the state file has the same switch, roles, base and bar', T, async (t) => {
  const s = await aufbau(t, 'vh6', 45);
  assert.equal((await s.setze({ ...FOLGT5, an: true })).code, 200);
  await s.takt();
  const vorher = await s.lage();
  await s.o.stoppe();   // a stop of the server keeps the state file
  const datei = path.join(s.o.wirtBasis(), 'verhalten.json');
  assert.ok(fs.existsSync(datei), 'the file survives the stop of the server');
  const gespeichert = liesJson(datei);
  const s2 = await aufbau(t, 'vh6b', 46);
  fs.copyFileSync(datei, path.join(s2.o.wirtBasis(), 'verhalten.json'));
  tackt(s2.o, gespeichert.naechste_grenze_beat + 9);
  s2.o.verhaltenLaden();   // what lebenslauf start does right after schwarmLaden
  const l = await s2.lage();
  assert.equal(l.an, vorher.an);
  assert.equal(l.takt, vorher.takt);
  assert.equal(l.seed, 7);
  assert.deepEqual(l.stroeme.map((x) => [x.strom, x.rolle, x.eigensinn, x.an, x.stufe, x.mikro, x.basis]), vorher.stroeme.map((x) => [x.strom, x.rolle, x.eigensinn, x.an, x.stufe, x.mikro, x.basis]));
  assert.ok(await bis(() => s2.o.verhalten.nachLaden === false), 'first tick with a clock');
  assert.ok(s2.o.verhalten.naechsteGrenze > gespeichert.naechste_grenze_beat + 9, 'boundaries skipped');
  assert.equal((await s2.lage()).takt, vorher.takt, 'a missed boundary is skipped, not computed');
});

test('a clock that begins again: the boundary is anchored anew and the next bar step runs', T, async (t) => {
  const s = await aufbau(t, 'vh14', 54);
  assert.equal((await s.setze({ ...FOLGT5, an: true })).code, 200);
  await s.takt();
  const vorher = (await s.lage()).takt;
  tackt(s.o, 8.5);   // the core was restarted without a state: the beat starts again at 0
  assert.ok(await bis(() => s.o.verhalten.naechsteGrenze === 16, 5000), `anchored on the new clock, not ${s.o.verhalten.naechsteGrenze}`);
  await s.takt();
  assert.equal((await s.lage()).takt, vorher + 1);
});

test('refusals name what would have worked; the swarm and the layer exclude each other', T, async (t) => {
  const s = await aufbau(t, 'vh7', 47);
  let r = await s.setze({ strom: 5, rolle: 'wild' });
  assert.deepEqual([r.code, r.j.fehler, r.j.feld], [400, 'aktion', 'rolle']);
  r = await s.setze({ strom: 4, rolle: 'folgt' });
  assert.deepEqual([r.code, r.j.fehler, r.j.feld], [400, 'aktion', 'strom']);
  r = await s.setze({ rolle: 'folgt' });
  assert.deepEqual([r.code, r.j.fehler, r.j.feld], [400, 'aktion', 'rolle']);
  r = await s.setze({ kopplung: 2 });
  assert.deepEqual([r.code, r.j.fehler, r.j.feld], [400, 'aktion', 'kopplung']);
  r = await s.setze({ stroeme: [{ strom: 5 }, { strom: 5 }] });
  assert.deepEqual([r.code, r.j.fehler, r.j.feld], [400, 'aktion', 'stroeme']);
  r = await s.post('/verhalten', { aktion: 'nix' }, CYPHER);
  assert.deepEqual([r.code, r.j.fehler], [400, 'aktion']);
  s.schreibe(6, 's("a"); s("b")');
  r = await s.setze({ strom: 6, rolle: 'folgt' });
  assert.deepEqual([r.code, r.j.fehler, r.j.strom], [400, 'nicht_umhuellbar', 6], JSON.stringify(r.j));
  assert.equal((await s.lage()).stroeme.length, 0, 'a refusal changes nothing');
  assert.equal((await s.setze({ strom: 5, rolle: 'anker' })).code, 200);
  r = await s.post('/schwarm', { aktion: 'start', fuehrer: { strom: 6 }, stimmen: [{ name: 'hat', strom: 5, heim: 'x.x.x.x.x.x.x.x.', note: 'c5' }], takte: 1, seed: 7 }, CYPHER);
  assert.deepEqual([r.code, r.j.fehler, r.j.strom], [409, 'strom_hat_verhalten', 5], JSON.stringify(r.j));
});

test('a lock-in ride has the knob at its target after half its bars, holds it to the end and pushes the countdown every bar', T, async (t) => {
  const s = await aufbau(t, 'vh9', 49);
  const pushes = [];
  const verteile = s.o.verteile.bind(s.o);
  s.o.verteile = (x) => { if (x?.a === 'verhalten') pushes.push(x.f); return verteile(x); };
  // an anchor never moves: during the hold nothing but the countdown changes
  assert.equal((await s.setze({ stroeme: [{ strom: 5, rolle: 'anker' }], kopplung: 0, seed: 7, an: true })).code, 200);
  assert.equal((await s.post('/verhalten', { aktion: 'ritt', ziel: 1, takte: 4 }, CYPHER)).code, 200);
  pushes.length = 0;
  const gesehen = [];
  for (let i = 0; i < 4; i++) {
    await s.takt();
    const l = await s.lage();
    gesehen.push([l.kopplung, l.ritt?.takte_rest ?? null]);
  }
  assert.deepEqual(gesehen, [[0.5, 3], [1, 2], [1, 1], [1, null]]);
  assert.deepEqual(pushes.map((p) => [p.kopplung, p.ritt?.takte_rest ?? null]), gesehen, 'one push per bar step of the ride');
});

test('ride: kopplung moves per bar to the target and the ride ends; the page is pushed; a knob target acts', T, async (t) => {
  const s = await aufbau(t, 'vh8', 48);
  const pushes = [];
  const verteile = s.o.verteile.bind(s.o);
  s.o.verteile = (x) => { if (x?.a === 'verhalten') pushes.push(x.f); return verteile(x); };
  assert.equal((await s.setze({ stroeme: [{ strom: 5, rolle: 'folgt', eigensinn: 1 }], seed: 7, an: true })).j.kopplung, 1);
  let r = await s.post('/verhalten', { aktion: 'ritt', ziel: 0, takte: 2 }, CYPHER);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.ritt, { ziel: 0, takte_rest: 2 });
  assert.ok(pushes.length > 0, 'the page was pushed after ritt');
  r = await s.post('/verhalten', { aktion: 'ritt', ziel: 2, takte: 2 }, CYPHER);
  assert.deepEqual([r.code, r.j.fehler, r.j.feld], [400, 'aktion', 'ziel']);
  await s.takt();
  let l = await s.lage();
  assert.equal(l.kopplung, 0.5);
  assert.deepEqual(l.ritt, { ziel: 0, takte_rest: 1 });
  await s.takt();
  l = await s.lage();
  assert.equal(l.kopplung, 0);
  assert.equal(l.ritt, null);
  assert.ok(pushes.some((p) => p.kopplung === 0.5), 'a bar step that changed kopplung pushed the page');
  // a knob target (value 127 = 1) sets eigensinn as the human, a forwarded setze
  assert.equal(s.o.verhaltenGreife('modul/strudel/5/verhalten/eigensinn', 0), true);
  assert.ok(await bis(async () => (await s.lage()).stroeme[0].eigensinn === 0, 10000), 'the knob target reached the layer');
  assert.equal(s.o.verhaltenGreife('modul/strudel/nix', 1), false);
});

test('the layer only shifts: phase offset and fade start of the pattern stay, on the shifted write and on the write back', T, async (t) => {
  const s = await aufbau(t, 'vh13', 53);
  fs.writeFileSync(path.join(s.ordner(5), 'strom1.von.json'), JSON.stringify({ von: 'andreas', zeit: Date.now(), versatz: 65 }));
  s.o.musterAnkerTakt.set(5, 20);   // bar 20 = beat 76
  assert.equal((await s.setze({ ...FOLGT5, an: true })).code, 200);
  let l = await s.lage();
  for (let i = 0; i < 8 && l.stroeme[0].stufe === 0 && l.stroeme[0].mikro === 0; i++) { await s.takt(); l = await s.lage(); }
  assert.ok(istHuelle(s.text(5), HAT), s.text(5));
  assert.deepEqual([s.von(5).versatz, s.von(5).anker, s.o.musterAnkerTakt.get(5)], [65, 76, 20]);
  assert.equal((await s.post('/verhalten', { aktion: 'stopp' }, CYPHER)).code, 200);
  assert.equal(s.text(5), HAT);
  assert.deepEqual([s.von(5).versatz, s.von(5).anker, s.o.musterAnkerTakt.get(5)], [65, 76, 20]);
});

const verschoben = async (s) => {   // bar steps until stream 5 stands shifted
  let l = await s.lage();
  for (let i = 0; i < 8 && l.stroeme[0].stufe === 0 && l.stroeme[0].mikro === 0; i++) { await s.takt(); l = await s.lage(); }
  assert.ok(istHuelle(s.text(5), HAT), s.text(5));
};

test('Stop Cypher takes the shift of the layer off a base that Cypher wrote', T, async (t) => {
  const s = await aufbau(t, 'vh10', 50);
  s.schreibe(5, HAT, 'cypher');
  assert.equal((await s.setze({ ...FOLGT5, an: true })).code, 200);
  await verschoben(s);
  s.o.setzeKiGestoppt(true);
  assert.ok(await bis(() => s.text(5) === HAT), `the base is back: ${s.text(5)}; ${JSON.stringify(s.log.filter((x) => x.typ === 'verhalten_zurueck_fehler'))}`);
  assert.equal(s.von(5).schreiber, undefined);
  assert.equal(s.von(5).von, 'cypher', 'the file still names who wrote the pattern');
  assert.ok(await bis(async () => (await s.lage()).an === false), 'the layer is off');
  const r = await s.setze({ an: true });
  assert.deepEqual([r.code, r.j.fehler], [409, 'ki_gestoppt'], 'Cypher turns nothing on while it is stopped');
  const g = await s.post('/strudel/gruppe', { muster: [{ strom: 5, text: 's("cp*4")' }], rueckschreiben: true }, CYPHER);
  assert.deepEqual([g.code, g.j.fehler], [409, 'ki_gestoppt'], 'no request body gets past the stop');
  assert.equal(s.text(5), HAT);
});

test('role aus on a stream with AUTO off takes the shift off, the file of Cypher included', T, async (t) => {
  const s = await aufbau(t, 'vh11', 51);
  s.schreibe(5, HAT, 'cypher');
  assert.equal((await s.setze({ ...FOLGT5, an: true })).code, 200);
  await verschoben(s);
  fs.writeFileSync(path.join(s.ordner(5), 'autonom.json'), JSON.stringify({ an: false }));
  assert.equal((await s.setze({ strom: 5, rolle: 'aus' })).code, 200);
  assert.equal(s.text(5), HAT);
  assert.equal(s.von(5).schreiber, undefined);
});

test('a check that does not finish changes nothing and is asked again on the next bar', T, async (t) => {
  const s = await aufbau(t, 'vh12', 52);
  assert.equal((await s.setze({ ...FOLGT5, an: true })).code, 200);
  s.schreibe(5, 's("cp*4")');
  const limit = process.env.CYPHERDJ_STRUDEL_ZEITLIMIT_MS;
  process.env.CYPHERDJ_STRUDEL_ZEITLIMIT_MS = '1';
  try {
    await s.takt();
    const l = await s.lage();
    assert.notEqual(l.stroeme[0].zustand, 'pausiert', JSON.stringify(l.stroeme[0]));
    assert.equal(s.text(5), 's("cp*4")', 'the new pattern is not overwritten by the old base');
    const r = await s.setze({ strom: 6, rolle: 'folgt' });
    assert.deepEqual([r.code, r.j.fehler, r.j.strom], [503, 'check_unfinished', 6], JSON.stringify(r.j));
    assert.equal((await s.lage()).stroeme.length, 1, 'nothing changed');
  } finally { process.env.CYPHERDJ_STRUDEL_ZEITLIMIT_MS = limit; }
  await s.takt();
  const l = await s.lage();
  assert.equal(l.stroeme[0].basis, 's("cp*4")');
  assert.equal(l.stroeme[0].zustand, 'laeuft');
});
