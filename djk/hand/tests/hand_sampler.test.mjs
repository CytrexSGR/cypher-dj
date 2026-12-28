// Sampler A1 task 9 and Sampler A2 task 9: the hand tool `sampler` (sources, list, create, read, to track, cut again, markers, original order). A stub page records every request.
import { werkzeugVoll } from './support/proj_change_full.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');

// `antwort(methode, pfad)` returns [status, body]; the default answers 200 {ok: true}
async function verbinde(t, antwort = () => [200, { ok: true }]) {
  const gesehen = [];
  const s = http.createServer((q, a) => {
    let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => {
      gesehen.push({ methode: q.method, pfad: q.url, koerper: b ? JSON.parse(b) : null, quelle: q.headers['x-djk-quelle'] });
      const [code, j] = antwort(q.method, q.url);
      a.writeHead(code, { 'content-type': 'application/json' }); a.end(JSON.stringify(j));
    });
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.close(); });
  return { c, gesehen };
}
const sampler = (c, args) => c.callTool({ name: 'sampler', arguments: args });

test('sampler schema: aktion is an enum of the actions, scheiben an enum of the grid counts, quelle names art, ref and stem', async (t) => {
  const { c } = await verbinde(t);
  const x = (await c.listTools()).tools.find((y) => y.name === 'sampler');
  assert.ok(x, 'tool sampler is listed');
  const p = x.inputSchema.properties;
  assert.deepEqual(p.aktion.enum, [
    'quellen', 'liste', 'neu', 'lies', 'spur', 'kit', 'kit_spur', 'bk_spur', 'ton', 'schneiden', 'marke', 'ursprung', 'loeschen', 'dateien', 'instrument',
    'sfz_import', 'sfz_export', 'blenden', 'phoenix', 'wavetable',
  ]);
  assert.equal(p.wurzel.type, 'string');
  assert.equal(p.ordner.type, 'string');
  assert.equal(p.suche.type, 'string');
  assert.equal(p.release.type, 'boolean');
  assert.equal(p.ton_graph.type, 'string');
  assert.deepEqual(p.methode.enum, ['raster', 'anschlag', 'pause', 'wort'], 'hand is never a way to cut: it comes from marker edits');
  assert.equal(p.empfindlichkeit.type, 'number');
  assert.equal(p.empfindlichkeit.minimum, 0);
  assert.equal(p.empfindlichkeit.maximum, 1);
  assert.deepEqual(p.art.enum, ['schieben', 'neu', 'weg']);
  assert.equal(p.scheibe.type, 'integer');
  assert.equal(p.scheibe.minimum, 2);
  assert.equal(p.beat.type, 'number');
  assert.equal(p.einrasten.type, 'boolean');
  assert.equal(p.spur_id.type, 'string');
  assert.equal(p.von.minimum, 1, 'ton: slices from 1');
  assert.equal(p.spur.type, 'boolean', 'ton: spur is a flag, not the id of a track');
  assert.deepEqual(x.inputSchema.required, ['aktion']);
  assert.deepEqual(p.scheiben.enum, [4, 8, 16, 32, 64]);
  assert.deepEqual(p.quelle.properties.art.enum, ['loop', 'modul', 'datei', 'pfad', 'katalog', 'cut']);
  assert.deepEqual(p.quelle.required, ['art', 'ref']);
  assert.equal(p.quelle.properties.ref.type, 'string');
  assert.equal(p.quelle.properties.stem.type, 'string');
  assert.equal(p.id.type, 'string');
  assert.equal(p.name.type, 'string');
  // plan C: the fields of `ton`
  assert.equal(p.von.type, 'integer');
  assert.equal(p.von.minimum, 1);
  assert.equal(p.bis.type, 'integer');
  assert.equal(p.grund.type, 'integer');
  assert.deepEqual([p.grund.minimum, p.grund.maximum], [16, 95]);
  assert.equal(p.spur.type, 'boolean');
});

test('sampler description: numbering from 1, note n - 1 and n + 63 reversed, spur needs an open workbench module, patterns go through proj_aendern', async (t) => {
  const { c } = await verbinde(t);
  const d = werkzeugVoll('sampler', (await c.listTools()).tools.find((y) => y.name === 'sampler').description);
  assert.match(d, /numbered from 1/i);
  assert.match(d, /note n - 1/);
  assert.match(d, /note n \+ 63/);
  assert.match(d, /open workbench module/i);
  assert.match(d, /proj_aendern/);
  assert.match(d, /noten_neu/);
  assert.match(d, /noten_aendern/);
});

test('sampler quellen and liste are plain GETs without a body', async (t) => {
  const { c, gesehen } = await verbinde(t);
  await sampler(c, { aktion: 'quellen' });
  await sampler(c, { aktion: 'liste' });
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper, g.quelle]), [
    ['GET', '/sampler/quellen', null, 'cypher'],
    ['GET', '/sampler/liste', null, 'cypher'],
  ]);
});

test('sampler neu posts quelle, name and scheiben to /sampler/schnitt, and only what is given', async (t) => {
  const { c, gesehen } = await verbinde(t);
  await sampler(c, { aktion: 'neu', quelle: { art: 'loop', ref: 'Amen' } });
  await sampler(c, { aktion: 'neu', quelle: { art: 'modul', ref: 'm1', stem: 'drums' }, name: 'My cut', scheiben: 16 });
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper]), [
    ['POST', '/sampler/schnitt', { quelle: { art: 'loop', ref: 'Amen' } }],
    ['POST', '/sampler/schnitt', { quelle: { art: 'modul', ref: 'm1', stem: 'drums' }, name: 'My cut', scheiben: 16 }],
  ]);
});

test('sampler lies asks for format=text and the answer text is the tool text', async (t) => {
  const { c, gesehen } = await verbinde(t, () => [200, { id: 'amen-1a2b', text: 'Cut amen-1a2b\nSlice 1: 0 .. 0.25 beat' }]);
  const r = await sampler(c, { aktion: 'lies', id: 'amen-1a2b' });
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad]), [['GET', '/sampler/schnitt?id=amen-1a2b&format=text']]);
  assert.ok(!r.isError);
  assert.equal(r.content[0].text, 'Cut amen-1a2b\nSlice 1: 0 .. 0.25 beat');
});

test('sampler lies encodes the id in the query', async (t) => {
  const { c, gesehen } = await verbinde(t);
  await sampler(c, { aktion: 'lies', id: 'a&b=c' });
  assert.equal(gesehen[0].pfad, '/sampler/schnitt?id=a%26b%3Dc&format=text');
});

