import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Bitrate, Sender } from '../sender.ts';
import { liesHoerer, parseStatsHoerer } from '../icecast.ts';
import { liesStand } from '../state.ts';
import { PROFIL_VORGABE } from '../profile.ts';
import { fakeIcecast } from './support/fake_icecast.mjs';
import { schwaerze } from './support/schwaerzen.mjs';

// Status of a live target: listeners from the Icecast admin `stats.xml` (admin account only), the measured bitrate over a window of sent bytes.
const HIER = path.dirname(fileURLToPath(import.meta.url));
const FALSCH = path.join(HIER, 'support', 'falscher_tap.mjs');
const QUELL = 'quell-geheim-4711';
const ADMIN = 'admin-geheim-0815';
const basic = (u, p) => `Basic ${Buffer.from(`${u}:${p}`).toString('base64')}`;
const GEHEIM = [QUELL, ADMIN, basic('source', QUELL).slice(6), basic('admin', ADMIN).slice(6)];

const warte = (ms) => new Promise((r) => setTimeout(r, ms));
async function bis(bedingung, text, ms = 15000) {
  const ende = Date.now() + ms;
  for (;;) {
    const v = bedingung();
    if (v) return v;
    if (Date.now() > ende) assert.fail(`timeout waiting for: ${text}`);
    await warte(20);
  }
}

/** The shape of an Icecast 2.4 `stats.xml` with the given mounts: `[mount, listeners]`. The title of the second mount carries markup characters. */
const statsXml = (mounts) => `<?xml version="1.0"?>
<icestats><admin>icemaster@localhost</admin><host>localhost</host><location>Earth</location><server_id>Icecast 2.4.4</server_id>
<server_start>Mon, 07 Dec 2026 10:00:00 +0000</server_start><clients>3</clients><listeners>${mounts.reduce((a, m) => a + m[1], 0)}</listeners>
${mounts.map(([mount, hoerer], i) => `<source mount="${mount.replace(/&/g, '&amp;')}"><listener_peak>9</listener_peak><listeners>${hoerer}</listeners>`
  + `<server_name>Studio</server_name>${i === 1 ? '<title>Caf&#233; &amp; Co&amp;#8211;</title>' : '<title>Titel</title>'}<audio_info>bitrate=128</audio_info>`
  + '</source>').join('\n')}
</icestats>`;

const ziel = (name, port, o = {}) => ({
  name, typ: 'icecast', host: '127.0.0.1', port, mount: `/${name}.mp3`, quell_benutzer: 'source', admin_benutzer: 'admin',
  tls: false, profil: { ...PROFIL_VORGABE, kbit: 128 }, ausgewaehlt: true, agent_darf_starten: false, ...o,
});

// ---- parse ----------------------------------------------------------------------------------------------------------------------------------------

test('parseStatsHoerer reads the listeners of the mount, not the server total and not another mount', () => {
  const xml = statsXml([['/andere.mp3', 4], ['/lokal.mp3', 1]]);
  assert.equal(parseStatsHoerer(xml, '/lokal.mp3'), 1);
  assert.equal(parseStatsHoerer(xml, '/andere.mp3'), 4);
});

test('parseStatsHoerer: zero listeners are zero, an unknown mount and damaged text are null', () => {
  assert.equal(parseStatsHoerer(statsXml([['/lokal.mp3', 0]]), '/lokal.mp3'), 0);
  assert.equal(parseStatsHoerer(statsXml([['/lokal.mp3', 2]]), '/fehlt.mp3'), null);
  assert.equal(parseStatsHoerer('', '/lokal.mp3'), null);
  assert.equal(parseStatsHoerer('<icestats></icestats>', '/lokal.mp3'), null);
  assert.equal(parseStatsHoerer('kein xml <source mount="/lokal.mp3">', '/lokal.mp3'), null);
  assert.equal(parseStatsHoerer('<source mount="/lokal.mp3"><listeners>viele</listeners></source>', '/lokal.mp3'), null);
  assert.equal(parseStatsHoerer('<source mount="/lokal.mp3"><listeners>-3</listeners></source>', '/lokal.mp3'), null);
});

