// The hand tool `einstellungen` against a stub page server over stdio: lesen reads GET /einstellungen (optionally one id), setzen sends
// PUT /einstellungen/<id> with the agent header, entries only a person may change are refused early with nur_mensch (no PUT), and a refusal
// of the page (also its own nur_mensch) reaches the caller unchanged.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { HAND_KLASSEN, klasseVon } from '../../ui/http/hand_klassen.ts';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');

const E = (id, extra = {}) => ({ id, gruppe: 'leistung', titel: id, hilfe: 'h', typ: 'ganzzahl', vorgabe: 1, speicher: { art: 'env', name: 'X' },
  leser: ['seite'], wirkung: 'neustart_seite', sicht: 'nutzer', wert: 1, quelle: 'vorgabe', gesperrt: null, ausstehend: null, fehler: null, ...extra });
const LISTE = { eintraege: [
  E('leistung.a'),
  E('orte.heim', { gruppe: 'orte', typ: 'ordner', wert: '/x' }),
  E('programme.ffmpeg', { gruppe: 'programme', typ: 'programm', wert: 'ffmpeg' }),
  E('zugriff.token', { gruppe: 'zugriff', typ: 'geheim', wert: 'sehr-geheim' }),
  E('zugriff.port', { gruppe: 'zugriff', typ: 'ganzzahl', wert: 47300 }),
  E('sendung.ziel', { gruppe: 'sendung', typ: 'senke', wert: 'h:1' }),
  E('leistung.experte', { sicht: 'experte' }),
], ausstehend: { neustart_seite: [], neustart_studio: [] } };

