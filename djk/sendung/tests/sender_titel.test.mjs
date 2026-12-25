import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Sender } from '../sender.ts';
import { liesStand } from '../state.ts';
import { PROFIL_VORGABE } from '../profile.ts';
import { fakeIcecast } from './support/fake_icecast.mjs';
import { schwaerze } from './support/schwaerzen.mjs';

// Title dispatch of the sender: fake tap, real ffmpeg, a fake Icecast that takes the source PUT and answers the admin GET (title update) as the test says.
const HIER = path.dirname(fileURLToPath(import.meta.url));
const FALSCH = path.join(HIER, 'support', 'falscher_tap.mjs');
const QUELL = 'quell-geheim-4711';
const ADMIN = 'admin-geheim-0815';
const basic = (u, p) => `Basic ${Buffer.from(`${u}:${p}`).toString('base64')}`;
const GEHEIM = [QUELL, ADMIN, basic('source', QUELL).slice(6), basic('admin', ADMIN).slice(6)];
const TAKT = 60;
const ABSTAND = 250;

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

/**
 * `admin(anfrage, n)`: what the admin GET gets: `[status, text]`, 'kappe' to cut the connection without an answer, or 'halte' to keep it open until
 * `anfrage.antworte()`.
 * `f.titel` lists every title call ({ konto, song, mount, charset, url }); `konto` is 'quelle', 'admin' or 'fremd'.
 */
async function fake(t, admin = () => [200, 'ok'], { antwortPut = 'HTTP/1.0 200 OK\r\n\r\n' } = {}) {
  const titel = [];
  const f = await fakeIcecast(t, {
    antwort: (v) => {
      if (!v.kopf.startsWith('GET ')) return antwortPut;
      const pfad = v.kopf.split(' ')[1];
      // the listener poll is not a title call
      if (pfad.startsWith('/admin/stats.xml')) return 'HTTP/1.1 404 X\r\nContent-Length: 0\r\nConnection: close\r\n\r\n';
      const u = new URL(`http://x${pfad}`);
      const auth = /^Authorization: (.*)$/mi.exec(v.kopf)?.[1] ?? '';
      const konto = auth === basic('source', QUELL) ? 'quelle' : auth === basic('admin', ADMIN) ? 'admin' : 'fremd';
      const a = { konto, song: u.searchParams.get('song'), mount: u.searchParams.get('mount'), charset: u.searchParams.get('charset'), url: pfad };
      titel.push(a);
      const r = admin(a, titel.length);
      if (r === 'kappe') { v.socket.destroy(); return ''; }
      if (r === 'halte') { a.antworte = () => v.socket.write('HTTP/1.1 200 X\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok'); return ''; }
      return `HTTP/1.1 ${r[0]} X\r\nContent-Length: ${Buffer.byteLength(r[1])}\r\nConnection: close\r\n\r\n${r[1]}`;
    },
  });
  f.titel = titel;
  return f;
}

const ziel = (name, port, o = {}) => ({
  name, typ: 'icecast', host: '127.0.0.1', port, mount: `/${name}.mp3`, quell_benutzer: 'source', admin_benutzer: 'admin',
  tls: false, profil: { ...PROFIL_VORGABE, kbit: 128 }, ausgewaehlt: true, agent_darf_starten: false, ...o,
});

