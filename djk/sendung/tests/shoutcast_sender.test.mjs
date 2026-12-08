import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SendungFehler } from '../sender.ts';
import { macheQuelle } from '../source.ts';
import { IcecastQuelle } from '../icecast.ts';
import { ShoutcastQuelle } from '../shoutcast.ts';
import { PROFIL_VORGABE } from '../profile.ts';
import { fakeIcecast } from './support/fake_icecast.mjs';
import { ADMIN_PW, GEHEIM, PW, SCHNELL, baue, bis, warte, ziel } from './support/sender_setup.mjs';
import { fakeShoutcast } from './fakes/shoutcast_v1.mjs';

// The sender with Shoutcast v1 targets: fake tap, real ffmpeg, the fake v1 server on loopback. Titles and listeners go through the admin calls
// of the listener port; the source goes to the port plus one.
const KURZ = { nachKopfMs: 100 };
const TITEL = "Café Ölmühle – Rock 'n' Roll & #1";

const fake = (t, o = {}) => fakeShoutcast(t, { passwort: PW, adminPasswort: ADMIN_PW, ...o });
const sc = (name, port, o = {}) => {
  const z = ziel(name, port, { typ: 'shoutcast', sid: 1, ...o });
  delete z.mount;
  delete z.quell_benutzer;
  return z;
};
const live = (b, name) => bis(() => b.stand()?.ziele[name]?.zustand === 'live', `${name} is live`);
const schreibeTitel = (b, titel) => {
  fs.mkdirSync(path.dirname(b.titelDatei), { recursive: true });
  fs.writeFileSync(b.titelDatei, JSON.stringify({ titel, quelle: 'deck', ms: Date.now() }));
};
const OPT = { quellOptionen: KURZ, titelAbstandMs: 200, statusMs: 150 };

test('the factory picks the client by the target type', () => {
  const k = { name: 'x', oeffentlich: false };
  const z = { benutzer: 'source', passwort: PW };
  assert.ok(macheQuelle(ziel('a', 1), z, k) instanceof IcecastQuelle);
  assert.ok(macheQuelle(sc('b', 1), z, k) instanceof ShoutcastQuelle);
});

test('a Shoutcast target goes live, the header block and the audio arrive on the source port', async (t) => {
  const f = await fake(t);
  const b = baue(t, [sc('radio', f.port, { genre: 'Techno', stream_name: 'Mein Sender' })], { opt: OPT });
  await b.s.start();
  await live(b, 'radio');
  assert.deepEqual(b.zustaende('radio'), ['connecting', 'live']);
  const v = f.quellen[0];
  assert.equal(v.erste, PW);
  assert.ok(v.kopf.includes('icy-name:Mein Sender') && v.kopf.includes('icy-genre:Techno') && v.kopf.includes('content-type:audio/mpeg'), v.kopf.join('|'));
  await bis(() => v.body.length > 4000, 'audio arrived');
  b.pruefeKeinGeheimnis();
});

test('the title reaches the server once, with the encoded umlaut, at the connect and not again for the same text', async (t) => {
  const f = await fake(t);
  const b = baue(t, [sc('radio', f.port)], { opt: OPT });
  schreibeTitel(b, TITEL);
  await b.s.start();
  await live(b, 'radio');
  await bis(() => f.titel.length >= 1, 'a title call');
  await warte(700);
  assert.equal(f.titel.length, 1, 'once');
  assert.equal(f.titel[0].song, TITEL);
  assert.equal(f.titel[0].charset, 'UTF-8');
  assert.equal(b.stand().ziele.radio.titel_moeglich, true);
  assert.equal(b.stand().ziele.radio.titel, TITEL);
  schreibeTitel(b, 'Zweiter Titel');
  await bis(() => f.titel.length === 2, 'the next title');
  assert.equal(f.titel[1].song, 'Zweiter Titel');
  b.pruefeKeinGeheimnis();
});

test('the title is sent again after a reconnect', async (t) => {
  const f = await fake(t);
  const b = baue(t, [sc('radio', f.port)], { opt: { ...OPT, ...SCHNELL } });
  schreibeTitel(b, 'Vor dem Abbruch');
  await b.s.start();
  await live(b, 'radio');
  await bis(() => f.titel.length === 1, 'first title');
  f.schliesse();
  await bis(() => b.stand().ziele.radio.zustand === 'reconnecting', 'reconnecting');
  await bis(() => b.stand().ziele.radio.zustand === 'live' && f.quellen.length === 2, 'live again');
  await bis(() => f.titel.length === 2, 'the title again');
  assert.equal(f.titel[1].song, 'Vor dem Abbruch');
  assert.equal(b.stand().ziele.radio.abbrueche, 1);
});

test('a taken source slot after a drop is retried (quelle_mount_belegt), then the target is live again', async (t) => {
  const f = await fake(t);
  const b = baue(t, [sc('radio', f.port)], { opt: { ...OPT, ...SCHNELL } });
  await b.s.start();
  await live(b, 'radio');
  f.setzeModus('belegt');
  f.schliesse();
  const z = await bis(
    () => { const s = b.stand().ziele.radio; return s.zustand === 'reconnecting' && s.fehler?.grund === 'quelle_mount_belegt' ? s : null; },
    'reconnecting with the taken slot',
  );
  assert.equal(z.fehler.grund, 'quelle_mount_belegt');
  f.setzeModus('ok');
  await live(b, 'radio');
  assert.equal(b.stand().ziele.radio.fehler, undefined);
});

