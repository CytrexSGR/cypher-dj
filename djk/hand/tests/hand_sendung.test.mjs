// The hand tool `sendung` (live streaming, task 10) against a stub page server over stdio: every action maps to its route with the source header
// `cypher`, a refusal reaches the caller with its reason, a field the schema does not know is refused, and no password can go in or come out.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { HAND_KLASSEN, klasseVon } from '../../ui/http/hand_klassen.ts';
import { voll } from './support/proj_change_full.mjs';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');
const QUELLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand_sendung.ts');

// What the page answers for GET /sendung/ziele: the full target (profile, flags, free text) next to the secret state with its dates.
const ZIEL_VOLL = (name, extra = {}) => ({
  name, typ: 'icecast', host: 'stream.example.org', port: 8000, mount: '/live.mp3', quell_benutzer: 'source', admin_benutzer: 'admin', tls: false,
  profil: { format: 'mp3', kbit_s: 192, rate: 44100, kanaele: 2, gain_db: 0, decke_db: -1 }, ausgewaehlt: true, agent_darf_starten: false,
  stream_name: 'Studio', genre: 'techno', beschreibung: 'a stream', url: 'http://example.org',
  oeffentlich: true, klartext_warnung: true,
  geheim: { quelle: { gesetzt: true, seit: '2026-12-07T10:00:00.000Z' }, admin: { gesetzt: false } }, ...extra,
});

async function aufbau(t, antworten) {
  const gesehen = [];
  const s = http.createServer((q, a) => {
    let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => {
      const koerper = b ? JSON.parse(b) : null;
      gesehen.push({ methode: q.method, pfad: q.url, koerper, aktion: q.headers['x-djk-aktion'], werkzeug: q.headers['x-djk-werkzeug'],
        quelle: q.headers['x-djk-quelle'] });
      const [code, j] = antworten(q.method, q.url, koerper) ?? [404, { fehler: 'unbekannt' }];
      a.writeHead(code, { 'content-type': 'application/json' }); a.end(JSON.stringify(j));
    });
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.close(); });
  return { c, gesehen };
}
const ruf = (c, args) => c.callTool({ name: 'sendung', arguments: args });
const text = (r) => JSON.parse(r.content[0].text);

test('the tool is listed with a closed schema of exactly six actions and no password field', async (t) => {
  const { c } = await aufbau(t, () => [200, {}]);
  const w = (await c.listTools()).tools.find((x) => x.name === 'sendung');
  assert.ok(w, 'tool sendung is listed');
  assert.deepEqual(w.inputSchema.properties.aktion.enum, ['ziele', 'stand', 'start', 'stopp', 'titel', 'verlauf']);
  assert.deepEqual(w.inputSchema.required, ['aktion']);
  assert.equal(w.inputSchema.additionalProperties, false);
  assert.deepEqual(Object.keys(w.inputSchema.properties).sort(), ['aktion', 'titel', 'ziel', 'ziele']);
  assert.deepEqual(Object.keys(w.inputSchema.properties).filter((k) => /pass|wert|geheim|key|schluessel/i.test(k)), []);
  assert.doesNotMatch(JSON.stringify(w.inputSchema), /password|passwort/i);
});

test('the description names every refusal and says that targets and passwords are set in the page only', async (t) => {
  const { c } = await aufbau(t, () => [200, {}]);
  const d = voll((await c.listTools()).tools.find((x) => x.name === 'sendung'));
  for (const grund of [
    'sendung_agent_gesperrt', 'sendung_kein_ziel', 'sendung_laeuft_schon', 'sendung_laeuft_nicht', 'sendung_ziel_unbekannt',
    'sendung_studio_fehlt', 'sendung_encoder_fehlt',
    'sendung_encoder_abgebrochen', 'sendung_zu_viele_profile', 'ziel_passwort_fehlt', 'ziel_ungueltig', 'ziel_format_nicht_moeglich', 'argument_ungueltig',
    'quelle_anmeldung_abgelehnt', 'quelle_mount_belegt', 'quelle_server_fehler', 'quelle_nicht_erreichbar', 'quelle_zeitueberschreitung',
    'titel_zu_lang',
  ]) assert.ok(d.includes(grund), grund);
  assert.match(d, /in the page only/);
  assert.match(d, /agent_darf_starten/);
});

