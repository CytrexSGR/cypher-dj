// Scan job for one media library root (library plan task 2): OrdnerEinlesen reads the reachable track shas under a root before and after
// `mediathek scan --nur <root>`, queues the difference with priority `ordner`, and reports the state. Fake children only (the stand-in
// mediathek_attrappe writes the rows); one case runs the real cypher-mediathek checkout against a generated quellen file when it is there.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { KatalogJob } from '../catalog_job.ts';
import { OrdnerEinlesen, OrdnerFehler, auftragPerCli, fremdBauFuer } from '../ordner_einlesen.ts';
import { legeAn } from './support/media_library_mock.mjs';

const ATTRAPPE = fileURLToPath(new URL('./support/media_library_mock.mjs', import.meta.url));
const warte = (ms) => new Promise((ok) => setTimeout(ok, ms));
const sha = (n) => String(n).padStart(64, '0');
const HOST = os.hostname();

function stapel(t, { wurzeln } = {}) {
  const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ordnerein-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const db = path.join(d, 'mediathek.sqlite');
  const planDatei = path.join(d, 'plan.json');
  const quellenDatei = path.join(d, 'quellen.toml');
  const aufrufe = [], warteschlange = [], logs = [];
  const plan = (p) => fs.writeFileSync(planDatei, JSON.stringify(p));
  plan({});
  const befehl = (args, nice, art) => {
    aufrufe.push({ args, nice, art });
    return spawn(process.execPath, [ATTRAPPE, planDatei, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  };
  const liste = wurzeln ?? [{ name: 'musik', pfad: '/m/Musik', erreichbar: true }, { name: 'zweite', pfad: '/m/Zweite', erreichbar: true }];
  const quellen = { zeige: async () => ({ datei: quellenDatei, wurzeln: liste }) };
  const fremdBau = { python: '/nicht/da', cwd: d, db, wurzel: () => '/h/importe', quellen: () => quellenDatei };
  const job = new KatalogJob({ python: '/nicht/da', cwd: d, befehl, entprellMs: 20, fremdBau });
  t.after(() => job.schliesse());
  const auftrag = async (shas) => { warteschlange.push(shas); return shas.length; };
  const mach = (o = {}) => new OrdnerEinlesen({ quellen, job, db: () => db, auftrag, log: (e) => logs.push(e), ...o });
  const fertig = async (e) => { for (let i = 0; i < 400 && ['scan', 'katalog'].includes(e.stand().phase); i++) await warte(10); return e.stand(); };
  return { d, db, plan, planDatei, aufrufe, warteschlange, logs, job, mach, fertig, quellenDatei, fremdBau };
}

test('neu counts only new reachable tracks of the root; samples, other roots and unreachable files are not queued', async (t) => {
  const s = stapel(t);
  legeAn(s.db, [
    { sha: sha(1), pfad: '/m/Musik/a.mp3', wurzel: '/m/Musik', typ: 'track' },
    { sha: sha(9), pfad: '/m/Zweite/z.mp3', wurzel: '/m/Zweite', typ: 'track' },
  ]);
  s.plan({ rows: [
    { sha: sha(1), pfad: '/m/Musik/a.mp3', wurzel: '/m/Musik', typ: 'track' },
    { sha: sha(2), pfad: '/m/Musik/b.mp3', wurzel: '/m/Musik', typ: 'track' },
    { sha: sha(3), pfad: '/m/Musik/gone.mp3', wurzel: '/m/Musik', typ: 'track', erreichbar: 0 },
    { sha: sha(4), pfad: '/m/Musik/loop.wav', wurzel: '/m/Musik', typ: 'loop' },
    { sha: sha(5), pfad: '/m/Zweite/c.mp3', wurzel: '/m/Zweite', typ: 'track' },
  ] });
  const e = s.mach();
  assert.deepEqual(e.stand().phase, 'ruht');
  assert.deepEqual(await e.starte('musik'), { laeuft: true });
  const st = await s.fertig(e);
  assert.equal(st.phase, 'fertig');
  assert.deepEqual([st.name, st.neu, st.gesamt, st.ohne_datei, st.auftrag], ['musik', 1, 2, 1, 1]);
  assert.deepEqual(s.warteschlange, [[sha(2)]]);
});

test('the scan is `scan --quellen <file> --nur <root path>` and then `katalog --wenn-alt`, both through the mediathek child at nice 10', async (t) => {
  const s = stapel(t);
  const e = s.mach();
  await e.starte('musik');
  const st = await s.fertig(e);
  assert.equal(st.phase, 'fertig');
  assert.deepEqual(s.aufrufe.map((a) => [a.art, a.nice, a.args]), [
    ['mediathek', 10, ['--db', s.db, 'scan', '--quellen', s.quellenDatei, '--nur', '/m/Musik']],
    ['mediathek', 10, ['--db', s.db, 'katalog', '--wenn-alt']]]);
  assert.deepEqual(s.warteschlange, [], 'nothing new: nothing queued');
});

test('a failing scan ends as fehler with the last stderr line, nothing is queued; the next start runs again', async (t) => {
  const s = stapel(t);
  s.plan({ rc: 3, stderr: ['Traceback ...', '--nur /m/Musik: not a root of quellen.toml'] });
  const e = s.mach();
  await e.starte('musik');
  const st = await s.fertig(e);
  assert.equal(st.phase, 'fehler');
  assert.match(st.grund, /not a root/);
  assert.equal(st.neu, 0);
  assert.deepEqual(s.warteschlange, []);
  assert.equal(s.aufrufe.length, 1, 'no katalog step after a failed scan');
  s.plan({ rows: [{ sha: sha(2), pfad: '/m/Musik/b.mp3', wurzel: '/m/Musik', typ: 'track' }] });
  await e.starte('musik');
  assert.equal((await s.fertig(e)).phase, 'fertig');
  assert.deepEqual(s.warteschlange, [[sha(2)]]);
});

test('the time limit kills the scan child', async (t) => {
  const s = stapel(t);
  s.plan({ warteMs: 20_000 });
  const e = s.mach({ fristMs: 300 });
  await e.starte('musik');
  const st = await s.fertig(e);
  assert.equal(st.phase, 'fehler');
  assert.match(st.grund, /time limit/);
  const pid = Number(fs.readFileSync(`${s.planDatei}.pid`, 'utf8'));
  await warte(100);
  assert.throws(() => process.kill(pid, 0), /ESRCH/, 'the child is gone');
});

test('a root the scan finds offline ends as fehler root_offline with the count of its files without a location, nothing queued', async (t) => {
  const s = stapel(t);
  legeAn(s.db, [{ sha: sha(1), pfad: '/m/Musik/a.mp3', wurzel: '/m/Musik', typ: 'track' },
    { sha: sha(2), pfad: '/m/Musik/b.mp3', wurzel: '/m/Musik', typ: 'track' }]);
  s.plan({ offline: true, rows: [
    { sha: sha(1), pfad: '/m/Musik/a.mp3', wurzel: '/m/Musik', typ: 'track', erreichbar: 0 },
    { sha: sha(2), pfad: '/m/Musik/b.mp3', wurzel: '/m/Musik', typ: 'track', erreichbar: 0 }] });
  const e = s.mach();
  await e.starte('musik');
  const st = await s.fertig(e);
  assert.deepEqual([st.phase, st.grund, st.neu, st.gesamt, st.ohne_datei], ['fehler', 'root_offline', 0, 0, 2]);
  assert.deepEqual(s.warteschlange, []);
});

test('a failing queue hand-off keeps the scan result: fertig with the count of new tracks, auftrag 0 and the reason', async (t) => {
  const s = stapel(t);
  s.plan({ rows: [{ sha: sha(2), pfad: '/m/Musik/b.mp3', wurzel: '/m/Musik', typ: 'track' }] });
  const e = s.mach({ auftrag: async () => { throw new Error('queue is locked'); } });
  await e.starte('musik');
  const st = await s.fertig(e);
  assert.deepEqual([st.phase, st.neu, st.auftrag], ['fertig', 1, 0]);
  assert.match(st.grund, /queue is locked/);
  assert.equal(s.logs.length, 1);
});

test('one scan at a time: same root joins, another is refused (ordner_scan_laeuft, 409); unknown name 404, root without a path 409', async (t) => {
  const s = stapel(t, { wurzeln: [{ name: 'musik', pfad: '/m/Musik', erreichbar: true }, { name: 'zweite', pfad: '/m/Zweite', erreichbar: true },
    { name: 'fern', pfad: null, erreichbar: false }] });
  s.plan({ warteMs: 300 });
  const e = s.mach();
  await e.starte('musik');
  assert.equal(e.stand().phase, 'scan');
  assert.deepEqual(await e.starte('musik'), { laeuft: true });
  await assert.rejects(e.starte('zweite'), (x) => x instanceof OrdnerFehler && x.code === 409 && x.grund === 'ordner_scan_laeuft');
  await s.fertig(e);
  assert.equal(fs.readFileSync(`${s.planDatei}.log`, 'utf8').trim().split('\n').filter((z) => z.includes('"scan"')).length, 1, 'joined: one scan');
  await assert.rejects(e.starte('nirgends'), (x) => x instanceof OrdnerFehler && x.code === 404 && x.grund === 'unbekannt');
  await assert.rejects(e.starte('fern'), (x) => x instanceof OrdnerFehler && x.code === 409 && x.grund === 'ordner_unerreichbar');
  assert.equal(e.stand().phase, 'fertig', 'refusals leave the last state alone');
  await e.starte('zweite');
  assert.equal((await s.fertig(e)).name, 'zweite');
});

test('a path with umlauts, an apostrophe, spaces and # reaches the child unchanged (no shell) and its tracks are found', async (t) => {
  const wurzel = "/m/Müll's #1 Ordner";
  const s = stapel(t, { wurzeln: [{ name: 'komisch', pfad: wurzel, erreichbar: true }] });
  const python = path.join(s.d, 'python');
  fs.writeFileSync(python, `#!/bin/sh\nexec "${process.execPath}" "${ATTRAPPE}" "${s.planDatei}" "$@"\n`, { mode: 0o755 });
  s.plan({ rows: [{ sha: sha(7), pfad: `${wurzel}/ä b.mp3`, wurzel, typ: 'track' }] });
  // the real spawn path (no befehl seam): python -m mediathek <args>
  const job = new KatalogJob({ python: '/nicht/da', cwd: s.d, entprellMs: 20, fremdBau: { ...s.fremdBau, python } });
  t.after(() => job.schliesse());
  const e = s.mach({ job });
  await e.starte('komisch');
  const st = await s.fertig(e);
  assert.deepEqual([st.phase, st.neu], ['fertig', 1]);
  const erster = JSON.parse(fs.readFileSync(`${s.planDatei}.log`, 'utf8').trim().split('\n')[0]);
  assert.deepEqual(erster.args, ['--db', s.db, 'scan', '--quellen', s.quellenDatei, '--nur', wurzel]);
  assert.deepEqual(s.warteschlange, [[sha(7)]]);
});

test('scanneWurzel waits for a running build: one child at a time', async (t) => {
  const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ordnerein-j-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const python = path.join(d, 'python');
  fs.writeFileSync(python, `#!/bin/sh\necho '{"zustand":"foreign","wurzeln":[]}'\n`, { mode: 0o755 });
  const zeiten = [];
  const befehl = (args) => {
    const wort = args[2];
    zeiten.push([wort, args.includes('--nur') ? args[args.indexOf('--nur') + 1] : '', Date.now()]);
    const dauer = wort === 'scan' && args.includes('/h/importe') ? 400 : 20;
    return spawn(process.execPath, ['-e', `setTimeout(()=>process.exit(0),${dauer})`], { stdio: ['ignore', 'pipe', 'pipe'] });
  };
  const fremdBau = { python: '/nicht/da', cwd: d, db: '/m/x.sqlite', wurzel: () => '/h/importe' };
  const job = new KatalogJob({ python, cwd: d, befehl, entprellMs: 20, fremdBau });
  t.after(() => job.schliesse());
  job.starte();
  await warte(100);
  const r = await job.scanneWurzel('/m/Musik', 5000);
  assert.equal(r.rc, 0);
  const importeEnde = zeiten.find((z) => z[1] === '/h/importe')[2] + 400;
  assert.ok(zeiten.find((z) => z[1] === '/m/Musik')[2] >= importeEnde - 30, 'the root scan started after the importe scan');
  const ohne = new KatalogJob({ python, cwd: d, befehl, entprellMs: 20 });
  t.after(() => ohne.schliesse());
  assert.deepEqual(await ohne.scanneWurzel('/m/Musik', 5000), { rc: -1, grund: 'no media library checkout is configured', ausgabe: '' });
});

test('a build asked for during a root scan runs once after it (starte and anstoss both)', async (t) => {
  const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ordnerein-n-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const python = path.join(d, 'python');
  fs.writeFileSync(python, `#!/bin/sh\necho '{"zustand":"foreign","wurzeln":[]}'\n`, { mode: 0o755 });
  const wurzeln = [];
  const befehl = (args) => {
    if (args[2] === 'scan') wurzeln.push(args[args.indexOf('--nur') + 1]);
    return spawn(process.execPath, ['-e', `setTimeout(()=>process.exit(0),${args.includes('/m/Musik') ? 300 : 10})`], { stdio: ['ignore', 'pipe', 'pipe'] });
  };
  const fremdBau = { python: '/nicht/da', cwd: d, db: '/m/x.sqlite', wurzel: () => '/h/importe' };
  const job = new KatalogJob({ python, cwd: d, befehl, entprellMs: 20, fremdBau });
  t.after(() => job.schliesse());
  const scan = job.scanneWurzel('/m/Musik', 5000);
  await warte(50);
  job.starte();
  job.anstoss('x');
  await scan;
  await job.ruht();
  assert.deepEqual(wurzeln, ['/m/Musik', '/h/importe'], 'one importe build after the root scan, not two');
});

test('auftragPerCli hands the shas over in a private file and removes it; a failing command rejects with its last stderr line', async (t) => {
  const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ordnerein-c-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const python = path.join(d, 'python');
  const log = path.join(d, 'log.txt');
  const kaputt = path.join(d, 'kaputt');
  fs.writeFileSync(python, `#!/bin/sh\necho "$@" >> "${log}"\ncat "$7" >> "${log}"\n` +
    `if [ -f "${kaputt}" ]; then echo 'boom' >&2; echo 'queue is locked' >&2; exit 5; fi\n`, { mode: 0o755 });
  const f = auftragPerCli({ python, cwd: d });
  assert.equal(await f([sha(1), sha(2)]), 2);
  const z = fs.readFileSync(log, 'utf8').split('\n');
  assert.match(z[0], /^-m vorbereitung auftrag --prioritaet ordner --sha-datei \S+sha\.txt$/);
  assert.deepEqual(z.slice(1, 3), [sha(1), sha(2)]);
  assert.equal(fs.existsSync(z[0].split(' ').pop()), false, 'the temp file is gone');
  fs.writeFileSync(kaputt, '');
  await assert.rejects(f([sha(3)]), /queue is locked/);
});

test('fremdBauFuer: the live studio as before, a test instance only with its library file in its own shm folder', (t) => {
  const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ordnerein-f-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const projekt = path.join(d, 'cypher-mediathek');
  const o = (inst, db) => ({ inst, projekt, db, wurzel: () => '/h/importe', quellen: () => '/q/quellen.toml' });
  assert.equal(fremdBauFuer(o('', '/x/mediathek.sqlite')), undefined, 'no checkout, no build');
  fs.mkdirSync(path.join(projekt, '.venv', 'bin'), { recursive: true });
  fs.writeFileSync(path.join(projekt, '.venv', 'bin', 'python'), '');
  const live = fremdBauFuer(o('', '/x/mediathek.sqlite'));
  assert.deepEqual([live.python, live.cwd, live.db, live.wurzel(), live.quellen()],
    [path.join(projekt, '.venv', 'bin', 'python'), projekt, '/x/mediathek.sqlite', '/h/importe', '/q/quellen.toml']);
  assert.equal(fremdBauFuer(o('k', '/x/mediathek.sqlite')), undefined, 'an instance never reaches a library outside its folder');
  assert.equal(fremdBauFuer(o('k', '/dev/shm/cypherdj-j/mediathek')), undefined, 'nor the folder of another instance');
  assert.equal(fremdBauFuer(o('k', '/dev/shm/cypherdj-k/../cypherdj-j/mediathek')), undefined, 'nor a path that climbs out of its folder');
  assert.equal(fremdBauFuer(o('k', '/dev/shm/cypherdj-k/mediathek/mediathek.sqlite'))?.db, '/dev/shm/cypherdj-k/mediathek/mediathek.sqlite');
});

// ---- the real checkout against a generated quellen file and an empty library in a temp folder ----
const projekt = process.env.CYPHERDJ_MEDIATHEK_PROJEKT || path.join(os.homedir(), 'projects', 'cypher-mediathek');
const echtPython = path.join(projekt, '.venv', 'bin', 'python');
const ffmpegDa = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('the real mediathek scan finds the new tracks of one generated root', { skip: !fs.existsSync(echtPython) || !ffmpegDa, timeout: 120_000 }, async (t) => {
  const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ordnerein-r-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const musik = path.join(d, "Müll's #1 Musik");
  fs.mkdirSync(path.join(musik, 'unter'), { recursive: true });
  for (const [i, f] of ['a.wav', 'unter/b.wav'].entries()) {
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `sine=frequency=${300 + 100 * i}:duration=2`, '-y', path.join(musik, f)]);
  }
  const quellenDatei = path.join(d, 'quellen.toml');
  fs.writeFileSync(quellenDatei, `schema = 1\n\n[[wurzel]]\nname = "musik"\nart = "track"\npfad = ${JSON.stringify(musik)}\n`);
  const db = path.join(d, 'mediathek', 'mediathek.sqlite');
  const queue = [];
  const quellen = { zeige: async () => ({ datei: quellenDatei, wurzeln: [{ name: 'musik', pfad: musik, erreichbar: true }] }) };
  const fremdBau = { python: echtPython, cwd: projekt, db, wurzel: () => path.join(d, 'importe'), quellen: () => quellenDatei, fristMs: 100_000 };
  const job = new KatalogJob({ python: '/nicht/da', cwd: d, fremdBau });
  t.after(() => job.schliesse());
  const e = new OrdnerEinlesen({ quellen, job, db: () => db, auftrag: async (s) => { queue.push(s); return s.length; }, fristMs: 100_000 });
  await e.starte('musik');
  for (let i = 0; i < 1000 && ['scan', 'katalog'].includes(e.stand().phase); i++) await warte(100);
  const st = e.stand();
  assert.deepEqual([st.phase, st.neu, st.gesamt], ['fertig', 2, 2], st.grund);
  assert.equal(queue.flat().length, 2);
});

