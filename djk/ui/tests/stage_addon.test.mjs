// The optional add-on cypher-vision (areas/stage): GET /stage reads `cypher-vision status`, POST /stage/start, /stage/stop and
// /stage/show run it, for the page and for an agent.
// The command is a shell script in a temp PATH; the machine's own cypher-vision is never seen. Port 0 for the area tests, the test instance for the
// one test on the real page server. No core, no systemd.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Router } from '../http/router.ts';
import { json } from '../http/transport.ts';
import { stageArea, showArgs, STAGE_REPOSITORY } from '../areas/stage/area.ts';
import { HandSchluessel } from '../http/hand_key.ts';
import { Oberflaeche } from '../server.ts';
import { tmpOrdner } from './support/kit_build.mjs';
import { schreibeLeerenRing } from './support/ring.mjs';
import { K, belegeTestInstanz, serverInstanzSetzen, starteOberflaeche } from './support/instance.mjs';
import { registerElement, mitDokumentAsync } from './support/dom_mock.mjs';
import { baueStage } from '../public/einstellungen/stage.js';

const AGENT = { 'x-djk-quelle': 'cypher' };

/** A temp PATH and HOME; `fake(body)` writes the command there. Every call of the fake is one line in `calls`. */
function world(t) {
  const d = tmpOrdner(t, 'stage-');
  const bin = path.join(d, 'bin'), home = path.join(d, 'home'), log = path.join(d, 'calls');
  fs.mkdirSync(bin);
  fs.mkdirSync(path.join(home, '.local', 'bin'), { recursive: true });
  const write = (dir, body) => fs.writeFileSync(path.join(dir, 'cypher-vision'), `#!/bin/sh\necho "$@" >> "${log}"\n${body}\n`, { mode: 0o755 });
  return {
    d, bin, home, env: { PATH: bin, HOME: home },
    fake: (body) => write(bin, body),
    fakeInHome: (body) => write(path.join(home, '.local', 'bin'), body),
    calls: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : []),
  };
}
const NOTHING = { worlds: [], sets: [], show: null, views: [] };
const answer = (status) => `echo '${JSON.stringify(status)}'`;
/** A fake whose start and stop flip the state that status reports. */
const stateful = (w) => `
case "$1" in
  start) : > "${w.d}/on" ;;
  stop) /bin/rm -f "${w.d}/on" ;;
  status) if [ -f "${w.d}/on" ]; then ${answer({ version: '0.3.0', port: 8747, running: true, studio_connected: true })}; else ${answer({ version: '0.3.0', port: 8747, running: false, studio_connected: false })}; fi ;;
esac`;

