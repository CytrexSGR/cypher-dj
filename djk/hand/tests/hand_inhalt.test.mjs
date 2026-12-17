// Content model slice 1 task 10: the hand tool `inhalt`, against a fake page server that follows djk/contract/inhalt.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { voll } from './support/proj_change_full.mjs';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');
const SHA = 'a'.repeat(64);

async function verbinde(t, antwort) {
  const gesehen = [];
  const s = http.createServer((q, a) => {
    let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => {
      gesehen.push({ methode: q.method, pfad: q.url, koerper: b ? JSON.parse(b) : null, quelle: q.headers['x-djk-quelle'] });
      const [code, j] = antwort(q.method, q.url, b ? JSON.parse(b) : null);
      a.writeHead(code, { 'content-type': 'application/json' }); a.end(JSON.stringify(j));
    });
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.close(); });
  return { c, gesehen };
}
const aufruf = (c, args) => c.callTool({ name: 'inhalt', arguments: args });
const inhaltRoute = (g) => g.filter((x) => x.pfad.startsWith('/inhalt') || x.pfad.startsWith('/proj/clip'));

test('listed with schema and a description that names the units', async (t) => {
  const { c } = await verbinde(t, () => [200, {}]);
  const x = (await c.listTools()).tools.find((y) => y.name === 'inhalt');
  assert.ok(x);
  for (const k of ['clip_id', 'sha', 'arten', 'korrigieren', 'zuruecknehmen', 'analyse']) assert.ok(x.inputSchema.properties[k], k);
  assert.match(voll(x), /SOURCE SECONDS/);
  assert.match(voll(x), /SONG beat/);
  assert.match(voll(x), /ki_gestoppt/);
});

test('read by clip: GET /proj/clip/:id/inhalt?art=a,b', async (t) => {
  const { c, gesehen } = await verbinde(t, () => [200, { clip_id: 'c3', quelle_sha: SHA, arten: {} }]);
  const r = await aufruf(c, { clip_id: 'c3', arten: ['tonarten', 'akkorde'] });
  assert.ok(!r.isError);
  assert.deepEqual(inhaltRoute(gesehen).map((x) => [x.methode, x.pfad]), [['GET', '/proj/clip/c3/inhalt?art=tonarten,akkorde']]);
  assert.match(JSON.stringify(r.content), /quelle_sha/);
});

test('read by sha: whole source, one kind, several kinds', async (t) => {
  const { c, gesehen } = await verbinde(t, (m, u) => [200, { u }]);
  await aufruf(c, { sha: SHA });
  await aufruf(c, { sha: SHA, arten: ['takte'] });
  const r = await aufruf(c, { sha: SHA, arten: ['takte', 'beats'] });
  assert.deepEqual(inhaltRoute(gesehen).map((x) => x.pfad), [`/inhalt/${SHA}`, `/inhalt/${SHA}/takte`, `/inhalt/${SHA}/takte`, `/inhalt/${SHA}/beats`]);
  assert.match(JSON.stringify(r.content), /beats/);
});

test('correction: body, von cypher, default grade justiert, quelle header cypher', async (t) => {
  const { c, gesehen } = await verbinde(t, () => [200, { grad: 'justiert' }]);
  const stueck = { art: 'tonarten', bereich: [0, 30], eintraege: [{ grundton: 3, intervalle: [255, 0, 255, 0, 255, 0, 0, 255, 0, 255, 0, 255], name: 'A minor', s: 0, viertel: 0 }] };
  const r = await aufruf(c, { sha: SHA, korrigieren: stueck });
  assert.ok(!r.isError);
  const g = inhaltRoute(gesehen);
  assert.equal(g.length, 1);
  assert.equal(g[0].methode, 'POST');
  assert.equal(g[0].pfad, `/inhalt/${SHA}/tonarten/korrektur`);
  assert.deepEqual(g[0].koerper, { bereich: [0, 30], eintraege: stueck.eintraege, grad: 'justiert', von: 'cypher' });
  assert.equal(g[0].quelle, 'cypher');
  await aufruf(c, { sha: SHA, korrigieren: { ...stueck, grad: 'bestaetigt' } });
  assert.equal(inhaltRoute(gesehen)[1].koerper.grad, 'bestaetigt');
});