test('a first connect with a refused login stays failed, with the reason', async (t) => {
  const f = await fake(t, { modus: 'passwort_text' });
  const b = baue(t, [sc('radio', f.port)], { opt: OPT });
  await b.s.start();
  await bis(() => b.stand()?.ziele.radio?.zustand === 'failed', 'failed');
  assert.equal(b.stand().ziele.radio.fehler.grund, 'quelle_anmeldung_abgelehnt');
  b.pruefeKeinGeheimnis();
});

test('listeners come from /7.html with the admin password set; the call carries no password', async (t) => {
  const f = await fake(t, { hoerer: 4 });
  const b = baue(t, [sc('radio', f.port)], { opt: OPT });
  await b.s.start();
  await live(b, 'radio');
  await bis(() => b.stand().ziele.radio.hoerer === 4, 'listeners 4');
  f.setzeHoerer(0);
  await bis(() => b.stand().ziele.radio.hoerer === 0, 'listeners 0');
  const siebenHtml = f.admin.filter((a) => a.pfad === '/7.html');
  assert.ok(siebenHtml.length >= 2);
  assert.ok(siebenHtml.every((a) => !a.roh.includes('pass=') && /^Mozilla/.test(a.ua)));
});

test('without an admin password no admin request is sent, titel_moeglich stays false and the hint says so; listeners are null', async (t) => {
  const f = await fake(t, { hoerer: 4 });
  const b = baue(t, [sc('radio', f.port)], { opt: OPT, geheim: (k) => (k.art === 'quelle' ? PW : null) });
  schreibeTitel(b, 'Ein Titel');
  await b.s.start();
  await live(b, 'radio');
  const z = await bis(() => b.stand().ziele.radio.titel_hinweis ? b.stand().ziele.radio : null, 'titel_hinweis');
  assert.equal(z.titel_hinweis.grund, 'quelle_titel_nicht_moeglich');
  assert.equal(z.titel_moeglich, false);
  await warte(500);
  assert.equal(f.admin.length, 0, 'no admin request at all');
  assert.equal(b.stand().ziele.radio.hoerer, null);
  assert.equal(b.stand().ziele.radio.zustand, 'live', 'the stream is unaffected');
});

test('a failing admin URL leaves no password in the state, the events or the reasons', async (t) => {
  const f = await fake(t, { adminStatus: (a) => (a.pfad === '/admin.cgi' ? [500, `broken ${a.roh}`] : [200, '<body>1,1,1,1,1,1,x</body>']) });
  const b = baue(t, [sc('radio', f.port)], { opt: OPT });
  const texte = [];
  b.s.on('stand', (st) => texte.push(JSON.stringify(st)));
  b.s.on('ende', (g) => texte.push(String(g)));
  schreibeTitel(b, 'Titel mit Fehler');
  await b.s.start();
  await live(b, 'radio');
  await bis(() => f.admin.filter((a) => a.pfad === '/admin.cgi').length >= 2, 'the title call was tried');
  await warte(400);
  b.pruefeKeinGeheimnis();
  const alles = texte.join('\n');
  for (const g of [...GEHEIM, 'pass=']) assert.ok(!alles.includes(g), `an event holds ${g.slice(0, 4)}...`);
  assert.equal(b.stand().ziele.radio.zustand, 'live');
});

test('an Opus profile on a Shoutcast target is refused before any connection', async (t) => {
  const f = await fake(t);
  const b = baue(t, [sc('radio', f.port, { profil: { ...PROFIL_VORGABE, format: 'opus', kbit: 96 } })], { opt: OPT });
  await assert.rejects(b.s.start(), (e) => e instanceof SendungFehler && e.grund === 'ziel_format_nicht_moeglich' && /radio/.test(e.detail));
  await warte(100);
  assert.equal(f.quellen.length, 0);
});

test('a Shoutcast password with a colon is refused at the start, before any connection', async (t) => {
  const f = await fake(t, { passwort: 'ab:cd' });
  const b = baue(t, [sc('radio', f.port)], { opt: OPT, geheim: (k) => (k.art === 'quelle' ? 'ab:cd' : null) });
  await assert.rejects(b.s.start(), (e) => e instanceof SendungFehler && e.grund === 'ziel_passwort_doppelpunkt' && e.detail === 'radio');
  await warte(100);
  assert.equal(f.quellen.length, 0);
});

test('an Icecast and a Shoutcast target with the same profile share one encoder and both go live', async (t) => {
  const f = await fake(t);
  const i = await fakeIcecast(t);
  const b = baue(t, [ziel('lokal', i.port), sc('radio', f.port)], { opt: OPT });
  await b.s.start();
  await live(b, 'lokal');
  await live(b, 'radio');
  assert.equal(b.stand().encoder.length, 1);
  await bis(() => f.quellen[0].body.length > 2000 && i.puts[0].body.length > 2000, 'audio on both');
});
