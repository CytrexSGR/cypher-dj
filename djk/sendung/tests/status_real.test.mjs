import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Sender } from '../sender.ts';
import { liesStand } from '../state.ts';
import { PROFIL_VORGABE } from '../profile.ts';
import { starteIcecast } from '../testserver/icecast.ts';
import { icecastOderSkip } from './support/icecast_noetig.mjs';

// Task 16 against a real Icecast: the sender asks the admin stats for the listeners of its mount and counts the bitrate it really sends.
const HIER = path.dirname(fileURLToPath(import.meta.url));
const FALSCH = path.join(HIER, 'support', 'falscher_tap.mjs');

const warte = (ms) => new Promise((r) => setTimeout(r, ms));
async function bis(bedingung, text, ms = 20000) {
  const ende = Date.now() + ms;
  for (;;) {
    const v = await bedingung();
    if (v) return v;
    if (Date.now() > ende) assert.fail(`timeout waiting for: ${text}`);
    await warte(25);
  }
}

async function aufbau(t, cache, mitAdmin) {
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'sendung-status-echt-'));
  const quell = crypto.randomBytes(12).toString('hex');
  const admin = crypto.randomBytes(12).toString('hex');
  const server = await starteIcecast({ cache, ordner: path.join(ordner, 'icecast'), quellPasswort: quell, adminPasswort: admin });
  const ziel = {
    name: 'echt', typ: 'icecast', host: '127.0.0.1', port: server.port, mount: '/echt.mp3', quell_benutzer: 'source', admin_benutzer: 'admin',
    tls: false, profil: { ...PROFIL_VORGABE }, ausgewaehlt: true, agent_darf_starten: false,
  };
  const standDatei = path.join(ordner, 'shm', 'stand.json');
  const sender = new Sender({
    ziele: [ziel], geheim: (k) => (k.art === 'quelle' ? quell : mitAdmin && k.art === 'admin' ? admin : null),
    abgriff: { programm: process.execPath, args: [FALSCH, '--hz', '1000', '--dbfs=-12'] }, ffmpeg: 'ffmpeg',
    standDatei, steuerDatei: path.join(ordner, 'shm', 'steuer.json'), titelDatei: path.join(ordner, 'shm', 'titel.json'), takt: 100,
    statusMs: 300, bitrateFensterMs: 2000,
  });
  t.after(async () => { await sender.stopp(); await server.stopp(); fs.rmSync(ordner, { recursive: true, force: true }); });
  await sender.start();
  await bis(() => liesStand(standDatei)?.ziele.echt?.zustand === 'live', 'the target is live');
  return { server, standDatei, ziel: () => liesStand(standDatei).ziele.echt, geheim: [quell, admin] };
}

const hoere = (port) => {
  const p = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', `http://127.0.0.1:${port}/echt.mp3`, '-t', '60', '-f', 'null', '-'],
    { stdio: ['ignore', 'ignore', 'ignore'] });
  return { stopp: () => p.kill('SIGKILL') };
};

test('real Icecast: the listener count follows one listener coming and going, the bitrate is near the profile rate', async (t) => {
  const ic = await icecastOderSkip(t);
  if (ic === null) return;
  const a = await aufbau(t, ic.cache, true);
  await bis(() => a.ziel().hoerer === 0, 'zero listeners reported before anybody listens');
  const h = hoere(a.server.port);
  t.after(() => h.stopp());
  await bis(() => a.ziel().hoerer === 1, 'one listener reported while the link is open');
  // the first readings cover a window that started before the encoder ran full (CI 488 read 100.9 of 192): wait for a reading in the band
  const soll = PROFIL_VORGABE.kbit;
  await bis(() => { const k = a.ziel().kbit_s; return k > soll * 0.7 && k < soll * 1.3; }, `a bitrate near the profile ${soll} kbit/s`, 30000);
  h.stopp();
  await bis(() => a.ziel().hoerer === 0, 'zero listeners again after the listener left', 30000);
  assert.equal(a.ziel().zustand, 'live');
  const roh = fs.readFileSync(a.standDatei, 'utf8');
  for (const g of a.geheim) assert.ok(!roh.includes(g), 'the state file carries a secret');
});

test('real Icecast without an admin password: hoerer is null, the broadcast is live and the bitrate is still counted', async (t) => {
  const ic = await icecastOderSkip(t);
  if (ic === null) return;
  const a = await aufbau(t, ic.cache, false);
  await bis(() => a.ziel().kbit_s, 'a bitrate reading');
  assert.equal(a.ziel().hoerer, null);
  assert.equal(a.ziel().zustand, 'live');
});