async function stack(t, w, opt = {}) {
  const log = [];
  const router = new Router();
  router.melde(stageArea({ log: (z) => log.push(z) }, { port: () => 4711, env: () => w.env, repository: '', ...opt }));
  const server = http.createServer(async (q, a) => {
    const url = new URL(q.url ?? '/', 'http://127.0.0.1');
    const r = router.finde(q.method ?? '', url.pathname);
    if (!r) return json(a, 404, { fehler: 'keine_route' });
    await r.handler(q, a, url);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  t.after(() => server.close());
  const call = async (method, p, headers = {}, body = {}) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}${p}`, { method, headers: { 'content-type': 'application/json', ...headers }, ...(method === 'POST' ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}) });
    return { code: r.status, j: await r.json() };
  };
  return { log, router, get: (h) => call('GET', '/stage', h), post: (p, h, b) => call('POST', p, h, b) };
}

test('the repository constant is the public address of the add-on', () => {
  assert.equal(STAGE_REPOSITORY, 'https://github.com/CytrexSGR/cypher-vision');
});

test('no command: state absent, nothing is logged, start and stop are refused', async (t) => {
  const w = world(t), s = await stack(t, w);
  const r = await s.get();
  assert.deepEqual([r.code, r.j], [200, { state: 'absent', repository: null }]);
  for (const p of ['/stage/start', '/stage/stop']) {
    const x = await s.post(p);
    assert.deepEqual([x.code, x.j.grund], [409, 'stage_not_installed'], p);
  }
  assert.deepEqual(s.log.filter((z) => z.typ !== 'stage_refused'), [], 'a read without the add-on writes no log line');
});

test('an absent add-on names the repository once one is set', async (t) => {
  const s = await stack(t, world(t), { repository: 'https://example.org/cypher-vision' });
  assert.deepEqual((await s.get()).j, { state: 'absent', repository: 'https://example.org/cypher-vision' });
});

test('a command that is not executable does not count', async (t) => {
  const w = world(t), s = await stack(t, w);
  w.fake(answer({ running: false }));
  fs.chmodSync(path.join(w.bin, 'cypher-vision'), 0o644);
  assert.equal((await s.get()).j.state, 'absent');
});

test('installed and stopped, also when only ~/.local/bin has it', async (t) => {
  const w = world(t), s = await stack(t, w);
  w.fakeInHome(answer({ version: '0.3.0', port: 8747, running: false, studio_connected: false }));
  assert.deepEqual((await s.get()).j, { state: 'stopped', repository: null, version: '0.3.0', port: 8747, studio_connected: false, url: null, ...NOTHING });
  assert.deepEqual(w.calls(), ['status']);
});

test('running: the address to open is built from the port alone', async (t) => {
  const w = world(t), s = await stack(t, w);
  w.fake(answer({ version: '0.3.0', port: 8747, running: true, studio_connected: true, url: 'http://elsewhere.example/' }));
  assert.deepEqual((await s.get()).j, { state: 'running', repository: null, version: '0.3.0', port: 8747, studio_connected: true, url: 'http://127.0.0.1:8747/?stream=1', ...NOTHING });
});

test('an old version that answers only `running` still works; a bad port gives no address', async (t) => {
  const w = world(t), s = await stack(t, w);
  w.fake(answer({ running: true, port: '8747; rm -rf /' }));
  assert.deepEqual((await s.get()).j, { state: 'running', repository: null, version: null, port: null, studio_connected: null, url: null, ...NOTHING });
});

test('broken JSON, no `running` field and a failing status give state unreadable', async (t) => {
  const w = world(t), s = await stack(t, w);
  for (const body of ["echo 'not json {'", answer({ version: '0.1.0' }), 'echo null', 'exit 2', 'i=0; while [ $i -lt 9000 ]; do echo xxxxxxxxxxxxxxxx; i=$((i+1)); done']) {
    w.fake(body);
    const r = await s.get();
    assert.deepEqual([r.code, r.j], [200, { state: 'unreadable', repository: null }], body);
  }
});

test('a status that hangs is ended after the timeout', async (t) => {
  const w = world(t), s = await stack(t, w, { statusMs: 200 });
  w.fake('/bin/sleep 30');
  const from = Date.now();
  assert.equal((await s.get()).j.state, 'unreadable');
  assert.ok(Date.now() - from < 5000, `answered after ${Date.now() - from} ms`);
});

test('the human starts and stops it; start gets the address of this studio', async (t) => {
  const w = world(t), s = await stack(t, w);
  w.fake(stateful(w));
  const on = await s.post('/stage/start');
  assert.deepEqual([on.code, on.j.state, on.j.url], [200, 'running', 'http://127.0.0.1:8747/?stream=1']);
  const off = await s.post('/stage/stop');
  assert.deepEqual([off.code, off.j.state], [200, 'stopped']);
  assert.deepEqual(w.calls(), ['start --studio http://127.0.0.1:4711', 'status', 'stop', 'status']);
});

test('a start that leaves a child behind does not wait for that child', async (t) => {
  const w = world(t), s = await stack(t, w, { controlMs: 8000 });
  w.fake(`case "$1" in start) /bin/sleep 3 & ;; status) ${answer({ running: true, port: 8747 })} ;; esac`);
  const from = Date.now();
  assert.equal((await s.post('/stage/start')).code, 200);
  assert.ok(Date.now() - from < 2500, `answered after ${Date.now() - from} ms`);
});

test('a start that fails or does not return answers stage_command_failed', async (t) => {
  const w = world(t), s = await stack(t, w, { controlMs: 200 });
  for (const body of ['exit 1', '/bin/sleep 30']) {
    w.fake(body);
    const r = await s.post('/stage/start');
    assert.deepEqual([r.code, r.j.grund], [502, 'stage_command_failed'], body);
  }
});

test('an agent starts and stops it too', async (t) => {
  const w = world(t), s = await stack(t, w);
  w.fake(stateful(w));
  assert.equal((await s.get(AGENT)).j.state, 'stopped');
  assert.equal((await s.post('/stage/start', AGENT)).j.state, 'running');
  assert.equal((await s.post('/stage/stop', AGENT)).j.state, 'stopped');
});

const DIRECTED = { version: '0.2.0', port: 8747, running: true, studio_connected: true, worlds: ['insel', 'dach'], sets: ['club', 'flut'],
  show: { world: 'insel', set: 'club', title: 'First light', break: 32, drop: 64 }, views: [{ world: 'insel', set: 'club', built: 0.5, fps: 59.9, visible: true }] };

test('the state carries what was asked for and what the pages draw, field by field', async (t) => {
  const w = world(t), s = await stack(t, w);
  w.fake(answer(DIRECTED));
  const { worlds, sets, show, views } = (await s.get()).j;
  assert.deepEqual({ worlds, sets, show, views }, { worlds: DIRECTED.worlds, sets: DIRECTED.sets, show: DIRECTED.show, views: DIRECTED.views });
  w.fake(answer({ ...DIRECTED, worlds: 'x', sets: ['ok', '<b>', 7], show: { world: '../x', title: 'a\\nb' }, views: [null, { fps: 'fast', visible: 1 }] }));
  const odd = (await s.get()).j;
  assert.deepEqual([odd.worlds, odd.sets, odd.show, odd.views], [[], ['ok'], { world: null, set: null, title: 'a b', break: null, drop: null },
    [{ world: null, set: null, built: null, fps: null, visible: false }]]);
});

test('show hands the directions over, one argument each', async (t) => {
  const w = world(t), s = await stack(t, w);
  w.fake(`[ "$1" = status ] && ${answer(DIRECTED)}`);
  const r = await s.post('/stage/show', AGENT, { set: 'flut', title: "it's --help", drop: 96 });
  assert.deepEqual([r.code, r.j.state], [409, undefined], 'the fake answers show with 1, without a word');
  assert.match(r.j.text, /show failed/);
  w.fake(`case "$1" in status) ${answer(DIRECTED)} ;; esac`);
  const ok = await s.post('/stage/show', AGENT, { set: 'flut', title: "it's --help", drop: 96 });
  assert.deepEqual([ok.code, ok.j.state], [200, 'running']);
  assert.deepEqual(w.calls().slice(-3), ['status', "show --set=flut --title=it's --help --drop=96", 'status']);
});

test('show says why the stage refused, and asks nothing of a stage that cannot follow', async (t) => {
  const w = world(t), s = await stack(t, w);
  w.fake(`case "$1" in status) ${answer(DIRECTED)} ;; show) echo 'set is one of club, flut' >&2; exit 1 ;; esac`);
  const no = await s.post('/stage/show', {}, { set: 'moon' });
  assert.deepEqual([no.code, no.j.grund, no.j.text], [409, 'stage_refused', 'set is one of club, flut']);
  w.fake(answer({ ...DIRECTED, running: false }));
  assert.equal((await s.post('/stage/show', {}, { set: 'club' })).j.grund, 'stage_not_running');
  w.fake(answer({ running: true, port: 8747 }));
  assert.equal((await s.post('/stage/show', {}, { set: 'club' })).j.grund, 'stage_too_old');
  const before = w.calls().length;
  for (const body of [{}, { set: 'a b' }, { set: '--help' + 'x'.repeat(30) }, { title: 'x'.repeat(61) }, { title: 'a\nb' }, { drop: '9' }, { drop: 1.5 }, { break: 0 }, { port: 1 }]) {
    const x = await s.post('/stage/show', {}, body);
    assert.deepEqual([x.code, x.j.grund], [400, 'argument_ungueltig'], JSON.stringify(body));
  }
  assert.equal((await s.post('/stage/show', {}, 'no json')).j.grund, 'json');
  assert.equal(w.calls().length, before, 'the command is not run for a request that is refused here');
  assert.deepEqual(showArgs({ world: 'dach', break: 8 }), ['--world=dach', '--break=8']);
  assert.deepEqual(showArgs({ drop: 0 }), ['--drop=0'], 'takes an announced drop back');
});

test('on the page server: a read key is refused, a write key and the page start it', async (t) => {
  const w = world(t);
  w.fake(stateful(w));
  const alt = { PATH: process.env.PATH, HOME: process.env.HOME };
  t.after(() => Object.assign(process.env, alt));
  belegeTestInstanz();
  serverInstanzSetzen(t);
  const dir = (p) => tmpOrdner(t, p);
  const hand = dir('stage-hand-');
  const keys = new HandSchluessel(hand);
  const tokens = Object.fromEntries(['lesen', 'schreiben', 'zerstoerend'].map((l) => [l, keys.neu(l, l).token]));
  const ring = path.join(dir('stage-ring-'), 'huellen'); schreibeLeerenRing(ring);
  const o = new Oberflaeche({ port: 47300 + K, kernPort: 47100 + K, aboPort: 47150 + K, leitstandWs: 47200 + K, bestand: dir('stage-b-'), arbeitsbestand: dir('stage-ab-'),
    mutationen: [], loops: dir('stage-l-'), kits: dir('stage-k-'), welleCache: dir('stage-wc-'), musterOrdner: dir('stage-m-'), hotcueOrdner: dir('stage-hc-'),
    rasterOrdner: dir('stage-r-'), huellen: ring, hand: { ordner: hand, logOrdner: dir('stage-hlog-') }, wirtOrdner: dir('stage-w-'), sammlungen: dir('stage-s-'),
    musterBibliothek: dir('stage-mb-'), musterSets: dir('stage-ms-'), musterStarter: '', mediathek: path.join(dir('stage-med-'), 'none.sqlite'),
    katalog: path.join(dir('stage-kat-'), 'none.sqlite'), digitalout: path.join(dir('stage-do-'), 'none'), kernPruefmodus: true, log: () => {} });
  await starteOberflaeche(o);
  t.after(() => o.stoppe());
  Object.assign(process.env, w.env);
  const post = async (headers) => {
    const r = await fetch(`http://127.0.0.1:${47300 + K}/stage/start`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: '{}' });
    return { code: r.status, j: await r.json() };
  };
  const low = await post({ authorization: `Bearer ${tokens.lesen}` });
  assert.deepEqual([low.code, low.j.fehler], [403, 'stufe_zu_niedrig']);
  assert.deepEqual(w.calls(), []);
  for (const headers of [{ authorization: `Bearer ${tokens.schreiben}`, 'x-djk-werkzeug': 'stage', 'x-djk-aktion': 'start' }, {}]) {
    const r = await post(headers);
    assert.deepEqual([r.code, r.j.state], [200, 'running']);
  }
  assert.equal(w.calls()[0], `start --studio http://127.0.0.1:${47300 + K}`);
});

