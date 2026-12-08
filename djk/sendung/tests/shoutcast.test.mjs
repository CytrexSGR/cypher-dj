import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { QuellFehler } from '../icecast.ts';
import { ShoutcastQuelle, liesHoererShoutcast, parse7Html, setzeTitelShoutcast } from '../shoutcast.ts';
import { PROFIL_VORGABE } from '../profile.ts';
import { schwaerze } from './support/schwaerzen.mjs';
import { fakeShoutcast } from './fakes/shoutcast_v1.mjs';

// The Shoutcast v1 source client and the title and status calls against the fake v1 server (listeners on port L, sources on L + 1).
const PW = 'quell-geheim-4711';
const ADMIN = 'admin-geheim-0815';
const KOPF = { name: 'Test radio', genre: 'Techno', url: 'http://example.org/', oeffentlich: false };
const ZUGANG = { benutzer: 'source', passwort: PW };
const KURZ = { zeitueberschreitungMs: 400, nachKopfMs: 120 };

const ziel = (port, o = {}) => ({
  name: 'sc', typ: 'shoutcast', host: '127.0.0.1', port, sid: 1, tls: false, admin_benutzer: 'admin',
  profil: { ...PROFIL_VORGABE, kbit: 128 }, ausgewaehlt: true, agent_darf_starten: false, ...o,
});
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
async function bis(bedingung, text, ms = 3000) {
  const ende = Date.now() + ms;
  while (!bedingung()) {
    if (Date.now() > ende) assert.fail(`timeout waiting for: ${text}`);
    await warte(5);
  }
}
const fake = (t, o = {}) => fakeShoutcast(t, { passwort: PW, adminPasswort: ADMIN, ...o });
const quelle = (f, o = {}, kopf = KOPF, opt = KURZ, zugang = ZUGANG) => new ShoutcastQuelle(ziel(f.port, o), zugang, kopf, opt);
const scheitert = async (q) => { try { await q.verbinde(); } catch (e) { return e; } return assert.fail('the connect should have failed'); };

test('the handshake: password line first, nothing else before the answer, the header block after it, audio after the header block', async (t) => {
  const f = await fake(t, { halteOk: 250 });
  const q = quelle(f);
  const live = q.verbinde();
  await bis(() => f.quellen.length === 1 && f.quellen[0].roh.length > 0, 'the password line arrived');
  await warte(150);
  assert.equal(f.quellen[0].roh.toString('latin1'), `${PW}\n`, 'only the password line before the answer');
  assert.equal(q.schreibe(Buffer.from('audio')), false, 'no audio before the answer');
  await live;
  assert.equal(q.schreibe(Buffer.from('AUDIO-1')), true);
  await bis(() => f.quellen[0].body.length >= 7, 'audio arrived');
  const v = f.quellen[0];
  assert.deepEqual(v.kopf, [
    'icy-name:Test radio', 'icy-url:http://example.org/', 'icy-genre:Techno', 'icy-pub:0', 'icy-br:128', 'content-type:audio/mpeg',
  ]);
  assert.equal(v.body.toString(), 'AUDIO-1', 'the body is the audio and nothing else');
  q.schliesse();
});

test('the source connects to the target port plus one; an AAC profile sends audio/aacp; free text fields may be left out', async (t) => {
  const f = await fake(t);
  assert.equal(f.quellPort, f.port + 1);
  const q = quelle(f, { profil: { ...PROFIL_VORGABE, format: 'aac', kbit: 96 } }, { name: 'Nur Name', oeffentlich: true });
  await q.verbinde();
  await bis(() => f.quellen[0].kopf.length === 4, 'header block complete');
  assert.deepEqual(f.quellen[0].kopf, ['icy-name:Nur Name', 'icy-pub:1', 'icy-br:96', 'content-type:audio/aacp']);
  q.schliesse();
});

test('a line break inside a stream name cannot add a header line', async (t) => {
  const f = await fake(t);
  const q = quelle(f, {}, { name: 'a\r\nicy-evil:1', oeffentlich: false });
  await q.verbinde();
  await bis(() => f.quellen[0].kopf.length >= 4, 'header block complete');
  assert.ok(!f.quellen[0].kopf.some((l) => l.startsWith('icy-evil')), f.quellen[0].kopf.join('|'));
  q.schliesse();
});

test('extra icy lines inside the OK2 block are tolerated', async (t) => {
  const f = await fake(t, { extraKopf: ['icy-foo:1', 'icy-bar: baz'] });
  const q = quelle(f);
  await q.verbinde();
  assert.equal(q.schreibe(Buffer.from('x')), true);
  q.schliesse();
});