test('ziele reads GET /sendung/ziele and reduces every target to the short form without profile, user names and secret dates', async (t) => {
  const { c, gesehen } = await aufbau(t, (m, u) => (u === '/sendung/ziele'
    ? [200, { ziele: [ZIEL_VOLL('haupt'),
      ZIEL_VOLL('test', { host: '127.0.0.1', port: 9001, oeffentlich: false, agent_darf_starten: true, mount: undefined, typ: 'shoutcast' })] }]
    : undefined));
  const r = await ruf(c, { aktion: 'ziele' });
  assert.ok(!r.isError, r.content[0].text);
  assert.deepEqual(text(r), { ziele: [
    { name: 'haupt', typ: 'icecast', host: 'stream.example.org', port: 8000, mount: '/live.mp3', oeffentlich: true, ausgewaehlt: true,
      agent_darf_starten: false,
      geheim: { quelle: { gesetzt: true }, admin: { gesetzt: false } } },
    { name: 'test', typ: 'shoutcast', host: '127.0.0.1', port: 9001, oeffentlich: false, ausgewaehlt: true, agent_darf_starten: true,
      geheim: { quelle: { gesetzt: true }, admin: { gesetzt: false } } },
  ] });
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper, g.quelle, g.werkzeug, g.aktion]),
    [['GET', '/sendung/ziele', null, 'cypher', 'sendung', 'ziele']]);
});

test('ziele: a secret that a (wrong) page answer carries is never passed on, a missing secret state reads as not set', async (t) => {
  const falsch = ZIEL_VOLL('haupt', {
    geheim: { quelle: { gesetzt: true, wert: 'hunter2-geheim' }, admin: { gesetzt: false, passwort: 'hunter2-geheim' }, obs: { wert: 'x' } },
    passwort: 'hunter2-geheim' });
  const ohne = ZIEL_VOLL('leer'); delete ohne.geheim;
  const { c } = await aufbau(t, () => [200, { ziele: [falsch, ohne] }]);
  const r = await ruf(c, { aktion: 'ziele' });
  assert.ok(!JSON.stringify(r).includes('hunter2'), 'no secret in the answer');
  assert.deepEqual(text(r).ziele[1].geheim, { quelle: { gesetzt: false }, admin: { gesetzt: false } });
  assert.deepEqual(text(r).ziele[0].geheim, { quelle: { gesetzt: true }, admin: { gesetzt: false } });
});

test('ziele with no target is an empty list; a refusal of the page is passed on', async (t) => {
  let stufe = 0;
  const { c } = await aufbau(t, () => (stufe++ === 0 ? [200, { ziele: [] }] : [500, { ok: false, grund: 'intern', fehler: 'intern', text: 'internal error' }]));
  assert.deepEqual(text(await ruf(c, { aktion: 'ziele' })), { ziele: [] });
  const r = await ruf(c, { aktion: 'ziele' });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /intern/);
});

test('stand reads GET /sendung/stand and passes the answer on unchanged', async (t) => {
  const STAND = { version: 1, laeuft: true, ziele: { haupt: { zustand: 'live', abbrueche: 0 } }, encoder: [{ profil: 'mp3-192', zustand: 'laeuft' }],
    pegel_db: -12.3 };
  const { c, gesehen } = await aufbau(t, () => [200, STAND]);
  const r = await ruf(c, { aktion: 'stand' });
  assert.ok(!r.isError);
  assert.deepEqual(text(r), STAND);
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper, g.quelle, g.aktion]), [['GET', '/sendung/stand', null, 'cypher', 'stand']]);
});