test('sampler spur with an id posts only the id; with a quelle it posts quelle, name and scheiben', async (t) => {
  const { c, gesehen } = await verbinde(t);
  await sampler(c, { aktion: 'spur', id: 'amen-1a2b' });
  await sampler(c, { aktion: 'spur', quelle: { art: 'loop', ref: 'Amen' }, name: 'Chops', scheiben: 8 });
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper]), [
    ['POST', '/sampler/spur', { id: 'amen-1a2b' }],
    ['POST', '/sampler/spur', { quelle: { art: 'loop', ref: 'Amen' }, name: 'Chops', scheiben: 8 }],
  ]);
});

test('sampler spur without id and without quelle, and with both, is refused argument_ungueltig before any request', async (t) => {
  const { c, gesehen } = await verbinde(t);
  const leer = await sampler(c, { aktion: 'spur' });
  const beide = await sampler(c, { aktion: 'spur', id: 'x', quelle: { art: 'loop', ref: 'Amen' } });
  for (const r of [leer, beide]) {
    assert.equal(r.isError, true);
    assert.equal(JSON.parse(r.content[0].text).fehler, 'argument_ungueltig');
  }
  assert.equal(gesehen.length, 0, 'no request was sent');
});

test('sampler refuses a wrong shape locally without a request: unknown aktion, lies without id, neu without quelle, bad quelle, bad scheiben', async (t) => {
  const { c, gesehen } = await verbinde(t);
  const faelle = [
    [{ aktion: 'nix' }, 'aktion_unbekannt'],
    [{}, 'aktion_unbekannt'],
    [{ aktion: 'lies' }, 'argument_ungueltig'],
    [{ aktion: 'lies', id: '' }, 'argument_ungueltig'],
    [{ aktion: 'neu' }, 'argument_ungueltig'],
    [{ aktion: 'neu', quelle: 'Amen' }, 'argument_ungueltig'],
    [{ aktion: 'neu', quelle: { art: 'orgel', ref: 'x' } }, 'argument_ungueltig'],
    [{ aktion: 'neu', quelle: { art: 'loop' } }, 'argument_ungueltig'],
    [{ aktion: 'neu', quelle: { art: 'loop', ref: 'Amen', stem: 3 } }, 'argument_ungueltig'],
    [{ aktion: 'neu', quelle: { art: 'loop', ref: 'Amen' }, scheiben: 12 }, 'argument_ungueltig'],
    [{ aktion: 'neu', quelle: { art: 'loop', ref: 'Amen' }, name: 5 }, 'argument_ungueltig'],
    [{ aktion: 'spur', id: 7 }, 'argument_ungueltig'],
  ];
  for (const [args, grund] of faelle) {
    const r = await sampler(c, args);
    assert.equal(r.isError, true, JSON.stringify(args));
    assert.equal(JSON.parse(r.content[0].text).fehler, grund, JSON.stringify(args));
  }
  assert.equal(gesehen.length, 0, 'no request was sent');
});

test('sampler: a 409 answer becomes isError with the server\'s reason and text', async (t) => {
  const { c } = await verbinde(t, () => [409, { fehler: 'kein_werkbank', text: 'the open project is not a workbench module' }]);
  const r = await sampler(c, { aktion: 'spur', id: 'amen-1a2b' });
  assert.equal(r.isError, true);
  const j = JSON.parse(r.content[0].text);
  assert.equal(j.fehler, 'kein_werkbank');
  assert.equal(j.text, 'the open project is not a workbench module');
});

test('sampler lies: a 404 answer is an error with the server\'s text, not an empty text', async (t) => {
  const { c } = await verbinde(t, () => [404, { fehler: 'schnitt_unbekannt', text: 'cut nope does not exist' }]);
  const r = await sampler(c, { aktion: 'lies', id: 'nope' });
  assert.equal(r.isError, true);
  assert.equal(JSON.parse(r.content[0].text).fehler, 'schnitt_unbekannt');
});

// ---- Sampler C task 6: aktion ton ----
test('sampler description (plan C): ton names slices from 1, the root as a note, the NOTE track and the reload', async (t) => {
  const { c } = await verbinde(t);
  const d = werkzeugVoll('sampler', (await c.listTools()).tools.find((y) => y.name === 'sampler').description);
  assert.match(d, /ton \{id, von/);
  assert.match(d, /16 to 95/);
  assert.match(d, /60 = C3/);
  assert.match(d, /NOTE track/);
  assert.match(d, /confidence/);
});

test('sampler ton sends the slice numbers from 0 and spur true by default', async (t) => {
  const { c, gesehen } = await verbinde(t);
  await sampler(c, { aktion: 'ton', id: 'x', von: 3, bis: 4 });
  await sampler(c, { aktion: 'ton', id: 'x', von: 1 });
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper, g.quelle]), [
    ['POST', '/sampler/ton', { id: 'x', von: 2, bis: 3, spur: true }, 'cypher'],
    ['POST', '/sampler/ton', { id: 'x', von: 0, spur: true }, 'cypher'],
  ]);
});

test('sampler ton passes spur false, the root and the name', async (t) => {
  const { c, gesehen } = await verbinde(t);
  await sampler(c, { aktion: 'ton', id: 'x', von: 3, bis: 4, spur: false, grund: 57 });
  await sampler(c, { aktion: 'ton', id: 'x', von: 2, bis: 2, name: 'Stab', grund: 16, spur: true });
  await sampler(c, { aktion: 'ton', id: 'x', von: 2, grund: 95 });
  assert.deepEqual(gesehen.map((g) => g.koerper), [
    { id: 'x', von: 2, bis: 3, spur: false, grund: 57 },
    { id: 'x', von: 1, bis: 1, spur: true, grund: 16, name: 'Stab' },
    { id: 'x', von: 1, spur: true, grund: 95 },
  ]);
});

test('sampler ton: the answer text is the tool text of the route (it names device, root and confidence)', async (t) => {
  const text = 'tone ton-x-1 "Break x \u00b7 3-4"  cut x  slices 3-4  root A2 (note 57, from detection)  detected A2  confidence 0.93';
  const { c } = await verbinde(t, () => [200, { ton: { graph: 'ton-x-1' }, text, rev: 5, spur_id: 's4' }]);
  const r = await sampler(c, { aktion: 'ton', id: 'x', von: 3, bis: 4 });
  assert.ok(!r.isError);
  assert.equal(r.content[0].text, text);
});

