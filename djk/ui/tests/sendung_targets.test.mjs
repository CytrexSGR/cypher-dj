// Live streaming, task 8: the /sendung target and secret routes on the real Router, temp folders only (no systemd, no core, no network).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Geheimnisse } from '../../sendung/geheimnisse.ts';
import { ZielAblage } from '../../sendung/target.ts';
import { HAND, ICE, PW, SHOUT, stapel } from './support/sendung_stack.mjs';

const geheimDatei = (s) => path.join(s.konfig, 'geheimnisse', 'geheimnisse.json');
const ohnePasswort = (s, r) => {
  assert.ok(!r.text.includes(PW), 'a response carries a secret');
  assert.ok(!JSON.stringify(s.log).includes(PW), 'the log carries a secret');
};

test('create a target, list it: no secret is set, loopback is not public and has no plain-text warning', async (t) => {
  const s = await stapel(t);
  assert.deepEqual((await s.get('/sendung/ziele')).j, { ziele: [] });
  const a = await s.post('/sendung/ziel', { ziel: ICE, neu: true });
  assert.equal(a.code, 200, a.text);
  assert.equal(a.j.ok, true);
  const l = await s.get('/sendung/ziele');
  assert.equal(l.code, 200);
  assert.equal(l.j.ziele.length, 1);
  const z = l.j.ziele[0];
  assert.deepEqual([z.name, z.typ, z.host, z.port, z.mount], ['lokal', 'icecast', '127.0.0.1', 8000, '/live.mp3']);
  assert.deepEqual([z.oeffentlich, z.klartext_warnung, z.ausgewaehlt, z.agent_darf_starten], [false, false, false, false]);
  assert.deepEqual(z.geheim, { quelle: { gesetzt: false }, admin: { gesetzt: false } });
  assert.equal(z.profil.format, 'mp3');
});

test('a password in the target body is dropped, never stored', async (t) => {
  const s = await stapel(t);
  const a = await s.post('/sendung/ziel', { ziel: { ...ICE, passwort: PW, quell_passwort: PW }, neu: true });
  assert.equal(a.code, 200, a.text);
  ohnePasswort(s, a);
  assert.ok(!fs.readFileSync(path.join(s.konfig, 'ziele.json'), 'utf8').includes(PW), 'the targets file carries a secret');
});

test('set a secret: gesetzt with a time, the list and the answers never carry the value', async (t) => {
  const s = await stapel(t);
  await s.post('/sendung/ziel', { ziel: ICE, neu: true });
  const a = await s.post('/sendung/geheimnis', { ziel: 'lokal', art: 'quelle', wert: PW });
  assert.equal(a.code, 200, a.text);
  assert.equal(a.j.ok, true);
  ohnePasswort(s, a);
  const l = await s.get('/sendung/ziele');
  ohnePasswort(s, l);
  const g = l.j.ziele[0].geheim;
  assert.equal(g.quelle.gesetzt, true);
  assert.match(g.quelle.seit, /^\d{4}-\d\d-\d\dT/);
  assert.deepEqual(g.admin, { gesetzt: false });
  assert.equal(new Geheimnisse(s.konfig).hole({ ziel: 'lokal', art: 'quelle' }), PW, 'the store has it');
  assert.equal(fs.statSync(geheimDatei(s)).mode & 0o777, 0o600);
  const b = await s.post('/sendung/geheimnis', { ziel: 'lokal', art: 'admin', wert: 'admin-pw-1' });
  assert.equal(b.code, 200, b.text);
  assert.equal((await s.get('/sendung/ziele')).j.ziele[0].geheim.admin.gesetzt, true);
  const c = await s.post('/sendung/geheimnis/loeschen', { ziel: 'lokal', art: 'quelle' });
  assert.equal(c.code, 200, c.text);
  assert.deepEqual((await s.get('/sendung/ziele')).j.ziele[0].geheim.quelle, { gesetzt: false });
  assert.equal((await s.get('/sendung/ziele')).j.ziele[0].geheim.admin.gesetzt, true, 'the other kind stays');
});

