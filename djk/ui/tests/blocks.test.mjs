// Settings plan task 15: building blocks service (resolver, cost, switching) and the /bausteine routes. A fake systemd stands in for the runner:
// nothing here calls systemctl or djk-baustein for real, and no studio port is touched.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { Router } from '../http/router.ts';
import { json, postAbgewiesen, quelleAusKopf } from '../http/transport.ts';
import { BausteinDienst, ladeBausteine, loeseUnitAuf } from '../einstellungen/blocks.ts';
import { bausteineBereich } from '../areas/einstellungen/blocks_routes.ts';

const HIER = path.dirname(fileURLToPath(import.meta.url));
const BAUSTEINE = ladeBausteine(path.resolve(HIER, '..', '..', 'config', 'bausteine.json'));

// a fake user manager: units = { name: { mem, cpu } } where mem/cpu are numbers or '[not set]'; cpu grows by cpuProSchlaf per sleep
function systemd(units, cpuProSchlaf = {}) {
  const s = { aufrufe: [], units, schlaefe: 0, baustein: [] };
  s.fuehreAus = async (cmd, env) => {
    s.aufrufe.push({ cmd, env });
    if (cmd[0] === 'systemctl' && cmd.includes('list-units')) {
      return { code: 0, aus: Object.keys(s.units).map((n) => `${n}.service loaded active running ${n}`).join('\n') + '\n' };
    }
    if (cmd[0] === 'systemctl' && cmd.includes('show')) {
      const n = cmd[cmd.length - 1].replace(/\.service$/, ''), u = s.units[n];
      if (!u) return { code: 0, aus: 'ActiveState=inactive\nMemoryCurrent=[not set]\nCPUUsageNSec=[not set]\n' };
      return { code: 0, aus: `ActiveState=active\nMemoryCurrent=${u.mem}\nCPUUsageNSec=${u.cpu}\n` };
    }
    if (cmd[0].endsWith('djk-baustein')) { s.baustein.push({ cmd, env }); return { code: s.baustein_code ?? 0, aus: s.baustein_aus ?? '' }; }
    throw new Error(`unexpected command ${cmd.join(' ')}`);
  };
  s.schlafe = async () => { s.schlaefe++; for (const [n, d] of Object.entries(cpuProSchlaf)) if (typeof s.units[n].cpu === 'number') s.units[n].cpu += d; };
  return s;
}
const dienst = (s, over = {}) => new BausteinDienst({ bausteine: BAUSTEINE, fuehreAus: s.fuehreAus, klingt: () => false, instanz: '', djk: '/x/djk', schlafe: s.schlafe, ...over });

test('resolver: the longest literal prefix wins', () => {
  const r = (n, i = '') => loeseUnitAuf(n, BAUSTEINE, i);
  assert.equal(r('cypherdj-erzeuger'), 'strudel');
  assert.equal(r('cypherdj-erzeuger3.service'), 'strudel');
  assert.equal(r('cypherdj-erzeuger-bk'), 'bk_stroeme');          // also matches the wide strudel pattern, bk is longer
  assert.equal(r('cypherdj-erzeuger-bk-b', 'b'), 'bk_stroeme');
  assert.equal(r('cypherdj-erzeuger2-c', 'c'), 'strudel');
  assert.equal(r('cypherdj-wirt-bass'), 'instrumente');
  assert.equal(r('cypherdj-wirt-arr1'), 'arr1');                   // arr1 beats the wide instrument pattern
  assert.equal(r('cypherdj-wirt-arr2-d', 'd'), 'arr2');
  assert.equal(r('cypherdj-wirt-gitarre-9'), 'instrumente');      // run-time host id, covered by a variable pattern
  assert.equal(r('cypherdj-pult.service'), 'pult');
  assert.equal(r('cypherdj-kern'), 'kern');
  assert.equal(r('cypherdj-vorbereitung-kind-ab12'), 'vorbereitung');
  assert.equal(r('cypherdj-cdj-lauf-7'), 'cdj_export');
  assert.equal(r('cypherdj-voellig-unbekannt'), null);             // the wide fest pattern cypherdj-[*][*] is no catch-all
  assert.equal(r('other.service'), null);
});