test('sampler ton refuses a wrong shape locally without a request (von 0, bis before von, root outside 16..95, no id, wrong types)', async (t) => {
  const { c, gesehen } = await verbinde(t);
  const faelle = [
    { aktion: 'ton', von: 1 },
    { aktion: 'ton', id: '', von: 1 },
    { aktion: 'ton', id: 7, von: 1 },
    { aktion: 'ton', id: 'x' },
    { aktion: 'ton', id: 'x', von: 0 },
    { aktion: 'ton', id: 'x', von: -2 },
    { aktion: 'ton', id: 'x', von: 1.5 },
    { aktion: 'ton', id: 'x', von: '2' },
    { aktion: 'ton', id: 'x', von: 4, bis: 3 },
    { aktion: 'ton', id: 'x', von: 2, bis: 0 },
    { aktion: 'ton', id: 'x', von: 2, bis: 2.5 },
    { aktion: 'ton', id: 'x', von: 2, bis: '3' },
    { aktion: 'ton', id: 'x', von: 2, grund: 96 },
    { aktion: 'ton', id: 'x', von: 2, grund: 15 },
    { aktion: 'ton', id: 'x', von: 2, grund: 60.5 },
    { aktion: 'ton', id: 'x', von: 2, grund: '60' },
    { aktion: 'ton', id: 'x', von: 2, name: 5 },
    { aktion: 'ton', id: 'x', von: 2, name: '' },
    { aktion: 'ton', id: 'x', von: 2, spur: 'yes' },
    // fields that belong to no ton call are refused, not dropped silently (scheibe is the field of marke, nummern of kit, vel is no field at all)
    { aktion: 'ton', id: 'x', von: 2, scheibe: 3 },
    { aktion: 'ton', id: 'x', von: 2, nummern: [1, 2] },
    { aktion: 'ton', id: 'x', von: 2, scheiben: 8 },
    { aktion: 'ton', id: 'x', von: 2, vel: 90 },
  ];
  for (const args of faelle) {
    const r = await sampler(c, args);
    assert.equal(r.isError, true, JSON.stringify(args));
    assert.equal(JSON.parse(r.content[0].text).fehler, 'argument_ungueltig', JSON.stringify(args));
  }
  assert.equal(gesehen.length, 0, 'no request was sent');
});

test('sampler description: hits carry strength and grid distance, a moved marker leaves patterns alone, adding or removing renumbers the open module', async (t) => {
  const { c } = await verbinde(t);
  const d = werkzeugVoll('sampler', (await c.listTools()).tools.find((y) => y.name === 'sampler').description);
  assert.match(d, /strength 0\.\.1/);
  assert.match(d, /grid distance in beats/);
  assert.match(d, /never changes a pattern/i);
  assert.match(d, /renumbers the patterns of the open module/i);
  assert.match(d, /schneiden/);
  assert.match(d, /ursprung/);
});

test('sampler neu and spur pass methode and empfindlichkeit, and only what is given', async (t) => {
  const { c, gesehen } = await verbinde(t);
  const q = { art: 'loop', ref: 'Amen' };
  await sampler(c, { aktion: 'neu', quelle: q, methode: 'anschlag', empfindlichkeit: 0.7 });
  await sampler(c, { aktion: 'neu', quelle: q, methode: 'raster', scheiben: 16 });
  await sampler(c, { aktion: 'spur', quelle: q, name: 'Hits', methode: 'anschlag' });
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper]), [
    ['POST', '/sampler/schnitt', { quelle: q, methode: 'anschlag', empfindlichkeit: 0.7 }],
    ['POST', '/sampler/schnitt', { quelle: q, methode: 'raster', scheiben: 16 }],
    ['POST', '/sampler/spur', { quelle: q, name: 'Hits', methode: 'anschlag' }],
  ]);
});

test('sampler neu and spur refuse a wrong methode or a mismatched option locally, without a request', async (t) => {
  const { c, gesehen } = await verbinde(t);
  const q = { art: 'loop', ref: 'Amen' };
  const faelle = [
    { aktion: 'neu', quelle: q, methode: 'hand' },
    { aktion: 'neu', quelle: q, methode: 7 },
    { aktion: 'neu', quelle: q, methode: 'anschlag', scheiben: 16 },
    { aktion: 'neu', quelle: q, methode: 'raster', empfindlichkeit: 0.5 },
    { aktion: 'neu', quelle: q, empfindlichkeit: 0.5 },
    { aktion: 'neu', quelle: q, methode: 'anschlag', empfindlichkeit: 1.5 },
    { aktion: 'neu', quelle: q, methode: 'anschlag', empfindlichkeit: 'hoch' },
    { aktion: 'spur', id: 'x', methode: 'anschlag' },
  ];
  for (const args of faelle) {
    const r = await sampler(c, args);
    assert.equal(r.isError, true, JSON.stringify(args));
    assert.equal(JSON.parse(r.content[0].text).fehler, 'argument_ungueltig', JSON.stringify(args));
  }
  assert.equal(gesehen.length, 0, 'no request was sent');
});

test('sampler: methode pause and wort are in the schema with their options, and the description names them', async (t) => {
  const { c } = await verbinde(t);
  const x = (await c.listTools()).tools.find((y) => y.name === 'sampler');
  const p = x.inputSchema.properties;
  assert.deepEqual(p.methode.enum, ['raster', 'anschlag', 'pause', 'wort']);
  assert.deepEqual([p.pause_ms.minimum, p.pause_ms.maximum, p.schwelle_db.minimum, p.schwelle_db.maximum], [30, 1000, -60, -6]);
  assert.deepEqual(p.einheit.enum, ['wort', 'silbe']);
  assert.match(werkzeugVoll('sampler', x.description), /methode pause/);
  assert.match(werkzeugVoll('sampler', x.description), /keine_pausen/);
  assert.match(werkzeugVoll('sampler', x.description), /keine_worte/);
});

test('sampler neu, spur and schneiden pass the options of pause and wort, and only what is given', async (t) => {
  const { c, gesehen } = await verbinde(t);
  const q = { art: 'loop', ref: 'Speech' };
  await sampler(c, { aktion: 'neu', quelle: q, methode: 'pause', pause_ms: 200, schwelle_db: -35 });
  await sampler(c, { aktion: 'neu', quelle: q, methode: 'pause' });
  await sampler(c, { aktion: 'spur', quelle: q, methode: 'wort', einheit: 'silbe' });
  await sampler(c, { aktion: 'schneiden', id: 'amen-1a2b', methode: 'wort' });
  await sampler(c, { aktion: 'schneiden', id: 'amen-1a2b', methode: 'pause', pause_ms: 80 });
  assert.deepEqual(gesehen.filter((g) => g.methode === 'POST').map((g) => [g.pfad, g.koerper]), [
    ['/sampler/schnitt', { quelle: q, methode: 'pause', pause_ms: 200, schwelle_db: -35 }],
    ['/sampler/schnitt', { quelle: q, methode: 'pause' }],
    ['/sampler/spur', { quelle: q, methode: 'wort', einheit: 'silbe' }],
    ['/sampler/neu_schneiden', { id: 'amen-1a2b', methode: 'wort' }],
    ['/sampler/neu_schneiden', { id: 'amen-1a2b', methode: 'pause', pause_ms: 80 }],
  ]);
});