test('a stream id above 1 is sent as the password suffix :#<sid>; id 1 has none', async (t) => {
  const f = await fake(t);
  const a = quelle(f, { sid: 2 });
  await a.verbinde();
  assert.equal(f.quellen[0].erste, `${PW}:#2`);
  a.schliesse();
  const b = quelle(f, { sid: 1 });
  await b.verbinde();
  assert.equal(f.quellen[1].erste, PW);
  b.schliesse();
});

test('a password with a colon is refused before any connection', async (t) => {
  const f = await fake(t);
  const q = quelle(f, {}, KOPF, KURZ, { benutzer: 'source', passwort: 'ab:cd' });
  const e = await scheitert(q);
  assert.ok(e instanceof QuellFehler);
  assert.equal(e.grund, 'ziel_passwort_doppelpunkt');
  await warte(50);
  assert.equal(f.quellen.length, 0, 'no connection was made');
  assert.ok(!String(e.message).includes('ab:cd'));
});

test('failure shapes: a line with "pass" is a refused login, any other line or a close is a server error with the sanitised line', async (t) => {
  const f = await fake(t);
  const fall = async (modus, zeile) => { f.setzeModus(modus, zeile); return scheitert(quelle(f)); };
  let e = await fall('passwort_text');
  assert.deepEqual([e.grund, e.detail], ['quelle_anmeldung_abgelehnt', undefined]);
  e = await fall('zeile', 'Bad password');
  assert.equal(e.grund, 'quelle_anmeldung_abgelehnt');
  e = await fall('zeile', 'Invalid Password for stream');
  assert.equal(e.grund, 'quelle_anmeldung_abgelehnt');
  e = await fall('zeile', 'Source list is full');
  assert.deepEqual([e.grund, e.detail], ['quelle_server_fehler', 'Source list is full']);
  e = await fall('schliessen');
  assert.deepEqual([e.grund, e.detail], ['quelle_server_fehler', 'connection closed without an answer']);
  e = await fall('zeile', 'x'.repeat(300));
  assert.deepEqual([e.grund, e.detail.length], ['quelle_server_fehler', 80]);
  e = await fall('zeile', 'OK2 but not really');
  assert.equal(e.grund, 'quelle_server_fehler', 'OK2 must be the whole first line');
});

test('a server that echoes the password back is a server error whose detail carries no password', async (t) => {
  const f = await fake(t, { modus: 'echo' });
  const e = await scheitert(quelle(f));
  assert.equal(e.grund, 'quelle_server_fehler');
  const text = `${e.message} ${e.detail}`;
  assert.ok(!text.includes(PW), schwaerze(text, [PW]));
  assert.ok(!text.includes(Buffer.from(`source:${PW}`).toString('base64')));
});

test('silence from the server is a timeout; a closed port is not reachable; the connect never reaches the audio phase', async (t) => {
  const f = await fake(t, { modus: 'stille' });
  const q = quelle(f);
  const von = Date.now();
  const e = await scheitert(q);
  assert.equal(e.grund, 'quelle_zeitueberschreitung');
  assert.ok(Date.now() - von >= 350 && Date.now() - von < 3000);
  assert.equal(q.schreibe(Buffer.from('x')), false);
  const frei = net.createServer();
  await new Promise((ok) => frei.listen(0, '127.0.0.1', ok));
  const tot = frei.address().port;
  await new Promise((ok) => frei.close(ok));
  const e2 = await scheitert(new ShoutcastQuelle(ziel(tot - 1), ZUGANG, KOPF, KURZ));
  assert.equal(e2.grund, 'quelle_nicht_erreichbar');
});

test('a source port above 65535 (target port 65535) is not reachable, no connect is tried', async () => {
  const e = await scheitert(new ShoutcastQuelle(ziel(65535), ZUGANG, KOPF, KURZ));
  assert.deepEqual([e.grund, e.detail], ['quelle_nicht_erreichbar', 'source port out of range']);
});

test('a taken source slot (the 403 text after the header block) is quelle_mount_belegt', async (t) => {
  const f = await fake(t, { modus: 'belegt' });
  const e = await scheitert(quelle(f));
  assert.equal(e.grund, 'quelle_mount_belegt');
});

