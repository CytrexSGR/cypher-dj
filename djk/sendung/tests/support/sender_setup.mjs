// Shared setup of the stage 2 sender tests: a sender in a fresh temp folder with the fake tap, a poll of the state file that records every state a
// target was seen in, and the secret check at the end. Timings of the reconnect logic are short so a test does not wait for the real backoff.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Sender } from '../../sender.ts';
import { liesStand } from '../../state.ts';
import { PROFIL_VORGABE } from '../../profile.ts';
import { schwaerze } from './schwaerzen.mjs';

export const FALSCH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'falscher_tap.mjs');
export const PW = 'sekret-pw-4711';
export const ADMIN_PW = 'admin-sekret-0815';
export const GEHEIM = [
  PW, ADMIN_PW, Buffer.from(`source:${PW}`).toString('base64'), Buffer.from(`admin:${ADMIN_PW}`).toString('base64'),
];
export const TAKT = 60;

export const warte = (ms) => new Promise((r) => setTimeout(r, ms));
export async function bis(bedingung, text, ms = 15000) {
  const ende = Date.now() + ms;
  for (;;) {
    const v = await bedingung();
    if (v) return v;
    if (Date.now() > ende) assert.fail(`timeout waiting for: ${text}`);
    await warte(15);
  }
}

export const ziel = (name, port, o = {}) => ({
  name, typ: 'icecast', host: '127.0.0.1', port, mount: `/${name}.mp3`, quell_benutzer: 'source', admin_benutzer: 'admin',
  tls: false, profil: { ...PROFIL_VORGABE, kbit: 128 }, ausgewaehlt: true, agent_darf_starten: false, ...o,
});

/**
 * `tapArgs`: arguments of the fake tap. `opt`: extra `SenderOptionen` (timings). The returned `zustaende(name)` lists every state the target was seen in
 * (consecutive duplicates removed), so a test can say "never failed on the way".
 */
export function baue(t, ziele, { tapArgs = [], opt = {}, geheim, abgriffProgramm = process.execPath, abgriffArgs, ordner: vorgabe } = {}) {
  const ordner = vorgabe ?? fs.mkdtempSync(path.join(os.tmpdir(), 'sendung-wieder-'));
  if (vorgabe === undefined) t.after(() => fs.rmSync(ordner, { recursive: true, force: true }));
  const dateien = {
    standDatei: path.join(ordner, 'shm', 'stand.json'), steuerDatei: path.join(ordner, 'shm', 'steuer.json'),
    titelDatei: path.join(ordner, 'shm', 'titel.json'),
  };
  const s = new Sender({
    ziele,
    geheim: geheim ?? ((k) => (k.art === 'quelle' ? PW : k.art === 'admin' ? ADMIN_PW : null)),
    abgriff: { programm: abgriffProgramm, args: abgriffArgs ?? [FALSCH, ...tapArgs] },
    ffmpeg: 'ffmpeg',
    ...dateien,
    takt: TAKT,
    ...opt,
  });
  const gesehen = [];
  const folge = new Map();
  let letzterText = '';
  const lies = () => {
    try {
      const text = fs.readFileSync(dateien.standDatei, 'utf8');
      if (text === letzterText) return;
      letzterText = text;
      gesehen.push(text);
    } catch { /* not written yet */ }
  };
  // The path of every target comes from the sender's own `stand` events (every state it wrote), so a short state cannot slip between two polls.
  s.on('stand', (st) => {
    for (const [name, z] of Object.entries(st.ziele)) {
      const l = folge.get(name) ?? [];
      if (l[l.length - 1] !== z.zustand) l.push(z.zustand);
      folge.set(name, l);
    }
  });
  const timer = setInterval(lies, 10);
  const enden = [];
  s.on('ende', (g) => enden.push(g));
  t.after(async () => { clearInterval(timer); await s.stopp(); });
  const stand = () => liesStand(dateien.standDatei);
  const pruefeKeinGeheimnis = () => {
    lies();
    for (const text of gesehen) {
      for (const g of GEHEIM) assert.ok(!text.includes(g), `the state file holds a secret: ${schwaerze(text.slice(0, 200), GEHEIM)}`);
    }
  };
  return { s, ordner, ...dateien, gesehen, enden, stand, zustaende: (name) => [...(folge.get(name) ?? [])], pruefeKeinGeheimnis };
}

/** A fast backoff for the tests: the steps are given in seconds, the jitter is off. */
export const SCHNELL = { rueckStufen: [0.05, 0.1, 0.1], zufall: () => 0.5 };