test('sampler refuses mismatched options of pause and wort locally, without a request', async (t) => {
  const { c, gesehen } = await verbinde(t);
  const q = { art: 'loop', ref: 'Speech' };
  const faelle = [
    { aktion: 'neu', quelle: q, methode: 'pause', scheiben: 8 },
    { aktion: 'neu', quelle: q, methode: 'wort', scheiben: 8 },
    { aktion: 'neu', quelle: q, methode: 'wort', pause_ms: 100 },
    { aktion: 'neu', quelle: q, methode: 'raster', schwelle_db: -30 },
    { aktion: 'neu', quelle: q, pause_ms: 100 },
    { aktion: 'neu', quelle: q, methode: 'pause', einheit: 'wort' },
    { aktion: 'neu', quelle: q, methode: 'pause', empfindlichkeit: 0.5 },
    { aktion: 'neu', quelle: q, methode: 'pause', pause_ms: 29 },
    { aktion: 'neu', quelle: q, methode: 'pause', pause_ms: 'lang' },
    { aktion: 'neu', quelle: q, methode: 'pause', schwelle_db: -5 },
    { aktion: 'neu', quelle: q, methode: 'pause', schwelle_db: -61 },
    { aktion: 'neu', quelle: q, methode: 'wort', einheit: 'satz' },
    { aktion: 'spur', quelle: q, methode: 'wort', pause_ms: 100 },
    { aktion: 'spur', id: 'x', einheit: 'silbe' },
    { aktion: 'schneiden', id: 'x', methode: 'wort', schwelle_db: -30 },
    { aktion: 'schneiden', id: 'x', methode: 'pause', einheit: 'silbe' },
    { aktion: 'schneiden', id: 'x', methode: 'pause', scheiben: 8 },
    { aktion: 'schneiden', id: 'x', methode: 'pause', pause_ms: 1001 },
    { aktion: 'schneiden', id: 'x', methode: 'satz' },
  ];
  for (const args of faelle) {
    const r = await sampler(c, args);
    assert.equal(r.isError, true, JSON.stringify(args));
    assert.equal(JSON.parse(r.content[0].text).fehler, 'argument_ungueltig', JSON.stringify(args));
  }
  assert.equal(gesehen.length, 0, 'no request was sent');
});

test('sampler schneiden: 422 keine_pausen and keine_worte are errors with the server\'s text', async (t) => {
  for (const [methode, fehler, text] of [['pause', 'keine_pausen', 'no pause of at least 120 ms found at -30 dB'], ['wort', 'keine_worte', 'no transcript for this audio: run vox transkript on the source file, or cut by pauses']]) {
    const { c } = await verbinde(t, () => [422, { fehler, text }]);
    const r = await sampler(c, { aktion: 'schneiden', id: 'amen-1a2b', methode });
    assert.equal(r.isError, true);
    assert.deepEqual([JSON.parse(r.content[0].text).fehler, JSON.parse(r.content[0].text).text], [fehler, text]);
  }
});

test('sampler ton: a 409 answer becomes isError with the server\'s reason and text', async (t) => {
  const { c } = await verbinde(t, () => [409, { fehler: 'werkbank_voll', text: 'a module holds at most 8 instrument tracks' }]);
  const r = await sampler(c, { aktion: 'ton', id: 'x', von: 2 });
  assert.equal(r.isError, true);
  const j = JSON.parse(r.content[0].text);
  assert.equal(j.fehler, 'werkbank_voll');
  assert.equal(j.text, 'a module holds at most 8 instrument tracks');
});

const SCHNITT_TEXT = 'Cut amen-1a2b\nmethod anschlag 0.50\nSlice 1: 0 .. 0.25 beat';
function schnittAntwort(post) {
  return (m, pfad) => (m === 'GET' ? [200, { id: 'amen-1a2b', text: SCHNITT_TEXT }] : pfad === '/sampler/neu_schneiden' || pfad === '/sampler/marke' ? [200, post] : [200, { ok: true }]);
}

test('sampler schneiden posts id, methode and the options to /sampler/neu_schneiden, then reads the cut as text; the tool text is the answer text plus the cut', async (t) => {
  const { c, gesehen } = await verbinde(t, schnittAntwort({ schnitt: { id: 'amen-1a2b' }, spuren: [], text: 'Cut again: 9 slices by hits.' }));
  const r = await sampler(c, { aktion: 'schneiden', id: 'amen-1a2b', methode: 'anschlag', empfindlichkeit: 0.7 });
  assert.ok(!r.isError);
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper]), [
    ['POST', '/sampler/neu_schneiden', { id: 'amen-1a2b', methode: 'anschlag', empfindlichkeit: 0.7 }],
    ['GET', '/sampler/schnitt?id=amen-1a2b&format=text', null],
  ]);
  assert.equal(r.content[0].text, `Cut again: 9 slices by hits.\n${SCHNITT_TEXT}`);
  const { c: c2, gesehen: g2 } = await verbinde(t, schnittAntwort({ text: 'Cut again: 16 slices by grid.' }));
  await sampler(c2, { aktion: 'schneiden', id: 'amen-1a2b', methode: 'raster', scheiben: 16 });
  assert.deepEqual(g2[0].koerper, { id: 'amen-1a2b', methode: 'raster', scheiben: 16 });
});

test('sampler schneiden is refused locally without a request: methode hand, no methode, no id, mismatched options', async (t) => {
  const { c, gesehen } = await verbinde(t);
  const faelle = [
    { aktion: 'schneiden', id: 'x', methode: 'hand' },
    { aktion: 'schneiden', id: 'x' },
    { aktion: 'schneiden', methode: 'raster' },
    { aktion: 'schneiden', id: '', methode: 'raster' },
    { aktion: 'schneiden', id: 'x', methode: 'raster', empfindlichkeit: 0.5 },
    { aktion: 'schneiden', id: 'x', methode: 'anschlag', scheiben: 8 },
    { aktion: 'schneiden', id: 'x', methode: 'raster', scheiben: 12 },
    { aktion: 'schneiden', id: 'x', methode: 'anschlag', empfindlichkeit: -0.1 },
  ];
  for (const args of faelle) {
    const r = await sampler(c, args);
    assert.equal(r.isError, true, JSON.stringify(args));
    assert.equal(JSON.parse(r.content[0].text).fehler, 'argument_ungueltig', JSON.stringify(args));
  }
  assert.equal(gesehen.length, 0, 'no request was sent');
});

