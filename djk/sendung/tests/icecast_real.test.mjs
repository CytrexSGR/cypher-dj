import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Sender } from '../sender.ts';
import { setzeTitelIcecast, versucheTitelIcecast } from '../icecast.ts';
import { filterKette } from '../encoder.ts';
import { liesStand } from '../state.ts';
import { PROFIL_VORGABE } from '../profile.ts';
import { starteIcecast } from '../testserver/icecast.ts';
import { icecastOderSkip } from './support/icecast_noetig.mjs';
import { fakeIcecast } from './support/fake_icecast.mjs';
import { anteilBei, astatsSpitze, rmsDb, sinus, spitzeDb } from './support/pcm.mjs';
import { schwaerze } from './support/schwaerzen.mjs';

// The first read-back: master-shaped PCM goes through the tap protocol (fake tap), encoder, source client and a real Icecast, and is decoded
// again from the listener side by ffmpeg. Compared by decoded content only, never by duration or wall time (Icecast sends a burst to a new listener).
const HIER = path.dirname(fileURLToPath(import.meta.url));
const FALSCH = path.join(HIER, 'support', 'falscher_tap.mjs');
const RATE = 48000;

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

/**
 * Icecast on a free loopback port with generated passwords, and a sender with the fake tap sending `dbfs` into it.
 * `zielOpt.ziele` lists the targets as overrides of the default target (`name`, `mount`, `profil`, `stream_name`); without it there is one
 * MP3 target `echt` on `/echt.mp3`. `zielOpt.titel` writes `titel.json` before the start (the title the observer announced earlier).
 * `zielOpt.senderOpt` is merged into the sender options (for example a shorter title throttle).
 */
async function aufbau(t, cache, dbfs, mitAdmin = false, serverOpt = {}, zielOpt = {}) {
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'sendung-echt-'));
  const quell = crypto.randomBytes(12).toString('hex');
  const admin = crypto.randomBytes(12).toString('hex');
  const server = await starteIcecast({ cache, ordner: path.join(ordner, 'icecast'), quellPasswort: quell, adminPasswort: admin, ...serverOpt });
  const ziele = (zielOpt.ziele ?? [{}]).map((o, i) => ({
    name: i === 0 ? 'echt' : `echt${i + 1}`, typ: 'icecast', host: '127.0.0.1', port: server.port, mount: i === 0 ? '/echt.mp3' : `/echt${i + 1}.mp3`,
    quell_benutzer: 'source', admin_benutzer: 'admin', tls: false, ausgewaehlt: true, agent_darf_starten: false, ...o,
    profil: { ...PROFIL_VORGABE, ...(o.profil ?? {}) },
  }));
  const ziel = ziele[0];
  const { mount, profil } = ziel;
  const standDatei = path.join(ordner, 'shm', 'stand.json');
  const titelDatei = path.join(ordner, 'shm', 'titel.json');
  fs.mkdirSync(path.dirname(titelDatei), { recursive: true });
  if (zielOpt.titel !== undefined) fs.writeFileSync(titelDatei, JSON.stringify({ titel: zielOpt.titel, quelle: 'deck', ms: Date.now() }));
  const sender = new Sender({
    ziele, geheim: (k) => (k.art === 'quelle' ? quell : mitAdmin && k.art === 'admin' ? admin : null),
    abgriff: { programm: process.execPath, args: [FALSCH, '--hz', '1000', `--dbfs=${dbfs}`] }, ffmpeg: 'ffmpeg',
    standDatei, steuerDatei: path.join(ordner, 'shm', 'steuer.json'), titelDatei, takt: 100, ...(zielOpt.senderOpt ?? {}),
  });
  t.after(async () => { await sender.stopp(); await server.stopp(); fs.rmSync(ordner, { recursive: true, force: true }); });
  const rein = (text) => schwaerze(text, [quell, admin]);
  await sender.start();
  for (const z of ziele) await bis(() => liesStand(standDatei)?.ziele[z.name]?.zustand === 'live', `the target ${z.name} is live`);
  const stats = async () => {
    const r = await fetch(`http://127.0.0.1:${server.port}/admin/stats.xml`, {
      headers: { Authorization: `Basic ${Buffer.from(`admin:${admin}`).toString('base64')}` }, signal: AbortSignal.timeout(3000),
    });
    assert.equal(r.status, 200, 'stats.xml with the admin credentials');
    return r.text();
  };
  return { server, mount, profil, sender, standDatei, stats, rein, quell, admin, ziel, ziele, titelDatei };
}