// ---- the section on the settings page -----------------------------------------------------------------------------------------------------

/** The section on the DOM stand-in; `answers` maps "METHOD path" to an answer. */
function section(answers) {
  const seen = [], bodies = [];
  const box = registerElement('div');
  const ask = async (method, p) => { seen.push(`${method} ${p}`); return answers[`${method} ${p}`] ?? { code: 0, j: null }; };
  const s = baueStage({ doc: { createElement: registerElement }, box, api: { get: (p) => ask('GET', p), post: (p, body) => { bodies.push(body); return ask('POST', p); } } });
  const all = () => box.alle();
  return { s, seen, bodies, box, selects: () => all().filter((e) => e.tag === 'select'), text: () => all().map((e) => e.textContent).join('\n'), buttons: () => all().filter((e) => e.tag === 'button'), links: () => all().filter((e) => e.tag === 'a') };
}
const ok = (j) => ({ code: 200, j });

test('section, not installed and not published: one sentence about it, how to install, no link, no button', () => mitDokumentAsync(async () => {
  const x = section({ 'GET /stage': ok({ state: 'absent', repository: null }) });
  await x.s.load();
  assert.match(x.text(), /visual stage/);
  assert.match(x.text(), /not published yet/);
  assert.match(x.text(), /install\.sh/);
  assert.match(x.text(), /downloads nothing/);
  assert.deepEqual([x.links().length, x.buttons().length], [0, 0]);
}));

