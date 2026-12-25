import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Rueckweg, Sender, AusgangsPuffer } from '../sender.ts';
import { IcecastQuelle } from '../icecast.ts';
import { ShoutcastQuelle } from '../shoutcast.ts';
import { fakeIcecast } from './support/fake_icecast.mjs';
import { SCHNELL, TAKT, baue, bis, warte, ziel } from './support/sender_setup.mjs';
import { PROFIL_VORGABE } from '../profile.ts';

// Reconnect, dropout counting and the studio wait of the sender: fake tap, real ffmpeg, fake Icecast servers on loopback port 0.
// The backoff steps and the long limits are shortened through SenderOptionen; the logic under test is the same as with the real constants.

const OK = 'HTTP/1.0 200 OK\r\n\r\n';
const ADMIN_OK = 'HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok';
const NEIN401 = 'HTTP/1.0 401 Unauthorized\r\n\r\n';
const NEIN403 = 'HTTP/1.0 403 Forbidden\r\n\r\n';

test('Rueckweg: the steps 1, 2, 4, 8, 16, 30 s, the last one repeats, stabil() starts again from the first', () => {
  const r = new Rueckweg([1, 2, 4, 8, 16, 30], () => 0.5);
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8].map(() => r.naechste()), [1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]);
  r.stabil();
  assert.equal(r.naechste(), 1000);
  assert.equal(r.naechste(), 2000);
});

test('Rueckweg: the default steps are 1, 2, 4, 8, 16, 30 s and the jitter stays within plus and minus 20 percent', () => {
  const tief = new Rueckweg(undefined, () => 0);
  const hoch = new Rueckweg(undefined, () => 1);
  const schritte = [1000, 2000, 4000, 8000, 16000, 30000];
  for (const s of schritte) {
    assert.equal(Math.round(tief.naechste()), Math.round(s * 0.8));
    assert.equal(Math.round(hoch.naechste()), Math.round(s * 1.2));
  }
  const echt = new Rueckweg();
  for (let i = 0; i < 50; i++) { const ms = echt.naechste(); assert.ok(ms >= 800 && ms <= 36000, `delay ${ms}`); }
});

test('AusgangsPuffer keeps the newest bytes up to the limit and drops older ones', () => {
  const p = new AusgangsPuffer(10);
  p.schiebe(Buffer.from('aaaa'));
  p.schiebe(Buffer.from('bbbb'));
  assert.equal(p.groesse, 8);
  p.schiebe(Buffer.from('cccc'));
  assert.equal(p.groesse, 10, 'never above the limit');
  assert.equal(p.nimm().toString(), 'aabbbbcccc', 'the oldest bytes went first');
  assert.equal(p.groesse, 0);
  p.schiebe(Buffer.from('0123456789ABCDEF'));
  assert.equal(p.nimm().toString(), '6789ABCDEF', 'a single chunk above the limit keeps its tail');
});

test('the limit of the queue is two seconds of the profile bitrate', async (t) => {
  const f = await fakeIcecast(t, { halten: true });
  const b = baue(t, [ziel('lokal', f.port, { profil: { ...ziel('x', 1).profil, kbit: 128 } })], { opt: SCHNELL });
  await b.s.start();
  await warte(1500);
  // The server did not answer: the target stays connecting and everything the encoder made while waiting is held in the queue, at most 2 s of 128 kbit/s.
  assert.equal(b.stand().ziele.lokal.zustand, 'connecting');
  const max = Math.round((128 * 1000 / 8) * 2);
  assert.ok(b.s.warteschlangeBytes('lokal') <= max, `queue ${b.s.warteschlangeBytes('lokal')} bytes, limit ${max}`);
  assert.ok(b.s.warteschlangeBytes('lokal') > max * 0.5, 'and it did hold audio');
  f.antworte();
  await bis(() => b.stand()?.ziele.lokal?.zustand === 'live', 'live');
});

test('a first connect that fails stays failed: no retry', async (t) => {
  const f = await fakeIcecast(t, { antwort: 'HTTP/1.0 500 Internal Server Error\r\n\r\n' });
  const g = await fakeIcecast(t);
  const b = baue(t, [ziel('kaputt', f.port), ziel('gut', g.port)], { opt: SCHNELL });
  await b.s.start();
  await bis(() => b.stand()?.ziele.kaputt?.zustand === 'failed', 'failed');
  assert.equal(b.stand().ziele.kaputt.fehler.grund, 'quelle_server_fehler');
  await warte(700);
  assert.equal(f.puts.length, 1, 'the server saw one connect only');
  assert.deepEqual(b.zustaende('kaputt'), ['connecting', 'failed']);
});