/** A listener: ffmpeg decodes the mount to float32 stereo for `sekunden` seconds. `beginn` resolves with the first decoded byte. */
function hoere(port, mount, sekunden) {
  const p = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', `http://127.0.0.1:${port}${mount}`, '-t', String(sekunden),
    '-f', 'f32le', '-ac', '2', '-ar', String(RATE), 'pipe:1'], { stdio: ['ignore', 'pipe', 'pipe'] });
  const teile = [];
  let err = '';
  let beginn;
  const erstes = new Promise((r) => { beginn = r; });
  p.stdout.on('data', (d) => { teile.push(d); beginn(); });
  p.stderr.on('data', (d) => { err += d; });
  const fertig = new Promise((resolve, reject) => {
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve(Buffer.concat(teile)) : reject(new Error(`ffmpeg listener exit ${code}: ${err.slice(-300)}`))));
  });
  return { beginn: erstes, fertig, stopp: () => p.kill('SIGKILL') };
}

/** Drop the decoder's priming at the start: the first 0.2 s hold the codec delay and not yet the signal. */
const ohneAnlauf = (pcm) => pcm.subarray(Math.round(0.2 * RATE) * 8);

test('a -12 dBFS 1 kHz sine decodes back at the right level and tone, with one listener counted', async (t) => {
  const ic = await icecastOderSkip(t);
  if (ic === null) return;
  const a = await aufbau(t, ic.cache, -12);
  const h = hoere(a.server.port, a.mount, 3);
  t.after(() => h.stopp());
  await h.beginn;
  const xml = a.rein(await a.stats());
  const m = new RegExp(`<source mount="${a.mount}">[\\s\\S]*?<listeners>(\\d+)</listeners>`).exec(xml);
  assert.ok(m, `no source entry for ${a.mount} in stats.xml`);
  assert.equal(Number(m[1]), 1, 'listener count while one listener reads');
  const pcm = ohneAnlauf(await h.fertig);
  assert.ok(pcm.length > 2 * RATE * 8, `decoded ${pcm.length} bytes only`);
  const rms = rmsDb(pcm);
  assert.ok(Math.abs(rms - -15.0) <= 1, `RMS ${rms.toFixed(2)} dBFS, expected -15.0 within 1 dB`);
  const anteil = anteilBei(pcm, 1000, RATE);
  assert.ok(anteil >= 0.9, `share of energy at 1 kHz is ${anteil.toFixed(3)}, expected at least 0.9`);
  assert.ok(spitzeDb(pcm) <= 0, `decoded peak ${spitzeDb(pcm).toFixed(2)} dBFS`);
  assert.equal(liesStand(a.standDatei).ziele.echt.zustand, 'live');
});

test('a +6 dBFS tap signal stays at the ceiling at the limiter and does not clip after decoding', async (t) => {
  const ic = await icecastOderSkip(t);
  if (ic === null) return;
  const a = await aufbau(t, ic.cache, 6);
  const h = hoere(a.server.port, a.mount, 3);
  t.after(() => h.stopp());
  const pcm = ohneAnlauf(await h.fertig);
  assert.ok(pcm.length > 2 * RATE * 8, `decoded ${pcm.length} bytes only`);
  assert.ok(spitzeDb(pcm) <= 0, `decoded peak ${spitzeDb(pcm).toFixed(2)} dBFS clips`);
  // The same filter chain the encoder runs, on the same kind of signal: the limiter output must sit at the ceiling (-1 dBFS) within 0.1 dB.
  const decke = a.profil.decke_db;
  const spitze = await astatsSpitze(sinus({ hz: 1000, dbfs: 6, sekunden: 2, rate: RATE }), filterKette(a.profil));
  assert.ok(spitze <= decke + 0.1, `limiter output peak ${spitze.toFixed(2)} dBFS, ceiling ${decke} dBFS`);
});

// ---- Titles: the round trip through a real Icecast, read back from stats.xml ----