test('section, not installed and published: the link to the repository', () => mitDokumentAsync(async () => {
  const x = section({ 'GET /stage': ok({ state: 'absent', repository: 'https://example.org/cypher-vision' }) });
  await x.s.load();
  assert.deepEqual(x.links().map((a) => a.href), ['https://example.org/cypher-vision']);
  assert.doesNotMatch(x.text(), /not published/);
}));

test('section, stopped: START asks the server and shows the answer; running: the link and STOP', () => mitDokumentAsync(async () => {
  const running = { state: 'running', repository: null, version: '0.3.0', port: 8747, studio_connected: true, url: 'http://127.0.0.1:8747/' };
  const x = section({ 'GET /stage': ok({ state: 'stopped', repository: null, version: '0.3.0' }), 'POST /stage/start': ok(running) });
  await x.s.load();
  assert.deepEqual(x.buttons().map((b) => b.textContent), ['START']);
  await x.buttons()[0].ev.click[0]();
  assert.deepEqual(x.seen, ['GET /stage', 'POST /stage/start']);
  assert.deepEqual(x.buttons().map((b) => b.textContent), ['STOP']);
  assert.deepEqual(x.links().map((a) => [a.textContent, a.href, a.target, a.rel]), [['Open the stage', 'http://127.0.0.1:8747/', '_blank', 'noopener']]);
}));