test('a refusal of the credentials is not retried, at the first connect and after the target was live', async (t) => {
  const erst = await fakeIcecast(t, { antwort: NEIN401 });
  const nachher = await fakeIcecast(t, { antwort: [OK, NEIN401] });
  const gut = await fakeIcecast(t);
  const b = baue(t, [ziel('erst', erst.port), ziel('nachher', nachher.port), ziel('gut', gut.port)], { opt: SCHNELL });
  await b.s.start();
  await bis(() => b.stand()?.ziele.nachher?.zustand === 'live', 'nachher live');
  nachher.trenne();
  await bis(() => b.stand()?.ziele.nachher?.zustand === 'failed', 'nachher failed');
  assert.equal(b.stand().ziele.nachher.fehler.grund, 'quelle_anmeldung_abgelehnt');
  assert.equal(b.stand().ziele.erst.fehler.grund, 'quelle_anmeldung_abgelehnt');
  await warte(800);
  assert.equal(erst.puts.length, 1);
  assert.equal(nachher.puts.length, 2, 'one reconnect try, then no more');
  assert.deepEqual(b.zustaende('nachher'), ['connecting', 'live', 'reconnecting', 'failed']);
  assert.equal(b.stand().laeuft, true, 'the third target keeps the broadcast alive');
});

test('a drop after live reconnects by itself: one counted dropout, the state goes reconnecting and live again, no failed in between', async (t) => {
  const f = await fakeIcecast(t);
  const b = baue(t, [ziel('lokal', f.port)], { opt: SCHNELL });
  await b.s.start();
  await bis(() => b.stand()?.ziele.lokal?.zustand === 'live', 'live');
  f.trenne();
  await bis(() => f.puts.length === 2 && b.stand()?.ziele.lokal?.zustand === 'live', 'live again on a second connection');
  const st = b.stand();
  assert.equal(st.ziele.lokal.abbrueche, 1);
  assert.equal(st.ziele.lokal.abbruch_zeiten.length, 1);
  assert.equal(st.laeuft, true);
  assert.deepEqual(b.zustaende('lokal'), ['connecting', 'live', 'reconnecting', 'live']);
  const v = f.puts[1];
  const vorher = v.body.length;
  await bis(() => v.body.length > vorher + 2000, 'audio flows on the new connection');
  assert.deepEqual(b.enden, []);
  b.pruefeKeinGeheimnis();
});

test('every drop is counted and only the last ten times are kept', async (t) => {
  const f = await fakeIcecast(t);
  const b = baue(t, [ziel('lokal', f.port)], { opt: { rueckStufen: [0.02], zufall: () => 0.5 } });
  await b.s.start();
  for (let i = 1; i <= 12; i++) {
    await bis(() => b.stand()?.ziele.lokal?.zustand === 'live' && f.puts.length === i, `live on connection ${i}`);
    f.trenne();
  }
  await bis(() => b.stand()?.ziele.lokal?.abbrueche === 12, 'twelve dropouts');
  assert.equal(b.stand().ziele.lokal.abbruch_zeiten.length, 10);
});

test('a title that exists is sent again after a reconnect (the server starts with its default title)', async (t) => {
  const titel = [];
  const f = await fakeIcecast(t, {
    antwort: (v) => {
      if (v.kopf.startsWith('GET ')) { titel.push(new URL(`http://x${v.kopf.split(' ')[1]}`).searchParams.get('song')); return ADMIN_OK; }
      return OK;
    },
  });
  const b = baue(t, [ziel('lokal', f.port)], { opt: { ...SCHNELL, titelAbstandMs: 100 } });
  fs.mkdirSync(`${b.ordner}/shm`, { recursive: true });
  fs.writeFileSync(b.titelDatei, JSON.stringify({ titel: 'Erster Titel' }));
  await b.s.start();
  await bis(() => titel.length === 1, 'the title went out at the connect');
  f.trenne();
  await bis(() => f.puts.length === 2 && titel.length === 2, 'the title went out again after the reconnect');
  assert.deepEqual(titel, ['Erster Titel', 'Erster Titel']);
});

