// Library plan task 11: a track prepared from the page (and a set prepared with PREPARE ALL) is handed to the preparation queue, so its remaining
// stages (content layers, waveforms) follow soon after. The hand-off is `python -m vorbereitung auftrag ...` started detached through a seam; the tests
// never start a real process except in the one test that runs a stub interpreter, and they never touch a real queue or library.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { Vorbereiter } from '../media_library.ts';
import { VorbereitungAuftrag } from '../vorbereitung_job.ts';
import { REPO, baueEinleser, stapel, hole, post, mid, tmpMt, warte } from './support/media_library.mjs';

const tmpDir = (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-vne-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  return d;
};
const bis = async (f, ms = 8000) => {
  const t0 = Date.now();
  for (;;) {
    const r = f();
    if (r) return r;
    if (Date.now() - t0 > ms) assert.fail('condition did not come true');
    await warte(20);
  }
};
const MID = '0123456789abcdef';
const DJK = path.join(REPO, 'djk');

// A recorder in place of the detached start: every call is one line [argv, cwd, instance]
function schreiber(extra = {}) {
  const aufrufe = [], log = [];
  const a = new VorbereitungAuftrag({ python: '/py/python', cwd: '/repo/djk', instanz: 'j',
    db: () => '/lib/mediathek.sqlite', quellen: () => '/cfg/quellen.toml',
    start: (argv, o) => { aufrufe.push([argv, o.cwd, o.env.CYPHERDJ_INSTANZ]); }, log: (z) => log.push(z), ...extra });
  return { a, aufrufe, log };
}

test('a successful run (neu, vorhanden, analysiert) queues the track once with priority jetzt; the command is one argument list', () => {
  const { a, aufrufe } = schreiber();
  for (const status of ['neu', 'vorhanden', 'analysiert']) a.nachErfolg(MID, { status });
  assert.equal(aufrufe.length, 3, 'one hand-off per success');
  assert.deepEqual(aufrufe[0], [['/py/python', '-m', 'vorbereitung', 'auftrag', '--prioritaet', 'jetzt', '--mid', MID, '--db', '/lib/mediathek.sqlite',
    '--quellen', '/cfg/quellen.toml'], '/repo/djk', 'j']);
});

test('a failed run, a running state and a mid that is not 16 hex characters start nothing', () => {
  const { a, aufrufe, log } = schreiber();
  a.nachErfolg(MID, { status: 'fehler', grund: 'format' });
  a.nachErfolg(MID, { status: 'laeuft' });
  for (const schlecht of ['', 'abc', '-' + '0'.repeat(15), MID + '0', 'ZZZZZZZZZZZZZZZZ', '$(touch x)    ']) a.nachErfolg(schlecht, { status: 'neu' });
  assert.deepEqual(aufrufe, []);
  assert.equal(log.filter((z) => z.typ === 'vorbereitung_auftrag_ungueltig').length, 6, 'a bad mid is logged, not started');
});

test('a starter that throws does not throw out of the listener and is logged', () => {
  const log = [];
  const a = new VorbereitungAuftrag({ python: 'p', cwd: '/x', instanz: '', start: () => { throw new Error('kein spawn'); }, log: (z) => log.push(z) });
  assert.doesNotThrow(() => a.nachErfolg(MID, { status: 'neu' }));
  assert.doesNotThrow(() => a.fuerSet('ein-set'));
  assert.deepEqual(log.map((z) => [z.typ, z.fehler]), [['vorbereitung_auftrag_fehler', 'kein spawn'], ['vorbereitung_auftrag_fehler', 'kein spawn']]);
});

test('without a starter (start null) nothing is started and nothing throws', () => {
  const a = new VorbereitungAuftrag({ python: '/nonexistent/python', cwd: '/nonexistent', instanz: '', start: null });
  assert.doesNotThrow(() => { a.nachErfolg(MID, { status: 'neu' }); a.fuerSet('s'); });
});

