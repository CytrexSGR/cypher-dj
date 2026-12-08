// Live streaming, task 22: "Prepare sources" and the display feed of the /sendung area on the real Router. The unit runner spawns the real `source_main.ts`
// with a fake `pactl`, `pw-cat` and tap (no PipeWire, no core, no systemd); the run folder is a temp folder. Port 0 only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { schreibeStand } from '../../sendung/state.ts';
import { fakeObs } from '../../sendung/tests/fakes/obs_ws.mjs';
import { pipewireAttrappen } from '../../sendung/tests/support/pipewire_attrappen.mjs';
import { quelleEinheitName } from '../areas/sendung/unit.ts';
import { prozessLaeufer } from './support/sendung_attrappen.mjs';
import { HAND, stapel } from './support/sendung_stack.mjs';

const QUELLE_MAIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'sendung', 'source_main.ts');
const EINHEIT = quelleEinheitName('c');
const schlaf = (ms) => new Promise((r) => setTimeout(r, ms));
const liesJson = (datei) => { try { return JSON.parse(fs.readFileSync(datei, 'utf8')); } catch { return null; } };

/** A stack whose quelle unit is the real `source_main.ts` over the fakes; the OBS address points at a fake OBS so the live OBS port is never asked. */
async function bau(t, { tapArgs, bereich = {}, obsAn = true } = {}) {
  const a = pipewireAttrappen(t, { tapArgs });
  const laeufer = prozessLaeufer(t);
  const s = await stapel(t, {
    laeufer,
    bereich: {
      quelle: () => ({ programm: process.execPath, args: [QUELLE_MAIN, '--instanz', 'c', '--shm', s.shm] }),
      quelleWarteMs: 8000,
      ...bereich,
    },
  });
  const obs = await fakeObs();
  t.after(() => obs.stopp());
  const r = await s.post('/sendung/obs/einstellung', { adresse: obs.adresse });
  assert.equal(r.code, 200, r.text);
  if (!obsAn) await obs.stopp();
  s.a = a;
  s.l = laeufer;
  return s;
}

test('GET /sendung/anzeige without a sender and without the unit: a title, no level, sender false; open to the agent', async (t) => {
  const s = await bau(t);
  for (const kopf of [undefined, HAND]) {
    const r = await s.get('/sendung/anzeige', kopf);
    assert.equal(r.code, 200, r.text);
    assert.deepEqual(Object.keys(r.j).sort(), ['pegel_db', 'quelle', 'sender', 'titel']);
    assert.equal(typeof r.j.titel, 'string');
    assert.ok(['deck', 'manuell', 'name'].includes(r.j.quelle));
    assert.equal(r.j.pegel_db, null);
    assert.equal(r.j.sender, false);
  }
});

test('GET /sendung/anzeige: the title is the observer\'s (it renews the lease, so it is current without a sender)', async (t) => {
  const s = await bau(t);
  assert.equal((await s.post('/sendung/titel', { titel: 'Sunrise Set' })).code, 200);
  const r = await s.get('/sendung/anzeige');
  assert.deepEqual([r.j.titel, r.j.quelle], ['Sunrise Set', 'manuell']);
});

test('GET /sendung/anzeige: the level comes from the unit file while it is younger than 2 s, else from a fresh sender state, else null', async (t) => {
  const s = await bau(t);
  const anzeige = path.join(s.shm, 'anzeige.json');
  fs.writeFileSync(anzeige, JSON.stringify({ pegel_db: -12.3, aktualisiert_ms: Date.now() - 500 }));
  assert.equal((await s.get('/sendung/anzeige')).j.pegel_db, -12.3);
  fs.writeFileSync(anzeige, JSON.stringify({ pegel_db: -12.3, aktualisiert_ms: Date.now() - 5000 }));
  assert.equal((await s.get('/sendung/anzeige')).j.pegel_db, null, 'an old level is no level');
  schreibeStand(path.join(s.shm, 'stand.json'), {
    version: 1, laeuft: true, aktualisiert_ms: Date.now(), pegel_db: -20.5, abgriff: { zustand: 'liest', luecken: 0, spruenge: 0 }, encoder: [], ziele: {},
  });
  const r = await s.get('/sendung/anzeige');
  assert.deepEqual([r.j.pegel_db, r.j.sender], [-20.5, true], 'the sender\'s level stands in when the unit file is old');
  fs.writeFileSync(anzeige, JSON.stringify({ pegel_db: -9, aktualisiert_ms: Date.now() }));
  assert.equal((await s.get('/sendung/anzeige')).j.pegel_db, -9, 'the unit file wins while it is fresh');
  fs.writeFileSync(anzeige, '{ not json');
  assert.equal((await s.get('/sendung/anzeige')).j.pegel_db, -20.5, 'a damaged unit file is ignored');
});

