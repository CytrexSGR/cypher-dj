// The hand tool `vorbereitung` (library plan task 14) against a stub page server over stdio: every action maps to its route with the source header
// `cypher`, `stand` answers one short line, local refusals never reach the page, classes are pinned.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { HAND_KLASSEN, klasseVon } from '../../ui/http/hand_klassen.ts';
import { standZeile } from '../hand_vorbereitung.ts';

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
const ruf = (c, args) => c.callTool({ name: 'vorbereitung', arguments: args });
const text = (r) => JSON.parse(r.content[0].text);
const AUFTRAG = { offen: 6000, laeuft: 3, fertig: 412, fehler: 3, ohne_datei: 279, ausgeschlossen: 40, gesamt: 6737 };
const STAND = (extra = {}) => ({ ok: true, laeuft: true, einheit: 'cypherdj-vorbereitung-nacht', pause: false, auftrag: AUFTRAG,
  lauf: { laeuft: true, nacht: true, pause_grund: 'musik' }, ruhe: { klingt: true, seit: 1 }, timer: { geplant: true, naechster: null }, ...extra });
const MID = 'a1b2c3d4e5f60718';

test('the tool is listed with a closed schema of exactly the six actions', async (t) => {
  const { c } = await aufbau(t, () => [200, {}]);
  const w = (await c.listTools()).tools.find((x) => x.name === 'vorbereitung');
  assert.ok(w, 'tool vorbereitung is listed');
  assert.deepEqual(w.inputSchema.properties.aktion.enum, ['stand', 'start', 'stopp', 'pause', 'auftrag', 'fehler']);
  assert.deepEqual(w.inputSchema.required, ['aktion']);
  assert.equal(w.inputSchema.additionalProperties, false);
  assert.deepEqual(Object.keys(w.inputSchema.properties).sort(), ['an', 'aktion', 'jobs', 'material_ids', 'max', 'neu', 'prioritaet'].sort());
  assert.deepEqual(w.inputSchema.properties.prioritaet.enum, ['jetzt', 'ordner', 'set', 'zuletzt', 'bestand']);
});

test('classes: stand and fehler read, every other action writes, nothing destroys or stops sound', () => {
  assert.equal(klasseVon('vorbereitung', 'stand').stufe, 'lesen');
  assert.equal(klasseVon('vorbereitung', 'fehler').stufe, 'lesen');
  for (const a of ['start', 'stopp', 'pause', 'auftrag']) {
    assert.equal(klasseVon('vorbereitung', a).stufe, 'schreiben', a);
    assert.equal(klasseVon('vorbereitung', a).art, undefined, a);
  }
  assert.deepEqual(Object.keys(HAND_KLASSEN.vorbereitung.aktionen).sort(), ['fehler', 'stand']);
});

test('stand reads GET /vorbereitung/stand and answers one short line with the numbers', async (t) => {
  const { c, gesehen } = await aufbau(t, () => [200, STAND()]);
  const r = await ruf(c, { aktion: 'stand' });
  assert.ok(!r.isError, r.content[0].text);
  const j = text(r);
  assert.equal(j.zeile, '412 of 6 418 prepared tonight, 3 errors, paused: music');
  assert.equal(j.laeuft, true);
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper, g.quelle, g.werkzeug, g.aktion]),
    [['GET', '/vorbereitung/stand', null, 'cypher', 'vorbereitung', 'stand']]);
});

test('standZeile: tracks without a beat get their own count, are no error and not part of the base', () => {
  const s = (auftrag) => standZeile({ ok: true, laeuft: false, pause: false, auftrag, lauf: null });
  assert.equal(s({ ...AUFTRAG, ohne_takt: 12 }), '412 of 6 418 prepared, 3 errors, 12 without beat, idle');
  assert.equal(s({ ...AUFTRAG, fehler: 0, ohne_takt: 1 }), '412 of 6 415 prepared, 1 without beat, idle');
  assert.equal(s({ ...AUFTRAG, fehler: 0, ohne_takt: 0 }), '412 of 6 415 prepared, idle');
  assert.equal(s({ ...AUFTRAG, fehler: 0, ohne_takt: -4 }), '412 of 6 415 prepared, idle', 'a damaged number says nothing');
});