test('a throwing listener does not disturb the Vorbereiter: it ends the run and takes the next one', async (t) => {
  const d = tmpDir(t), einleser = path.join(d, 'einleser.sh');
  fs.writeFileSync(einleser, '#!/bin/sh\necho \'{"status": "neu", "material_id": "x"}\'\n', { mode: 0o755 });
  const log = [];
  const a = new VorbereitungAuftrag({ python: 'p', cwd: d, instanz: '', start: () => { throw new Error('boom'); }, log: (z) => log.push(z) });
  const enden = [];
  const v = new Vorbereiter({ python: einleser, cwd: d, bestand: d, bei: (m, st) => { enden.push(st.status); a.nachErfolg(m, st); }, log: (z) => log.push(z) });
  t.after(() => v.stoppe());
  assert.equal(v.starte(MID, '/q.wav', 'T'), 'gestartet');
  await bis(() => enden.length === 1);
  assert.equal(v.stand(MID).status, 'neu');
  assert.equal(v.starte(MID, '/q.wav', 'T'), 'gestartet', 'the Vorbereiter lives on');
});

test('the Vorbereiter calls the listener once per success and never for an error', async (t) => {
  const d = tmpDir(t);
  const mach = (name, zeile, rc) => {
    const p = path.join(d, name);
    fs.writeFileSync(p, `#!/bin/sh\necho '${zeile}'\nexit ${rc}\n`, { mode: 0o755 });
    return p;
  };
  const aufrufe = [];
  const a = new VorbereitungAuftrag({ python: 'p', cwd: d, instanz: '', start: (x) => aufrufe.push(x) });
  const gut = new Vorbereiter({ python: mach('gut.sh', '{"status": "analysiert", "material_id": "x"}', 0), cwd: d, bestand: d, bei: a.nachErfolg });
  const kaputt = mach('schlecht.sh', '{"status": "fehler", "material_id": "x", "grund": "format"}', 1);
  const schlecht = new Vorbereiter({ python: kaputt, cwd: d, bestand: d, bei: a.nachErfolg });
  t.after(() => { gut.stoppe(); schlecht.stoppe(); });
  gut.starte(MID, '/q.wav', 'T');
  schlecht.starte('fedcba9876543210', '/q.wav', 'T');
  await bis(() => gut.stand(MID).status === 'analysiert' && schlecht.stand('fedcba9876543210').status === 'fehler');
  await warte(100);
  assert.equal(aufrufe.length, 1, 'once for the success, not for the error');
  assert.ok(aufrufe[0].includes(MID) && !aufrufe[0].includes('fedcba9876543210'));
});

test('fuerSet: priority set, the set name as one value after an equals sign (a slug may start with a dash)', () => {
  const { a, aufrufe } = schreiber();
  a.fuerSet('back-yard');
  a.fuerSet('-x; touch pwned');
  assert.deepEqual(aufrufe.map(([argv]) => argv.slice(3, 6)), [['auftrag', '--prioritaet', 'set'], ['auftrag', '--prioritaet', 'set']]);
  assert.equal(aufrufe[0][0].filter((x) => x.startsWith('--set')).join(), '--set=back-yard');
  assert.equal(aufrufe[1][0].filter((x) => x.startsWith('--set')).join(), '--set=-x; touch pwned', 'one argument, no shell');
  assert.ok(aufrufe[0][0].includes('--db') && aufrufe[0][0].includes('--quellen'));
});

test('the default starter runs the command detached without a shell and the environment carries the instance', async (t) => {
  const d = tmpDir(t), spur = path.join(d, 'spur.txt'), py = path.join(d, 'python-attrappe.sh');
  fs.writeFileSync(py, `#!/bin/sh\nprintf '%s\\n' "$@" > '${spur}'\nprintf 'inst=%s cwd=%s\\n' "$CYPHERDJ_INSTANZ" "$(pwd)" >> '${spur}'\n`, { mode: 0o755 });
  const a = new VorbereitungAuftrag({ python: py, cwd: d, instanz: 'j', db: () => path.join(d, 'm.sqlite'), quellen: () => path.join(d, 'q.toml') });
  a.fuerSet('s p$(touch PWNED)');
  await bis(() => fs.existsSync(spur) && fs.readFileSync(spur, 'utf8').includes('inst='));
  const zeilen = fs.readFileSync(spur, 'utf8').trim().split('\n');
  assert.deepEqual(zeilen.slice(0, 5), ['-m', 'vorbereitung', 'auftrag', '--prioritaet', 'set']);
  assert.ok(zeilen.includes('--set=s p$(touch PWNED)'));
  assert.equal(zeilen.at(-1), `inst=j cwd=${fs.realpathSync(d)}`);
  assert.equal(fs.existsSync(path.join(d, 'PWNED')), false);
});

