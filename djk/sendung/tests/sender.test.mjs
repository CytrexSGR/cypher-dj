import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Sender } from '../sender.ts';
import { liesStand } from '../state.ts';
import { PROFIL_VORGABE } from '../profile.ts';
import { ffmpegDa } from '../encoder.ts';
import { fakeIcecast } from './support/fake_icecast.mjs';
import { schwaerze } from './support/schwaerzen.mjs';

// Sender tests: fake tap (support/falscher_tap.mjs, real-time PCM), real ffmpeg, fake Icecast servers on loopback port 0.
// The state file is polled on the side; every text it ever held is checked for the secrets at the end of a test.
const HIER = path.dirname(fileURLToPath(import.meta.url));
const FALSCH = path.join(HIER, 'support', 'falscher_tap.mjs');
const PW = 'sekret-pw-4711';
const PW2 = 'zweites-geheimnis-0815';
const GEHEIM = [PW, PW2, Buffer.from(`source:${PW}`).toString('base64')];
const TAKT = 80;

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

const ziel = (name, port, o = {}) => ({
  name, typ: 'icecast', host: '127.0.0.1', port, mount: `/${name}.mp3`, quell_benutzer: 'source', admin_benutzer: 'admin',
  tls: false, profil: { ...PROFIL_VORGABE, kbit: 128 }, ausgewaehlt: true, agent_darf_starten: false, ...o,
});

/** A sender in a fresh temp folder with the fake tap; `beobachter` collects every text the state file held. */
function baue(t, ziele, { tapArgs = [], ffmpeg = 'ffmpeg', geheim, abgriffProgramm = process.execPath, abgriffArgs } = {}) {
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'sendung-sender-'));
  t.after(() => fs.rmSync(ordner, { recursive: true, force: true }));
  const dateien = { standDatei: path.join(ordner, 'shm', 'stand.json'), steuerDatei: path.join(ordner, 'shm', 'steuer.json'),
    titelDatei: path.join(ordner, 'shm', 'titel.json') };
  const s = new Sender({
    ziele,
    geheim: geheim ?? ((k) => (k.art === 'quelle' ? PW : null)),
    abgriff: { programm: abgriffProgramm, args: abgriffArgs ?? [FALSCH, ...tapArgs] },
    ffmpeg,
    ...dateien,
    takt: TAKT,
  });
  const gesehen = [];
  let letzterText = '';
  const timer = setInterval(() => {
    try {
      const text = fs.readFileSync(dateien.standDatei, 'utf8');
      if (text !== letzterText) { letzterText = text; gesehen.push(text); }
    } catch { /* not written yet */ }
  }, 25);
  const enden = [];
  s.on('ende', (g) => enden.push(g));
  t.after(async () => { clearInterval(timer); await s.stopp(); });
  const stand = () => liesStand(dateien.standDatei);
  const pruefeKeinGeheimnis = () => {
    for (const text of [...gesehen, (() => { try { return fs.readFileSync(dateien.standDatei, 'utf8'); } catch { return ''; } })()]) {
      for (const g of GEHEIM) assert.ok(!text.includes(g), `the state file holds a secret: ${schwaerze(text.slice(0, 200), GEHEIM)}`);
    }
  };
  return { s, ordner, ...dateien, gesehen, enden, stand, pruefeKeinGeheimnis };
}

const mp3Rahmen = (buf) => { for (let i = 0; i + 1 < buf.length; i++) if (buf[i] === 0xff && (buf[i + 1] & 0xe0) === 0xe0) return true; return false; };

test('ffmpeg is there (the tests below need the real encoder)', async () => {
  assert.equal(await ffmpegDa(), true);
});