test('the OBS secret has no target; an OBS secret with a target, an unknown kind, an empty or non-text value are refused', async (t) => {
  const s = await stapel(t);
  await s.post('/sendung/ziel', { ziel: ICE, neu: true });
  const a = await s.post('/sendung/geheimnis', { art: 'obs', wert: PW });
  assert.equal(a.code, 200, a.text);
  assert.equal(new Geheimnisse(s.konfig).hole({ art: 'obs' }), PW);
  ohnePasswort(s, a);
  const b = await s.post('/sendung/geheimnis', { ziel: 'lokal', art: 'obs', wert: PW });
  assert.deepEqual([b.code, b.j.grund], [400, 'ziel_ungueltig']);
  const c = await s.post('/sendung/geheimnis', { ziel: 'lokal', art: 'streamkey', wert: PW });
  assert.deepEqual([c.code, c.j.grund], [400, 'ziel_ungueltig']);
  const d = await s.post('/sendung/geheimnis', { ziel: 'lokal', art: 'quelle', wert: '' });
  assert.deepEqual([d.code, d.j.grund], [400, 'argument_ungueltig']);
  const e = await s.post('/sendung/geheimnis', { ziel: 'lokal', art: 'quelle', wert: 12 });
  assert.deepEqual([e.code, e.j.grund], [400, 'argument_ungueltig']);
  const f = await s.post('/sendung/geheimnis', { art: 'quelle', wert: PW });
  assert.deepEqual([f.code, f.j.grund], [400, 'ziel_ungueltig'], 'a target secret needs a target');
  const g = await s.post('/sendung/geheimnis/loeschen', { art: 'obs' });
  assert.equal(g.code, 200, g.text);
  assert.equal(new Geheimnisse(s.konfig).hole({ art: 'obs' }), null);
  assert.equal((await s.post('/sendung/geheimnis/loeschen', { ziel: 'lokal', art: 'x' })).j.grund, 'ziel_ungueltig');
});

test('a secret for a target that does not exist is sendung_ziel_unbekannt', async (t) => {
  const s = await stapel(t);
  const a = await s.post('/sendung/geheimnis', { ziel: 'weg', art: 'quelle', wert: PW });
  assert.deepEqual([a.code, a.j.grund, a.j.ok], [404, 'sendung_ziel_unbekannt', false]);
  const b = await s.post('/sendung/geheimnis/loeschen', { ziel: 'weg', art: 'quelle' });
  assert.deepEqual([b.code, b.j.grund], [404, 'sendung_ziel_unbekannt']);
  assert.ok(!fs.existsSync(geheimDatei(s)), 'nothing was written');
});

test('duplicate name, an invalid field with its detail, a format the server type refuses', async (t) => {
  const s = await stapel(t);
  assert.equal((await s.post('/sendung/ziel', { ziel: ICE, neu: true })).code, 200);
  const a = await s.post('/sendung/ziel', { ziel: ICE, neu: true });
  assert.deepEqual([a.code, a.j.grund], [409, 'ziel_name_belegt']);
  assert.match(a.j.text, /already exists/);
  const b = await s.post('/sendung/ziel', { ziel: { ...ICE, name: 'zwei', port: 99999 }, neu: true });
  assert.deepEqual([b.code, b.j.grund], [400, 'ziel_ungueltig']);
  assert.match(b.j.detail, /port/);
  const c = await s.post('/sendung/ziel', { ziel: { ...SHOUT, profil: { format: 'opus' } }, neu: true });
  assert.deepEqual([c.code, c.j.grund], [400, 'ziel_format_nicht_moeglich']);
  const d = await s.post('/sendung/ziel', { ziel: { ...SHOUT, tls: true }, neu: true });
  assert.deepEqual([d.code, d.j.grund], [400, 'ziel_ungueltig']);
  assert.deepEqual((await s.get('/sendung/ziele')).j.ziele.map((z) => z.name), ['lokal'], 'refusals store nothing');
});

test('a body that is not JSON, a missing or non-boolean neu, a missing target', async (t) => {
  const s = await stapel(t);
  assert.deepEqual([(await s.postRoh('/sendung/ziel', '{kaputt')).code, (await s.postRoh('/sendung/ziel', '{kaputt')).j.grund], [400, 'json']);
  const a = await s.post('/sendung/ziel', { ziel: ICE });
  assert.deepEqual([a.code, a.j.grund], [400, 'argument_ungueltig']);
  const b = await s.post('/sendung/ziel', { ziel: ICE, neu: 'ja' });
  assert.deepEqual([b.code, b.j.grund], [400, 'argument_ungueltig']);
  const c = await s.post('/sendung/ziel', { neu: true });
  assert.deepEqual([c.code, c.j.grund], [400, 'ziel_ungueltig']);
  const d = await s.post('/sendung/ziel/loeschen', {});
  assert.deepEqual([d.code, d.j.grund], [400, 'argument_ungueltig']);
});