test('a failing command is logged with its exit code and the last stderr line, not thrown', async (t) => {
  const d = tmpDir(t), py = path.join(d, 'python-attrappe.sh');
  fs.writeFileSync(py, '#!/bin/sh\necho "vorbereitung auftrag: unknown track" >&2\nexit 4\n', { mode: 0o755 });
  const log = [];
  const a = new VorbereitungAuftrag({ python: py, cwd: d, instanz: '', log: (z) => log.push(z) });
  a.nachErfolg(MID, { status: 'neu' });
  await bis(() => log.some((z) => z.typ === 'vorbereitung_auftrag_fehler'));
  const z = log.find((x) => x.typ === 'vorbereitung_auftrag_fehler');
  assert.equal(z.rc, 4);
  assert.match(z.fehler, /unknown track/);
});

test('the real queue command accepts the argument list the listener builds and resolves the mid through the library, read only', async (t) => {
  const d = tmpDir(t), m = tmpMt(t);   // a generated media library (no data of a real one)
  const zustand = path.join(d, 'z');
  const dbVorher = fs.readFileSync(m.db);
  const lauf = (argv) => spawnSync('python3', [...argv.slice(1), '--ohne-pruefung'], { cwd: DJK, encoding: 'utf8',
    env: { HOME: d, PATH: '/usr/bin:/bin', CYPHERDJ_VORBEREITUNG: zustand } });
  const rc = [];
  const a = new VorbereitungAuftrag({ python: 'python3', cwd: DJK, instanz: '', db: () => m.db, quellen: () => path.join(d, 'q.toml'),
    start: (argv) => { const r = lauf(argv.filter((x, i) => x !== '--quellen' && argv[i - 1] !== '--quellen')); rc.push([r.status, r.stderr, r.stdout]); } });
  a.nachErfolg(mid(2), { status: 'neu' });
  assert.equal(rc.length, 1);
  assert.equal(rc[0][0], 0, rc[0][1]);
  assert.deepEqual(JSON.parse(rc[0][2].trim().split('\n').at(-1)), { angefragt: 1, neu: 1, offen: 1 });
  a.nachErfolg('0123456789abcdef', { status: 'neu' });   // a track the library does not know: nothing queued, exit 4
  assert.equal(rc[1][0], 4);
  assert.ok(fs.readFileSync(m.db).equals(dbVorher), 'the media library file is untouched');
});

// ---- wiring in the page server (a test instance; letters g and j belong to this strand) ------------------------------------------------------

test('page server: PREPARE of one track hands the track to the queue once; without the seam nothing is started', async (t) => {
  const m = tmpMt(t), tmp = tmpDir(t);
  const e = baueEinleser(tmp);
  const s = await stapel(t, { mediathek: m.db, python: e.skript });
  assert.ok(s.o.auftrag instanceof VorbereitungAuftrag);
  assert.equal(s.o.auftrag.start, null, 'the test stack switches the real hand-off off (auftragStart: null), nothing else does');
  const aufrufe = [];
  s.o.auftrag.start = (argv) => { aufrufe.push(argv); };
  assert.equal((await post(s.url, '/mediathek/vorbereiten', { material_id: mid(5) })).code, 202);
  await bis(() => aufrufe.length === 1);
  await warte(150);
  assert.equal(aufrufe.length, 1, 'once');
  assert.deepEqual(aufrufe[0].slice(1, 8), ['-m', 'vorbereitung', 'auftrag', '--prioritaet', 'jetzt', '--mid', mid(5)]);
  assert.equal(e.laeufe().length, 1, 'only the stub einleser ran: no process of the hand-off');
});

test('page server: a run that fails queues nothing', async (t) => {
  const m = tmpMt(t), tmp = tmpDir(t);
  const e = baueEinleser(tmp, { ausgabe: '{"status":"fehler","material_id":"x","grund":"format"}', rc: 1 });
  const s = await stapel(t, { mediathek: m.db, python: e.skript });
  const aufrufe = [];
  s.o.auftrag.start = (argv) => { aufrufe.push(argv); };
  assert.equal((await post(s.url, '/mediathek/vorbereiten', { material_id: mid(5) })).code, 202);
  for (let i = 0; i < 100 && (await hole(s.url, `/mediathek/vorbereiten?material_id=${mid(5)}`)).j.status === 'laeuft'; i++) await warte(50);
  await warte(150);
  assert.deepEqual(aufrufe, []);
});