test('parseStatsHoerer: a mount with markup characters and umlauts is found through its XML escapes', () => {
  const mount = '/Sendung & Gäste/live.mp3';
  assert.equal(parseStatsHoerer(statsXml([['/x.mp3', 1], [mount, 7]]), mount), 7);
  assert.equal(parseStatsHoerer('<source mount="/g&#228;ste.mp3"><listeners>2</listeners></source>', '/gäste.mp3'), 2);
  assert.equal(parseStatsHoerer('<source mount="/a&lt;b.mp3"><listeners>3</listeners></source>', '/a<b.mp3'), 3);
});

test('parseStatsHoerer: a title that looks like markup cannot fake the listener count', () => {
  const xml = '<source mount="/lokal.mp3"><title>x&lt;listeners&gt;99&lt;/listeners&gt;</title><listeners>2</listeners></source>';
  assert.equal(parseStatsHoerer(xml, '/lokal.mp3'), 2);
});

// ---- bitrate window -------------------------------------------------------------------------------------------------------------------------------

test('Bitrate: a steady stream reads its rate over the window, with a fake clock', () => {
  const b = new Bitrate(10000);
  b.beginne(0);
  for (let t = 100; t <= 10000; t += 100) b.zaehle(1600, t);          // 16000 bytes per second = 128 kbit/s
  assert.equal(b.kbitS(10000), 128);
});

test('Bitrate: older bytes leave the window, so a rate change shows within the window length', () => {
  const b = new Bitrate(10000);
  b.beginne(0);
  for (let t = 100; t <= 10000; t += 100) b.zaehle(1600, t);          // 128 kbit/s for 10 s
  for (let t = 10100; t <= 15000; t += 100) b.zaehle(800, t);         // then 64 kbit/s
  assert.equal(b.kbitS(15000), 96, 'half the window old, half new');
  for (let t = 15100; t <= 20000; t += 100) b.zaehle(800, t);
  assert.equal(b.kbitS(20000), 64);
});

test('Bitrate: before a second has passed there is no reading, then the elapsed time counts instead of the full window', () => {
  const b = new Bitrate(10000);
  b.beginne(1000);
  b.zaehle(1000, 1200);
  assert.equal(b.kbitS(1500), undefined);
  for (let t = 1300; t <= 4000; t += 100) b.zaehle(1600, t);
  const k = b.kbitS(4000);
  assert.ok(k !== undefined && k > 110 && k < 140, `reading after 3 s was ${k}`);   // 45800 bytes over 3 s (122), not over 10 s (37)
});

test('Bitrate: silence in the window reads 0, and beginne starts a clean window', () => {
  const b = new Bitrate(10000);
  b.beginne(0);
  b.zaehle(16000, 500);
  assert.equal(b.kbitS(12000), 0, 'the one chunk is past the window');
  b.beginne(12000);
  assert.equal(b.kbitS(12500), undefined);
  b.zaehle(1600, 13000);
  assert.ok(b.kbitS(14000) > 0);
});

// ---- listeners from a server ----------------------------------------------------------------------------------------------------------------------

/** `antwort(anfrage, n)`: `[status, text]` or 'kappe'. `f.stats` lists every stats call ({ konto, pfad }). */
async function fake(t, antwort) {
  const stats = [];
  const f = await fakeIcecast(t, {
    antwort: (v) => {
      if (!v.kopf.startsWith('GET ')) return 'HTTP/1.0 200 OK\r\n\r\n';
      const pfad = v.kopf.split(' ')[1];
      const auth = /^Authorization: (.*)$/mi.exec(v.kopf)?.[1] ?? '';
      const a = { konto: auth === basic('admin', ADMIN) ? 'admin' : auth === basic('source', QUELL) ? 'quelle' : 'fremd', pfad };
      if (!pfad.startsWith('/admin/stats.xml')) return 'HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok';
      stats.push(a);
      const r = antwort(a, stats.length);
      if (r === 'kappe') { v.socket.destroy(); return ''; }
      return `HTTP/1.1 ${r[0]} X\r\nContent-Length: ${Buffer.byteLength(r[1])}\r\nConnection: close\r\n\r\n${r[1]}`;
    },
  });
  f.stats = stats;
  return f;
}