test('one target: connecting, then live; the encoder output reaches the server as MP3; the state file never holds a password', async (t) => {
  const f = await fakeIcecast(t, { halten: true });
  const b = baue(t, [ziel('lokal', f.port)]);
  await b.s.start();
  await bis(() => b.stand()?.ziele.lokal?.zustand === 'connecting', 'state connecting');
  assert.equal(b.stand().laeuft, true);
  f.antworte();
  await bis(() => b.stand()?.ziele.lokal?.zustand === 'live', 'state live');
  const v = f.verbindungen[0];
  assert.match(v.kopf, /^PUT \/lokal\.mp3 HTTP\/1\.1\r\n/);
  assert.match(v.kopf, /Authorization: Basic /);
  await bis(() => v.body.length > 4000 && mp3Rahmen(v.body), 'MP3 bytes at the server');
  const st = b.stand();
  assert.equal(st.version, 1);
  assert.equal(st.ziele.lokal.abbrueche, 0);
  assert.ok(typeof st.ziele.lokal.seit === 'string');
  assert.deepEqual(st.encoder.map((e) => e.zustand), ['laeuft']);
  assert.equal(st.abgriff.zustand, 'liest');
  await b.s.stopp();
  assert.equal(b.stand().laeuft, false);
  assert.equal(b.stand().beendet, undefined);
  assert.deepEqual(b.enden, [null]);
  b.pruefeKeinGeheimnis();
});

test('the level meter follows the peak of the tap signal', async (t) => {
  const f = await fakeIcecast(t);
  const b = baue(t, [ziel('lokal', f.port)], { tapArgs: ['--dbfs=-12'] });
  await b.s.start();
  // the meter starts at its floor (-200 dBFS) until the first block of the tap arrives; under load that can be the first state read
  await bis(() => b.stand()?.pegel_db > -200, 'pegel_db shows the tap signal');
  const pegel = b.stand().pegel_db;
  assert.ok(pegel > -13 && pegel < -11, `peak ${pegel} dBFS`);
});

test('stopp_ziele in the control file stops that target only; the other keeps receiving on the same encoder', async (t) => {
  const fa = await fakeIcecast(t);
  const fb = await fakeIcecast(t);
  const b = baue(t, [ziel('a', fa.port), ziel('b', fb.port)]);
  await b.s.start();
  await bis(() => b.stand()?.ziele.a?.zustand === 'live' && b.stand()?.ziele.b?.zustand === 'live', 'both live');
  assert.equal(b.stand().encoder.length, 1, 'one encoder for the shared profile');
  fs.writeFileSync(b.steuerDatei, JSON.stringify({ stopp_ziele: ['a'] }));
  await bis(() => b.stand()?.ziele.a?.zustand === 'idle', 'a idle');
  await bis(() => fa.verbindungen[0].zu, 'the connection of a is closed');
  const vorher = fb.verbindungen[0].body.length;
  await bis(() => fb.verbindungen[0].body.length > vorher + 2000, 'b keeps receiving');
  assert.equal(b.stand().ziele.b.zustand, 'live');
  assert.equal(b.stand().laeuft, true);
  b.pruefeKeinGeheimnis();
});

test('a target refused with 401 is failed with its code while the second target stays live', async (t) => {
  const f401 = await fakeIcecast(t, { antwort: 'HTTP/1.0 401 Unauthorized\r\n\r\n' });
  const fok = await fakeIcecast(t);
  const b = baue(t, [ziel('schlecht', f401.port), ziel('gut', fok.port)]);
  await b.s.start();
  const st = await bis(() => {
    const s = b.stand();
    return s?.ziele.schlecht?.zustand === 'failed' && s.ziele.gut?.zustand === 'live' ? s : null;
  }, 'failed and live');
  assert.equal(st.ziele.schlecht.fehler.grund, 'quelle_anmeldung_abgelehnt');
  assert.equal(st.laeuft, true);
  assert.deepEqual(b.enden, []);
  b.pruefeKeinGeheimnis();
});