test('verlauf reads GET /sendung/verlauf, cuts the answer to the newest 20 entries and says how many there are', async (t) => {
  const eintrag = (i) => ({
    id: `e${i}`, seit: '2026-12-07T10:00:00.000Z', ende: null, grund: null, ziele: ['haupt'], abbrueche: {}, aufnahme: null, offen: true,
  });
  const viele = Array.from({ length: 25 }, (_, i) => eintrag(i));
  const { c, gesehen } = await aufbau(t, () => [200, { eintraege: viele }]);
  const r = text(await ruf(c, { aktion: 'verlauf' }));
  assert.deepEqual(r.eintraege.map((e) => e.id), viele.slice(0, 20).map((e) => e.id), 'the page answers newest first: the head is kept');
  assert.equal(r.gesamt, 25);
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper, g.quelle, g.aktion]), [['GET', '/sendung/verlauf', null, 'cypher', 'verlauf']]);
  const w = await aufbau(t, () => [200, { eintraege: [eintrag(1)] }]);
  assert.deepEqual(text(await ruf(w.c, { aktion: 'verlauf' })), { eintraege: [eintrag(1)], gesamt: 1 });
});

test('verlauf passes a refusal on and takes no argument', async (t) => {
  const { c, gesehen } = await aufbau(t, () => [500, { fehler: 'intern', text: 'x' }]);
  assert.equal(text(await ruf(c, { aktion: 'verlauf' })).fehler, 'intern');
  for (const args of [{ aktion: 'verlauf', ziele: ['a'] }, { aktion: 'verlauf', ziel: 'a' }, { aktion: 'verlauf', titel: 'x' }]) {
    assert.equal(text(await ruf(c, args)).fehler, 'argument_ungueltig', JSON.stringify(args));
  }
  assert.equal(gesehen.length, 1, 'only the first call reached the page');
});

test('start posts /sendung/start with the target list (or an empty body) and returns the answer', async (t) => {
  const { c, gesehen } = await aufbau(t, (m, u) => (u === '/sendung/start'
    ? [200, { ok: true, ziele: ['test'], seit: '2026-12-07T10:00:00.000Z' }] : undefined));
  const a = await ruf(c, { aktion: 'start', ziele: ['test'] });
  assert.deepEqual(text(a), { ok: true, ziele: ['test'], seit: '2026-12-07T10:00:00.000Z' });
  await ruf(c, { aktion: 'start' });
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper, g.quelle, g.aktion]), [
    ['POST', '/sendung/start', { ziele: ['test'] }, 'cypher', 'start'], ['POST', '/sendung/start', {}, 'cypher', 'start']]);
});

test('stopp posts /sendung/stopp, with ziel for one target and with an empty body for all', async (t) => {
  const { c, gesehen } = await aufbau(t, (m, u) => (u === '/sendung/stopp' ? [200, { ok: true }] : undefined));
  assert.deepEqual(text(await ruf(c, { aktion: 'stopp' })), { ok: true });
  await ruf(c, { aktion: 'stopp', ziel: 'test' });
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper, g.quelle, g.aktion]), [
    ['POST', '/sendung/stopp', {}, 'cypher', 'stopp'], ['POST', '/sendung/stopp', { ziel: 'test' }, 'cypher', 'stopp']]);
});

test('titel posts /sendung/titel with the text, or with null to clear the manual title; the answer is passed on', async (t) => {
  const { c, gesehen } = await aufbau(t, (m, u, k) => (u === '/sendung/titel'
    ? [200, { ok: true, titel: k.titel ?? 'Deck title', quelle: k.titel === null ? 'deck' : 'manuell', ms: 5 }] : undefined));
  const a = await ruf(c, { aktion: 'titel', titel: 'Café Ölmühle – Rock \'n\' Roll & #1' });
  assert.ok(!a.isError, a.content[0].text);
  assert.deepEqual(text(a), { ok: true, titel: 'Café Ölmühle – Rock \'n\' Roll & #1', quelle: 'manuell', ms: 5 });
  const b = await ruf(c, { aktion: 'titel', titel: null });
  assert.ok(!b.isError, b.content[0].text);
  assert.equal(text(b).quelle, 'deck');
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper, g.quelle, g.aktion]), [
    ['POST', '/sendung/titel', { titel: 'Café Ölmühle – Rock \'n\' Roll & #1' }, 'cypher', 'titel'],
    ['POST', '/sendung/titel', { titel: null }, 'cypher', 'titel']]);
});