const TITEL = "Café Ölmühle – Rock 'n' Roll & #1";
const TITEL_LATIN1 = "Café Ölmühle Rock 'n' Roll & #1";
// Measured on Icecast 2.4.4: the sender transmits the title intact (UTF-8, `charset=UTF-8`), and a server whose mount has `<charset>UTF-8</charset>`
// stores and shows it byte-equal. A server WITHOUT that mount option converts it to the metadata charset ISO8859-1 and libxml2 writes a character outside
// Latin-1 as a numeric reference, so the en dash reads back as the text `&#8211;`. The test server sets the option (the default of `starteIcecast`);
// `titelZeichensatz: null` gives the stock configuration, pinned as its own named case below. Per version (decision 19): no other version was run yet.
const alsStandardServerSieht = (t) => [...t].map((c) => (c.codePointAt(0) > 0xff ? `&#${c.codePointAt(0)};` : c)).join('');
const STANDARD_TITEL = { '2.4.4': alsStandardServerSieht };
const erwarteterStandardTitel = (version, t) => (STANDARD_TITEL[version] ?? alsStandardServerSieht)(t);
const xmlText = (x) => x.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, k) => {
  if (k[0] === '#') return String.fromCodePoint(k[1].toLowerCase() === 'x' ? parseInt(k.slice(2), 16) : Number(k.slice(1)));
  return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[k.toLowerCase()];
});
/** The title the server holds for a mount, from stats.xml. */
const titelAmServer = async (a) => {
  const xml = await a.stats();
  const quelle = new RegExp(`<source mount="${a.mount}">([\\s\\S]*?)</source>`).exec(xml);
  if (quelle === null) return null;       // the mount is listed once the first audio arrived
  const m = /<title>([\s\S]*?)<\/title>/.exec(quelle[1]);
  return m === null ? null : xmlText(m[1]);
};

test('the umlaut title round trip through the sender: titel.json to stats.xml, byte-equal, with the source account only', async (t) => {
  const ic = await icecastOderSkip(t);
  if (ic === null) return;
  const a = await aufbau(t, ic.cache, -12, false);
  console.log(`# icecast version ${ic.version}: title round trip with source credentials through the sender`);
  fs.writeFileSync(a.titelDatei, JSON.stringify({ titel: TITEL, quelle: 'deck', ms: Date.now() }));
  await bis(async () => (await titelAmServer(a)) === TITEL, 'the title at the server');
  const titel = await titelAmServer(a);
  assert.equal(Buffer.from(titel).toString('hex'), Buffer.from(TITEL).toString('hex'), 'byte-equal to the title the deck announced');
  const z = liesStand(a.standDatei).ziele.echt;
  assert.equal(z.titel, TITEL);
  assert.equal(z.titel_moeglich, true);
  assert.equal(z.titel_hinweis, undefined);
  assert.equal(z.zustand, 'live');
});

test('a server without a mount charset (stock configuration) converts the title to Latin-1: the en dash reads back as a character reference', async (t) => {
  const ic = await icecastOderSkip(t);
  if (ic === null) return;
  const a = await aufbau(t, ic.cache, -12, false, { titelZeichensatz: null });
  console.log(`# icecast version ${ic.version}: stock configuration, no <charset> on the mount`);
  fs.writeFileSync(a.titelDatei, JSON.stringify({ titel: TITEL, quelle: 'deck', ms: Date.now() }));
  const soll = erwarteterStandardTitel(ic.version, TITEL);
  assert.ok(soll.includes('&#8211;'), 'the expectation names the character reference of the en dash');
  await bis(async () => (await titelAmServer(a)) === soll, 'the title at the stock server');
  assert.equal(alsStandardServerSieht(TITEL_LATIN1), TITEL_LATIN1, 'a title inside Latin-1 is not changed by the conversion');
  assert.equal(liesStand(a.standDatei).ziele.echt.titel, TITEL, 'the sender still holds and sent the original title');
});

// Which account the server accepts for /admin/metadata is a measured fact (spec 10 item 2): printed per run, asserted per version in this table.
const KONTEN_PRO_VERSION = { '2.4.4': { quelle: true, admin: true }, '2.5.0': { quelle: true, admin: true } };

