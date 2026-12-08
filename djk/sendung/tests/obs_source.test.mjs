// Live streaming, task 22: the virtual master source for OBS. `MasterSenke` (sink handling) against a fake `pactl`, and the unit program `source_main.ts`
// with a fake `pactl`, a fake `pw-cat` and a fake tap. No PipeWire, no core, no real instance folder: everything runs in temp folders.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MasterSenke, SenkeFehler, senkeName, spitzeDb } from '../obs/source.ts';
import { anzeigeDatei, quelleDatei, quelleEinheitName } from '../paths_sendung.ts';
import { sinus } from './support/pcm.mjs';
import { pipewireAttrappen } from './support/pipewire_attrappen.mjs';

const QUELLE_MAIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'source_main.ts');
const schlaf = (ms) => new Promise((r) => setTimeout(r, ms));
async function bis(bedingung, text, ms = 15000) {
  const ende = Date.now() + ms;
  for (;;) {
    const v = await bedingung();
    if (v) return v;
    if (Date.now() > ende) assert.fail(`timeout waiting for: ${text}`);
    await schlaf(25);
  }
}
const liesJson = (datei) => { try { return JSON.parse(fs.readFileSync(datei, 'utf8')); } catch { return null; } };
const lebt = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** A `MasterSenke` over the fake `pactl` with its state file in the fake folder. `lebt` replaces the process check. */
function senke(a, { instanz = 'c', lebtFn } = {}) {
  const zustandsDatei = path.join(a.ordner, 'quelle.json');
  return { s: new MasterSenke({ instanz, pactl: a.pactl, zustandsDatei, ...(lebtFn ? { lebt: lebtFn } : {}) }), zustandsDatei };
}