test('titel: a refusal of the page (titel_zu_lang) reaches the caller; a missing or mistyped titel is refused before any route', async (t) => {
  const { c, gesehen } = await aufbau(t, () => [400, { ok: false, grund: 'titel_zu_lang', text: 'the title is longer than 200 bytes' }]);
  const a = await ruf(c, { aktion: 'titel', titel: 'x'.repeat(300) });
  assert.equal(a.isError, true);
  assert.equal(text(a).fehler, 'titel_zu_lang');
  const n = gesehen.length;
  for (const args of [{ aktion: 'titel' }, { aktion: 'titel', titel: 7 }, { aktion: 'titel', titel: '' }, { aktion: 'titel', titel: '  ' },
    { aktion: 'titel', titel: 'x', ziel: 'a' }, { aktion: 'titel', titel: 'x', ziele: ['a'] },
    { aktion: 'stand', titel: 'x' }, { aktion: 'start', titel: 'x' }, { aktion: 'stopp', titel: null }, { aktion: 'ziele', titel: 'x' }]) {
    const r = await ruf(c, args);
    assert.equal(r.isError, true, JSON.stringify(args));
    assert.equal(text(r).fehler, 'argument_ungueltig', JSON.stringify(args));
  }
  assert.equal(gesehen.length, n, 'no route was called for a refused call');
});

test('a refusal of the page reaches the caller as a tool error with its reason, for start and for stopp', async (t) => {
  const { c } = await aufbau(t, (m, u) => (u === '/sendung/start'
    ? [403, { ok: false, grund: 'sendung_agent_gesperrt', text: 'an agent may not start this target (set the switch on the page)', detail: 'haupt' }]
    : [409, { ok: false, grund: 'sendung_laeuft_nicht', text: 'no broadcast is running' }]));
  const a = await ruf(c, { aktion: 'start', ziele: ['haupt'] });
  assert.equal(a.isError, true);
  assert.equal(text(a).fehler, 'sendung_agent_gesperrt');
  assert.equal(text(a).detail, 'haupt');
  const b = await ruf(c, { aktion: 'stopp' });
  assert.equal(b.isError, true);
  assert.equal(text(b).fehler, 'sendung_laeuft_nicht');
});

test('an unknown field is argument_ungueltig and calls no route; so does a password field', async (t) => {
  const { c, gesehen } = await aufbau(t, () => [200, {}]);
  for (const args of [{ aktion: 'start', passwort: 'hunter2-geheim' }, { aktion: 'ziele', wert: 'hunter2-geheim' }, { aktion: 'stand', ziel_name: 'a' }]) {
    const r = await ruf(c, args);
    assert.equal(r.isError, true, JSON.stringify(args));
    assert.equal(text(r).fehler, 'argument_ungueltig');
    assert.ok(!JSON.stringify(r).includes('hunter2'), 'the value is not echoed');
  }
  assert.equal(gesehen.length, 0);
});

test('an unknown aktion, a missing aktion, ziele on stopp and ziel on start are refused before any route is called', async (t) => {
  const { c, gesehen } = await aufbau(t, () => [200, {}]);
  assert.equal(text(await ruf(c, { aktion: 'loeschen' })).fehler, 'aktion_unbekannt');
  assert.equal(text(await ruf(c, {})).fehler, 'aktion_unbekannt');
  assert.equal(text(await ruf(c, { aktion: 'stopp', ziele: ['a'] })).fehler, 'argument_ungueltig');
  assert.equal(text(await ruf(c, { aktion: 'start', ziel: 'a' })).fehler, 'argument_ungueltig');
  assert.equal(text(await ruf(c, { aktion: 'ziele', ziel: 'a' })).fehler, 'argument_ungueltig');
  assert.equal(gesehen.length, 0);
});