test('sampler marke: scheibe 4 is sent as marke 3; beat and einrasten pass; the tool text is the answer text plus the cut', async (t) => {
  const { c, gesehen } = await verbinde(t, schnittAntwort({ schnitt: { id: 'amen-1a2b' }, text: 'Marker 3 moved to frame 4410. The patterns are unchanged.', rev: 5, projekt: { huge: true } }));
  const r = await sampler(c, { aktion: 'marke', id: 'amen-1a2b', art: 'schieben', scheibe: 4, beat: 1.5, einrasten: false });
  assert.ok(!r.isError);
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper]), [
    ['POST', '/sampler/marke', { id: 'amen-1a2b', art: 'schieben', marke: 3, beat: 1.5, einrasten: false }],
    ['GET', '/sampler/schnitt?id=amen-1a2b&format=text', null],
  ]);
  assert.equal(r.content[0].text, `Marker 3 moved to frame 4410. The patterns are unchanged.\n${SCHNITT_TEXT}`);
  assert.ok(!r.content[0].text.includes('huge'), 'the whole project is not dumped into the tool text');
});

test('sampler marke neu sends beat without marke, weg sends marke without beat', async (t) => {
  const { c, gesehen } = await verbinde(t, schnittAntwort({ text: 'ok' }));
  await sampler(c, { aktion: 'marke', id: 'a', art: 'neu', beat: 2 });
  await sampler(c, { aktion: 'marke', id: 'a', art: 'weg', scheibe: 2 });
  const posts = gesehen.filter((g) => g.methode === 'POST');
  assert.deepEqual(posts.map((g) => [g.pfad, g.koerper]), [
    ['/sampler/marke', { id: 'a', art: 'neu', beat: 2 }],
    ['/sampler/marke', { id: 'a', art: 'weg', marke: 1 }],
  ]);
});

test('sampler marke without scheibe for schieben (or weg), and other wrong shapes, are refused argument_ungueltig before any request', async (t) => {
  const { c, gesehen } = await verbinde(t);
  const faelle = [
    { aktion: 'marke', id: 'x', art: 'schieben', beat: 1 },
    { aktion: 'marke', id: 'x', art: 'weg' },
    { aktion: 'marke', id: 'x', art: 'schieben', scheibe: 1, beat: 1 },
    { aktion: 'marke', id: 'x', art: 'schieben', scheibe: 2.5, beat: 1 },
    { aktion: 'marke', id: 'x', art: 'schieben', scheibe: 3 },
    { aktion: 'marke', id: 'x', art: 'weg', scheibe: 3, beat: 1 },
    { aktion: 'marke', id: 'x', art: 'neu' },
    { aktion: 'marke', id: 'x', art: 'neu', beat: 1, scheibe: 3 },
    { aktion: 'marke', id: 'x', art: 'drehen', scheibe: 3, beat: 1 },
    { aktion: 'marke', art: 'neu', beat: 1 },
    { aktion: 'marke', id: 'x', art: 'neu', beat: 'bald' },
    { aktion: 'marke', id: 'x', art: 'neu', beat: 1, einrasten: 'ja' },
  ];
  for (const args of faelle) {
    const r = await sampler(c, args);
    assert.equal(r.isError, true, JSON.stringify(args));
    assert.equal(JSON.parse(r.content[0].text).fehler, 'argument_ungueltig', JSON.stringify(args));
  }
  assert.equal(gesehen.length, 0, 'no request was sent');
});

test('sampler marke: a 409 becomes isError with the server\'s reason and text, and the cut is not read', async (t) => {
  const { c, gesehen } = await verbinde(t, () => [409, { fehler: 'marke_zu_nah', text: 'a marker at frame 12 would leave a slice shorter than 4 frames' }]);
  const r = await sampler(c, { aktion: 'marke', id: 'amen-1a2b', art: 'schieben', scheibe: 3, beat: 0.001 });
  assert.equal(r.isError, true);
  const j = JSON.parse(r.content[0].text);
  assert.equal(j.fehler, 'marke_zu_nah');
  assert.equal(j.text, 'a marker at frame 12 would leave a slice shorter than 4 frames');
  assert.equal(gesehen.length, 1, 'only the POST was sent');
});

test('sampler schneiden: a 422 keine_anschlaege is an error with the server\'s text', async (t) => {
  const { c } = await verbinde(t, () => [422, { fehler: 'keine_anschlaege', text: 'no hits found at sensitivity 0.50; cut by grid instead, or raise the sensitivity (HITS in the strip of a cut track, empfindlichkeit in the hand tool)' }]);
  const r = await sampler(c, { aktion: 'schneiden', id: 'amen-1a2b', methode: 'anschlag' });
  assert.equal(r.isError, true);
  assert.equal(JSON.parse(r.content[0].text).fehler, 'keine_anschlaege');
});

test('sampler ursprung posts spur_id to /sampler/ursprung and answers the text of the route', async (t) => {
  const { c, gesehen } = await verbinde(t, () => [200, { rev: 7, projekt: { huge: true }, text: 'Original order: 9 notes, one per slice, on track Amen.' }]);
  const r = await sampler(c, { aktion: 'ursprung', spur_id: 'sp1' });
  assert.ok(!r.isError);
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper]), [['POST', '/sampler/ursprung', { spur_id: 'sp1' }]]);
  assert.equal(r.content[0].text, 'Original order: 9 notes, one per slice, on track Amen.');
});

test('sampler ursprung without spur_id is refused locally; a 409 kein_schnitt_geraet stays an error', async (t) => {
  const { c, gesehen } = await verbinde(t, () => [409, { fehler: 'kein_schnitt_geraet', text: 'track Bass does not play a sampler cut' }]);
  for (const args of [{ aktion: 'ursprung' }, { aktion: 'ursprung', spur_id: '' }, { aktion: 'ursprung', spur_id: 4 }]) {
    const r = await sampler(c, args);
    assert.equal(r.isError, true, JSON.stringify(args));
    assert.equal(JSON.parse(r.content[0].text).fehler, 'argument_ungueltig');
  }
  assert.equal(gesehen.length, 0);
  const r = await sampler(c, { aktion: 'ursprung', spur_id: 'sp2' });
  assert.equal(r.isError, true);
  assert.equal(JSON.parse(r.content[0].text).fehler, 'kein_schnitt_geraet');
});

test('sampler: aktion_unbekannt names the valid actions', async (t) => {
  const { c } = await verbinde(t);
  const r = await sampler(c, { aktion: 'nix' });
  assert.equal(r.isError, true);
  const j = JSON.parse(r.content[0].text);
  assert.equal(j.fehler, 'aktion_unbekannt');
  assert.match(j.text, /quellen, liste, neu, lies, spur, kit, kit_spur, bk_spur, ton, schneiden, marke, ursprung/);
});