test('standZeile: running, idle, paused by the pause file, one error, no queue, damaged answer', () => {
  const a = (o) => ({ offen: 0, laeuft: 0, fertig: 0, fehler: 0, ohne_datei: 0, ausgeschlossen: 0, ohne_takt: 0, gesamt: 0, ...o });
  assert.equal(standZeile(STAND({ lauf: { laeuft: true, nacht: true } })), '412 of 6 418 prepared tonight, 3 errors, running');
  assert.equal(standZeile(STAND({ lauf: { laeuft: true, nacht: false } })), '412 of 6 418 prepared, 3 errors, running');
  assert.equal(standZeile(STAND({ laeuft: false, lauf: null })), '412 of 6 418 prepared, 3 errors, idle');
  assert.equal(standZeile(STAND({ laeuft: false, lauf: null, pause: true })), '412 of 6 418 prepared, 3 errors, paused: pause');
  assert.equal(standZeile(STAND({ auftrag: a({ offen: 9, fertig: 1, fehler: 1 }), laeuft: false, lauf: null })), '1 of 11 prepared, 1 error, idle');
  assert.equal(standZeile(STAND({ auftrag: a({ offen: 5, fertig: 5 }), laeuft: false, lauf: null })), '5 of 10 prepared, idle');
  assert.equal(standZeile(STAND({ auftrag: a({}), laeuft: false, lauf: null })), 'nothing queued, idle');
  assert.equal(standZeile(STAND({ lauf: { laeuft: true, pause_grund: 'cdj' } })).endsWith('paused: cdj export'), true);
  assert.equal(standZeile(STAND({ lauf: { laeuft: true, pause_grund: 'kern' } })).endsWith('paused: music'), true);
  assert.equal(standZeile({}), 'no state');
  assert.equal(standZeile(null), 'no state');
  assert.equal(standZeile(STAND({ auftrag: a({ fertig: 1234567, offen: 1 }), laeuft: false, lauf: null })).startsWith('1 234 567 of 1 234 568 prepared'), true);
});

test('standZeile: a run stopped by the series brake or by changed code says so, only while nothing runs', () => {
  const serie = { art: 'serienfehler', stufe: 'pruefen', grund: 'kein_ergebnis', zahl: 20 };
  assert.equal(standZeile(STAND({ laeuft: false, lauf: { laeuft: false, halt: serie } })),
    '412 of 6 418 prepared, 3 errors, idle, stopped: 20 tracks in a row failed in pruefen (kein_ergebnis)');
  assert.equal(standZeile(STAND({ laeuft: false, lauf: { laeuft: false, halt: { art: 'code_geaendert' } } })),
    '412 of 6 418 prepared, 3 errors, idle, stopped: code changed during the run');
  assert.equal(standZeile(STAND({ laeuft: true, lauf: { laeuft: true, halt: serie } })), '412 of 6 418 prepared, 3 errors, running');
  assert.equal(standZeile(STAND({ laeuft: false, lauf: { laeuft: false, halt: { art: 'unbekannt' } } })), '412 of 6 418 prepared, 3 errors, idle');
  const ohneZahl = { art: 'serienfehler', zahl: 'x' };
  assert.equal(standZeile(STAND({ laeuft: false, lauf: { laeuft: false, halt: ohneZahl } })), '412 of 6 418 prepared, 3 errors, idle');
});

test('stand: an error of the page is passed on and carries no line', async (t) => {
  const { c } = await aufbau(t, () => [500, { fehler: 'vorbereitung_fehler', text: 'the preparation run or its queue could not be reached' }]);
  const r = await ruf(c, { aktion: 'stand' });
  assert.equal(r.isError, true);
  assert.equal(text(r).fehler, 'vorbereitung_fehler');
  assert.equal(text(r).zeile, undefined);
});