test('the title round trip with the source credentials only and with the admin credentials only (which account the server takes)', async (t) => {
  const ic = await icecastOderSkip(t);
  if (ic === null) return;
  const a = await aufbau(t, ic.cache, -12, true);
  const quell = { benutzer: 'source', passwort: a.quell };
  const admin = { benutzer: 'admin', passwort: a.admin };
  const falsch = { benutzer: 'source', passwort: 'falsch-falsch-falsch' };
  const erwartet = KONTEN_PRO_VERSION[ic.version] ?? { quelle: true, admin: true };
  const ergebnisse = {};
  for (const [name, zugaenge] of [['quelle', [quell, { ...admin, passwort: 'falsch-falsch-falsch' }]], ['admin', [falsch, admin]]]) {
    const titel = `${TITEL_LATIN1} (${name})`;
    const r = await versucheTitelIcecast(a.ziel, titel, zugaenge);
    ergebnisse[name] = r.ergebnis;
    console.log(`# icecast version ${ic.version}: only ${name} credentials ->`, r.ergebnis, 'account index', r.konto);
    if (erwartet[name]) {
      assert.equal(r.ergebnis, 'ok', `${name} credentials were refused by Icecast ${ic.version}`);
      assert.equal(r.konto, name === 'quelle' ? 0 : 1);
      await bis(async () => (await titelAmServer(a)) === titel, `the title of the ${name} account at the server`);
      assert.equal(Buffer.from(await titelAmServer(a)).toString('hex'), Buffer.from(titel).toString('hex'), 'byte-equal');
    } else {
      assert.equal(r.ergebnis, 'nicht_moeglich');
    }
  }
  assert.equal(await setzeTitelIcecast(a.ziel, 'x', [falsch, { ...admin, passwort: 'falsch-falsch-falsch' }]), 'nicht_moeglich', 'both refused');
  assert.deepEqual(ergebnisse, { quelle: 'ok', admin: 'ok' });
});

// ---- Stage 3: AAC and Opus mounts, one encoder per distinct profile ----

/** The `<source>` block of a mount in stats.xml, or null while the mount is not listed. */
const quellBlock = async (a, mount) => new RegExp(`<source mount="${mount}">([\\s\\S]*?)</source>`).exec(await a.stats())?.[1] ?? null;
const feld = (block, name) => {
  const m = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(block ?? '');
  return m === null ? null : xmlText(m[1]);
};
/** The content type Icecast reports per format, per server version (decision 19): no other version was run yet. */
const SERVERTYP = { '2.4.4': { aac: 'audio/aacp', opus: 'audio/ogg' } };
const erwarteterServertyp = (version, format) => (SERVERTYP[version] ?? SERVERTYP['2.4.4'])[format];
/** The title tag a new listener finds in the Ogg stream itself (what a player shows), read by ffprobe; null when the stream carries none. */
function streamTitel(port, mount) {
  return new Promise((resolve, reject) => {
    const p = spawn('ffprobe', ['-v', 'error', '-show_entries', 'stream_tags=title:format_tags=title', '-of', 'default=nw=1:nk=1',
      `http://127.0.0.1:${port}${mount}`], { stdio: ['ignore', 'pipe', 'pipe'] });
    let aus = '';
    let err = '';
    const frist = setTimeout(() => p.kill('SIGKILL'), 15000);
    p.stdout.on('data', (d) => { aus += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', reject);
    p.on('close', (code) => {
      clearTimeout(frist);
      if (code !== 0) return reject(new Error(`ffprobe exit ${code}: ${err.slice(-300)}`));
      resolve(aus.trim() === '' ? null : aus.trim());
    });
  });
}
/**
 * Whether stats.xml shows the title of an Ogg Opus stream, per server version (decision 19). Measured on Icecast 2.4.4: it does not (the server
 * parses the Vorbis comments of Ogg Vorbis but not the Opus tags), so there the title is visible in the stream only. Other versions are not asserted.
 */
const OPUS_TITEL_IN_STATS = { '2.4.4': false };
/** The ffmpeg encoder processes of this test process (children whose input is `pipe:0`; the listeners read a URL). */
const encoderKinder = () => fs.readdirSync('/proc').filter((n) => /^\d+$/.test(n)).filter((n) => {
  try {
    const stat = fs.readFileSync(`/proc/${n}/stat`, 'utf8');
    const ppid = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]);
    return ppid === process.pid && fs.readFileSync(`/proc/${n}/cmdline`, 'utf8').split('\0').includes('pipe:0');
  } catch { return false; }
});