test('section, running with directions: what the windows show, a choice of world and set that is sent at once', () => mitDokumentAsync(async () => {
  const on = { ...DIRECTED, state: 'running', repository: null, url: 'http://127.0.0.1:8747/?stream=1' };
  const x = section({ 'GET /stage': ok({ ...on, views: [] }), 'POST /stage/show': ok(on) });
  await x.s.load();
  assert.match(x.text(), /No window shows it yet/);
  const names = () => x.selects().map((s) => s.name);
  assert.deepEqual(names(), ['stage-world', 'stage-set']);
  assert.match(x.text(), /Under water/);
  await x.selects()[1].ev.change[0]({ target: { value: 'flut' } });
  assert.deepEqual([x.seen.at(-1), x.bodies.at(-1)], ['POST /stage/show', { set: 'flut' }]);
  assert.match(x.text(), /One window shows it: Club, 60 pictures a second/);
  const away = section({ 'GET /stage': ok({ ...on, show: { ...on.show, world: 'dach', set: null } }) });
  await away.s.load();
  assert.deepEqual(away.selects().map((s) => s.name), ['stage-world'], 'the sets stand on the island only');
  const old = section({ 'GET /stage': ok({ ...on, sets: [], worlds: [], show: null, views: [] }) });
  await old.s.load();
  assert.equal(old.selects().length, 0);
}));

test('section: a refused start shows the text of the server and keeps the state', () => mitDokumentAsync(async () => {
  const x = section({ 'GET /stage': ok({ state: 'stopped', repository: null }), 'POST /stage/start': { code: 502, j: { ok: false, text: 'the command failed' } } });
  await x.s.load();
  await x.buttons()[0].ev.click[0]();
  assert.match(x.text(), /the command failed/);
  assert.deepEqual(x.buttons().map((b) => b.textContent), ['START']);
}));

test('section: nothing is read before it is opened; the page has it closed', () => {
  const x = section({});
  assert.deepEqual(x.seen, []);
  const html = fs.readFileSync(new URL('../public/einstellungen/index.html', import.meta.url), 'utf8');
  assert.match(html, /<details id="einst-stage" class="bereich">\s*<summary>Stage \(optional\)<\/summary>/);
  assert.doesNotMatch(html, /<details id="einst-stage"[^>]* open/);
});

test('the package suggests the add-on and does not depend on it', () => {
  const control = fs.readFileSync(new URL('../../../docs/veroeffentlichung/paket/debian/control.in', import.meta.url), 'utf8');
  assert.match(control, /^Suggests: cypher-vision$/m);
  assert.doesNotMatch(control, /^(Depends|Recommends):.*cypher-vision/m);
});
