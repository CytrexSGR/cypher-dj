import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ShoutcastQuelle, liesHoererShoutcast, setzeTitelShoutcast } from '../shoutcast.ts';
import { QuellFehler } from '../icecast.ts';
import { PROFIL_VORGABE } from '../profile.ts';
import { starteIcecast } from '../testserver/icecast.ts';
import { icecastOderSkip } from './support/icecast_noetig.mjs';
import { schwaerze } from './support/schwaerzen.mjs';
import { ANTWORT_OK, BELEGT_STATUSZEILE, BELEGT_TEXT } from './fakes/shoutcast_v1.mjs';

// Recording of what the Shoutcast-compatible listener of a real Icecast sends on its source port: a good password, a bad password and a taken source
// slot. The lines are written to a fixture in the test's temp folder (passwords redacted) and compared with the constants the fake v1 server of
// `fakes/shoutcast_v1.mjs` sends, so the fake cannot drift from the real server. The real client then runs against the same server.
// Icecast 2.4 and 2.5 are told apart by the printed version; the expectations are the 2.4.4 recording (decision 19).
const H = 'icy-name:Aufnahme\nicy-url:http://example.org/\nicy-genre:g\nicy-pub:0\nicy-br:128\ncontent-type:audio/mpeg\n\n';
const KOPF = { name: 'Aufnahme', genre: 'g', url: 'http://example.org/', oeffentlich: false };
const warte = (ms) => new Promise((r) => setTimeout(r, ms));

/** What the server sends on a raw source connection, as text, until `ms` after the last byte or the close. */
function sprich(port, senden, ms = 700) {
  return new Promise((resolve) => {
    const c = net.connect(port, '127.0.0.1');
    let text = '';
    let zu = false;
    c.on('connect', () => senden(c));
    c.on('data', (d) => { text += d.toString('latin1'); });
    c.on('error', () => {});
    c.on('close', () => { zu = true; });
    setTimeout(() => { resolve({ text, zu, c }); }, ms);
  });
}

async function aufbau(t) {
  const e = await icecastOderSkip(t);
  if (e === null) return null;
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'sendung-sc-'));
  const quell = crypto.randomBytes(10).toString('hex');
  const admin = crypto.randomBytes(10).toString('hex');
  const server = await starteIcecast({
    cache: e.cache, ordner: path.join(ordner, 'icecast'), quellPasswort: quell, adminPasswort: admin, shoutcastMount: '/sc.mp3',
  });
  t.after(async () => { await server.stopp(); fs.rmSync(ordner, { recursive: true, force: true }); });
  console.log(`# icecast version ${server.version}`);
  return { e, ordner, server, quell, admin, rein: (x) => schwaerze(x, [quell, admin]) };
}
const ziel = (server, o = {}) => ({
  name: 'sc', typ: 'shoutcast', host: '127.0.0.1', port: server.shoutcastPort, sid: 1, tls: false, admin_benutzer: 'admin',
  profil: { ...PROFIL_VORGABE, kbit: 128 }, ausgewaehlt: true, agent_darf_starten: false, ...o,
});
const mp3 = () => execFileSync(
  'ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-t', '2', '-b:a', '128k', '-f', 'mp3', 'pipe:1'], { maxBuffer: 1e7 },
);

test('the answers of a real Icecast on the Shoutcast source port match the fake v1 server, and are written to a fixture', async (t) => {
  const a = await aufbau(t);
  if (a === null) return;
  const { server, quell } = a;
  const gut = await sprich(server.shoutcastQuellPort, (c) => c.write(`${quell}\n`));
  const schlecht = await sprich(server.shoutcastQuellPort, (c) => c.write('falsches-passwort\n'));
  gut.c.write(H);
  gut.c.write(mp3().subarray(0, 20000));
  await warte(300);
  const belegt = await sprich(server.shoutcastQuellPort, (c) => { c.write(`${quell}\n`); setTimeout(() => c.write(H), 150); }, 900);
  gut.c.destroy();
  schlecht.c.destroy();
  belegt.c.destroy();
  const fixture = {
    version: server.version,
    gut: gut.text, schlecht: { text: schlecht.text, geschlossen: schlecht.zu },
    belegt: belegt.text.replace(/\r\nDate: [^\r]*|\r\nServer: [^\r]*|\r\nExpires: [^\r]*/g, ''),
  };
  const datei = path.join(a.ordner, 'shoutcast_aufnahme.json');
  fs.writeFileSync(datei, JSON.stringify(fixture, null, 2));
  console.log(`# recorded: ${a.rein(JSON.stringify(fixture))}`);
  assert.equal(gut.text, ANTWORT_OK, 'a good password');
  assert.deepEqual([schlecht.text, schlecht.zu], ['', true], 'a bad password: a close without a word');
  assert.ok(
    belegt.text.startsWith(`${ANTWORT_OK}${BELEGT_STATUSZEILE}\r\n`),
    `a taken slot: OK2 first, then the 403 status line (${a.rein(belegt.text.slice(0, 80))})`,
  );
  assert.ok(belegt.text.endsWith(BELEGT_TEXT), 'and the text of the refusal');
  assert.ok(belegt.zu, 'then the close');
});

test('the client against the real server: login, a refused login, a taken slot, the title with an umlaut, /7.html', async (t) => {
  const a = await aufbau(t);
  if (a === null) return;
  const { server, quell, admin } = a;
  const live = new ShoutcastQuelle(ziel(server), { benutzer: 'source', passwort: quell }, KOPF);
  await live.verbinde();
  const roh = mp3();
  for (let i = 0; i < roh.length; i += 4000) live.schreibe(roh.subarray(i, i + 4000));
  await warte(300);

  const falsch = new ShoutcastQuelle(ziel(server), { benutzer: 'source', passwort: 'nicht-das-richtige' }, KOPF);
  await assert.rejects(
    falsch.verbinde(),
    (e) => e instanceof QuellFehler && e.grund === 'quelle_server_fehler' && e.detail === 'connection closed without an answer',
  );

  const zweite = new ShoutcastQuelle(ziel(server), { benutzer: 'source', passwort: quell }, KOPF);
  await assert.rejects(
    zweite.verbinde(), (e) => e instanceof QuellFehler && e.grund === 'quelle_mount_belegt', 'the taken slot, announced after the header block',
  );

  const titel = "Café Ölmühle – Rock 'n' Roll & #1";
  assert.equal(await setzeTitelShoutcast(ziel(server), titel, admin), 'ok');
  assert.equal(await setzeTitelShoutcast(ziel(server), titel, 'falsch'), 'nicht_moeglich');
  // Measured on 2.4.4: the generic format handler (audio/mpeg under a shoutcast mount) keeps the title neither in stats.xml
  // nor in the ICY stream, so the read-back is not possible here; the accepted call (200) is the only observable result.
  // Icecast serves no /7.html (a Shoutcast DNAS does): the call answers null, it never throws
  assert.equal(await liesHoererShoutcast(ziel(server)), null);
  live.schliesse();
});