test('sampler loeschen with id posts {id} to /sampler/loeschen and answers the route answer', async (t) => {
  const { c, gesehen } = await verbinde(t, () => [200, { ok: true }]);
  const r = await sampler(c, { aktion: 'loeschen', id: 'amen-1a2b' });
  assert.ok(!r.isError);
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper]), [['POST', '/sampler/loeschen', { id: 'amen-1a2b' }]]);
  assert.deepEqual(JSON.parse(r.content[0].text), { ok: true });
});

test('sampler loeschen with ton_graph posts {graph} to /sampler/ton/loeschen', async (t) => {
  const { c, gesehen } = await verbinde(t, () => [200, { ok: true }]);
  const r = await sampler(c, { aktion: 'loeschen', ton_graph: 'smp-ton-amen-1a2b-s3' });
  assert.ok(!r.isError);
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper]), [['POST', '/sampler/ton/loeschen', { graph: 'smp-ton-amen-1a2b-s3' }]]);
});

test('sampler loeschen is refused locally without a request: neither, both, wrong types', async (t) => {
  const { c, gesehen } = await verbinde(t);
  const faelle = [
    { aktion: 'loeschen' },
    { aktion: 'loeschen', id: 'x', ton_graph: 'y' },
    { aktion: 'loeschen', id: '' },
    { aktion: 'loeschen', id: 7 },
    { aktion: 'loeschen', ton_graph: '' },
    { aktion: 'loeschen', ton_graph: 7 },
    { aktion: 'loeschen', id: ['x'] },
  ];
  for (const args of faelle) {
    const r = await sampler(c, args);
    assert.equal(r.isError, true, JSON.stringify(args));
    assert.equal(JSON.parse(r.content[0].text).fehler, 'argument_ungueltig', JSON.stringify(args));
  }
  assert.equal(gesehen.length, 0, 'no request was sent');
});

test('sampler loeschen: a refusal names the places that still use the device (fundstellen and spuren), for the cut and for a tone', async (t) => {
  const fund = ['track "Chops" of the open project "Demo"', 'module "Old break"'];
  for (const [fehler, args] of [['schnitt_in_gebrauch', { aktion: 'loeschen', id: 'amen-1a2b' }], ['ton_in_gebrauch', { aktion: 'loeschen', ton_graph: 'smp-ton-x' }]]) {
    const { c } = await verbinde(t, () => [409, { fehler, text: 'in use by track "Chops" of the open project "Demo", module "Old break"; remove it there first', spuren: ['sp1'], fundstellen: fund }]);
    const r = await sampler(c, args);
    assert.equal(r.isError, true);
    const j = JSON.parse(r.content[0].text);
    assert.equal(j.fehler, fehler);
    assert.match(j.text, /remove it there first/);
    assert.deepEqual(j.detail.fundstellen, fund);
    assert.deepEqual(j.detail.spuren, ['sp1']);
  }
});

test('sampler loeschen: a 404 stays an error with the server\'s reason', async (t) => {
  const { c } = await verbinde(t, () => [404, { fehler: 'ton_unbekannt', text: 'tone nope does not exist' }]);
  const r = await sampler(c, { aktion: 'loeschen', ton_graph: 'nope' });
  assert.equal(r.isError, true);
  assert.equal(JSON.parse(r.content[0].text).fehler, 'ton_unbekannt');
});

test('sampler description: loeschen, liste shows what exists, marke counting bridge, kit ascending order', async (t) => {
  const { c } = await verbinde(t);
  const d = werkzeugVoll('sampler', (await c.listTools()).tools.find((y) => y.name === 'sampler').description);
  assert.match(d, /loeschen \{id\}/);
  assert.match(d, /ton_graph/);
  assert.match(d, /schnitt_in_gebrauch/);
  assert.match(d, /fundstellen/);
  assert.match(d, /liste shows the cuts that exist/);
  assert.match(d, /scheibe 2 is marker 1/);
  assert.match(d, /markers 1\.\.n - 1/);
  assert.match(d, /ascending slice order/);
  assert.ok(!/in the order of the numbers/.test(d), 'the old kit wording is gone');
});

// ---- sample player: the file list and the instrument of a folder (routes /sampler/dateien, /sampler/instrument) ----
test('sampler dateien: GET with the root, the folder and the search, only what is given; without a root it lists the roots', async (t) => {
  const { c, gesehen } = await verbinde(t, () => [200, { wurzeln: [{ name: 'drums' }] }]);
  await sampler(c, { aktion: 'dateien' });
  await sampler(c, { aktion: 'dateien', wurzel: 'drums' });
  await sampler(c, { aktion: 'dateien', wurzel: 'drums', ordner: 'kicks/808 set' });
  await sampler(c, { aktion: 'dateien', wurzel: 'drums', ordner: 'kicks', suche: 'sub bass' });
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad]), [
    ['GET', '/sampler/dateien'],
    ['GET', '/sampler/dateien?wurzel=drums'],
    ['GET', '/sampler/dateien?wurzel=drums&ordner=kicks%2F808%20set'],
    ['GET', '/sampler/dateien?wurzel=drums&ordner=kicks&suche=sub%20bass'],
  ]);
});

test('sampler dateien refuses a wrong shape locally without a request', async (t) => {
  const { c, gesehen } = await verbinde(t);
  const faelle = [
    { aktion: 'dateien', ordner: 'kicks' },                    // a folder needs its root
    { aktion: 'dateien', suche: 'kick' },
    { aktion: 'dateien', wurzel: '' },
    { aktion: 'dateien', wurzel: 3 },
    { aktion: 'dateien', wurzel: 'd', ordner: 4 },
    { aktion: 'dateien', wurzel: 'd', suche: false },
    { aktion: 'dateien', wurzel: 'd', id: 'x' },               // a field that belongs to no dateien call
    { aktion: 'dateien', wurzel: 'd', spur: true },
  ];
  for (const args of faelle) {
    const r = await sampler(c, args);
    assert.equal(r.isError, true, JSON.stringify(args));
    assert.equal(JSON.parse(r.content[0].text).fehler, 'argument_ungueltig', JSON.stringify(args));
  }
  assert.equal(gesehen.length, 0, 'no request was sent');
});

test('sampler instrument: POST with the folder, passes only what is given, answers the text of the route', async (t) => {
  const text = 'instrument piano: 3 zones';
  const { c, gesehen } = await verbinde(t, () => [200, { instrument: { id: 'piano-1' }, text }]);
  const r = await sampler(c, { aktion: 'instrument', wurzel: 'keys', ordner: 'piano', name: 'Piano', release: true, spur: true });
  assert.ok(!r.isError);
  assert.equal(r.content[0].text, text);
  await sampler(c, { aktion: 'instrument', wurzel: 'keys' });
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper]), [
    ['POST', '/sampler/instrument', { wurzel: 'keys', ordner: 'piano', name: 'Piano', release: true, spur: true }],
    ['POST', '/sampler/instrument', { wurzel: 'keys' }],
  ]);
});

