// proj_export_midi: the hand tool over POST /proj/export_midi, against a stub page server over stdio. It sends only the range, passes the answer
// (folder, files, tracks left out with their reason, notes, fluechtig) through, and carries the page's refusals with their codes.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { HAND_KLASSEN } from '../../ui/http/hand_klassen.ts';
import { voll } from './support/proj_change_full.mjs';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');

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
const rufe = async (c, args) => { const r = await c.callTool({ name: 'proj_export_midi', arguments: args ?? {} }); return { fehler: r.isError === true, j: JSON.parse(r.content[0].text) }; };

const ANTWORT = {
  ordner: '/dev/shm/cypherdj-h/projekte/x/export/x-20261204-210000', von_beat: 0, bis_beat: 16,
  dateien: [{ art: 'alle', name: 'X', datei: 'x.mid', noten: 9 }, { art: 'spur', spur_id: 's2', name: 'Bass', datei: '02-bass.mid', noten: 9 }],
  ausgelassen: [{ spur_id: 's1', nr: 1, name: 'Kick', grund: 'audio', text: 'an audio track has no notes' }], fluechtig: true,
};

test('proj_export_midi: listed with the range only, closed schema, the text names what the route does and leaves out', async (t) => {
  const { c } = await aufbau(t, () => null);
  const w = (await c.listTools()).tools.find((x) => x.name === 'proj_export_midi');
  assert.ok(w, 'tool proj_export_midi');
  assert.deepEqual(Object.keys(w.inputSchema.properties).sort(), ['bis_beat', 'stufen', 'von_beat']);
  assert.equal(w.inputSchema.additionalProperties, false);
  assert.equal(w.inputSchema.properties.bis_beat.minimum, 1);
  for (const g of ['Standard MIDI', 'format 1', '480', 'never overwrites', 'ausgelassen', 'stumm', 'audio', 'maschine', 'keine_noten', 'stufen', 'nicht_angewandt', 'export_leer', 'export_bereich',
    'ki_gestoppt', 'kein_projekt', 'fluechtig: true', 'lies in memory', 'hinweise', 'No transport']) assert.ok(voll(w).includes(g), `the text names ${g}`);
});

test('proj_export_midi: without arguments the body is empty (the page takes the loop or the whole song); the answer comes through unchanged', async (t) => {
  const { c, gesehen } = await aufbau(t, (m, u) => (u === '/proj/export_midi' ? [200, ANTWORT] : null));
  const r = await rufe(c);
  assert.equal(r.fehler, false, JSON.stringify(r.j));
  assert.deepEqual(r.j, ANTWORT);
  assert.deepEqual(gesehen.filter((g) => g.pfad === '/proj/export_midi').map((g) => [g.methode, g.koerper]), [['POST', {}]]);
});

test('proj_export_midi: von_beat, bis_beat and stufen are passed on, nothing else', async (t) => {
  const { c, gesehen } = await aufbau(t, (m, u) => (u === '/proj/export_midi' ? [200, ANTWORT] : null));
  assert.equal((await rufe(c, { von_beat: 4, bis_beat: 12 })).fehler, false);
  assert.equal((await rufe(c, { von_beat: 0 })).fehler, false);
  assert.deepEqual(gesehen.map((g) => g.koerper), [{ von_beat: 4, bis_beat: 12 }, { von_beat: 0 }]);
  assert.equal((await rufe(c, { stufen: false })).fehler, false);
  assert.deepEqual(gesehen[2].koerper, { stufen: false });
  const x = await rufe(c, { ordner: '/x' });
  assert.equal(x.fehler, true, 'a field the route does not know is refused by the hand');
  assert.equal(x.j.fehler, 'argument_ungueltig');
  assert.equal(gesehen.length, 3, 'the refused call never reached the page');
});

for (const [code, grund, text] of [
  [409, 'ki_gestoppt', 'Stop Cypher is set'], [409, 'kein_projekt', 'no project is open'],
  [400, 'export_leer', 'no unmuted instrument track has a note in this range'],
  [400, 'export_bereich', 'beat 0 to 0.5: the export starts at beat 0 or later and is 1 to 1024 beats long'],
]) {
  test(`proj_export_midi: the refusal ${grund} reaches the caller as a tool error with its code and text`, async (t) => {
    const { c } = await aufbau(t, (m, u) => (u === '/proj/export_midi' ? [code, { fehler: grund, text }] : null));
    const r = await rufe(c, {});
    assert.equal(r.fehler, true);
    assert.equal(r.j.fehler, grund);
    assert.equal(r.j.text, text);
  });
}

test('proj_export_midi has a class: it writes files into the export folder like proj_export_spuren', () => {
  assert.equal(HAND_KLASSEN.proj_export_midi.stufe, 'zerstoerend');
  assert.equal(HAND_KLASSEN.proj_export_midi.art, 'exportiert');
  assert.ok(HAND_KLASSEN.proj_export_midi.warum.length > 10);
});