async function aufbau(t, antworten) {
  const gesehen = [];
  const s = http.createServer((q, a) => {
    let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => {
      const koerper = b ? JSON.parse(b) : null;
      gesehen.push({ methode: q.method, pfad: q.url, koerper, aktion: q.headers['x-djk-aktion'], werkzeug: q.headers['x-djk-werkzeug'], quelle: q.headers['x-djk-quelle'] });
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
const ruf = (c, args) => c.callTool({ name: 'einstellungen', arguments: args });
const text = (r) => JSON.parse(r.content[0].text);
const standard = (m, u, k) => (m === 'GET' && u === '/einstellungen' ? [200, LISTE]
  : m === 'PUT' && u.startsWith('/einstellungen/') ? [200, { ...E(decodeURIComponent(u.slice(15))), wert: k.wert }] : undefined);

test('the tool is listed with a closed schema and a description that says what an agent may not change', async (t) => {
  const { c } = await aufbau(t, () => [200, {}]);
  const w = (await c.listTools()).tools.find((x) => x.name === 'einstellungen');
  assert.ok(w);
  assert.deepEqual(w.inputSchema.properties.aktion.enum, ['lesen', 'setzen']);
  assert.equal(w.inputSchema.additionalProperties, false);
  assert.deepEqual(Object.keys(w.inputSchema.properties).sort(), ['aktion', 'id', 'wert']);
  for (const wort of ['nur_mensch', 'programm', 'geheim', 'senke', 'zugriff', 'nutzer', 'gesperrt', 'ungueltig', 'ordner_fehlt',
    'nicht_beschreibbar', 'kern_konfig_abgelehnt', 'unbekannt']) assert.ok(w.description.includes(wort), wort);
  assert.match(w.description, /person/);
});

test('classes: lesen is a read, setzen a write; a read token may call lesen only', () => {
  assert.equal(klasseVon('einstellungen', 'lesen').stufe, 'lesen');
  assert.equal(klasseVon('einstellungen', 'setzen').stufe, 'schreiben');
  assert.ok('einstellungen' in HAND_KLASSEN);
});

test('lesen passes the list through with the agent header; a secret value is never handed out', async (t) => {
  const { c, gesehen } = await aufbau(t, standard);
  const r = text(await ruf(c, { aktion: 'lesen' }));
  assert.equal(r.eintraege.length, LISTE.eintraege.length);
  assert.deepEqual(r.ausstehend, LISTE.ausstehend);
  assert.ok(!JSON.stringify(r).includes('sehr-geheim'));
  assert.deepEqual(r.eintraege.find((e) => e.id === 'zugriff.token').wert, { gesetzt: true });
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.quelle, g.werkzeug, g.aktion]), [['GET', '/einstellungen', 'cypher', 'einstellungen', 'lesen']]);
});

test('lesen with id filters to that entry; an unknown id is unbekannt', async (t) => {
  const { c } = await aufbau(t, standard);
  assert.deepEqual(text(await ruf(c, { aktion: 'lesen', id: 'orte.heim' })).eintraege.map((e) => e.id), ['orte.heim']);
  const r = await ruf(c, { aktion: 'lesen', id: 'gibt.es.nicht' });
  assert.equal(r.isError, true);
  assert.equal(text(r).fehler, 'unbekannt');
});

test('setzen sends PUT /einstellungen/<id> {wert} with the agent header and returns the entry', async (t) => {
  const { c, gesehen } = await aufbau(t, standard);
  const r = await ruf(c, { aktion: 'setzen', id: 'leistung.a', wert: 7 });
  assert.ok(!r.isError, r.content[0].text);
  assert.equal(text(r).wert, 7);
  const put = gesehen.find((g) => g.methode === 'PUT');
  assert.deepEqual([put.pfad, put.koerper, put.quelle, put.werkzeug, put.aktion], ['/einstellungen/leistung.a', { wert: 7 }, 'cypher', 'einstellungen', 'setzen']);
});

test('setzen with wert null resets to the default', async (t) => {
  const { c, gesehen } = await aufbau(t, standard);
  await ruf(c, { aktion: 'setzen', id: 'leistung.a', wert: null });
  assert.deepEqual(gesehen.find((g) => g.methode === 'PUT').koerper, { wert: null });
});

test('entries only a person may change are refused early with nur_mensch and no PUT is sent', async (t) => {
  const { c, gesehen } = await aufbau(t, standard);
  for (const id of ['programme.ffmpeg', 'zugriff.token', 'zugriff.port', 'sendung.ziel', 'leistung.experte']) {
    const r = await ruf(c, { aktion: 'setzen', id, wert: 'x' });
    assert.equal(r.isError, true, id);
    assert.equal(text(r).fehler, 'nur_mensch', id);
  }
  assert.equal(gesehen.filter((g) => g.methode === 'PUT').length, 0);
});

test('a refusal of the page is passed on unchanged, nur_mensch of the page included', async (t) => {
  const { c } = await aufbau(t, (m, u) => (m === 'GET' ? [200, LISTE] : [403, { fehler: 'nur_mensch', text: 'only the person', detail: 'd' }]));
  const r = await ruf(c, { aktion: 'setzen', id: 'leistung.a', wert: 3 });
  assert.equal(r.isError, true);
  assert.deepEqual([text(r).fehler, text(r).text, text(r).detail], ['nur_mensch', 'only the person', 'd']);
  const g = await aufbau(t, (m) => (m === 'GET' ? [200, LISTE] : [409, { fehler: 'gesperrt', text: 'set by the environment' }]));
  assert.equal(text(await ruf(g.c, { aktion: 'setzen', id: 'leistung.a', wert: 3 })).fehler, 'gesperrt');
});

test('an id the list does not know is left to the page (unbekannt), a failing list is passed on', async (t) => {
  const { c, gesehen } = await aufbau(t, (m) => (m === 'GET' ? [200, LISTE] : [404, { fehler: 'unbekannt', text: 'no such setting' }]));
  assert.equal(text(await ruf(c, { aktion: 'setzen', id: 'x.y', wert: 1 })).fehler, 'unbekannt');
  assert.ok(gesehen.some((g) => g.methode === 'PUT'));
  const k = await aufbau(t, () => [500, { fehler: 'intern', text: 'x' }]);
  assert.equal(text(await ruf(k.c, { aktion: 'setzen', id: 'leistung.a', wert: 1 })).fehler, 'intern');
});

test('argument errors call no route', async (t) => {
  const { c, gesehen } = await aufbau(t, standard);
  for (const args of [{ aktion: 'setzen' }, { aktion: 'setzen', id: 'leistung.a' }, { aktion: 'lesen', wert: 1 }, { aktion: 'nix' },
    { aktion: 'setzen', id: 'leistung.a', wert: 1, extra: 1 }, { aktion: 'setzen', id: '', wert: 1 }, { aktion: 'setzen', id: 'a', wert: { o: 1 } }]) {
    const r = await ruf(c, args);
    assert.equal(r.isError, true, JSON.stringify(args));
    assert.match(text(r).fehler, /argument_ungueltig|aktion_unbekannt/, JSON.stringify(args));
  }
  assert.equal(gesehen.length, 0);
});