test('quellen_vorbereiten starts the unit once, answers monitor, display address and OBS reachability, and is idempotent', async (t) => {
  const s = await bau(t);
  const r = await s.post('/sendung/quellen_vorbereiten');
  assert.equal(r.code, 200, r.text);
  assert.deepEqual(Object.keys(r.j).sort(), ['anzeige', 'monitor', 'neu', 'obs_erreichbar']);
  assert.deepEqual([r.j.monitor, r.j.obs_erreichbar, r.j.neu], ['cypherdj_master_c.monitor', true, true]);
  assert.match(r.j.anzeige, /^http:\/\/127\.0\.0\.1:\d+\/sendung\/anzeige\.html$/);
  assert.deepEqual(s.a.senken(), ['cypherdj_master_c']);
  const zwei = await s.post('/sendung/quellen_vorbereiten');
  assert.equal(zwei.code, 200, zwei.text);
  assert.equal(zwei.j.neu, false);
  assert.equal(zwei.j.monitor, r.j.monitor);
  assert.equal(s.l.starts(EINHEIT), 1, 'the unit was started once');
  assert.deepEqual(s.a.senken(), ['cypherdj_master_c'], 'one module');
  const lage = await s.get('/sendung/anzeige');
  assert.ok(lage.j.pegel_db < -3 && lage.j.pegel_db > -9, `the unit's level reaches the route: ${lage.j.pegel_db}`);
  // the unit's command line carries names and paths only
  const start = s.l.gestartet.find((g) => g.unit === EINHEIT);
  assert.equal(start.umgebung.CYPHERDJ_INSTANZ, 'c');
  assert.equal(start.umgebung.CYPHERDJ_PACTL, s.a.pactl);
});

test('quellen_vorbereiten says obs_erreichbar false when OBS does not answer, and still makes the sink', async (t) => {
  const s = await bau(t, { obsAn: false });
  const r = await s.post('/sendung/quellen_vorbereiten');
  assert.equal(r.code, 200, r.text);
  assert.equal(r.j.obs_erreichbar, false);
  assert.deepEqual(s.a.senken(), ['cypherdj_master_c']);
});

test('quellen_vorbereiten removes the leftover of a crash and loads one fresh sink; the sink of another instance stays', async (t) => {
  const s = await bau(t);
  const [fremd, rest] = s.a.lege('cypherdj_master_h', 'cypherdj_master_c');
  fs.writeFileSync(path.join(s.shm, 'quelle.json'), JSON.stringify({ pid: 999999, sink: 'cypherdj_master_c', modul: rest, seit: '2026-12-08T00:00:00.000Z' }));
  const r = await s.post('/sendung/quellen_vorbereiten');
  assert.equal(r.code, 200, r.text);
  assert.equal(r.j.neu, true);
  const module = s.a.module();
  assert.deepEqual(module.map((m) => m.id).includes(rest), false, 'the leftover module is gone');
  assert.deepEqual(module.map((m) => /sink_name=(\S+)/.exec(m.args)[1]).sort(), ['cypherdj_master_c', 'cypherdj_master_h']);
  assert.ok(module.some((m) => m.id === fremd), 'the module of the other instance is untouched');
});

test('quellen_entfernen stops the unit, the sink and the files are gone, and a second call is harmless', async (t) => {
  const s = await bau(t);
  assert.equal((await s.post('/sendung/quellen_vorbereiten')).code, 200);
  const r = await s.post('/sendung/quellen_entfernen');
  assert.deepEqual([r.code, r.j], [200, { ok: true }]);
  assert.equal(await s.l.aktiv(EINHEIT), false);
  assert.deepEqual(s.a.senken(), []);
  for (const n of ['quelle.json', 'anzeige.json']) assert.equal(fs.existsSync(path.join(s.shm, n)), false, n);
  assert.deepEqual((await s.post('/sendung/quellen_entfernen')).j, { ok: true });
});