test('edit replaces in place and keeps the secrets; editing an unknown name is sendung_ziel_unbekannt', async (t) => {
  const s = await stapel(t);
  await s.post('/sendung/ziel', { ziel: ICE, neu: true });
  await s.post('/sendung/ziel', { ziel: { ...ICE, name: 'zweit', mount: '/zwei.mp3' }, neu: true });
  await s.post('/sendung/geheimnis', { ziel: 'lokal', art: 'quelle', wert: PW });
  const a = await s.post('/sendung/ziel', { ziel: { ...ICE, mount: '/neu.mp3', ausgewaehlt: true, agent_darf_starten: true }, neu: false });
  assert.equal(a.code, 200, a.text);
  const l = (await s.get('/sendung/ziele')).j.ziele;
  assert.deepEqual(l.map((z) => z.name), ['lokal', 'zweit'], 'same place in the list');
  assert.deepEqual([l[0].mount, l[0].ausgewaehlt, l[0].agent_darf_starten], ['/neu.mp3', true, true]);
  assert.equal(l[0].geheim.quelle.gesetzt, true);
  const b = await s.post('/sendung/ziel', { ziel: { ...ICE, name: 'gibtsnicht' }, neu: false });
  assert.deepEqual([b.code, b.j.grund], [404, 'sendung_ziel_unbekannt']);
});

test('delete removes the target and its secrets; an unknown name is sendung_ziel_unbekannt', async (t) => {
  const s = await stapel(t);
  await s.post('/sendung/ziel', { ziel: ICE, neu: true });
  await s.post('/sendung/ziel', { ziel: { ...ICE, name: 'bleibt' }, neu: true });
  await s.post('/sendung/geheimnis', { ziel: 'lokal', art: 'quelle', wert: PW });
  await s.post('/sendung/geheimnis', { ziel: 'bleibt', art: 'quelle', wert: 'anderes-pw' });
  const a = await s.post('/sendung/ziel/loeschen', { name: 'lokal' });
  assert.equal(a.code, 200, a.text);
  assert.deepEqual((await s.get('/sendung/ziele')).j.ziele.map((z) => z.name), ['bleibt']);
  const g = new Geheimnisse(s.konfig);
  assert.equal(g.hole({ ziel: 'lokal', art: 'quelle' }), null, 'its secret is gone');
  assert.equal(g.hole({ ziel: 'bleibt', art: 'quelle' }), 'anderes-pw', 'the other secret stays');
  assert.ok(!fs.readFileSync(geheimDatei(s), 'utf8').includes(PW));
  const b = await s.post('/sendung/ziel/loeschen', { name: 'lokal' });
  assert.deepEqual([b.code, b.j.grund], [404, 'sendung_ziel_unbekannt']);
  assert.equal((await s.post('/sendung/ziel/loeschen', { name: 'Gross Name' })).j.grund, 'sendung_ziel_unbekannt');
});

test('review focus 4: a target named in the start file of a running unit cannot be edited or deleted', async (t) => {
  const s = await stapel(t);
  await s.post('/sendung/ziel', { ziel: ICE, neu: true });
  await s.post('/sendung/ziel', { ziel: { ...ICE, name: 'frei', mount: '/frei.mp3' }, neu: true });
  const vorher = fs.readFileSync(path.join(s.konfig, 'ziele.json'), 'utf8');
  s.startDatei(['lokal']);
  const a = await s.post('/sendung/ziel', { ziel: { ...ICE, mount: '/anders.mp3' }, neu: false });
  assert.deepEqual([a.code, a.j.grund], [409, 'ziel_loeschen_laeuft']);
  const b = await s.post('/sendung/ziel/loeschen', { name: 'lokal' });
  assert.deepEqual([b.code, b.j.grund], [409, 'ziel_loeschen_laeuft']);
  assert.equal(fs.readFileSync(path.join(s.konfig, 'ziele.json'), 'utf8'), vorher, 'the file did not change');
  assert.equal((await s.post('/sendung/ziel', { ziel: { ...ICE, name: 'frei', mount: '/neu.mp3' }, neu: false })).code, 200, 'a target that is not live');
  assert.equal((await s.post('/sendung/ziel/loeschen', { name: 'frei' })).code, 200);
  // the unit has ended: the start file is stale and no longer blocks
  s.laeufer.laeuft.clear();
  assert.equal((await s.post('/sendung/ziel', { ziel: { ...ICE, mount: '/anders.mp3' }, neu: false })).code, 200, 'stale start file');
  assert.equal((await s.post('/sendung/ziel/loeschen', { name: 'lokal' })).code, 200);
});

test('a start file that is damaged or empty does not block anything', async (t) => {
  const s = await stapel(t);
  await s.post('/sendung/ziel', { ziel: ICE, neu: true });
  s.laeufer.laeuft.add('cypherdj-sendung-c');
  for (const inhalt of ['', 'nope', '{"ziele":"lokal"}', '{"ziele":[1,null]}', 'null']) {
    fs.writeFileSync(path.join(s.shm, 'start.json'), inhalt);
    assert.equal((await s.post('/sendung/ziel', { ziel: ICE, neu: false })).code, 200, inhalt);
  }
});