test('start posts jetzt true and the job count; a music pause answer reaches the caller whole', async (t) => {
  const antwort = { ok: true, gestartet: true, laeuft: true, pause_grund: 'musik', hinweis: 'music is playing' };
  const { c, gesehen } = await aufbau(t, () => [200, antwort]);
  assert.deepEqual(text(await ruf(c, { aktion: 'start', jobs: 2 })), antwort);
  assert.ok(!(await ruf(c, { aktion: 'start' })).isError);
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper, g.aktion]), [
    ['POST', '/vorbereitung/start', { jetzt: true, jobs: 2 }, 'start'],
    ['POST', '/vorbereitung/start', { jetzt: true }, 'start'],
  ]);
});

test('start: jobs outside 1 to 3 or not whole is refused locally', async (t) => {
  const { c, gesehen } = await aufbau(t, () => [200, {}]);
  for (const jobs of [0, 4, 1.5, -1, '2']) {
    const r = await ruf(c, { aktion: 'start', jobs });
    assert.equal(r.isError, true, String(jobs));
    assert.equal(text(r).fehler, 'argument_ungueltig', String(jobs));
  }
  assert.deepEqual(gesehen, []);
});

test('stopp posts an empty body; pause posts an (default true) and refuses a non-boolean locally', async (t) => {
  const { c, gesehen } = await aufbau(t, (m, u) => [200, u.endsWith('/pause') ? { ok: true, pause: true, gestoppt: 1 } : { ok: true, gestoppt: 0 }]);
  assert.deepEqual(text(await ruf(c, { aktion: 'stopp' })), { ok: true, gestoppt: 0 });
  assert.equal(text(await ruf(c, { aktion: 'pause' })).pause, true);
  assert.ok(!(await ruf(c, { aktion: 'pause', an: false })).isError);
  const f = await ruf(c, { aktion: 'pause', an: 'yes' });
  assert.equal(text(f).fehler, 'argument_ungueltig');
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper, g.aktion]), [
    ['POST', '/vorbereitung/stopp', {}, 'stopp'],
    ['POST', '/vorbereitung/pause', { an: true }, 'pause'],
    ['POST', '/vorbereitung/pause', { an: false }, 'pause'],
  ]);
});

test('auftrag posts the ids with the priority; no ids, empty list, non-strings and a bad priority are refused locally', async (t) => {
  const { c, gesehen } = await aufbau(t, () => [200, { ok: true, auftrag: { neu: 2 } }]);
  assert.deepEqual(text(await ruf(c, { aktion: 'auftrag', material_ids: [MID, 'b1b2c3d4e5f60718'], prioritaet: 'set' })), { ok: true, auftrag: { neu: 2 } });
  assert.ok(!(await ruf(c, { aktion: 'auftrag', material_ids: [MID] })).isError);
  for (const args of [{ aktion: 'auftrag' }, { aktion: 'auftrag', material_ids: [] }, { aktion: 'auftrag', material_ids: 'x' },
    { aktion: 'auftrag', material_ids: [7] },
    { aktion: 'auftrag', material_ids: [MID], prioritaet: 'sofort' }, { aktion: 'auftrag', material_ids: new Array(2001).fill(MID) }]) {
    const r = await ruf(c, args);
    assert.equal(r.isError, true, JSON.stringify(args).slice(0, 80));
    assert.equal(text(r).fehler, 'argument_ungueltig', JSON.stringify(args).slice(0, 80));
  }
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper, g.aktion]), [
    ['POST', '/vorbereitung/auftrag', { material_ids: [MID, 'b1b2c3d4e5f60718'], prioritaet: 'set' }, 'auftrag'],
    ['POST', '/vorbereitung/auftrag', { material_ids: [MID] }, 'auftrag'],
  ]);
});