// library plan task 6: the queue says how many of the new tracks it excluded (rule folders, unknown endings, lengths outside 90 s to 20 min)
test('the queue answer can name the excluded tracks: auftrag counts every row taken, ausgeschlossen the ones that will never run', async (t) => {
  const s = stapel(t);
  s.plan({ rows: [{ sha: sha(2), pfad: '/m/Musik/b.mp3', wurzel: '/m/Musik', typ: 'track' },
    { sha: sha(3), pfad: '/m/Musik/kurz.mp3', wurzel: '/m/Musik', typ: 'track' }] });
  const e = s.mach({ auftrag: async (shas) => ({ auftrag: shas.length, ausgeschlossen: 1 }) });
  await e.starte('musik');
  const st = await s.fertig(e);
  assert.deepEqual([st.phase, st.neu, st.auftrag, st.ausgeschlossen], ['fertig', 2, 2, 1]);
});

test('a queue seam that answers a plain number leaves ausgeschlossen at 0; the state starts with ausgeschlossen 0', async (t) => {
  const s = stapel(t);
  assert.equal(s.mach().stand().ausgeschlossen, 0);
  s.plan({ rows: [{ sha: sha(2), pfad: '/m/Musik/b.mp3', wurzel: '/m/Musik', typ: 'track' }] });
  const e = s.mach();
  await e.starte('musik');
  const st = await s.fertig(e);
  assert.deepEqual([st.auftrag, st.ausgeschlossen], [1, 0]);
});

