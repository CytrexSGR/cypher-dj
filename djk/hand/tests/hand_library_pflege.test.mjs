// The hand tool `bibliothek_pflege` (library plan task 22) against a stub page server over stdio: `bericht` reads the care report and adds one short
// line, `ausblenden` and `einblenden` post the hide list of the browser, local refusals never reach the page, there is no move or tag action.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { HAND_KLASSEN, klasseVon } from '../../ui/http/hand_klassen.ts';
import { pflegeZeile } from '../hand_vorbereitung.ts';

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
const ruf = (c, args) => c.callTool({ name: 'bibliothek_pflege', arguments: args });
const text = (r) => JSON.parse(r.content[0].text);
const MID = 'a1b2c3d4e5f60718', MID2 = 'b1b2c3d4e5f60718';
const BERICHT = (extra = {}) => ({ ok: true, tracks: 2410,
  zahlen: { gleiche_datei: 120, gleicher_klang: 85, fassungen: 2, kaputt: 0, ohne_angaben: 40, unerreichbar: 6, ausgeschlossen: 30 },
  gleicher_klang: { gruppen: 1, dateien: 2,
    liste: [{ klang: 'k1', behalten: 'x', mitglieder: [{ mid: MID, behalten: true }, { mid: MID2, behalten: false, wirkt: true }] }] },
  ausgeblendet: [MID2], ...extra });

test('the tool is listed with a closed schema of exactly three actions and no move or tag action', async (t) => {
  const { c } = await aufbau(t, () => [200, {}]);
  const w = (await c.listTools()).tools.find((x) => x.name === 'bibliothek_pflege');
  assert.ok(w, 'tool bibliothek_pflege is listed');
  assert.deepEqual(w.inputSchema.properties.aktion.enum, ['bericht', 'ausblenden', 'einblenden']);
  assert.deepEqual(w.inputSchema.required, ['aktion']);
  assert.equal(w.inputSchema.additionalProperties, false);
  assert.deepEqual(Object.keys(w.inputSchema.properties).sort(), ['aktion', 'material_ids', 'max']);
  assert.equal(w.inputSchema.properties.material_ids.items.pattern, '^[0-9a-f]{16}$');
  for (const wort of ['quarantine', 'tag', 'move']) assert.ok(!w.inputSchema.properties.aktion.enum.some((a) => a.includes(wort)), wort);
});

test('classes: bericht reads, the other two write the hide list and neither deletes nor overwrites', () => {
  assert.equal(klasseVon('bibliothek_pflege', 'bericht').stufe, 'lesen');
  for (const a of ['ausblenden', 'einblenden']) {
    assert.equal(klasseVon('bibliothek_pflege', a).stufe, 'schreiben', a);
    assert.equal(klasseVon('bibliothek_pflege', a).art, undefined, a);
  }
  assert.deepEqual(Object.keys(HAND_KLASSEN.bibliothek_pflege.aktionen), ['bericht']);
});

test('bericht reads GET /vorbereitung/pflege, adds one line and passes the report on whole', async (t) => {
  const { c, gesehen } = await aufbau(t, () => [200, BERICHT()]);
  const r = await ruf(c, { aktion: 'bericht' });
  assert.ok(!r.isError, r.content[0].text);
  const j = text(r);
  assert.equal(j.zeile,
    '2 410 tracks: 120 same file, 85 same audio, 2 versions, 0 broken, 40 missing details, 6 unreachable, 30 excluded, 1 hidden');
  assert.deepEqual(j.zahlen, BERICHT().zahlen);
  assert.deepEqual(j.gleicher_klang, BERICHT().gleicher_klang);
  assert.deepEqual(j.ausgeblendet, [MID2]);
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper, g.quelle, g.werkzeug, g.aktion]),
    [['GET', '/vorbereitung/pflege', null, 'cypher', 'bibliothek_pflege', 'bericht']]);
});

test('bericht with max asks for shorter lists; a bad max is refused locally', async (t) => {
  const { c, gesehen } = await aufbau(t, () => [200, BERICHT()]);
  assert.ok(!(await ruf(c, { aktion: 'bericht', max: 5 })).isError);
  for (const max of [0, -1, 2.5, 201, '5']) {
    const r = await ruf(c, { aktion: 'bericht', max });
    assert.equal(r.isError, true, String(max));
    assert.equal(text(r).fehler, 'argument_ungueltig', String(max));
  }
  assert.deepEqual(gesehen.map((g) => g.pfad), ['/vorbereitung/pflege?max=5']);
});