test('an AAC mount decodes back at the right level and tone, reports its content type and takes titles', async (t) => {
  const ic = await icecastOderSkip(t);
  if (ic === null) return;
  const a = await aufbau(t, ic.cache, -12, false, {}, { ziele: [{ mount: '/echt.aac', profil: { format: 'aac', kbit: 128 } }] });
  console.log(`# icecast version ${ic.version}: AAC mount`);
  const h = hoere(a.server.port, a.mount, 3);
  t.after(() => h.stopp());
  const pcm = ohneAnlauf(await h.fertig);
  assert.ok(pcm.length > 2 * RATE * 8, `decoded ${pcm.length} bytes only`);
  const rms = rmsDb(pcm);
  assert.ok(Math.abs(rms - -15.0) <= 1, `RMS ${rms.toFixed(2)} dBFS, expected -15.0 within 1 dB`);
  const anteil = anteilBei(pcm, 1000, RATE);
  assert.ok(anteil >= 0.9, `share of energy at 1 kHz is ${anteil.toFixed(3)}, expected at least 0.9`);
  assert.ok(spitzeDb(pcm) <= 0, `decoded peak ${spitzeDb(pcm).toFixed(2)} dBFS`);
  assert.equal(feld(await quellBlock(a, a.mount), 'server_type'), erwarteterServertyp(ic.version, 'aac'));
  fs.writeFileSync(a.titelDatei, JSON.stringify({ titel: TITEL_LATIN1, quelle: 'deck', ms: Date.now() }));
  await bis(async () => feld(await quellBlock(a, a.mount), 'title') === TITEL_LATIN1, 'the AAC title at the server');
  const z = liesStand(a.standDatei).ziele.echt;
  assert.equal(z.titel_moeglich, true);
  assert.equal(z.zustand, 'live');
});

test('an Opus mount decodes back and shows the static title of its start', async (t) => {
  const ic = await icecastOderSkip(t);
  if (ic === null) return;
  const a = await aufbau(t, ic.cache, -12, false, {}, {
    ziele: [{ mount: '/echt.opus', profil: { format: 'opus', kbit: 96 }, stream_name: 'Studio Master' }], titel: TITEL_LATIN1,
  });
  console.log(`# icecast version ${ic.version}: Ogg Opus mount`);
  const h = hoere(a.server.port, a.mount, 3);
  t.after(() => h.stopp());
  const pcm = ohneAnlauf(await h.fertig);
  assert.ok(pcm.length > 2 * RATE * 8, `decoded ${pcm.length} bytes only`);
  const rms = rmsDb(pcm);
  assert.ok(Math.abs(rms - -15.0) <= 1, `RMS ${rms.toFixed(2)} dBFS, expected -15.0 within 1 dB`);
  const anteil = anteilBei(pcm, 1000, RATE);
  assert.ok(anteil >= 0.9, `share of energy at 1 kHz is ${anteil.toFixed(3)}, expected at least 0.9`);
  assert.equal(feld(await quellBlock(a, a.mount), 'server_type'), erwarteterServertyp(ic.version, 'opus'));
  assert.equal(await streamTitel(a.server.port, a.mount), TITEL_LATIN1, 'the title of the start is the static Ogg title of the stream');
  const inStats = feld(await quellBlock(a, a.mount), 'title');
  console.log(`# icecast version ${ic.version}: Opus title in stats.xml:`, inStats);
  if (OPUS_TITEL_IN_STATS[ic.version] === false) assert.equal(inStats, null, 'stats.xml shows no Opus title on this version');
  const z = liesStand(a.standDatei).ziele.echt;
  assert.equal(z.zustand, 'live');
  assert.equal(z.titel_hinweis, undefined, 'no refusal note: an Opus target takes titles through a chained stream (task 23)');
});

test('an Opus mount without any title shows the stream name of the target as its static title', async (t) => {
  const ic = await icecastOderSkip(t);
  if (ic === null) return;
  const a = await aufbau(t, ic.cache, -12, false, {}, {
    ziele: [{ mount: '/echt.opus', profil: { format: 'opus', kbit: 96 }, stream_name: 'Studio Master' }],
  });
  console.log(`# icecast version ${ic.version}: Ogg Opus mount without a title`);
  assert.equal(await streamTitel(a.server.port, a.mount), 'Studio Master', 'the stream name as the static title of the stream');
  assert.equal(liesStand(a.standDatei).ziele.echt.zustand, 'live');
});

// ---- Task 23: Opus titles live, through chained Ogg ----

