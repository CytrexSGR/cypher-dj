import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PROFIL_VORGABE } from '../profile.ts';
import { ZIEL_NAME, ZielAblage, ZielFehler, istLoopback, pruefeZiel } from '../target.ts';

const ice = (o = {}) => ({ name: 'lokal', typ: 'icecast', host: '127.0.0.1', port: 8000, mount: 'live.mp3', ...o });
const sc = (o = {}) => ({ name: 'sc', typ: 'shoutcast', host: 'radio.example.org', port: 8000, ...o });
const gut = (roh) => { const r = pruefeZiel(roh); assert.equal(r.ok, true, JSON.stringify(roh) + ' ' + JSON.stringify(r)); return r.ziel; };
const schlecht = (roh, grund, detail) => {
  const r = pruefeZiel(roh);
  assert.equal(r.ok, false, JSON.stringify(roh));
  assert.equal(r.grund, grund);
  if (detail !== undefined) assert.ok(r.detail.includes(detail), `detail "${r.detail}" should name ${detail}`);
};

function ablage(t) {
  const wurzel = fs.mkdtempSync(path.join(os.tmpdir(), 'sendung-ziel-'));
  t.after(() => fs.rmSync(wurzel, { recursive: true, force: true }));
  const ordner = path.join(wurzel, 'konfig');
  return { ordner, datei: path.join(ordner, 'ziele.json'), a: new ZielAblage(ordner) };
}

test('an Icecast target gets its defaults: leading slash on the mount, users source and admin, plain http, not selected', () => {
  const z = gut(ice());
  assert.equal(z.mount, '/live.mp3');
  assert.equal(z.quell_benutzer, 'source');
  assert.equal(z.admin_benutzer, 'admin');
  assert.equal(z.tls, false);
  assert.equal(z.ausgewaehlt, false);
  assert.equal(z.agent_darf_starten, false);
  assert.deepEqual(z.profil, PROFIL_VORGABE);
  assert.equal(z.sid, undefined);
  assert.equal(gut(ice({ mount: '/already.ogg' })).mount, '/already.ogg');
});

test('a Shoutcast target gets stream id 1, the admin user default, and keeps no mount or source user', () => {
  const z = gut(sc({ mount: '/ignored', quell_benutzer: 'ignored' }));
  assert.equal(z.sid, 1);
  assert.equal(z.admin_benutzer, 'admin');
  assert.equal(z.mount, undefined);
  assert.equal(z.quell_benutzer, undefined);
  assert.equal(gut(sc({ sid: 7 })).sid, 7);
});

test('Shoutcast refuses TLS with the field in the detail, and Opus with ziel_format_nicht_moeglich', () => {
  schlecht(sc({ tls: true }), 'ziel_ungueltig', 'tls');
  schlecht(sc({ profil: { format: 'opus' } }), 'ziel_format_nicht_moeglich');
  gut(sc({ profil: { format: 'aac', kbit: 128 } }));
  gut(sc({ profil: { format: 'mp3' } }));
  gut(ice({ profil: { format: 'opus', kbit: 96 } }));
  gut(ice({ tls: true }));
});

test('the profile is validated through pruefeProfil and its refusal names the field', () => {
  schlecht(ice({ profil: { kbit: 100 } }), 'ziel_ungueltig', 'kbit');
  schlecht(ice({ profil: { format: 'opus', rate: 44100 } }), 'ziel_ungueltig', 'rate');
  schlecht(ice({ profil: 'mp3' }), 'ziel_ungueltig', 'profil');
  assert.equal(gut(ice({ profil: { gain_db: 3 } })).profil.gain_db, 3);
});

test('the name rule: lower case letters, digits, underscore and dash, 1 to 40 characters', () => {
  assert.deepEqual([ZIEL_NAME.test('a'), ZIEL_NAME.test('a_b-9'), ZIEL_NAME.test('x'.repeat(40))], [true, true, true]);
  for (const n of ['ä', 'my target', 'x'.repeat(41), '', 'Upper', 'a/b', 'a.b', undefined, 5]) schlecht(ice({ name: n }), 'ziel_ungueltig', 'name');
});