test('auftrag with neu requeues failed rows: the flag goes to the route as a boolean, only then, and a non-boolean is refused locally', async (t) => {
  const { c, gesehen } = await aufbau(t, () => [200, { ok: true, erneut: 1 }]);
  assert.ok(!(await ruf(c, { aktion: 'auftrag', material_ids: [MID], neu: true })).isError);
  assert.ok(!(await ruf(c, { aktion: 'auftrag', material_ids: [MID], neu: false })).isError);
  for (const neu of ['true', 1, null]) {
    const r = await ruf(c, { aktion: 'auftrag', material_ids: [MID], neu });
    assert.equal(r.isError, true, String(neu));
    assert.equal(text(r).fehler, 'argument_ungueltig', String(neu));
  }
  const fremd = await ruf(c, { aktion: 'stand', neu: true });
  assert.equal(fremd.isError, true);
  assert.deepEqual(gesehen.map((g) => g.koerper), [{ material_ids: [MID], neu: true }, { material_ids: [MID] }]);
});

test('auftrag: a refusal of the page (unknown track, bad id) reaches the caller whole', async (t) => {
  const { c } = await aufbau(t, () => [404, { fehler: 'vorbereitung_unbekannt', text: 'one of the tracks is not in the media library' }]);
  const r = await ruf(c, { aktion: 'auftrag', material_ids: [MID] });
  assert.equal(r.isError, true);
  assert.equal(text(r).fehler, 'vorbereitung_unbekannt');
});

test('fehler reads GET /vorbereitung/fehler, with max when given; a bad max is refused locally', async (t) => {
  const liste = { ok: true, gesamt: 1, fehler: [{ material_id: MID, grund: 'format', stufe: 'analyse', versuche: 2, titel: 'x', geaendert: 't' }] };
  const { c, gesehen } = await aufbau(t, () => [200, liste]);
  assert.deepEqual(text(await ruf(c, { aktion: 'fehler' })), liste);
  assert.ok(!(await ruf(c, { aktion: 'fehler', max: 5 })).isError);
  for (const max of [0, -1, 2.5, 1001, '5']) assert.equal(text(await ruf(c, { aktion: 'fehler', max })).fehler, 'argument_ungueltig', String(max));
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper, g.aktion]), [
    ['GET', '/vorbereitung/fehler', null, 'fehler'],
    ['GET', '/vorbereitung/fehler?max=5', null, 'fehler'],
  ]);
});

test('an argument that does not belong to the action is refused locally; an unknown action too', async (t) => {
  const { c, gesehen } = await aufbau(t, () => [200, {}]);
  for (const args of [{ aktion: 'stand', jobs: 2 }, { aktion: 'stopp', material_ids: [MID] }, { aktion: 'start', an: true }, { aktion: 'fehler', jobs: 1 },
    { aktion: 'auftrag', material_ids: [MID], jobs: 1 }, { aktion: 'pause', max: 3 }]) {
    const r = await ruf(c, args);
    assert.equal(r.isError, true, JSON.stringify(args));
    assert.equal(text(r).fehler, 'argument_ungueltig', JSON.stringify(args));
  }
  assert.equal(text(await ruf(c, { aktion: 'loeschen' })).fehler, 'aktion_unbekannt');
  assert.deepEqual(gesehen, []);
});

test('the description names the actions, the priorities and the refusal codes', async (t) => {
  const { c } = await aufbau(t, () => [200, {}]);
  const d = (await c.listTools()).tools.find((x) => x.name === 'vorbereitung').description;
  const worte = ['stand', 'start', 'stopp', 'pause', 'auftrag', 'fehler', 'jetzt', 'ordner', 'set', 'zuletzt', 'bestand', 'material_ids',
    'vorbereitung_unbekannt', 'vorbereitung_fehler', 'mid_ungueltig', 'argument_ungueltig', 'music'];
  for (const wort of worte) assert.ok(d.includes(wort), wort);
});
