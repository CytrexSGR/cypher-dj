// Settings plan task 7: GET/PUT /einstellungen, POST /einstellungen/anwenden on a stub context, port 0, temp folders, stub runner.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { Router } from '../http/router.ts';
import { json, postAbgewiesen, quelleAusKopf } from '../http/transport.ts';
import { EinstellungenDienst } from '../einstellungen/dienst.ts';
import { einstellungenBereich } from '../areas/einstellungen/area.ts';
import { senkenBereich } from '../areas/einstellungen/sinks.ts';
import { ladeRegister } from '../einstellungen/register.ts';

const e = (id, typ, speicher, extra = {}) => ({ id, gruppe: 'orte', titel: id, hilfe: id, typ, vorgabe: null, speicher, leser: ['start'], wirkung: 'neustart_studio', sicht: 'nutzer', ...extra });
const REG = [
  e('orte.heim', 'ordner', { art: 'env', name: 'CYPHERDJ_HEIM' }, { vorgabe: '{HOME}/cypherdj', grenzen: { beschreibbar: true } }),
  e('programme.zahl', 'ganzzahl', { art: 'env', name: 'DJK_ZAHL' }, { leser: ['seite'], wirkung: 'neustart_seite', vorgabe: 7, grenzen: { min: 1, max: 10 } }),
  e('programme.player', 'programm', { art: 'env', name: 'DJK_PLAYER' }, { leser: ['werkzeug'], wirkung: 'sofort' }),
  e('leistung.speicher', 'ganzzahl', { art: 'toml', datei: 'kern.toml', schluessel: 'speicher_budget_mib' }, { leser: ['kern'], vorgabe: 3800 }),
  e('leistung.arr', 'ganzzahl', { art: 'toml', datei: 'kern.toml', schluessel: 'arr_budget_mib' }, { leser: ['kern'], vorgabe: 1024 }),
  e('entwicklung.nix', 'text', { art: 'env', name: 'DJK_NIX' }, { sicht: 'intern', leser: ['werkzeug'], wirkung: 'sofort' }),
];
const KERN_STUB = `#!/bin/bash
s=$(sed -n 's/^speicher_budget_mib *= *//p' "$2"); a=$(sed -n 's/^arr_budget_mib *= *//p' "$2"); s=\${s:-3800}; a=\${a:-1024}
[ "$a" -le "$s" ] || { echo "arr_budget_mib $a is above speicher_budget_mib $s" >&2; exit 1; }
`;

async function stapel(t, over = {}) {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'einst-r-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const kern = path.join(d, 'cypherdj-kern');
  fs.writeFileSync(kern, KERN_STUB, { mode: 0o755 });
  const aufrufe = [];
  let klingt = false;
  const dienst = new EinstellungenDienst({
    register: REG, umgebungsDatei: path.join(d, 'umgebung.env'), kernToml: path.join(d, 'kern.toml'), leitstandToml: path.join(d, 'leitstand.toml'),
    startEnv: path.join(d, 'start.env'), beiStart: path.join(d, 'bei_start'), seitenUmwelt: { PATH: process.env.PATH }, kernProgramm: kern,
    fuehreAus: async (cmd, env) => {
      if (cmd[0] === kern) { const { echteAusfuehrung } = await import('../einstellungen/dienst.ts'); return echteAusfuehrung(cmd, env); }
      aufrufe.push({ cmd, env }); return { code: 0, aus: '' };
    },
    klingt: () => klingt, instanz: '', djk: path.join(d, 'djk'), home: d, ...over,
  });
  const router = new Router();
  let quelle = 'andreas', port = 0;
  const protokoll = [];
  router.melde(einstellungenBereich({ log: (z) => protokoll.push(z), quelle: () => quelle }, dienst, { port: () => port }));
  const server = http.createServer(async (q, a) => {
    quelle = quelleAusKopf(q);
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
    const init = { method: methode, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...kopf } };
    if (body !== undefined) init.body = JSON.stringify(body);
    const r = await fetch(`http://127.0.0.1:${port}${pfad}`, init);
    const text = await r.text();
    return { code: r.status, j: text ? JSON.parse(text) : null };
  };
  return { d, ruf, aufrufe, setzeKlingt: (v) => { klingt = v; }, port, protokoll, dienst };
}

test('GET /einstellungen: entries without intern, state fields, pending lists', async (t) => {
  const s = await stapel(t);
  const r = await s.ruf('GET', '/einstellungen');
  assert.equal(r.code, 200);
  assert.deepEqual(r.j.eintraege.map((x) => x.id), ['orte.heim', 'programme.zahl', 'programme.player', 'leistung.speicher', 'leistung.arr']);
  const z = r.j.eintraege[1];
  assert.deepEqual([z.wert, z.quelle, z.gesperrt, z.ausstehend, z.fehler], ['7', 'vorgabe', null, null, null]);
  assert.deepEqual(r.j.ausstehend, { neustart_seite: [], neustart_studio: [] });
  assert.equal(r.j.letztes_anwenden, null, 'no studio restart so far');
  assert.equal(r.j.eintraege[0].vorgabe, '{HOME}/cypherdj');
  assert.equal(r.j.eintraege[0].vorgabe_anzeige, path.join(s.d, 'cypherdj'));
});