test('page server: PREPARE ALL of a set queues the set with priority set, also when nothing is left to prepare', async (t) => {
  const m = tmpMt(t), tmp = tmpDir(t);
  const e = baueEinleser(tmp);
  const sets = tmpDir(t);
  const s = await stapel(t, { mediathek: m.db, sammlungen: sets, python: e.skript });
  const slug = (await post(s.url, '/sammlungen', { name: 'Gemischt' })).j.slug;
  const aufrufe = [];
  s.o.auftrag.start = (argv) => { aufrufe.push(argv); };
  const r = await post(s.url, `/sammlungen/${slug}/vorbereiten`, {});
  assert.deepEqual([r.code, r.j.eingereiht], [202, 0], 'an empty set: nothing for the Vorbereiter');
  assert.equal(aufrufe.length, 1);
  assert.deepEqual(aufrufe[0].slice(1, 6), ['-m', 'vorbereitung', 'auftrag', '--prioritaet', 'set']);
  assert.ok(aufrufe[0].includes(`--set=${slug}`));
  assert.equal((await post(s.url, '/sammlungen/gibt-es-nicht/vorbereiten', {})).code, 404, 'an unknown set answers as before');
  assert.equal(aufrufe.length, 1, 'and queues nothing');
});

// ---- review findings (task 11): the real hand-off is only switched off on purpose, and the set folder reaches the command ------------------------

test('page server: a real interpreter option does not switch the hand-off off; only auftragStart null does (the default of the test stack)', async (t) => {
  const m = tmpMt(t), tmp = tmpDir(t);
  const e = baueEinleser(tmp);
  const s = await stapel(t, { mediathek: m.db, python: e.skript, auftragEcht: true });
  assert.equal(typeof s.o.auftrag.start, 'function', 'python set, no einleserModul, no auftragStart: the real starter stays');
  s.o.auftrag.start = null;   // nothing may start a process here
});

test('the set folder goes to the command through the environment, only when one is given', () => {
  const env = [];
  const mit = new VorbereitungAuftrag({ python: '/py/python', cwd: '/repo/djk', instanz: '', sammlungen: () => '/x/sets',
    start: (argv, o) => { env.push(o.env); } });
  mit.fuerSet('s1');
  assert.equal(env[0].CYPHERDJ_SAMMLUNGEN, '/x/sets');
  const vorher = process.env.CYPHERDJ_SAMMLUNGEN;
  const ohne = new VorbereitungAuftrag({ python: '/py/python', cwd: '/repo/djk', instanz: '', start: (argv, o) => { env.push(o.env); } });
  ohne.fuerSet('s1');
  assert.equal(env[1].CYPHERDJ_SAMMLUNGEN, vorher, 'without a given folder the environment is left as it is');
});

test('page server: a set folder of the server options reaches the real queue command, which then finds the set (without it: exit 4)', async (t) => {
  const m = tmpMt(t), tmp = tmpDir(t), d = tmpDir(t);
  const e = baueEinleser(tmp);
  const sets = tmpDir(t);
  const s = await stapel(t, { mediathek: m.db, sammlungen: sets, python: e.skript });
  const slug = (await post(s.url, '/sammlungen', { name: 'Eigener Ordner' })).j.slug;
  const aufrufe = [];
  s.o.auftrag.start = (argv, o) => { aufrufe.push({ argv, env: o.env }); };
  await post(s.url, `/sammlungen/${slug}/vorbereiten`, {});
  assert.equal(aufrufe.length, 1);
  assert.equal(aufrufe[0].env.CYPHERDJ_SAMMLUNGEN, sets);
  const argv = aufrufe[0].argv.slice(1).filter((x, i, a) => x !== '--quellen' && a[i - 1] !== '--quellen');
  const lauf = (env) => spawnSync('python3', [...argv, '--ohne-pruefung'],
    { cwd: DJK, encoding: 'utf8', env: { HOME: d, PATH: '/usr/bin:/bin', CYPHERDJ_VORBEREITUNG: path.join(d, 'z'), ...env } });
  const gut = lauf({ CYPHERDJ_SAMMLUNGEN: aufrufe[0].env.CYPHERDJ_SAMMLUNGEN });
  assert.equal(gut.status, 0, gut.stderr);
  const schlecht = lauf({ CYPHERDJ_SAMMLUNGEN: path.join(d, 'leer') });
  assert.equal(schlecht.status, 4, 'a different folder does not hold the set');
});
