// The hand tool `bibliothek_ordner` (library plan task 5) against a stub page server over stdio: every action maps to its route with the source header
// `cypher`, `dazu` derives the source name like the page does (both functions are compared on one table), a refusal reaches the caller, classes are pinned.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { HAND_KLASSEN, klasseVon } from '../../ui/http/hand_klassen.ts';
import { ordnerName as handName } from '../hand_vorbereitung.ts';
import { ordnerName as seitenName } from '../../ui/public/browser/sektion_library.js';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');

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
const ruf = (c, args) => c.callTool({ name: 'bibliothek_ordner', arguments: args });
const text = (r) => JSON.parse(r.content[0].text);
const SICHT = (...namen) => ({ datei: 'q.toml', wurzeln: namen.map((name) => ({ name, art: 'track', pfad: `/m/${name}`, erreichbar: true })) });
const EINLESEN = { phase: 'ruht', name: '', neu: 0, gesamt: 0, ohne_datei: 0, auftrag: 0, ausgeschlossen: 0 };

test('the tool is listed with a closed schema of exactly the four actions', async (t) => {
  const { c } = await aufbau(t, () => [200, {}]);
  const w = (await c.listTools()).tools.find((x) => x.name === 'bibliothek_ordner');
  assert.ok(w, 'tool bibliothek_ordner is listed');
  assert.deepEqual(w.inputSchema.properties.aktion.enum, ['dazu', 'einlesen', 'stand', 'quellen']);
  assert.deepEqual(w.inputSchema.required, ['aktion']);
  assert.equal(w.inputSchema.additionalProperties, false);
  assert.deepEqual(Object.keys(w.inputSchema.properties).sort(), ['aktion', 'art', 'name', 'pfad']);
  assert.deepEqual(w.inputSchema.properties.art.enum, ['track', 'sample', 'loop', 'oneshot']);
});

test('classes: quellen and stand read, dazu and einlesen write, nothing destroys', () => {
  assert.equal(klasseVon('bibliothek_ordner', 'quellen').stufe, 'lesen');
  assert.equal(klasseVon('bibliothek_ordner', 'stand').stufe, 'lesen');
  assert.equal(klasseVon('bibliothek_ordner', 'dazu').stufe, 'schreiben');
  assert.equal(klasseVon('bibliothek_ordner', 'einlesen').stufe, 'schreiben');
  assert.equal(klasseVon('bibliothek_ordner').art, undefined);
  assert.deepEqual(Object.keys(HAND_KLASSEN.bibliothek_ordner.aktionen).sort(), ['quellen', 'stand']);
});

test('quellen reads GET /quellen and stand reads GET /quellen/einlesen, both unchanged', async (t) => {
  const { c, gesehen } = await aufbau(t, (m, u) => (u === '/quellen' ? [200, SICHT('a')] : u === '/quellen/einlesen' ? [200, EINLESEN] : undefined));
  assert.deepEqual(text(await ruf(c, { aktion: 'quellen' })), SICHT('a'));
  assert.deepEqual(text(await ruf(c, { aktion: 'stand' })), EINLESEN);
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper, g.quelle, g.werkzeug, g.aktion]), [
    ['GET', '/quellen', null, 'cypher', 'bibliothek_ordner', 'quellen'],
    ['GET', '/quellen/einlesen', null, 'cypher', 'bibliothek_ordner', 'stand'],
  ]);
});

test('einlesen posts the name to /quellen/einlesen; no name is refused locally', async (t) => {
  const { c, gesehen } = await aufbau(t, () => [200, { laeuft: true, einlesen: { ...EINLESEN, phase: 'scan', name: 'elektro' } }]);
  const r = await ruf(c, { aktion: 'einlesen', name: 'elektro' });
  assert.ok(!r.isError, r.content[0].text);
  assert.equal(text(r).einlesen.phase, 'scan');
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper, g.aktion]), [['POST', '/quellen/einlesen', { name: 'elektro' }, 'einlesen']]);
  for (const args of [{ aktion: 'einlesen' }, { aktion: 'einlesen', name: '' }, { aktion: 'einlesen', pfad: '/m/x' }]) {
    const f = await ruf(c, args);
    assert.equal(f.isError, true, JSON.stringify(args));
    assert.equal(text(f).fehler, 'argument_ungueltig', JSON.stringify(args));
  }
  assert.equal(gesehen.length, 1, 'refused calls never reached the page');
});

test('dazu without pfad is refused locally and never reaches the page', async (t) => {
  const { c, gesehen } = await aufbau(t, () => [200, {}]);
  for (const args of [{ aktion: 'dazu' }, { aktion: 'dazu', pfad: '' }, { aktion: 'dazu', pfad: 7 }, { aktion: 'dazu', name: 'x' }]) {
    const r = await ruf(c, args);
    assert.equal(r.isError, true, JSON.stringify(args));
    assert.equal(text(r).fehler, 'argument_ungueltig', JSON.stringify(args));
  }
  assert.deepEqual(gesehen, []);
});