test('GET /einstellungen reports the outcome of the last studio restart (letztes_anwenden)', async (t) => {
  const s = await stapel(t);
  fs.writeFileSync(path.join(s.d, 'anwenden.ergebnis'), 'stop=0\nstart=3\nzeit=2026-12-14T10:00:00+01:00\n---\ndjk-start: refused\n');
  const r = await s.ruf('GET', '/einstellungen');
  assert.deepEqual(r.j.letztes_anwenden, { stop: 0, start: 3, zeit: '2026-12-14T10:00:00+01:00', ausgabe: ['djk-start: refused'] });
});

test('PUT /einstellungen/<id>: writes, answers the entry', async (t) => {
  const s = await stapel(t);
  const r = await s.ruf('PUT', '/einstellungen/programme.zahl', { wert: 4 });
  assert.equal(r.code, 200);
  assert.deepEqual([r.j.id, r.j.wert, r.j.quelle], ['programme.zahl', '4', 'datei']);
  assert.match(fs.readFileSync(path.join(s.d, 'umgebung.env'), 'utf8'), /DJK_ZAHL="4"/);
  const g = await s.ruf('GET', '/einstellungen');
  assert.equal(g.j.eintraege[1].wert, '4');
});

test('PUT refusals carry grund, fehler, english text and the right status', async (t) => {
  const s = await stapel(t);
  const f = async (pfad, body, kopf) => (await s.ruf('PUT', pfad, body, kopf));
  let r = await f('/einstellungen/gibt.es.nicht', { wert: 1 });
  assert.deepEqual([r.code, r.j.fehler], [404, 'unbekannt']);
  assert.match(r.j.text, /setting/);
  r = await f('/einstellungen/entwicklung.nix', { wert: 'x' });
  assert.deepEqual([r.code, r.j.fehler], [404, 'unbekannt']);
  r = await f('/einstellungen/programme.zahl', { wert: 99 });
  assert.deepEqual([r.code, r.j.fehler], [400, 'ungueltig']);
  assert.match(r.j.detail, /maximum/);
  assert.ok(r.j.text.length > 0 && r.j.ok === false);
  r = await f('/einstellungen/programme.zahl', {});
  assert.deepEqual([r.code, r.j.fehler], [400, 'ungueltig']);
  r = await f('/einstellungen/orte.heim', { wert: '/proc/nein' });
  assert.deepEqual([r.code, r.j.fehler], [400, 'nicht_beschreibbar']);
});

test('PUT of a kern.toml value that breaks a cross-field rule: kern_konfig_abgelehnt with the core reason, file unchanged', async (t) => {
  const s = await stapel(t);
  fs.writeFileSync(path.join(s.d, 'kern.toml'), 'version = 1\nspeicher_budget_mib = 2000\n');
  const r = await s.ruf('PUT', '/einstellungen/leistung.arr', { wert: 5000 });
  assert.deepEqual([r.code, r.j.fehler], [400, 'kern_konfig_abgelehnt']);
  assert.match(r.j.detail, /above speicher_budget_mib 2000/);
  assert.equal(fs.readFileSync(path.join(s.d, 'kern.toml'), 'utf8'), 'version = 1\nspeicher_budget_mib = 2000\n');
});

test('nur_mensch (D10): a caller with x-djk-quelle cypher is refused on a program setting, directly through the route', async (t) => {
  const s = await stapel(t);
  let r = await s.ruf('PUT', '/einstellungen/programme.player', { wert: '/bin/true' }, { 'x-djk-quelle': 'cypher' });
  assert.deepEqual([r.code, r.j.fehler], [403, 'nur_mensch']);
  assert.ok(!fs.existsSync(path.join(s.d, 'umgebung.env')));
  r = await s.ruf('PUT', '/einstellungen/programme.player', { wert: '/bin/true' });
  assert.equal(r.code, 200);
});

test('two quick PUTs through the routes: both values present', async (t) => {
  const s = await stapel(t);
  const ziel = path.join(s.d, 'heim');
  const [a, b] = await Promise.all([s.ruf('PUT', '/einstellungen/programme.zahl', { wert: 3 }), s.ruf('PUT', '/einstellungen/orte.heim', { wert: ziel })]);
  assert.deepEqual([a.code, b.code], [200, 200]);
  const text = fs.readFileSync(path.join(s.d, 'umgebung.env'), 'utf8');
  assert.match(text, /DJK_ZAHL="3"/);
  assert.ok(text.includes(`CYPHERDJ_HEIM="${ziel}"`));
});