test('when every target failed the sender ends and says why', async (t) => {
  const f1 = await fakeIcecast(t, { antwort: 'HTTP/1.0 401 Unauthorized\r\n\r\n' });
  const f2 = await fakeIcecast(t, { antwort: 'HTTP/1.0 403 Forbidden\r\n\r\n' });
  const b = baue(t, [ziel('eins', f1.port), ziel('zwei', f2.port)]);
  await b.s.start();
  await bis(() => b.enden.length === 1, 'the sender ended');
  const st = b.stand();
  assert.equal(st.laeuft, false);
  assert.ok(['quelle_anmeldung_abgelehnt', 'quelle_mount_belegt'].includes(st.beendet.grund), st.beendet.grund);
  assert.equal(b.enden[0], st.beendet.grund);
  assert.equal(st.ziele.eins.fehler.grund, 'quelle_anmeldung_abgelehnt');
  assert.equal(st.ziele.zwei.fehler.grund, 'quelle_mount_belegt');
  assert.ok(Date.parse(st.beendet.um) > 0);
  b.pruefeKeinGeheimnis();
});

test('a server that drops a live connection counts the dropout; the target reconnects and the other target is not touched', async (t) => {
  const fa = await fakeIcecast(t);
  const fb = await fakeIcecast(t);
  const b = baue(t, [ziel('a', fa.port), ziel('b', fb.port)]);
  await b.s.start();
  await bis(() => b.stand()?.ziele.a?.zustand === 'live' && b.stand()?.ziele.b?.zustand === 'live', 'both live');
  fa.schliesse();
  const st = await bis(() => (b.stand()?.ziele.a?.abbrueche === 1 ? b.stand() : null), 'a counted the dropout');
  assert.equal(st.ziele.a.abbruch_zeiten.length, 1);
  assert.equal(st.ziele.b.zustand, 'live');
  assert.equal(st.ziele.b.abbrueche, 0);
  await bis(() => b.stand()?.ziele.a?.zustand === 'live' && fa.puts.length === 2, 'a is live again (the first backoff step is about one second)');
});

test('an encoder killed from outside ends the broadcast with sendung_encoder_abgebrochen and closes every client', async (t) => {
  const f1 = await fakeIcecast(t);
  const f2 = await fakeIcecast(t);
  // A wrapper that records its pid and then becomes ffmpeg: the test can kill exactly that process.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sendung-wrap-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const pidDatei = path.join(dir, 'pid');
  const wrap = path.join(dir, 'ffmpeg-wrap');
  fs.writeFileSync(wrap, `#!/bin/sh\necho $$ > '${pidDatei}'\nexec ffmpeg "$@"\n`, { mode: 0o755 });
  const b = baue(t, [ziel('eins', f1.port), ziel('zwei', f2.port)], { ffmpeg: wrap });
  await b.s.start();
  await bis(() => b.stand()?.ziele.eins?.zustand === 'live' && b.stand()?.ziele.zwei?.zustand === 'live', 'both live');
  process.kill(Number(fs.readFileSync(pidDatei, 'utf8').trim()), 'SIGKILL');
  await bis(() => b.enden.length === 1, 'the sender ended');
  const st = b.stand();
  assert.equal(st.laeuft, false);
  assert.equal(st.beendet.grund, 'sendung_encoder_abgebrochen');
  assert.equal(b.enden[0], 'sendung_encoder_abgebrochen');
  await bis(() => f1.verbindungen[0].zu && f2.verbindungen[0].zu, 'every client closed');
  assert.deepEqual(st.encoder.map((e) => e.zustand), ['ende']);
  b.pruefeKeinGeheimnis();
});

test('tap gaps and jumps are counted and noted without ending the broadcast', async (t) => {
  const f = await fakeIcecast(t);
  const b = baue(t, [ziel('lokal', f.port)], { tapArgs: ['--luecke-nach', '0.3', '--sprung-nach', '0.4'] });
  await b.s.start();
  const st = await bis(() => { const s = b.stand(); return s?.abgriff.luecken === 1 && s.abgriff.spruenge === 1 ? s : null; }, 'gap and jump counted');
  assert.equal(st.abgriff.hinweis.grund, 'abgriff_luecke');
  assert.equal(st.laeuft, true);
  assert.equal(st.ziele.lokal.zustand, 'live');
});