/** The unit program as a child process with the fakes; its run folder is the fake folder. */
function starteQuelle(t, a, { instanz = 'c', env = {}, extra = [] } = {}) {
  const kind = spawn(process.execPath, [QUELLE_MAIN, '--instanz', instanz, '--shm', a.ordner, ...extra], {
    env: { ...process.env, ...a.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const q = { kind, aus: '', fehl: '', ende: null };
  kind.stdout.on('data', (d) => { q.aus += d; });
  kind.stderr.on('data', (d) => { q.fehl += d; });
  q.zu = new Promise((ok) => kind.once('close', (code, signal) => { q.ende = { code, signal }; ok(q.ende); }));
  t.after(async () => { if (q.ende === null) { kind.kill('SIGKILL'); await q.zu; } });
  return q;
}

test('names: the live instance has the plain sink name, a test instance its letter, the unit name follows the instance', () => {
  assert.equal(senkeName(''), 'cypherdj_master');
  assert.equal(senkeName('h'), 'cypherdj_master_h');
  assert.equal(quelleEinheitName(''), 'cypherdj-sendung-quelle');
  assert.equal(quelleEinheitName('h'), 'cypherdj-sendung-quelle-h');
  assert.match(quelleDatei('c'), /\/cypherdj-c\/sendung\/quelle\.json$/);
  assert.match(anzeigeDatei('c'), /\/cypherdj-c\/sendung\/anzeige\.json$/);
});

test('spitzeDb: the peak of float32 stereo in dBFS, -200 for silence and for nothing, a split sample is carried over', () => {
  assert.equal(spitzeDb(Buffer.alloc(0)).db, -200);
  assert.equal(spitzeDb(Buffer.alloc(4096)).db, -200);
  const ton = sinus({ hz: 1000, dbfs: -6, sekunden: 0.1 });
  const r = spitzeDb(ton);
  assert.ok(Math.abs(r.db - -6) < 0.3, `peak ${r.db}`);
  // the same bytes in two odd-sized pieces give the same peak: the loose bytes of the first piece wait for the second
  const a = spitzeDb(ton.subarray(0, 4001));
  const b = spitzeDb(Buffer.concat([a.rest, ton.subarray(4001)]));
  assert.equal(a.rest.length, 4001 % 4);
  assert.ok(Math.abs(Math.max(a.db, b.db) - r.db) < 1e-6);
});

test('bereite loads one module however often it is called, answers the monitor and writes the state file', async (t) => {
  const a = pipewireAttrappen(t);
  const { s, zustandsDatei } = senke(a);
  const eins = await s.bereite(4242);
  assert.deepEqual(eins, { monitor: 'cypherdj_master_c.monitor', neu: true });
  const zwei = await s.bereite(4242);
  assert.deepEqual(zwei, { monitor: 'cypherdj_master_c.monitor', neu: false });
  assert.deepEqual(a.senken(), ['cypherdj_master_c']);
  const z = liesJson(zustandsDatei);
  assert.equal(z.pid, 4242);
  assert.equal(z.sink, 'cypherdj_master_c');
  assert.equal(z.modul, a.module()[0].id);
  assert.ok(Number.isFinite(Date.parse(z.seit)));
  assert.match(a.module()[0].args, /rate=48000/);
  assert.match(a.module()[0].args, /channels=2/);
});

test('a sink of another instance is neither seen as the own nor touched', async (t) => {
  const a = pipewireAttrappen(t);
  a.lege('cypherdj_master', 'cypherdj_master_h', 'cypherdj_master_cx');
  const { s } = senke(a);
  assert.equal((await s.bereite(1)).neu, true, 'the own name is not a prefix match');
  await s.entferne();
  assert.deepEqual(a.senken(), ['cypherdj_master', 'cypherdj_master_h', 'cypherdj_master_cx']);
});

test('raeumeAuf removes a leftover of a crash (module, dead pid) and keeps the module of another instance', async (t) => {
  const a = pipewireAttrappen(t);
  a.lege('cypherdj_master_h', 'cypherdj_master_c');
  const { s, zustandsDatei } = senke(a, { lebtFn: () => false });
  fs.writeFileSync(zustandsDatei, JSON.stringify({ pid: 999999, sink: 'cypherdj_master_c', modul: 2, seit: new Date().toISOString() }));
  assert.equal(await s.raeumeAuf(), 'verwaist_entfernt');
  assert.deepEqual(a.senken(), ['cypherdj_master_h']);
  assert.equal(fs.existsSync(zustandsDatei), false);
  assert.equal(await s.raeumeAuf(), 'nichts');
});

test('raeumeAuf treats a module without any state file as a leftover, and a state file without a module as nothing but a stale file', async (t) => {
  const a = pipewireAttrappen(t);
  a.lege('cypherdj_master_c');
  const { s, zustandsDatei } = senke(a, { lebtFn: () => false });
  assert.equal(await s.raeumeAuf(), 'verwaist_entfernt');
  assert.deepEqual(a.senken(), []);
  fs.writeFileSync(zustandsDatei, JSON.stringify({ pid: 999999, sink: 'cypherdj_master_c', modul: 7, seit: 'x' }));
  assert.equal(await s.raeumeAuf(), 'nichts');
  assert.equal(fs.existsSync(zustandsDatei), false, 'a stale state file goes with it');
});

test('raeumeAuf leaves everything untouched while the state file names a live process', async (t) => {
  const a = pipewireAttrappen(t);
  const { s, zustandsDatei } = senke(a, { lebtFn: (pid) => pid === 4242 });
  await s.bereite(4242);
  const vorher = [fs.readFileSync(zustandsDatei, 'utf8'), JSON.stringify(a.module())];
  assert.equal(await s.raeumeAuf(), 'laeuft');
  assert.deepEqual([fs.readFileSync(zustandsDatei, 'utf8'), JSON.stringify(a.module())], vorher);
});

test('the default liveness check reads /proc/<pid>/cmdline for quelle_main: a process without that name is not the unit (pid reuse)', async (t) => {
  const a = pipewireAttrappen(t);
  const { s, zustandsDatei } = senke(a);
  const echt = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)', 'quelle_main'], { stdio: 'ignore' });
  const fremd = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  t.after(() => { echt.kill('SIGKILL'); fremd.kill('SIGKILL'); });
  await bis(() => lebt(echt.pid) && lebt(fremd.pid), 'both helper processes');
  await s.bereite(echt.pid);
  assert.equal(await s.raeumeAuf(), 'laeuft');
  fs.writeFileSync(zustandsDatei, JSON.stringify({ ...liesJson(zustandsDatei), pid: fremd.pid }));
  assert.equal(await s.raeumeAuf(), 'verwaist_entfernt');
  assert.deepEqual(a.senken(), []);
});

test('entferne unloads the own module and the state file, and is harmless twice', async (t) => {
  const a = pipewireAttrappen(t);
  a.lege('cypherdj_master_h');
  const { s, zustandsDatei } = senke(a);
  await s.bereite(5);
  await s.entferne();
  await s.entferne();
  assert.deepEqual(a.senken(), ['cypherdj_master_h']);
  assert.equal(fs.existsSync(zustandsDatei), false);
});

test('a failing pactl is quelle_senke_fehlt with its last line, a missing pactl too', async (t) => {
  const a = pipewireAttrappen(t);
  const { zustandsDatei } = senke(a);
  const kaputt = new MasterSenke({ instanz: 'c', pactl: a.pactl, zustandsDatei });
  const alt = process.env.FAKE_PACTL_FEHLER;
  process.env.FAKE_PACTL_FEHLER = 'Connection failure: Connection refused';
  t.after(() => { if (alt === undefined) delete process.env.FAKE_PACTL_FEHLER; else process.env.FAKE_PACTL_FEHLER = alt; });
  await assert.rejects(kaputt.bereite(1), (e) => e instanceof SenkeFehler && e.grund === 'quelle_senke_fehlt' && /Connection refused/.test(e.detail));
  const fehlt = new MasterSenke({ instanz: 'c', pactl: path.join(a.ordner, 'gibt-es-nicht'), zustandsDatei });
  await assert.rejects(fehlt.raeumeAuf(), (e) => e instanceof SenkeFehler && e.grund === 'quelle_senke_fehlt');
});

// ---- the unit program ---------------------------------------------------------------------------------------------------------------------------

test('quelle_main: loads the sink, feeds pw-cat from the tap, writes the level, and on SIGTERM unloads and cleans up', async (t) => {
  const a = pipewireAttrappen(t, { tapArgs: ['--dbfs=-6'] });
  const q = starteQuelle(t, a);
  const zustand = await bis(() => liesJson(path.join(a.ordner, 'quelle.json')), `the state file; stderr: ${q.fehl}`);
  assert.equal(zustand.pid, q.kind.pid);
  assert.equal(zustand.sink, 'cypherdj_master_c');
  assert.deepEqual(a.senken(), ['cypherdj_master_c']);
  const anzeige = await bis(() => { const j = liesJson(path.join(a.ordner, 'anzeige.json')); return j !== null && j.pegel_db > -100 ? j : null; }, 'a level');
  assert.ok(Math.abs(anzeige.pegel_db - -6) < 0.3, `level ${anzeige.pegel_db}`);
  assert.ok(Date.now() - anzeige.aktualisiert_ms < 2000);
  await bis(() => a.pwcatBytes() > 48000 * 8 / 4, 'audio at pw-cat');
  const args = a.pwcatArgs();
  assert.ok(args.includes('--playback') && args.includes('--raw'), args.join(' '));
  assert.equal(args[args.indexOf('--format') + 1], 'f32');
  assert.equal(args[args.indexOf('--rate') + 1], '48000');
  assert.equal(args[args.indexOf('--channels') + 1], '2');
  assert.equal(args[args.indexOf('--target') + 1], 'cypherdj_master_c', 'pw-cat is bound to the virtual sink and to nothing else');
  q.kind.kill('SIGTERM');
  const ende = await q.zu;
  assert.equal(ende.code, 0, q.fehl);
  assert.deepEqual(a.senken(), []);
  assert.equal(fs.existsSync(path.join(a.ordner, 'quelle.json')), false);
  assert.equal(fs.existsSync(path.join(a.ordner, 'anzeige.json')), false);
});

test('quelle_main: a failing pactl ends the unit with quelle_senke_fehlt as its last line, nothing is left', async (t) => {
  const a = pipewireAttrappen(t);
  const q = starteQuelle(t, a, { env: { FAKE_PACTL_FEHLER: 'Failure: Module initialization failed' } });
  const ende = await q.zu;
  assert.equal(ende.code, 1);
  const letzte = q.fehl.trim().split('\n').pop();
  assert.match(letzte, /^quelle_senke_fehlt/);
  assert.match(letzte, /Module initialization failed/);
  assert.equal(fs.existsSync(path.join(a.ordner, 'quelle.json')), false);
});

test('quelle_main: a failing pw-cat ends the unit with quelle_senke_fehlt and unloads the sink again', async (t) => {
  const a = pipewireAttrappen(t);
  const q = starteQuelle(t, a, { env: { FAKE_PWCAT_FEHLER: 'pw-cat: connection refused' } });
  const ende = await q.zu;
  assert.equal(ende.code, 1);
  assert.match(q.fehl.trim().split('\n').pop(), /^quelle_senke_fehlt.*connection refused/);
  assert.deepEqual(a.senken(), []);
});

test('quelle_main: a tap that ends by itself ends the unit and unloads the sink', async (t) => {
  const a = pipewireAttrappen(t, { tapArgs: ['--dbfs=-6', '--ende-nach', '0.4', '--ende-code', '3'] });
  const q = starteQuelle(t, a);
  const ende = await q.zu;
  assert.equal(ende.code, 1);
  assert.match(q.fehl.trim().split('\n').pop(), /^sendung_studio_fehlt/);
  assert.deepEqual(a.senken(), []);
});

test('quelle_main killed the hard way leaves its sink; the next start removes that leftover and loads one fresh, other instances stay', async (t) => {
  const a = pipewireAttrappen(t);
  a.lege('cypherdj_master_h');
  const erster = starteQuelle(t, a);
  await bis(() => a.senken().includes('cypherdj_master_c') && liesJson(path.join(a.ordner, 'quelle.json')), 'the first unit up');
  const alteId = a.module().find((m) => /cypherdj_master_c/.test(m.args)).id;
  erster.kind.kill('SIGKILL');
  await erster.zu;
  assert.deepEqual(a.senken(), ['cypherdj_master_h', 'cypherdj_master_c'], 'the crash left the sink behind');
  const zweiter = starteQuelle(t, a);
  const vonZweitem = () => {
    const z = liesJson(path.join(a.ordner, 'quelle.json'));
    return z !== null && z.pid === zweiter.kind.pid ? z : null;
  };
  const neu = await bis(vonZweitem, 'the second unit up');
  assert.deepEqual(a.senken().sort(), ['cypherdj_master_c', 'cypherdj_master_h']);
  assert.notEqual(neu.modul, alteId, 'a fresh module, not the leftover');
  zweiter.kind.kill('SIGTERM');
  assert.equal((await zweiter.zu).code, 0, zweiter.fehl);
  assert.deepEqual(a.senken(), ['cypherdj_master_h']);
});

test('quelle_main refuses a bad instance letter and an unknown option', async (t) => {
  const a = pipewireAttrappen(t);
  const q = starteQuelle(t, a, { instanz: 'z' });
  assert.equal((await q.zu).code, 2);
  assert.match(q.fehl, /--instanz/);
  assert.deepEqual(a.senken(), []);
});