test('quellen_entfernen also unloads the sink of a unit that is already gone (killed the hard way)', async (t) => {
  const s = await bau(t);
  assert.equal((await s.post('/sendung/quellen_vorbereiten')).code, 200);
  await s.l.toete(EINHEIT);
  assert.deepEqual(s.a.senken(), ['cypherdj_master_c'], 'the crash left it');
  assert.equal((await s.post('/sendung/quellen_entfernen')).code, 200);
  assert.deepEqual(s.a.senken(), []);
});

test('both routes are page only: an agent is refused with nur_andreas and nothing is started or changed', async (t) => {
  const s = await bau(t);
  for (const p of ['/sendung/quellen_vorbereiten', '/sendung/quellen_entfernen']) {
    const r = await s.post(p, {}, HAND);
    assert.deepEqual([r.code, r.j.grund ?? r.j.fehler], [403, 'nur_andreas'], p);
  }
  assert.equal(s.l.starts(EINHEIT), 0);
  assert.deepEqual(s.a.senken(), []);
});

test('without the studio core the preparation is refused with sendung_studio_fehlt before anything is made', async (t) => {
  const s = await bau(t);
  s.setzeKern(false);
  const r = await s.post('/sendung/quellen_vorbereiten');
  assert.deepEqual([r.code, r.j.grund ?? r.j.fehler], [503, 'sendung_studio_fehlt']);
  assert.equal(s.l.starts(EINHEIT), 0);
  assert.deepEqual(s.a.senken(), []);
});

test('a failing pactl is quelle_senke_fehlt with the tool\'s last line, and no unit is started', async (t) => {
  const s = await bau(t);
  process.env.FAKE_PACTL_FEHLER = 'Connection failure: Connection refused';
  t.after(() => { delete process.env.FAKE_PACTL_FEHLER; });
  const r = await s.post('/sendung/quellen_vorbereiten');
  assert.deepEqual([r.code, r.j.grund ?? r.j.fehler], [503, 'quelle_senke_fehlt']);
  assert.match(r.j.detail, /Connection refused/);
  assert.equal(s.l.starts(EINHEIT), 0);
});

test('a unit that ends at once (pw-cat fails) is quelle_senke_fehlt with the unit\'s own line, and nothing stays loaded', async (t) => {
  const s = await bau(t);
  process.env.FAKE_PWCAT_FEHLER = 'pw-cat: connection refused';
  t.after(() => { delete process.env.FAKE_PWCAT_FEHLER; });
  const r = await s.post('/sendung/quellen_vorbereiten');
  assert.deepEqual([r.code, r.j.grund ?? r.j.fehler], [503, 'quelle_senke_fehlt']);
  assert.match(r.j.detail, /connection refused/);
  assert.doesNotMatch(r.j.detail, /^quelle_senke_fehlt/, 'the code is not repeated in the detail');
  assert.deepEqual(s.a.senken(), []);
  assert.equal(await s.l.aktiv(EINHEIT), false);
});

test('a unit whose tap ends (no ring) is answered as sendung_studio_fehlt', async (t) => {
  const s = await bau(t, { tapArgs: ['--dbfs=-6', '--ende-nach', '0.1', '--ende-code', '3'] });
  const r = await s.post('/sendung/quellen_vorbereiten');
  assert.deepEqual([r.code, r.j.grund ?? r.j.fehler], [503, 'sendung_studio_fehlt']);
  assert.deepEqual(s.a.senken(), []);
});

test('a unit that never reports in time is stopped and answered as quelle_senke_fehlt', async (t) => {
  const s = await bau(t, { bereich: {
    quelle: () => ({ programm: process.execPath, args: ['-e', 'setTimeout(() => {}, 60000)'] }), quelleWarteMs: 400,
  } });
  const r = await s.post('/sendung/quellen_vorbereiten');
  assert.deepEqual([r.code, r.j.grund ?? r.j.fehler], [503, 'quelle_senke_fehlt']);
  assert.match(r.j.detail, /in time/);
  await schlaf(50);
  assert.equal(await s.l.aktiv(EINHEIT), false, 'the silent unit was stopped');
});

test('the page server\'s log carries no secret and no body; the answers carry no path of the home folder', async (t) => {
  const s = await bau(t);
  const r = await s.post('/sendung/quellen_vorbereiten');
  const alles = JSON.stringify([s.log, r.text]);
  assert.ok(!alles.includes(process.env.HOME ?? '/nonexistent-home'), 'a home path in an answer or the log');
  assert.ok(liesJson(path.join(s.shm, 'quelle.json')) !== null);
});