test('pflegeZeile: singular and plural, grouping of thousands, a damaged answer', () => {
  const z = (o) => ({ tracks: 1, zahlen: { gleiche_datei: 1, gleicher_klang: 1, fassungen: 1, kaputt: 1, ohne_angaben: 1, unerreichbar: 1, ausgeschlossen: 1 },
    ausgeblendet: [], ...o });
  assert.equal(pflegeZeile(z({})), '1 track: 1 same file, 1 same audio, 1 version, 1 broken, 1 missing details, 1 unreachable, 1 excluded, 0 hidden');
  assert.equal(pflegeZeile(z({ tracks: 1234567 })).startsWith('1 234 567 tracks: '), true);
  assert.equal(pflegeZeile(z({ ausgeblendet: [MID, MID2] })).endsWith(', 2 hidden'), true);
  assert.equal(pflegeZeile({}), 'no report');
  assert.equal(pflegeZeile(null), 'no report');
  assert.equal(pflegeZeile({ tracks: 5 }), 'no report');
});

test('bericht: an error of the page is passed on and carries no line', async (t) => {
  const { c } = await aufbau(t, () => [503, { fehler: 'vorbereitung_pflege_fehler', text: 'the care report could not be made' }]);
  const r = await ruf(c, { aktion: 'bericht' });
  assert.equal(r.isError, true);
  assert.equal(text(r).fehler, 'vorbereitung_pflege_fehler');
  assert.equal(text(r).zeile, undefined);
});

test('ausblenden posts an true and einblenden an false with the ids; the answer of the page reaches the caller whole', async (t) => {
  const { c, gesehen } = await aufbau(t, (m, u, k) => [200, { ok: true, an: k.an, geaendert: k.material_ids.length, ausgeblendet: 3 }]);
  assert.deepEqual(text(await ruf(c, { aktion: 'ausblenden', material_ids: [MID, MID2] })), { ok: true, an: true, geaendert: 2, ausgeblendet: 3 });
  assert.deepEqual(text(await ruf(c, { aktion: 'einblenden', material_ids: [MID] })), { ok: true, an: false, geaendert: 1, ausgeblendet: 3 });
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper, g.werkzeug, g.aktion]), [
    ['POST', '/vorbereitung/ausblenden', { material_ids: [MID, MID2], an: true }, 'bibliothek_pflege', 'ausblenden'],
    ['POST', '/vorbereitung/ausblenden', { material_ids: [MID], an: false }, 'bibliothek_pflege', 'einblenden'],
  ]);
});

test('ausblenden and einblenden: no ids, an empty list, a malformed id and more than 2000 ids are refused locally', async (t) => {
  const { c, gesehen } = await aufbau(t, () => [200, {}]);
  for (const aktion of ['ausblenden', 'einblenden']) {
    for (const args of [{}, { material_ids: [] }, { material_ids: 'x' }, { material_ids: [7] }, { material_ids: ['xyz'] },
      { material_ids: [MID.toUpperCase()] },
      { material_ids: [MID + '0'] }, { material_ids: new Array(2001).fill(MID) }]) {
      const r = await ruf(c, { aktion, ...args });
      assert.equal(r.isError, true, aktion + JSON.stringify(args).slice(0, 60));
      assert.equal(text(r).fehler, 'argument_ungueltig', aktion + JSON.stringify(args).slice(0, 60));
    }
  }
  assert.deepEqual(gesehen, []);
});

test('a refusal of the page for the hide list reaches the caller whole', async (t) => {
  const { c } = await aufbau(t, () => [500, { fehler: 'vorbereitung_ausblenden_fehler', detail: 'disk full' }]);
  const r = await ruf(c, { aktion: 'ausblenden', material_ids: [MID] });
  assert.equal(r.isError, true);
  assert.equal(text(r).fehler, 'vorbereitung_ausblenden_fehler');
});

test('an argument that does not belong to the action is refused locally; an unknown action (move, tags) too', async (t) => {
  const { c, gesehen } = await aufbau(t, () => [200, {}]);
  for (const args of [{ aktion: 'bericht', material_ids: [MID] }, { aktion: 'ausblenden', material_ids: [MID], max: 3 },
    { aktion: 'einblenden', material_ids: [MID], max: 3 }]) {
    const r = await ruf(c, args);
    assert.equal(r.isError, true, JSON.stringify(args));
    assert.equal(text(r).fehler, 'argument_ungueltig', JSON.stringify(args));
  }
  for (const aktion of ['quarantaene', 'tags_schreiben', 'verschieben', 'loeschen', '']) {
    assert.equal(text(await ruf(c, { aktion, material_ids: [MID] })).fehler, 'aktion_unbekannt', aktion);
  }
  assert.deepEqual(gesehen, []);
});

test('the description names the actions, the classes of the report, the refusal codes and says that no file is touched', async (t) => {
  const { c } = await aufbau(t, () => [200, {}]);
  const d = (await c.listTools()).tools.find((x) => x.name === 'bibliothek_pflege').description;
  const worte = ['bericht', 'ausblenden', 'einblenden', 'material_ids', 'gleiche_datei', 'gleicher_klang', 'fassungen', 'kaputt', 'ohne_angaben',
    'unerreichbar', 'ausgeschlossen', 'wirkt', 'vorbereitung_pflege_fehler', 'mid_ungueltig', 'argument_ungueltig', 'never'];
  for (const wort of worte) assert.ok(d.includes(wort), wort);
});