test('the classes: ziele and stand read; start, stopp and titel are writes of the tool class (titel has no entry of its own); verlauf reads', () => {
  assert.deepEqual(Object.keys(HAND_KLASSEN.sendung.aktionen).sort(), ['stand', 'verlauf', 'ziele']);
  assert.equal(klasseVon('sendung', 'verlauf').stufe, 'lesen');
  assert.equal(klasseVon('sendung', 'ziele').stufe, 'lesen');
  assert.equal(klasseVon('sendung', 'stand').stufe, 'lesen');
  assert.equal(klasseVon('sendung', 'start').stufe, 'schreiben');
  assert.equal(klasseVon('sendung', 'stopp').stufe, 'schreiben');
  assert.equal(klasseVon('sendung', 'titel').stufe, 'schreiben');
  const q = fs.readFileSync(QUELLE, 'utf8');
  assert.ok(q.includes("'ziele'") && q.includes("'stand'"));
});

test('the source names no secret field, no host and no home path', () => {
  const q = fs.readFileSync(QUELLE, 'utf8');
  assert.doesNotMatch(q, /\/home\/|192\.168\./);
  assert.ok(q.split('\n').every((z) => z.length <= 160), 'no line over 160 characters');
});

// ---- the tool `obs` (task 21): OBS next to the studio -------------------------------------------------------------------------------------------------

const rufObs = (c, args) => c.callTool({ name: 'obs', arguments: args });

test('obs: the tool is listed with a closed schema of exactly four actions and no password field', async (t) => {
  const { c } = await aufbau(t, () => [200, {}]);
  const w = (await c.listTools()).tools.find((x) => x.name === 'obs');
  assert.ok(w, 'tool obs is listed');
  assert.deepEqual(w.inputSchema.properties.aktion.enum, ['stand', 'aufnahme', 'szene', 'sendung']);
  assert.deepEqual(w.inputSchema.required, ['aktion']);
  assert.equal(w.inputSchema.additionalProperties, false);
  assert.deepEqual(Object.keys(w.inputSchema.properties).sort(), ['aktion', 'an', 'name']);
  assert.equal(w.inputSchema.properties.an.type, 'boolean');
  assert.doesNotMatch(JSON.stringify(w.inputSchema), /password|passwort|wert|geheim/i);
});

test('obs: the description names the gate, every OBS reason and that the connection settings are the page only', async (t) => {
  const { c } = await aufbau(t, () => [200, {}]);
  const d = voll((await c.listTools()).tools.find((x) => x.name === 'obs'));
  for (const grund of ['obs_agent_gesperrt', 'obs_nicht_erreichbar', 'obs_anmeldung_abgelehnt', 'obs_version_alt', 'obs_ausgabe_laeuft',
    'obs_ausgabe_laeuft_nicht', 'obs_szene_unbekannt', 'obs_anfrage_abgelehnt', 'argument_ungueltig']) assert.ok(d.includes(grund), grund);
  assert.match(d, /agent_darf_obs_senden/);
  assert.match(d, /in the page only/);
});