test('dazu defaults art to track, reads the taken names first and posts the derived name', async (t) => {
  const { c, gesehen } = await aufbau(t, (m, u) => (u === '/quellen' ? [200, SICHT('elektro techno', 'importe')]
    : u === '/quellen/dazu' ? [200, { ...SICHT('elektro techno', 'importe', 'elektro techno 2'), einlesen: { ...EINLESEN, phase: 'scan' } }] : undefined));
  const r = await ruf(c, { aktion: 'dazu', pfad: '/media/x/Elektro Techno' });
  assert.ok(!r.isError, r.content[0].text);
  assert.equal(text(r).einlesen.phase, 'scan');
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper, g.quelle, g.aktion]), [
    ['GET', '/quellen', null, 'cypher', 'dazu'],
    ['POST', '/quellen/dazu', { name: 'elektro techno 2', pfad: '/media/x/Elektro Techno', art: 'track' }, 'cypher', 'dazu'],
  ]);
});

test('dazu with a given name and art keeps both; the page list is not needed then', async (t) => {
  const { c, gesehen } = await aufbau(t, () => [200, SICHT('drums')]);
  assert.ok(!(await ruf(c, { aktion: 'dazu', pfad: '/m/Drums', name: 'drums', art: 'sample' })).isError);
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper]), [['POST', '/quellen/dazu', { name: 'drums', pfad: '/m/Drums', art: 'sample' }]]);
});

test('dazu refuses a name the CLI would read as an option, a name with a slash, one that is too long, and an unknown art', async (t) => {
  const { c, gesehen } = await aufbau(t, () => [200, {}]);
  for (const name of ['-live', ' x', '--', 'a/b', 'c'.repeat(41), '']) {
    const r = await ruf(c, { aktion: 'dazu', pfad: '/m/x', name });
    assert.equal(text(r).fehler, 'argument_ungueltig', `name ${JSON.stringify(name)}`);
  }
  assert.equal(text(await ruf(c, { aktion: 'dazu', pfad: '/m/x', art: 'album' })).fehler, 'argument_ungueltig');
  assert.deepEqual(gesehen, []);
});

test('dazu: a failing list of sources is passed on and nothing is posted; a refusal of the page reaches the caller whole', async (t) => {
  const a = await aufbau(t, (m, u) => (u === '/quellen' ? [500, { fehler: 'quellen_fehler', text: 'internal error in the source list' }] : [200, {}]));
  const f = await ruf(a.c, { aktion: 'dazu', pfad: '/m/x' });
  assert.equal(f.isError, true);
  assert.equal(text(f).fehler, 'quellen_fehler');
  assert.deepEqual(a.gesehen.map((g) => g.methode), ['GET']);
  const abgelehnt = { fehler: 'argument_ungueltig', text: 'pfad: an absolute folder path is required' };
  const b = await aufbau(t, (m, u) => (u === '/quellen' ? [200, SICHT()] : [400, abgelehnt]));
  const g = await ruf(b.c, { aktion: 'dazu', pfad: 'relativ/x' });
  assert.equal(g.isError, true);
  assert.equal(text(g).fehler, 'argument_ungueltig');
});

test('dazu: the hand and the page derive the same name from one table of folder paths', () => {
  const pfade = ['/media/x/My Tracks', '/media/x/Elektro_Techno-2024', '/m/Björk Ärger Straße', "/m/DJ's best #1 (live)", '/m/x/', '/m/日本', '/',
    '/m/-live', '/m/-1 sets', '/m/--', '/m/- _x', '/m/ -y', `/m/-${'c'.repeat(80)}`, `/m/${'a'.repeat(80)}`, 'C:\\Musik\\Neu Gekauft', '', '/m/techno'];
  const vergeben = [[], ['live'], ['techno', 'techno 2'], ['Tracks', 'x'], ['a'.repeat(40)]];
  for (const p of pfade) for (const v of vergeben) assert.equal(handName(p, v), seitenName(p, v), `${JSON.stringify(p)} with ${JSON.stringify(v)}`);
  assert.equal(handName('/m/-live', ['live']), 'live 2');
  for (const p of pfade) assert.match(handName(p), /^[a-z0-9_][a-z0-9 _-]{0,39}$/);
});

test('the description names the actions and the refusal codes', async (t) => {
  const { c } = await aufbau(t, () => [200, {}]);
  const d = (await c.listTools()).tools.find((x) => x.name === 'bibliothek_ordner').description;
  const worte = ['dazu', 'einlesen', 'stand', 'quellen', 'ordner_unerreichbar', 'ordner_scan_laeuft', 'argument_ungueltig', 'track'];
  for (const wort of worte) assert.ok(d.includes(wort), wort);
});