function baue(t, ziele, { geheim, vorTitel = null, abgriffArgs, takt = TAKT, rueckStufen } = {}) {
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'sendung-titel-'));
  const dateien = { standDatei: path.join(ordner, 'shm', 'stand.json'), steuerDatei: path.join(ordner, 'shm', 'steuer.json'),
    titelDatei: path.join(ordner, 'shm', 'titel.json') };
  fs.mkdirSync(path.join(ordner, 'shm'), { recursive: true });
  const schreibeTitel = (titel, quelle = 'deck') => fs.writeFileSync(dateien.titelDatei, JSON.stringify({ titel, quelle, ms: Date.now() }));
  if (vorTitel !== null) schreibeTitel(vorTitel);
  const s = new Sender({
    ziele,
    geheim: geheim ?? ((k) => (k.art === 'quelle' ? QUELL : k.art === 'admin' ? ADMIN : null)),
    abgriff: { programm: process.execPath, args: abgriffArgs ?? [FALSCH] },
    ffmpeg: 'ffmpeg', ...dateien, takt, titelAbstandMs: ABSTAND, rueckStufen,
  });
  const gesehen = [];
  let letzter = '';
  const timer = setInterval(() => {
    try {
      const text = fs.readFileSync(dateien.standDatei, 'utf8');
      if (text !== letzter) { letzter = text; gesehen.push(text); }
    } catch { /* not written yet */ }
  }, 20);
  const ereignisse = [];
  s.on('ende', (g) => ereignisse.push(g));
  t.after(async () => { clearInterval(timer); await s.stopp(); fs.rmSync(ordner, { recursive: true, force: true }); });
  const stand = () => liesStand(dateien.standDatei);
  const pruefeKeinGeheimnis = () => {
    const alles = [...gesehen, (() => { try { return fs.readFileSync(dateien.standDatei, 'utf8'); } catch { return ''; } })(), ...ereignisse.map(String)];
    for (const text of alles) {
      for (const g of GEHEIM) assert.ok(!text.includes(g), `a written file or event holds a secret: ${schwaerze(text.slice(0, 200), GEHEIM)}`);
    }
  };
  return { s, ordner, ...dateien, schreibeTitel, stand, gesehen, ereignisse, pruefeKeinGeheimnis };
}

const live = (b, name) => bis(() => b.stand()?.ziele[name]?.zustand === 'live', `${name} live`);
// The title call is over once the state shows the title. The server having the request is not enough: the sender still waits for the answer, and a
// `nachLive` that meets this call in flight adds nothing.
const angekommen = (b, titel) => bis(() => b.stand().ziele.lokal.titel === titel, `the title ${titel} answered`);

test('a title in titel.json goes to the live target with the right call and shows in the state', async (t) => {
  const f = await fake(t);
  const b = baue(t, [ziel('lokal', f.port)]);
  await b.s.start();
  await live(b, 'lokal');
  b.schreibeTitel("Café Ölmühle – Rock 'n' Roll & #1");
  await bis(() => f.titel.length >= 1, 'a title call');
  assert.equal(f.titel[0].song, "Café Ölmühle – Rock 'n' Roll & #1");
  assert.equal(f.titel[0].mount, '/lokal.mp3');
  assert.equal(f.titel[0].charset, 'UTF-8');
  assert.equal(f.titel[0].konto, 'quelle', 'the source account comes first');
  const z = await bis(() => { const x = b.stand().ziele.lokal; return x.titel_moeglich ? x : null; }, 'titel_moeglich');
  assert.equal(z.titel, "Café Ölmühle – Rock 'n' Roll & #1");
  assert.equal(z.titel_hinweis, undefined);
  assert.equal(z.zustand, 'live');
  b.pruefeKeinGeheimnis();
});

test('a title that exists before the target connects goes out at the connect, not only at the next tick, and only once', async (t) => {
  const f = await fake(t);
  const b = baue(t, [ziel('lokal', f.port)], { vorTitel: 'Erster Titel', takt: 2500 });
  await b.s.start();
  await bis(() => f.titel.length >= 1, 'a title call', 2000);       // the first tick comes after 2.5 s: this is the connect path
  await warte(3500);                                                  // past the first tick
  assert.equal(f.titel.length, 1, 'once, not once from the connect and once from the tick');
  assert.equal(f.titel[0].song, 'Erster Titel');
});

test('the admin account is used when the source account is refused, and then it is tried first', async (t) => {
  const f = await fake(t, (a) => (a.konto === 'quelle' ? [401, 'no'] : [200, 'ok']));
  const b = baue(t, [ziel('lokal', f.port)]);
  await b.s.start();
  await live(b, 'lokal');
  b.schreibeTitel('Eins');
  await bis(() => b.stand().ziele.lokal.titel === 'Eins', 'title accepted');
  assert.deepEqual(f.titel.map((x) => x.konto), ['quelle', 'admin']);
  b.schreibeTitel('Zwei');
  await bis(() => b.stand().ziele.lokal.titel === 'Zwei', 'second title accepted');
  assert.deepEqual(f.titel.map((x) => x.konto), ['quelle', 'admin', 'admin'], 'the remembered account goes first');
  b.pruefeKeinGeheimnis();
});

