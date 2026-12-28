// Wave 26 lane GEWISSEN: the hand tool `gewissen` (the counter per voice) against a stub page server over stdio: the read is a GET, the four actions are
// POSTs with the aktion in the header, and ueberblick carries the short form only when a stream is due.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { baueUeberblick } from '../hand_ueberblick.ts';
import { gewissenFeld } from '../hand_gewissen.ts';
import { HAND_KLASSEN } from '../../ui/http/hand_klassen.ts';
import { voll } from './support/proj_change_full.mjs';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');
const zeile = (strom, rolle, takte_alt, gewissen, urteil) => ({ strom, rolle, rolle_quelle: 'gesetzt', gewicht: 1, material_seit_takt: 1, takte_alt, nie_aus: false, quelle: 'muster', gewissen, urteil });
const STAND = { takt: 4891, quelle: 'seit_start', faktor: 1, schwellen: { faellig: 24, ruhen: 48, ueberfaellig: 72 },
  stand: [zeile(5, 'lead', 201, 603, 'ueberfaellig'), zeile(7, 'perkussion', 290, 232, 'ueberfaellig'), zeile(3, 'figur', 18, 27, 'faellig'), zeile(1, 'geruest', 18, 7, 'frisch')] };

async function aufbau(t, antworten) {
  const gesehen = [];
  const s = http.createServer((q, a) => {
    let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => {
      const koerper = b ? JSON.parse(b) : null;
      gesehen.push({ methode: q.method, pfad: q.url, koerper, aktion: q.headers['x-djk-aktion'], werkzeug: q.headers['x-djk-werkzeug'], quelle: q.headers['x-djk-quelle'] });
      const [code, j] = antworten(q.method, q.url, koerper);
      a.writeHead(code, { 'content-type': 'application/json' }); a.end(JSON.stringify(j));
    });
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.close(); });
  return { c, gesehen };
}
const ruf = (c, args) => c.callTool({ name: 'gewissen', arguments: args });
const text = (r) => JSON.parse(r.content[0].text);

test('stand is the default: a GET of /gewissen, the page answer unchanged', async (t) => {
  const { c, gesehen } = await aufbau(t, () => [200, STAND]);
  const r = await ruf(c, {});
  assert.ok(!r.isError);
  assert.deepEqual(text(r), STAND);
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.aktion, g.werkzeug, g.quelle]), [['GET', '/gewissen', 'stand', 'gewissen', 'cypher']]);
  await ruf(c, { aktion: 'stand' });
  assert.equal(gesehen[1].methode, 'GET');
});

test('the four actions are POSTs with the aktion in the body and in the header, and only the fields they take', async (t) => {
  const { c, gesehen } = await aufbau(t, (m, u, k) => [200, { ok: true, aktion: k?.aktion, ...STAND }]);
  await ruf(c, { aktion: 'rolle', strom: 5, rolle: 'lead' });
  await ruf(c, { aktion: 'gelobt' });
  await ruf(c, { aktion: 'zu_viel', strom: 7 });
  await ruf(c, { aktion: 'faktor', wert: 0.5 });
  await ruf(c, { aktion: 'lassen', strom: 5, takte: 16 });
  await ruf(c, { aktion: 'lassen', strom: 3 });
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.aktion, g.koerper]), [
    ['POST', '/gewissen', 'rolle', { aktion: 'rolle', strom: 5, rolle: 'lead' }],
    ['POST', '/gewissen', 'gelobt', { aktion: 'gelobt' }],
    ['POST', '/gewissen', 'zu_viel', { aktion: 'zu_viel', strom: 7 }],
    ['POST', '/gewissen', 'faktor', { aktion: 'faktor', wert: 0.5 }],
    ['POST', '/gewissen', 'lassen', { aktion: 'lassen', strom: 5, takte: 16 }],
    ['POST', '/gewissen', 'lassen', { aktion: 'lassen', strom: 3 }]]);
});

test('a refusal of the page is a tool error with its field; an unknown field or action is refused before it is sent', async (t) => {
  const { c, gesehen } = await aufbau(t, () => [409, { fehler: 'strom_still', text: 'stream 6 is silent: there is nothing to count' }]);
  const r = await ruf(c, { aktion: 'zu_viel', strom: 6 });
  assert.equal(r.isError, true);
  assert.equal(text(r).fehler, 'strom_still');
  const f = await ruf(c, { aktion: 'rolle', stream: 5 });
  assert.equal(f.isError, true);
  assert.match(f.content[0].text, /argument_ungueltig/);
  const a = await c.callTool({ name: 'gewissen', arguments: { aktion: 'loeschen' } });
  assert.equal(a.isError, true);
  assert.equal(gesehen.length, 1, 'only the first one was sent');
});