test('403 after live: retried with the backoff, live again, never failed (scripted 200, 403, 403, 200)', async (t) => {
  const f = await fakeIcecast(t, { antwort: [OK, NEIN403, NEIN403, OK] });
  const b = baue(t, [ziel('lokal', f.port)], { opt: SCHNELL });
  await b.s.start();
  await bis(() => b.stand()?.ziele.lokal?.zustand === 'live', 'live');
  f.trenne();
  await bis(() => f.puts.length === 4 && b.stand()?.ziele.lokal?.zustand === 'live', 'live on the fourth connect');
  assert.deepEqual(b.zustaende('lokal'), ['connecting', 'live', 'reconnecting', 'live']);
  assert.equal(b.stand().ziele.lokal.abbrueche, 1, 'refused tries are no new dropouts');
});

test('403 for longer than the window after live ends failed with quelle_mount_belegt', async (t) => {
  const f = await fakeIcecast(t, { antwort: [OK, NEIN403] });
  const b = baue(t, [ziel('lokal', f.port)], { opt: { ...SCHNELL, mountBelegtMs: 600 } });
  await b.s.start();
  await bis(() => b.stand()?.ziele.lokal?.zustand === 'live', 'live');
  const t0 = Date.now();
  f.trenne();
  await bis(() => b.stand()?.ziele.lokal?.zustand === 'failed' || b.enden.length > 0, 'failed');
  const dauer = Date.now() - t0;
  assert.ok(dauer >= 500, `failed after ${dauer} ms, the window is 600 ms`);
  assert.equal(b.stand().ziele.lokal.fehler.grund, 'quelle_mount_belegt');
  assert.equal(b.stand().beendet.grund, 'quelle_mount_belegt');
  assert.deepEqual(b.zustaende('lokal'), ['connecting', 'live', 'reconnecting', 'failed']);
});

test('the window of 403 retries is 90 seconds in the default configuration', () => {
  const quelle = fs.readFileSync(new URL('../sender.ts', import.meta.url), 'utf8');
  assert.match(quelle, /MOUNT_BELEGT_MS\s*=\s*90_?000/);
  assert.match(quelle, /STUDIO_WARTE_MS\s*=\s*10 \* 60_?000/);
  assert.match(quelle, /STABIL_MS\s*=\s*60_?000/);
});

test('a server that is gone for a while: reconnecting with backoff until it is back, then live without any action', async (t) => {
  const f = await fakeIcecast(t);
  const b = baue(t, [ziel('lokal', f.port)], { opt: SCHNELL });
  await b.s.start();
  await bis(() => b.stand()?.ziele.lokal?.zustand === 'live', 'live');
  f.nimmAn = false;
  f.trenne();
  await bis(() => b.stand()?.ziele.lokal?.zustand === 'reconnecting', 'reconnecting');
  await warte(500);
  assert.equal(b.stand().ziele.lokal.zustand, 'reconnecting');
  assert.equal(b.stand().ziele.lokal.abbrueche, 1, 'one outage is one dropout, however many tries it takes');
  f.nimmAn = true;
  await bis(() => b.stand()?.ziele.lokal?.zustand === 'live', 'live again');
  assert.equal(b.stand().ziele.lokal.abbrueche, 1);
  assert.equal(b.stand().laeuft, true);
});

test('the backoff restarts from the first step after a stable minute (the clock is injected)', async (t) => {
  const f = await fakeIcecast(t);
  let jetzt = 1_000_000;
  const b = baue(t, [ziel('lokal', f.port)], { opt: { rueckStufen: [0.1, 0.6], zufall: () => 0.5, jetzt: () => jetzt } });
  await b.s.start();
  await bis(() => b.stand()?.ziele.lokal?.zustand === 'live', 'live');
  f.nimmAn = false;
  f.trenne();
  await bis(() => b.stand()?.ziele.lokal?.zustand === 'reconnecting', 'reconnecting');
  await warte(400);                                  // the first step (0.1 s) passed, the second one (0.6 s) is the next
  f.nimmAn = true;
  await bis(() => b.stand()?.ziele.lokal?.zustand === 'live', 'live again');
  jetzt += 61_000;                                   // a stable minute
  await warte(3 * TAKT);
  const t0 = Date.now();
  f.trenne();
  await bis(() => f.puts.length === 3, 'third connect');
  assert.ok(Date.now() - t0 < 500, `the first step (0.1 s) applies again, not the second (0.6 s): ${Date.now() - t0} ms`);
});

