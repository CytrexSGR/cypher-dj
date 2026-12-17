// pad actions vorschlaege and uebernehmen (track structure task 9), against a fake page server.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { voll } from './support/proj_change_full.mjs';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');
const SATZ = "Sections are a reading of loudness and bass share by bar against the track's own full level, not a listening model (names: intro, break, drop, outro, and voll for the full stretches between); a correction by hand in the content store wins.";

async function aufbau(t, antworten) {
  const gesehen = [];
  const s = http.createServer((q, a) => {
    let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => {
      gesehen.push({ methode: q.method, pfad: q.url, koerper: b ? JSON.parse(b) : null });
      const [code, j] = antworten(q.method, q.url) ?? [404, { fehler: 'unbekannt' }];
      a.writeHead(code, { 'content-type': 'application/json' }); a.end(JSON.stringify(j));
    });
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.close(); });
  return { c, gesehen };
}
const j = (r) => JSON.parse(r.content[0].text);

test('pad vorschlaege reads /deck/abschnitte and answers the short list', async (t) => {
  const { c, gesehen } = await aufbau(t, (m, u) => u === '/deck/abschnitte?deck=1'
    ? [200, { abschnitte: [], vorschlaege: [{ rang: 1, name: 'drop', farbe: '#ff5a1f', frame: 5, quell_beat: 64, takt: 17, da: false },
      { rang: 2, name: 'outro', farbe: '#2fd6c3', frame: 9, quell_beat: 200, takt: 51, da: true }] }]
    : u === '/deck/abschnitte?deck=2' ? [200, {}] : null);
  const r = j(await c.callTool({ name: 'pad', arguments: { deck: 1, aktion: 'vorschlaege' } }));
  assert.deepEqual(r, { vorschlaege: [{ takt: 17, name: 'drop', quell_beat: 64, da: false }, { takt: 51, name: 'outro', quell_beat: 200, da: true }] });
  assert.deepEqual(gesehen.map((g) => g.methode + ' ' + g.pfad), ['GET /deck/abschnitte?deck=1']);
  const leer = j(await c.callTool({ name: 'pad', arguments: { deck: 2, aktion: 'vorschlaege' } }));
  assert.deepEqual(leer, { vorschlaege: [], text: 'deck 2 has no sections: prepare the track, or the analysis found no drop' });
});

test('pad uebernehmen posts /deck/cues_uebernehmen and passes the answer through', async (t) => {
  const antwort = { ok: true, gesetzt: [{ nr: 2, name: 'drop' }], offen: [], schon_da: 0, text: 'placed 1 of 1 suggested cues' };
  const { c, gesehen } = await aufbau(t, (m, u) => (u === '/deck/cues_uebernehmen' ? [200, antwort] : null));
  assert.deepEqual(j(await c.callTool({ name: 'pad', arguments: { deck: 1, aktion: 'uebernehmen' } })), antwort);
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper]), [['POST', '/deck/cues_uebernehmen', { deck: 1 }]]);
});

test('pad setzen without nr still reaches the server', async (t) => {
  const { c, gesehen } = await aufbau(t, (m, u) => (u === '/deck/hotcue' ? [400, { fehler: 'nr' }] : u === '/deck/loop?deck=1' ? [200, {}] : u === '/lage' ? [200, { decks: [] }] : null));
  const r = await c.callTool({ name: 'pad', arguments: { deck: 1, aktion: 'setzen' } });
  assert.equal(r.isError, true);
  assert.ok(gesehen.some((g) => g.pfad === '/deck/hotcue'));
});

test('pad and lage descriptions carry the sections sentence and the abschnitt field', async (t) => {
  const { c } = await aufbau(t, () => null);
  const w = Object.fromEntries((await c.listTools()).tools.map((x) => [x.name, x]));
  assert.ok(voll(w.pad).includes(SATZ));
  assert.ok(voll(w.lage).includes(SATZ));
  assert.match(voll(w.lage), /abschnitt \{name, takt, von_takten, bis_wechsel_takte, danach\}/);
  assert.deepEqual(w.pad.inputSchema.required, ['aktion']);   // deck is checked per action (the shot action `schuss` has no deck): hand_deck.test.mjs
  assert.ok(w.pad.inputSchema.properties.aktion.enum.includes('vorschlaege') && w.pad.inputSchema.properties.aktion.enum.includes('uebernehmen'));
});

test('pad passes the unreadable-store and unreadable-cue-file refusals through, and tells sections-without-cue from no sections', async (t) => {
  const text = 'the sections store of the track on deck 1 is unreadable: nothing was changed';
  const { c } = await aufbau(t, (m, u) => (u === '/deck/abschnitte?deck=1' ? [409, { fehler: 'abschnitte_unlesbar', text }]
    : u === '/deck/abschnitte?deck=2' ? [200, { abschnitte: [{ name: 'voll' }], vorschlaege: [] }]
    : u === '/deck/cues_uebernehmen' ? [409, { fehler: 'hotcues_unlesbar', text: 'the cue file of the track on deck 1 is unreadable: nothing was changed' }] : null));
  const a = await c.callTool({ name: 'pad', arguments: { deck: 1, aktion: 'vorschlaege' } });
  assert.equal(a.isError, true);
  assert.match(a.content[0].text, /abschnitte_unlesbar/);
  assert.match(a.content[0].text, /sections store of the track on deck 1 is unreadable/);
  const b = await c.callTool({ name: 'pad', arguments: { deck: 1, aktion: 'uebernehmen' } });
  assert.equal(b.isError, true);
  assert.match(b.content[0].text, /hotcues_unlesbar/);
  assert.match(b.content[0].text, /cue file of the track on deck 1 is unreadable/);
  assert.deepEqual(j(await c.callTool({ name: 'pad', arguments: { deck: 2, aktion: 'vorschlaege' } })), { vorschlaege: [], text: 'deck 2 has sections but none that makes a cue' });
});