test('type, host, port, mount and users are checked and the detail names the field', () => {
  schlecht(ice({ typ: 'ftp' }), 'ziel_ungueltig', 'typ');
  schlecht(ice({ host: '' }), 'ziel_ungueltig', 'host');
  schlecht(ice({ host: 'a b' }), 'ziel_ungueltig', 'host');
  schlecht(ice({ host: 'http://x' }), 'ziel_ungueltig', 'host');
  schlecht(ice({ host: 'x/y' }), 'ziel_ungueltig', 'host');
  schlecht(ice({ host: 'u@x' }), 'ziel_ungueltig', 'host');
  for (const p of [0, 65536, -1, 1.5, '8000', null]) schlecht(ice({ port: p }), 'ziel_ungueltig', 'port');
  gut(ice({ port: 1 }));
  gut(ice({ port: 65535 }));
  gut(ice({ host: '::1' }));
  gut(ice({ host: 'stream-1.example.org' }));
  schlecht(ice({ mount: undefined }), 'ziel_ungueltig', 'mount');
  schlecht(ice({ mount: '' }), 'ziel_ungueltig', 'mount');
  schlecht(ice({ mount: '/' }), 'ziel_ungueltig', 'mount');
  schlecht(ice({ mount: '/a b' }), 'ziel_ungueltig', 'mount');
  schlecht(ice({ mount: '/a?b=1' }), 'ziel_ungueltig', 'mount');
  schlecht(ice({ mount: '/a\r\nX: y' }), 'ziel_ungueltig', 'mount');
  schlecht(ice({ mount: '/' + 'm'.repeat(200) }), 'ziel_ungueltig', 'mount');
  schlecht(ice({ quell_benutzer: 'a:b' }), 'ziel_ungueltig', 'quell_benutzer');
  schlecht(ice({ admin_benutzer: '' }), 'ziel_ungueltig', 'admin_benutzer');
  schlecht(ice({ tls: 'yes' }), 'ziel_ungueltig', 'tls');
  schlecht(ice({ ausgewaehlt: 1 }), 'ziel_ungueltig', 'ausgewaehlt');
  schlecht(ice({ agent_darf_starten: 'true' }), 'ziel_ungueltig', 'agent_darf_starten');
  schlecht(sc({ sid: 0 }), 'ziel_ungueltig', 'sid');
  schlecht(sc({ sid: 1.5 }), 'ziel_ungueltig', 'sid');
  schlecht(null, 'ziel_ungueltig');
  schlecht([], 'ziel_ungueltig');
  schlecht('x', 'ziel_ungueltig');
});

test('a mount keeps umlauts, ampersand, hash and inner slashes (the clients encode them)', () => {
  assert.equal(gut(ice({ mount: 'dj/a&b#c-ö.mp3' })).mount, '/dj/a&b#c-ö.mp3');
});

test('the descriptive fields are text without line breaks and of limited length (header injection)', () => {
  const z = gut(ice({ stream_name: 'Café & Co', genre: 'Techno', beschreibung: 'Live set', url: 'https://example.org/x?a=1&b=2' }));
  assert.deepEqual([z.stream_name, z.genre, z.beschreibung, z.url], ['Café & Co', 'Techno', 'Live set', 'https://example.org/x?a=1&b=2']);
  for (const f of ['stream_name', 'genre', 'beschreibung', 'url']) {
    schlecht(ice({ [f]: 'a\nb' }), 'ziel_ungueltig', f);
    schlecht(ice({ [f]: 'a\rb' }), 'ziel_ungueltig', f);
    schlecht(ice({ [f]: 'x'.repeat(201) }), 'ziel_ungueltig', f);
    schlecht(ice({ [f]: 5 }), 'ziel_ungueltig', f);
  }
  assert.equal(gut(ice({ stream_name: '' })).stream_name, undefined);
});

test('unknown fields, passwords among them, are dropped from the validated target', () => {
  const z = gut(ice({ passwort: 'geheim-1', quell_passwort: 'geheim-2', extra: 1 }));
  assert.equal(JSON.stringify(z).includes('geheim'), false);
  assert.equal('extra' in z, false);
});

test('istLoopback knows 127.0.0.1, localhost and ::1 only', () => {
  for (const h of ['127.0.0.1', 'localhost', '::1', 'LOCALHOST', '[::1]']) assert.equal(istLoopback(h), true, h);
  for (const h of ['127.0.0.2', '0.0.0.0', 'example.org', '10.20.30.40', '', 'localhost.example.org', '::2']) assert.equal(istLoopback(h), false, h);
});

test('an empty store lists nothing, a target is stored and found by name', (t) => {
  const { a } = ablage(t);
  assert.deepEqual(a.liste(), []);
  assert.equal(a.hole('lokal'), null);
  a.speichere(gut(ice()), true);
  assert.equal(a.liste().length, 1);
  assert.deepEqual(a.hole('lokal'), gut(ice()));
  assert.equal(a.hole('nope'), null);
});