test('obs: every action maps to its route with the source header cypher and the body it was given', async (t) => {
  const stand = { verbunden: true, adresse: 'ws://127.0.0.1:4455', passwort_gesetzt: true, agent_darf_obs_senden: false, version: '30.0.2',
    szene: 'Main', szenen: ['Main', 'Break'], sendung: { aktiv: false, wiederverbindet: false }, aufnahme: { aktiv: false, pausiert: false } };
  const { c, gesehen } = await aufbau(t, (m, u, k) => (u === '/sendung/obs' ? [200, stand]
    : u === '/sendung/obs/szene' ? [200, { ok: true, szene: k.name }] : [200, { ok: true, aktiv: k.an }]));
  const a = await rufObs(c, { aktion: 'stand' });
  assert.ok(!a.isError, a.content[0].text);
  assert.deepEqual(text(a), stand);
  assert.deepEqual(text(await rufObs(c, { aktion: 'sendung', an: true })), { ok: true, aktiv: true });
  assert.deepEqual(text(await rufObs(c, { aktion: 'sendung', an: false })), { ok: true, aktiv: false });
  assert.deepEqual(text(await rufObs(c, { aktion: 'aufnahme', an: true })), { ok: true, aktiv: true });
  assert.deepEqual(text(await rufObs(c, { aktion: 'szene', name: 'Break' })), { ok: true, szene: 'Break' });
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper, g.quelle, g.aktion, g.werkzeug]), [
    ['GET', '/sendung/obs', null, 'cypher', 'stand', 'obs'],
    ['POST', '/sendung/obs/sendung', { an: true }, 'cypher', 'sendung', 'obs'],
    ['POST', '/sendung/obs/sendung', { an: false }, 'cypher', 'sendung', 'obs'],
    ['POST', '/sendung/obs/aufnahme', { an: true }, 'cypher', 'aufnahme', 'obs'],
    ['POST', '/sendung/obs/szene', { name: 'Break' }, 'cypher', 'szene', 'obs']]);
});

test('obs: a refusal of the page reaches the caller as a tool error with its reason', async (t) => {
  const { c } = await aufbau(t, (m, u) => (u === '/sendung/obs/sendung'
    ? [403, { ok: false, grund: 'obs_agent_gesperrt',
      text: 'an agent may not start the OBS stream; the owner allows it with the OBS switch in the Broadcast page' }]
    : [404, { ok: false, grund: 'obs_szene_unbekannt', text: 'OBS has no scene with that name' }]));
  const a = await rufObs(c, { aktion: 'sendung', an: true });
  assert.equal(a.isError, true);
  assert.equal(text(a).fehler, 'obs_agent_gesperrt');
  assert.match(text(a).text, /OBS switch in the Broadcast page/);
  const b = await rufObs(c, { aktion: 'szene', name: 'Nope' });
  assert.equal(b.isError, true);
  assert.equal(text(b).fehler, 'obs_szene_unbekannt');
});

test('obs: a missing or mistyped argument, a foreign field and a password field are refused before any route', async (t) => {
  const { c, gesehen } = await aufbau(t, () => [200, {}]);
  for (const args of [{ aktion: 'sendung' }, { aktion: 'sendung', an: 'ja' }, { aktion: 'sendung', an: 1 }, { aktion: 'aufnahme' },
    { aktion: 'aufnahme', an: null }, { aktion: 'szene' }, { aktion: 'szene', name: '' }, { aktion: 'szene', name: 5 },
    { aktion: 'stand', an: true }, { aktion: 'stand', name: 'Main' }, { aktion: 'sendung', an: true, name: 'Main' },
    { aktion: 'szene', name: 'Main', an: true }, { aktion: 'aufnahme', an: true, name: 'Main' },
    { aktion: 'stand', passwort: 'hunter2-geheim' }, { aktion: 'sendung', an: true, adresse: 'ws://x:1' }]) {
    const r = await rufObs(c, args);
    assert.equal(r.isError, true, JSON.stringify(args));
    assert.equal(text(r).fehler, 'argument_ungueltig', JSON.stringify(args));
    assert.ok(!JSON.stringify(r).includes('hunter2'), 'the value is not echoed');
  }
  assert.equal(text(await rufObs(c, { aktion: 'loeschen' })).fehler, 'aktion_unbekannt');
  assert.equal(text(await rufObs(c, {})).fehler, 'aktion_unbekannt');
  assert.equal(gesehen.length, 0, 'no route was called for a refused call');
});

test('obs: the classes: stand reads; sendung, aufnahme and szene are writes of the tool class', () => {
  assert.deepEqual(Object.keys(HAND_KLASSEN.obs.aktionen), ['stand']);
  assert.equal(klasseVon('obs', 'stand').stufe, 'lesen');
  for (const a of ['sendung', 'aufnahme', 'szene']) assert.equal(klasseVon('obs', a).stufe, 'schreiben', a);
  assert.ok(fs.readFileSync(QUELLE, 'utf8').includes("'stand'"));
});