test('liesHoerer: the listeners of the mount, with the admin account in a header and nothing secret in the path', async (t) => {
  const f = await fake(t, () => [200, statsXml([['/lokal.mp3', 5]])]);
  const z = ziel('lokal', f.port);
  assert.equal(await liesHoerer(z, { benutzer: 'admin', passwort: ADMIN }), 5);
  assert.deepEqual(f.stats, [{ konto: 'admin', pfad: '/admin/stats.xml' }]);
});

test('liesHoerer: a refusal, a damaged answer, a missing mount, a cut connection and a closed port are all null, never a throw', async (t) => {
  let n = 0;
  const f = await fake(t, () => {
    n += 1;
    return n === 1 ? [401, 'no'] : n === 2 ? [200, '<html>nope</html>'] : n === 3 ? [200, statsXml([['/andere.mp3', 2]])] : n === 4 ? 'kappe' : [500, 'x'];
  });
  const z = ziel('lokal', f.port);
  for (let i = 0; i < 5; i++) assert.equal(await liesHoerer(z, { benutzer: 'admin', passwort: ADMIN }, { zeitMs: 500 }), null, `call ${i + 1}`);
  f.schliesse();
  f.server.close();
  assert.equal(await liesHoerer(ziel('lokal', f.port), { benutzer: 'admin', passwort: ADMIN }, { zeitMs: 500 }), null);
});

// ---- the sender -----------------------------------------------------------------------------------------------------------------------------------

function baue(t, ziele, { geheim, statusMs = 150, fenster = 1500 } = {}) {
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'sendung-status-'));
  const dateien = { standDatei: path.join(ordner, 'shm', 'stand.json'), steuerDatei: path.join(ordner, 'shm', 'steuer.json'),
    titelDatei: path.join(ordner, 'shm', 'titel.json') };
  fs.mkdirSync(path.join(ordner, 'shm'), { recursive: true });
  const s = new Sender({
    ziele,
    geheim: geheim ?? ((k) => (k.art === 'quelle' ? QUELL : k.art === 'admin' ? ADMIN : null)),
    abgriff: { programm: process.execPath, args: [FALSCH] },
    ffmpeg: 'ffmpeg', ...dateien, takt: 60, statusMs, bitrateFensterMs: fenster,
  });
  const gesehen = [];
  let letzter = '';
  const timer = setInterval(() => {
    try {
      const text = fs.readFileSync(dateien.standDatei, 'utf8');
      if (text !== letzter) { letzter = text; gesehen.push(text); }
    } catch { /* not written yet */ }
  }, 20);
  t.after(async () => { clearInterval(timer); await s.stopp(); fs.rmSync(ordner, { recursive: true, force: true }); });
  const stand = () => liesStand(dateien.standDatei);
  const zustaende = (name) => [...new Set(gesehen.map((x) => JSON.parse(x).ziele[name]?.zustand))];
  const pruefeKeinGeheimnis = () => {
    for (const text of gesehen) for (const g of GEHEIM) assert.ok(!text.includes(g), `the state file holds a secret: ${schwaerze(text.slice(0, 200), GEHEIM)}`);
  };
  return { s, stand, gesehen, zustaende, pruefeKeinGeheimnis };
}

test('a live target shows the listeners of its mount and follows a change at the next poll', async (t) => {
  let hoerer = 1;
  const f = await fake(t, () => [200, statsXml([['/andere.mp3', 40], ['/lokal.mp3', hoerer]])]);
  const b = baue(t, [ziel('lokal', f.port)]);
  await b.s.start();
  await bis(() => b.stand()?.ziele.lokal?.hoerer === 1, 'one listener');
  hoerer = 3;
  await bis(() => b.stand().ziele.lokal.hoerer === 3, 'three listeners');
  assert.ok(f.stats.every((a) => a.konto === 'admin' && a.pfad === '/admin/stats.xml'), 'only the admin account asks, only for stats.xml');
  hoerer = 0;
  await bis(() => b.stand().ziele.lokal.hoerer === 0, 'zero listeners');
  b.pruefeKeinGeheimnis();
});

test('the measured bitrate follows the stream: about the profile bitrate once the window has filled', async (t) => {
  const f = await fake(t, () => [200, statsXml([['/lokal.mp3', 1]])]);
  const b = baue(t, [ziel('lokal', f.port)]);
  await b.s.start();
  await bis(() => b.stand()?.ziele.lokal?.zustand === 'live', 'live');
  await bis(() => typeof b.stand().ziele.lokal.kbit_s === 'number', 'a bitrate reading', 12000);
  await warte(3500);                                             // two windows of 1.5 s later
  const k = b.stand().ziele.lokal.kbit_s;
  assert.ok(k > 100 && k < 155, `128 kbit/s CBR measured as ${k}`);
});