test('correction by clip id resolves the sha through the region view first', async (t) => {
  const { c, gesehen } = await verbinde(t, (m) => (m === 'GET' ? [200, { clip_id: 'c3', quelle_sha: SHA, arten: {} }] : [200, { ok: true }]));
  await aufruf(c, { clip_id: 'c3', korrigieren: { art: 'stimmung', bereich: null, eintraege: [{ a4_hz: 440, cent: new Array(12).fill(0), grundton: 0, name: 'ET' }] } });
  assert.deepEqual(inhaltRoute(gesehen).map((x) => [x.methode, x.pfad]), [['GET', '/proj/clip/c3/inhalt'], ['POST', `/inhalt/${SHA}/stimmung/korrektur`]]);
  assert.equal(inhaltRoute(gesehen)[1].koerper.bereich, null);
});

test('take back one piece', async (t) => {
  const { c, gesehen } = await verbinde(t, () => [200, { ok: true }]);
  await aufruf(c, { sha: SHA, zuruecknehmen: { art: 'akkorde', bereich: [4, 8] } });
  assert.deepEqual(inhaltRoute(gesehen)[0].koerper, { bereich: [4, 8], zuruecknehmen: true });
  assert.equal(inhaltRoute(gesehen)[0].pfad, `/inhalt/${SHA}/akkorde/korrektur`);
});

test('Stop Cypher refusal comes back as an error result', async (t) => {
  const { c } = await verbinde(t, () => [409, { fehler: 'ki_gestoppt', text: 'the person stopped the agent' }]);
  const r = await aufruf(c, { sha: SHA, korrigieren: { art: 'beats', bereich: [0, 1], eintraege: [] } });
  assert.equal(r.isError, true);
  assert.match(JSON.stringify(r.content), /ki_gestoppt/);
});

test('analyse: POST then one read of the job state', async (t) => {
  const { c, gesehen } = await verbinde(t, (m) => (m === 'POST' ? [200, { gestartet: true }] : [200, { laeuft: true }]));
  const r = await aufruf(c, { clip_id: 'c3', analyse: true, arten: ['beats'] });
  assert.ok(!r.isError);
  assert.deepEqual(inhaltRoute(gesehen).map((x) => [x.methode, x.pfad]), [['POST', '/inhalt/analyse'], ['GET', '/inhalt/analyse']]);
  assert.deepEqual(inhaltRoute(gesehen)[0].koerper, { clip_id: 'c3', arten: ['beats'] });
  assert.match(JSON.stringify(r.content), /laeuft/);
});

test('bad arguments are refused before any request', async (t) => {
  const { c, gesehen } = await verbinde(t, () => [200, {}]);
  for (const a of [{}, { clip_id: 'c1', sha: SHA }, { sha: 'xyz' }, { sha: SHA, analyse: true, zuruecknehmen: { art: 'beats', bereich: [0, 1] } },
    { sha: SHA, korrigieren: { art: 'beats', bereich: [0, 1], eintraege: [], grad: 'erkannt' } }]) {
    const r = await aufruf(c, a);
    assert.equal(r.isError, true, JSON.stringify(a));
    assert.match(JSON.stringify(r.content), /argument_ungueltig/);
  }
  assert.equal(inhaltRoute(gesehen).length, 0);
});