test('sampler instrument refuses a wrong shape locally without a request, and passes the refusals of the server on', async (t) => {
  const { c, gesehen } = await verbinde(t, () => [409, { fehler: 'kein_werkbank', text: 'the open project is not a workbench module' }]);
  const faelle = [
    { aktion: 'instrument' },
    { aktion: 'instrument', wurzel: '' },
    { aktion: 'instrument', wurzel: 7 },
    { aktion: 'instrument', wurzel: 'k', ordner: 1 },
    { aktion: 'instrument', wurzel: 'k', name: '' },
    { aktion: 'instrument', wurzel: 'k', spur: 'yes' },
    { aktion: 'instrument', wurzel: 'k', release: 1 },
    { aktion: 'instrument', wurzel: 'k', suche: 'x' },         // belongs to dateien
    { aktion: 'instrument', wurzel: 'k', id: 'x' },
  ];
  for (const args of faelle) {
    const r = await sampler(c, args);
    assert.equal(r.isError, true, JSON.stringify(args));
    assert.equal(JSON.parse(r.content[0].text).fehler, 'argument_ungueltig', JSON.stringify(args));
  }
  assert.equal(gesehen.length, 0, 'no request was sent');
  const r = await sampler(c, { aktion: 'instrument', wurzel: 'k', spur: true });
  assert.equal(r.isError, true);
  assert.equal(JSON.parse(r.content[0].text).fehler, 'kein_werkbank');
});

test('sampler description and AUFRUF.md name dateien and instrument', async (t) => {
  const { c } = await verbinde(t);
  const d = werkzeugVoll('sampler', (await c.listTools()).tools.find((y) => y.name === 'sampler').description);
  assert.match(d, /dateien \{wurzel\?, ordner\?, suche\?\}/);
  assert.match(d, /instrument \{wurzel, ordner\?, name\?, release\?, spur\?\}/);
  const wurzel = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
  // The public export carries only the English text (as djk/hand/AUFRUF.md), not the folder of English copies.
  for (const datei of ['djk/hand/AUFRUF.md'].filter((d) => fs.existsSync(path.join(wurzel, d)))) {
    const md = fs.readFileSync(path.join(wurzel, datei), 'utf8');
    // the tool table of AUFRUF.md is generated: its row carries the class and the parameters, the routes are in the tool description
    assert.match(md, /^\| `sampler` \| schreiben \(per aktion\) \| .*`wurzel\?`, `ordner\?`, `datei\?`, `suche\?`/m, `${datei}: sampler row`);
    for (const b of ['GET /sampler/dateien', 'POST /sampler/instrument']) assert.ok(d.includes(b), `tool description: ${b}`);
  }
});

test('sampler sfz_import and sfz_export: pass only what is given, answer the text, refuse a wrong shape without a request', async (t) => {
  const { c, gesehen } = await verbinde(t, () => [200, { instrument: { id: 'kit-1' }, text: 'instrument kit: 2 zones', ignoriert: [] }]);
  const r = await sampler(c, { aktion: 'sfz_import', wurzel: 'keys', datei: 'k/kit.sfz', name: 'Kit', spur: true });
  assert.ok(!r.isError);
  assert.equal(r.content[0].text, 'instrument kit: 2 zones');
  await sampler(c, { aktion: 'sfz_import', wurzel: 'keys', datei: 'k/kit.sfz' });
  await sampler(c, { aktion: 'sfz_export', id: 'kit-1', wurzel: 'keys', ordner: 'out' });
  await sampler(c, { aktion: 'sfz_export', id: 'kit-1', wurzel: 'keys' });
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper]), [
    ['POST', '/sampler/instrument/sfz', { wurzel: 'keys', datei: 'k/kit.sfz', name: 'Kit', spur: true }],
    ['POST', '/sampler/instrument/sfz', { wurzel: 'keys', datei: 'k/kit.sfz' }],
    ['POST', '/sampler/instrument/sfz/export', { id: 'kit-1', wurzel: 'keys', ordner: 'out' }],
    ['POST', '/sampler/instrument/sfz/export', { id: 'kit-1', wurzel: 'keys' }],
  ]);
  const vorher = gesehen.length;
  for (const args of [
    { aktion: 'sfz_import' }, { aktion: 'sfz_import', wurzel: 'k' }, { aktion: 'sfz_import', wurzel: 'k', datei: '' }, { aktion: 'sfz_import', wurzel: 'k', datei: 7 },
    { aktion: 'sfz_import', wurzel: 'k', datei: 'a.sfz', name: '' }, { aktion: 'sfz_import', wurzel: 'k', datei: 'a.sfz', spur: 'ja' }, { aktion: 'sfz_import', wurzel: 'k', datei: 'a.sfz', ordner: 'x' },
    { aktion: 'sfz_export' }, { aktion: 'sfz_export', id: 'x' }, { aktion: 'sfz_export', id: 'x', wurzel: 'k', ordner: 1 }, { aktion: 'sfz_export', id: 'x', wurzel: 'k', datei: 'a.sfz' },
  ]) {
    const x = await sampler(c, args);
    assert.equal(x.isError, true, JSON.stringify(args));
    assert.equal(JSON.parse(x.content[0].text).fehler, 'argument_ungueltig', JSON.stringify(args));
  }
  assert.equal(gesehen.length, vorher, 'no request for a wrong shape');
});

test('sampler description and AUFRUF.md name sfz_import and sfz_export', async (t) => {
  const { c } = await verbinde(t);
  const d = werkzeugVoll('sampler', (await c.listTools()).tools.find((y) => y.name === 'sampler').description);
  assert.match(d, /sfz_import \{wurzel, datei, name\?, spur\?\}/);
  assert.match(d, /sfz_export \{id, wurzel, ordner\?\}/);
  assert.match(d, /ignoriert/);
  const wurzel = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
  for (const datei of ['djk/hand/AUFRUF.md'].filter((x) => fs.existsSync(path.join(wurzel, x)))) {
    const md = fs.readFileSync(path.join(wurzel, datei), 'utf8');
    assert.match(md, /^\| `sampler` \| schreiben \(per aktion\) \| .*`datei\?`/m, `${datei}: sampler row`);
    for (const b of ['POST /sampler/instrument/sfz', 'POST /sampler/instrument/sfz/export']) assert.ok(d.includes(b), `tool description: ${b}`);
  }
});

