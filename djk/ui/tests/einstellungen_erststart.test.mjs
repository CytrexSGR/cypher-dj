// Settings plan task 12: the guided first start. Trigger, marker, the closing run (stub runner, never the real djk-starter/djk-doctor) and its routes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { Router } from '../http/router.ts';
import { json, postAbgewiesen } from '../http/transport.ts';
import { brauchtFuehrung, fuehreAbschluss, markiere, ErststartDienst, erststartDateiFuer, umgebungsDateiVorgabe, werkzeugUmwelt, heimAnzeige } from '../einstellungen/erststart.ts';
import { erststartBereich } from '../areas/einstellungen/erststart.ts';

const tmp = (t) => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'erststart-'))); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const sammle = async (it) => { const a = []; for await (const x of it) a.push(x); return a; };

test('brauchtFuehrung: no marker and no music source shows, with a music source marks silently, with a marker no', (t) => {
  const d = tmp(t), datei = path.join(d, 'erststart.json');
  assert.equal(brauchtFuehrung({ erststartDatei: datei, quellenHatMusik: false }), 'zeigen');
  assert.equal(brauchtFuehrung({ erststartDatei: datei, quellenHatMusik: true }), 'still_markieren');
  markiere(datei, 'abschluss');
  assert.equal(brauchtFuehrung({ erststartDatei: datei, quellenHatMusik: false }), 'nein');
  assert.equal(brauchtFuehrung({ erststartDatei: datei, quellenHatMusik: true }), 'nein');
});

test('markiere writes a JSON marker atomically and creates the folder', (t) => {
  const d = tmp(t), datei = path.join(d, 'neu', 'erststart.json');
  markiere(datei, 'uebersprungen');
  const j = JSON.parse(fs.readFileSync(datei, 'utf8'));
  assert.equal(j.version, 1);
  assert.equal(j.grund, 'uebersprungen');
  assert.ok(!Number.isNaN(Date.parse(j.zeit)));
  assert.deepEqual(fs.readdirSync(path.dirname(datei)), ['erststart.json']);
});

test('fuehreAbschluss: starter first, then doctor, with the instance and the environment file; lines in order', async () => {
  const aufrufe = [];
  const lauf = async (cmd, env, frist) => {
    aufrufe.push({ cmd, env, frist });
    return cmd[0].endsWith('djk-starter') ? { code: 0, aus: 'installed graphs\nkept kits\n' } : { code: 0, aus: '[OK] core\n[NOTE] no midi\n' };
  };
  const ev = await sammle(fuehreAbschluss(lauf, 'x', { djk: '/d/djk', umgebung: '/u/umgebung.env' }));
  assert.deepEqual(aufrufe.map((a) => a.cmd), [['/d/djk/start/djk-starter', '--instanz', 'x'], ['/d/djk/start/djk-doctor', '--instanz', 'x']]);
  assert.equal(aufrufe[0].env.CYPHERDJ_UMGEBUNG, '/u/umgebung.env');
  assert.equal(aufrufe[1].frist, 90000);
  assert.deepEqual(ev.filter((e) => e.art === 'zeile').map((e) => [e.schritt, e.zeile]),
    [['starter', 'installed graphs'], ['starter', 'kept kits'], ['doctor', '[OK] core'], ['doctor', '[NOTE] no midi']]);
  assert.deepEqual(ev.filter((e) => e.art === 'ende').map((e) => [e.schritt, e.code]), [['starter', 0], ['doctor', 0]]);
});

test('fuehreAbschluss: the main instance gets no --instanz', async () => {
  const aufrufe = [];
  await sammle(fuehreAbschluss(async (cmd) => { aufrufe.push(cmd); return { code: 0, aus: '' }; }, '', { djk: '/d/djk', umgebung: '/u/e' }));
  assert.deepEqual(aufrufe, [['/d/djk/start/djk-starter'], ['/d/djk/start/djk-doctor']]);
});