/** A listener that keeps the raw bytes of the mount (Ogg pages), so the test can read the tags of every link of a chained stream. */
function rohHoerer(port, mount) {
  const teile = [];
  const req = http.get({ host: '127.0.0.1', port, path: mount }, (res) => {
    res.on('data', (d) => teile.push(d));
    res.on('error', () => {});
  });
  req.on('error', () => {});
  return { bytes: () => Buffer.concat(teile), stopp: () => req.destroy() };
}
/** The Ogg Opus tag texts in order of appearance: every `OpusTags` packet carries the vendor string and `TITLE=` comment of one link. */
function opusTitel(roh) {
  const aus = [];
  let von = 0;
  for (;;) {
    const i = roh.indexOf('OpusTags', von);
    if (i < 0) return aus;
    const m = /title=([\s\S]*?)OggS/i.exec(roh.subarray(i, i + 600).toString('latin1'));
    aus.push(m === null ? null : Buffer.from(m[1], 'latin1').toString('utf8'));
    von = i + 8;
  }
}
const zaehle = (roh, text) => { let n = 0; for (let i = roh.indexOf(text); i >= 0; i = roh.indexOf(text, i + 1)) n += 1; return n; };
/** Decode a captured Ogg file to float32 stereo, with the decoder's error output (an empty text means it found nothing to complain about). */
function dekodiere(datei) {
  return new Promise((resolve, reject) => {
    const p = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'warning', '-i', datei, '-f', 'f32le', '-ac', '2', '-ar', String(RATE), 'pipe:1'],
      { stdio: ['ignore', 'pipe', 'pipe'] });
    const teile = [];
    let err = '';
    p.stdout.on('data', (d) => teile.push(d));
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', reject);
    p.on('close', (code) => {
      if (code === 0) resolve({ pcm: Buffer.concat(teile), fehler: err.trim() });
      else reject(new Error(`ffmpeg decode exit ${code}: ${err.slice(-300)}`));
    });
  });
}
/** The longest run of 5 ms windows of a decoded stereo signal whose RMS is below -60 dBFS, in milliseconds (the signal under test is a steady sine). */
function laengsteStille(pcm) {
  const fenster = Math.round(0.005 * RATE);
  let lauf = 0;
  let max = 0;
  for (let f = 0; (f + 1) * fenster * 8 <= pcm.length; f++) {
    if (rmsDb(pcm.subarray(f * fenster * 8, (f + 1) * fenster * 8)) < -60) { lauf += 1; if (lauf > max) max = lauf; } else lauf = 0;
  }
  return max * 5;
}
/** The Opus title tags a listener finds in the first seconds of the mount, in order. */
const titelnNeuerHoerer = async (a) => {
  const n = rohHoerer(a.server.port, a.mount);
  await warte(1500);
  n.stopp();
  return opusTitel(n.bytes());
};
test('the silence measure finds a 150 ms hole in a sine and nothing in an intact one', () => {
  const sin = sinus({ hz: 1000, dbfs: -12, sekunden: 1, rate: RATE });
  assert.equal(laengsteStille(sin), 0);
  const loch = Buffer.from(sin);
  loch.fill(0, 20000 * 8, (20000 + 7200) * 8);
  const ms = laengsteStille(loch);
  assert.ok(ms >= 140 && ms <= 150, `measured ${ms} ms for a 150 ms hole`);
});
const opusZiel = (extra = {}) => ({ mount: '/echt.opus', profil: { format: 'opus', kbit: 96 }, stream_name: 'Studio Master', ...extra });
const SCHNELL = { titelAbstandMs: 400 };
const schreibeTitel = (a, titel) => fs.writeFileSync(a.titelDatei, JSON.stringify({ titel, quelle: 'deck', ms: Date.now() }));

