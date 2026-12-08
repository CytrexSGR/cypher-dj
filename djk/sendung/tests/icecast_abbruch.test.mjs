import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { Sender } from '../sender.ts';
import { liesStand } from '../state.ts';
import { PROFIL_VORGABE } from '../profile.ts';
import { starteIcecast } from '../testserver/icecast.ts';
import { icecastOderSkip } from './support/icecast_noetig.mjs';
import { anteilBei } from './support/pcm.mjs';
import { tcpProxy } from './support/tcp_proxy.mjs';
import { FALSCH } from './support/sender_setup.mjs';

// Dropouts against a REAL Icecast: the server is stopped and started again on the same port mid-stream, and a source whose network path is lost
// silently keeps the mount occupied until the server's source timeout. Version printed first (decision 19 of the plan); compared by decoded content.
const RATE = 48000;
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
async function bis(bedingung, text, ms = 30000) {
  const ende = Date.now() + ms;
  for (;;) {
    const v = await bedingung();
    if (v) return v;
    if (Date.now() > ende) assert.fail(`timeout waiting for: ${text}`);
    await warte(25);
  }
}

/** A listener that decodes the mount continuously; `zweiKhzUm` is the wall time of the first 0.1 s window dominated by 2 kHz, `fenster` counts the windows. */
function hoereLaufend(port, mount) {
  const p = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-fflags', 'nobuffer', '-flags', 'low_delay', '-i', `http://127.0.0.1:${port}${mount}`,
    '-f', 'f32le', '-ac', '2', '-ar', String(RATE), 'pipe:1'], { stdio: ['ignore', 'pipe', 'pipe'] });
  const h = { fenster: 0, zweiKhzUm: 0, stopp: () => p.kill('SIGKILL') };
  const FENSTER = Math.round(0.1 * RATE) * 8;
  let rest = Buffer.alloc(0);
  p.stdout.on('data', (d) => {
    rest = Buffer.concat([rest, d]);
    while (rest.length >= FENSTER) {
      const w = rest.subarray(0, FENSTER);
      rest = rest.subarray(FENSTER);
      h.fenster += 1;
      if (h.zweiKhzUm === 0 && anteilBei(w, 2000, RATE) > 0.8) h.zweiKhzUm = Date.now();
    }
  });
  p.stderr.on('data', () => {});
  return h;
}

async function aufbau(t, cache, { ueberProxy = false, serverOpt = {}, tapArgs = [], senderOpt = {} } = {}) {
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'sendung-abbruch-'));
  const quell = crypto.randomBytes(12).toString('hex');
  const admin = crypto.randomBytes(12).toString('hex');
  let server = await starteIcecast({ cache, ordner: path.join(ordner, 'icecast'), quellPasswort: quell, adminPasswort: admin, ...serverOpt });
  const proxy = ueberProxy ? await tcpProxy(t, server.port) : null;
  const mount = '/abbruch.mp3';
  const ziel = {
    name: 'abbruch', typ: 'icecast', host: '127.0.0.1', port: proxy === null ? server.port : proxy.port, mount, quell_benutzer: 'source',
    admin_benutzer: 'admin', tls: false, profil: { ...PROFIL_VORGABE }, ausgewaehlt: true, agent_darf_starten: false,
  };
  const standDatei = path.join(ordner, 'shm', 'stand.json');
  const sender = new Sender({
    ziele: [ziel], geheim: (k) => (k.art === 'quelle' ? quell : null),
    abgriff: { programm: process.execPath, args: [FALSCH, '--hz', '1000', '--dbfs=-12', ...tapArgs] }, ffmpeg: 'ffmpeg',
    standDatei, steuerDatei: path.join(ordner, 'shm', 'steuer.json'), titelDatei: path.join(ordner, 'shm', 'titel.json'), takt: 100,
    rueckStufen: [0.3, 0.5, 0.5], zufall: () => 0.5, ...senderOpt,
  });
  const a = { ordner, quell, admin, proxy, mount, ziel, sender, standDatei, get server() { return server; }, set server(s) { server = s; } };
  t.after(async () => { await sender.stopp(); await a.server.stopp(); fs.rmSync(ordner, { recursive: true, force: true }); });
  await sender.start();
  await bis(() => liesStand(standDatei)?.ziele.abbruch?.zustand === 'live', 'live');
  a.stand = () => liesStand(standDatei).ziele.abbruch;
  return a;
}

test('Icecast stopped and started again on the same port: one counted dropout, resume without action, the new tone is heard within 2 s', async (t) => {
  const ic = await icecastOderSkip(t);
  if (ic === null) return;
  process.stderr.write(`# icecast ${ic.version}\n`);
  const marke = path.join(os.tmpdir(), `sendung-marke-${process.pid}-${Date.now()}`);
  t.after(() => fs.rmSync(marke, { force: true }));
  const a = await aufbau(t, ic.cache, { tapArgs: ['--hz2', '2000', '--hz2-datei', marke] });
  const port = a.server.port;
  assert.equal(a.stand().abbrueche, 0);
  await a.server.stopp();
  await bis(() => a.stand().zustand === 'reconnecting', 'reconnecting after the server went away');
  a.server = await starteIcecast({
    cache: ic.cache, ordner: path.join(a.ordner, 'icecast2'), quellPasswort: a.quell, adminPasswort: a.admin, port,
  });
  assert.equal(a.server.port, port, 'the server came back on the same port');
  await bis(() => a.stand().zustand === 'live', 'live again without any action');
  assert.equal(a.stand().abbrueche, 1, 'exactly one dropout counted');
  assert.equal(a.stand().abbruch_zeiten.length, 1);
  // A listener decodes the mount and reports the wall time at which a 2 kHz window first shows up. The burst at the connect holds older (1 kHz) audio and
  // arrives at once, so what counts is the time between switching the tap and hearing 2 kHz.
  const h = hoereLaufend(a.server.port, a.mount);
  t.after(() => h.stopp());
  await bis(() => h.fenster > 20, 'the listener decodes', 20000);
  const t1 = Date.now();
  fs.writeFileSync(marke, 'x');
  const t2 = await bis(() => h.zweiKhzUm, 'the marker tone shows up in the read-back', 10000);
  process.stderr.write(`# marker tone heard ${t2 - t1} ms after the switch\n`);
  assert.ok(t2 - t1 <= 2000, `the marker tone came ${t2 - t1} ms after the switch, expected within 2000 ms`);
});

test('a source whose path is lost silently keeps the mount occupied: 403 until the source timeout, then live again', async (t) => {
  const ic = await icecastOderSkip(t);
  if (ic === null) return;
  process.stderr.write(`# icecast ${ic.version}\n`);
  const a = await aufbau(t, ic.cache, { ueberProxy: true, senderOpt: { rueckStufen: [0.5, 1, 1, 1], mountBelegtMs: 60000 } });
  const t0 = Date.now();
  a.proxy.kappeClientSeite();
  await bis(() => a.stand().zustand === 'reconnecting', 'reconnecting after the client side was cut');
  await bis(() => a.stand().zustand === 'live', 'live again after the source timeout of the server', 40000);
  const dauer = Date.now() - t0;
  process.stderr.write(`# mount occupied for ${(dauer / 1000).toFixed(1)} s (source timeout of the test server: 10 s)\n`);
  assert.ok(dauer >= 5000, `live again after ${dauer} ms: the old source cannot have been gone earlier than its timeout`);
  assert.equal(a.stand().abbrueche, 1);
  assert.ok(a.proxy.verbindungen.length >= 3, `the sender needed more than one try through the proxy (${a.proxy.verbindungen.length} connections)`);
});