// slice 3, B2: `bei` reads the chord and key at one point
const DUR = [255, 0, 0, 0, 255, 0, 0, 255, 0, 0, 0, 0], LUECKE = Array(12).fill(0);
const akk = (name, s, extra = {}) => ({ grundton: 0, bass: 0, intervalle: name === 'N.C.' ? LUECKE : DUR, name, s, viertel: 2 * s, grad: 'erkannt', ...extra });
const ton = (name, s) => ({ grundton: 0, intervalle: [255, 0, 255, 0, 255, 255, 0, 255, 0, 255, 0, 255], name, s, viertel: 2 * s, grad: 'erkannt' });

test('bei by sha: chord and key at a source second; unsure under konf 0; a gap answers null', async (t) => {
  const { c, gesehen } = await verbinde(t, (m, u) => u.endsWith('/akkorde')
    ? [200, { eintraege: [akk('C', 1, { konf: 0.2 }), akk('N.C.', 3), akk('Am', 4, { konf: -0.1 })] }]
    : [200, { eintraege: [ton('C major', 0)] }]);
  let j = JSON.parse((await aufruf(c, { sha: SHA, bei: { s: 4.5 } })).content[0].text);
  assert.deepEqual([j.akkord.name, j.akkord.s, j.akkord.bis_s, j.akkord.unsicher, j.akkord.konf, j.tonart.camelot], ['Am', 4, null, true, -0.1, '8B']);
  j = JSON.parse((await aufruf(c, { sha: SHA, bei: { s: 1.5 } })).content[0].text);
  assert.deepEqual([j.akkord.name, j.akkord.bis_s, j.akkord.unsicher], ['C', 3, false]);
  j = JSON.parse((await aufruf(c, { sha: SHA, bei: { s: 3.2 } })).content[0].text);
  assert.equal(j.akkord, null);
  assert.deepEqual(inhaltRoute(gesehen).slice(0, 2).map((x) => x.pfad), [`/inhalt/${SHA}/tonarten`, `/inhalt/${SHA}/akkorde`]);
});

test('bei by clip: beat places by song beat, s by the clip audio second; no chords analysed answers null', async (t) => {
  const sicht = { clip_id: 'c3', quelle_sha: SHA, arten: {
    akkorde: { eintraege: [{ ...akk('F', 10), beat: 16, quell_s: 10 }, { ...akk('G', 12), beat: 20, quell_s: 12 }] },
    tonarten: { eintraege: [{ ...ton('C major', 0), beat: 0, quell_s: 0 }] } } };
  const { c, gesehen } = await verbinde(t, () => [200, sicht]);
  let j = JSON.parse((await aufruf(c, { clip_id: 'c3', bei: { beat: 21 } })).content[0].text);
  assert.deepEqual([j.akkord.name, j.akkord.s, j.clip_id, j.bei.beat], ['G', 12, 'c3', 21]);
  j = JSON.parse((await aufruf(c, { clip_id: 'c3', bei: { s: 11 } })).content[0].text);
  assert.deepEqual([j.akkord.name, j.akkord.bis_s], ['F', 12]);
  assert.equal(inhaltRoute(gesehen)[0].pfad, '/proj/clip/c3/inhalt?art=tonarten,akkorde');
  const leer = await verbinde(t, (m, u) => (u.endsWith('/akkorde') ? [404, { fehler: 'inhalt_unbekannt' }] : [200, { eintraege: [] }]));
  j = JSON.parse((await aufruf(leer.c, { sha: SHA, bei: { s: 1 } })).content[0].text);
  assert.deepEqual([j.akkord, j.tonart], [null, null]);
});

test('bei refuses: both or neither of s and beat, beat without clip, together with an action', async (t) => {
  const { c } = await verbinde(t, () => [200, {}]);
  for (const args of [{ sha: SHA, bei: {} }, { sha: SHA, bei: { s: 1, beat: 2 } }, { sha: SHA, bei: { beat: 2 } }, { sha: SHA, bei: { s: -1 } },
    { sha: SHA, bei: { s: 1 }, analyse: true }]) {
    const r = await aufruf(c, args);
    assert.ok(r.isError, JSON.stringify(args));
    assert.match(r.content[0].text, /argument_ungueltig/);
  }
});