test('without an admin password the listeners are not available (null) and no stats call goes out; the bitrate still shows', async (t) => {
  const f = await fake(t, () => [200, statsXml([['/lokal.mp3', 1]])]);
  const b = baue(t, [ziel('lokal', f.port)], { geheim: (k) => (k.art === 'quelle' ? QUELL : null) });
  await b.s.start();
  await bis(() => b.stand()?.ziele.lokal?.zustand === 'live', 'live');
  await bis(() => typeof b.stand().ziele.lokal.kbit_s === 'number', 'a bitrate reading', 12000);
  await warte(500);
  const z = b.stand().ziele.lokal;
  assert.ok('hoerer' in z && z.hoerer === null, `hoerer is null, not missing: ${JSON.stringify(z.hoerer)}`);
  assert.equal(f.stats.length, 0, 'no stats call without admin credentials');
  assert.equal(z.zustand, 'live');
});

test('a failing status call never changes the target state: refusal, damaged answer, cut connection, then it recovers', async (t) => {
  let weise = 'abgelehnt';
  const antworten = { abgelehnt: [401, 'no'], kaputt: [200, 'nicht xml'], kappe: 'kappe' };
  const f = await fake(t, () => antworten[weise] ?? [200, statsXml([['/lokal.mp3', 2]])]);
  const b = baue(t, [ziel('lokal', f.port)]);
  await b.s.start();
  await bis(() => f.stats.length >= 2, 'two refused calls');
  for (const w of ['kaputt', 'kappe']) {
    weise = w;
    const n = f.stats.length;
    await bis(() => f.stats.length >= n + 2, `calls with ${w}`);
    assert.equal(b.stand().ziele.lokal.zustand, 'live');
    assert.equal(b.stand().ziele.lokal.hoerer, null);
    assert.equal(b.stand().ziele.lokal.fehler, undefined);
  }
  weise = 'gut';
  await bis(() => b.stand().ziele.lokal.hoerer === 2, 'the listeners come back');
  assert.deepEqual(b.zustaende('lokal').filter((z) => z !== 'live' && z !== 'connecting'), [], 'the target never left live');
  b.pruefeKeinGeheimnis();
});

test('the poll rhythm is the option: with a long interval one call is made at the connect and no second one within a short time', async (t) => {
  const f = await fake(t, () => [200, statsXml([['/lokal.mp3', 1]])]);
  const b = baue(t, [ziel('lokal', f.port)], { statusMs: 60_000 });
  await b.s.start();
  await bis(() => b.stand()?.ziele.lokal?.hoerer === 1, 'the first reading');
  await warte(1000);
  assert.equal(f.stats.length, 1);
});

test('two targets on two servers each read their own listeners', async (t) => {
  const f1 = await fake(t, () => [200, statsXml([['/eins.mp3', 5]])]);
  const f2 = await fake(t, () => [200, statsXml([['/zwei.mp3', 9]])]);
  const b = baue(t, [ziel('eins', f1.port), ziel('zwei', f2.port)]);
  await b.s.start();
  await bis(() => b.stand()?.ziele.eins?.hoerer === 5 && b.stand()?.ziele.zwei?.hoerer === 9, 'both readings');
});

test('a target that is not live has no bitrate and no listeners in the state', async (t) => {
  const f = await fake(t, () => [200, statsXml([['/lokal.mp3', 1]])]);
  const b = baue(t, [ziel('lokal', f.port)]);
  await b.s.start();
  await bis(() => typeof b.stand()?.ziele.lokal?.kbit_s === 'number' && b.stand().ziele.lokal.hoerer === 1, 'readings');
  f.trenne();
  f.server.close();
  await bis(() => ['reconnecting', 'failed'].includes(b.stand().ziele.lokal.zustand), 'the target lost its connection');
  const z = b.stand().ziele.lokal;
  assert.equal(z.kbit_s, undefined);
  assert.equal(z.hoerer, undefined);
});