test('the agent may read the list; target edits and secrets are page only (nur_andreas) and change nothing', async (t) => {
  const s = await stapel(t);
  await s.post('/sendung/ziel', { ziel: ICE, neu: true });
  await s.post('/sendung/geheimnis', { ziel: 'lokal', art: 'quelle', wert: PW });
  const vorher = [fs.readFileSync(path.join(s.konfig, 'ziele.json'), 'utf8'), fs.readFileSync(geheimDatei(s), 'utf8')];
  const l = await s.get('/sendung/ziele', HAND);
  assert.equal(l.code, 200);
  ohnePasswort(s, l);
  const faelle = [
    ['/sendung/ziel', { ziel: { ...ICE, name: 'agent' }, neu: true }],
    ['/sendung/ziel', { ziel: { ...ICE, host: 'fremd.example.org', agent_darf_starten: true }, neu: false }],
    ['/sendung/ziel/loeschen', { name: 'lokal' }],
    ['/sendung/geheimnis', { ziel: 'lokal', art: 'quelle', wert: 'agent-pw' }],
    ['/sendung/geheimnis', { art: 'obs', wert: 'agent-pw' }],
    ['/sendung/geheimnis/loeschen', { ziel: 'lokal', art: 'quelle' }],
  ];
  for (const [pfad, body] of faelle) {
    const r = await s.post(pfad, body, HAND);
    assert.deepEqual([r.code, r.j.grund, r.j.ok], [403, 'nur_andreas', false], pfad);
  }
  assert.deepEqual([fs.readFileSync(path.join(s.konfig, 'ziele.json'), 'utf8'), fs.readFileSync(geheimDatei(s), 'utf8')], vorher, 'nothing changed');
});

test('a Shoutcast source password with a colon is refused, an Icecast one is fine', async (t) => {
  const s = await stapel(t);
  await s.post('/sendung/ziel', { ziel: SHOUT, neu: true });
  await s.post('/sendung/ziel', { ziel: ICE, neu: true });
  const a = await s.post('/sendung/geheimnis', { ziel: 'sc', art: 'quelle', wert: 'ab:cd' });
  assert.deepEqual([a.code, a.j.grund], [400, 'ziel_passwort_doppelpunkt']);
  assert.equal(new Geheimnisse(s.konfig).hole({ ziel: 'sc', art: 'quelle' }), null);
  assert.equal((await s.post('/sendung/geheimnis', { ziel: 'sc', art: 'quelle', wert: 'abcd' })).code, 200);
  assert.equal((await s.post('/sendung/geheimnis', { ziel: 'lokal', art: 'quelle', wert: 'ab:cd' })).code, 200);
});

test('plain-text warning: a public host without TLS; not loopback, not TLS', async (t) => {
  const s = await stapel(t);
  await s.post('/sendung/ziel', { ziel: ICE, neu: true });
  await s.post('/sendung/ziel', { ziel: { ...ICE, name: 'offen', host: 'radio.example.org' }, neu: true });
  await s.post('/sendung/ziel', { ziel: { ...ICE, name: 'sicher', host: 'radio.example.org', tls: true, port: 443 }, neu: true });
  await s.post('/sendung/ziel', { ziel: SHOUT, neu: true });
  await s.post('/sendung/ziel', { ziel: { ...ICE, name: 'v6', host: '::1' }, neu: true });
  await s.post('/sendung/ziel', { ziel: { ...ICE, name: 'name', host: 'localhost' }, neu: true });
  const por = Object.fromEntries((await s.get('/sendung/ziele')).j.ziele.map((z) => [z.name, [z.oeffentlich, z.klartext_warnung]]));
  assert.deepEqual(por, { lokal: [false, false], offen: [true, true], sicher: [true, false], sc: [true, true], v6: [false, false], name: [false, false] });
});

test('a missing or damaged secret store shows everything as not set and does not crash the list', async (t) => {
  const s = await stapel(t);
  await s.post('/sendung/ziel', { ziel: ICE, neu: true });
  await s.post('/sendung/geheimnis', { ziel: 'lokal', art: 'quelle', wert: PW });
  fs.writeFileSync(geheimDatei(s), '{"ziele": ');
  const l = await s.get('/sendung/ziele');
  assert.equal(l.code, 200);
  assert.deepEqual(l.j.ziele[0].geheim, { quelle: { gesetzt: false }, admin: { gesetzt: false } });
  assert.equal((await s.post('/sendung/geheimnis', { ziel: 'lokal', art: 'quelle', wert: PW })).code, 200, 'the next write replaces the damaged file');
});

test('the targets file written by the route is read back by the targets store the sender uses', async (t) => {
  const s = await stapel(t);
  await s.post('/sendung/ziel', { ziel: { ...ICE, stream_name: 'Mein Stream', profil: { format: 'mp3', kbit: 128 } }, neu: true });
  const z = new ZielAblage(s.konfig).hole('lokal');
  assert.equal(z.stream_name, 'Mein Stream');
  assert.equal(z.profil.kbit, 128);
});