for (const weg of ['stopp_ziele', 'stopp']) {
  test(`stop (${weg}) during reconnecting leaves no timer: no further connect, the sender ends`, async (t) => {
    const f = await fakeIcecast(t);
    const b = baue(t, [ziel('lokal', f.port)], { opt: { rueckStufen: [0.4], zufall: () => 0.5 } });
    await b.s.start();
    await bis(() => b.stand()?.ziele.lokal?.zustand === 'live', 'live');
    f.nimmAn = false;
    f.trenne();
    await bis(() => b.stand()?.ziele.lokal?.zustand === 'reconnecting', 'reconnecting');
    const verbindungen = f.verbindungen.length;
    fs.writeFileSync(b.steuerDatei, JSON.stringify(weg === 'stopp' ? { stopp: true } : { stopp_ziele: ['lokal'] }));
    await bis(() => b.enden.length === 1, 'the sender ended');
    assert.equal(b.enden[0], null, 'a clean stop');
    f.nimmAn = true;
    await warte(1200);
    assert.equal(f.verbindungen.length, verbindungen, 'no connect after the stop');
    assert.equal(b.stand().laeuft, false);
    const um = b.stand().aktualisiert_ms;
    await warte(4 * TAKT);
    assert.equal(b.stand().aktualisiert_ms, um, 'the state is not written any more: the tick timer is gone');
  });
}

test('the tap ending while the studio is awaited ends the sender once with sendung_studio_fehlt and leaves no timer', async (t) => {
  const f = await fakeIcecast(t);
  const b = baue(t, [ziel('lokal', f.port)], { tapArgs: ['--warte-nach', '0.4', '--warte-fuer', '60', '--ende-nach', '1.2', '--ende-code', '3'] });
  await b.s.start();
  await bis(() => b.stand()?.ziele.lokal?.zustand === 'waiting_for_studio', 'waiting for the studio');
  await bis(() => b.enden.length === 1, 'the sender ended');
  assert.equal(b.enden[0], 'sendung_studio_fehlt');
  assert.equal(b.stand().beendet.grund, 'sendung_studio_fehlt');
  assert.match(b.stand().beendet.detail, /3/);
  await warte(800);
  assert.equal(b.enden.length, 1, 'the end is reported once');
  const um = b.stand().aktualisiert_ms;
  await warte(4 * TAKT);
  assert.equal(b.stand().aktualisiert_ms, um, 'no timer writes the state after the end');
  assert.equal(f.puts[0].zu, true);
});

test('a stalled tap keeps the mount connected: waiting_for_studio, silence goes on, then live again with no new connection and no title resend', async (t) => {
  const titel = [];
  const f = await fakeIcecast(t, {
    antwort: (v) => {
      if (v.kopf.startsWith('GET /admin/stats.xml')) return ADMIN_OK;       // the listener poll is not a title call
      if (v.kopf.startsWith('GET ')) { titel.push(1); return ADMIN_OK; }
      return OK;
    },
  });
  const b = baue(t, [ziel('lokal', f.port)], { tapArgs: ['--warte-nach', '1', '--warte-fuer', '2'], opt: { titelAbstandMs: 100 } });
  fs.mkdirSync(`${b.ordner}/shm`, { recursive: true });
  fs.writeFileSync(b.titelDatei, JSON.stringify({ titel: 'Ein Titel' }));
  await b.s.start();
  await bis(() => b.stand()?.ziele.lokal?.zustand === 'waiting_for_studio', 'waiting_for_studio');
  assert.equal(b.stand().abgriff.zustand, 'warte');
  const v = f.puts[0];
  const a = v.body.length;
  await warte(700);
  assert.ok(v.body.length > a + 4000, `bytes keep arriving during the wait (${v.body.length - a} in 0.7 s): the listener read continues`);
  await bis(() => b.stand()?.ziele.lokal?.zustand === 'live', 'live again');
  assert.equal(f.puts.length, 1, 'the connection never closed');
  assert.equal(b.stand().ziele.lokal.abbrueche, 0);
  assert.deepEqual(b.zustaende('lokal'), ['connecting', 'live', 'waiting_for_studio', 'live']);
  await warte(500);
  assert.equal(titel.length, 1, 'the title was not sent again');
  assert.equal(b.stand().laeuft, true);
});