async function stapel(t, { quellen = [], instanz = '', lauf, heim = '/h/cypherdj' } = {}) {
  const d = tmp(t);
  const datei = path.join(d, 'erststart.json');
  const aufrufe = [];
  const dienst = new ErststartDienst({
    erststartDatei: datei, umgebung: path.join(d, 'umgebung.env'), instanz, djk: '/d/djk',
    quellen: async () => ({ wurzeln: quellen }),
    lauf: lauf ?? (async (cmd) => { aufrufe.push(cmd); return cmd[0].endsWith('djk-doctor') ? { code: 1, aus: '[OK] a\n[PROBLEM] port busy  ->  stop it\n' } : { code: 0, aus: 'installed x\n' }; }),
    heim: () => heim,
  });
  const router = new Router();
  let port = 0;
  const protokoll = [];
  router.melde(erststartBereich({ log: (z) => protokoll.push(z) }, dienst, { port: () => port }));
  const server = http.createServer(async (q, a) => {
    const url = new URL(q.url ?? '/', 'http://127.0.0.1');
    const r = router.finde(q.method ?? '', url.pathname);
    if (!r) return json(a, 404, { fehler: 'keine_route' });
    if (r.schutz === 'fremdePost' && q.method === 'POST' && postAbgewiesen(q, a, port)) return;
    await r.handler(q, a, url);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  port = server.address().port;
  t.after(() => server.close());
  const ruf = async (methode, pfad, body, kopf = {}) => {
    const r = await fetch(`http://127.0.0.1:${port}${pfad}`, { method: methode, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...kopf }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const text = await r.text();
    return { code: r.status, j: text ? JSON.parse(text) : null };
  };
  return { d, datei, ruf, aufrufe, protokoll, port };
}
const warteBis = async (f) => { for (let i = 0; i < 100; i++) { if (await f()) return; await new Promise((r) => setTimeout(r, 20)); } throw new Error('timeout'); };

test('GET /einstellungen/erststart: no marker and no music source shows, with the resolved home and the instance flag', async (t) => {
  const s = await stapel(t, { quellen: [{ name: 'fx', art: 'sample' }], instanz: 'e' });
  const r = await s.ruf('GET', '/einstellungen/erststart');
  assert.equal(r.code, 200);
  assert.deepEqual(r.j, { zeigen: true, testinstanz: true, heim: '/h/cypherdj' });
  assert.ok(!fs.existsSync(s.datei), 'showing does not write the marker');
});

test('GET: a music source answers no guide and writes nothing (a read has no side effect)', async (t) => {
  const s = await stapel(t, { quellen: [{ name: 'musik', art: 'track' }] });
  assert.equal((await s.ruf('GET', '/einstellungen/erststart')).j.zeigen, false);
  assert.equal((await s.ruf('GET', '/einstellungen/erststart')).j.zeigen, false);
  assert.ok(!fs.existsSync(s.datei), 'no marker written by a GET');
});

test('GET: a marker means no guide, also without a music source', async (t) => {
  const s = await stapel(t);
  markiere(s.datei, 'abschluss');
  assert.equal((await s.ruf('GET', '/einstellungen/erststart')).j.zeigen, false);
});

test('GET: when the sources cannot be read the guide neither shows nor marks', async (t) => {
  const d = tmp(t), datei = path.join(d, 'erststart.json');
  const dienst = new ErststartDienst({ erststartDatei: datei, umgebung: '/x', instanz: '', djk: '/d', quellen: async () => { throw new Error('python missing'); }, lauf: async () => ({ code: 0, aus: '' }), heim: () => '/h' });
  assert.equal((await dienst.pruefe()).zeigen, false);
  assert.ok(!fs.existsSync(datei));
});

test('GET and POST refuse a foreign host name with 421', async (t) => {
  const s = await stapel(t);
  for (const [m, p] of [['GET', '/einstellungen/erststart'], ['GET', '/einstellungen/erststart/stand'], ['POST', '/einstellungen/erststart/abschluss'], ['POST', '/einstellungen/erststart/ueberspringen']]) {
    const r = await new Promise((ok) => {
      const q = http.request({ host: '127.0.0.1', port: s.port, method: m, path: p, headers: { host: 'evil.example:80', 'content-type': 'application/json' } }, (a) => { a.resume(); ok(a.statusCode); });
      q.end(m === 'POST' ? '{}' : undefined);
    });
    assert.equal(r, 421, `${m} ${p}`);
  }
  assert.ok(!fs.existsSync(s.datei));
});

test('POST ueberspringen writes the marker', async (t) => {
  const s = await stapel(t);
  const r = await s.ruf('POST', '/einstellungen/erststart/ueberspringen', {});
  assert.equal(r.code, 200);
  assert.equal(JSON.parse(fs.readFileSync(s.datei, 'utf8')).grund, 'uebersprungen');
  assert.equal((await s.ruf('GET', '/einstellungen/erststart')).j.zeigen, false);
});

test('POST abschluss: runs starter then doctor, state shows progress and a doctor PROBLEM, marker written at the end', async (t) => {
  const s = await stapel(t);
  assert.deepEqual((await s.ruf('GET', '/einstellungen/erststart/stand')).j, { phase: 'leer', schritt: null, zeilen: [], probleme: [], fertig: false, codes: {} });
  const r = await s.ruf('POST', '/einstellungen/erststart/abschluss', {});
  assert.equal(r.code, 202);
  assert.equal(r.j.laeuft, true);
  await warteBis(async () => (await s.ruf('GET', '/einstellungen/erststart/stand')).j.fertig);
  const st = (await s.ruf('GET', '/einstellungen/erststart/stand')).j;
  assert.deepEqual(s.aufrufe.map((c) => path.basename(c[0])), ['djk-starter', 'djk-doctor']);
  assert.equal(st.phase, 'fertig');
  assert.deepEqual(st.zeilen.map((z) => z.schritt), ['starter', 'doctor', 'doctor']);
  assert.deepEqual(st.probleme, ['[PROBLEM] port busy  ->  stop it']);
  assert.deepEqual(st.codes, { starter: 0, doctor: 1 });
  assert.equal(JSON.parse(fs.readFileSync(s.datei, 'utf8')).grund, 'abschluss');
});

test('POST abschluss while one runs: 409 erststart_laeuft; the runner is not started twice', async (t) => {
  let frei; const warte = new Promise((r) => { frei = r; });
  const aufrufe = [];
  const s = await stapel(t, { lauf: async (cmd) => { aufrufe.push(cmd); await warte; return { code: 0, aus: '' }; } });
  assert.equal((await s.ruf('POST', '/einstellungen/erststart/abschluss', {})).code, 202);
  await warteBis(() => aufrufe.length === 1);
  const r = await s.ruf('POST', '/einstellungen/erststart/abschluss', {});
  assert.deepEqual([r.code, r.j.fehler], [409, 'erststart_laeuft']);
  assert.equal((await s.ruf('GET', '/einstellungen/erststart/stand')).j.schritt, 'starter');
  frei();
  await warteBis(async () => (await s.ruf('GET', '/einstellungen/erststart/stand')).j.fertig);
  assert.equal(aufrufe.length, 2);
});

test('a runner that throws is a failed step in the state, the closing run still ends and marks', async (t) => {
  const s = await stapel(t, { lauf: async (cmd) => { if (cmd[0].endsWith('djk-starter')) throw new Error('no such file'); return { code: 0, aus: '[OK] a\n' }; } });
  await s.ruf('POST', '/einstellungen/erststart/abschluss', {});
  await warteBis(async () => (await s.ruf('GET', '/einstellungen/erststart/stand')).j.fertig);
  const st = (await s.ruf('GET', '/einstellungen/erststart/stand')).j;
  assert.equal(st.codes.starter, 127);
  assert.ok(st.probleme.some((p) => /djk-starter/.test(p)));
  assert.ok(fs.existsSync(s.datei));
});

test('POST routes carry the page protection: a foreign origin is refused', async (t) => {
  const s = await stapel(t);
  const r = await s.ruf('POST', '/einstellungen/erststart/ueberspringen', {}, { origin: 'http://evil.example' });
  assert.ok(r.code === 403 || r.code === 421, `status ${r.code}`);
  assert.ok(!fs.existsSync(s.datei));
});

test('umgebungsDateiVorgabe: the page variable, else the instance file, else the owner file; the marker lies next to it', () => {
  assert.equal(umgebungsDateiVorgabe({ umgebung: '/u/x/umgebung.env', instanz: 'e', konfigWurzel: '/c' }), '/u/x/umgebung.env');
  assert.equal(umgebungsDateiVorgabe({ instanz: 'e', konfigWurzel: '/c' }), '/c/cypherdj/instanz-e/umgebung.env');
  assert.equal(umgebungsDateiVorgabe({ umgebung: '', instanz: '', konfigWurzel: '/c' }), '/c/cypherdj/umgebung.env');
  assert.equal(erststartDateiFuer('/c/cypherdj/umgebung.env'), '/c/cypherdj/erststart.json');
});

test('a hand-started page (no CYPHERDJ_UMGEBUNG, no instance): the guide shows on a fresh config folder, marks there, and creates the folder', async (t) => {
  const d = tmp(t), konfig = path.join(d, 'noch', 'nicht', 'da');
  const datei = erststartDateiFuer(umgebungsDateiVorgabe({ instanz: '', konfigWurzel: konfig }));
  assert.equal(datei, path.join(konfig, 'cypherdj', 'erststart.json'));
  const bau = (wurzeln) => new ErststartDienst({ erststartDatei: datei, umgebung: '/x', instanz: '', djk: '/d', quellen: async () => ({ wurzeln }), lauf: async () => ({ code: 0, aus: '' }), heim: () => '/h' });
  assert.deepEqual(await bau([]).pruefe(), { zeigen: true, testinstanz: false, heim: '/h' });
  assert.ok(!fs.existsSync(datei));
  assert.equal((await bau([{ art: 'track' }]).pruefe()).zeigen, false);
  assert.ok(!fs.existsSync(datei), 'a read writes no marker');
  markiere(datei, 'abschluss');
  assert.equal((await bau([]).pruefe()).zeigen, false, 'the marker keeps it away');
});

test('stapel harness: a test instance gets its own umgebung.env and a marker next to it; the guide only when asked', async (t) => {
  const { erststartUmwelt } = await import('../check/stack.mjs');
  const d = tmp(t);
  const e1 = erststartUmwelt(path.join(d, 'a'), { X: '1' });
  assert.equal(e1.CYPHERDJ_UMGEBUNG, path.join(d, 'a', 'umgebung.env'));
  assert.equal(e1.X, '1');
  assert.equal(brauchtFuehrung({ erststartDatei: erststartDateiFuer(e1.CYPHERDJ_UMGEBUNG), quellenHatMusik: false }), 'nein');
  const e2 = erststartUmwelt(path.join(d, 'b'), {}, true);
  assert.equal(brauchtFuehrung({ erststartDatei: erststartDateiFuer(e2.CYPHERDJ_UMGEBUNG), quellenHatMusik: false }), 'zeigen');
  const e3 = erststartUmwelt(path.join(d, 'c'), { CYPHERDJ_UMGEBUNG: path.join(d, 'eigen', 'u.env') });
  assert.equal(e3.CYPHERDJ_UMGEBUNG, path.join(d, 'eigen', 'u.env'));
  assert.ok(fs.existsSync(path.join(d, 'eigen', 'erststart.json')));
});

test('F3: the closing run gives the tools the instance environment of the page, the instance letter and the settings file', async () => {
  const envs = [];
  await sammle(fuehreAbschluss(async (cmd, env) => { envs.push(env); return { code: 0, aus: '' }; }, 'e',
    { djk: '/d/djk', umgebung: '/u/e.env', umwelt: { CYPHERDJ_KATALOG: '/dev/shm/cypherdj-e/bibliothek/katalog.sqlite', CYPHERDJ_HEIM: '/dev/shm/cypherdj-e/bibliothek/heimat' } }));
  assert.equal(envs.length, 2);
  for (const env of envs) {
    assert.equal(env.CYPHERDJ_INSTANZ, 'e');
    assert.equal(env.CYPHERDJ_KATALOG, '/dev/shm/cypherdj-e/bibliothek/katalog.sqlite');
    assert.equal(env.CYPHERDJ_HEIM, '/dev/shm/cypherdj-e/bibliothek/heimat');
    assert.equal(env.CYPHERDJ_UMGEBUNG, '/u/e.env');
  }
});

test('F3: the owner instance gets no instance letter', async () => {
  const envs = [];
  await sammle(fuehreAbschluss(async (cmd, env) => { envs.push(env); return { code: 0, aus: '' }; }, '', { djk: '/d', umgebung: '/u/e.env' }));
  assert.ok(envs.every((e) => !('CYPHERDJ_INSTANZ' in e)));
});

test('werkzeugUmwelt: page CYPHERDJ_* variables pass, others do not, the instance home wins over a page value', () => {
  const u = werkzeugUmwelt({ CYPHERDJ_BK_ORDNER: '/g', CYPHERDJ_HEIM: '/owner', PATH: '/bin', SECRET: 'x' }, { CYPHERDJ_HEIM: '/dev/shm/h', CYPHERDJ_KATALOG: '/k' });
  assert.deepEqual(u, { CYPHERDJ_HEIM: '/dev/shm/h', CYPHERDJ_KATALOG: '/k', CYPHERDJ_BK_ORDNER: '/g' });
  assert.deepEqual(werkzeugUmwelt({ CYPHERDJ_HEIM: '/owner', PATH: '/bin' }, undefined), { CYPHERDJ_HEIM: '/owner' });
});

test('F1: a test instance gets its home folder (0700, with the marker) when the guide shows; never the owner, never without the guide', async (t) => {
  const d = tmp(t), heim = path.join(d, 'shm', 'bibliothek', 'heimat');
  const bau = (o) => new ErststartDienst({ erststartDatei: path.join(d, 'erststart.json'), umgebung: '/x', djk: '/d', quellen: async () => ({ wurzeln: [] }), lauf: async () => ({ code: 0, aus: '' }), heim: () => '/h', ...o });
  await bau({ instanz: '', instanzHeim: heim }).pruefe();
  assert.ok(!fs.existsSync(heim), 'the owner instance creates nothing');
  await bau({ instanz: 'e', instanzHeim: null }).pruefe();
  assert.ok(!fs.existsSync(heim));
  await bau({ instanz: 'e', instanzHeim: heim }).pruefe();
  assert.equal(fs.statSync(heim).mode & 0o777, 0o700);
  assert.ok(fs.existsSync(path.join(heim, '.cypherdj-heim')));
  await bau({ instanz: 'e', instanzHeim: heim }).pruefe();   // again: nothing breaks
  markiere(path.join(d, 'erststart.json'));
  const heim2 = path.join(d, 'zwei');
  await bau({ instanz: 'e', instanzHeim: heim2 }).pruefe();
  assert.ok(!fs.existsSync(heim2), 'no guide, no folder');
});

test('F2: the home shown is resolved: instance home, else value, else vorgabe_anzeige', () => {
  assert.equal(heimAnzeige({ wert: null, vorgabe_anzeige: '/home/u/cypherdj' }, null), '/home/u/cypherdj');
  assert.equal(heimAnzeige({ wert: '/data/h', vorgabe_anzeige: '/home/u/cypherdj' }, null), '/data/h');
  assert.equal(heimAnzeige({ wert: null, vorgabe_anzeige: '/home/u/cypherdj' }, '/dev/shm/cypherdj-e/bibliothek/heimat'), '/dev/shm/cypherdj-e/bibliothek/heimat');
  assert.equal(heimAnzeige(undefined, null), '');
});