test('a tap that stalls shows as warte in the state and as liest again afterwards', async (t) => {
  const f = await fakeIcecast(t);
  const b = baue(t, [ziel('lokal', f.port)], { tapArgs: ['--warte-nach', '0.4', '--warte-fuer', '0.8'] });
  await b.s.start();
  await bis(() => b.stand()?.abgriff.zustand === 'warte', 'tap waiting');
  await bis(() => b.stand()?.abgriff.zustand === 'liest', 'tap reading again');
  assert.equal(b.stand().laeuft, true);
});

test('a tap that ends by itself ends the broadcast with sendung_studio_fehlt', async (t) => {
  const f = await fakeIcecast(t);
  const b = baue(t, [ziel('lokal', f.port)], { tapArgs: ['--ende-nach', '0.5', '--ende-code', '3'] });
  await b.s.start();
  await bis(() => b.enden.length === 1, 'the sender ended');
  assert.equal(b.stand().beendet.grund, 'sendung_studio_fehlt');
  assert.match(b.stand().beendet.detail, /3/);
  await bis(() => f.verbindungen[0].zu, 'the client is closed');
});

test('stopp() with a reason records it in beendet', async (t) => {
  const f = await fakeIcecast(t);
  const b = baue(t, [ziel('lokal', f.port)]);
  await b.s.start();
  await bis(() => b.stand()?.ziele.lokal?.zustand === 'live', 'live');
  await b.s.stopp('sendung_studio_fehlt');
  assert.equal(b.stand().beendet.grund, 'sendung_studio_fehlt');
  assert.deepEqual(b.enden, ['sendung_studio_fehlt']);
});

test('a stop request left in the control file by an earlier run does not stop the next run', async (t) => {
  const f = await fakeIcecast(t);
  const b = baue(t, [ziel('lokal', f.port)]);
  fs.mkdirSync(path.dirname(b.steuerDatei), { recursive: true });
  fs.writeFileSync(b.steuerDatei, JSON.stringify({ stopp: true }));
  await b.s.start();
  await bis(() => b.stand()?.ziele.lokal?.zustand === 'live', 'live');
  await warte(4 * TAKT);
  assert.equal(b.stand().laeuft, true);
  fs.writeFileSync(b.steuerDatei, JSON.stringify({ stopp: true }));
  await bis(() => b.enden.length === 1, 'stopped by the new request');
  assert.equal(b.stand().laeuft, false);
  assert.equal(b.stand().beendet, undefined);
});

// The checks that need no connection run before the tap, an encoder or a socket is started.
async function verweigert(t, ziele, opt, grund) {
  const marke = path.join(os.tmpdir(), `sendung-tap-marke-${process.pid}-${Math.random().toString(16).slice(2)}`);
  t.after(() => fs.rmSync(marke, { force: true }));
  const b = baue(t, ziele, { ...opt, abgriffProgramm: '/bin/sh', abgriffArgs: ['-c', `touch '${marke}'; sleep 5`] });
  await assert.rejects(b.s.start(), (e) => e.grund === grund);
  await warte(150);
  assert.equal(fs.existsSync(marke), false, 'the tap was started although the start was refused');
  assert.equal(b.stand()?.laeuft ?? false, false);
  return b;
}

test('a third distinct profile is refused before anything starts', async (t) => {
  const p = (o) => ({ ...PROFIL_VORGABE, ...o });
  await verweigert(t, [ziel('a', 1, { profil: p({ kbit: 96 }) }), ziel('b', 1, { profil: p({ kbit: 128 }) }), ziel('c', 1, { profil: p({ kbit: 192 }) })], {},
    'sendung_zu_viele_profile');
});

test('a missing source password is refused before anything starts', async (t) => {
  await verweigert(t, [ziel('a', 1)], { geheim: () => null }, 'ziel_passwort_fehlt');
});

test('a missing encoder program is refused before anything starts', async (t) => {
  await verweigert(t, [ziel('a', 1)], { ffmpeg: '/nonexistent/ffmpeg' }, 'sendung_encoder_fehlt');
});

test('no target at all is refused', async (t) => {
  await verweigert(t, [], {}, 'sendung_kein_ziel');
});