test('without an admin password only the source account is tried', async (t) => {
  const f = await fake(t, () => [401, 'no']);
  const b = baue(t, [ziel('lokal', f.port)], { geheim: (k) => (k.art === 'quelle' ? QUELL : null) });
  await b.s.start();
  await live(b, 'lokal');
  b.schreibeTitel('Eins');
  await bis(() => b.stand().ziele.lokal.titel_hinweis, 'hint');
  assert.deepEqual(f.titel.map((x) => x.konto), ['quelle']);
});

test('both accounts refused: the hint is set, the target stays live and the audio keeps coming', async (t) => {
  const f = await fake(t, () => [401, 'no']);
  const b = baue(t, [ziel('lokal', f.port)]);
  await b.s.start();
  await live(b, 'lokal');
  b.schreibeTitel('Titel');
  const z = await bis(() => b.stand().ziele.lokal.titel_hinweis ? b.stand().ziele.lokal : null, 'titel_hinweis');
  assert.equal(z.titel_hinweis.grund, 'quelle_titel_nicht_moeglich');
  assert.equal(z.zustand, 'live');
  assert.equal(z.fehler, undefined);
  assert.equal(z.titel_moeglich, false);
  const put = f.verbindungen[0];
  const n = put.body.length;
  await bis(() => put.body.length > n + 3000, 'audio keeps coming after the refusal');
  assert.equal(b.stand().laeuft, true);
  assert.equal(b.stand().ziele.lokal.zustand, 'live');
  const aufrufe = f.titel.length;
  b.schreibeTitel('Noch ein Titel');
  await warte(ABSTAND + 4 * TAKT);
  assert.equal(f.titel.length, aufrufe, 'no more title calls to a target that refused');
  b.pruefeKeinGeheimnis();
});

test('the hint goes away when a later connect finds the server accepting titles (nachLive)', async (t) => {
  let zu = true;
  const f = await fake(t, () => (zu ? [403, 'no'] : [200, 'ok']));
  const b = baue(t, [ziel('lokal', f.port)]);
  await b.s.start();
  await live(b, 'lokal');
  b.schreibeTitel('Titel');
  await bis(() => b.stand().ziele.lokal.titel_hinweis, 'hint');
  zu = false;
  b.s.nachLive('lokal');
  await bis(() => b.stand().ziele.lokal.titel === 'Titel', 'accepted now');
  const z = b.stand().ziele.lokal;
  assert.equal(z.titel_hinweis, undefined);
  assert.equal(z.titel_moeglich, true);
});

test('a connection error is retried at the next window, three tries at most, and sets no hint', async (t) => {
  const f = await fake(t, () => 'kappe');
  const b = baue(t, [ziel('lokal', f.port)]);
  await b.s.start();
  await live(b, 'lokal');
  b.schreibeTitel('Titel');
  await bis(() => f.titel.length >= 3, 'three tries');
  await warte(2 * ABSTAND + 4 * TAKT);
  assert.equal(f.titel.length, 3, 'exactly three tries per title');
  const z = b.stand().ziele.lokal;
  assert.equal(z.titel_hinweis, undefined);
  assert.equal(z.zustand, 'live');
  assert.equal(b.stand().laeuft, true);
  b.schreibeTitel('Neuer Titel');
  await bis(() => f.titel.length >= 4, 'a new title is tried again');
  assert.equal(f.titel[3].song, 'Neuer Titel');
});

test('a retry after an error succeeds when the server is back', async (t) => {
  const f = await fake(t, (_a, n) => (n === 1 ? 'kappe' : [200, 'ok']));
  const b = baue(t, [ziel('lokal', f.port)]);
  await b.s.start();
  await live(b, 'lokal');
  b.schreibeTitel('Titel');
  await bis(() => b.stand().ziele.lokal.titel === 'Titel', 'accepted at the second try');
  assert.equal(f.titel.length, 2);
});

test('two changes inside one window: the first goes at once, only the last one goes when the window opens', async (t) => {
  const f = await fake(t);
  const b = baue(t, [ziel('lokal', f.port)]);
  await b.s.start();
  await live(b, 'lokal');
  b.schreibeTitel('A');
  await bis(() => f.titel.length === 1, 'A sent');
  b.schreibeTitel('B');
  await warte(2 * TAKT);
  b.schreibeTitel('C');
  await bis(() => f.titel.length === 2, 'C sent when the window opens');
  assert.deepEqual(f.titel.map((x) => x.song), ['A', 'C']);
});