test('storing a new target twice gives ziel_name_belegt and leaves the first unchanged', (t) => {
  const { a } = ablage(t);
  a.speichere(gut(ice({ host: 'first.example.org' })), true);
  assert.throws(() => a.speichere(gut(ice({ host: 'second.example.org' })), true), (e) => {
    assert.ok(e instanceof ZielFehler);
    assert.equal(e.grund, 'ziel_name_belegt');
    return true;
  });
  assert.equal(a.hole('lokal').host, 'first.example.org');
  assert.equal(a.liste().length, 1);
});

test('an edit replaces the target in place, an edit of an unknown name gives sendung_ziel_unbekannt', (t) => {
  const { a } = ablage(t);
  a.speichere(gut(ice({ name: 'one' })), true);
  a.speichere(gut(ice({ name: 'two' })), true);
  a.speichere(gut(ice({ name: 'one', port: 9000 })), false);
  assert.deepEqual(a.liste().map((z) => z.name), ['one', 'two']);
  assert.equal(a.hole('one').port, 9000);
  assert.throws(() => a.speichere(gut(ice({ name: 'ghost' })), false), (e) => e instanceof ZielFehler && e.grund === 'sendung_ziel_unbekannt');
  assert.equal(a.hole('ghost'), null);
});

test('delete removes the target, a delete of an unknown name gives sendung_ziel_unbekannt', (t) => {
  const { a } = ablage(t);
  a.speichere(gut(ice({ name: 'one' })), true);
  a.speichere(gut(ice({ name: 'two' })), true);
  a.loesche('one');
  assert.deepEqual(a.liste().map((z) => z.name), ['two']);
  assert.throws(() => a.loesche('one'), (e) => e instanceof ZielFehler && e.grund === 'sendung_ziel_unbekannt');
});

test('a password field never reaches ziele.json, not even when it is smuggled into speichere', (t) => {
  const { a, datei } = ablage(t);
  const z = { ...gut(ice()), passwort: 'geheim-xyz', quell_passwort: 'geheim-abc' };
  a.speichere(z, true);
  const text = fs.readFileSync(datei, 'utf8');
  assert.equal(text.includes('geheim'), false);
  assert.equal(text.includes('passwort'), false);
  assert.equal(JSON.stringify(a.hole('lokal')).includes('geheim'), false);
});

test('speichere refuses an invalid target with ziel_ungueltig and writes nothing', (t) => {
  const { a, datei } = ablage(t);
  assert.throws(() => a.speichere({ ...gut(ice()), port: 0 }, true), (e) => e instanceof ZielFehler && e.grund === 'ziel_ungueltig' && /port/.test(e.detail));
  assert.equal(fs.existsSync(datei), false);
});

test('the file is written with tmp plus rename: no tmp file is left and the content is valid JSON', (t) => {
  const { a, ordner, datei } = ablage(t);
  a.speichere(gut(ice()), true);
  assert.deepEqual(fs.readdirSync(ordner), ['ziele.json']);
  assert.equal(JSON.parse(fs.readFileSync(datei, 'utf8')).ziele[0].name, 'lokal');
});

test('a second store instance on the same folder sees the stored targets', (t) => {
  const { a, ordner } = ablage(t);
  a.speichere(gut(ice()), true);
  assert.deepEqual(new ZielAblage(ordner).hole('lokal'), gut(ice()));
});

test('a missing, empty or damaged file lists nothing, and the next write replaces it', (t) => {
  const { a, ordner, datei } = ablage(t);
  fs.mkdirSync(ordner, { recursive: true });
  for (const inhalt of ['', 'not json', '[]', 'null', '{"ziele":5}', '{"ziele":{"a":1}}']) {
    fs.writeFileSync(datei, inhalt);
    assert.deepEqual(a.liste(), [], inhalt);
  }
  fs.writeFileSync(datei, 'not json');
  a.speichere(gut(ice()), true);
  assert.equal(a.liste().length, 1);
  assert.doesNotThrow(() => JSON.parse(fs.readFileSync(datei, 'utf8')));
});

test('an invalid or duplicate entry in the file is skipped when listing, the valid ones stay', (t) => {
  const { a, ordner, datei } = ablage(t);
  fs.mkdirSync(ordner, { recursive: true });
  const gutes = gut(ice({ name: 'ok' }));
  fs.writeFileSync(datei, JSON.stringify({ ziele: [{ name: 'Bad Name', typ: 'icecast' }, gutes, 7, gutes] }));
  assert.deepEqual(a.liste().map((z) => z.name), ['ok']);
});