test('sampler blenden and the stage 2c fields of instrument and sfz_import: only what is given, ranges checked without a request', async (t) => {
  const { c, gesehen } = await verbinde(t, () => [200, { instrument: { id: 'kit-1' }, text: 'instrument kit: 2 zones' }]);
  await sampler(c, { aktion: 'blenden', id: 'kit-1', taste_blende: 4, frei_halte: 1.5 });
  await sampler(c, { aktion: 'instrument', wurzel: 'keys', ordner: 'Piano', vel_blende: 20 });
  await sampler(c, { aktion: 'sfz_import', wurzel: 'keys', datei: 'k/kit.sfz', taste_blende: 0 });
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper]), [
    ['POST', '/sampler/instrument/blenden', { id: 'kit-1', taste_blende: 4, frei_halte: 1.5 }],
    ['POST', '/sampler/instrument', { wurzel: 'keys', ordner: 'Piano', vel_blende: 20 }],
    ['POST', '/sampler/instrument/sfz', { wurzel: 'keys', datei: 'k/kit.sfz', taste_blende: 0 }],
  ]);
  const vorher = gesehen.length;
  for (const args of [
    { aktion: 'blenden' }, { aktion: 'blenden', id: 'x' }, { aktion: 'blenden', id: '', vel_blende: 1 }, { aktion: 'blenden', id: 'x', taste_blende: 25 }, { aktion: 'blenden', id: 'x', taste_blende: 1.5 },
    { aktion: 'blenden', id: 'x', vel_blende: 128 }, { aktion: 'blenden', id: 'x', frei_halte: 61 }, { aktion: 'blenden', id: 'x', frei_halte: -1 }, { aktion: 'blenden', id: 'x', vel_blende: '3' },
    { aktion: 'blenden', id: 'x', vel_blende: 3, wurzel: 'k' }, { aktion: 'instrument', wurzel: 'k', taste_blende: 99 }, { aktion: 'sfz_import', wurzel: 'k', datei: 'a.sfz', frei_halte: 'x' },
    { aktion: 'sfz_export', id: 'x', wurzel: 'k', vel_blende: 3 },
  ]) {
    const x = await sampler(c, args);
    assert.equal(x.isError, true, JSON.stringify(args));
    assert.equal(JSON.parse(x.content[0].text).fehler, 'argument_ungueltig', JSON.stringify(args));
  }
  assert.equal(gesehen.length, vorher, 'no request for a wrong shape');
  const d = werkzeugVoll('sampler', (await c.listTools()).tools.find((y) => y.name === 'sampler').description);
  assert.match(d, /blenden \{id, taste_blende\?, vel_blende\?, frei_halte\?\}/);
});

// Phoenix task 13: the action `phoenix` posts quelle and the optional grund to POST /sampler/phoenix and answers the fields of the route.
test('sampler phoenix posts quelle and grund as given and answers the route fields', async (t) => {
  const feld = {
    graph: 'phx-1-1', datei: 'phx-1-1.phx', f0_ref: 220, f0_quelle: 'detected', dauer_s: 1.5, teiltoene: 32, lebendig_mittel: 12.5,
  };
  const { c, gesehen } = await verbinde(t, () => [200, feld]);
  const q = { art: 'loop', ref: 'pad-a' };
  const r = await sampler(c, { aktion: 'phoenix', quelle: q });
  await sampler(c, { aktion: 'phoenix', quelle: { art: 'modul', ref: 'm1', stem: 'bass' }, grund: 45 });
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper, g.quelle]), [
    ['POST', '/sampler/phoenix', { quelle: q }, 'cypher'],
    ['POST', '/sampler/phoenix', { quelle: { art: 'modul', ref: 'm1', stem: 'bass' }, grund: 45 }, 'cypher'],
  ]);
  const text = r.content.map((x) => x.text).join('');
  for (const k of ['phx-1-1', '220', 'detected', '32']) assert.ok(text.includes(k), k);
});

test('sampler phoenix refuses a wrong shape locally and the description names the action', async (t) => {
  const { c, gesehen } = await verbinde(t);
  const schlecht = [
    { aktion: 'phoenix' }, { aktion: 'phoenix', quelle: 'x' }, { aktion: 'phoenix', quelle: { art: 'loop' } },
    { aktion: 'phoenix', quelle: { art: 'zzz', ref: 'a' } }, { aktion: 'phoenix', quelle: { art: 'loop', ref: 'a' }, grund: 'c' },
    { aktion: 'phoenix', quelle: { art: 'loop', ref: 'a' }, grund: 60.5 }, { aktion: 'phoenix', quelle: { art: 'loop', ref: 'a' }, scheiben: 8 },
  ];
  for (const a of schlecht) {
    const r = await sampler(c, a);
    assert.equal(r.isError, true, JSON.stringify(a));
    assert.match(r.content.map((x) => x.text).join(''), /argument_ungueltig/, JSON.stringify(a));
  }
  assert.equal(gesehen.length, 0);
  const x = (await c.listTools()).tools.find((y) => y.name === 'sampler');
  assert.match(werkzeugVoll('sampler', x.description), /phoenix \{quelle/);
  assert.match(werkzeugVoll('sampler', x.description), /analyse_fehlgeschlagen/);
  for (const k of ['laeuft_schon', 'phoenix_voll', 'argument_unbekannt', 'harmonic', 'detected', 'given']) assert.ok(werkzeugVoll('sampler', x.description).includes(k), k);
  assert.ok(!/from the file/.test(werkzeugVoll('sampler', x.description)), 'the names of the route only');
  assert.match(x.inputSchema.properties.quelle.description, /phoenix/);
});

// The action `wavetable` posts the recording with only the given fields to POST /sampler/wavetable and names the action.
test('sampler wavetable posts the given fields only and refuses a missing source locally', async (t) => {
  const { c, gesehen } = await verbinde(t, () => [200, { graph: 'wt-pad-1a2b', id: 'wt-pad-1a2b', frames: 64, hz: 110 }]);
  const q = { art: 'loop', ref: 'pad-a' };
  const r = await sampler(c, { aktion: 'wavetable', quelle: q });
  await sampler(c, { aktion: 'wavetable', quelle: { art: 'katalog', ref: 'abc' }, von_s: 1, bis_s: 2.5, name: 'x', spur: true });
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper]), [
    ['POST', '/sampler/wavetable', { quelle: q }],
    ['POST', '/sampler/wavetable', { quelle: { art: 'katalog', ref: 'abc' }, name: 'x', von_s: 1, bis_s: 2.5, spur: true }],
  ]);
  assert.match(r.content.map((x) => x.text).join(''), /wt-pad-1a2b/);
  const nein = await sampler(c, { aktion: 'wavetable' });
  assert.equal(nein.isError, true);
  assert.equal(gesehen.length, 2);
  const x = (await c.listTools()).tools.find((y) => y.name === 'sampler');
  assert.match(werkzeugVoll('sampler', x.description), /wavetable \{quelle/);
});