test('an Opus title change appends a chained Ogg link: both titles in the stream, no decode error, at most 100 ms of silence at the seam', async (t) => {
  const ic = await icecastOderSkip(t);
  if (ic === null) return;
  const a = await aufbau(t, ic.cache, -12, false, {}, { ziele: [opusZiel()], titel: TITEL_LATIN1, senderOpt: SCHNELL });
  console.log(`# icecast version ${ic.version}: Opus title change through chained Ogg`);
  const h = rohHoerer(a.server.port, a.mount);
  t.after(() => h.stopp());
  await bis(() => h.bytes().length > 20000, 'the listener has data');
  const vorher = encoderKinder();
  assert.equal(vorher.length, 1, 'one encoder before the change');
  const NEU = "Zweiter Titel – Café & #2";
  schreibeTitel(a, NEU);
  await bis(() => liesStand(a.standDatei).ziele.echt.titel === NEU, 'the sender reports the new title');
  await warte(3000);
  const nachher = encoderKinder();
  assert.equal(nachher.length, 1, 'one encoder after the change: the old one is gone');
  assert.notDeepEqual(nachher, vorher, 'the encoder was replaced by a new process');
  h.stopp();
  const roh = h.bytes();
  const tags = opusTitel(roh);
  console.log('# opus tags in the capture:', JSON.stringify(tags));
  assert.equal(zaehle(roh, 'OpusHead'), 2, 'two Opus logical streams (two BOS pages) on one connection');
  assert.deepEqual(tags, [TITEL_LATIN1, NEU], 'the titles of the two links, in order');
  const z = liesStand(a.standDatei).ziele.echt;
  assert.equal(z.titel_moeglich, true);
  assert.equal(z.titel_hinweis, undefined);
  assert.equal(z.zustand, 'live');
  assert.equal(z.abbrueche, 0, 'the source connection was never closed');
  const datei = path.join(os.tmpdir(), `sendung-kette-${process.pid}-${Date.now()}.opus`);
  fs.writeFileSync(datei, roh);
  t.after(() => fs.rmSync(datei, { force: true }));
  const d = await dekodiere(datei);
  // ffmpeg notes the restart of the granule position at the start of the second link as a timestamp discontinuity; that is the chain, not an error.
  const fremd = d.fehler.split('\n').filter((z) => z.trim() !== '' && !/timestamp discontinuity/.test(z));
  assert.deepEqual(fremd, [], 'the decoder reports no error across the change');
  const pcm = ohneAnlauf(d.pcm);
  assert.ok(pcm.length > 4 * RATE * 8, `decoded ${pcm.length} bytes only`);
  const stille = laengsteStille(pcm);
  console.log(`# longest silence in the decoded capture: ${stille} ms`);
  assert.ok(stille <= 100, `${stille} ms of silence in the decoded capture, at most 100 ms allowed`);
  assert.ok(Math.abs(rmsDb(pcm) - -15.0) <= 1, `RMS ${rmsDb(pcm).toFixed(2)} dBFS across the chain`);
  assert.ok(anteilBei(pcm, 1000, RATE) >= 0.9, 'the tone is intact across the seam');
  // A listener who joins now still gets the headers of the link that his burst starts in (Icecast keeps about 64 kB of stream for a new listener,
  // measured on 2.4.4): he sees the old title first and the new one last. Once the burst has moved past the change, he sees only the new title.
  assert.equal((await titelnNeuerHoerer(a))?.at(-1), NEU, 'a new listener ends on the new title');
  await bis(async () => JSON.stringify(await titelnNeuerHoerer(a)) === JSON.stringify([NEU]), 'a late listener finds only the new title', 20000);
  const inStats = feld(await quellBlock(a, a.mount), 'title');
  console.log(`# icecast version ${ic.version}: Opus title in stats.xml after the change:`, inStats);
  if (OPUS_TITEL_IN_STATS[ic.version] === false) assert.equal(inStats, null, 'stats.xml shows no Opus title on this version');
  else if (OPUS_TITEL_IN_STATS[ic.version] === true) assert.equal(inStats, NEU);
});

test('three Opus titles in a row: the last one is in the stream, each change replaced the encoder once, the connection never dropped', async (t) => {
  const ic = await icecastOderSkip(t);
  if (ic === null) return;
  const a = await aufbau(t, ic.cache, -12, false, {}, { ziele: [opusZiel()], senderOpt: SCHNELL });
  const h = rohHoerer(a.server.port, a.mount);
  t.after(() => h.stopp());
  await bis(() => h.bytes().length > 20000, 'the listener has data');
  for (const titel of ['Eins', 'Zwei', 'Drei']) {
    schreibeTitel(a, titel);
    await bis(() => liesStand(a.standDatei).ziele.echt.titel === titel, `title ${titel} in the state`);
    await warte(700);
  }
  await warte(1500);
  h.stopp();
  const tags = opusTitel(h.bytes());
  console.log('# opus tags in the capture:', JSON.stringify(tags));
  assert.deepEqual(tags, ['Studio Master', 'Eins', 'Zwei', 'Drei'], 'the static start title, then the three live titles');
  assert.equal(encoderKinder().length, 1);
  const z = liesStand(a.standDatei).ziele.echt;
  assert.equal(z.abbrueche, 0);
  assert.equal(z.zustand, 'live');
  assert.equal((await titelnNeuerHoerer(a)).at(-1), 'Drei', 'a new listener ends on the last title');
});