test('after the answer the server closing is reported once as lost; our own close reports null; a refused connect reports no end', async (t) => {
  const f = await fake(t);
  const q = quelle(f);
  const enden = [];
  q.on('ende', (x) => enden.push(x));
  await q.verbinde();
  f.schliesse();
  await bis(() => enden.length === 1, 'ende');
  assert.equal(enden[0].grund, 'quelle_nicht_erreichbar');
  assert.equal(q.schreibe(Buffer.from('x')), false);
  const q2 = quelle(f);
  const e2 = [];
  q2.on('ende', (x) => e2.push(x));
  await q2.verbinde();
  q2.schliesse();
  q2.schliesse();
  await bis(() => e2.length === 1, 'own ende');
  assert.equal(e2[0], null);
  f.setzeModus('schliessen');
  const q3 = quelle(f);
  const e3 = [];
  q3.on('ende', (x) => e3.push(x));
  await scheitert(q3);
  await warte(80);
  assert.deepEqual(e3, []);
});

test('the client connects once', async (t) => {
  const f = await fake(t);
  const q = quelle(f);
  await q.verbinde();
  await assert.rejects(q.verbinde(), /once/);
  q.schliesse();
});

test('the title call: admin.cgi with sid, mode, charset UTF-8 and the admin password; the umlaut title reads back byte-equal', async (t) => {
  const f = await fake(t);
  const titel = "Café Ölmühle – Rock 'n' Roll & #1 / 100%";
  const z = ziel(f.port, { sid: 3 });
  assert.equal(await setzeTitelShoutcast(z, titel, ADMIN), 'ok');
  assert.equal(f.titel.length, 1);
  assert.equal(f.titel[0].song, titel);
  assert.equal(f.titel[0].charset, 'UTF-8');
  assert.equal(f.titel[0].sid, '3');
  const a = f.admin[0];
  assert.equal(a.pfad, '/admin.cgi');
  assert.equal(a.query.get('mode'), 'updinfo');
  assert.ok(!/^Authorization:/mi.test(a.header), 'the password travels in the query, not as Basic credentials');
});

test('the title call: no admin password sends no request; a wrong password or a missing page is nicht_moeglich; a dead port is fehler', async (t) => {
  const f = await fake(t);
  assert.equal(await setzeTitelShoutcast(ziel(f.port), 'T', null), 'nicht_moeglich');
  assert.equal(await setzeTitelShoutcast(ziel(f.port), 'T', ''), 'nicht_moeglich');
  assert.equal(f.admin.length, 0, 'nothing was sent without a password');
  assert.equal(await setzeTitelShoutcast(ziel(f.port), 'T', 'falsch'), 'nicht_moeglich');
  const g = await fake(t, { adminStatus: () => [404, 'x'] });
  assert.equal(await setzeTitelShoutcast(ziel(g.port), 'T', ADMIN), 'nicht_moeglich');
  const h = await fake(t, { adminStatus: () => [500, 'x'] });
  assert.equal(await setzeTitelShoutcast(ziel(h.port), 'T', ADMIN), 'fehler');
  const frei = net.createServer();
  await new Promise((ok) => frei.listen(0, '127.0.0.1', ok));
  const tot = frei.address().port;
  await new Promise((ok) => frei.close(ok));
  assert.equal(await setzeTitelShoutcast(ziel(tot), 'T', ADMIN, { zeitMs: 500 }), 'fehler');
});

test('/7.html: the first field is the number of listeners; anything else is null', () => {
  const seite = (feld) => `<HTML><meta http-equiv="Pragma" content="no-cache"></head><body>${feld}</body></HTML>`;
  assert.equal(parse7Html(seite('3,1,5,100,3,128,Some Song')), 3);
  assert.equal(parse7Html(seite('0,0,0,100,0,128,')), 0);
  assert.equal(parse7Html(seite(' 12 ,1,12,100,12,128,Song, with commas')), 12);
  for (const schlecht of ['', 'Not found', seite(''), seite('x,1,2'), seite('-1,1'), seite('1.5,1'), seite('99999999999,1'), seite(',1,2')]) {
    assert.equal(parse7Html(schlecht), null, schlecht);
  }
});

test('/7.html is asked with a Mozilla user agent and the stream id when it is above 1; a failing page is null', async (t) => {
  const f = await fake(t, { hoerer: 7 });
  assert.equal(await liesHoererShoutcast(ziel(f.port)), 7);
  assert.match(f.admin[0].ua, /^Mozilla/);
  assert.equal(f.admin[0].roh, '/7.html', 'sid 1 needs no parameter');
  f.setzeHoerer(2);
  assert.equal(await liesHoererShoutcast(ziel(f.port, { sid: 4 })), 2);
  assert.equal(f.admin[1].roh, '/7.html?sid=4');
  assert.ok(!f.admin.some((a) => /pass=/.test(a.roh)), 'no password in the status request');
  const g = await fake(t, { adminStatus: () => [404, 'x'] });
  assert.equal(await liesHoererShoutcast(ziel(g.port)), null);
});