test('resolver: a unit belongs to the operating instance only', () => {
  assert.equal(loeseUnitAuf('cypherdj-erzeuger-b', BAUSTEINE, ''), null);     // the studio ignores the units of instance b
  assert.equal(loeseUnitAuf('cypherdj-erzeuger-b', BAUSTEINE, 'b'), 'strudel');
  assert.equal(loeseUnitAuf('cypherdj-erzeuger', BAUSTEINE, 'b'), null);      // instance b ignores the studio's units
  assert.equal(loeseUnitAuf('cypherdj-erzeuger-c', BAUSTEINE, 'b'), null);
  assert.equal(loeseUnitAuf('cypherdj-pult', BAUSTEINE, 'b'), null);
});

test('GET: per block state, ram and cpu over two seconds, sums', async () => {
  const s = systemd({
    'cypherdj-erzeuger': { mem: 100, cpu: 1_000_000_000 }, 'cypherdj-erzeuger2': { mem: 50, cpu: 0 },
    'cypherdj-kern': { mem: 1000, cpu: 5_000_000_000 }, 'cypherdj-erzeuger-b': { mem: 7777, cpu: 1 },
  }, { 'cypherdj-erzeuger': 200_000_000, 'cypherdj-erzeuger2': 100_000_000, 'cypherdj-kern': 1_000_000_000 });
  const r = await dienst(s).liste();
  const b = Object.fromEntries(r.bausteine.map((x) => [x.id, x]));
  assert.equal(r.bausteine.length, 19);
  assert.deepEqual([b.strudel.zustand, b.strudel.ram_bytes, b.strudel.cpu_prozent], ['an', 150, 15]);   // (0.2 + 0.1) s over 2 s = 15 %
  assert.deepEqual([b.kern.zustand, b.kern.ram_bytes, b.kern.cpu_prozent], ['an', 1000, 50]);
  assert.deepEqual([b.bk_stroeme.zustand, b.bk_stroeme.ram_bytes, b.bk_stroeme.cpu_prozent], ['aus', 0, 0]);
  assert.deepEqual([b.strudel.titel, b.strudel.art, b.instrumente.braucht, b.strudel.autostart], ['Strudel generators', 'schaltbar', ['strudel'], 'bausteine.autostart_strudel']);
  assert.equal(b.kern.autostart, null);
  assert.deepEqual(r.summe, { ram_bytes: 1150, cpu_prozent: 65 });
  assert.equal(s.schlaefe, 1);
  assert.ok(s.aufrufe.every((a) => a.cmd[0] === 'systemctl' && a.cmd.includes('--user')));
});

test('GET: accounting off shows no cpu or ram, never a made-up zero', async () => {
  const s = systemd({ 'cypherdj-erzeuger': { mem: '[not set]', cpu: '[not set]' }, 'cypherdj-kern': { mem: 1000, cpu: 5_000_000_000 } });
  const r = await dienst(s).liste();
  const b = Object.fromEntries(r.bausteine.map((x) => [x.id, x]));
  assert.deepEqual([b.strudel.zustand, b.strudel.ram_bytes, b.strudel.cpu_prozent], ['an', null, null]);
  assert.equal(r.summe.ram_bytes, 1000);     // the sum counts what is measured
  assert.equal(r.summe.cpu_prozent, 0);
});

test('GET: a failing list call is an error, not an empty list', async () => {
  const d = new BausteinDienst({ bausteine: BAUSTEINE, fuehreAus: async () => ({ code: 1, aus: 'Failed to connect to bus' }), klingt: () => false, instanz: '', djk: '/x', schlafe: async () => {} });
  await assert.rejects(d.liste(), (e) => e.grund === 'bausteine_nicht_lesbar');
});

async function stapel(t, s, over = {}) {
  const d = dienst(s, over);
  const router = new Router();
  let quelle = 'andreas', port = 0;
  const protokoll = [];
  router.melde(bausteineBereich({ log: (z) => protokoll.push(z), quelle: () => quelle }, d, { port: () => port }));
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
  return { ruf, protokoll };
}