test('nachLive sends the last title again once, also inside the throttle window', async (t) => {
  const f = await fake(t);
  const b = baue(t, [ziel('lokal', f.port)]);
  await b.s.start();
  await live(b, 'lokal');
  b.schreibeTitel('Der Titel');
  await angekommen(b, 'Der Titel');
  b.s.nachLive('lokal');
  await bis(() => f.titel.length === 2, 'sent again after the new connect');
  assert.equal(f.titel[1].song, 'Der Titel');
  await warte(2 * ABSTAND);
  assert.equal(f.titel.length, 2, 'only once');
});

test('nachLive keeps one update per target in flight: three immediate calls make one resend', async (t) => {
  const f = await fake(t);
  const b = baue(t, [ziel('lokal', f.port)]);
  await b.s.start();
  await live(b, 'lokal');
  b.schreibeTitel('X');
  await angekommen(b, 'X');
  for (let i = 0; i < 3; i++) b.s.nachLive('lokal');
  await bis(() => f.titel.length >= 2, 'a resend');
  await warte(ABSTAND + 4 * TAKT);
  assert.equal(f.titel.length, 2, 'one resend, the two calls that met an update in flight add nothing');
});

test('a reconnect while a title call is still in flight: the new connection gets the title once that call is answered', async (t) => {
  const f = await fake(t, (a, n) => (n === 1 ? 'halte' : [200, 'ok']));
  const b = baue(t, [ziel('lokal', f.port)], { rueckStufen: [0.02] });   // back again long before the held call times out
  await b.s.start();
  await live(b, 'lokal');
  b.schreibeTitel('Der Titel');
  await bis(() => f.titel.length === 1, 'the title call is at the server, not answered');
  f.puts[0].socket.destroy();                                            // the source connection is lost
  await bis(() => f.puts.length === 2 && b.stand().ziele.lokal.zustand === 'live', 'live again on a second connection');
  f.titel[0].antworte();
  await bis(() => f.titel.length === 2, 'the title goes to the new connection');
  assert.equal(f.titel[1].song, 'Der Titel');
  await warte(2 * ABSTAND);
  assert.equal(f.titel.length, 2, 'only once');
});

test('an Opus target never gets a title call (its titles travel in the stream) and the state shows the title', async (t) => {
  const f = await fake(t);
  const b = baue(t, [ziel('lokal', f.port, { mount: '/o.opus', profil: { ...PROFIL_VORGABE, format: 'opus', kbit: 96 } })]);
  await b.s.start();
  await live(b, 'lokal');
  b.schreibeTitel('Titel');
  await warte(ABSTAND + 4 * TAKT);
  await bis(() => b.stand().ziele.lokal.titel === 'Titel', 'the title is in the stream and in the state');
  assert.equal(f.titel.length, 0);
  assert.equal(b.stand().ziele.lokal.titel_moeglich, true);
  assert.equal(b.stand().ziele.lokal.titel_hinweis, undefined);
  assert.equal(b.stand().ziele.lokal.zustand, 'live');
});

test('a target that is not live gets no title call', async (t) => {
  const f = await fake(t, undefined, { antwortPut: 'HTTP/1.0 401 Unauthorized\r\n\r\n' });
  const f2 = await fake(t);
  const b = baue(t, [ziel('schlecht', f.port), ziel('gut', f2.port)]);
  await b.s.start();
  await live(b, 'gut');
  b.schreibeTitel('Titel');
  await bis(() => f2.titel.length === 1, 'the live target got it');
  assert.equal(f.titel.length, 0);
});

test('no secret form reaches the state file or an event, also when a server echoes it back in a status line', async (t) => {
  const f1 = await fake(t, undefined, { antwortPut: `HTTP/1.1 500 ${ADMIN} then pass=${ADMIN}\r\n\r\n` });
  const f2 = await fake(t, undefined, { antwortPut: `HTTP/1.1 500 ${basic('admin', ADMIN).slice(6)} ${ADMIN}\r\n\r\n` });
  const b = baue(t, [ziel('eins', f1.port), ziel('zwei', f2.port)]);
  await b.s.start();
  await bis(() => b.ereignisse.length === 1, 'the sender ended');
  const st = b.stand();
  assert.equal(st.ziele.eins.fehler.grund, 'quelle_server_fehler');
  assert.ok(!JSON.stringify(st).includes('pass=' + ADMIN));
  assert.match(JSON.stringify(st), /pass=\*\*\*/);
  b.pruefeKeinGeheimnis();
});