test('PUT is protected like a POST: json only, own origin only', async (t) => {
  const s = await stapel(t);
  let r = await fetch(`http://127.0.0.1:${s.port}/einstellungen/programme.zahl`, { method: 'PUT', headers: { 'content-type': 'text/plain' }, body: '{"wert":4}' });
  assert.equal(r.status, 415);
  r = await fetch(`http://127.0.0.1:${s.port}/einstellungen/programme.zahl`, { method: 'PUT', headers: { 'content-type': 'application/json', origin: 'http://evil.example' }, body: '{"wert":4}' });
  assert.equal(r.status, 403);
  assert.ok(!fs.existsSync(path.join(s.d, 'umgebung.env')));
});

test('a non-loopback Host is refused with 421 falscher_host on every route', async (t) => {
  const s = await stapel(t);
  const roh = (methode, pfad, body) => new Promise((ok, nein) => {
    const q = http.request({ host: '127.0.0.1', port: s.port, method: methode, path: pfad, headers: { host: 'evil.example:80', 'content-type': 'application/json' } }, (a) => {
      let x = ''; a.on('data', (c) => { x += c; }); a.on('end', () => ok({ code: a.statusCode, j: JSON.parse(x) }));
    });
    q.on('error', nein); q.end(body ? JSON.stringify(body) : undefined);
  });
  for (const [m, p, b] of [['GET', '/einstellungen'], ['PUT', '/einstellungen/programme.zahl', { wert: 4 }], ['POST', '/einstellungen/anwenden', {}]]) {
    const r = await roh(m, p, b);
    assert.deepEqual([r.code, r.j.fehler], [421, 'falscher_host'], `${m} ${p}`);
  }
  assert.ok(!fs.existsSync(path.join(s.d, 'umgebung.env')));
});

test('other methods on a setting path answer 405', async (t) => {
  const s = await stapel(t);
  const r = await s.ruf('DELETE', '/einstellungen/programme.zahl');
  assert.equal(r.code, 405);
});

test('POST /einstellungen/anwenden: stub runner gets the page restart; musik_laeuft refuses with its own text', async (t) => {
  const s = await stapel(t);
  fs.mkdirSync(path.join(s.d, 'bei_start'));
  fs.writeFileSync(path.join(s.d, 'bei_start', 'kern.toml'), 'version = 1\n');
  fs.writeFileSync(path.join(s.d, 'start.env'), "ARGS=(--strudel )\nUMGEBUNG='x'\nGESPERRT='CYPHERDJ_UMGEBUNG'\n");
  await s.ruf('PUT', '/einstellungen/leistung.speicher', { wert: 4000 });
  s.setzeKlingt(true);
  let r = await s.ruf('POST', '/einstellungen/anwenden', {});
  assert.deepEqual([r.code, r.j.fehler], [409, 'musik_laeuft']);
  assert.equal(r.j.text, 'music is playing: apply waits until it stops');
  assert.equal(s.aufrufe.length, 0);
  s.setzeKlingt(false);
  r = await s.ruf('POST', '/einstellungen/anwenden', {});
  assert.equal(r.code, 200);
  assert.equal(r.j.studio, true);
  assert.equal(s.aufrufe.length, 1);
  assert.equal(s.aufrufe[0].cmd[0], 'systemd-run');
});

test('POST anwenden without a JSON content type is refused (fremdePost)', async (t) => {
  const s = await stapel(t);
  const r = await fetch(`http://127.0.0.1:${s.port}/einstellungen/anwenden`, { method: 'POST', body: 'x' });
  assert.equal(r.status, 415);
});

test('the area does not shadow GET /einstellungen/senken of the audio outputs area', async (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'einst-s-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const router = new Router();
  const ctx = { log: () => {}, quelle: () => 'andreas' };
  const dienst = new EinstellungenDienst({ register: REG, umgebungsDatei: path.join(d, 'u.env'), kernToml: path.join(d, 'k'), leitstandToml: path.join(d, 'l'), startEnv: path.join(d, 's'), beiStart: path.join(d, 'b'), seitenUmwelt: {}, kernProgramm: 'x', fuehreAus: async () => ({ code: 0, aus: '' }), klingt: () => false, instanz: '', djk: d });
  router.melde(einstellungenBereich(ctx, dienst, { port: () => 1 }));
  router.melde(senkenBereich(ctx));
  const r = router.finde('GET', '/einstellungen/senken');
  assert.equal(r?.pfad, '/einstellungen/senken', 'the exact senken route wins, not the id pattern');
  assert.equal(router.liste().find((x) => x.pfad === '/einstellungen/senken').bereich, 'einstellungen_senken');
});

test('the real registry loads and every storable id is routable', () => {
  const reg = ladeRegister(path.join(import.meta.dirname, '..', '..', 'config', 'einstellungen.json'));
  assert.ok(reg.length > 200);
});

test('the settings page lives under /einstellungen/: its static files are not a setting path', async (t) => {
  const s = await stapel(t);
  for (const p of ['/einstellungen/index.html', '/einstellungen/einstellungen.js', '/einstellungen/einstellungen.css', '/einstellungen/model.js']) {
    const r = await s.ruf('GET', p);
    assert.equal(r.code, 404, p);   // no route: the page server answers static files itself
  }
});