test('an Opus title change leaves the MP3 encoder and connection alone, and the MP3 target still gets the title by the admin call', async (t) => {
  const ic = await icecastOderSkip(t);
  if (ic === null) return;
  const a = await aufbau(t, ic.cache, -12, false, {}, { ziele: [{}, opusZiel({ mount: '/zwei.opus' })], senderOpt: SCHNELL });
  const mp3Pid = (kinder) => kinder.find((n) => !fs.readFileSync(`/proc/${n}/cmdline`, 'utf8').includes('libopus'));
  const vorher = encoderKinder();
  assert.equal(vorher.length, 2);
  const mp3 = mp3Pid(vorher);
  assert.ok(mp3, 'the MP3 encoder process');
  schreibeTitel(a, TITEL_LATIN1);
  await bis(async () => (await titelAmServer(a)) === TITEL_LATIN1, 'the MP3 title at the server');
  await bis(() => liesStand(a.standDatei).ziele.echt2.titel === TITEL_LATIN1, 'the Opus target reports the title');
  await warte(2000);
  const nachher = encoderKinder();
  assert.equal(nachher.length, 2, 'still two encoders');
  assert.equal(mp3Pid(nachher), mp3, 'the MP3 encoder is the same process');
  const st = liesStand(a.standDatei);
  assert.equal(st.ziele.echt.abbrueche, 0);
  assert.equal(st.ziele.echt2.abbrueche, 0);
  assert.equal((await titelnNeuerHoerer({ ...a, mount: '/zwei.opus' })).at(-1), TITEL_LATIN1, 'a new Opus listener ends on the title');
});

test('three targets with two profiles run exactly two encoder processes and all three read back', async (t) => {
  const ic = await icecastOderSkip(t);
  if (ic === null) return;
  assert.deepEqual(encoderKinder(), [], 'no encoder before the sender starts');
  const a = await aufbau(t, ic.cache, -12, false, {}, {
    ziele: [{}, { mount: '/zwei.mp3' }, { mount: '/drei.aac', profil: { format: 'aac', kbit: 128 } }],
  });
  console.log(`# icecast version ${ic.version}: three targets, two profiles`);
  assert.equal(encoderKinder().length, 2, 'children of the sender with an encoder input');
  const stand = liesStand(a.standDatei);
  assert.deepEqual(Object.values(stand.ziele).map((z) => z.zustand), ['live', 'live', 'live']);
  assert.equal(stand.encoder.length, 2);
  for (const z of a.ziele) {
    const h = hoere(a.server.port, z.mount, 2);
    t.after(() => h.stopp());
    const pcm = ohneAnlauf(await h.fertig);
    assert.ok(Math.abs(rmsDb(pcm) - -15.0) <= 1, `${z.mount} RMS ${rmsDb(pcm).toFixed(2)} dBFS`);
    assert.ok(anteilBei(pcm, 1000, RATE) >= 0.9, `${z.mount} tone`);
  }
  assert.equal(encoderKinder().length, 2, 'still two encoders after the listeners');
  await a.sender.stopp();
  await bis(() => encoderKinder().length === 0, 'no encoder left after the stop');
});

test('a third distinct profile is refused before any connection: the server sees no connect and no encoder starts', async (t) => {
  const f = await fakeIcecast(t);
  const ziel = (name, profil) => ({
    name, typ: 'icecast', host: '127.0.0.1', port: f.port, mount: `/${name}`, quell_benutzer: 'source', tls: false,
    profil: { ...PROFIL_VORGABE, ...profil }, ausgewaehlt: true, agent_darf_starten: false,
  });
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'sendung-drei-'));
  t.after(() => fs.rmSync(ordner, { recursive: true, force: true }));
  const sender = new Sender({
    ziele: [ziel('a', {}), ziel('b', { format: 'aac', kbit: 128 }), ziel('c', { format: 'opus', kbit: 96 })], geheim: () => 'geheim-geheim',
    abgriff: { programm: process.execPath, args: [FALSCH, '--hz', '1000', '--dbfs=-12'] }, ffmpeg: 'ffmpeg',
    standDatei: path.join(ordner, 'stand.json'), steuerDatei: path.join(ordner, 'steuer.json'), titelDatei: path.join(ordner, 'titel.json'), takt: 100,
  });
  await assert.rejects(sender.start(), (e) => e.grund === 'sendung_zu_viele_profile');
  await warte(300);
  assert.equal(f.verbindungen.length, 0, 'the fake server saw no connection at all');
  assert.deepEqual(encoderKinder(), []);
});