test('routes: GET /bausteine answers the list and the sums', async (t) => {
  const s = systemd({ 'cypherdj-erzeuger': { mem: 10, cpu: 0 } });
  const x = await stapel(t, s);
  const r = await x.ruf('GET', '/bausteine');
  assert.equal(r.code, 200);
  assert.equal(r.j.bausteine.length, 19);
  assert.deepEqual(Object.keys(r.j.bausteine[0]).sort(), ['art', 'autostart', 'braucht', 'cpu_prozent', 'gesperrt', 'hilfe', 'id', 'ram_bytes', 'titel', 'zustand']);
  assert.deepEqual(r.j.summe, { ram_bytes: 10, cpu_prozent: 0 });
});

test('routes: switching runs djk-baustein with the own instance, always', async (t) => {
  const s = systemd({ 'cypherdj-erzeuger-b': { mem: 1, cpu: 0 } });
  const x = await stapel(t, s, { instanz: 'b' });
  const r = await x.ruf('POST', '/bausteine/bk_stroeme', { an: true });
  assert.deepEqual([r.code, r.j.ok, r.j.id, r.j.an], [200, true, 'bk_stroeme', true]);
  assert.equal(s.baustein.length, 1);
  assert.deepEqual(s.baustein[0].cmd, ['/x/djk/start/djk-baustein', '--instanz', 'b', 'bk_stroeme', 'an']);
  assert.equal(s.baustein[0].env.CYPHERDJ_INSTANZ, 'b');
  const r2 = await x.ruf('POST', '/bausteine/strudel', { an: false });
  assert.equal(r2.code, 200);
  assert.deepEqual(s.baustein[1].cmd, ['/x/djk/start/djk-baustein', '--instanz', 'b', 'strudel', 'aus']);
});

test('routes: the studio page passes the empty instance explicitly', async (t) => {
  const s = systemd({});
  const x = await stapel(t, s, { instanz: '' });
  await x.ruf('POST', '/bausteine/pult', { an: true });
  assert.deepEqual(s.baustein[0].cmd, ['/x/djk/start/djk-baustein', '--instanz', '', 'pult', 'an']);
});

test('routes: refusals unbekannt, nicht_schaltbar, ungueltig', async (t) => {
  const s = systemd({});
  const x = await stapel(t, s);
  let r = await x.ruf('POST', '/bausteine/gibt_es_nicht', { an: true });
  assert.deepEqual([r.code, r.j.grund, r.j.fehler], [404, 'unbekannt', 'unbekannt']);
  r = await x.ruf('POST', '/bausteine/kern', { an: false });
  assert.deepEqual([r.code, r.j.grund], [409, 'nicht_schaltbar']);
  r = await x.ruf('POST', '/bausteine/sendung', { an: true });
  assert.deepEqual([r.code, r.j.grund], [409, 'nicht_schaltbar']);
  r = await x.ruf('POST', '/bausteine/strudel', { an: 'ja' });
  assert.deepEqual([r.code, r.j.grund], [400, 'ungueltig']);
  assert.equal(s.baustein.length, 0);
});

test('routes: stopping is refused while music sounds, starting is not', async (t) => {
  const s = systemd({ 'cypherdj-erzeuger': { mem: 1, cpu: 0 } });
  let klingt = true;
  const x = await stapel(t, s, { klingt: () => klingt });
  let r = await x.ruf('POST', '/bausteine/strudel', { an: false });
  assert.deepEqual([r.code, r.j.grund], [409, 'musik_laeuft']);
  assert.match(r.j.text, /music is playing/);
  assert.equal(s.baustein.length, 0);
  r = await x.ruf('POST', '/bausteine/bk_stroeme', { an: true });
  assert.equal(r.code, 200);
  assert.equal(s.baustein.length, 1);
  klingt = false;
  r = await x.ruf('POST', '/bausteine/strudel', { an: false });
  assert.equal(r.code, 200);
});