test('the silence is digital silence at real-time pace', async (t) => {
  const f = await fakeIcecast(t);
  const b = baue(t, [ziel('lokal', f.port)], { tapArgs: ['--warte-nach', '0.5', '--warte-fuer', '60'] });
  await b.s.start();
  await bis(() => b.stand()?.ziele.lokal?.zustand === 'waiting_for_studio', 'waiting');
  await warte(700);
  assert.ok(b.stand().pegel_db <= -200, `level ${b.stand().pegel_db} dBFS`);
  const v = f.puts[0];
  const a = v.body.length;
  await warte(2000);
  const rate = ((v.body.length - a) * 8) / 2 / 1000;
  assert.ok(rate > 128 * 0.5 && rate < 128 * 1.6, `${rate.toFixed(0)} kbit/s of silence for a 128 kbit/s profile`);
});

test('a target that is connecting or reconnecting while the tap waits keeps its state and its backoff', async (t) => {
  const f = await fakeIcecast(t, { antwort: [OK, 'kappe', 'kappe', 'kappe', 'kappe', 'kappe', 'kappe'] });
  const b = baue(t, [ziel('lokal', f.port)], { tapArgs: ['--warte-nach', '0.8', '--warte-fuer', '1'], opt: { rueckStufen: [0.1, 0.1], zufall: () => 0.5 } });
  await b.s.start();
  await bis(() => b.stand()?.ziele.lokal?.zustand === 'live', 'live');
  f.trenne();
  await bis(() => b.stand()?.ziele.lokal?.zustand === 'reconnecting', 'reconnecting');
  await bis(() => b.stand()?.abgriff.zustand === 'warte', 'the tap waits');
  assert.notEqual(b.stand().ziele.lokal.zustand, 'waiting_for_studio');
  assert.ok(['reconnecting', 'connecting'].includes(b.stand().ziele.lokal.zustand));
  assert.ok(!b.zustaende('lokal').includes('waiting_for_studio'));
});

test('10 minutes of waiting end the sender with sendung_studio_fehlt (the limit is shortened for the test)', async (t) => {
  const f = await fakeIcecast(t);
  const b = baue(t, [ziel('lokal', f.port)], { tapArgs: ['--warte-nach', '0.3', '--warte-fuer', '60'], opt: { studioWarteMs: 1200 } });
  await b.s.start();
  await bis(() => b.stand()?.ziele.lokal?.zustand === 'waiting_for_studio', 'waiting');
  const t0 = Date.now();
  await bis(() => b.enden.length === 1, 'the sender ended after the limit');
  const dauer = Date.now() - t0;
  assert.ok(dauer >= 800 && dauer < 4000, `${dauer} ms after the wait began`);
  assert.equal(b.enden[0], 'sendung_studio_fehlt');
  assert.match(b.stand().beendet.detail, /minutes|limit/);
  b.pruefeKeinGeheimnis();
});

test('the wait limit counts from the warte line and a liest line cancels it', async (t) => {
  const f = await fakeIcecast(t);
  const b = baue(t, [ziel('lokal', f.port)], { tapArgs: ['--warte-nach', '0.3', '--warte-fuer', '0.6'], opt: { studioWarteMs: 1500 } });
  await b.s.start();
  await bis(() => b.stand()?.ziele.lokal?.zustand === 'live' && b.zustaende('lokal').includes('waiting_for_studio'), 'waited and live again');
  await warte(2000);
  assert.equal(b.stand().laeuft, true, 'the cancelled limit did not fire');
  assert.deepEqual(b.enden, []);
});

test('a target that reconnects while the tap waits comes back as waiting_for_studio and then live', async (t) => {
  const f = await fakeIcecast(t);
  const b = baue(t, [ziel('lokal', f.port)], { tapArgs: ['--warte-nach', '0.6', '--warte-fuer', '1.6'], opt: { rueckStufen: [0.1], zufall: () => 0.5 } });
  await b.s.start();
  await bis(() => b.stand()?.ziele.lokal?.zustand === 'waiting_for_studio', 'waiting');
  f.trenne();
  await bis(() => f.puts.length === 2, 'reconnect');
  await bis(() => b.stand()?.ziele.lokal?.zustand === 'waiting_for_studio' && f.puts.length === 2, 'waiting again on the new connection');
  await bis(() => b.stand()?.ziele.lokal?.zustand === 'live', 'live after the studio is back');
  assert.equal(b.stand().ziele.lokal.abbrueche, 1);
});