test('auftragPerCli reads the counts the command prints, passes the library and the source list on, and still answers a number without them', async (t) => {
  const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ordnerein-z-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const python = path.join(d, 'python');
  const log = path.join(d, 'log.txt');
  const antwort = '{"angefragt": 3, "neu": 3, "offen": 2, "ausgeschlossen": 1, "gruende": {"laenge": 1}}';
  fs.writeFileSync(python, `#!/bin/sh\necho "$@" >> "${log}"\necho '${antwort}'\n`, { mode: 0o755 });
  const f = auftragPerCli({ python, cwd: d, db: () => '/x/mediathek.sqlite', quellen: () => '/x/quellen.toml' });
  assert.deepEqual(await f([sha(1), sha(2), sha(3)]), { auftrag: 3, ausgeschlossen: 1 });
  assert.match(fs.readFileSync(log, 'utf8'), /--sha-datei \S+sha\.txt --db \/x\/mediathek\.sqlite --quellen \/x\/quellen\.toml\n$/);
});

test('the real chain: scan, then the real queue command; the 30 s file is a row `ausgeschlossen` (laenge), the others wait with priority ordner',
  { skip: !fs.existsSync(echtPython) || !ffmpegDa, timeout: 180_000 }, async (t) => {
    const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ordnerein-k-')));
    t.after(() => fs.rmSync(d, { recursive: true, force: true }));
    const musik = path.join(d, "Müll's #1 Musik");
    fs.mkdirSync(path.join(musik, 'unter'), { recursive: true });
    const lang = (s) => ['-f', 'lavfi', '-i', `sine=frequency=${300 + 50 * s}:duration=${s === 30 ? 30 : 180}:sample_rate=8000`, '-ac', '1', '-b:a', '8k'];
    for (const [f, s] of [['a.mp3', 1], ['b.mp3', 2], ['unter/c.mp3', 3], ['kurz.mp3', 30]]) {
      execFileSync('ffmpeg', ['-v', 'error', '-y', ...lang(s), path.join(musik, f)]);
    }
    const quellenDatei = path.join(d, 'quellen.toml');
    fs.writeFileSync(quellenDatei, `schema = 1\n\n[[wurzel]]\nname = "musik"\nart = "track"\npfad = ${JSON.stringify(musik)}\n`);
    const db = path.join(d, 'mediathek', 'mediathek.sqlite');
    const zustand = path.join(d, 'zustand');
    const quellen = { zeige: async () => ({ datei: quellenDatei, wurzeln: [{ name: 'musik', pfad: musik, erreichbar: true }] }) };
    const job = new KatalogJob({ python: '/nicht/da', cwd: d, fremdBau: { python: echtPython, cwd: projekt, db, wurzel: () => path.join(d, 'importe'),
      quellen: () => quellenDatei, fristMs: 100_000 } });
    t.after(() => job.schliesse());
    const auftrag = auftragPerCli({ python: 'python3', cwd: path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..'),
      env: { CYPHERDJ_VORBEREITUNG: zustand, CYPHERDJ_MEDIATHEK_PROJEKT: projekt, HOME: d }, db: () => db, quellen: () => quellenDatei });
    const e = new OrdnerEinlesen({ quellen, job, db: () => db, auftrag, fristMs: 100_000 });
    await e.starte('musik');
    for (let i = 0; i < 1500 && ['scan', 'katalog'].includes(e.stand().phase); i++) await warte(100);
    const st = e.stand();
    assert.deepEqual([st.phase, st.neu, st.auftrag, st.ausgeschlossen], ['fertig', 4, 4, 1], st.grund);
    const q = new DatabaseSync(path.join(zustand, 'auftrag.sqlite'), { readOnly: true });
    const zeilen = q.prepare('SELECT pfad, prioritaet, zustand, grund FROM posten').all().map((z) => ({ ...z, pfad: path.basename(z.pfad) }))
      .sort((a, b) => a.pfad.localeCompare(b.pfad));
    q.close();
    assert.deepEqual(zeilen, [
      { pfad: 'a.mp3', prioritaet: 1, zustand: 'offen', grund: null }, { pfad: 'b.mp3', prioritaet: 1, zustand: 'offen', grund: null },
      { pfad: 'c.mp3', prioritaet: 1, zustand: 'offen', grund: null }, { pfad: 'kurz.mp3', prioritaet: 1, zustand: 'ausgeschlossen', grund: 'laenge' }]);
  });

test('while preparing is not set up, the folder is read and listed as before and the state carries the sentence that names the command', async (t) => {
  const s = stapel(t);
  s.plan({ rows: [{ sha: sha(1), pfad: '/m/Musik/a.mp3', wurzel: '/m/Musik', typ: 'track' }] });
  const e = s.mach({ hint: async () => 'run  cypher-dj workshop  once' });
  await e.starte('musik');
  const st = await s.fertig(e);
  assert.equal(st.phase, 'fertig');
  assert.deepEqual([st.neu, st.auftrag, st.hinweis], [1, 1, 'run  cypher-dj workshop  once']);
});