test('routes: instrumente on without strudel is refused with braucht', async (t) => {
  const s = systemd({});
  const x = await stapel(t, s);
  const r = await x.ruf('POST', '/bausteine/instrumente', { an: true });
  assert.deepEqual([r.code, r.j.grund, r.j.detail], [409, 'braucht', 'strudel']);
  assert.match(r.j.text, /strudel/i);
  assert.equal(s.baustein.length, 0);
  s.units['cypherdj-erzeuger'] = { mem: 1, cpu: 0 };
  assert.equal((await x.ruf('POST', '/bausteine/instrumente', { an: true })).code, 200);
});

test('routes: strudel off is refused while instrumente runs', async (t) => {
  const s = systemd({ 'cypherdj-erzeuger': { mem: 1, cpu: 0 }, 'cypherdj-wirt-bass': { mem: 1, cpu: 0 } });
  const x = await stapel(t, s);
  let r = await x.ruf('POST', '/bausteine/strudel', { an: false });
  assert.deepEqual([r.code, r.j.grund, r.j.detail], [409, 'braucht', 'instrumente']);
  assert.match(r.j.text, /instrumente/);
  assert.equal(s.baustein.length, 0);
  delete s.units['cypherdj-wirt-bass'];
  r = await x.ruf('POST', '/bausteine/strudel', { an: false });
  assert.equal(r.code, 200);
});

test('routes: djk-baustein exit 2 is a refusal, exit 5 a failure; the text of the script is the detail', async (t) => {
  const s = systemd({});
  const x = await stapel(t, s);
  s.baustein_code = 2; s.baustein_aus = 'djk-baustein: refused\n';
  let r = await x.ruf('POST', '/bausteine/pult', { an: true });
  assert.deepEqual([r.code, r.j.grund, r.j.detail], [409, 'baustein_abgelehnt', 'djk-baustein: refused']);
  s.baustein_code = 5; s.baustein_aus = 'djk-baustein: pult did not start\n';
  r = await x.ruf('POST', '/bausteine/pult', { an: true });
  assert.deepEqual([r.code, r.j.grund, r.j.detail], [502, 'baustein_fehlgeschlagen', 'djk-baustein: pult did not start']);
});

test('routes: a POST from a foreign origin is refused before anything runs', async (t) => {
  const s = systemd({});
  const x = await stapel(t, s);
  const r = await x.ruf('POST', '/bausteine/pult', { an: true }, { origin: 'http://evil.example' });
  assert.equal(r.code, 403);
  assert.equal(s.baustein.length, 0);
});

test('two switches never overlap', async (t) => {
  const s = systemd({ 'cypherdj-erzeuger': { mem: 1, cpu: 0 } });
  let offen = 0, hoechst = 0;
  const alt = s.fuehreAus;
  s.fuehreAus = async (cmd, env) => {
    if (cmd[0].endsWith('djk-baustein')) { offen++; hoechst = Math.max(hoechst, offen); await new Promise((f) => setTimeout(f, 30)); offen--; }
    return alt(cmd, env);
  };
  const x = await stapel(t, s);
  await Promise.all([x.ruf('POST', '/bausteine/bk_stroeme', { an: true }), x.ruf('POST', '/bausteine/arr1', { an: true })]);
  assert.equal(hoechst, 1);
  assert.equal(s.baustein.length, 2);
});

test('a block without an instance pattern is locked on a test instance: listed as gesperrt, refused on switching', async (t) => {
  const s = systemd({});
  const x = await stapel(t, s, { instanz: 'b' });
  const r = await x.ruf('GET', '/bausteine');
  const g = Object.fromEntries(r.j.bausteine.map((b) => [b.id, b.gesperrt]));
  assert.match(g.pult, /main studio/);
  assert.equal(g.strudel, null);
  const p = await x.ruf('POST', '/bausteine/pult', { an: true });
  assert.deepEqual([p.code, p.j.grund], [409, 'nicht_schaltbar']);
  assert.equal(s.baustein.length, 0);
  const studio = await stapel(t, systemd({}), { instanz: '' });
  assert.equal((await studio.ruf('GET', '/bausteine')).j.bausteine.find((b) => b.id === 'pult').gesperrt, null);
});