test('a server that stops reading: the bitrate counts only what left our socket, after seconds of backlog the target reconnects', async (t) => {
  const f = await fakeIcecast(t);
  const b = baue(t, [ziel('lokal', f.port)], { opt: { ...SCHNELL, stauSekunden: 4, bitrateFensterMs: 1500 } });
  await b.s.start();
  await bis(() => (b.stand()?.ziele.lokal?.kbit_s ?? 0) > 50, 'audio flows');
  // the network path is gone without a reset: whatever is written stays queued on our side
  const q = b.s.ziele.get('lokal').quelle;
  let stau = 0;
  q.schreibe = (d) => { stau += d.length; return false; };
  q.ausstehend = () => stau;
  await bis(() => b.stand()?.ziele.lokal?.zustand === 'live' && b.stand().ziele.lokal.kbit_s === 0, 'nothing leaves: no bitrate is shown');
  await bis(() => b.stand()?.ziele.lokal?.abbrueche === 1, 'the stalled connection is given up');
  await bis(() => b.stand()?.ziele.lokal?.zustand === 'live' && f.puts.length === 2, 'connected again');
});

test('IcecastQuelle and ShoutcastQuelle tell what is still queued for a server that does not read', async (t) => {
  const f = await fakeIcecast(t, { antwort: (v) => { v.socket.pause(); return OK; } });
  const q = new IcecastQuelle(ziel('lokal', f.port), { benutzer: 'source', passwort: 'x' }, { name: 'n', oeffentlich: false });
  await q.verbinde();
  t.after(() => q.schliesse());
  assert.equal(q.ausstehend(), 0);
  for (let i = 0; i < 20; i++) q.schreibe(Buffer.alloc(1 << 20));
  await warte(200);
  assert.ok(q.ausstehend() > 1 << 20, `${q.ausstehend()} bytes queued`);
  assert.equal(typeof ShoutcastQuelle.prototype.ausstehend, 'function');
});

test('what the kernel has taken but the server has not received counts as queued', async (t) => {
  const f = await fakeIcecast(t, { antwort: (v) => { v.socket.pause(); return OK; } });
  const q = new IcecastQuelle(ziel('lokal', f.port), { benutzer: 'source', passwort: 'x' }, { name: 'n', oeffentlich: false });
  await q.verbinde();
  t.after(() => q.schliesse());
  // 4 MiB: the server's kernel takes about 1 MiB, the rest fits into our send buffer. The node queue alone stays empty then: at audio bit rates
  // a stall would be seen only when that buffer is full.
  for (let i = 0; i < 128; i++) q.schreibe(Buffer.alloc(32 << 10));
  await warte(400);
  assert.ok(q.ausstehend() > 2 << 20, `${q.ausstehend()} bytes queued`);
});

test('Sender is exported with the new timing options (type check by use)', () => {
  assert.equal(typeof Sender, 'function');
});

// A new source connection of an Ogg Opus mount needs the header pages (OpusHead, OpusTags), which the encoder writes only when it starts.
const opusZiel = (port) => ziel('lokal', port, { mount: '/o.opus', profil: { ...PROFIL_VORGABE, format: 'opus', kbit: 96 } });

test('an Opus target gets the Ogg header pages again after a reconnect', async (t) => {
  const f = await fakeIcecast(t);
  const b = baue(t, [opusZiel(f.port)], { opt: SCHNELL });
  await b.s.start();
  await bis(() => f.puts[0]?.body.includes('OpusHead'), 'the first connection has the headers');
  await warte(2500);                                  // longer than the buffer holds
  f.trenne();
  await bis(() => f.puts.length === 2 && b.stand()?.ziele.lokal?.zustand === 'live', 'live again');
  await bis(() => f.puts[1].body.includes('OpusHead'), 'the second connection has the headers', 8000);
  assert.equal(f.puts[1].body.subarray(0, 4).toString(), 'OggS', 'and starts with a page, not with the middle of the old stream');
});

test('an Opus target whose first connect takes longer than the buffer holds still gets the header pages', async (t) => {
  const f = await fakeIcecast(t, { halten: true });
  const b = baue(t, [opusZiel(f.port)], { opt: SCHNELL });
  await b.s.start();
  await bis(() => f.puts.length === 1, 'the PUT is at the server');
  await warte(3500);
  f.antworte();
  await bis(() => f.puts[0].body.includes('OpusHead'), 'the headers arrive', 8000);
  assert.equal(f.puts[0].body.subarray(0, 4).toString(), 'OggS');
});