test('the tool text carries the definition: weights, thresholds, what counts, the actions', async (t) => {
  const { c } = await aufbau(t, () => [200, STAND]);
  const x = (await c.listTools()).tools.find((y) => y.name === 'gewissen');
  assert.ok(x);
  assert.deepEqual(Object.keys(x.inputSchema.properties), ['aktion', 'strom', 'rolle', 'wert', 'takte', 'parts', 'bpm']);
  for (const wort of ['geruest 0.4', 'textur 0.6', 'perkussion 0.8', 'bass 1.0', 'figur 1.5', 'lead 3.0', '24', '48', '72', 'nie_aus', 'lowering is not resting', 'gelobt', 'zu_viel', 'faktor', 'ueberfaellig', 'seit_start', 'lassen', 'gelassen', 'gelassen_bis', 'sound ride']) {
    assert.ok(voll(x).includes(wort), `the description names ${wort}`);
  }
  const szene = (await c.listTools()).tools.find((y) => y.name === 'szene');
  assert.match(voll(szene), /when the human praised what plays, call gewissen gelobt/);
});

test('class: the read is a read, the actions are writes (the class of the stream write)', () => {
  const k = HAND_KLASSEN.gewissen;
  assert.deepEqual([k.stufe, k.aktionen.stand.stufe, HAND_KLASSEN.strudel.stufe], ['schreiben', 'lesen', 'schreiben']);
});

test('set and sound are reads of their own, and the tool text says what the sound check measures', async (t) => {
  const block = { sound: { low_end: { measured: false, why: 'no kick is playing' }, width: { measured: false, why: 'master and cue are silent' } } };
  const { c, gesehen } = await aufbau(t, () => [200, block]);
  assert.deepEqual(text(await ruf(c, { aktion: 'sound' })), block);
  await ruf(c, { aktion: 'set' });
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad]), [['GET', '/gewissen?sound=1'], ['GET', '/gewissen?set=1']]);
  assert.equal(HAND_KLASSEN.gewissen.aktionen.sound.stufe, 'lesen');
  const x = (await c.listTools()).tools.find((y) => y.name === 'gewissen');
  for (const wort of ['SOUND CHECK', 'kick_minus_bass_db', '12 dB', '0.97', '0.2', 'NOT MEASURED', 'headphones']) assert.ok(voll(x).includes(wort), `the description names ${wort}`);
});

test('the short form: highest voice and how many are due, nothing while all are fresh or the route is missing', () => {
  assert.deepEqual(gewissenFeld(STAND), { hoechster: { strom: 5, rolle: 'lead', takte_alt: 201, gewissen: 603, urteil: 'ueberfaellig' }, faellige: 3 });
  assert.equal(gewissenFeld({ stand: [zeile(1, 'geruest', 18, 7, 'frisch')] }), null);
  assert.equal(gewissenFeld({ stand: [] }), null);
  assert.equal(gewissenFeld(null), null);
  assert.equal(gewissenFeld({ fehler: 'x' }), null);
});

test('the short form skips the voices that are left alone: they are neither the highest nor due', () => {
  const st = { stand: [zeile(5, 'lead', 201, 603, 'gelassen'), zeile(3, 'figur', 30, 45, 'faellig'), zeile(1, 'geruest', 18, 7, 'frisch')] };
  assert.deepEqual(gewissenFeld(st), { hoechster: { strom: 3, rolle: 'figur', takte_alt: 30, gewissen: 45, urteil: 'faellig' }, faellige: 1 });
  assert.equal(gewissenFeld({ stand: [zeile(5, 'lead', 201, 603, 'gelassen'), zeile(1, 'geruest', 18, 7, 'frisch')] }), null);
});

test('closed voices are left out: of the stand (named under closed) and of the short form; a due machine is in both', async (t) => {
  const maschine = { place: 1, patterns: [2], bars: 700, counter: 700, verdict: 'overdue', changed_by: 'start' };
  const mit = { ...STAND, stand: [{ ...STAND.stand[0], unhoerbar: true }, ...STAND.stand.slice(1)], machines: [maschine, { ...maschine, place: 2, closed: true }] };
  assert.deepEqual(gewissenFeld(mit), { hoechster: { place: 1, rolle: 'machine', takte_alt: 700, gewissen: 700, urteil: 'overdue' }, faellige: 3 });
  assert.deepEqual(gewissenFeld({ stand: [], machines: [{ ...maschine, closed: true }] }), null);
  const { c } = await aufbau(t, () => [200, mit]);
  const j = text(await ruf(c, {}));
  assert.deepEqual([j.stand.map((z) => z.strom), j.closed, j.machines], [[7, 3, 1], ['stream 5', 'machine place 2'], [maschine]]);
});

test('ueberblick carries gewissen only when a stream is due; without the source it is as before', () => {
  const lage = { uhr: { takt: 4891, bpm: 130 }, regler: {}, studio: { stroeme: [] }, plaetze: [] };
  const q = { lage, strudel: {}, graphen: null, graphPlaetze: null, routing: null, maschine: null, loopdeck: null, mitschnitt: null, pegel: null, kits: null, loops: null, bestand: null, presets: null, klang: null };
  assert.deepEqual(baueUeberblick({ ...q, gewissen: STAND }).gewissen, { hoechster: { strom: 5, rolle: 'lead', takte_alt: 201, gewissen: 603, urteil: 'ueberfaellig' }, faellige: 3 });
  assert.equal('gewissen' in baueUeberblick({ ...q, gewissen: { stand: [zeile(1, 'geruest', 3, 1, 'frisch')] } }), false);
  assert.equal('gewissen' in baueUeberblick(q), false);
  assert.equal('gewissen' in baueUeberblick({ ...q, gewissen: null }), false);
});
